//! Usage: Independent scheduler and execution runtime for provider IQ tests.

use crate::domain::iq_test::types::*;
use crate::domain::iq_test::{self, judge, store, transport};
use crate::shared::error::{AppError, AppResult};
use crate::shared::mutex_ext::MutexExt;
use crate::{blocking, db};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use tokio::sync::{oneshot, Mutex as AsyncMutex, Notify, Semaphore};

const SCHEDULER_TICK: Duration = Duration::from_secs(30);
const RETENTION_TICK: Duration = Duration::from_secs(60 * 60);

#[derive(Clone)]
pub(crate) struct IqTestRuntimeState {
    shared: Arc<RuntimeShared>,
}

struct RuntimeShared {
    providers: AsyncMutex<HashMap<i64, ProviderSchedule>>,
    captures: Mutex<HashMap<String, oneshot::Sender<IqVisualCaptureResult>>>,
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
    pub trigger: IqTriggerSource,
    pub conditions: Option<IqRunConditions>,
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

struct CaseRunContext<'a> {
    app: &'a tauri::AppHandle,
    db: &'a db::Db,
    preview: &'a crate::app::iq_preview_server::IqPreviewServer,
    provider_id: i64,
    model: &'a str,
    judge_target: Option<&'a judge::JudgeTarget>,
    reasoning_effort: Option<&'a str>,
    client_simulation_mode: IqClientSimulationMode,
}

