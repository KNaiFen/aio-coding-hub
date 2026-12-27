//! Usage: Independent scheduler and execution runtime for provider IQ tests.

use crate::domain::iq_test::types::*;
use crate::domain::iq_test::{self, judge, store, transport};
use crate::shared::error::{AppError, AppResult};
use crate::shared::mutex_ext::MutexExt;
use crate::{blocking, db};
use aio_observer_protocol::ObserverProviderActiveIqRun;
use rusqlite::OptionalExtension;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use tokio::sync::{oneshot, Mutex as AsyncMutex, Notify, OwnedSemaphorePermit, Semaphore};

const SCHEDULER_TICK: Duration = Duration::from_secs(30);
const RETENTION_TICK: Duration = Duration::from_secs(60 * 60);
const FINGERPRINT_SYNC_START_DELAY: Duration = Duration::from_secs(90);
const FINGERPRINT_SYNC_INTERVAL: Duration = Duration::from_secs(60 * 60);

#[derive(Clone)]
pub(crate) struct IqTestRuntimeState {
    shared: Arc<RuntimeShared>,
}

struct RuntimeShared {
    providers: AsyncMutex<HashMap<i64, ProviderSchedule>>,
    captures: Mutex<HashMap<String, oneshot::Sender<IqVisualCaptureResult>>>,
    capture_lock: AsyncMutex<()>,
    active_runs: Mutex<HashMap<i64, ActiveIqRunSnapshot>>,
    permits: Semaphore,
    scheduler_started: AtomicBool,
    writes: AsyncMutex<()>,
    wake: Notify,
}

struct ProviderSchedule {
    generation: u64,
    running: bool,
    abnormal: bool,
    consecutive_abnormal: u8,
    next_due: Instant,
}

impl Default for IqTestRuntimeState {
    fn default() -> Self {
        Self {
            shared: Arc::new(RuntimeShared {
                providers: AsyncMutex::new(HashMap::new()),
                captures: Mutex::new(HashMap::new()),
                capture_lock: AsyncMutex::new(()),
                active_runs: Mutex::new(HashMap::new()),
                permits: Semaphore::new(2),
                scheduler_started: AtomicBool::new(false),
                writes: AsyncMutex::new(()),
                wake: Notify::new(),
            }),
        }
    }
}

pub(crate) struct IqRunRequest {
    pub provider_id: i64,
    pub case_uuids: Option<Vec<String>>,
    pub model_override: Option<String>,
    pub reasoning_effort_override: Option<String>,
    pub trigger: IqTriggerSource,
    pub conditions: Option<IqRunConditions>,
}

pub(crate) enum ObserverManualRun {
    Accepted,
    AlreadyRunning,
}

struct ScheduledConfig {
    provider_id: i64,
    abnormal: bool,
    consecutive_abnormal: u8,
    delay: Duration,
    normal_interval: Duration,
    abnormal_interval: Duration,
    allowed: bool,
}

#[derive(Clone, Copy)]
struct ScheduleTransition {
    abnormal: bool,
    consecutive_abnormal: u8,
    should_quarantine: bool,
}

struct RunProgressTracker {
    concurrency: usize,
    step_total: u16,
    completed_cases: u16,
    completed_tokens: u64,
    active_entries: Vec<(usize, String)>,
    in_flight_traces: Vec<String>,
}

impl RunProgressTracker {
    fn new(concurrency: usize, step_total: u16) -> Self {
        Self {
            concurrency,
            step_total,
            completed_cases: 0,
            completed_tokens: 0,
            active_entries: Vec::new(),
            in_flight_traces: Vec::new(),
        }
    }

    fn set_activity(&mut self, case_index: usize, label: String) {
        if let Some(entry) = self
            .active_entries
            .iter_mut()
            .find(|(idx, _)| *idx == case_index)
        {
            entry.1 = label;
        } else {
            self.active_entries.push((case_index, label));
            self.active_entries.sort_by_key(|(idx, _)| *idx);
        }
    }

    fn start_trace(&mut self, trace_id: String) {
        if !self
            .in_flight_traces
            .iter()
            .any(|existing| existing == &trace_id)
        {
            self.in_flight_traces.push(trace_id);
        }
    }

    fn finish_trace(&mut self, trace_id: &str) {
        self.in_flight_traces
            .retain(|existing| existing != trace_id);
    }

    fn add_tokens(&mut self, delta: u64) -> u64 {
        self.completed_tokens = self.completed_tokens.saturating_add(delta);
        self.completed_tokens
    }

    fn complete_case(&mut self, case_index: usize) -> u64 {
        self.active_entries.retain(|(idx, _)| *idx != case_index);
        self.completed_cases = self.completed_cases.saturating_add(1);
        self.completed_tokens
    }

    fn step_index(&self) -> u16 {
        if self.active_entries.is_empty() {
            self.completed_cases.min(self.step_total)
        } else {
            self.completed_cases.saturating_add(1).min(self.step_total)
        }
    }

    fn step_label(&self) -> String {
        if self.active_entries.is_empty() {
            return format!("已完成 {}/{} 题", self.completed_cases, self.step_total);
        }
        if self.step_total == 1 {
            return format!("第 1/1 题 · {}", self.active_entries[0].1);
        }
        if self.concurrency <= 1 {
            let (idx, label) = &self.active_entries[0];
            return format!("第 {}/{} 题 · {label}", idx + 1, self.step_total);
        }
        let active = self
            .active_entries
            .iter()
            .map(|(_, label)| label.as_str())
            .collect::<Vec<_>>()
            .join(" / ");
        format!(
            "并发 {} · 已完成 {}/{} 题 · {active}",
            self.concurrency, self.completed_cases, self.step_total
        )
    }

    fn snapshot_event(
        &self,
        provider_id: i64,
        phase: &str,
        started_at_ms: i64,
    ) -> IqRunProgressEvent {
        IqRunProgressEvent {
            provider_id,
            kind: "iq_run".into(),
            phase: phase.into(),
            step_index: self.step_index(),
            step_total: self.step_total,
            step_label: self.step_label(),
            started_at_ms,
            active_trace_id: self.in_flight_traces.first().cloned(),
            completed_tokens: self.completed_tokens,
            done: false,
            trigger_source: None,
        }
    }
}

struct SharedRunEnv {
    app: tauri::AppHandle,
    db: db::Db,
    preview: crate::app::iq_preview_server::IqPreviewServer,
    provider_id: i64,
    model: Arc<str>,
    configured_model: Arc<str>,
    model_override: Option<Arc<str>>,
    is_retest: bool,
    judge_target: Option<Arc<judge::JudgeTarget>>,
    reasoning_effort: Option<Arc<str>>,
    client_simulation_mode: IqClientSimulationMode,
    trigger: IqTriggerSource,
    progress_started_at_ms: i64,
    fingerprint_expected_target: Option<String>,
    fingerprint_min_confidence: u8,
    provider_semaphore: Arc<Semaphore>,
    progress: Arc<Mutex<RunProgressTracker>>,
}

fn order_case_indices_for_dispatch(cases: &[IqTestCase], concurrency: usize) -> Vec<usize> {
    if concurrency <= 1 || cases.len() <= 1 {
        return (0..cases.len()).collect();
    }
    let mut non_fingerprint = Vec::with_capacity(cases.len());
    let mut fingerprint = Vec::new();
    for (index, case) in cases.iter().enumerate() {
        if case.case_kind == IqCaseKind::Fingerprint {
            fingerprint.push(index);
        } else {
            non_fingerprint.push(index);
        }
    }
    non_fingerprint.extend(fingerprint);
    non_fingerprint
}

const REFERENCE_PREVIEW_CACHE_VERSION: u8 = 2;

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedReferencePreview {
    #[serde(default)]
    cache_version: u8,
    html_sha256: String,
    images: Vec<InlinePngImage>,
}

struct ActiveRunGuard<'a> {
    runtime: &'a IqTestRuntimeState,
    provider_id: i64,
}

impl Drop for ActiveRunGuard<'_> {
    fn drop(&mut self) {
        self.runtime.remove_active_run(self.provider_id);
    }
}

impl IqTestRuntimeState {
    pub(crate) fn active_runs_observer_summary(&self) -> HashMap<i64, ObserverProviderActiveIqRun> {
        self.shared
            .active_runs
            .lock_or_recover()
            .iter()
            .map(|(&provider_id, run)| {
                let phase = match run.phase.as_str() {
                    "queued" => "queued",
                    "preparing" => "preparing",
                    "judging" => "judging",
                    "done" => "done",
                    "error" => "error",
                    _ => "running",
                };
                (
                    provider_id,
                    ObserverProviderActiveIqRun {
                        phase: phase.into(),
                        step_index: run.step_index,
                        step_total: run.step_total,
                        tested_model: run
                            .tested_model
                            .as_deref()
                            .map(iq_test::timeline::observer_model),
                        started_at_ms: run.started_at_ms,
                    },
                )
            })
            .collect()
    }

    pub(crate) fn active_runs_snapshot(&self) -> Vec<ActiveIqRunSnapshot> {
        let mut snapshots: Vec<_> = self
            .shared
            .active_runs
            .lock_or_recover()
            .values()
            .cloned()
            .collect();
        snapshots.sort_by(|left, right| {
            right
                .started_at_ms
                .cmp(&left.started_at_ms)
                .then_with(|| left.provider_id.cmp(&right.provider_id))
        });
        snapshots
    }

    fn upsert_active_run(&self, snapshot: ActiveIqRunSnapshot) {
        self.shared
            .active_runs
            .lock_or_recover()
            .insert(snapshot.provider_id, snapshot);
    }

    fn update_active_run_step(&self, event: &IqRunProgressEvent) {
        if let Some(snapshot) = self
            .shared
            .active_runs
            .lock_or_recover()
            .get_mut(&event.provider_id)
        {
            snapshot.phase.clone_from(&event.phase);
            snapshot.step_index = event.step_index;
            snapshot.step_total = event.step_total;
            snapshot.step_label.clone_from(&event.step_label);
            snapshot.active_trace_id.clone_from(&event.active_trace_id);
            snapshot.completed_tokens = event.completed_tokens;
        }
    }

    fn push_active_run_case_result(
        &self,
        provider_id: i64,
        result: IqCaseResult,
        completed_tokens: u64,
    ) {
        if let Some(snapshot) = self
            .shared
            .active_runs
            .lock_or_recover()
            .get_mut(&provider_id)
        {
            snapshot.completed_cases.push(result);
            snapshot.completed_tokens = completed_tokens;
        }
    }

    fn remove_active_run(&self, provider_id: i64) {
        self.shared
            .active_runs
            .lock_or_recover()
            .remove(&provider_id);
    }

    fn prepare_progress_event(
        &self,
        trigger: IqTriggerSource,
        mut event: IqRunProgressEvent,
    ) -> IqRunProgressEvent {
        event.trigger_source = Some(trigger);
        self.update_active_run_step(&event);
        event
    }

    fn emit_run_progress(
        &self,
        app: &tauri::AppHandle,
        trigger: IqTriggerSource,
        event: IqRunProgressEvent,
    ) {
        emit_progress(app, self.prepare_progress_event(trigger, event));
    }

