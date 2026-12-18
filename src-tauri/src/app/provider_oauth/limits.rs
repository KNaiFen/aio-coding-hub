use super::reset::{fetch_codex_usage_limits, CodexQuotaEndpoints};
use super::{
    codex_account_id, effective_oauth_access_token, oauth_details_can_refresh,
    refresh_oauth_details_for_limits,
};
use crate::app_state::{ensure_db_ready, DbInitState};
use crate::blocking;
use crate::domain::provider_oauth_limits as quota;
pub(crate) use quota::ProviderOAuthLimitsResult;
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;
use tokio::sync::{watch, Notify, OnceCell};

const QUOTA_REFRESH_INTERVAL: Duration = Duration::from_secs(60);
static QUOTA_REFRESH_WAKE: Notify = Notify::const_new();

pub(crate) fn schedule_quota_refresh() {
    static LAST_WAKE_MINUTE: AtomicI64 = AtomicI64::new(0);
    let minute = crate::shared::time::now_unix_seconds() / 60;
    if LAST_WAKE_MINUTE.fetch_max(minute, Ordering::Relaxed) < minute {
        QUOTA_REFRESH_WAKE.notify_one();
    }
}

pub(crate) async fn fetch_limits(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    provider_id: i64,
) -> Result<ProviderOAuthLimitsResult, String> {
    let db = ensure_db_ready(app.clone(), db_state).await?;
    refresh_quota(&app, &db, provider_id).await
}

pub(crate) async fn get_cached_limits(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    provider_id: i64,
) -> Result<Option<ProviderOAuthLimitsResult>, String> {
    let db = ensure_db_ready(app, db_state).await?;
    blocking::run("provider_oauth_get_cached_limits", move || {
        quota::get_cached_limits(&db, provider_id)
    })
    .await
    .map_err(Into::into)
}

type QuotaRefreshFlight = OnceCell<Result<ProviderOAuthLimitsResult, String>>;

fn refresh_flight(provider_id: i64) -> Arc<QuotaRefreshFlight> {
    static FLIGHTS: OnceLock<Mutex<HashMap<i64, Weak<QuotaRefreshFlight>>>> = OnceLock::new();
    let mut flights = FLIGHTS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .expect("OAuth quota flight mutex");
    if let Some(flight) = flights.get(&provider_id).and_then(Weak::upgrade) {
        return flight;
    }
    flights.retain(|_, flight| flight.strong_count() > 0);
    let flight = Arc::new(OnceCell::new());
    flights.insert(provider_id, Arc::downgrade(&flight));
    flight
}

async fn refresh_quota<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &crate::db::Db,
    provider_id: i64,
) -> Result<ProviderOAuthLimitsResult, String> {
    let flight = refresh_flight(provider_id);
    flight
        .get_or_init(|| refresh_quota_once(app, db, provider_id))
        .await
        .clone()
}

pub(crate) fn spawn_quota_refresh<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    db: crate::db::Db,
    mut shutdown: watch::Receiver<bool>,
) -> tauri::async_runtime::JoinHandle<()> {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(QUOTA_REFRESH_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        // Let the gateway start serving from local state before doing any remote work.
        interval.tick().await;
        let mut last_cycle: Option<tokio::time::Instant> = None;
        loop {
            tokio::select! {
                _ = shutdown.changed() => return,
                _ = interval.tick() => {}
                _ = QUOTA_REFRESH_WAKE.notified() => {}
            }
            if last_cycle.is_some_and(|last| last.elapsed() < QUOTA_REFRESH_INTERVAL) {
                continue;
            }
            last_cycle = Some(tokio::time::Instant::now());
            let cycle = async {
                let ids = blocking::run("oauth_quota_refresh_candidates", {
                    let db = db.clone();
                    move || quota::refresh_candidates(&db)
                })
                .await;
                match ids {
                    Ok(ids) => {
                        let mut tasks = tokio::task::JoinSet::new();
                        for id in ids {
                            while tasks.len() >= 4 {
                                if let Some(Err(err)) = tasks.join_next().await {
                                    tracing::debug!(
                                        "background OAuth quota refresh task failed: {err}"
                                    );
                                }
                            }
                            let app = app.clone();
                            let db = db.clone();
                            tasks.spawn(async move {
                                if refresh_quota(&app, &db, id).await.is_err() {
                                    tracing::debug!(
                                        provider_id = id,
                                        "background OAuth quota refresh did not produce a snapshot"
                                    );
                                }
                            });
                        }
                        while let Some(res) = tasks.join_next().await {
                            if let Err(err) = res {
                                tracing::debug!(
                                    "background OAuth quota refresh task failed: {err}"
                                );
                            }
                        }
                    }
                    Err(err) => {
                        tracing::warn!("failed to list OAuth quota refresh candidates: {err}")
                    }
                }
            };
            tokio::select! {
                _ = shutdown.changed() => return,
                _ = cycle => {}
            }
        }
    })
}

