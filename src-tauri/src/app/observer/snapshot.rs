//! Build bounded, secret-free observer snapshots from existing read models.

use crate::domain::iq_test::timeline;
use crate::domain::provider_availability;
use crate::gateway::active_requests::{ActiveRequestLivePhase, ActiveRequestSnapshotItem};
use crate::gateway::observation::is_model_inference_request;
use crate::{
    blocking, gateway_runtime_access, provider_limit_usage, providers, request_logs, usage_stats,
};
use aio_observer_protocol::{
    CliScope, ObserverConfiguredModelRoute, ObserverContextCompaction, ObserverDominantProvider,
    ObserverGatewayStatus, ObserverPreferredProvider, ObserverProviderAccountUsage,
    ObserverProviderAvailabilityBucket, ObserverProviderAvailabilityState,
    ObserverProviderAvailabilityTimeline, ObserverProviderCollection, ObserverProviderOAuthQuota,
    ObserverProviderSpendWindow, ObserverProviderStatus, ObserverRequest, ObserverRequestState,
    ObserverRequestTiming, ObserverRequestUsage, ObserverRouteHop, ObserverSection,
    ObserverSnapshotV1, ObserverTodayUsage, OBSERVER_HISTORY_LIMIT_MAX, OBSERVER_PROTOCOL_VERSION,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use tauri::Manager;
use tokio::sync::OwnedSemaphorePermit;

const ACTIVE_REQUEST_LIMIT: usize = 200;
const DOMINANT_PROVIDER_SAMPLE_LIMIT: usize = 10;
const ROUTE_HOP_LIMIT: usize = 20;
const PROVIDER_STATUS_LIMIT: usize = 512;
const DB_SNAPSHOT_TIMEOUT: Duration = Duration::from_millis(1500);
const SPECIAL_SETTINGS_MAX_BYTES: usize = 32 * 1024;
const REQUEST_TELEMETRY_MAX_BYTES: usize = 16 * 1024;

struct ProjectionBudget {
    started: Instant,
    deadline: Instant,
    scope: CliScope,
    include_providers: bool,
    blocking_queue_ms: u128,
    stages: Vec<(&'static str, u128)>,
    errors: Vec<(&'static str, String)>,
    counts: Vec<(&'static str, usize)>,
}

impl ProjectionBudget {
    fn new(started: Instant, scope: CliScope, include_providers: bool) -> Self {
        Self {
            started,
            deadline: started + DB_SNAPSHOT_TIMEOUT,
            scope,
            include_providers,
            blocking_queue_ms: started.elapsed().as_millis(),
            stages: Vec::new(),
            errors: Vec::new(),
            counts: Vec::new(),
        }
    }

    fn check(&mut self) -> crate::shared::error::AppResult<()> {
        if Instant::now() >= self.deadline {
            self.errors.push(("deadline", "OBS_DB_DEADLINE".into()));
            return Err(crate::shared::error::AppError::new(
                "OBS_DB_DEADLINE",
                "observer projection deadline exceeded",
            ));
        }
        Ok(())
    }

    fn stage<T>(
        &mut self,
        name: &'static str,
        run: impl FnOnce() -> crate::shared::error::AppResult<T>,
    ) -> crate::shared::error::AppResult<T> {
        self.check()?;
        let started = Instant::now();
        let result = run();
        self.stages.push((name, started.elapsed().as_millis()));
        if let Err(error) = &result {
            self.errors.push((name, error.code().to_string()));
        }
        result
    }
}

impl Drop for ProjectionBudget {
    fn drop(&mut self) {
        if !self.errors.is_empty() || self.started.elapsed() >= DB_SNAPSHOT_TIMEOUT * 3 / 4 {
            tracing::warn!(
                cli = self.scope.as_str(), include_providers = self.include_providers,
                blocking_queue_ms = self.blocking_queue_ms,
                total_ms = self.started.elapsed().as_millis(),
                stages = ?self.stages, errors = ?self.errors, counts = ?self.counts,
                "observer DB projection diagnostics"
            );
        }
    }
}

struct ProviderCandidate {
    id: i64,
    name: String,
}

struct ProviderObservation {
    id: i64,
    cli_key: String,
    name: String,
    enabled: bool,
    auth_kind: String,
    route_rank: Option<i64>,
    route_enabled: bool,
    spend_limited: bool,
    spend_windows: Vec<ObserverProviderSpendWindow>,
    oauth_limited: bool,
    oauth_limited_reset_at: Option<i64>,
    oauth_quota: Option<ObserverProviderOAuthQuota>,
    availability: Option<ObserverProviderAvailabilityTimeline>,
    account_usage_target:
        Option<crate::app::provider_account_usage_runtime::ProviderAccountUsageTarget>,
}

struct DbProjection {
    inference_available: bool,
    inference_rows: Vec<request_logs::RequestLogSummary>,
    recent_available: bool,
    recent_rows: Vec<request_logs::RequestLogSummary>,
    terminal_trace_ids: HashSet<String>,
    provider_available: bool,
    provider_cli_key: Option<String>,
    provider_candidates: Vec<ProviderCandidate>,
    limited_provider_ids: HashSet<i64>,
    today: Option<ObserverTodayUsage>,
    provider_details_requested: bool,
    provider_details_available: bool,
    provider_details: Vec<ProviderObservation>,
    provider_details_truncated: bool,
    availability_hours: u32,
}

struct DbProjectionRequest {
    scope: CliScope,
    active: Vec<ActiveRequestSnapshotItem>,
    history_limit: usize,
    now_unix: i64,
    now_ms: i64,
    include_providers: bool,
    bucket_count: Option<u16>,
}

impl DbProjection {
    fn unavailable(provider_details_requested: bool, history_limit: usize) -> Self {
        Self {
            inference_available: false,
            inference_rows: Vec::new(),
            recent_available: history_limit == 0,
            recent_rows: Vec::new(),
            terminal_trace_ids: HashSet::new(),
            provider_available: false,
            provider_cli_key: None,
            provider_candidates: Vec::new(),
            limited_provider_ids: HashSet::new(),
            today: None,
            provider_details_requested,
            provider_details_available: false,
            provider_details: Vec::new(),
            provider_details_truncated: false,
            availability_hours: crate::settings::DEFAULT_PROVIDER_AVAILABILITY_HOURS,
        }
    }
}

pub(super) async fn build_snapshot<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: Option<&crate::db::Db>,
    db_query_permit: Option<OwnedSemaphorePermit>,
    scope: CliScope,
    history_limit: usize,
    include_providers: bool,
    bucket_count: Option<u16>,
) -> ObserverSnapshotV1 {
    let history_limit = history_limit.min(usize::from(OBSERVER_HISTORY_LIMIT_MAX));
    let generated_at_ms = crate::shared::time::now_unix_millis();
    let gateway_status = gateway_runtime_access::app_gateway_status(app);
    let raw_active = gateway_runtime_access::app_gateway_active_requests_snapshot(app);

    let (db_projection, mut iq) = load_db_projection(
        app,
        db,
        db_query_permit,
        DbProjectionRequest {
            scope,
            active: raw_active.clone(),
            history_limit,
            now_unix: generated_at_ms / 1000,
            now_ms: generated_at_ms,
            include_providers,
            bucket_count,
        },
    )
    .await
    .unwrap_or_else(|| {
        (
            DbProjection::unavailable(include_providers, history_limit),
            HashMap::new(),
        )
    });
    let active = raw_active
        .iter()
        .filter(|item| !db_projection.terminal_trace_ids.contains(&item.trace_id))
        .collect::<Vec<_>>();
    let active_inference_count = active
        .iter()
        .filter(|item| is_model_inference_request(&item.cli_key, &item.method, &item.path))
        .count();
    let active_requests = active
        .iter()
        .filter(|item| scope.matches(&item.cli_key))
        .take(ACTIVE_REQUEST_LIMIT)
        .map(|item| project_active(item, generated_at_ms))
        .collect::<Vec<_>>();

    let terminal_inference = db_projection.inference_rows.iter().collect::<Vec<_>>();

    let last_request = if db_projection.inference_available {
        terminal_inference
            .first()
            .copied()
            .map(project_terminal)
            .map(ObserverSection::ready)
            .unwrap_or_else(ObserverSection::empty)
    } else {
        ObserverSection::unavailable()
    };
    let dominant_provider = if db_projection.inference_available {
        dominant_provider(&terminal_inference)
            .map(ObserverSection::ready)
            .unwrap_or_else(ObserverSection::empty)
    } else {
        ObserverSection::unavailable()
    };
    let recent_requests = if db_projection.recent_available {
        ObserverSection::ready(
            db_projection
                .recent_rows
                .iter()
                .map(project_terminal)
                .collect(),
        )
    } else {
        ObserverSection::unavailable()
    };

    let preferred_provider = preferred_provider(
        app,
        gateway_status.running,
        generated_at_ms / 1000,
        &db_projection,
    );
    let account_usage_by_provider = if include_providers {
        if let Some(runtime) = app.try_state::<
            crate::app::provider_account_usage_runtime::ProviderAccountUsageRuntimeState,
        >() {
            let targets = db_projection
                .provider_details
                .iter()
                .filter_map(|provider| provider.account_usage_target)
                .collect::<Vec<_>>();
            let provider_ids = targets
                .iter()
                .map(|target| target.provider_id)
                .collect::<Vec<_>>();
            runtime.touch_tui(app, targets).await;
            runtime
                .display_snapshots(&provider_ids, generated_at_ms / 1000)
                .await
        } else {
            HashMap::new()
        }
    } else {
        HashMap::new()
    };
    let mut provider_statuses = project_provider_statuses(
        app,
        gateway_status.running,
        generated_at_ms / 1000,
        &db_projection,
        &account_usage_by_provider,
    );
    if let (Some(count), Some(collection)) = (
        bucket_count,
        provider_statuses
            .as_mut()
            .and_then(|section| section.value.as_mut()),
    ) {
        let mut active_runs = app
            .try_state::<crate::iq_test_runtime::IqTestRuntimeState>()
            .map(|runtime| runtime.active_runs_observer_summary())
            .unwrap_or_default();
        for provider in &mut collection.items {
            provider.iq = iq.remove(&provider.provider_id);
            if let Some(active_run) = active_runs.remove(&provider.provider_id) {
                let timeline = provider.iq.get_or_insert_with(|| {
                    timeline::observer_timeline_shell(
                        db_projection.availability_hours,
                        count,
                        generated_at_ms,
                    )
                });
                timeline.active_run = Some(active_run);
            }
        }
    }

    ObserverSnapshotV1 {
        protocol_version: OBSERVER_PROTOCOL_VERSION,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        generated_at_ms,
        scope,
        gateway: ObserverGatewayStatus {
            running: gateway_status.running,
            port: gateway_status.port,
        },
        preferred_provider,
        last_request,
        dominant_provider,
        active_inference_count,
        today: db_projection
            .today
            .map(ObserverSection::ready)
            .unwrap_or_else(ObserverSection::unavailable),
        active_requests: ObserverSection::ready(active_requests),
        recent_requests,
        providers: provider_statuses,
    }
}

type IqTimelines = HashMap<i64, aio_observer_protocol::ObserverProviderIqTimeline>;

async fn load_db_projection<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: Option<&crate::db::Db>,
    db_query_permit: Option<OwnedSemaphorePermit>,
    request: DbProjectionRequest,
) -> Option<(DbProjection, IqTimelines)> {
    let db = db?.clone();
    let db_query_permit = db_query_permit?;
    let app = app.clone();
    let started = Instant::now();
    let scope = request.scope;
    let include_providers = request.include_providers;
    let bucket_count = request.bucket_count;
    let now_ms = request.now_ms;
    let iq_db = bucket_count.map(|_| db.clone());
    let (projection, permit, mut budget) = match tokio::time::timeout(
        DB_SNAPSHOT_TIMEOUT,
        blocking::run("observer_snapshot", move || {
            let mut budget = ProjectionBudget::new(started, scope, include_providers);
            let projection = collect_db_projection(&app, &db, &request, &mut budget)?;
            Ok::<_, crate::shared::error::AppError>((projection, db_query_permit, budget))
        }),
    )
    .await
    {
        Ok(Ok(result)) => result,
        result => {
            let code = match &result {
                Ok(Err(error)) => error.code(),
                _ => "OBS_DB_TIMEOUT",
            };
            tracing::warn!(
                cli = scope.as_str(),
                include_providers,
                total_ms = started.elapsed().as_millis(),
                error = code,
                "observer DB projection unavailable"
            );
            return None;
        }
    };
    let iq = if let (Some(count), Some(db)) = (bucket_count, iq_db) {
        let remaining = budget.deadline.saturating_duration_since(Instant::now());
        if remaining >= Duration::from_millis(250) && !projection.provider_details.is_empty() {
            let provider_ids = projection
                .provider_details
                .iter()
                .map(|row| row.id)
                .collect::<Vec<_>>();
            let hours = projection.availability_hours;
            // Core projections have released their connection. Keep the DB lane
            // reserved through the optional read, even if the HTTP wait times out.
            match tokio::time::timeout(
                remaining,
                blocking::run("observer_iq_timelines", move || {
                    let _permit = permit;
                    budget.stage("detail_iq", || {
                        let conn = db.open_connection()?;
                        timeline::observer_timelines(&conn, &provider_ids, hours, count, now_ms)
                    })
                }),
            )
            .await
            {
                Ok(Ok(timelines)) => timelines,
                Ok(Err(error)) => {
                    tracing::warn!(error = %error.code(), "observer IQ projection unavailable");
                    HashMap::new()
                }
                Err(_) => {
                    tracing::warn!("observer IQ projection timed out");
                    HashMap::new()
                }
            }
        } else {
            HashMap::new()
        }
    } else {
        HashMap::new()
    };
    Some((projection, iq))
}

fn collect_db_projection<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &crate::db::Db,
    request: &DbProjectionRequest,
    budget: &mut ProjectionBudget,
) -> crate::shared::error::AppResult<DbProjection> {
    budget.check()?;
    let active_trace_ids = observer_active_trace_ids(&request.active);
    let terminal_trace_ids = budget
        .stage("persisted", || {
            request_logs::observer_persisted_trace_ids(db, &active_trace_ids)
        })
        .unwrap_or_default();
    let active_trace_ids = active_trace_ids
        .into_iter()
        .filter(|trace_id| !terminal_trace_ids.contains(trace_id))
        .collect::<Vec<_>>();
    let cli_key = (request.scope != CliScope::All).then(|| request.scope.as_str());
    budget.check()?;
    let inference_result = budget.stage("inferences", || {
        request_logs::list_observer_terminal_inferences(db, cli_key, DOMINANT_PROVIDER_SAMPLE_LIMIT)
    });
    let inference_available = inference_result.is_ok();
    let inference_rows = inference_result.unwrap_or_default();
    budget.check()?;
    let recent_result = budget.stage("recent", || {
        load_observer_recent_rows(request.history_limit, |limit| {
            request_logs::list_observer_recent_terminal(db, cli_key, limit, &active_trace_ids)
        })
    });
    let recent_available = recent_result.is_ok();
    let recent_rows = recent_result.unwrap_or_default();
    let provider_cli_key = preferred_cli_key(request.scope, inference_rows.first());
    budget.check()?;
    let spend = if request.include_providers || provider_cli_key.is_some() {
        let spend_cli = if request.include_providers {
            cli_key
        } else {
            provider_cli_key.as_deref()
        };
        budget
            .stage("spend", || provider_limit_usage::list_v1(db, spend_cli))
            .map(|rows| {
                rows.into_iter()
                    .map(|row| (row.provider_id, row))
                    .collect::<HashMap<_, _>>()
            })
    } else {
        Ok(HashMap::new())
    };
    budget
        .counts
        .push(("spend", spend.as_ref().map_or(0, HashMap::len)));
    budget.check()?;
    let provider_result = provider_cli_key
        .as_deref()
        .map(|cli_key| load_provider_candidates(db, cli_key, request.now_unix, &spend, budget));
    let provider_available = provider_result.as_ref().is_none_or(|result| result.is_ok());
    let (provider_candidates, limited_provider_ids) =
        provider_result.and_then(Result::ok).unwrap_or_default();

    budget.check()?;
    let today = today_usage(db, budget).ok();
    budget.check()?;
    let availability_hours = provider_availability::normalized_availability_hours(
        crate::settings::read(app)
            .map(|settings| settings.provider_availability_hours)
            .unwrap_or(crate::settings::DEFAULT_PROVIDER_AVAILABILITY_HOURS),
    );
    let provider_details_result = request.include_providers.then(|| {
        load_provider_observations(
            db,
            (request.scope != CliScope::All).then(|| request.scope.as_str()),
            request.now_ms,
            availability_hours,
            request.bucket_count,
            &spend,
            budget,
        )
    });
    budget.check()?;
    let provider_details_available = provider_details_result
        .as_ref()
        .is_none_or(|result| result.is_ok());
    let (provider_details, provider_details_truncated) = provider_details_result
        .and_then(Result::ok)
        .unwrap_or_default();
    budget
        .counts
        .push(("candidates", provider_candidates.len()));
    budget.counts.push(("details", provider_details.len()));
    Ok(DbProjection {
        inference_available,
        inference_rows,
        recent_available,
        recent_rows,
        terminal_trace_ids,
        provider_available,
        provider_cli_key,
        provider_candidates,
        limited_provider_ids,
        today,
        provider_details_requested: request.include_providers,
        provider_details_available,
        provider_details,
        provider_details_truncated,
        availability_hours,
    })
}

fn load_provider_candidates(
    db: &crate::db::Db,
    cli_key: &str,
    now_unix: i64,
    spend: &crate::shared::error::AppResult<
        HashMap<i64, provider_limit_usage::ProviderLimitUsageRow>,
    >,
    budget: &mut ProjectionBudget,
) -> crate::shared::error::AppResult<(Vec<ProviderCandidate>, HashSet<i64>)> {
    let spend = spend.as_ref().map_err(Clone::clone)?;
    let providers = budget.stage("candidate_rows", || {
        providers::list_enabled_gateway_provider_identities_using_active_mode(db, cli_key)
    })?;
    let mut limited_provider_ids = spend
        .values()
        .filter(|row| row.cli_key == cli_key && row.is_limit_reached())
        .map(|row| row.provider_id)
        .collect::<HashSet<_>>();
    let candidate_ids = providers
        .iter()
        .filter(|provider| provider.oauth_candidate)
        .map(|provider| provider.id)
        .collect::<Vec<_>>();
    for provider_ids in
        candidate_ids.chunks(crate::domain::provider_oauth_limits::MAX_DISPLAY_PROVIDER_IDS)
    {
        limited_provider_ids.extend(
            budget
                .stage("candidate_oauth", || {
                    Ok(
                        crate::domain::provider_oauth_limits::list_display_snapshots(
                            db,
                            provider_ids,
                            now_unix,
                        )
                        .inspect_err(|err| {
                            tracing::warn!("OAuth quota candidate read failed: {err}")
                        })
                        .unwrap_or_default(),
                    )
                })?
                .into_iter()
                .filter(|snapshot| snapshot.limited)
                .map(|snapshot| snapshot.provider_id),
        );
    }
    let providers = providers
        .into_iter()
        .map(|provider| ProviderCandidate {
            id: provider.id,
            name: bounded_text(&provider.name, 128),
        })
        .collect();
    Ok((providers, limited_provider_ids))
}

fn load_provider_observations(
    db: &crate::db::Db,
    cli_key: Option<&str>,
    now_ms: i64,
    availability_hours: u32,
    bucket_count: Option<u16>,
    spend: &crate::shared::error::AppResult<
        HashMap<i64, provider_limit_usage::ProviderLimitUsageRow>,
    >,
    budget: &mut ProjectionBudget,
) -> crate::shared::error::AppResult<(Vec<ProviderObservation>, bool)> {
    let spend_by_provider = spend.as_ref().map_err(Clone::clone)?;
    let (rows, truncated) = budget.stage("detail_rows", || {
        providers::list_observer_rows(db, cli_key, PROVIDER_STATUS_LIMIT)
    })?;
    let provider_ids = rows.iter().map(|row| row.id).collect::<Vec<_>>();
    let availability_by_provider = budget
        .stage("detail_availability", || {
            provider_availability::timelines(
                db,
                &provider_ids,
                availability_hours,
                bucket_count.unwrap_or(provider_availability::TUI_PROVIDER_AVAILABILITY_BUCKETS),
                now_ms,
            )
        })
        .map(|timelines| {
            timelines
                .into_iter()
                .map(|timeline| {
                    (
                        timeline.provider_id,
                        observer_availability_timeline(timeline),
                    )
                })
                .collect::<HashMap<_, _>>()
        })
        .unwrap_or_default();
    let oauth_by_provider = budget
        .stage("detail_oauth", || {
            Ok(
                crate::domain::provider_oauth_limits::list_display_snapshots(
                    db,
                    &provider_ids,
                    now_ms / 1_000,
                )
                .inspect_err(|err| tracing::warn!("OAuth quota observer read failed: {err}"))
                .unwrap_or_default(),
            )
        })?
        .into_iter()
        .map(|snapshot| (snapshot.provider_id, snapshot))
        .collect::<HashMap<_, _>>();

    let items = rows
        .into_iter()
        .map(|row| {
            let spend = spend_by_provider.get(&row.id);
            let oauth = oauth_by_provider.get(&row.id);
            let account_usage_target = row
                .account_usage_values
                .as_ref()
                .and_then(|values| {
                    crate::domain::provider_account_usage::refresh_schedule_from_value(
                        values,
                        row.account_usage_updated_at.unwrap_or_default(),
                    )
                })
                .map(|schedule| {
                    crate::app::provider_account_usage_runtime::ProviderAccountUsageTarget {
                        provider_id: row.id,
                        schedule,
                    }
                });
            ProviderObservation {
                id: row.id,
                cli_key: bounded_text(&row.cli_key, 16),
                name: bounded_text(&row.name, 128),
                enabled: row.enabled,
                auth_kind: if row.auth_mode == "oauth" {
                    "oauth".to_string()
                } else {
                    "api_key".to_string()
                },
                route_rank: row.route_rank.map(|rank| rank.max(0).saturating_add(1)),
                route_enabled: row.route_enabled,
                spend_limited: spend.is_some_and(|value| value.is_limit_reached()),
                spend_windows: spend.map(spend_windows).unwrap_or_default(),
                oauth_limited: oauth.is_some_and(|value| value.limited),
                oauth_limited_reset_at: oauth.and_then(|value| value.limited_reset_at),
                oauth_quota: oauth.map(|value| ObserverProviderOAuthQuota {
                    short_label: value
                        .limit_short_label
                        .as_deref()
                        .map(|text| bounded_text(text, 32)),
                    five_hour_text: value
                        .limit_5h_text
                        .as_deref()
                        .map(|text| bounded_text(text, 96)),
                    weekly_text: value
                        .limit_weekly_text
                        .as_deref()
                        .map(|text| bounded_text(text, 96)),
                    five_hour_reset_at_unix: value.limit_5h_reset_at,
                    weekly_reset_at_unix: value.limit_weekly_reset_at,
                    checked_at_unix: value.checked_at,
                }),
                availability: availability_by_provider.get(&row.id).cloned(),
                account_usage_target,
            }
        })
        .collect();
    Ok((items, truncated))
}

fn observer_availability_timeline(
    timeline: crate::domain::provider_availability::ProviderAvailabilityTimeline,
) -> ObserverProviderAvailabilityTimeline {
    ObserverProviderAvailabilityTimeline {
        hours: timeline.hours,
        bucket_minutes: timeline.bucket_minutes,
        success_count: timeline.success_count,
        failure_count: timeline.failure_count,
        buckets: timeline
            .buckets
            .into_iter()
            .map(|bucket| ObserverProviderAvailabilityBucket {
                start_at_ms: bucket.start_at_ms,
                end_at_ms: bucket.end_at_ms,
                success_count: bucket.success_count,
                failure_count: bucket.failure_count,
                state: match bucket.state {
                    crate::domain::provider_availability::ProviderAvailabilityState::Healthy => {
                        ObserverProviderAvailabilityState::Healthy
                    }
                    crate::domain::provider_availability::ProviderAvailabilityState::Degraded => {
                        ObserverProviderAvailabilityState::Degraded
                    }
                    crate::domain::provider_availability::ProviderAvailabilityState::Unhealthy => {
                        ObserverProviderAvailabilityState::Unhealthy
                    }
                    crate::domain::provider_availability::ProviderAvailabilityState::NoData => {
                        ObserverProviderAvailabilityState::NoData
                    }
                },
            })
            .collect(),
    }
}

fn spend_windows(
    row: &provider_limit_usage::ProviderLimitUsageRow,
) -> Vec<ObserverProviderSpendWindow> {
    let mut windows = Vec::new();
    push_spend_window(&mut windows, "5h", row.usage_5h_usd, row.limit_5h_usd);
    push_spend_window(
        &mut windows,
        "daily",
        row.usage_daily_usd,
        row.limit_daily_usd,
    );
    push_spend_window(
        &mut windows,
        "weekly",
        row.usage_weekly_usd,
        row.limit_weekly_usd,
    );
    push_spend_window(
        &mut windows,
        "monthly",
        row.usage_monthly_usd,
        row.limit_monthly_usd,
    );
    push_spend_window(
        &mut windows,
        "total",
        row.usage_total_usd,
        row.limit_total_usd,
    );
    windows
}

fn push_spend_window(
    output: &mut Vec<ObserverProviderSpendWindow>,
    window: &str,
    usage_usd: f64,
    limit_usd: Option<f64>,
) {
    let Some(limit_usd) = limit_usd.filter(|value| value.is_finite() && *value >= 0.0) else {
        return;
    };
    let usage_usd = if usage_usd.is_finite() {
        usage_usd.max(0.0)
    } else {
        0.0
    };
    output.push(ObserverProviderSpendWindow {
        window: window.to_string(),
        usage_usd,
        limit_usd,
    });
}

fn preferred_cli_key(
    scope: CliScope,
    last_inference: Option<&request_logs::RequestLogSummary>,
) -> Option<String> {
    if scope != CliScope::All {
        return Some(scope.as_str().to_string());
    }
    last_inference.map(|row| row.cli_key.clone())
}

fn today_usage(
    db: &crate::db::Db,
    budget: &mut ProjectionBudget,
) -> crate::shared::error::AppResult<ObserverTodayUsage> {
    let summary = budget.stage("today_summary", || usage_stats::summary(db, "today", None))?;
    let params = usage_stats::UsageQueryParams {
        period: "daily".to_string(),
        start_ts: None,
        end_ts: None,
        cli_key: None,
        provider_id: None,
        day_start_hour: None,
        exclude_cx2cc_gateway_bridge: None,
    };
    let rows = budget.stage("today_cost", || {
        usage_stats::leaderboard_v2(db, "cli", &params, None)
    })?;
    let mut covered = false;
    let mut cost_usd = 0.0_f64;
    for value in rows.into_iter().filter_map(|row| row.cost_usd) {
        if value.is_finite() && value >= 0.0 {
            covered = true;
            cost_usd += value;
        }
    }
    Ok(ObserverTodayUsage {
        total_tokens: summary.total_tokens.max(0),
        cost_usd: covered.then_some(cost_usd),
    })
}

fn preferred_provider<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    gateway_running: bool,
    now_unix: i64,
    projection: &DbProjection,
) -> ObserverSection<ObserverPreferredProvider> {
    if !projection.provider_available {
        return ObserverSection::unavailable();
    }
    if !gateway_running {
        return ObserverSection::empty();
    }
    let Some(cli_key) = projection.provider_cli_key.as_deref() else {
        return ObserverSection::empty();
    };
    let provider_ids = projection
        .provider_candidates
        .iter()
        .map(|provider| provider.id)
        .collect::<Vec<_>>();
    let statuses =
        gateway_runtime_access::app_gateway_circuit_status_peek(app, &provider_ids, now_unix);
    let by_id = statuses
        .into_iter()
        .map(|status| (status.provider_id, status))
        .collect::<HashMap<_, _>>();
    first_eligible_provider(
        &projection.provider_candidates,
        &projection.limited_provider_ids,
        &by_id,
        now_unix,
    )
    .map(|(provider, status)| ObserverPreferredProvider {
        cli_key: cli_key.to_string(),
        provider_name: provider.name.clone(),
        circuit_state: status.state.clone(),
    })
    .map(ObserverSection::ready)
    .unwrap_or_else(ObserverSection::empty)
}