    pub(crate) fn start_scheduler(&self, app: tauri::AppHandle, db: db::Db) {
        if self.shared.scheduler_started.swap(true, Ordering::AcqRel) {
            return;
        }
        let runtime = self.clone();
        let schedule_db = db.clone();
        let sync_app = app.clone();
        let sync_db = db.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(SCHEDULER_TICK);
            loop {
                tokio::select! {
                    _ = interval.tick() => {}
                    _ = runtime.shared.wake.notified() => {}
                }
                runtime
                    .schedule_tick(app.clone(), schedule_db.clone())
                    .await;
            }
        });
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(FINGERPRINT_SYNC_START_DELAY).await;
            let mut interval = tokio::time::interval(FINGERPRINT_SYNC_INTERVAL);
            let mut retry_after: Option<Instant> = None;
            loop {
                interval.tick().await;
                if retry_after.is_some_and(|deadline| Instant::now() < deadline) {
                    continue;
                }
                let settings_db = sync_db.clone();
                let settings = blocking::run("iq_fingerprint_auto_sync_settings", move || {
                    let conn = settings_db.open_connection()?;
                    store::get_global_settings(&conn)
                })
                .await;
                let settings = match settings {
                    Ok(settings) => settings,
                    Err(error) => {
                        tracing::warn!("fingerprint bank sync settings read failed: {error}");
                        retry_after = Some(Instant::now() + Duration::from_secs(60 * 60));
                        continue;
                    }
                };
                let due = settings.fingerprint_auto_sync_enabled
                    && settings
                        .fingerprint_last_sync_check_at
                        .is_none_or(|checked| {
                            crate::shared::time::now_unix_seconds().saturating_sub(checked)
                                >= 24 * 60 * 60
                        });
                if !due {
                    continue;
                }
                match crate::domain::iq_test::fingerprint::bank::auto_sync_if_changed(
                    &sync_app, &sync_db,
                )
                .await
                {
                    Ok(_) => retry_after = None,
                    Err(error) => {
                        tracing::warn!("automatic fingerprint bank sync failed: {error}");
                        retry_after = Some(Instant::now() + Duration::from_secs(60 * 60));
                    }
                }
            }
        });
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(RETENTION_TICK);
            loop {
                interval.tick().await;
                let cleanup_db = db.clone();
                match blocking::run("iq_test_retention_cleanup", move || {
                    let mut conn = cleanup_db.open_connection()?;
                    store::cleanup_retention(&mut conn)
                })
                .await
                {
                    Ok((runs, artifacts, fingerprints))
                        if runs > 0 || artifacts > 0 || fingerprints > 0 =>
                    {
                        tracing::info!(
                            runs,
                            artifacts,
                            fingerprints,
                            "IQ-test retention cleanup completed"
                        );
                    }
                    Ok(_) => {}
                    Err(error) => tracing::error!("IQ-test retention cleanup failed: {error}"),
                }
            }
        });
    }

    pub(crate) async fn run_now(
        &self,
        app: tauri::AppHandle,
        db: db::Db,
        preview: crate::app::iq_preview_server::IqPreviewServer,
        request: IqRunRequest,
    ) -> AppResult<ProviderIqRunDetail> {
        if request
            .case_uuids
            .as_ref()
            .is_some_and(|ids| ids.is_empty() || ids.len() > 100)
        {
            return Err(AppError::new(
                "SEC_INVALID_INPUT",
                "手动测试须选择 1 至 100 道题",
            ));
        }
        if request
            .reasoning_effort_override
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .is_some_and(|value| !is_valid_reasoning_effort(value))
        {
            return Err(AppError::new("SEC_INVALID_INPUT", "思考强度参数无效"));
        }
        let generation = self
            .claim_manual_run(&db, &request)
            .await?
            .ok_or_else(|| AppError::new("IQ_TEST_RUNNING", "该供应商已有智商测试正在运行"))?;
        let runtime = self.clone();
        tauri::async_runtime::spawn(async move {
            runtime
                .run_claimed(app, db, preview, request, generation)
                .await
        })
        .await
        .map_err(|error| AppError::new("TASK_JOIN", error.to_string()))?
    }

    pub(crate) async fn start_observer_manual_run(
        &self,
        app: tauri::AppHandle,
        db: db::Db,
        preview: crate::app::iq_preview_server::IqPreviewServer,
        provider_id: i64,
        permit: OwnedSemaphorePermit,
    ) -> AppResult<ObserverManualRun> {
        let request = IqRunRequest {
            provider_id,
            case_uuids: None,
            model_override: None,
            reasoning_effort_override: None,
            trigger: IqTriggerSource::Manual,
            conditions: None,
        };
        let Some(generation) = self.claim_manual_run(&db, &request).await? else {
            return Ok(ObserverManualRun::AlreadyRunning);
        };
        let runtime = self.clone();
        tauri::async_runtime::spawn(async move {
            let _permit = permit;
            if let Err(error) = runtime
                .run_claimed(app, db, preview, request, generation)
                .await
            {
                tracing::warn!(error = %error.code(), provider_id, "Observer IQ-test run failed");
            }
        });
        Ok(ObserverManualRun::Accepted)
    }

    async fn claim_manual_run(
        &self,
        db: &db::Db,
        request: &IqRunRequest,
    ) -> AppResult<Option<u64>> {
        let _writes = self.lock_writes().await;
        let provider_id = request.provider_id;
        let seeded = self
            .shared
            .providers
            .lock()
            .await
            .contains_key(&provider_id);
        let schedule_db = db.clone();
        let requested_cases = request.case_uuids.clone();
        let (provider_name, cli_key, step_total, schedule) =
            blocking::run("iq_test_manual_claim", move || {
                let conn = schedule_db.open_connection()?;
                let (provider_name, cli_key, enabled): (String, String, bool) = conn
                    .query_row(
                        "SELECT name, cli_key, enabled FROM providers WHERE id = ?1",
                        [provider_id],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                    )
                    .optional()
                    .map_err(|error| {
                        crate::shared::error::db_err!("failed to check IQ-test provider: {error}")
                    })?
                    .ok_or_else(|| AppError::new("DB_NOT_FOUND", "测试供应商不存在"))?;
                if !enabled {
                    return Err(AppError::new("IQ_PROVIDER_DISABLED", "测试供应商已停用"));
                }
                let config = store::get_provider_config(&conn, provider_id)?;
                let case_ids = requested_cases.as_ref().unwrap_or(&config.case_uuids);
                let case_json =
                    serde_json::to_string(case_ids).expect("IQ-test case IDs are serializable");
                let count: u16 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM iq_test_cases WHERE enabled = 1
                         AND case_uuid IN (SELECT value FROM json_each(?1))",
                        [case_json],
                        |row| row.get(0),
                    )
                    .map_err(|error| {
                        crate::shared::error::db_err!("failed to check IQ-test cases: {error}")
                    })?;
                if count == 0
                    || requested_cases
                        .as_ref()
                        .is_some_and(|ids| ids.len() != usize::from(count))
                {
                    return Err(AppError::new(
                        "IQ_NO_CASES",
                        "供应商未绑定任何已启用的智商测试题",
                    ));
                }
                let steps =
                    if requested_cases.is_none() && config.suite_mode == IqSuiteMode::RoundRobin {
                        1
                    } else {
                        count
                    };
                let schedule = (!seeded)
                    .then(|| load_provider_schedule_state(&conn, &config))
                    .transpose()?;
                Ok((provider_name, cli_key, steps, schedule))
            })
            .await?;
        let mut providers = self.shared.providers.lock().await;
        let state = providers.entry(provider_id).or_insert_with(|| {
            let (abnormal, consecutive_abnormal) = schedule.expect("manual schedule seeded");
            ProviderSchedule {
                generation: 0,
                running: false,
                abnormal,
                consecutive_abnormal,
                next_due: Instant::now(),
            }
        });
        if state.running {
            return Ok(None);
        }
        state.running = true;
        self.upsert_active_run(ActiveIqRunSnapshot {
            provider_id,
            provider_name,
            cli_key,
            trigger_source: request.trigger,
            tested_model: None,
            started_at_ms: crate::shared::time::now_unix_millis(),
            phase: "queued".into(),
            step_index: 0,
            step_total,
            step_label: "等待测试".into(),
            active_trace_id: None,
            completed_tokens: 0,
            completed_cases: Vec::new(),
        });
        Ok(Some(state.generation))
    }

    pub(crate) async fn retest_run(
        &self,
        app: tauri::AppHandle,
        db: db::Db,
        preview: crate::app::iq_preview_server::IqPreviewServer,
        run_id: i64,
    ) -> AppResult<ProviderIqRunDetail> {
        let load_db = db.clone();
        let (provider_id, mut conditions) =
            blocking::run("iq_test_retest_conditions_load", move || {
                let conn = load_db.open_connection()?;
                store::load_run_conditions(&conn, run_id)
            })
            .await?;
        self.run_now(
            app,
            db,
            preview,
            IqRunRequest {
                provider_id,
                case_uuids: Some(std::mem::take(&mut conditions.case_uuids)),
                model_override: conditions.tested_model.take(),
                reasoning_effort_override: None,
                trigger: IqTriggerSource::Manual,
                conditions: Some(conditions),
            },
        )
        .await
    }

    pub(crate) fn submit_capture(&self, job_id: String, result: IqVisualCaptureResult) -> bool {
        if job_id.trim().is_empty()
            || job_id.len() > 128
            || result
                .reason
                .as_ref()
                .is_some_and(|reason| reason.chars().count() > 512)
            || result.frames.len() > 8
            || (result.ok && result.frames.is_empty())
        {
            return false;
        }
        let IqVisualCaptureResult {
            ok,
            frames,
            contact_sheet,
            avg_motion_percent,
            reason,
            runtime_errors,
        } = result;
        let mut normalized_frames = Vec::with_capacity(frames.len());
        for frame in frames {
            let Some(valid) = normalize_capture_image(frame) else {
                return false;
            };
            normalized_frames.push(valid);
        }
        let normalized_sheet = match contact_sheet {
            Some(sheet) => {
                let Some(valid) = normalize_capture_image(sheet) else {
                    return false;
                };
                Some(valid)
            }
            None => None,
        };
        let normalized_motion = avg_motion_percent
            .filter(|value| value.is_finite())
            .map(|value| value.clamp(0.0, 100.0));
        let runtime_errors = runtime_errors
            .unwrap_or_default()
            .into_iter()
            .take(5)
            .map(|error| error.chars().take(240).collect::<String>())
            .map(|error| {
                crate::domain::iq_test::transport::redact_runtime_text(&error)
                    .chars()
                    .filter(|character| !character.is_control())
                    .take(240)
                    .collect::<String>()
            })
            .filter(|error| !error.is_empty())
            .collect();
        let result = IqVisualCaptureResult {
            ok,
            frames: normalized_frames,
            contact_sheet: normalized_sheet,
            avg_motion_percent: normalized_motion,
            reason,
            runtime_errors: Some(runtime_errors),
        };
        self.shared
            .captures
            .lock_or_recover()
            .remove(&job_id)
            .is_some_and(|sender| sender.send(result).is_ok())
    }

    pub(crate) async fn lock_writes(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.shared.writes.lock().await
    }

    pub(crate) async fn config_changed(&self, provider_id: Option<i64>) {
        let mut providers = self.shared.providers.lock().await;
        for (id, state) in providers.iter_mut() {
            if provider_id.is_none_or(|provider_id| provider_id == *id) {
                state.generation += 1;
                state.consecutive_abnormal = 0;
                state.next_due = Instant::now();
            }
        }
        self.shared.wake.notify_one();
    }

    async fn schedule_tick(&self, app: tauri::AppHandle, db: db::Db) {
        let writes = self.lock_writes().await;
        let configs_db = db.clone();
        let configs = blocking::run("iq_test_scheduler_snapshot", move || -> AppResult<_> {
            let conn = configs_db.open_connection()?;
            let expired = store::expire_quarantines(&conn)?;
            Ok((expired, load_scheduled_configs(&conn)?))
        })
        .await;
        let (expired, configs) = match configs {
            Ok(snapshot) => snapshot,
            Err(error) => {
                tracing::error!("IQ-test schedule snapshot failed: {error}");
                return;
            }
        };
        for provider_id in expired {
            crate::app::gateway_runtime_access::app_gateway_clear_iq_quarantine(&app, provider_id);
            emit_update(
                &app,
                IqTestUpdatedEvent {
                    provider_id,
                    run_id: None,
                    overall_verdict: None,
                    is_quarantined: false,
                },
            );
        }
        for scheduled in configs {
            let now = Instant::now();
            if !scheduled.allowed {
                let mut providers = self.shared.providers.lock().await;
                let state = providers
                    .entry(scheduled.provider_id)
                    .or_insert(ProviderSchedule {
                        generation: 0,
                        running: false,
                        abnormal: scheduled.abnormal,
                        consecutive_abnormal: scheduled.consecutive_abnormal,
                        next_due: now + scheduled.delay,
                    });
                if !state.running && state.next_due <= now {
                    let interval = if state.abnormal {
                        scheduled.abnormal_interval
                    } else {
                        scheduled.normal_interval
                    };
                    state.next_due = now + interval;
                }
                continue;
            }
            let due = {
                let mut providers = self.shared.providers.lock().await;
                let state = providers
                    .entry(scheduled.provider_id)
                    .or_insert(ProviderSchedule {
                        generation: 0,
                        running: false,
                        abnormal: scheduled.abnormal,
                        consecutive_abnormal: scheduled.consecutive_abnormal,
                        next_due: now + scheduled.delay,
                    });
                if !state.running && state.next_due <= now {
                    state.running = true;
                    Some((state.generation, state.abnormal))
                } else {
                    None
                }
            };
            let Some((generation, abnormal)) = due else {
                continue;
            };
            let runtime = self.clone();
            let app = app.clone();
            let db = db.clone();
            let preview = app
                .state::<crate::app::iq_preview_server::IqPreviewServer>()
                .inner()
                .clone();
            let request = IqRunRequest {
                provider_id: scheduled.provider_id,
                case_uuids: None,
                model_override: None,
                reasoning_effort_override: None,
                trigger: if abnormal {
                    IqTriggerSource::AbnormalRetry
                } else {
                    IqTriggerSource::Scheduled
                },
                conditions: None,
            };
            tauri::async_runtime::spawn(async move {
                if let Err(error) = runtime
                    .run_claimed(app, db, preview, request, generation)
                    .await
                {
                    tracing::warn!("scheduled IQ-test run failed: {error}");
                }
            });
        }
        drop(writes);
    }

    async fn run_claimed(
        &self,
        app: tauri::AppHandle,
        db: db::Db,
        preview: crate::app::iq_preview_server::IqPreviewServer,
        request: IqRunRequest,
        generation: u64,
    ) -> AppResult<ProviderIqRunDetail> {
        let permit = self
            .shared
            .permits
            .acquire()
            .await
            .expect("IQ-test semaphore stays open");
        let provider_id = request.provider_id;
        let active_run_guard = ActiveRunGuard {
            runtime: self,
            provider_id,
        };
        let current = self.shared.providers.lock().await[&provider_id].generation;
        let result = if current == generation {
            self.execute(app.clone(), db.clone(), preview, &request, generation)
                .await
        } else {
            Err(AppError::new(
                "IQ_TEST_STALE_RUN",
                "智商测试配置已更新，本次运行已取消",
            ))
        };
        drop(active_run_guard);
        if result.is_err() {
            self.emit_run_progress(
                &app,
                request.trigger,
                IqRunProgressEvent {
                    provider_id,
                    kind: "iq_run".into(),
                    phase: "error".into(),
                    step_index: 0,
                    step_total: 0,
                    step_label: "测试提前结束".into(),
                    started_at_ms: crate::shared::time::now_unix_millis(),
                    active_trace_id: None,
                    completed_tokens: 0,
                    done: true,
                    trigger_source: None,
                },
            );
        }
        drop(permit);
        let schedule_db = db.clone();
        let config = blocking::run("iq_test_release_config", move || {
            let conn = schedule_db.open_connection()?;
            store::get_provider_config(&conn, provider_id)
        })
        .await;
        if let Err(error) = &config {
            tracing::warn!("IQ-test schedule refresh failed: {error}");
        }
        self.release(provider_id, generation, config.as_ref().ok())
            .await;
        result
    }

    async fn execute(
        &self,
        app: tauri::AppHandle,
        db: db::Db,
        preview: crate::app::iq_preview_server::IqPreviewServer,
        request: &IqRunRequest,
        generation: u64,
    ) -> AppResult<ProviderIqRunDetail> {
        let progress_started = crate::shared::time::now_unix_millis();
        self.emit_run_progress(
            &app,
            request.trigger,
            IqRunProgressEvent {
                provider_id: request.provider_id,
                kind: "iq_run".into(),
                phase: "preparing".into(),
                step_index: 0,
                step_total: 0,
                step_label: "准备测试".into(),
                started_at_ms: progress_started,
                active_trace_id: None,
                completed_tokens: 0,
                done: false,
                trigger_source: None,
            },
        );
        let load_db = db.clone();
        let provider_id = request.provider_id;
        let config = blocking::run("iq_test_config_load", move || {
            let conn = load_db.open_connection()?;
            store::get_provider_config(&conn, provider_id)
        })
        .await?;
        if request.trigger != IqTriggerSource::Manual {
            if !config.enabled {
                return Err(AppError::new("IQ_TEST_DISABLED", "智商测试配置已停用"));
            }
            let schedule_db = db.clone();
            let config = config.clone();
            let allowed = blocking::run("iq_test_schedule_check", move || {
                let conn = schedule_db.open_connection()?;
                store::automatic_schedule_allowed(
                    &conn,
                    &config,
                    crate::shared::time::now_unix_millis(),
                )
            })
            .await?;
            if !allowed {
                return Err(AppError::new(
                    "IQ_TEST_ERROR",
                    "自动智商测试已达到本日上限或进入静音时段",
                ));
            }
        }
        let load_db = db.clone();
        let global = blocking::run("iq_test_global_settings_load", move || {
            let conn = load_db.open_connection()?;
            store::get_global_settings(&conn)
        })
        .await?;
        let load_db = db.clone();
        let (provider_name, cli_key, target_cli_key, default_model) =
            blocking::run("iq_test_provider_target_load", move || {
                let conn = load_db.open_connection()?;
                store::load_provider_target_meta(&conn, provider_id)
            })
            .await?;
        let conditions = request.conditions.as_ref();
        let configured_model = [config.test_model.as_deref(), default_model.as_deref()]
            .into_iter()
            .flatten()
            .map(str::trim)
            .find(|value| !value.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| iq_test::default_test_model(&target_cli_key).to_owned());
        let manual_model_override = request
            .model_override
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let model = manual_model_override
            .map(str::to_owned)
            .unwrap_or_else(|| configured_model.clone());
        let cases_db = db.clone();
        let configured_case_ids = request.case_uuids.as_deref().unwrap_or(&config.case_uuids);
        let cursor = config.round_robin_cursor;
        let all_cases = blocking::run("iq_test_cases_load", move || {
            let conn = cases_db.open_connection()?;
            store::list_cases(&conn)
        })
        .await?;
        let mut cases: Vec<IqTestCase> = all_cases
            .into_iter()
            .filter(|case| case.enabled && configured_case_ids.contains(&case.case_uuid))
            .collect();
        if cases.is_empty()
            || request
                .case_uuids
                .as_ref()
                .is_some_and(|ids| ids.len() != cases.len())
        {
            return Err(AppError::new(
                "IQ_TEST_ERROR",
                "供应商未绑定任何已启用的智商测试题",
            ));
        }
        let advance_cursor =
            request.case_uuids.is_none() && config.suite_mode == IqSuiteMode::RoundRobin;
        if advance_cursor {
            let index = usize::try_from(cursor).unwrap_or(0) % cases.len();
            cases = vec![cases.remove(index)];
        }
        let case_uuids = cases
            .iter()
            .map(|case| case.case_uuid.clone())
            .collect::<Vec<_>>();
        let reasoning_effort_override = request
            .reasoning_effort_override
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        let reasoning_effort = conditions.map_or_else(
            || reasoning_effort_override.or_else(|| config.reasoning_effort.clone()),
            |value| value.reasoning_effort.clone(),
        );
        let client_simulation_mode = conditions.map_or(config.client_simulation_mode, |value| {
            value.client_simulation_mode
        });
        let step_total = cases.len() as u16;
        self.upsert_active_run(ActiveIqRunSnapshot {
            provider_id,
            provider_name,
            cli_key,
            trigger_source: request.trigger,
            tested_model: Some(model.clone()),
            started_at_ms: progress_started,
            phase: "preparing".into(),
            step_index: 0,
            step_total,
            step_label: "准备测试".into(),
            active_trace_id: None,
            completed_tokens: 0,
            completed_cases: Vec::new(),
        });
        self.emit_run_progress(
            &app,
            request.trigger,
            IqRunProgressEvent {
                provider_id,
                kind: "iq_run".into(),
                phase: "preparing".into(),
                step_index: 0,
                step_total,
                step_label: "准备测试".into(),
                started_at_ms: progress_started,
                active_trace_id: None,
                completed_tokens: 0,
                done: false,
                trigger_source: None,
            },
        );

        let judge_db = db.clone();
        let judge_provider_uuid = config.judge_provider_uuid.clone();
        let judge_model = config.judge_model.clone();
        let global_provider_uuid = global.default_judge_provider_uuid.clone();
        let global_model = global.default_judge_model.clone();
        let judge_target = if cases
            .iter()
            .any(|case| matches!(case.eval_mode, IqEvalMode::LlmJudge | IqEvalMode::Hybrid))
        {
            match blocking::run("iq_test_judge_target_load", move || {
                let conn = judge_db.open_connection()?;
                judge::resolve_judge_target(
                    &conn,
                    judge_provider_uuid.as_deref(),
                    judge_model.as_deref(),
                    global_provider_uuid.as_deref(),
                    global_model.as_deref(),
                )
            })
            .await
            {
                Ok(target) => Some(target),
                Err(error) => {
                    tracing::warn!("IQ-test judge unavailable: {error}");
                    None
                }
            }
        } else {
            None
        };
        let started_at_ms = crate::shared::time::now_unix_millis();
        let trace_id = crate::shared::uuid::new_uuid_v4();
        let initial_fingerprint_expected_target = conditions.map_or_else(
            || config.fingerprint_expected_target.clone(),
            |value| value.fingerprint_expected_target.clone(),
        );
        let fingerprint_min_confidence =
            conditions.map_or(config.fingerprint_min_confidence, |value| {
                value
                    .fingerprint_min_confidence
                    .unwrap_or(config.fingerprint_min_confidence)
            });
        let concurrency = usize::from(global.fingerprint_concurrency.clamp(1, 3));
        let run_env = Arc::new(SharedRunEnv {
            app: app.clone(),
            db: db.clone(),
            preview: preview.clone(),
            provider_id: request.provider_id,
            model: Arc::from(model.as_str()),
            configured_model: Arc::from(configured_model.as_str()),
            model_override: manual_model_override.map(Arc::from),
            is_retest: conditions.is_some(),
            judge_target: judge_target.map(Arc::new),
            reasoning_effort: reasoning_effort.as_deref().map(Arc::from),
            client_simulation_mode,
            trigger: request.trigger,
            progress_started_at_ms: progress_started,
            fingerprint_expected_target: initial_fingerprint_expected_target.clone(),
            fingerprint_min_confidence,
            provider_semaphore: Arc::new(Semaphore::new(concurrency)),
            progress: Arc::new(Mutex::new(RunProgressTracker::new(concurrency, step_total))),
        });

        let dispatch_order = order_case_indices_for_dispatch(&cases, concurrency);
        let explicit_obs_flags: Vec<bool> = cases
            .iter()
            .map(|case| {
                config.enabled && config.case_uuids.iter().any(|uuid| uuid == &case.case_uuid)
            })
            .collect();
        let mut completed_slots: Vec<(usize, IqCaseResult, Option<ProviderIqArtifactView>)> =
            Vec::with_capacity(cases.len());

        if concurrency <= 1 || cases.len() <= 1 {
            for (case_index, case) in cases.into_iter().enumerate() {
                let explicit_obs = explicit_obs_flags[case_index];
                let (case_result, artifact) = self
                    .run_case(Arc::clone(&run_env), case_index, &case, explicit_obs)
                    .await;
                let (completed_tokens, event) = {
                    let mut tracker = run_env.progress.lock_or_recover();
                    let tokens = tracker.complete_case(case_index);
                    let event =
                        tracker.snapshot_event(provider_id, "running_case", progress_started);
                    (tokens, event)
                };
                self.push_active_run_case_result(
                    provider_id,
                    case_result.clone(),
                    completed_tokens,
                );
                self.emit_run_progress(&app, request.trigger, event);
                completed_slots.push((case_index, case_result, artifact));
            }
        } else {
            let mut case_map: HashMap<usize, IqTestCase> = cases.into_iter().enumerate().collect();
            let mut join_set = tokio::task::JoinSet::new();
            for case_index in dispatch_order {
                let Some(case) = case_map.remove(&case_index) else {
                    continue;
                };
                let explicit_obs = explicit_obs_flags[case_index];
                let runtime = self.clone();
                let task_env = Arc::clone(&run_env);
                join_set.spawn(async move {
                    let (case_result, artifact) = runtime
                        .run_case(task_env, case_index, &case, explicit_obs)
                        .await;
                    (case_index, case_result, artifact)
                });
            }
            while let Some(joined) = join_set.join_next().await {
                match joined {
                    Ok((case_index, case_result, artifact)) => {
                        let (completed_tokens, event) = {
                            let mut tracker = run_env.progress.lock_or_recover();
                            let tokens = tracker.complete_case(case_index);
                            let event = tracker.snapshot_event(
                                provider_id,
                                "running_case",
                                progress_started,
                            );
                            (tokens, event)
                        };
                        self.push_active_run_case_result(
                            provider_id,
                            case_result.clone(),
                            completed_tokens,
                        );
                        self.emit_run_progress(&app, request.trigger, event);
                        completed_slots.push((case_index, case_result, artifact));
                    }
                    Err(error) => {
                        tracing::warn!(provider_id, "IQ-test concurrent case task failed: {error}");
                    }
                }
            }
        }

        completed_slots.sort_by_key(|(case_index, _, _)| *case_index);
        let mut case_results = Vec::with_capacity(completed_slots.len());
        let mut artifacts = Vec::new();
        let mut effective_fingerprint_expected_target = initial_fingerprint_expected_target;
        for (_, case_result, artifact) in completed_slots {
            if let Some(fingerprint) = &case_result.fingerprint {
                effective_fingerprint_expected_target.clone_from(&fingerprint.expected_target);
            }
            if let Some(artifact) = artifact {
                artifacts.push(artifact);
            }
            case_results.push(case_result);
        }
        let verdicts: Vec<IqVerdict> = case_results.iter().map(|result| result.verdict).collect();
        let overall_verdict = iq_test::evaluator::aggregate_verdict(&verdicts);
        let usage = case_results
            .iter()
            .filter_map(|result| result.usage.as_ref())
            .fold(IqTokenUsage::default(), |mut total, usage| {
                total.input_tokens = total.input_tokens.saturating_add(usage.input_tokens);
                total.output_tokens = total.output_tokens.saturating_add(usage.output_tokens);
                total.reasoning_tokens = total
                    .reasoning_tokens
                    .saturating_add(usage.reasoning_tokens);
                total.cache_read_tokens = total
                    .cache_read_tokens
                    .saturating_add(usage.cache_read_tokens);
                total.total_tokens = total.total_tokens.saturating_add(usage.total_tokens);
                total
            });
        let scores: Vec<u8> = case_results
            .iter()
            .filter_map(|result| result.score)
            .collect();
        let overall_score = (!scores.is_empty()).then(|| {
            (scores.iter().map(|score| u16::from(*score)).sum::<u16>() / scores.len() as u16) as u8
        });
        let summary = if overall_verdict == IqVerdict::Pass {
            "智商测试通过".to_string()
        } else {
            case_results
                .iter()
                .find(|result| result.verdict == overall_verdict)
                .map_or(
                    "部分题目传输失败，无法确认题组通过",
                    |result| result.reason.as_str(),
                )
                .chars()
                .take(200)
                .collect()
        };
        let run_conditions = IqRunConditions {
            tested_model: Some(model.clone()),
            fingerprint_expected_target: effective_fingerprint_expected_target,
            fingerprint_min_confidence: Some(conditions.map_or(
                config.fingerprint_min_confidence,
                |value| {
                    value
                        .fingerprint_min_confidence
                        .unwrap_or(config.fingerprint_min_confidence)
                },
            )),
            case_uuids,
            reasoning_effort,
            client_simulation_mode,
        };
        let run_conditions_json = serde_json::to_string(&run_conditions).map_err(|error| {
            AppError::new("IQ_TEST_ERROR", format!("运行条件编码失败：{error}"))
        })?;
        let finished_at_ms = crate::shared::time::now_unix_millis();
        let completed_case_count = case_results.len() as u16;
        let completed_token_count = usage.total_tokens;
        let _writes = self.lock_writes().await;
        let transition = {
            let providers = self.shared.providers.lock().await;
            let state = &providers[&provider_id];
            if state.generation != generation {
                return Err(AppError::new(
                    "IQ_TEST_STALE_RUN",
                    "智商测试配置已更新，本次结果已丢弃",
                ));
            }
            transition_for(
                state.abnormal,
                state.consecutive_abnormal,
                overall_verdict,
                &config,
            )
        };
        let should_quarantine =
            config.enabled && config.quarantine_enabled && transition.should_quarantine;
        let max_duration = config.quarantine_max_duration_minutes;
        let trigger = request.trigger;
        let (detail, quarantine) = blocking::run("iq_test_run_persist", move || -> AppResult<_> {
            let mut conn = db.open_connection()?;
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|error| crate::shared::error::db_err!("failed to start IQ-test write: {error}"))?;
            let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM providers WHERE id = ?1 AND enabled = 1)", [provider_id], |row| row.get(0))
                .map_err(|error| crate::shared::error::db_err!("failed to check IQ-test provider before write: {error}"))?;
            if !exists {
                return Err(AppError::new("IQ_TEST_STALE_RUN", "供应商已停用，本次结果已丢弃"));
            }
            let run_id = store::insert_run(&tx, &store::IqRunInput {
                provider_id, trace_id: &trace_id, trigger, started_at_ms, finished_at_ms,
                tested_model: Some(&model), verdict: overall_verdict, score: overall_score,
                summary: &summary, case_results: &case_results, usage: &usage,
                run_conditions_json: &run_conditions_json,
            })?;
            for mut artifact in artifacts {
                artifact.run_id = run_id;
                store::insert_artifact(&tx, &artifact)?;
            }
            if advance_cursor {
                tx.execute("UPDATE provider_iq_configs SET round_robin_cursor = round_robin_cursor + 1 WHERE provider_id = ?1", [provider_id])
                    .map_err(|error| crate::shared::error::db_err!("failed to advance IQ-test cursor: {error}"))?;
            }
            let active = if overall_verdict == IqVerdict::Pass {
                store::clear_quarantine(&tx, provider_id)?;
                None
            } else {
                let existing = store::quarantine_expiry(&tx, provider_id)?;
                if should_quarantine && existing.is_none() {
                    store::set_quarantine(&tx, provider_id, Some(run_id), overall_verdict, &summary,
                        transition.consecutive_abnormal, max_duration)?;
                    store::quarantine_expiry(&tx, provider_id)?
                } else {
                    existing
                }
            };
            let detail = store::get_run_detail(&tx, run_id)?;
            tx.commit().map_err(|error| crate::shared::error::db_err!("failed to commit IQ-test run: {error}"))?;
            Ok((detail, active))
        }).await?;
        self.remove_active_run(provider_id);
        if overall_verdict.is_carry_forward_verdict() {
            if let Some(expiry) = quarantine {
                crate::app::gateway_runtime_access::app_gateway_set_iq_quarantined(
                    &app,
                    provider_id,
                    expiry,
                );
            } else {
                crate::app::gateway_runtime_access::app_gateway_clear_iq_quarantine(
                    &app,
                    provider_id,
                );
            }
            let mut providers = self.shared.providers.lock().await;
            let state = providers
                .get_mut(&provider_id)
                .expect("claimed provider schedule exists");
            state.abnormal = transition.abnormal || quarantine.is_some();
            state.consecutive_abnormal = transition.consecutive_abnormal;
        }
        emit_update(
            &app,
            IqTestUpdatedEvent {
                provider_id,
                run_id: Some(detail.summary.id),
                overall_verdict: Some(overall_verdict),
                is_quarantined: quarantine.is_some(),
            },
        );
        self.emit_run_progress(
            &app,
            request.trigger,
            IqRunProgressEvent {
                provider_id,
                kind: "iq_run".into(),
                phase: "done".into(),
                step_index: completed_case_count,
                step_total: completed_case_count,
                step_label: "测试完成".into(),
                started_at_ms: progress_started,
                active_trace_id: None,
                completed_tokens: completed_token_count,
                done: true,
                trigger_source: None,
            },
        );
        Ok(detail)
    }

    async fn run_case(
        &self,
        env: Arc<SharedRunEnv>,
        case_index: usize,
        case: &IqTestCase,
        config_has_explicit_observation_intent: bool,
    ) -> (IqCaseResult, Option<ProviderIqArtifactView>) {
        if case.case_kind == IqCaseKind::Fingerprint {
            return self
                .run_fingerprint_case(
                    env,
                    case_index,
                    case,
                    config_has_explicit_observation_intent,
                )
                .await;
        }
        let app = &env.app;
        let db = &env.db;
        let preview = &env.preview;
        let provider_id = env.provider_id;
        let trigger = env.trigger;
        let progress_started_at_ms = env.progress_started_at_ms;
        let case_trace_id = crate::shared::uuid::new_uuid_v4();

        let Ok(permit) = env.provider_semaphore.clone().acquire_owned().await else {
            return (
                case_error(
                    case,
                    IqVerdict::TransportError,
                    "并发测试信号量已关闭".into(),
                ),
                None,
            );
        };
        {
            let event = {
                let mut tracker = env.progress.lock_or_recover();
                tracker.set_activity(case_index, case.name.clone());
                tracker.start_trace(case_trace_id.clone());
                tracker.snapshot_event(provider_id, "running_case", progress_started_at_ms)
            };
            self.emit_run_progress(app, trigger, event);
        }
        let request = IqTransportRequest {
            provider_id,
            source: crate::gateway::GatewayInternalSource::IqTest,
            preassigned_trace_id: Some(case_trace_id.clone()),
            model: env.model.to_string(),
            prompt: case.prompt.clone(),
            system_prompt: None,
            max_tokens: case.max_tokens,
            timeout_secs: case.timeout_secs,
            temperature: case.temperature,
            images: Vec::new(),
            reasoning_effort: env.reasoning_effort.as_deref().map(str::to_owned),
            client_simulation_mode: env.client_simulation_mode,
        };
        let transport_result = transport::send(app, db.clone(), &request).await;
        // Release provider concurrency slot immediately so other queued cases or fingerprint
        // probes can start while this case runs local capture or external AI judging.
        drop(permit);
        let response = match transport_result {
            Ok(response) => response,
            Err(error) => {
                let event = {
                    let mut tracker = env.progress.lock_or_recover();
                    tracker.finish_trace(&case_trace_id);
                    tracker.snapshot_event(provider_id, "running_case", progress_started_at_ms)
                };
                self.emit_run_progress(app, trigger, event);
                return (
                    case_error(case, IqVerdict::TransportError, error.message),
                    None,
                );
            }
        };
        let answer = response.text;
        let token_delta = response
            .usage
            .as_ref()
            .map_or(0, |usage| usage.total_tokens);
        {
            let event = {
                let mut tracker = env.progress.lock_or_recover();
                tracker.finish_trace(&case_trace_id);
                tracker.add_tokens(token_delta);
                tracker.snapshot_event(provider_id, "running_case", progress_started_at_ms)
            };
            self.emit_run_progress(app, trigger, event);
        }
        let is_visual = case.case_kind == IqCaseKind::VisualHtml;
        let artifact_html = is_visual
            .then(|| iq_test::evaluator::extract_html_or_svg(&answer))
            .flatten();
        let rule = match case.eval_mode {
            IqEvalMode::Exact => Some(iq_test::evaluator::evaluate_exact(
                &answer,
                &case.eval_config_json,
            )),
            IqEvalMode::KeywordRegex | IqEvalMode::Hybrid => Some(
                iq_test::evaluator::evaluate_keyword_regex(&answer, &case.eval_config_json),
            ),
            IqEvalMode::LlmJudge => None,
            IqEvalMode::Fingerprint => None,
        };
        let output_limited = matches!(
            response.finish_reason.as_deref(),
            Some("length" | "max_tokens")
        );
        let complete_visual = artifact_html.as_deref().is_some_and(|html| {
            let lower = html.to_ascii_lowercase();
            if lower.trim_start().starts_with("<svg") {
                lower.contains("</svg>") || lower.trim_end().ends_with("/>")
            } else {
                lower.contains("</html>")
            }
        });
        let complete_answer = if is_visual {
            complete_visual
        } else if !output_limited {
            false
        } else {
            match (&rule, case.eval_mode) {
                (Some(Ok(verdict)), IqEvalMode::Exact) => {
                    iq_test::evaluator::has_complete_exact_answer(
                        &answer,
                        &case.eval_config_json,
                        *verdict,
                    )
                    .unwrap_or(false)
                }
                (Some(Ok(IqVerdict::Pass)), IqEvalMode::KeywordRegex | IqEvalMode::Hybrid) => true,
                _ => false,
            }
        };
        let truncated =
            iq_test::evaluator::is_truncated(response.finish_reason.as_deref(), complete_answer);
        let mut frames = Vec::new();
        let mut contact_sheet: Option<InlinePngImage> = None;
        let mut avg_motion_percent: Option<f64> = None;
        let mut runtime_errors = Vec::new();
        let mut judge_mode = IqJudgeMode::None;
        let mut score = None;
        let (verdict, reason) = if truncated {
            (
                IqVerdict::Truncated,
                "回答因输出上限截断，未计为降智".into(),
            )
        } else if is_visual && artifact_html.is_none() {
            (IqVerdict::Fail, "未输出可渲染的 HTML/SVG 代码".into())
        } else {
            match (rule, env.judge_target.as_deref()) {
                (Some(Err(error)), _) => (IqVerdict::JudgeError, error),
                (Some(Ok(verdict)), _)
                    if verdict != IqVerdict::Pass || case.eval_mode != IqEvalMode::Hybrid =>
                {
                    let reason = match verdict {
                        IqVerdict::Pass => "规则校验通过",
                        IqVerdict::Review => "缺少有效的最终答案行，或多行答案不一致",
                        _ => "规则校验未通过",
                    };
                    (verdict, reason.into())
                }
                (_, Some(target)) => {
                    if is_visual {
                        let event = {
                            let mut tracker = env.progress.lock_or_recover();
                            tracker.set_activity(case_index, format!("{} · 抓取画面", case.name));
                            tracker.snapshot_event(
                                provider_id,
                                "capturing_visual",
                                progress_started_at_ms,
                            )
                        };
                        self.emit_run_progress(app, trigger, event);
                    }
                    let response = if let Some(html) = artifact_html.as_deref() {
                        let captured = self
                            .capture_visual(app, preview, html, case.capture_frame_count)
                            .await;
                        if captured.ok {
                            frames = captured.frames;
                            contact_sheet = captured.contact_sheet;
                            avg_motion_percent = captured.avg_motion_percent;
                        } else {
                            tracing::warn!(
                                provider_id,
                                case_uuid = %case.case_uuid,
                                reason = captured.reason.as_deref().unwrap_or("unknown"),
                                "IQ visual capture failed, falling back to source judge"
                            );
                        }
                        runtime_errors = captured.runtime_errors.unwrap_or_default();
                        html
                    } else {
                        &answer
                    };
                    let reference_images = if is_visual && !frames.is_empty() {
                        self.load_or_capture_reference_images(app, db, preview, case, false)
                            .await
                    } else {
                        Vec::new()
                    };
                    let low_reference_images = if is_visual && !frames.is_empty() {
                        self.load_or_capture_reference_images(app, db, preview, case, true)
                            .await
                    } else {
                        Vec::new()
                    };
                    let mut fallback_images = Vec::new();
                    if let Some(ref_primary) = reference_images.first() {
                        fallback_images.push(ref_primary.clone());
                    }
                    if let Some(low_ref_primary) = low_reference_images.first() {
                        fallback_images.push(low_ref_primary.clone());
                    }
                    if let Some(candidate_primary) = frames.first() {
                        fallback_images.push(candidate_primary.clone());
                    }
                    if let Some(sheet) = contact_sheet.as_ref() {
                        fallback_images.push(sheet.clone());
                    }
                    let judge_trace_id = crate::shared::uuid::new_uuid_v4();
                    {
                        let event = {
                            let mut tracker = env.progress.lock_or_recover();
                            tracker.set_activity(case_index, format!("{} · AI 裁判", case.name));
                            tracker.start_trace(judge_trace_id.clone());
                            tracker.snapshot_event(provider_id, "judging", progress_started_at_ms)
                        };
                        self.emit_run_progress(app, trigger, event);
                    }
                    let judged = judge::judge(
                        app,
                        db.clone(),
                        judge::JudgeInput {
                            target,
                            question: &case.prompt,
                            response,
                            eval_config_json: &case.eval_config_json,
                            timeout_secs: case.timeout_secs,
                            visual_case: is_visual,
                            images: frames.clone(),
                            reference_images,
                            reference_score: case.reference_score,
                            low_reference_images,
                            low_reference_score: case.low_reference_score,
                            fallback_images,
                            avg_motion_percent,
                            runtime_errors: &runtime_errors,
                            preassigned_trace_id: Some(judge_trace_id.clone()),
                        },
                    )
                    .await;
                    env.progress.lock_or_recover().finish_trace(&judge_trace_id);
                    score = judged.score;
                    judge_mode = judged.mode;
                    (judged.verdict, judged.reason)
                }
                (_, None) => {
                    if is_visual {
                        judge_mode = IqJudgeMode::SourceFallback;
                    }
                    (IqVerdict::JudgeError, "未配置可信裁判".into())
                }
            }
        };
        let artifact = artifact_html
            .as_ref()
            .map(|content_text| ProviderIqArtifactView {
                id: 0,
                run_id: 0,
                provider_id,
                case_uuid: case.case_uuid.clone(),
                case_name: case.name.clone(),
                created_at_ms: crate::shared::time::now_unix_millis(),
                artifact_kind: if content_text
                    .trim_start()
                    .to_ascii_lowercase()
                    .starts_with("<svg")
                {
                    IqArtifactKind::Svg
                } else {
                    IqArtifactKind::Html
                },
                content_text: content_text.clone(),
                preview_frame_png_base64: frames.first().map(|frame| frame.base64.clone()),
                preview_sheet_base64: contact_sheet.map(|sheet| sheet.base64),
                judge_mode,
                judge_verdict: verdict,
                judge_score: score,
                judge_reason: reason.clone(),
                runtime_errors,
                is_protected: false,
            });
        (
            IqCaseResult {
                case_uuid: case.case_uuid.clone(),
                case_name: case.name.clone(),
                verdict,
                score,
                reason,
                response_text: answer,
                extracted_artifact: artifact_html,
                judge_mode,
                reasoning_chars: response.reasoning_chars,
                reasoning_preview: response.reasoning_preview,
                finish_reason: response.finish_reason,
                response_model: response.response_model,
                usage: response.usage,
                fingerprint: None,
            },
            artifact,
        )
    }

    async fn run_fingerprint_case(
        &self,
        env: Arc<SharedRunEnv>,
        case_index: usize,
        case: &IqTestCase,
        config_has_explicit_observation_intent: bool,
    ) -> (IqCaseResult, Option<ProviderIqArtifactView>) {
        let app = &env.app;
        let db = &env.db;
        let provider_id = env.provider_id;
        let trigger = env.trigger;
        let progress_started_at_ms = env.progress_started_at_ms;
        let manual = trigger == IqTriggerSource::Manual;
        {
            let event = {
                let mut tracker = env.progress.lock_or_recover();
                tracker.set_activity(case_index, "准备指纹参考库".into());
                tracker.snapshot_event(provider_id, "preparing", progress_started_at_ms)
            };
            self.emit_run_progress(app, trigger, event);
        }
        let mut reference = match crate::domain::iq_test::fingerprint::bank::load_cached(app).await
        {
            Ok(reference) => reference,
            Err(error) => {
                tracing::warn!("IQ fingerprint cache read failed: {error}");
                None
            }
        };
        if reference.is_none() && manual {
            match crate::domain::iq_test::fingerprint::bank::ensure_synced(app, false).await {
                Ok(data) => reference = Some(data),
                Err(error) => tracing::warn!("IQ fingerprint bank sync failed: {error}"),
            }
        }
        let resolved_target = if manual && !env.is_retest {
            iq_test::evaluator::resolve_manual_fingerprint_expected_target(
                iq_test::evaluator::ManualFingerprintTargetResolution {
                    tested_model: &env.model,
                    configured_model: &env.configured_model,
                    model_override: env.model_override.as_deref(),
                    config_expected_target: env.fingerprint_expected_target.as_deref(),
                    config_has_explicit_observation_intent,
                    reference_models: reference.as_ref().map(|data| data.models.as_slice()),
                },
            )
        } else {
            iq_test::evaluator::ResolvedFingerprintTarget {
                expected_target: env.fingerprint_expected_target.clone(),
                auto_aligned_missing_in_bank: false,
            }
        };
        let effective_expected_target = resolved_target.expected_target;
        if reference.is_none() {
            let (verdict, score, reason, fingerprint) = iq_test::evaluator::evaluate_fingerprint_case(
                iq_test::evaluator::FingerprintCaseEvaluation {
                    trigger,
                    decision: crate::domain::iq_test::fingerprint::ProviderIqFingerprintDecision::Error,
                    top_k: &[],
                    expected_target: effective_expected_target.as_deref(),
                    min_confidence: env.fingerprint_min_confidence,
                    valid_samples: 0,
                    transport_failed: false,
                    truncated: false,
                    bank_version: None,
                },
            );
            return (
                IqCaseResult {
                    case_uuid: case.case_uuid.clone(),
                    case_name: case.name.clone(),
                    verdict,
                    score,
                    reason,
                    response_text: String::new(),
                    extracted_artifact: None,
                    judge_mode: IqJudgeMode::None,
                    reasoning_chars: 0,
                    reasoning_preview: None,
                    finish_reason: None,
                    response_model: None,
                    usage: Some(IqTokenUsage::default()),
                    fingerprint: Some(fingerprint),
                },
                None,
            );
        }
        let challenges = crate::domain::iq_test::fingerprint::generate_case_challenges();
        let counts = challenges.each_ref().map(|challenge| challenge.1);
        let mut texts = [String::new(), String::new(), String::new()];
        let mut sample_errors = 0_u8;
        let mut valid_samples = 0_u8;
        let mut saw_truncation = false;
        let mut response_model = None;
        let mut finish_reason = None;
        let mut usage = IqTokenUsage::default();
        {
            let event = {
                let mut tracker = env.progress.lock_or_recover();
                tracker.set_activity(case_index, "模型指纹 0/3".into());
                tracker.snapshot_event(provider_id, "sampling_fingerprint", progress_started_at_ms)
            };
            self.emit_run_progress(app, trigger, event);
        }
        let mut join_set = tokio::task::JoinSet::new();
        for (index, (prompt, expected_count)) in challenges.into_iter().enumerate() {
            let sample_trace_id = crate::shared::uuid::new_uuid_v4();
            let task_semaphore = Arc::clone(&env.provider_semaphore);
            let task_progress = Arc::clone(&env.progress);
            let task_runtime = self.clone();
            let task_app = app.clone();
            let task_db = db.clone();
            let task_model = env.model.to_string();
            let task_effort = env.reasoning_effort.as_deref().map(str::to_owned);
            let client_simulation_mode = env.client_simulation_mode;
            let max_tokens = case.max_tokens;
            let timeout_secs = case.timeout_secs;
            let temperature = case.temperature;
            join_set.spawn(async move {
                let Ok(permit) = task_semaphore.acquire_owned().await else {
                    return (
                        index,
                        expected_count,
                        sample_trace_id,
                        Err(IqTransportError {
                            message: "并发采样信号量已关闭".into(),
                        }),
                    );
                };
                {
                    let event = {
                        let mut tracker = task_progress.lock_or_recover();
                        tracker.start_trace(sample_trace_id.clone());
                        tracker.snapshot_event(
                            provider_id,
                            "sampling_fingerprint",
                            progress_started_at_ms,
                        )
                    };
                    task_runtime.emit_run_progress(&task_app, trigger, event);
                }
                let response = transport::send(
                    &task_app,
                    task_db,
                    &IqTransportRequest {
                        provider_id,
                        source: crate::gateway::GatewayInternalSource::IqFingerprint,
                        preassigned_trace_id: Some(sample_trace_id.clone()),
                        model: task_model,
                        prompt,
                        system_prompt: None,
                        max_tokens,
                        timeout_secs,
                        temperature,
                        images: Vec::new(),
                        reasoning_effort: task_effort,
                        client_simulation_mode,
                    },
                )
                .await;
                drop(permit);
                (index, expected_count, sample_trace_id, response)
            });
        }
        let mut completed_samples = 0_u16;
        while let Some(joined) = join_set.join_next().await {
            completed_samples = completed_samples.saturating_add(1);
            let mut sample_tokens = 0_u64;
            let mut finished_trace = None;
            match joined {
                Ok((index, expected_count, sample_trace_id, Ok(response))) => {
                    finished_trace = Some(sample_trace_id);
                    if crate::domain::iq_test::fingerprint::is_valid_case_sample(
                        &response.text,
                        expected_count,
                    ) {
                        valid_samples += 1;
                    }
                    saw_truncation |= iq_test::evaluator::fingerprint_finish_reason_truncated(
                        response.finish_reason.as_deref(),
                    );
                    if response_model.is_none() {
                        response_model = response.response_model;
                    }
                    if finish_reason.is_none() {
                        finish_reason = response.finish_reason;
                    }
                    if let Some(sample_usage) = response.usage {
                        sample_tokens = sample_usage.total_tokens;
                        usage.input_tokens =
                            usage.input_tokens.saturating_add(sample_usage.input_tokens);
                        usage.output_tokens = usage
                            .output_tokens
                            .saturating_add(sample_usage.output_tokens);
                        usage.reasoning_tokens = usage
                            .reasoning_tokens
                            .saturating_add(sample_usage.reasoning_tokens);
                        usage.cache_read_tokens = usage
                            .cache_read_tokens
                            .saturating_add(sample_usage.cache_read_tokens);
                        usage.total_tokens =
                            usage.total_tokens.saturating_add(sample_usage.total_tokens);
                    }
                    texts[index] = response.text;
                }
                Ok((_, _, sample_trace_id, Err(error))) => {
                    finished_trace = Some(sample_trace_id);
                    sample_errors += 1;
                    tracing::warn!(
                        provider_id,
                        "IQ fingerprint sample failed: {}",
                        error.message
                    );
                }
                Err(error) => {
                    sample_errors += 1;
                    tracing::warn!(provider_id, "IQ fingerprint sample join failed: {error}");
                }
            }
            let event = {
                let mut tracker = env.progress.lock_or_recover();
                if let Some(trace) = finished_trace.as_deref() {
                    tracker.finish_trace(trace);
                }
                if sample_tokens > 0 {
                    tracker.add_tokens(sample_tokens);
                }
                tracker.set_activity(case_index, format!("模型指纹 {completed_samples}/3"));
                tracker.snapshot_event(provider_id, "sampling_fingerprint", progress_started_at_ms)
            };
            self.emit_run_progress(app, trigger, event);
        }
        let (decision, top_k) = match reference.as_ref() {
            Some(data) => crate::domain::iq_test::fingerprint::analyze_case_samples(
                [&texts[0], &texts[1], &texts[2]],
                counts,
                data,
            )
            .unwrap_or_else(|error| {
                tracing::warn!("IQ fingerprint scoring failed: {error}");
                (
                    crate::domain::iq_test::fingerprint::ProviderIqFingerprintDecision::Error,
                    Vec::new(),
                )
            }),
            None => (
                crate::domain::iq_test::fingerprint::ProviderIqFingerprintDecision::Error,
                Vec::new(),
            ),
        };
        let (verdict, score, mut reason, fingerprint) =
            iq_test::evaluator::evaluate_fingerprint_case(
                iq_test::evaluator::FingerprintCaseEvaluation {
                    trigger,
                    decision,
                    top_k: &top_k,
                    expected_target: effective_expected_target.as_deref(),
                    min_confidence: env.fingerprint_min_confidence,
                    valid_samples,
                    transport_failed: sample_errors == 3,
                    truncated: saw_truncation,
                    bank_version: reference.as_ref().map(|data| data.built_at.clone()),
                },
            );
        if resolved_target.auto_aligned_missing_in_bank
            && verdict == IqVerdict::Review
            && sample_errors < 3
            && !(valid_samples < 3 && saw_truncation)
        {
            reason = format!(
                "手动测试模型「{}」未在参考指纹库中匹配到基线，本次仅观测待复核",
                env.model
            );
        }
        let result = IqCaseResult {
            case_uuid: case.case_uuid.clone(),
            case_name: case.name.clone(),
            verdict,
            score,
            reason,
            response_text: texts
                .into_iter()
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>()
                .join("\n\n"),
            extracted_artifact: None,
            judge_mode: IqJudgeMode::None,
            reasoning_chars: 0,
            reasoning_preview: None,
            finish_reason,
            response_model,
            usage: Some(usage),
            fingerprint: Some(fingerprint),
        };
        (result, None)
    }

    async fn load_or_capture_reference_images(
        &self,
        app: &tauri::AppHandle,
        db: &db::Db,
        preview: &crate::app::iq_preview_server::IqPreviewServer,
        case: &IqTestCase,
        is_low: bool,
    ) -> Vec<InlinePngImage> {
        let raw_html = if is_low {
            case.low_reference_artifact_html.as_deref()
        } else {
            case.reference_artifact_html.as_deref()
        };
        let Some(ref_html) = raw_html.map(str::trim).filter(|value| !value.is_empty()) else {
            return Vec::new();
        };
        let expected_hash = sha256_hex(ref_html);
        let cache_db = db.clone();
        let case_uuid = case.case_uuid.clone();
        if let Ok(Some(raw_json)) = blocking::run("iq_test_ref_preview_load", move || {
            let conn = cache_db.open_connection()?;
            store::get_case_reference_preview_frames(&conn, &case_uuid, is_low)
        })
        .await
        {
            if let Ok(cached) = serde_json::from_str::<CachedReferencePreview>(&raw_json) {
                if cached.cache_version == REFERENCE_PREVIEW_CACHE_VERSION
                    && cached.html_sha256 == expected_hash
                    && !cached.images.is_empty()
                {
                    return cached.images;
                }
            }
        }
        let captured = self.capture_visual(app, preview, ref_html, 6).await;
        if !captured.ok || captured.frames.is_empty() {
            tracing::warn!(
                case_uuid = %case.case_uuid,
                is_low,
                reason = captured.reason.as_deref().unwrap_or("empty frames"),
                "IQ reference visual capture failed"
            );
            return Vec::new();
        }
        let mut images = Vec::with_capacity(2);
        if let Some(primary) = captured.frames.into_iter().next() {
            images.push(primary);
        }
        if let Some(sheet) = captured.contact_sheet {
            images.push(sheet);
        }
        if let Ok(serialized) = serde_json::to_string(&CachedReferencePreview {
            cache_version: REFERENCE_PREVIEW_CACHE_VERSION,
            html_sha256: expected_hash,
            images: images.clone(),
        }) {
            let save_db = db.clone();
            let save_case_uuid = case.case_uuid.clone();
            if let Err(error) = blocking::run("iq_test_ref_preview_save", move || {
                let conn = save_db.open_connection()?;
                store::set_case_reference_preview_frames(
                    &conn,
                    &save_case_uuid,
                    Some(&serialized),
                    is_low,
                )
            })
            .await
            {
                tracing::warn!("failed to persist IQ reference preview cache: {error}");
            }
        }
        images
    }

    async fn capture_visual(
        &self,
        app: &tauri::AppHandle,
        preview: &crate::app::iq_preview_server::IqPreviewServer,
        html: &str,
        max_frames: u8,
    ) -> IqVisualCaptureResult {
        let _capture_guard = self.shared.capture_lock.lock().await;
        let has_main_window = app.get_webview_window("main").is_some();
        let webview_alive = app
            .try_state::<crate::app::heartbeat_watchdog::HeartbeatWatchdogState>()
            .is_none_or(|state| state.is_webview_alive());
        if let Some(reason) = main_window_capture_block_reason(has_main_window, webview_alive) {
            return failed_capture(reason);
        }
        if let Err(error) = preview.start().await {
            tracing::warn!("IQ capture preview unavailable: {error}");
            return failed_capture("截帧沙箱不可用");
        }
        let frame_count = max_frames.clamp(1, 8);
        let frame_interval_ms: u16 = 320;
        let job_id = crate::shared::uuid::new_uuid_v4();
        let capture_token = crate::shared::uuid::new_uuid_v4();
        let render_url = match preview.register_capture(
            html,
            &capture_token,
            frame_count,
            u32::from(frame_interval_ms),
        ) {
            Ok(url) => url,
            Err(_) => return failed_capture("截帧沙箱不可用"),
        };
        let (sender, receiver) = oneshot::channel();
        self.shared
            .captures
            .lock_or_recover()
            .insert(job_id.clone(), sender);
        let event = IqVisualCaptureRequestEvent {
            job_id: job_id.clone(),
            render_url,
            capture_token,
            max_frames: frame_count,
            frame_interval_ms,
        };
        if let Err(error) = app.emit_to("main", iq_test::IQ_TEST_CAPTURE_REQUEST_EVENT, event) {
            tracing::warn!("failed to emit IQ capture request: {error}");
            self.shared.captures.lock_or_recover().remove(&job_id);
            return failed_capture("截帧请求发送失败");
        }
        match tokio::time::timeout(Duration::from_secs(14), receiver).await {
            Ok(Ok(result)) => result,
            _ => {
                self.shared.captures.lock_or_recover().remove(&job_id);
                failed_capture("视觉截帧超时或失败")
            }
        }
    }

    async fn release(&self, provider_id: i64, generation: u64, config: Option<&ProviderIqConfig>) {
        let mut providers = self.shared.providers.lock().await;
        let state = providers
            .get_mut(&provider_id)
            .expect("claimed provider schedule exists");
        state.running = false;
        if state.generation != generation {
            self.shared.wake.notify_one();
            return;
        }
        let interval = config.map_or(SCHEDULER_TICK, |config| {
            Duration::from_secs(
                60 * u64::from(scheduled_interval_minutes(
                    config.normal_interval_minutes,
                    config.abnormal_interval_minutes,
                    state.abnormal,
                )),
            )
        });
        state.next_due = Instant::now() + interval;
    }
}