async fn refresh_quota_once<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &crate::db::Db,
    provider_id: i64,
) -> Result<ProviderOAuthLimitsResult, String> {
    let (mut details, version) = blocking::run("provider_oauth_fetch_limits_load", {
        let db = db.clone();
        move || quota::read_details_and_version(&db, provider_id)
    })
    .await
    .map_err(Into::<String>::into)?;
    let adapter = crate::gateway::oauth::registry::resolve_oauth_adapter_for_details(&details)?;
    let route = super::provider_proxy_route(db, provider_id, None).await?;
    let client = crate::gateway::oauth::build_oauth_http_client(
        &format!("aio-coding-hub-oauth-command/{}", env!("CARGO_PKG_VERSION")),
        15,
        10,
        &route,
    )?;

    if oauth_details_can_refresh(&details)
        && crate::gateway::oauth::refresh::should_refresh_now(
            details.oauth_expires_at,
            details.oauth_refresh_lead_s,
        )
    {
        match refresh_oauth_details_for_limits(app, db, &client, &details, adapter).await {
            Ok(refreshed) => details = refreshed,
            Err(err) => {
                let now_unix = crate::shared::time::now_unix_seconds();
                let still_valid = details
                    .oauth_expires_at
                    .map(|expires_at| expires_at > now_unix)
                    .unwrap_or(false);
                if still_valid {
                    tracing::warn!(
                        provider_id = details.id,
                        cli_key = %details.cli_key,
                        "provider_oauth_fetch_limits: proactive refresh failed, \
                         using existing token"
                    );
                } else {
                    return Err(err);
                }
            }
        }
    }

    let token = effective_oauth_access_token(&details, adapter)?;
    let result = match fetch_limits_result_for_details(&client, &details, adapter, &token).await {
        Ok(result) => result,
        Err(err) => {
            let err_str = format!("fetch_limits failed: {err}");
            if should_retry_oauth_limits_after_refresh(&err_str)
                && oauth_details_can_refresh(&details)
            {
                let refreshed =
                    refresh_oauth_details_for_limits(app, db, &client, &details, adapter).await?;
                let refreshed_token = effective_oauth_access_token(&refreshed, adapter)?;
                fetch_limits_result_for_details(&client, &refreshed, adapter, &refreshed_token)
                    .await
                    .map_err(|retry_err| format!("fetch_limits failed: {retry_err}"))?
            } else {
                return Err(err_str);
            }
        }
    };

    commit_observation(app, db, version, result).await
}

pub(super) async fn commit_observation<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &crate::db::Db,
    version: quota::QuotaVersion,
    result: ProviderOAuthLimitsResult,
) -> Result<ProviderOAuthLimitsResult, String> {
    let db = db.clone();
    let sample_at_ms = crate::shared::time::now_unix_millis();
    let saved = blocking::run("provider_oauth_save_observation", {
        let db = db.clone();
        move || quota::save_observation(&db, version, result, sample_at_ms)
    })
    .await
    .map_err(Into::<String>::into)?;
    let id = version.provider_id;
    if saved {
        quota::emit_updated(app, vec![id]);
    }
    blocking::run("provider_oauth_read_observation", move || {
        quota::get_cached_limits(&db, id)
    })
    .await
    .map_err(Into::<String>::into)?
    .ok_or_else(|| "OAuth quota account changed during refresh".into())
}

fn default_oauth_short_window_label(cli_key: &str) -> Option<String> {
    match cli_key {
        "codex" | "claude" => Some("5h".to_string()),
        "gemini" => Some("短窗".to_string()),
        _ => None,
    }
}

fn normalize_oauth_short_window_label(
    cli_key: &str,
    adapter_label: Option<&str>,
) -> Option<String> {
    let adapter_label = adapter_label
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    match cli_key {
        "gemini" => Some("短窗".to_string()),
        _ => adapter_label.or_else(|| default_oauth_short_window_label(cli_key)),
    }
}