impl IqTestRuntimeState {
    pub(crate) fn start_scheduler(&self, app: tauri::AppHandle, db: db::Db) {
        if self.shared.scheduler_started.swap(true, Ordering::AcqRel) {
            return;
        }
        let runtime = self.clone();
        let schedule_db = db.clone();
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
        let writes = self.lock_writes().await;
        let is_seeded = self
            .shared
            .providers
            .lock()
            .await
            .contains_key(&request.provider_id);
        if !is_seeded {
            let schedule_db = db.clone();
            let provider_id = request.provider_id;
            let (abnormal, consecutive_abnormal) =
                blocking::run("iq_test_manual_schedule_seed", move || {
                    let conn = schedule_db.open_connection()?;
                    let exists: bool = conn
                        .query_row(
                            "SELECT EXISTS(SELECT 1 FROM providers WHERE id = ?1 AND enabled = 1)",
                            [provider_id],
                            |row| row.get(0),
                        )
                        .map_err(|error| {
                            crate::shared::error::db_err!(
                                "failed to check IQ-test provider: {error}"
                            )
                        })?;
                    if !exists {
                        return Err(AppError::new("IQ_TEST_ERROR", "测试供应商不存在或已停用"));
                    }
                    let config = store::get_provider_config(&conn, provider_id)?;
                    load_provider_schedule_state(&conn, &config)
                })
                .await?;
            self.shared
                .providers
                .lock()
                .await
                .entry(provider_id)
                .or_insert(ProviderSchedule {
                    generation: 0,
                    running: false,
                    abnormal,
                    consecutive_abnormal,
                    next_due: Instant::now(),
                });
        }
        let generation = {
            let mut providers = self.shared.providers.lock().await;
            let state = providers
                .get_mut(&request.provider_id)
                .expect("manual schedule seeded");
            if state.running {
                return Err(AppError::new(
                    "IQ_TEST_RUNNING",
                    "该供应商已有智商测试正在运行",
                ));
            }
            state.running = true;
            state.generation
        };
        drop(writes);
        let runtime = self.clone();
        tauri::async_runtime::spawn(async move {
            runtime
                .run_claimed(app, db, preview, request, generation)
                .await
        })
        .await
        .map_err(|error| AppError::new("TASK_JOIN", error.to_string()))?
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
                trigger: IqTriggerSource::Manual,
                conditions: Some(conditions),
            },
        )
        .await
    }

    pub(crate) fn submit_capture(&self, job_id: String, result: IqVisualCaptureResult) -> bool {
        use base64::Engine;
        if job_id.trim().is_empty()
            || job_id.len() > 128
            || result
                .reason
                .as_ref()
                .is_some_and(|reason| reason.chars().count() > 512)
            || result.frames.len() > 2
            || (result.ok && result.frames.is_empty())
            || result.frames.iter().any(|frame| {
                frame.base64.len() > 256 * 1024
                    || base64::engine::general_purpose::STANDARD
                        .decode(&frame.base64)
                        .map(|bytes| !bytes.starts_with(b"\x89PNG\r\n\x1a\n"))
                        .unwrap_or(true)
            })
        {
            return false;
        }
        let IqVisualCaptureResult {
            ok,
            frames,
            reason,
            runtime_errors,
        } = result;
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
            frames,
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
        let current = self.shared.providers.lock().await[&provider_id].generation;
        let result = if current == generation {
            self.execute(app, db.clone(), preview, &request, generation)
                .await
        } else {
            Err(AppError::new(
                "IQ_TEST_STALE_RUN",
                "智商测试配置已更新，本次运行已取消",
            ))
        };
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
        let (cli_key, default_model) = blocking::run("iq_test_provider_target_load", move || {
            let conn = load_db.open_connection()?;
            store::load_provider_target(&conn, provider_id)
        })
        .await?;
        let conditions = request.conditions.as_ref();
        let model = [
            request.model_override.as_deref(),
            config.test_model.as_deref(),
            default_model.as_deref(),
        ]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|value| !value.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| iq_test::default_test_model(&cli_key).to_owned());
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
        let reasoning_effort = conditions.map_or_else(
            || config.reasoning_effort.clone(),
            |value| value.reasoning_effort.clone(),
        );
        let client_simulation_mode = conditions.map_or(config.client_simulation_mode, |value| {
            value.client_simulation_mode
        });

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
        let mut case_results = Vec::with_capacity(cases.len());
        let mut artifacts = Vec::new();
        for case in cases {
            let result = self
                .run_case(
                    CaseRunContext {
                        app: &app,
                        db: &db,
                        preview: &preview,
                        provider_id: request.provider_id,
                        model: &model,
                        judge_target: judge_target.as_ref(),
                        reasoning_effort: reasoning_effort.as_deref(),
                        client_simulation_mode,
                    },
                    &case,
                )
                .await;
            if let Some(artifact) = result.1 {
                artifacts.push(artifact);
            }
            case_results.push(result.0);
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
            case_uuids,
            reasoning_effort,
            client_simulation_mode,
        };
        let run_conditions_json = serde_json::to_string(&run_conditions).map_err(|error| {
            AppError::new("IQ_TEST_ERROR", format!("运行条件编码失败：{error}"))
        })?;
        let finished_at_ms = crate::shared::time::now_unix_millis();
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
        Ok(detail)
    }

    async fn run_case(
        &self,
        context: CaseRunContext<'_>,
        case: &IqTestCase,
    ) -> (IqCaseResult, Option<ProviderIqArtifactView>) {
        let CaseRunContext {
            app,
            db,
            preview,
            provider_id,
            model,
            judge_target,
            reasoning_effort,
            client_simulation_mode,
        } = context;
        let request = IqTransportRequest {
            provider_id,
            model: model.to_owned(),
            prompt: case.prompt.clone(),
            system_prompt: None,
            max_tokens: case.max_tokens,
            timeout_secs: case.timeout_secs,
            temperature: case.temperature,
            images: Vec::new(),
            reasoning_effort: reasoning_effort.map(str::to_owned),
            client_simulation_mode,
        };
        let response = match transport::send(db.clone(), &request).await {
            Ok(response) => response,
            Err(error) => {
                return (
                    case_error(case, IqVerdict::TransportError, error.message),
                    None,
                )
            }
        };
        let answer = response.text;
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
            match (rule, judge_target) {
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
                    let response = if let Some(html) = artifact_html.as_deref() {
                        let captured = self.capture_visual(app, preview, html).await;
                        if captured.ok {
                            frames = captured.frames;
                        }
                        runtime_errors = captured.runtime_errors.unwrap_or_default();
                        html
                    } else {
                        &answer
                    };
                    let judged = judge::judge(
                        db.clone(),
                        judge::JudgeInput {
                            target,
                            question: &case.prompt,
                            response,
                            eval_config_json: &case.eval_config_json,
                            timeout_secs: case.timeout_secs,
                            visual_case: is_visual,
                            images: frames.clone(),
                            runtime_errors: &runtime_errors,
                        },
                    )
                    .await;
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
            },
            artifact,
        )
    }

    async fn capture_visual(
        &self,
        app: &tauri::AppHandle,
        preview: &crate::app::iq_preview_server::IqPreviewServer,
        html: &str,
    ) -> IqVisualCaptureResult {
        let Some(window) = app.get_webview_window("main") else {
            return failed_capture("主窗口不可用");
        };
        if !matches!(window.is_visible(), Ok(true)) || !matches!(window.is_minimized(), Ok(false)) {
            return failed_capture("主窗口当前不可见");
        }
        if let Err(error) = preview.start().await {
            tracing::warn!("IQ capture preview unavailable: {error}");
            return failed_capture("截帧沙箱不可用");
        }
        let job_id = crate::shared::uuid::new_uuid_v4();
        let capture_token = crate::shared::uuid::new_uuid_v4();
        let render_url = match preview.register_capture(html, &capture_token, 2, 700) {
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
            max_frames: 2,
            frame_interval_ms: 700,
        };
        if let Err(error) = app.emit_to("main", iq_test::IQ_TEST_CAPTURE_REQUEST_EVENT, event) {
            tracing::warn!("failed to emit IQ capture request: {error}");
            self.shared.captures.lock_or_recover().remove(&job_id);
            return failed_capture("截帧请求发送失败");
        }
        match tokio::time::timeout(Duration::from_secs(8), receiver).await {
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

fn failed_capture(reason: &str) -> IqVisualCaptureResult {
    IqVisualCaptureResult {
        ok: false,
        frames: Vec::new(),
        reason: Some(reason.to_string()),
        runtime_errors: None,
    }
}

pub(crate) fn emit_update(app: &tauri::AppHandle, event: IqTestUpdatedEvent) {
    if let Err(error) = app.emit_to("main", iq_test::IQ_TEST_UPDATED_EVENT, event) {
        tracing::warn!("failed to emit IQ-test updated event: {error}");
    }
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
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(level: IqQuarantineTriggerLevel, failures: u8) -> ProviderIqConfig {
        ProviderIqConfig {
            provider_id: 1,
            enabled: true,
            normal_interval_minutes: 60,
            abnormal_interval_minutes: 5,
            test_model: None,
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
}