fn transition_for(
    abnormal: bool,
    consecutive: u8,
    verdict: IqVerdict,
    config: &ProviderIqConfig,
) -> ScheduleTransition {
    match verdict {
        IqVerdict::Pass => ScheduleTransition {
            abnormal: false,
            consecutive_abnormal: 0,
            should_quarantine: false,
        },
        IqVerdict::Truncated | IqVerdict::Review => ScheduleTransition {
            abnormal,
            consecutive_abnormal: consecutive,
            should_quarantine: false,
        },
        IqVerdict::JudgeError | IqVerdict::TransportError => ScheduleTransition {
            abnormal,
            consecutive_abnormal: consecutive,
            should_quarantine: false,
        },
        IqVerdict::Degraded | IqVerdict::Fail => {
            let triggers = config.quarantine_trigger_level
                == IqQuarantineTriggerLevel::DegradedOrFail
                || verdict == IqVerdict::Fail;
            let count = if triggers {
                consecutive.saturating_add(1).min(5)
            } else {
                0
            };
            ScheduleTransition {
                abnormal: true,
                consecutive_abnormal: count,
                should_quarantine: triggers && count >= config.quarantine_consecutive_failures,
            }
        }
    }
}

fn scheduled_interval_minutes(normal: u16, abnormal: u16, is_abnormal: bool) -> u16 {
    if is_abnormal {
        abnormal
    } else {
        normal
    }
}