pub(super) fn provider_oauth_limits_result_from_parts(
    cli_key: &str,
    adapter_limit_short_label: Option<&str>,
    parsed_limit_5h_text: Option<String>,
    parsed_limit_weekly_text: Option<String>,
    raw_json: Option<&serde_json::Value>,
) -> ProviderOAuthLimitsResult {
    let limit_short_label = normalize_oauth_short_window_label(cli_key, adapter_limit_short_label);
    let resets = raw_json
        .map(extract_reset_timestamps)
        .unwrap_or((None, None));
    let reset_credit_available_count = (cli_key == "codex")
        .then(|| raw_json.and_then(extract_reset_credit_available_count))
        .flatten();
    let (usage_limit_reached, hard_unavailable, credits) = raw_json
        .filter(|_| cli_key == "codex")
        .map(quota::parse_codex_usage)
        .unwrap_or_default();
    let (short, weekly) = raw_json.map(resolve_rate_windows).unwrap_or_default();
    let (short_remaining, weekly_remaining) = match cli_key {
        "codex" => (
            short.and_then(parse_remaining_percent_from_window),
            weekly.and_then(parse_remaining_percent_from_window),
        ),
        "claude" => (
            short.and_then(parse_claude_remaining),
            weekly.and_then(parse_claude_remaining),
        ),
        "gemini" => raw_json
            .map(|body| parse_gemini_remaining(body, resets))
            .unwrap_or_default(),
        _ => (None, None),
    };
    let duration = |window: Option<&serde_json::Value>, fallback| {
        window
            .map(|value| {
                value
                    .get("limit_window_seconds")
                    .or_else(|| value.get("limitWindowSeconds"))
                    .and_then(serde_json::Value::as_i64)
                    .filter(|seconds| (1..=31 * 24 * 3_600).contains(seconds))
                    .unwrap_or(fallback)
            })
            .filter(|_| matches!(cli_key, "codex" | "claude"))
    };

    // If the adapter already parsed limit texts, use them directly.
    // Otherwise, try to parse from raw_json based on cli_key.
    let (limit_5h_text, limit_weekly_text) =
        if parsed_limit_5h_text.is_some() || parsed_limit_weekly_text.is_some() {
            (parsed_limit_5h_text, parsed_limit_weekly_text)
        } else if let Some(raw) = raw_json {
            match cli_key {
                "codex" => parse_codex_limits(raw),
                "claude" => parse_claude_limits(raw),
                _ => (None, None),
            }
        } else {
            (None, None)
        };

    ProviderOAuthLimitsResult {
        limit_short_label,
        limit_5h_text,
        limit_weekly_text,
        limit_5h_reset_at: resets.0,
        limit_weekly_reset_at: resets.1,
        limit_5h_remaining_percent: short_remaining,
        limit_weekly_remaining_percent: weekly_remaining,
        limit_5h_duration_seconds: duration(short, 5 * 3_600),
        limit_weekly_duration_seconds: duration(weekly, 7 * 24 * 3_600),
        reset_credit_available_count,
        usage_limit_reached,
        hard_unavailable,
        credits,
        ..ProviderOAuthLimitsResult::default()
    }
}

async fn fetch_limits_result_for_details(
    client: &reqwest::Client,
    details: &crate::providers::ProviderOAuthDetails,
    adapter: &'static dyn crate::gateway::oauth::provider_trait::OAuthProvider,
    token: &str,
) -> Result<ProviderOAuthLimitsResult, String> {
    if adapter.cli_key() == "codex" {
        if let Some(account_id) = codex_account_id(details.oauth_id_token.as_deref()) {
            return fetch_codex_usage_limits(
                client,
                &CodexQuotaEndpoints::default(),
                token,
                &account_id,
            )
            .await;
        }
    }

    let limits = adapter.fetch_limits(client, token).await?;
    Ok(provider_oauth_limits_result_from_parts(
        adapter.cli_key(),
        limits.limit_short_label.as_deref(),
        limits.limit_5h_text,
        limits.limit_weekly_text,
        limits.raw_json.as_ref(),
    ))
}