fn project_provider_statuses<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    gateway_running: bool,
    now_unix: i64,
    projection: &DbProjection,
    account_usage_by_provider: &HashMap<
        i64,
        crate::app::provider_account_usage_runtime::ProviderAccountUsageDisplaySnapshot,
    >,
) -> Option<ObserverSection<ObserverProviderCollection>> {
    if !projection.provider_details_requested {
        return None;
    }
    if !projection.provider_details_available {
        return Some(ObserverSection::unavailable());
    }
    let provider_ids = projection
        .provider_details
        .iter()
        .map(|provider| provider.id)
        .collect::<Vec<_>>();
    let statuses = if gateway_running {
        gateway_runtime_access::app_gateway_circuit_status_peek(app, &provider_ids, now_unix)
    } else {
        Vec::new()
    };
    let by_id = statuses
        .into_iter()
        .map(|status| (status.provider_id, status))
        .collect::<HashMap<_, _>>();
    let mut preferred_cli_keys = HashSet::new();
    let items = projection
        .provider_details
        .iter()
        .map(|provider| {
            let circuit = by_id.get(&provider.id);
            let eligibility = provider_eligibility(provider, circuit, gateway_running, now_unix);
            let preferred = matches!(eligibility, "ready" | "half_open")
                && preferred_cli_keys.insert(provider.cli_key.clone());
            let circuit_recover_at = circuit
                .and_then(|status| status.cooldown_until.or(status.open_until))
                .filter(|until| *until > now_unix);
            ObserverProviderStatus {
                provider_id: provider.id,
                cli_key: provider.cli_key.clone(),
                provider_name: provider.name.clone(),
                route_rank: provider.route_rank,
                provider_enabled: provider.enabled,
                route_enabled: provider.route_enabled,
                auth_kind: provider.auth_kind.clone(),
                preferred,
                eligibility: eligibility.to_string(),
                circuit_state: circuit.map(|status| bounded_text(&status.state, 24)),
                circuit_failure_count: circuit.map(|status| status.failure_count),
                circuit_failure_threshold: circuit.map(|status| status.failure_threshold),
                recover_at_unix: if eligibility == "oauth_limited" {
                    provider.oauth_limited_reset_at
                } else {
                    circuit_recover_at
                },
                spend_windows: provider.spend_windows.clone(),
                oauth_quota: provider.oauth_quota.clone(),
                account_usage: provider.account_usage_target.map(|_| {
                    let snapshot = account_usage_by_provider.get(&provider.id);
                    ObserverProviderAccountUsage {
                        state: snapshot
                            .map(|value| value.state)
                            .unwrap_or("loading")
                            .to_string(),
                        amount: snapshot.and_then(|value| value.amount),
                        unit: snapshot
                            .and_then(|value| value.unit.as_deref())
                            .map(|value| bounded_text(value, 24)),
                        last_fetched_at_unix: snapshot.and_then(|value| value.last_fetched_at),
                    }
                }),
                availability: provider.availability.clone(),
                iq: None,
            }
        })
        .collect();
    Some(ObserverSection::ready(ObserverProviderCollection {
        items,
        truncated: projection.provider_details_truncated,
    }))
}