fn load_scheduled_configs(conn: &rusqlite::Connection) -> AppResult<Vec<ScheduledConfig>> {
    let provider_ids = {
        let mut statement = conn.prepare("SELECT c.provider_id FROM provider_iq_configs c JOIN providers p ON p.id = c.provider_id WHERE c.enabled = 1 AND p.enabled = 1 ORDER BY c.provider_id")
            .map_err(|error| AppError::new("DB_ERROR", format!("failed to prepare IQ schedule list: {error}")))?;
        let rows = statement
            .query_map([], |row| row.get::<_, i64>(0))
            .map_err(|error| {
                AppError::new(
                    "DB_ERROR",
                    format!("failed to query IQ schedule list: {error}"),
                )
            })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|error| {
            AppError::new(
                "DB_ERROR",
                format!("failed to decode IQ schedule list: {error}"),
            )
        })?
    };
    let mut output = Vec::with_capacity(provider_ids.len());
    let now = crate::shared::time::now_unix_millis();
    for provider_id in provider_ids {
        let config = store::get_provider_config(conn, provider_id)?;
        let allowed = store::automatic_schedule_allowed(conn, &config, now)?;
        let (abnormal, consecutive_abnormal) = load_provider_schedule_state(conn, &config)?;
        let last_finished: Option<i64> = conn
            .query_row(
                "SELECT MAX(finished_at_ms) FROM provider_iq_runs WHERE provider_id = ?1",
                [provider_id],
                |row| row.get(0),
            )
            .map_err(|error| {
                crate::shared::error::db_err!("failed to load last IQ run time: {error}")
            })?;
        let interval = i64::from(scheduled_interval_minutes(
            config.normal_interval_minutes,
            config.abnormal_interval_minutes,
            abnormal,
        ));
        let delay = last_finished.map_or(Duration::ZERO, |finished| {
            Duration::from_millis((finished + interval * 60_000 - now).max(0) as u64)
        });
        output.push(ScheduledConfig {
            provider_id,
            abnormal,
            consecutive_abnormal,
            delay,
            allowed,
            normal_interval: Duration::from_secs(u64::from(config.normal_interval_minutes) * 60),
            abnormal_interval: Duration::from_secs(
                u64::from(config.abnormal_interval_minutes) * 60,
            ),
        });
    }
    Ok(output)
}