fn parse_remaining_percent_from_window(window: &serde_json::Value) -> Option<f64> {
    if !window.is_object() {
        return None;
    }
    if let Some(used) = window
        .get("used_percent")
        .and_then(serde_json::Value::as_f64)
        .or_else(|| {
            window
                .get("usedPercent")
                .and_then(serde_json::Value::as_f64)
        })
    {
        let remaining = (100.0 - used).clamp(0.0, 100.0);
        return Some(remaining);
    }
    let remaining = window
        .get("remaining_count")
        .and_then(serde_json::Value::as_f64)
        .or_else(|| {
            window
                .get("remainingCount")
                .and_then(serde_json::Value::as_f64)
        });
    let total = window
        .get("total_count")
        .and_then(serde_json::Value::as_f64)
        .or_else(|| window.get("totalCount").and_then(serde_json::Value::as_f64));
    match (remaining, total) {
        (Some(rem), Some(t)) if t > 0.0 => Some((rem / t * 100.0).clamp(0.0, 100.0)),
        _ => None,
    }
}

fn format_percent_label(value: f64) -> String {
    format!("{:.0}%", value.clamp(0.0, 100.0))
}

fn resolve_rate_windows(
    body: &serde_json::Value,
) -> (Option<&serde_json::Value>, Option<&serde_json::Value>) {
    let rate_limit = body.get("rate_limit").unwrap_or(body);
    let primary = rate_limit
        .get("primary_window")
        .or_else(|| rate_limit.get("primaryWindow"))
        .or_else(|| body.get("five_hour"))
        .or_else(|| body.get("5_hour_window"))
        .or_else(|| body.get("fiveHourWindow"));
    let secondary = rate_limit
        .get("secondary_window")
        .or_else(|| rate_limit.get("secondaryWindow"))
        .or_else(|| body.get("seven_day"))
        .or_else(|| body.get("weekly_window"))
        .or_else(|| body.get("weeklyWindow"));
    (primary, secondary)
}

fn parse_codex_limits(body: &serde_json::Value) -> (Option<String>, Option<String>) {
    let (primary, secondary) = resolve_rate_windows(body);

    let limit_5h = primary
        .and_then(parse_remaining_percent_from_window)
        .map(format_percent_label);
    let limit_weekly = secondary
        .and_then(parse_remaining_percent_from_window)
        .map(format_percent_label);
    (limit_5h, limit_weekly)
}

fn parse_claude_limits(body: &serde_json::Value) -> (Option<String>, Option<String>) {
    let limit_5h = body
        .get("five_hour")
        .and_then(parse_claude_remaining)
        .map(format_percent_label);
    let limit_weekly = body
        .get("seven_day")
        .and_then(parse_claude_remaining)
        .map(format_percent_label);
    (limit_5h, limit_weekly)
}

fn parse_claude_remaining(window: &serde_json::Value) -> Option<f64> {
    let value = window.get("utilization")?;
    let used = value
        .as_f64()
        .or_else(|| value.as_str()?.parse::<f64>().ok())?;
    used.is_finite().then(|| (100.0 - used).clamp(0.0, 100.0))
}

fn parse_gemini_remaining(
    body: &serde_json::Value,
    resets: (Option<i64>, Option<i64>),
) -> (Option<f64>, Option<f64>) {
    let Some(buckets) = body.get("buckets").and_then(serde_json::Value::as_array) else {
        return (None, None);
    };
    let percent = |reset| {
        buckets
            .iter()
            .filter(|bucket| extract_reset_timestamp(bucket) == reset)
            .filter_map(|bucket| {
                if bucket
                    .get("remainingAmount")
                    .and_then(serde_json::Value::as_str)
                    .and_then(|value| value.parse::<f64>().ok())
                    == Some(0.0)
                {
                    return Some(0.0);
                }
                let value = bucket.get("remainingFraction")?.as_f64()?;
                Some(if value <= 1.0 { value * 100.0 } else { value }.clamp(0.0, 100.0))
            })
            .reduce(f64::min)
    };
    (
        percent(resets.0),
        resets.1.and_then(|reset| percent(Some(reset))),
    )
}
fn parse_reset_timestamp_value(value: &serde_json::Value) -> Option<i64> {
    if let Some(timestamp) = value.as_i64().filter(|timestamp| *timestamp > 0) {
        return Some(timestamp);
    }

    let text = value.as_str()?.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(timestamp) = text.parse::<i64>() {
        return (timestamp > 0).then_some(timestamp);
    }

    chrono::DateTime::parse_from_rfc3339(text)
        .ok()
        .map(|value| value.timestamp())
        .filter(|timestamp| *timestamp > 0)
}