fn provider_eligibility(
    provider: &ProviderObservation,
    circuit: Option<&crate::gateway::GatewayProviderCircuitStatus>,
    gateway_running: bool,
    now_unix: i64,
) -> &'static str {
    if !provider.enabled {
        return "provider_disabled";
    }
    if provider.route_rank.is_none() {
        return "not_in_route";
    }
    if !provider.route_enabled {
        return "route_disabled";
    }
    if provider.spend_limited {
        return "spend_limited";
    }
    if provider.oauth_limited {
        return "oauth_limited";
    }
    if !gateway_running {
        return "gateway_stopped";
    }
    let Some(circuit) = circuit else {
        return "unknown";
    };
    if circuit.cooldown_until.is_some_and(|until| until > now_unix) {
        return "cooldown";
    }
    match circuit.state.as_str() {
        "OPEN" => "circuit_open",
        "HALF_OPEN" => "half_open",
        "CLOSED" => "ready",
        _ => "unknown",
    }
}

fn first_eligible_provider<'a>(
    providers: &'a [ProviderCandidate],
    limited_provider_ids: &HashSet<i64>,
    statuses: &'a HashMap<i64, crate::gateway::GatewayProviderCircuitStatus>,
    now_unix: i64,
) -> Option<(
    &'a ProviderCandidate,
    &'a crate::gateway::GatewayProviderCircuitStatus,
)> {
    providers.iter().find_map(|provider| {
        if limited_provider_ids.contains(&provider.id) {
            return None;
        }
        let status = statuses.get(&provider.id)?;
        let cooldown_active = status.cooldown_until.is_some_and(|until| until > now_unix);
        (status.state != "OPEN" && !cooldown_active).then_some((provider, status))
    })
}