fn load_provider_schedule_state(
    conn: &rusqlite::Connection,
    config: &ProviderIqConfig,
) -> AppResult<(bool, u8)> {
    let provider_id = config.provider_id;
    let quarantined = store::active_quarantine(conn, provider_id)?;
    let mut statement = conn.prepare("SELECT overall_verdict FROM provider_iq_runs WHERE provider_id = ?1 AND overall_verdict IN ('pass','degraded','fail') ORDER BY finished_at_ms DESC, id DESC LIMIT 5")
        .map_err(|error| AppError::new("DB_ERROR", format!("failed to prepare IQ schedule history: {error}")))?;
    let recent = statement
        .query_map([provider_id], |row| row.get::<_, String>(0))
        .map_err(|error| {
            AppError::new(
                "DB_ERROR",
                format!("failed to query IQ schedule history: {error}"),
            )
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| {
            AppError::new(
                "DB_ERROR",
                format!("failed to decode IQ schedule history: {error}"),
            )
        })?;
    let abnormal = quarantined || recent.first().is_some_and(|verdict| verdict != "pass");
    let consecutive = recent
        .iter()
        .take_while(|verdict| verdict.as_str() != "pass")
        .take_while(|verdict| {
            config.quarantine_trigger_level == IqQuarantineTriggerLevel::DegradedOrFail
                || verdict.as_str() == "fail"
        })
        .count()
        .min(5) as u8;
    Ok((abnormal, consecutive))
}

fn sha256_hex(input: &str) -> String {
    use sha2::{Digest, Sha256};
    use std::fmt::Write;
    let digest = Sha256::digest(input.as_bytes());
    let mut output = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut output, "{byte:02x}");
    }
    output
}