fn extract_reset_timestamp(window: &serde_json::Value) -> Option<i64> {
    window
        .get("reset_at")
        .or_else(|| window.get("resetAt"))
        .or_else(|| window.get("resets_at"))
        .or_else(|| window.get("resetsAt"))
        .or_else(|| window.get("reset_time"))
        .or_else(|| window.get("resetTime"))
        .and_then(parse_reset_timestamp_value)
}

fn extract_bucket_reset_timestamps(body: &serde_json::Value) -> (Option<i64>, Option<i64>) {
    let Some(buckets) = body.get("buckets").and_then(serde_json::Value::as_array) else {
        return (None, None);
    };

    let mut reset_times: Vec<i64> = buckets.iter().filter_map(extract_reset_timestamp).collect();
    reset_times.sort_unstable();
    reset_times.dedup();

    match (reset_times.first().copied(), reset_times.last().copied()) {
        (Some(first), Some(last)) if first != last => (Some(first), Some(last)),
        (Some(first), _) => (Some(first), None),
        _ => (None, None),
    }
}

fn extract_reset_timestamps(body: &serde_json::Value) -> (Option<i64>, Option<i64>) {
    let (primary, secondary) = resolve_rate_windows(body);
    let resets = (
        primary.and_then(extract_reset_timestamp),
        secondary.and_then(extract_reset_timestamp),
    );
    if resets.0.is_some() || resets.1.is_some() {
        return resets;
    }
    extract_bucket_reset_timestamps(body)
}

fn extract_reset_credit_available_count(body: &serde_json::Value) -> Option<i64> {
    body.get("rate_limit_reset_credits")
        .and_then(|value| value.get("available_count"))
        .and_then(serde_json::Value::as_i64)
        .filter(|value| *value >= 0)
}