fn recent_query_limit(history_limit: usize) -> Option<usize> {
    (history_limit > 0).then_some(history_limit)
}

fn load_observer_recent_rows<F>(
    history_limit: usize,
    load: F,
) -> crate::shared::error::AppResult<Vec<request_logs::RequestLogSummary>>
where
    F: FnOnce(usize) -> crate::shared::error::AppResult<Vec<request_logs::RequestLogSummary>>,
{
    match recent_query_limit(history_limit) {
        Some(limit) => load(limit),
        None => Ok(Vec::new()),
    }
}

fn observer_active_trace_ids(active: &[ActiveRequestSnapshotItem]) -> Vec<String> {
    active.iter().map(|item| item.trace_id.clone()).collect()
}

fn project_active(item: &ActiveRequestSnapshotItem, now_ms: i64) -> ObserverRequest {
    let configured_model_route = item.current_attempt.as_ref().and_then(|attempt| {
        parse_configured_model_route(
            attempt
                .observer_special_settings_json()
                .or(item.special_settings_json.as_deref()),
            Some(attempt.observer_provider_id()),
        )
    });
    let attempt_count = item
        .current_attempt
        .as_ref()
        .map(|attempt| attempt.observer_attempt_index())
        .unwrap_or(0);
    let provider_name = item
        .current_attempt
        .as_ref()
        .map(|attempt| bounded_text(attempt.observer_provider_name(), 128));
    let route = item
        .current_attempt
        .as_ref()
        .map(|attempt| {
            vec![ObserverRouteHop {
                provider_name: bounded_text(attempt.observer_provider_name(), 128),
                attempts: 1,
                skipped: false,
                ok: false,
                status: attempt.observer_status().map(i64::from),
                error_code: None,
            }]
        })
        .unwrap_or_default();
    ObserverRequest {
        key: bounded_text(&item.trace_id, 256),
        state: ObserverRequestState::Active,
        cli_key: bounded_text(&item.cli_key, 32),
        method: bounded_text(&item.method, 32),
        path: bounded_text(&item.path, 512),
        model: bounded_optional(item.requested_model.as_deref(), 256),
        provider_name,
        status: None,
        error_code: None,
        interrupted: false,
        created_at_ms: item.created_at_ms.max(0),
        last_activity_ms: item.last_activity_ms.max(item.created_at_ms).max(0),
        duration_ms: Some(now_ms.saturating_sub(item.created_at_ms).max(0)),
        ttfb_ms: None,
        visible_ttfb_ms: None,
        upstream_stream_duration_ms: None,
        upstream_stream_timing_version: 0,
        final_upstream_attempt_duration_ms: None,
        final_upstream_attempt_timing_version: 0,
        estimated_final_upstream_attempt_duration_ms: None,
        live_phase: item.live_phase.map(observer_live_phase),
        timing: None,
        attempt_count,
        retry_count: attempt_count.saturating_sub(1),
        provider_switch_count: 0,
        has_failover: false,
        session_reuse: item
            .current_attempt
            .as_ref()
            .is_some_and(|attempt| attempt.observer_session_reuse()),
        session_id: bounded_optional(item.session_id.as_deref(), 256),
        folder_name: None,
        usage: None,
        cost_usd: None,
        route,
        context_compaction: parse_context_compaction(item.special_settings_json.as_deref()),
        requested_reasoning_effort: if item.cli_key == "codex" {
            parse_requested_reasoning_effort(item.special_settings_json.as_deref())
        } else {
            None
        },
        configured_model_route,
    }
}

fn project_terminal(row: &request_logs::RequestLogSummary) -> ObserverRequest {
    let attempt_count = u32::try_from(row.attempt_count.max(0)).unwrap_or(u32::MAX);
    let route = row
        .route
        .iter()
        .take(ROUTE_HOP_LIMIT)
        .map(|hop| ObserverRouteHop {
            provider_name: bounded_text(&hop.provider_name, 128),
            attempts: u32::try_from(hop.attempts.max(0)).unwrap_or(u32::MAX),
            skipped: hop.skipped,
            ok: hop.ok,
            status: hop.status.filter(|status| (100..=999).contains(status)),
            error_code: bounded_optional(hop.error_code.as_deref(), 128),
        })
        .collect::<Vec<_>>();
    let (provider_switch_count, retry_count) = effective_terminal_route_counts(&row.route);
    let provider_name = non_empty(&row.final_provider_name)
        .or_else(|| non_empty(&row.start_provider_name))
        .map(|name| bounded_text(name, 128));
    let usage_present = row.input_tokens.is_some()
        || row.output_tokens.is_some()
        || row.total_tokens.is_some()
        || row.cache_read_input_tokens.is_some()
        || row.cache_creation_input_tokens.is_some();
    ObserverRequest {
        key: bounded_text(&row.trace_id, 256),
        state: ObserverRequestState::Terminal,
        cli_key: bounded_text(&row.cli_key, 32),
        method: bounded_text(&row.method, 32),
        path: bounded_text(&row.path, 512),
        model: bounded_optional(row.requested_model.as_deref(), 256),
        provider_name,
        status: row.status.filter(|status| (100..=999).contains(status)),
        error_code: bounded_optional(row.error_code.as_deref(), 128),
        interrupted: row.is_interrupted,
        created_at_ms: row.created_at_ms.max(0),
        last_activity_ms: row.last_activity_ms.unwrap_or(row.created_at_ms).max(0),
        duration_ms: Some(row.duration_ms.max(0)),
        ttfb_ms: row.ttfb_ms.filter(|value| *value >= 0),
        visible_ttfb_ms: row.visible_ttfb_ms.filter(|value| *value >= 0),
        upstream_stream_duration_ms: row.upstream_stream_duration_ms.filter(|value| *value > 0),
        upstream_stream_timing_version: row.upstream_stream_timing_version,
        final_upstream_attempt_duration_ms: row
            .final_upstream_attempt_duration_ms
            .filter(|value| *value > 0),
        final_upstream_attempt_timing_version: row.final_upstream_attempt_timing_version,
        estimated_final_upstream_attempt_duration_ms: row
            .estimated_final_upstream_attempt_duration_ms
            .filter(|value| *value > 0),
        live_phase: None,
        timing: parse_observer_request_timing(row.request_telemetry_json.as_deref()),
        attempt_count,
        retry_count,
        provider_switch_count,
        has_failover: row.has_failover,
        session_reuse: row.session_reuse,
        session_id: bounded_optional(row.session_id.as_deref(), 256),
        folder_name: None,
        usage: usage_present.then(|| ObserverRequestUsage {
            input_tokens: non_negative(row.effective_input_tokens.or(row.input_tokens)),
            output_tokens: non_negative(row.output_tokens),
            total_tokens: non_negative(row.total_tokens),
            cache_read_tokens: non_negative(row.cache_read_input_tokens),
            cache_creation_tokens: non_negative(row.cache_creation_input_tokens),
        }),
        cost_usd: row
            .cost_usd
            .filter(|value| value.is_finite() && *value >= 0.0),
        route,
        context_compaction: parse_context_compaction(row.special_settings_json.as_deref()),
        requested_reasoning_effort: if row.cli_key == "codex" {
            parse_requested_reasoning_effort(row.special_settings_json.as_deref())
        } else {
            None
        },
        configured_model_route: parse_configured_model_route(
            row.special_settings_json.as_deref(),
            Some(row.final_provider_id),
        ),
    }
}