fn normalize_capture_image(image: InlinePngImage) -> Option<InlinePngImage> {
    use base64::Engine;
    if image.base64.is_empty() || image.base64.len() > 512 * 1024 {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&image.base64)
        .ok()?;
    let mime_type = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else {
        return None;
    };
    Some(InlinePngImage {
        mime_type: mime_type.to_owned(),
        base64: image.base64,
    })
}

fn main_window_capture_block_reason(
    has_main_window: bool,
    webview_alive: bool,
) -> Option<&'static str> {
    if !has_main_window {
        return Some("主窗口不可用");
    }
    if !webview_alive {
        return Some("主窗口 WebView 暂不可用");
    }
    None
}

fn failed_capture(reason: &str) -> IqVisualCaptureResult {
    IqVisualCaptureResult {
        ok: false,
        frames: Vec::new(),
        contact_sheet: None,
        avg_motion_percent: None,
        reason: Some(reason.to_string()),
        runtime_errors: None,
    }
}

pub(crate) fn emit_update(app: &tauri::AppHandle, event: IqTestUpdatedEvent) {
    if let Err(error) = app.emit_to("main", iq_test::IQ_TEST_UPDATED_EVENT, event) {
        tracing::warn!("failed to emit IQ-test updated event: {error}");
    }
}