fn should_retry_oauth_limits_after_refresh(err: &str) -> bool {
    err.contains("401 Unauthorized") || err.contains("403 Forbidden")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_spend_cap_keeps_healthy_subscription_and_disables_both_credit_flags() {
        for (allowed, reached, subscription_limited) in [
            (Some(true), Some(false), false),
            (Some(true), Some(true), true),
            (Some(false), Some(false), true),
            (Some(false), Some(true), true),
            (Some(true), None, false),
            (None, None, false),
        ] {
            for capped in [false, true] {
                let body = serde_json::json!({
                    "spend_control": { "reached": capped },
                    "rate_limit": {
                        "allowed": allowed,
                        "limit_reached": reached,
                        "primary_window": { "used_percent": 0.25 },
                    },
                    "credits": { "has_credits": true, "unlimited": true, "balance": "123.4" }
                });
                let result =
                    provider_oauth_limits_result_from_parts("codex", None, None, None, Some(&body));
                assert_eq!(result.usage_limit_reached, subscription_limited);
                assert_eq!(result.hard_unavailable, capped && subscription_limited);
                assert_eq!(result.limit_5h_remaining_percent, Some(99.75));
                let credits = result.credits.unwrap();
                assert_eq!(credits.has_credits, !capped);
                assert_eq!(credits.unlimited, !capped);
                assert_eq!(credits.balance.as_deref(), Some("123.4"));
            }
        }
        let hard = serde_json::json!({
            "rate_limit": { "allowed": true, "limit_reached": false },
            "rate_limit_reached_type": { "type": "workspace_owner_usage_limit_reached" }
        });
        let result =
            provider_oauth_limits_result_from_parts("codex", None, None, None, Some(&hard));
        assert!(result.usage_limit_reached);
        assert!(result.hard_unavailable);
    }

    #[tokio::test]
    async fn quota_refresh_callers_share_one_flight_and_a_later_call_can_refresh() {
        let first = refresh_flight(81);
        let second = refresh_flight(81);
        let other = refresh_flight(82);
        assert!(Arc::ptr_eq(&first, &second));
        assert!(!Arc::ptr_eq(&first, &other));
        let (a, b) = tokio::join!(
            first.get_or_init(|| async { Err("same request".to_string()) }),
            second.get_or_init(|| async { Ok(ProviderOAuthLimitsResult::default()) }),
        );
        assert_eq!(a.as_ref().unwrap_err(), "same request");
        assert_eq!(b.as_ref().unwrap_err(), "same request");
        drop(first);
        drop(second);
        assert!(refresh_flight(81).get().is_none());
    }

    #[test]
    fn normalize_oauth_short_window_label_forces_gemini_to_short_window() {
        assert_eq!(
            normalize_oauth_short_window_label("gemini", Some("1h")).as_deref(),
            Some("短窗")
        );
        assert_eq!(
            normalize_oauth_short_window_label("gemini", None).as_deref(),
            Some("短窗")
        );
        assert_eq!(
            normalize_oauth_short_window_label("codex", Some("custom")).as_deref(),
            Some("custom")
        );
    }

    #[test]
    fn resolve_rate_windows_prefers_rate_limit_windows_and_supports_fallback_shapes() {
        let nested = serde_json::json!({
            "rate_limit": {
                "primaryWindow": { "remaining_count": 1, "total_count": 2 },
                "secondary_window": { "remaining_count": 3, "total_count": 4 }
            },
            "five_hour": { "remaining_count": 9, "total_count": 10 },
            "weekly_window": { "remaining_count": 8, "total_count": 10 }
        });
        let (primary, secondary) = resolve_rate_windows(&nested);
        assert_eq!(
            primary.and_then(parse_remaining_percent_from_window),
            Some(50.0)
        );
        assert_eq!(
            secondary.and_then(parse_remaining_percent_from_window),
            Some(75.0)
        );

        let fallback = serde_json::json!({
            "five_hour": { "remaining_count": 2, "total_count": 8 },
            "weekly_window": { "remaining_count": 1, "total_count": 4 }
        });
        let (primary, secondary) = resolve_rate_windows(&fallback);
        assert_eq!(
            primary.and_then(parse_remaining_percent_from_window),
            Some(25.0)
        );
        assert_eq!(
            secondary.and_then(parse_remaining_percent_from_window),
            Some(25.0)
        );
    }

    #[test]
    fn parse_codex_limits_supports_five_hour_fallback_window_shape() {
        let body = serde_json::json!({
            "five_hour": { "remaining_count": 1, "total_count": 2 },
            "weekly_window": { "remaining_count": 3, "total_count": 4 }
        });

        let (limit_5h, limit_weekly) = parse_codex_limits(&body);

        assert_eq!(limit_5h.as_deref(), Some("50%"));
        assert_eq!(limit_weekly.as_deref(), Some("75%"));
    }

    #[test]
    fn extract_reset_credit_available_count_supports_codex_usage_payload() {
        let body = serde_json::json!({
            "rate_limit": {
                "primary_window": { "used_percent": 25.0 },
                "secondary_window": { "used_percent": 10.0 }
            },
            "rate_limit_reset_credits": {
                "available_count": 3
            }
        });

        assert_eq!(extract_reset_credit_available_count(&body), Some(3));
    }

    #[test]
    fn extract_reset_credit_available_count_ignores_invalid_values() {
        for body in [
            serde_json::json!({}),
            serde_json::json!({ "rate_limit_reset_credits": null }),
            serde_json::json!({ "rate_limit_reset_credits": { "available_count": -1 } }),
            serde_json::json!({ "rate_limit_reset_credits": { "available_count": "3" } }),
        ] {
            assert_eq!(extract_reset_credit_available_count(&body), None);
        }
    }

    #[test]
    fn extract_reset_timestamps_supports_gemini_bucket_reset_time() {
        let body = serde_json::json!({
            "buckets": [
                { "remainingAmount": "0", "resetTime": "2026-03-09T11:00:00Z" },
                { "remainingAmount": "7", "resetTime": "2026-03-16T00:00:00Z" }
            ]
        });

        let resets = extract_reset_timestamps(&body);

        assert_eq!(resets.0, Some(1_773_054_000));
        assert_eq!(resets.1, Some(1_773_619_200));
    }

    #[test]
    fn oauth_limits_fetch_error_requires_refresh_on_auth_failures() {
        assert!(should_retry_oauth_limits_after_refresh(
            "fetch_limits failed: claude limits fetch status: 401 Unauthorized"
        ));
        assert!(should_retry_oauth_limits_after_refresh(
            "fetch_limits failed: codex limits fetch status: 403 Forbidden"
        ));
    }

    #[test]
    fn oauth_limits_fetch_error_ignores_non_auth_failures() {
        assert!(!should_retry_oauth_limits_after_refresh(
            "fetch_limits failed: claude limits fetch status: 500 Internal Server Error"
        ));
        assert!(!should_retry_oauth_limits_after_refresh(
            "fetch_limits failed: gemini limits fetch could not resolve a quota project"
        ));
    }
}