fn effective_terminal_route_counts(route: &[request_logs::RequestLogRouteHop]) -> (u32, u32) {
    let mut previous_provider: Option<String> = None;
    let mut provider_switch_count = 0_u32;
    let mut retry_count = 0_u32;

    for hop in route
        .iter()
        .take(ROUTE_HOP_LIMIT)
        .filter(|hop| !hop.skipped)
    {
        let attempts = u32::try_from(hop.attempts.max(1)).unwrap_or(u32::MAX);
        retry_count = retry_count.saturating_add(attempts.saturating_sub(1));

        let provider = if hop.provider_id > 0 {
            Some(format!("id:{}", hop.provider_id))
        } else {
            non_empty(&hop.provider_name).map(|name| format!("name:{}", bounded_text(name, 128)))
        };
        let Some(provider) = provider else {
            continue;
        };
        if previous_provider
            .as_ref()
            .is_some_and(|previous| previous != &provider)
        {
            provider_switch_count = provider_switch_count.saturating_add(1);
        }
        previous_provider = Some(provider);
    }

    (provider_switch_count, retry_count)
}

fn dominant_provider(
    rows: &[&request_logs::RequestLogSummary],
) -> Option<ObserverDominantProvider> {
    let sample = rows
        .iter()
        .copied()
        .take(DOMINANT_PROVIDER_SAMPLE_LIMIT)
        .collect::<Vec<_>>();
    let mut counts = HashMap::<String, u8>::new();
    for row in &sample {
        let Some(name) = terminal_provider_name(row) else {
            continue;
        };
        let count = counts.entry(bounded_text(name, 128)).or_insert(0);
        *count = count.saturating_add(1);
    }
    let max_count = counts.values().copied().max()?;
    let provider_name = sample.iter().find_map(|row| {
        let name = terminal_provider_name(row)?;
        let name = bounded_text(name, 128);
        (counts.get(&name).copied() == Some(max_count)).then_some(name)
    })?;
    Some(ObserverDominantProvider {
        provider_name,
        count: max_count,
        sample_size: u8::try_from(sample.len()).unwrap_or(u8::MAX),
    })
}

fn terminal_provider_name(row: &request_logs::RequestLogSummary) -> Option<&str> {
    non_empty(&row.final_provider_name).or_else(|| non_empty(&row.start_provider_name))
}

fn parse_context_compaction(raw: Option<&str>) -> Option<ObserverContextCompaction> {
    let raw = raw?.trim();
    if raw.is_empty() || raw.len() > SPECIAL_SETTINGS_MAX_BYTES {
        return None;
    }
    let parsed = serde_json::from_str::<Value>(raw).ok()?;
    let values = match &parsed {
        Value::Array(items) => items.iter().collect::<Vec<_>>(),
        Value::Object(_) => vec![&parsed],
        _ => return None,
    };
    values.into_iter().rev().find_map(|value| {
        let object = value.as_object()?;
        (object.get("type")?.as_str()? == "codex_context_compaction").then_some(())?;
        Some(ObserverContextCompaction {
            mode: known_value(object.get("mode")?, &["local", "remote", "unknown"])?,
            implementation: known_value(
                object.get("implementation")?,
                &[
                    "responses",
                    "responses_compact",
                    "responses_compaction_v2",
                    "unknown",
                ],
            )?,
            trigger: known_value(object.get("trigger")?, &["manual", "auto", "unknown"])?,
            reason: known_value(
                object.get("reason")?,
                &[
                    "user_requested",
                    "context_limit",
                    "model_downshift",
                    "comp_hash_changed",
                    "unknown",
                ],
            )?,
            phase: known_value(
                object.get("phase")?,
                &["standalone_turn", "pre_turn", "mid_turn", "unknown"],
            )?,
            strategy: known_value(
                object.get("strategy")?,
                &["memento", "prefix_compaction", "unknown"],
            )?,
        })
    })
}

fn parse_configured_model_route(
    raw: Option<&str>,
    final_provider_id: Option<i64>,
) -> Option<ObserverConfiguredModelRoute> {
    let raw = raw?.trim();
    if raw.is_empty() || raw.len() > SPECIAL_SETTINGS_MAX_BYTES {
        return None;
    }
    let parsed = serde_json::from_str::<Value>(raw).ok()?;
    let values = match &parsed {
        Value::Array(items) => items.iter().collect::<Vec<_>>(),
        Value::Object(_) => vec![&parsed],
        _ => return None,
    };
    values.into_iter().rev().find_map(|value| {
        let object = value.as_object()?;
        if object.get("type")?.as_str()? != "configured_model_route"
            || !object.get("applied")?.as_bool()?
        {
            return None;
        }
        let provider_id = object.get("providerId")?.as_i64()?;
        if provider_id <= 0 || final_provider_id.is_some_and(|expected| expected != provider_id) {
            return None;
        }
        let source_model = bounded_optional(object.get("sourceModel")?.as_str(), 256)?;
        let effective_model = bounded_optional(object.get("effectiveModel")?.as_str(), 256)?;
        let policy_source = known_value(
            object.get("policySource")?,
            &["global", "provider", "provider_cross"],
        )?;
        let model_applied = object.get("modelApplied")?.as_bool()?;
        let reasoning_effort_applied = object.get("reasoningEffortApplied")?.as_bool()?;
        if !model_applied && !reasoning_effort_applied {
            return None;
        }
        let reasoning_effort = object
            .get("reasoningEffort")
            .and_then(Value::as_str)
            .and_then(|value| bounded_optional(Some(value), 128));
        if reasoning_effort_applied && reasoning_effort.is_none() {
            return None;
        }
        Some(ObserverConfiguredModelRoute {
            source_model,
            effective_model,
            reasoning_effort,
            policy_source,
            model_applied,
            reasoning_effort_applied,
        })
    })
}

fn parse_requested_reasoning_effort(raw: Option<&str>) -> Option<String> {
    let raw = raw?.trim();
    if raw.is_empty() || raw.len() > SPECIAL_SETTINGS_MAX_BYTES {
        return None;
    }
    let parsed = serde_json::from_str::<Value>(raw).ok()?;
    let values = match &parsed {
        Value::Array(items) => items.iter().collect::<Vec<_>>(),
        Value::Object(_) => vec![&parsed],
        _ => return None,
    };
    values.into_iter().rev().find_map(|value| {
        let object = value.as_object()?;
        if object.get("type")?.as_str()? != "codex_reasoning_effort" {
            return None;
        }
        object
            .get("effort")
            .and_then(Value::as_str)
            .and_then(normalize_reasoning_effort)
            .or_else(|| {
                object
                    .get("rawEffort")
                    .and_then(Value::as_str)
                    .and_then(normalize_reasoning_effort)
            })
    })
}

fn normalize_reasoning_effort(value: &str) -> Option<String> {
    let value = value.trim().to_ascii_lowercase();
    matches!(
        value.as_str(),
        "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
    )
    .then_some(value)
}

fn observer_live_phase(phase: ActiveRequestLivePhase) -> String {
    match phase {
        ActiveRequestLivePhase::Preparing => "preparing",
        ActiveRequestLivePhase::Uploading => "uploading",
        ActiveRequestLivePhase::WaitingFirstByte => "waiting_first_byte",
        ActiveRequestLivePhase::Streaming => "streaming",
    }
    .into()
}

fn is_loopback_proxy_label(label: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(label.trim()) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    host.parse::<std::net::IpAddr>()
        .is_ok_and(|ip| ip.is_loopback())
}