fn emit_progress(app: &tauri::AppHandle, event: IqRunProgressEvent) {
    crate::app::heartbeat_watchdog::gated_emit(app, IQ_TEST_PROGRESS_EVENT_NAME, event);
}

fn case_error(case: &IqTestCase, verdict: IqVerdict, reason: String) -> IqCaseResult {
    IqCaseResult {
        case_uuid: case.case_uuid.clone(),
        case_name: case.name.clone(),
        verdict,
        score: None,
        reason,
        response_text: String::new(),
        extracted_artifact: None,
        judge_mode: IqJudgeMode::None,
        reasoning_chars: 0,
        reasoning_preview: None,
        finish_reason: None,
        response_model: None,
        usage: None,
        fingerprint: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn active_snapshot(
        provider_id: i64,
        started_at_ms: i64,
        trigger_source: IqTriggerSource,
    ) -> ActiveIqRunSnapshot {
        ActiveIqRunSnapshot {
            provider_id,
            provider_name: format!("provider-{provider_id}"),
            cli_key: "codex".into(),
            trigger_source,
            tested_model: Some("model-v1".into()),
            started_at_ms,
            phase: "preparing".into(),
            step_index: 0,
            step_total: 2,
            step_label: "准备测试".into(),
            active_trace_id: None,
            completed_tokens: 0,
            completed_cases: Vec::new(),
        }
    }

    fn case_result(case_uuid: &str, total_tokens: u64) -> IqCaseResult {
        IqCaseResult {
            case_uuid: case_uuid.into(),
            case_name: case_uuid.into(),
            verdict: IqVerdict::Pass,
            score: Some(100),
            reason: "通过".into(),
            response_text: "answer".into(),
            extracted_artifact: None,
            judge_mode: IqJudgeMode::None,
            reasoning_chars: 0,
            reasoning_preview: None,
            finish_reason: None,
            response_model: None,
            usage: Some(IqTokenUsage {
                total_tokens,
                ..IqTokenUsage::default()
            }),
            fingerprint: None,
        }
    }

    fn progress_event(provider_id: i64) -> IqRunProgressEvent {
        IqRunProgressEvent {
            provider_id,
            kind: "iq_run".into(),
            phase: "judging".into(),
            step_index: 1,
            step_total: 2,
            step_label: "第 1/2 题 · AI 裁判".into(),
            started_at_ms: 100,
            active_trace_id: Some("trace-1".into()),
            completed_tokens: 12,
            done: false,
            trigger_source: None,
        }
    }

    #[test]
    fn active_runs_snapshot_sorts_by_start_time_then_provider_id() {
        let runtime = IqTestRuntimeState::default();
        runtime.upsert_active_run(active_snapshot(3, 100, IqTriggerSource::Manual));
        runtime.upsert_active_run(active_snapshot(2, 100, IqTriggerSource::Scheduled));
        runtime.upsert_active_run(active_snapshot(1, 200, IqTriggerSource::AbnormalRetry));

        let snapshots = runtime.active_runs_snapshot();
        assert_eq!(
            snapshots
                .iter()
                .map(|item| item.provider_id)
                .collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
    }

    #[test]
    fn observer_progress_contains_only_bounded_run_metadata() {
        let runtime = IqTestRuntimeState::default();
        let mut active = active_snapshot(7, 100, IqTriggerSource::Manual);
        active.phase = "running_case".into();
        active.tested_model = Some(format!("model\n{}", "x".repeat(150)));
        active.completed_cases.push(case_result("private-case", 12));
        runtime.upsert_active_run(active);
        let summaries = runtime.active_runs_observer_summary();
        let summary = &summaries[&7];
        assert_eq!(summary.phase, "running");
        assert_eq!(summary.started_at_ms, 100);
        assert_eq!(summary.step_total, 2);
        assert_eq!(
            summary.tested_model.as_deref().unwrap().chars().count(),
            128
        );
        let json = serde_json::to_string(summary).unwrap();
        assert!(!json.contains("private-case"));
        assert!(!json.contains("completedCases"));
    }

    #[test]
    fn active_run_registration_updates_cases_and_removes_cleanly() {
        let runtime = IqTestRuntimeState::default();
        runtime.upsert_active_run(active_snapshot(7, 100, IqTriggerSource::Manual));
        let event = runtime.prepare_progress_event(IqTriggerSource::Manual, progress_event(7));
        assert_eq!(event.trigger_source, Some(IqTriggerSource::Manual));

        runtime.push_active_run_case_result(7, case_result("case-1", 25), 25);
        runtime.push_active_run_case_result(7, case_result("case-2", 40), 40);
        let snapshots = runtime.active_runs_snapshot();
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].phase, "judging");
        assert_eq!(snapshots[0].step_index, 1);
        assert_eq!(snapshots[0].step_total, 2);
        assert_eq!(snapshots[0].step_label, "第 1/2 题 · AI 裁判");
        assert_eq!(snapshots[0].active_trace_id.as_deref(), Some("trace-1"));
        assert_eq!(snapshots[0].completed_tokens, 40);
        assert_eq!(
            snapshots[0]
                .completed_cases
                .iter()
                .map(|case| case.case_uuid.as_str())
                .collect::<Vec<_>>(),
            vec!["case-1", "case-2"]
        );

        runtime.remove_active_run(7);
        assert!(runtime.active_runs_snapshot().is_empty());
    }

    #[test]
    fn active_run_guard_removes_entry_when_execution_exits_early() {
        let runtime = IqTestRuntimeState::default();
        runtime.upsert_active_run(active_snapshot(7, 100, IqTriggerSource::Manual));

        let result: Result<(), ()> = {
            let _guard = ActiveRunGuard {
                runtime: &runtime,
                provider_id: 7,
            };
            Err(())
        };

        assert!(result.is_err());
        assert!(runtime.active_runs_snapshot().is_empty());
    }

    #[test]
    fn progress_events_retain_manual_and_scheduled_triggers() {
        let runtime = IqTestRuntimeState::default();
        runtime.upsert_active_run(active_snapshot(7, 100, IqTriggerSource::Manual));
        let manual = runtime.prepare_progress_event(IqTriggerSource::Manual, progress_event(7));
        assert_eq!(manual.trigger_source, Some(IqTriggerSource::Manual));

        runtime.upsert_active_run(active_snapshot(8, 101, IqTriggerSource::Scheduled));
        let scheduled =
            runtime.prepare_progress_event(IqTriggerSource::Scheduled, progress_event(8));
        assert_eq!(scheduled.trigger_source, Some(IqTriggerSource::Scheduled));
    }

    fn config(level: IqQuarantineTriggerLevel, failures: u8) -> ProviderIqConfig {
        ProviderIqConfig {
            provider_id: 1,
            enabled: true,
            normal_interval_minutes: 60,
            abnormal_interval_minutes: 5,
            test_model: None,
            fingerprint_expected_target: None,
            fingerprint_min_confidence: default_fingerprint_min_confidence(),
            suite_mode: IqSuiteMode::All,
            case_uuids: vec![],
            round_robin_cursor: 0,
            judge_provider_uuid: None,
            judge_model: None,
            quarantine_enabled: true,
            quarantine_trigger_level: level,
            quarantine_consecutive_failures: failures,
            quarantine_max_duration_minutes: 0,
            daily_max_runs: 24,
            quiet_hours_start: None,
            quiet_hours_end: None,
            reasoning_effort: None,
            client_simulation_mode: IqClientSimulationMode::Standard,
            updated_at: 0,
        }
    }

    #[test]
    fn verdicts_switch_abnormal_interval_and_pass_restores_normal_interval() {
        let config = config(IqQuarantineTriggerLevel::FailOnly, 2);
        let abnormal = transition_for(false, 0, IqVerdict::Degraded, &config);
        assert!(abnormal.abnormal);
        assert_eq!(
            scheduled_interval_minutes(
                config.normal_interval_minutes,
                config.abnormal_interval_minutes,
                abnormal.abnormal
            ),
            5
        );
        let recovered = transition_for(true, 1, IqVerdict::Pass, &config);
        assert!(!recovered.abnormal);
        assert_eq!(recovered.consecutive_abnormal, 0);
        assert_eq!(
            scheduled_interval_minutes(
                config.normal_interval_minutes,
                config.abnormal_interval_minutes,
                recovered.abnormal
            ),
            60
        );
    }

    #[test]
    fn judge_error_preserves_schedule_and_never_triggers_quarantine() {
        let config = config(IqQuarantineTriggerLevel::DegradedOrFail, 1);
        let transition = transition_for(true, 1, IqVerdict::JudgeError, &config);
        assert!(transition.abnormal);
        assert_eq!(transition.consecutive_abnormal, 1);
        assert!(!transition.should_quarantine);
    }

    #[test]
    fn quarantine_requires_the_configured_consecutive_abnormal_threshold() {
        let config = config(IqQuarantineTriggerLevel::FailOnly, 2);
        assert!(!transition_for(false, 0, IqVerdict::Fail, &config).should_quarantine);
        assert!(transition_for(true, 1, IqVerdict::Fail, &config).should_quarantine);
    }

    #[test]
    fn truncated_and_review_preserve_all_schedule_state() {
        let config = config(IqQuarantineTriggerLevel::DegradedOrFail, 1);
        for verdict in [IqVerdict::Truncated, IqVerdict::Review] {
            let transition = transition_for(true, 3, verdict, &config);
            assert!(transition.abnormal);
            assert_eq!(transition.consecutive_abnormal, 3);
            assert!(!transition.should_quarantine);
        }
    }

    #[test]
    fn normalize_capture_image_accepts_png_and_jpeg_and_rejects_garbage() {
        use base64::Engine;
        let png = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nfake");
        let jpeg = base64::engine::general_purpose::STANDARD.encode([0xFF, 0xD8, 0xFF, 0xE0, 0x00]);
        let garbage = base64::engine::general_purpose::STANDARD.encode(b"GIF89a");

        assert_eq!(
            normalize_capture_image(InlinePngImage {
                mime_type: "image/jpeg".into(),
                base64: png,
            })
            .unwrap()
            .mime_type,
            "image/png"
        );
        assert_eq!(
            normalize_capture_image(InlinePngImage {
                mime_type: "image/png".into(),
                base64: jpeg,
            })
            .unwrap()
            .mime_type,
            "image/jpeg"
        );
        assert!(normalize_capture_image(InlinePngImage {
            mime_type: "image/png".into(),
            base64: garbage,
        })
        .is_none());
    }

    #[test]
    fn main_window_capture_allows_hidden_or_minimized_alive_webview_and_blocks_dead_or_missing() {
        assert_eq!(main_window_capture_block_reason(true, true), None);
        assert_eq!(
            main_window_capture_block_reason(false, true),
            Some("主窗口不可用")
        );
        assert_eq!(
            main_window_capture_block_reason(true, false),
            Some("主窗口 WebView 暂不可用")
        );
    }

    #[test]
    fn dispatch_order_prioritizes_non_fingerprint_cases_only_when_concurrent() {
        let make_case = |uuid: &str, kind: IqCaseKind| IqTestCase {
            case_uuid: uuid.into(),
            name: uuid.into(),
            description: String::new(),
            case_kind: kind,
            prompt: "p".into(),
            eval_mode: if kind == IqCaseKind::Fingerprint {
                IqEvalMode::Fingerprint
            } else {
                IqEvalMode::LlmJudge
            },
            eval_config_json: "{}".into(),
            max_tokens: 0,
            timeout_secs: 90,
            temperature: None,
            is_builtin: false,
            enabled: true,
            sort_order: 0,
            reference_artifact_html: None,
            reference_score: None,
            low_reference_artifact_html: None,
            low_reference_score: None,
            capture_frame_count: 6,
            has_default_reference: false,
            created_at: 0,
            updated_at: 0,
        };
        let cases = vec![
            make_case("fp", IqCaseKind::Fingerprint),
            make_case("pelican", IqCaseKind::VisualHtml),
            make_case("candy", IqCaseKind::Text),
        ];
        assert_eq!(order_case_indices_for_dispatch(&cases, 1), vec![0, 1, 2]);
        assert_eq!(order_case_indices_for_dispatch(&cases, 3), vec![1, 2, 0]);
    }

    #[test]
    fn run_progress_tracker_formats_concurrent_activities_and_tracks_tokens() {
        let mut tracker = RunProgressTracker::new(3, 2);
        tracker.set_activity(0, "鹈鹕骑自行车".into());
        tracker.start_trace("trace-pelican".into());
        tracker.set_activity(1, "模型指纹 0/3".into());
        tracker.start_trace("trace-fp-1".into());
        let event = tracker.snapshot_event(7, "running_case", 100);
        assert_eq!(event.step_index, 1);
        assert_eq!(event.step_total, 2);
        assert_eq!(
            event.step_label,
            "并发 3 · 已完成 0/2 题 · 鹈鹕骑自行车 / 模型指纹 0/3"
        );
        assert_eq!(event.active_trace_id.as_deref(), Some("trace-pelican"));

        tracker.finish_trace("trace-pelican");
        tracker.add_tokens(320);
        tracker.set_activity(1, "模型指纹 2/3".into());
        let mid = tracker.snapshot_event(7, "sampling_fingerprint", 100);
        assert_eq!(mid.active_trace_id.as_deref(), Some("trace-fp-1"));
        assert_eq!(mid.completed_tokens, 320);
        assert_eq!(
            mid.step_label,
            "并发 3 · 已完成 0/2 题 · 鹈鹕骑自行车 / 模型指纹 2/3"
        );

        tracker.complete_case(1);
        tracker.set_activity(0, "鹈鹕骑自行车 · AI 裁判".into());
        let after_fp = tracker.snapshot_event(7, "judging", 100);
        assert_eq!(after_fp.step_index, 2);
        assert_eq!(
            after_fp.step_label,
            "并发 3 · 已完成 1/2 题 · 鹈鹕骑自行车 · AI 裁判"
        );
    }

    #[tokio::test]
    async fn shared_provider_semaphore_runs_pelican_and_two_probes_then_backfills_freed_slot() {
        use std::sync::atomic::AtomicUsize;

        let sem = Arc::new(Semaphore::new(3));
        let in_flight = Arc::new(AtomicUsize::new(0));
        let peak_in_flight = Arc::new(AtomicUsize::new(0));
        let pelican_running = Arc::new(AtomicBool::new(false));
        let probe3_started_while_pelican_running = Arc::new(AtomicBool::new(false));

        let pelican_started = Arc::new(Notify::new());
        let pelican_release = Arc::new(Notify::new());
        let two_probes_started = Arc::new(tokio::sync::Barrier::new(3));
        let probe0_release = Arc::new(Notify::new());
        let probe1_release = Arc::new(Notify::new());

        // 1. Pelican grabs slot 1 and stays in-flight.
        let pelican = {
            let sem = Arc::clone(&sem);
            let in_flight = Arc::clone(&in_flight);
            let peak = Arc::clone(&peak_in_flight);
            let running = Arc::clone(&pelican_running);
            let started = Arc::clone(&pelican_started);
            let release = Arc::clone(&pelican_release);
            tokio::spawn(async move {
                let permit = sem.acquire_owned().await.unwrap();
                running.store(true, Ordering::SeqCst);
                let cur = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(cur, Ordering::SeqCst);
                started.notify_one();
                release.notified().await;
                in_flight.fetch_sub(1, Ordering::SeqCst);
                running.store(false, Ordering::SeqCst);
                drop(permit);
            })
        };
        pelican_started.notified().await;

        // 2. First two fingerprint probes fill slots 2 and 3.
        let mut probes = tokio::task::JoinSet::new();
        for release in [Arc::clone(&probe0_release), Arc::clone(&probe1_release)] {
            let sem = Arc::clone(&sem);
            let in_flight = Arc::clone(&in_flight);
            let peak = Arc::clone(&peak_in_flight);
            let barrier = Arc::clone(&two_probes_started);
            probes.spawn(async move {
                let permit = sem.acquire_owned().await.unwrap();
                let cur = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(cur, Ordering::SeqCst);
                barrier.wait().await;
                release.notified().await;
                in_flight.fetch_sub(1, Ordering::SeqCst);
                drop(permit);
            });
        }
        two_probes_started.wait().await;
        assert_eq!(in_flight.load(Ordering::SeqCst), 3);
        assert_eq!(sem.available_permits(), 0);

        // 3. Third fingerprint probe queues behind the full 3-slot pool.
        {
            let sem = Arc::clone(&sem);
            let in_flight = Arc::clone(&in_flight);
            let peak = Arc::clone(&peak_in_flight);
            let pelican_running = Arc::clone(&pelican_running);
            let started_flag = Arc::clone(&probe3_started_while_pelican_running);
            probes.spawn(async move {
                let permit = sem.acquire_owned().await.unwrap();
                let cur = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(cur, Ordering::SeqCst);
                if pelican_running.load(Ordering::SeqCst) {
                    started_flag.store(true, Ordering::SeqCst);
                }
                in_flight.fetch_sub(1, Ordering::SeqCst);
                drop(permit);
            });
        }

        // 4. Releasing probe 0 frees 1 slot -> probe 3 runs immediately while Pelican & probe 1 continue.
        probe0_release.notify_one();
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(probe3_started_while_pelican_running.load(Ordering::SeqCst));
        assert_eq!(peak_in_flight.load(Ordering::SeqCst), 3);

        probe1_release.notify_one();
        while probes.join_next().await.is_some() {}
        pelican_release.notify_one();
        pelican.await.unwrap();
    }
}