fn parse_observer_request_timing(raw: Option<&str>) -> Option<ObserverRequestTiming> {
    let raw = raw?.trim();
    if raw.is_empty() || raw.len() > REQUEST_TELEMETRY_MAX_BYTES {
        return None;
    }
    let parsed = serde_json::from_str::<Value>(raw).ok()?;
    let root = parsed.as_object()?;
    if root.get("v").and_then(Value::as_u64).unwrap_or(0) == 0 {
        return None;
    }
    let timing = root.get("timing")?.as_object()?;
    let read_u64 = |obj: &serde_json::Map<String, Value>, key: &str| {
        obj.get(key)
            .and_then(Value::as_u64)
            .filter(|value| *value <= 9_007_199_254_740_991)
    };
    let gateway_prepare_ms = read_u64(timing, "gateway_prepare_ms");
    let final_attempt_send_offset_ms = read_u64(timing, "final_attempt_send_offset_ms");
    let connect_wait_ms = read_u64(timing, "connect_wait_ms");
    let upload_ms = read_u64(timing, "upload_ms");
    let response_headers_ms = read_u64(timing, "response_headers_ms");
    let first_output_ms = read_u64(timing, "first_output_ms");
    if gateway_prepare_ms.is_none()
        && final_attempt_send_offset_ms.is_none()
        && connect_wait_ms.is_none()
        && upload_ms.is_none()
        && response_headers_ms.is_none()
        && first_output_ms.is_none()
    {
        return None;
    }
    let request_wire_bytes = root
        .get("payload")
        .and_then(Value::as_object)
        .and_then(|payload| read_u64(payload, "request_wire_bytes"));
    let upload_unmeasured = root
        .get("network")
        .and_then(Value::as_object)
        .is_some_and(|network| {
            let explicit = network.get("proxy_mode").and_then(Value::as_str) == Some("explicit");
            let loopback = network
                .get("proxy_label")
                .and_then(Value::as_str)
                .is_some_and(is_loopback_proxy_label);
            if !explicit || !loopback {
                return false;
            }
            let (Some(ms), Some(bytes)) = (upload_ms, request_wire_bytes) else {
                return false;
            };
            if bytes == 0 {
                return false;
            }
            ms <= 5 || (bytes as f64 / ms as f64) * 1000.0 > 100.0 * 1024.0 * 1024.0
        });
    Some(ObserverRequestTiming {
        gateway_prepare_ms,
        final_attempt_send_offset_ms,
        connect_wait_ms,
        upload_ms,
        response_headers_ms,
        first_output_ms,
        request_wire_bytes,
        upload_unmeasured,
    })
}

fn known_value(value: &Value, allowed: &[&str]) -> Option<String> {
    let value = value.as_str()?;
    allowed.contains(&value).then(|| value.to_string())
}

fn non_negative(value: Option<i64>) -> Option<i64> {
    value.filter(|value| *value >= 0)
}

fn non_empty(value: &str) -> Option<&str> {
    let value = value.trim();
    (!value.is_empty()).then_some(value)
}

fn bounded_optional(value: Option<&str>, max_chars: usize) -> Option<String> {
    value
        .and_then(non_empty)
        .map(|value| bounded_text(value, max_chars))
}

fn bounded_text(value: &str, max_chars: usize) -> String {
    value
        .chars()
        .filter(|character| {
            !character.is_control()
                && !matches!(
                    *character,
                    '\u{202A}'
                        ..='\u{202E}'
                            | '\u{2066}'
                                ..='\u{2069}'
                )
        })
        .take(max_chars)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn active_snapshot(
        trace_id: String,
        cli_key: &str,
        created_at_ms: i64,
    ) -> ActiveRequestSnapshotItem {
        ActiveRequestSnapshotItem {
            trace_id,
            cli_key: cli_key.to_string(),
            method: "POST".to_string(),
            path: "/v1/responses".to_string(),
            query: None,
            session_id: None,
            requested_model: None,
            special_settings_json: None,
            internal_source: None,
            created_at_ms,
            last_activity_ms: created_at_ms,
            current_attempt: None,
            live_phase: None,
            upload_sent_bytes: None,
            upload_total_bytes: None,
            stream_chunks: None,
            stream_received_bytes: None,
            live_output_tokens: None,
        }
    }

    fn insert_observer_provider(db: &crate::db::Db, name: &str, total_limit: Option<f64>) -> i64 {
        crate::providers::upsert(
            db,
            crate::providers::ProviderUpsertParams {
                proxy_mode: None,
                proxy_preset_uuid: None,
                upstream_http_protocol: None,
                upstream_request_compression: None,
                custom_headers: None,
                provider_id: None,
                cli_key: "codex".to_string(),
                name: name.to_string(),
                base_urls: vec!["https://example.test".to_string()],
                base_url_mode: crate::providers::ProviderBaseUrlMode::Order,
                auth_mode: Some(crate::providers::ProviderAuthMode::ApiKey),
                api_key: Some("test-key".to_string()),
                enabled: true,
                cost_multiplier: 1.0,
                priority: Some(0),
                claude_models: None,
                model_mapping: None,
                availability_test_model: None,
                availability_probe_enabled: false,
                availability_probe_interval_minutes: 10,
                limit_5h_usd: None,
                limit_daily_usd: None,
                daily_reset_mode: None,
                daily_reset_time: None,
                limit_weekly_usd: None,
                limit_monthly_usd: None,
                limit_total_usd: total_limit,
                tags: None,
                note: None,
                source_provider_id: None,
                bridge_type: None,
                stream_idle_timeout_seconds: None,
                extension_values: None,
                account_usage_credentials_patch: None,
                account_usage_credentials_copy_from_provider_id: None,
                upstream_retry_policy_override: None,
                upstream_retry_policy_override_specified: false,
                model_routing_policy_override: None,
                model_routing_policy_override_specified: false,
                oauth_min_remaining_percent: None,
                oauth_min_remaining_percent_specified: false,
                oauth_use_credits: None,
            },
        )
        .expect("insert observer provider")
        .id
    }

    #[test]
    fn compaction_projection_is_strict_and_fail_open() {
        let marker = parse_context_compaction(Some(
            r#"[{"type":"codex_context_compaction","mode":"remote","implementation":"responses_compact","trigger":"manual","reason":"user_requested","phase":"standalone_turn","strategy":"memento"}]"#,
        ))
        .expect("valid marker");
        assert_eq!(marker.mode, "remote");
        assert_eq!(marker.implementation, "responses_compact");
        assert!(parse_context_compaction(Some("not-json")).is_none());
        assert!(parse_context_compaction(Some(
            r#"[{"type":"codex_context_compaction","mode":"future"}]"#
        ))
        .is_none());
    }

    #[test]
    fn configured_model_route_projection_is_provider_scoped_and_fail_open() {
        let raw = r#"[{"type":"configured_model_route","providerId":7,"policySource":"provider","sourceModel":"fable5","effectiveModel":"opus4.8","reasoningEffort":"low","applied":true,"modelApplied":true,"reasoningEffortApplied":true}]"#;
        let route = parse_configured_model_route(Some(raw), Some(7)).expect("valid route marker");

        assert_eq!(route.source_model, "fable5");
        assert_eq!(route.effective_model, "opus4.8");
        assert_eq!(route.reasoning_effort.as_deref(), Some("low"));
        assert_eq!(route.policy_source, "provider");
        let cross_raw = r#"[{"type":"configured_model_route","providerId":7,"policySource":"provider_cross","sourceModel":"fable5","effectiveModel":"opus4.8","reasoningEffort":"low","applied":true,"modelApplied":true,"reasoningEffortApplied":true}]"#;
        assert_eq!(
            parse_configured_model_route(Some(cross_raw), Some(7))
                .expect("valid cross route marker")
                .policy_source,
            "provider_cross"
        );
        assert!(parse_configured_model_route(Some(raw), Some(8)).is_none());
        assert!(parse_configured_model_route(Some("not-json"), Some(7)).is_none());
        assert!(parse_configured_model_route(
            Some(
                r#"[{"type":"configured_model_route","providerId":7,"policySource":"future","sourceModel":"fable5","effectiveModel":"opus4.8","applied":true,"modelApplied":true,"reasoningEffortApplied":false}]"#,
            ),
            Some(7),
        )
        .is_none());
    }

    #[test]
    fn requested_reasoning_effort_projection_normalizes_and_fails_open() {
        let raw = r#"[{"type":"codex_reasoning_effort","effort":" MAX ","rawEffort":"max"}]"#;
        assert_eq!(
            parse_requested_reasoning_effort(Some(raw)).as_deref(),
            Some("max")
        );
        let legacy = r#"[{"type":"codex_reasoning_effort","effort":null,"rawEffort":"Ultra"}]"#;
        assert_eq!(
            parse_requested_reasoning_effort(Some(legacy)).as_deref(),
            Some("ultra")
        );
        let invalid_normalized =
            r#"[{"type":"codex_reasoning_effort","effort":"turbo","rawEffort":"high"}]"#;
        assert_eq!(
            parse_requested_reasoning_effort(Some(invalid_normalized)).as_deref(),
            Some("high")
        );
        assert!(parse_requested_reasoning_effort(Some(
            r#"[{"type":"codex_reasoning_effort","effort":"turbo"}]"#
        ))
        .is_none());
        assert!(parse_requested_reasoning_effort(Some("not-json")).is_none());
    }

    #[test]
    fn dominant_provider_prefers_most_recent_on_tie() {
        let make = |id: i64, name: &str| request_logs::RequestLogSummary {
            id,
            trace_id: format!("trace-{id}"),
            cli_key: "codex".to_string(),
            session_id: None,
            method: "POST".to_string(),
            path: "/v1/responses".to_string(),
            excluded_from_stats: false,
            internal_source: None,
            special_settings_json: None,
            requested_model: None,
            status: Some(200),
            error_code: None,
            is_interrupted: false,
            duration_ms: 1,
            ttfb_ms: None,
            visible_ttfb_ms: None,
            upstream_stream_duration_ms: None,
            upstream_stream_timing_version: 0,
            final_upstream_attempt_duration_ms: None,
            final_upstream_attempt_timing_version: 0,
            estimated_final_upstream_attempt_duration_ms: None,
            attempt_count: 1,
            has_failover: false,
            start_provider_id: id,
            start_provider_name: name.to_string(),
            final_provider_id: id,
            final_provider_name: name.to_string(),
            final_provider_source_id: None,
            final_provider_source_name: None,
            route: Vec::new(),
            session_reuse: false,
            input_tokens: None,
            output_tokens: None,
            total_tokens: None,
            cache_read_input_tokens: None,
            cache_creation_input_tokens: None,
            cache_creation_5m_input_tokens: None,
            cache_creation_1h_input_tokens: None,
            effective_input_tokens: None,
            cost_usd: None,
            provider_chain_json: None,
            error_details_json: None,
            cost_multiplier: 1.0,
            created_at_ms: id,
            last_activity_ms: None,
            activity_details_json: None,
            request_telemetry_json: None,
            created_at: id,
        };
        let newest = make(3, "A");
        let middle = make(2, "B");
        let oldest = make(1, "B");
        let fourth = make(0, "A");
        let result = dominant_provider(&[&newest, &middle, &oldest, &fourth]).expect("dominant");
        assert_eq!(result.provider_name, "A");
        assert_eq!(result.count, 2);
    }

    #[test]
    fn zero_history_has_no_recent_query_but_keeps_an_available_empty_projection() {
        assert_eq!(recent_query_limit(0), None);
        assert_eq!(recent_query_limit(50), Some(50));

        let projection = DbProjection::unavailable(false, 0);
        assert!(projection.recent_available);
        assert!(projection.recent_rows.is_empty());
        assert!(!projection.inference_available);

        let called = std::cell::Cell::new(false);
        let rows = load_observer_recent_rows(0, |_| {
            called.set(true);
            Ok(Vec::new())
        })
        .expect("zero history should not query recent rows");
        assert!(rows.is_empty());
        assert!(!called.get(), "zero history must skip the recent query");
    }

    #[test]
    fn active_trace_collection_never_silently_truncates_global_concurrency() {
        let mut active = (0..250)
            .map(|index| active_snapshot(format!("claude-{index}"), "claude", index))
            .collect::<Vec<_>>();
        active.extend(
            (0..250).map(|index| active_snapshot(format!("codex-{index}"), "codex", index + 1_000)),
        );

        let trace_ids = observer_active_trace_ids(&active);

        assert_eq!(trace_ids.len(), 500);
        assert!(trace_ids.iter().any(|trace_id| trace_id == "codex-0"));
        assert!(trace_ids.iter().any(|trace_id| trace_id == "codex-249"));
        assert!(trace_ids.iter().any(|trace_id| trace_id == "claude-0"));
        assert!(trace_ids.iter().any(|trace_id| trace_id == "claude-249"));
    }

    #[test]
    fn observer_text_projection_strips_terminal_and_bidi_controls() {
        assert_eq!(
            bounded_text("safe\u{1b}[31m\n供应\u{202e}商", 128),
            "safe[31m供应商"
        );
    }

    #[test]
    fn preferred_provider_skips_limited_and_circuit_denied_candidates() {
        let providers = vec![
            ProviderCandidate {
                id: 1,
                name: "Limited".to_string(),
            },
            ProviderCandidate {
                id: 2,
                name: "Open".to_string(),
            },
            ProviderCandidate {
                id: 3,
                name: "Ready".to_string(),
            },
        ];
        let limited = HashSet::from([1]);
        let statuses = HashMap::from([
            (
                1,
                crate::gateway::GatewayProviderCircuitStatus {
                    provider_id: 1,
                    state: "CLOSED".to_string(),
                    failure_count: 0,
                    failure_threshold: 3,
                    open_until: None,
                    cooldown_until: None,
                },
            ),
            (
                2,
                crate::gateway::GatewayProviderCircuitStatus {
                    provider_id: 2,
                    state: "OPEN".to_string(),
                    failure_count: 3,
                    failure_threshold: 3,
                    open_until: Some(2_000),
                    cooldown_until: None,
                },
            ),
            (
                3,
                crate::gateway::GatewayProviderCircuitStatus {
                    provider_id: 3,
                    state: "CLOSED".to_string(),
                    failure_count: 0,
                    failure_threshold: 3,
                    open_until: None,
                    cooldown_until: None,
                },
            ),
        ]);

        let selected = first_eligible_provider(&providers, &limited, &statuses, 1_000)
            .expect("eligible provider");
        assert_eq!(selected.0.id, 3);
    }

    #[test]
    fn provider_projection_marks_limits_without_exposing_custom_headers() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db =
            crate::db::init_for_tests(&dir.path().join("observer-limits.db")).expect("init db");
        let spend_limited = insert_observer_provider(&db, "Spend limited", Some(0.0));
        let oauth_limited = insert_observer_provider(&db, "OAuth limited", None);
        let ready = insert_observer_provider(&db, "Ready", None);
        crate::providers::default_route_set_order(
            &db,
            "codex",
            vec![spend_limited, oauth_limited, ready],
        )
        .expect("set route order");
        let conn = db.open_connection().expect("open db");
        conn.execute(
            "UPDATE providers SET custom_headers_json = ?1 WHERE id = ?2",
            rusqlite::params![
                r#"[{"name":"x-observer-secret","value":"synthetic-observer-tenant"}]"#,
                ready,
            ],
        )
        .unwrap();
        conn.execute(
            "UPDATE providers SET auth_mode = 'oauth' WHERE id IN (?1, ?2)",
            rusqlite::params![oauth_limited, ready],
        )
        .expect("mark oauth provider");
        drop(conn);
        crate::domain::provider_oauth_limits::save_snapshot(
            &db,
            crate::domain::provider_oauth_limits::OAuthLimitSnapshotInput {
                provider_id: oauth_limited,
                limit_short_label: None,
                limit_5h_text: Some("0"),
                limit_weekly_text: None,
                limit_5h_reset_at: Some(2_000),
                limit_weekly_reset_at: None,
                reset_credit_available_count: None,
            },
        )
        .expect("save exhausted oauth snapshot");
        db.open_connection().expect("open db").execute(
            "UPDATE provider_oauth_limit_snapshots SET checked_at = 1000 WHERE provider_id = ?1",
            [oauth_limited],
        ).expect("align snapshot with observer test clock");

        let spend = provider_limit_usage::list_v1(&db, Some("codex"))
            .map(|rows| rows.into_iter().map(|row| (row.provider_id, row)).collect());
        let mut budget = ProjectionBudget::new(Instant::now(), CliScope::Codex, true);
        let (providers, limited) =
            load_provider_candidates(&db, "codex", 1_000, &spend, &mut budget)
                .expect("load candidates");
        assert_eq!(
            providers
                .iter()
                .map(|provider| provider.id)
                .collect::<Vec<_>>(),
            vec![spend_limited, oauth_limited, ready]
        );
        assert_eq!(limited, HashSet::from([spend_limited, oauth_limited]));

        let (observed, truncated) =
            load_provider_observations(&db, Some("codex"), 1_000_000, 6, None, &spend, &mut budget)
                .expect("load observations");
        assert!(!truncated);
        assert_eq!(
            observed
                .iter()
                .map(|provider| provider.id)
                .collect::<Vec<_>>(),
            vec![spend_limited, oauth_limited, ready]
        );
        assert!(observed[0].spend_limited);
        assert!(!observed[0].spend_windows.is_empty());
        assert!(observed[1].oauth_limited);
        assert!(observed[1].oauth_quota.is_some());
        assert!(!observed[2].spend_limited);
        assert_eq!(observed[2].auth_kind, "oauth");
        assert!(!observed[2].oauth_limited);
        assert!(observed[2].oauth_quota.is_none());

        let app = tauri::test::mock_app();
        let projection = DbProjection {
            provider_details: observed,
            provider_details_available: true,
            ..DbProjection::unavailable(true, 0)
        };
        let statuses =
            project_provider_statuses(app.handle(), false, 1_000, &projection, &HashMap::new());
        let encoded = serde_json::to_string(&statuses).unwrap();
        assert!(encoded.contains("Ready"));
        assert!(!encoded.contains("x-observer-secret"));
        assert!(!encoded.contains("synthetic-observer-tenant"));
    }

    #[test]
    fn expired_projection_never_starts_the_next_stage() {
        let mut budget = ProjectionBudget::new(Instant::now(), CliScope::All, true);
        budget.deadline = Instant::now();
        let mut called = false;
        let result = budget.stage("query", || {
            called = true;
            Ok(())
        });
        assert_eq!(result.unwrap_err().code(), "OBS_DB_DEADLINE");
        assert!(!called);
    }

    #[tokio::test]
    async fn iq_read_failure_preserves_availability_and_other_snapshot_sections() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::init_for_tests(&dir.path().join("observer-iq.db")).unwrap();
        let provider_id = insert_observer_provider(&db, "Observable provider", None);
        let app = tauri::test::mock_app();
        app.manage(crate::app::gateway_state::GatewayState::default());
        let lane = std::sync::Arc::new(tokio::sync::Semaphore::new(1));
        for count in [None, Some(12), Some(36)] {
            let permit = lane.clone().try_acquire_owned().unwrap();
            let snapshot = build_snapshot(
                app.handle(),
                Some(&db),
                Some(permit),
                CliScope::Codex,
                0,
                true,
                count,
            )
            .await;
            let providers = snapshot.providers.unwrap().value.unwrap();
            let provider = providers
                .items
                .iter()
                .find(|item| item.provider_id == provider_id)
                .unwrap();
            let availability = provider.availability.as_ref().unwrap();
            assert_eq!(availability.buckets.len(), usize::from(count.unwrap_or(12)));
            assert_eq!(provider.iq.is_some(), count.is_some());
            if let Some(iq) = &provider.iq {
                assert!(iq
                    .buckets
                    .iter()
                    .zip(&availability.buckets)
                    .all(|(iq, availability)| {
                        (iq.start_at_ms, iq.end_at_ms)
                            == (availability.start_at_ms, availability.end_at_ms)
                    }));
            }
        }
        db.open_connection()
            .unwrap()
            .execute_batch("ALTER TABLE provider_iq_runs RENAME TO unavailable_iq_runs")
            .unwrap();
        let permit = lane.try_acquire_owned().unwrap();
        let snapshot = build_snapshot(
            app.handle(),
            Some(&db),
            Some(permit),
            CliScope::Codex,
            0,
            true,
            Some(36),
        )
        .await;
        assert!(snapshot.today.available);
        assert!(snapshot.recent_requests.available);
        let providers = snapshot.providers.unwrap().value.unwrap();
        let provider = providers
            .items
            .iter()
            .find(|item| item.provider_id == provider_id)
            .unwrap();
        assert!(provider.iq.is_none());
        assert_eq!(provider.availability.as_ref().unwrap().buckets.len(), 36);
    }

    #[test]
    fn spend_failure_rejects_both_provider_projections_before_querying() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = crate::db::init_for_tests(&dir.path().join("failure.db")).unwrap();
        let spend = Err(crate::shared::error::AppError::new(
            "DB_ERROR",
            "synthetic failure",
        ));
        let mut budget = ProjectionBudget::new(Instant::now(), CliScope::Codex, true);
        assert!(load_provider_candidates(&db, "codex", 1, &spend, &mut budget).is_err());
        assert!(load_provider_observations(
            &db,
            Some("codex"),
            1_000,
            6,
            None,
            &spend,
            &mut budget
        )
        .is_err());
        assert!(budget.stages.is_empty());
    }

    #[test]
    fn fixed_and_all_provider_views_reuse_spend_after_the_source_is_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::init_for_tests(&dir.path().join("shared-spend.db")).unwrap();
        let codex = insert_observer_provider(&db, "codex", Some(0.0));
        let claude = insert_observer_provider(&db, "claude", Some(0.0));
        let conn = db.open_connection().unwrap();
        conn.execute(
            "UPDATE providers SET cli_key = 'claude' WHERE id = ?1",
            [claude],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO default_route_providers (cli_key, provider_id, sort_order, created_at, updated_at) VALUES ('codex', ?1, 0, 1, 1)",
            [codex],
        )
        .unwrap();
        drop(conn);
        let spend = provider_limit_usage::list_v1(&db, None)
            .map(|rows| rows.into_iter().map(|row| (row.provider_id, row)).collect());
        let conn = db.open_connection().unwrap();
        conn.execute_batch("DROP VIEW usage_events").unwrap();
        drop(conn);
        for (scope, expected) in [
            (Some("codex"), vec![codex]),
            (None, vec![codex, claude]),
            (Some("grok"), vec![]),
        ] {
            let mut budget = ProjectionBudget::new(Instant::now(), CliScope::All, true);
            let (details, truncated) =
                load_provider_observations(&db, scope, 1_000, 6, None, &spend, &mut budget)
                    .unwrap();
            assert!(!truncated);
            assert_eq!(
                details.iter().map(|row| row.id).collect::<Vec<_>>(),
                expected
            );
            assert!(details.iter().all(|row| row.spend_limited));
        }
        let mut budget = ProjectionBudget::new(Instant::now(), CliScope::Codex, false);
        let (candidates, limited) =
            load_provider_candidates(&db, "codex", 1, &spend, &mut budget).unwrap();
        assert_eq!(
            candidates.iter().map(|row| row.id).collect::<Vec<_>>(),
            vec![codex]
        );
        assert_eq!(limited, HashSet::from([codex]));
    }

    #[tokio::test]
    async fn timed_out_blocking_work_keeps_permit_until_it_stops_at_the_deadline() {
        let limiter = Arc::new(tokio::sync::Semaphore::new(1));
        let permit = limiter.clone().acquire_owned().await.unwrap();
        let (entered, started) = tokio::sync::oneshot::channel();
        let (release, wait) = std::sync::mpsc::channel();
        let (finished, complete) = tokio::sync::oneshot::channel();
        let work = tokio::spawn(crate::blocking::run("observer_deadline_test", move || {
            let _permit = permit;
            let mut budget = ProjectionBudget::new(Instant::now(), CliScope::All, true);
            budget.deadline = Instant::now();
            entered.send(()).unwrap();
            wait.recv().unwrap();
            let result = budget.stage("must_not_run", || panic!("expired query started"));
            finished.send(result.map(|_: ()| ())).unwrap();
            Ok::<(), crate::shared::error::AppError>(())
        }));
        started.await.unwrap();
        assert!(tokio::time::timeout(Duration::from_millis(1), work)
            .await
            .is_err());
        assert_eq!(limiter.available_permits(), 0);
        release.send(()).unwrap();
        assert_eq!(
            complete.await.unwrap().unwrap_err().code(),
            "OBS_DB_DEADLINE"
        );
        let permit = tokio::time::timeout(Duration::from_secs(2), limiter.acquire_owned())
            .await
            .unwrap()
            .unwrap();
        drop(permit);
    }

    #[test]
    fn candidates_keep_all_rows_when_details_are_truncated() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::init_for_tests(&dir.path().join("truncated.db")).unwrap();
        let first = insert_observer_provider(&db, "first", Some(0.0));
        let conn = db.open_connection().unwrap();
        conn.execute(
            "INSERT INTO default_route_providers (cli_key, provider_id, sort_order, created_at, updated_at) VALUES ('codex', ?1, 0, 1, 1)",
            [first],
        )
        .unwrap();
        for index in 1..=PROVIDER_STATUS_LIMIT {
            conn.execute(
                "INSERT INTO providers (provider_uuid, cli_key, name, base_url, api_key_plaintext, enabled, created_at, updated_at) VALUES (?1, 'codex', ?2, 'http://example.test', 'synthetic', 1, 1, 1)",
                rusqlite::params![crate::shared::uuid::new_uuid_v4(), format!("provider-{index}")],
            ).unwrap();
            let provider_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO default_route_providers (cli_key, provider_id, sort_order, created_at, updated_at) VALUES ('codex', ?1, ?2, 1, 1)",
                rusqlite::params![provider_id, index as i64],
            ).unwrap();
        }
        drop(conn);
        let spend = provider_limit_usage::list_v1(&db, None)
            .map(|rows| rows.into_iter().map(|row| (row.provider_id, row)).collect());
        let mut budget = ProjectionBudget::new(Instant::now(), CliScope::All, true);
        budget.deadline = Instant::now() + Duration::from_secs(60);
        let (candidates, limited) =
            load_provider_candidates(&db, "codex", 1, &spend, &mut budget).unwrap();
        assert_eq!(candidates.len(), PROVIDER_STATUS_LIMIT + 1);
        assert!(limited.contains(&first));
        let (details, truncated) =
            load_provider_observations(&db, None, 1_000, 6, None, &spend, &mut budget).unwrap();
        assert_eq!(details.len(), PROVIDER_STATUS_LIMIT);
        assert!(truncated);
    }

    #[test]
    fn provider_eligibility_is_fail_closed_for_observer_display_only() {
        let mut provider = ProviderObservation {
            id: 1,
            cli_key: "codex".to_string(),
            name: "Provider".to_string(),
            enabled: true,
            auth_kind: "api_key".to_string(),
            route_rank: Some(1),
            route_enabled: true,
            spend_limited: false,
            spend_windows: Vec::new(),
            oauth_limited: false,
            oauth_limited_reset_at: None,
            oauth_quota: None,
            availability: None,
            account_usage_target: None,
        };
        assert_eq!(
            provider_eligibility(&provider, None, true, 1_000),
            "unknown"
        );
        assert_eq!(
            provider_eligibility(&provider, None, false, 1_000),
            "gateway_stopped"
        );

        provider.enabled = false;
        assert_eq!(
            provider_eligibility(&provider, None, true, 1_000),
            "provider_disabled"
        );
    }

    #[test]
    fn terminal_route_counts_ignore_gate_only_skips() {
        let hop = |provider_id: i64, provider_name: &str, skipped: bool, attempts: i64| {
            request_logs::RequestLogRouteHop {
                provider_id,
                provider_name: provider_name.to_string(),
                ok: false,
                attempts,
                skipped,
                status: None,
                error_code: None,
                decision: None,
                reason: None,
            }
        };
        let route = vec![
            hop(1, "A", false, 2),
            hop(2, "Limited", true, 9),
            hop(3, "C", false, 1),
        ];
        assert_eq!(effective_terminal_route_counts(&route), (1, 1));

        let skipped_then_sent = vec![
            hop(1, "Limited A", true, 1),
            hop(2, "Open B", true, 1),
            hop(3, "C", false, 1),
        ];
        assert_eq!(effective_terminal_route_counts(&skipped_then_sent), (0, 0));
    }

    #[test]
    fn request_timing_projection_extracts_waterfall_fields_and_loopback_flag() {
        let raw = serde_json::json!({
            "v": 1,
            "timing": {
                "gateway_prepare_ms": 5,
                "final_attempt_send_offset_ms": 18,
                "connect_wait_ms": 42,
                "upload_ms": 2,
                "response_headers_ms": 190,
                "first_output_ms": 430
            },
            "payload": { "request_wire_bytes": 4096 },
            "network": {
                "proxy_mode": "explicit",
                "proxy_label": "http://127.0.0.1:7890",
                "upstream_request_id": "secret-should-not-appear"
            }
        })
        .to_string();
        let timing = parse_observer_request_timing(Some(&raw)).unwrap();
        assert_eq!(timing.gateway_prepare_ms, Some(5));
        assert_eq!(timing.final_attempt_send_offset_ms, Some(18));
        assert_eq!(timing.connect_wait_ms, Some(42));
        assert_eq!(timing.upload_ms, Some(2));
        assert_eq!(timing.response_headers_ms, Some(190));
        assert_eq!(timing.first_output_ms, Some(430));
        assert_eq!(timing.request_wire_bytes, Some(4096));
        assert!(timing.upload_unmeasured);
        assert!(
            parse_observer_request_timing(Some(r#"{"v":0,"timing":{"upload_ms":1}}"#)).is_none()
        );
        assert!(parse_observer_request_timing(Some("not-json")).is_none());
    }
}
