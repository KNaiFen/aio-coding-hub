//! Runtime cache and shared local OAuth quota eligibility.

mod state;
pub(crate) use state::{
    capture_version, classify_quota_json, classify_quota_response, emit_updated, get_cached_limits,
    invalidate_account, invalidate_sampling, parse_codex_usage, policy_allows_credits,
    read_details_and_version, refresh_candidates, reset_account_quota, save_failure,
    save_observation, validate_policy, ProviderOAuthLimitsResult, QuotaFailure, QuotaVersion,
};

use crate::shared::error::{db_err, AppResult};
use rusqlite::{params_from_iter, Connection, OptionalExtension, Row};
use state::{Snapshot, SNAPSHOT_FRESHNESS_SECS};

pub(crate) const MAX_DISPLAY_PROVIDER_IDS: usize = 512;
const FALLBACK_COOLDOWN_SECS: i64 = SNAPSHOT_FRESHNESS_SECS;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OAuthLimitGate {
    Allow,
    Limited { reset_at: Option<i64> },
}

fn evaluate(
    snapshot: &ProviderOAuthLimitsResult,
    threshold: Option<f64>,
    use_credits: bool,
    now: i64,
) -> OAuthLimitGate {
    if !(snapshot.checked_at..snapshot.checked_at.saturating_add(SNAPSHOT_FRESHNESS_SECS))
        .contains(&now)
    {
        return OAuthLimitGate::Allow;
    }
    let fallback = snapshot.checked_at.saturating_add(FALLBACK_COOLDOWN_SECS);
    let explicit_reset = snapshot.quota_recheck_at.unwrap_or_else(|| {
        [snapshot.limit_5h_reset_at, snapshot.limit_weekly_reset_at]
            .into_iter()
            .flatten()
            .filter(|reset| *reset > snapshot.checked_at)
            .max()
            .unwrap_or(fallback)
    });
    if snapshot.hard_unavailable && explicit_reset > now {
        return OAuthLimitGate::Limited {
            reset_at: Some(explicit_reset),
        };
    }
    if use_credits
        && snapshot
            .credits
            .as_ref()
            .is_some_and(|c| c.has_credits || c.unlimited)
    {
        return OAuthLimitGate::Allow;
    }
    let window_limits = [
        (
            snapshot.limit_5h_remaining_percent,
            snapshot.limit_5h_reset_at,
        ),
        (
            snapshot.limit_weekly_remaining_percent,
            snapshot.limit_weekly_reset_at,
        ),
    ];
    let reset = window_limits
        .into_iter()
        .filter_map(|(remaining, reset)| {
            let remaining = remaining.filter(|value| (0.0..=100.0).contains(value))?;
            let reset = reset.unwrap_or(fallback);
            (reset > now && (remaining <= 0.0 || threshold.is_some_and(|limit| remaining < limit)))
                .then_some(reset)
        })
        .chain((snapshot.usage_limit_reached && explicit_reset > now).then_some(explicit_reset))
        .max();
    match reset {
        Some(reset_at) => OAuthLimitGate::Limited {
            reset_at: Some(reset_at),
        },
        None => OAuthLimitGate::Allow,
    }
}

const ROUTE_SNAPSHOT_SELECT: &str = "
    SELECT candidate.id AS candidate_id, p.oauth_min_remaining_percent, p.oauth_use_credits,
           p.enabled AS transport_enabled,
           p.cli_key, p.oauth_provider_type, s.*
    FROM providers candidate
    JOIN providers p ON p.id = COALESCE(candidate.source_provider_id, candidate.id)
    JOIN provider_oauth_limit_snapshots s ON s.provider_id = p.id
    WHERE p.auth_mode = 'oauth' AND p.source_provider_id IS NULL AND p.bridge_type IS NULL
      AND s.checked_at > 0";

fn route_snapshot(
    row: &Row<'_>,
    now: i64,
) -> rusqlite::Result<(i64, ProviderOAuthLimitsResult, OAuthLimitGate)> {
    let snapshot = Snapshot::from_row(row)?.result;
    let adapter: Option<String> = row.get("oauth_provider_type")?;
    let cli_key: String = row.get("cli_key")?;
    let gate = if row.get("transport_enabled")? {
        evaluate(
            &snapshot,
            row.get("oauth_min_remaining_percent")?,
            row.get::<_, bool>("oauth_use_credits")?
                && policy_allows_credits(&cli_key, adapter.as_deref()),
            now,
        )
    } else {
        OAuthLimitGate::Allow
    };
    Ok((row.get("candidate_id")?, snapshot, gate))
}

pub(crate) fn gate_snapshot(
    conn: &Connection,
    provider_id: i64,
    now: i64,
) -> AppResult<OAuthLimitGate> {
    Ok(gate_transport(conn, provider_id, now)?.0)
}

pub(crate) fn gate_transport(
    conn: &Connection,
    provider_id: i64,
    now: i64,
) -> AppResult<(OAuthLimitGate, bool)> {
    let sql = format!("{ROUTE_SNAPSHOT_SELECT} AND candidate.id = ?1 AND p.id = candidate.id");
    conn.prepare_cached(&sql)
        .and_then(|mut stmt| stmt.query_row([provider_id], |row| route_snapshot(row, now)))
        .optional()
        .map(|row| {
            row.map_or((OAuthLimitGate::Allow, true), |(_, snapshot, gate)| {
                let due = now >= snapshot.checked_at.saturating_add(SNAPSHOT_FRESHNESS_SECS)
                    || [
                        snapshot.quota_recheck_at,
                        snapshot.limit_5h_reset_at,
                        snapshot.limit_weekly_reset_at,
                    ]
                    .into_iter()
                    .flatten()
                    .any(|reset| reset > snapshot.checked_at && reset <= now);
                (gate, due)
            })
        })
        .map_err(|e| db_err!("failed to evaluate OAuth route quota: {e}"))
}

pub(crate) fn gate_selected_provider(
    conn: &Connection,
    provider: &crate::providers::ProviderForGateway,
    now: i64,
) -> AppResult<OAuthLimitGate> {
    if let Some(source_id) = provider.source_provider_id {
        return gate_snapshot(conn, source_id, now);
    }
    if provider.auth_mode != "oauth" || provider.bridge_type.is_some() {
        return Ok(OAuthLimitGate::Allow);
    }
    let snapshot = state::read_snapshot(conn, provider.id)?;
    Ok(snapshot.map_or(OAuthLimitGate::Allow, |snapshot| {
        evaluate(
            &snapshot.result,
            provider.oauth_min_remaining_percent,
            provider.oauth_use_credits,
            now,
        )
    }))
}

pub(crate) fn classify_quota_sse(cli_key: &str, body: &[u8]) -> QuotaFailure {
    let mut tracker = crate::usage::SseUsageTracker::new(cli_key);
    tracker.ingest_chunk(body);
    let _ = tracker.finalize();
    tracker.quota_failure()
}

#[derive(Debug, Clone)]
pub(crate) struct OAuthLimitDisplaySnapshot {
    pub provider_id: i64,
    pub limit_short_label: Option<String>,
    pub limit_5h_text: Option<String>,
    pub limit_weekly_text: Option<String>,
    pub limit_5h_reset_at: Option<i64>,
    pub limit_weekly_reset_at: Option<i64>,
    pub checked_at: i64,
    pub limited: bool,
    pub limited_reset_at: Option<i64>,
}

pub(crate) fn list_display_snapshots(
    db: &crate::db::Db,
    provider_ids: &[i64],
    now: i64,
) -> AppResult<Vec<OAuthLimitDisplaySnapshot>> {
    if provider_ids.len() > MAX_DISPLAY_PROVIDER_IDS || provider_ids.iter().any(|id| *id <= 0) {
        return Err("SEC_INVALID_INPUT: invalid OAuth display provider ids".into());
    }
    if provider_ids.is_empty() {
        return Ok(Vec::new());
    }
    let conn = db.open_connection()?;
    let sql = format!(
        "{ROUTE_SNAPSHOT_SELECT} AND candidate.id IN ({})",
        crate::db::sql_placeholders(provider_ids.len())
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| db_err!("failed to prepare OAuth display snapshots: {e}"))?;
    let rows = stmt
        .query_map(params_from_iter(provider_ids), |row| {
            route_snapshot(row, now)
        })
        .map_err(|e| db_err!("failed to query OAuth display snapshots: {e}"))?;
    let mut result = Vec::new();
    for row in rows {
        let (provider_id, data, gate) =
            row.map_err(|e| db_err!("failed to read OAuth display snapshot: {e}"))?;
        let (limited, limited_reset_at) = match gate {
            OAuthLimitGate::Allow => (false, None),
            OAuthLimitGate::Limited { reset_at } => (true, reset_at),
        };
        result.push(OAuthLimitDisplaySnapshot {
            provider_id,
            limit_short_label: data.limit_short_label,
            limit_5h_text: data.limit_5h_text,
            limit_weekly_text: data.limit_weekly_text,
            limit_5h_reset_at: data.limit_5h_reset_at,
            limit_weekly_reset_at: data.limit_weekly_reset_at,
            checked_at: data.checked_at,
            limited,
            limited_reset_at,
        });
    }
    Ok(result)
}

pub(crate) fn record_response_failure<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &crate::db::Db,
    version: Option<QuotaVersion>,
    failure: QuotaFailure,
    reset_at: Option<i64>,
) {
    let Some(version) = version else {
        return;
    };
    if matches!(
        failure,
        QuotaFailure::Unknown | QuotaFailure::TransientRateLimit
    ) {
        return;
    }
    let app = app.clone();
    let db = db.clone();
    tauri::async_runtime::spawn(async move {
        match crate::blocking::run("gateway_oauth_quota_response", move || {
            save_failure(&db, version, failure, reset_at)
        })
        .await
        {
            Ok(true) => emit_updated(&app, vec![version.provider_id]),
            Ok(false) => {}
            Err(err) => tracing::warn!(
                provider_id = version.provider_id,
                "failed to save OAuth quota response: {err}"
            ),
        }
    });
}

#[cfg(test)]
#[derive(Debug, Clone)]
pub(crate) struct OAuthLimitSnapshotInput<'a> {
    pub provider_id: i64,
    pub limit_short_label: Option<&'a str>,
    pub limit_5h_text: Option<&'a str>,
    pub limit_weekly_text: Option<&'a str>,
    pub limit_5h_reset_at: Option<i64>,
    pub limit_weekly_reset_at: Option<i64>,
    pub reset_credit_available_count: Option<i64>,
}

#[cfg(test)]
pub(crate) fn save_snapshot(
    db: &crate::db::Db,
    input: OAuthLimitSnapshotInput<'_>,
) -> AppResult<()> {
    let version = {
        let conn = db.open_connection()?;
        capture_version(&conn, input.provider_id)?.expect("OAuth fixture")
    };
    let fixture_percent =
        |text: Option<&str>| text.and_then(|text| text.trim_end_matches('%').parse::<f64>().ok());
    assert!(save_observation(
        db,
        version,
        ProviderOAuthLimitsResult {
            limit_short_label: input.limit_short_label.map(str::to_owned),
            limit_5h_text: input.limit_5h_text.map(str::to_owned),
            limit_weekly_text: input.limit_weekly_text.map(str::to_owned),
            limit_5h_reset_at: input.limit_5h_reset_at,
            limit_weekly_reset_at: input.limit_weekly_reset_at,
            limit_5h_remaining_percent: fixture_percent(input.limit_5h_text),
            limit_weekly_remaining_percent: fixture_percent(input.limit_weekly_text),
            reset_credit_available_count: input.reset_credit_available_count,
            ..ProviderOAuthLimitsResult::default()
        },
        crate::shared::time::now_unix_millis()
    )?);
    Ok(())
}

#[cfg(test)]
pub(crate) fn save_exhausted_snapshot(
    db: &crate::db::Db,
    provider_id: i64,
    reset_at: Option<i64>,
) -> AppResult<()> {
    let version = {
        let conn = db.open_connection()?;
        capture_version(&conn, provider_id)?.expect("OAuth fixture")
    };
    assert!(save_failure(
        db,
        version,
        QuotaFailure::SubscriptionExhausted,
        reset_at
    )?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::shared::time::now_unix_seconds;
    use rusqlite::params;

    #[test]
    fn oauth_gate_fails_open_and_uses_strict_threshold_and_known_credits() {
        let mut snapshot = ProviderOAuthLimitsResult {
            checked_at: 1_000,
            ..Default::default()
        };
        let gate = |snapshot: &ProviderOAuthLimitsResult, minimum, credits, now| {
            evaluate(snapshot, Some(minimum), credits, now)
        };
        assert_eq!(gate(&snapshot, 100.0, false, 1_001), OAuthLimitGate::Allow);
        snapshot.limit_5h_remaining_percent = Some(100.0);
        assert_eq!(gate(&snapshot, 100.0, false, 1_001), OAuthLimitGate::Allow);
        snapshot.limit_5h_remaining_percent = Some(0.5);
        assert!(matches!(
            gate(&snapshot, 1.0, false, 1_001),
            OAuthLimitGate::Limited { .. }
        ));
        assert_eq!(gate(&snapshot, 0.5, false, 1_001), OAuthLimitGate::Allow);
        snapshot.limit_5h_remaining_percent = Some(0.0);
        assert!(matches!(
            gate(&snapshot, 0.0, false, 1_001),
            OAuthLimitGate::Limited { .. }
        ));
        assert_eq!(gate(&snapshot, 50.0, false, 1_300), OAuthLimitGate::Allow);
        snapshot.credits = Some(state::ProviderOAuthCreditBalance {
            has_credits: false,
            unlimited: true,
            balance: None,
        });
        assert_eq!(gate(&snapshot, 50.0, true, 1_001), OAuthLimitGate::Allow);
        assert!(matches!(
            gate(&snapshot, 50.0, false, 1_001),
            OAuthLimitGate::Limited { .. }
        ));
        snapshot.hard_unavailable = true;
        assert!(matches!(
            gate(&snapshot, 50.0, true, 1_001),
            OAuthLimitGate::Limited { .. }
        ));
    }

    #[test]
    fn snapshot_cas_rejects_slow_responses_and_reset_invalidates_even_without_refresh() {
        let (_dir, db, id) = gate_fixture();
        let version = || {
            let conn = db.open_connection().unwrap();
            capture_version(&conn, id).unwrap().unwrap()
        };
        let original = version();
        let snapshot = ProviderOAuthLimitsResult {
            limit_5h_remaining_percent: Some(80.0),
            ..Default::default()
        };
        let now = crate::shared::time::now_unix_millis();
        assert!(!save_failure(&db, original, QuotaFailure::TransientRateLimit, None).unwrap());
        assert_eq!(original, version());
        assert!(save_observation(&db, original, snapshot.clone(), now).unwrap());
        assert!(!save_failure(&db, original, QuotaFailure::SubscriptionExhausted, None).unwrap());
        let with_observation = version();
        assert!(save_failure(
            &db,
            with_observation,
            QuotaFailure::CreditsUnavailable,
            None
        )
        .unwrap());
        let capped = get_cached_limits(&db, id).unwrap().unwrap();
        assert!(!capped.usage_limit_reached);
        assert_eq!(capped.limit_5h_remaining_percent, Some(80.0));
        let credits = capped.credits.unwrap();
        assert!(!credits.has_credits && !credits.unlimited);
        let before_reset = version();
        assert!(before_reset.same_account(original));
        let reset = reset_account_quota(&db, before_reset).unwrap().unwrap();
        assert_eq!(reset, version());
        assert!(!reset.same_account(before_reset));
        assert!(get_cached_limits(&db, id).unwrap().is_none());
        assert!(!save_observation(&db, before_reset, snapshot.clone(), now).unwrap());
        assert!(save_observation(&db, reset, snapshot, now).unwrap());
        assert_eq!(
            get_cached_limits(&db, id)
                .unwrap()
                .unwrap()
                .limit_5h_remaining_percent,
            Some(80.0)
        );
    }

    #[test]
    fn cached_estimate_stays_identical_after_clearing_request_details() {
        let (_dir, db, id) = gate_fixture();
        let now = crate::shared::time::now_unix_millis();
        let capture = || {
            let conn = db.open_connection().unwrap();
            capture_version(&conn, id).unwrap()
        };
        {
            let conn = db.open_connection().unwrap();
            conn.execute(
                "UPDATE providers SET oauth_cost_start_at = ?2 WHERE id = ?1",
                params![id, now - 4_000],
            )
            .unwrap();
        }
        let observation = |remaining| ProviderOAuthLimitsResult {
            limit_5h_remaining_percent: Some(remaining),
            limit_5h_reset_at: Some(now / 1_000 + 3_600),
            limit_5h_duration_seconds: Some(18_000),
            ..Default::default()
        };
        let version = capture().unwrap();
        assert!(save_observation(&db, version, observation(90.0), now - 3_000).unwrap());
        {
            let conn = db.open_connection().unwrap();
            for (trace, offset) in [("calibration", 2_000), ("newer", 500)] {
                conn.execute(
                    "INSERT INTO request_logs(trace_id, cli_key, method, path, status, duration_ms,
                    attempts_json, created_at, created_at_ms, cost_usd_femto)
                 VALUES (?1, 'codex', 'POST', '/v1/responses', 200, 10, '[]', ?2, ?3, 100)",
                    params![trace, (now - offset) / 1_000, now - offset],
                )
                .unwrap();
                crate::usage_ledger::project_trace_with_oauth_source(&conn, trace, Some(id))
                    .unwrap();
            }
        }
        let version = capture().unwrap();
        assert!(save_observation(&db, version, observation(80.0), now - 1_000).unwrap());
        let current = capture();
        let before = get_cached_limits(&db, id)
            .unwrap()
            .unwrap()
            .quota_estimates
            .short
            .unwrap();
        assert_eq!(before.remaining_percent, Some(70.0));
        crate::infra::data_management::request_logs_clear_all(&db).unwrap();
        let after = get_cached_limits(&db, id)
            .unwrap()
            .unwrap()
            .quota_estimates
            .short
            .unwrap();
        assert_eq!(after.remaining_percent, before.remaining_percent);
        assert_eq!(after.sample_count, before.sample_count);
        assert_eq!(capture(), current);
    }

    #[test]
    fn background_refresh_includes_stale_hard_limits_without_custom_policy() {
        let (_dir, db, id) = gate_fixture();
        let capture = || {
            let conn = db.open_connection().unwrap();
            capture_version(&conn, id).unwrap().unwrap()
        };
        {
            let conn = db.open_connection().unwrap();
            conn.execute(
                "UPDATE providers SET oauth_access_token = 'fixture' WHERE id = ?1",
                [id],
            )
            .unwrap();
        }
        let now = crate::shared::time::now_unix_millis();
        let version = capture();
        let observation = ProviderOAuthLimitsResult {
            usage_limit_reached: true,
            hard_unavailable: true,
            limit_5h_remaining_percent: Some(90.0),
            ..Default::default()
        };
        assert!(save_observation(&db, version, observation.clone(), now).unwrap());
        assert!(refresh_candidates(&db).unwrap().is_empty());
        let version = capture();
        assert!(save_observation(&db, version, observation, now - 301_000).unwrap());
        assert_eq!(refresh_candidates(&db).unwrap(), vec![id]);
        let conn = db.open_connection().unwrap();
        assert_eq!(
            gate_snapshot(&conn, id, now / 1_000).unwrap(),
            OAuthLimitGate::Allow
        );
    }

    #[test]
    fn only_complete_structured_quota_failures_are_authoritative() {
        for body in [
            br#"{"error":{"type":"rate_limit_exceeded"}}"#.as_slice(),
            br#"{"error":{"message":"quota exhausted for this request"}}"#.as_slice(),
            br#"{"error":{"code":"usage_limit_reached""#.as_slice(),
            b"",
        ] {
            assert_eq!(
                classify_quota_response(429, body, true),
                QuotaFailure::TransientRateLimit
            );
        }
        let exhausted = br#"{"error":{"code":"rate_limit_exceeded","type":"usage_limit_reached"}}"#;
        assert_eq!(
            classify_quota_response(429, exhausted, true),
            QuotaFailure::SubscriptionExhausted
        );
        assert_eq!(
            classify_quota_response(429, exhausted, false),
            QuotaFailure::TransientRateLimit
        );
        assert_eq!(
            classify_quota_response(402, br#"{"error":{"code":"insufficient_credits"}}"#, true),
            QuotaFailure::CreditsUnavailable,
        );
        assert_eq!(
            classify_quota_response(500, br#"{"error":{"message":"server error"}}"#, true),
            QuotaFailure::Unknown,
        );
        let frame = "event: response.failed\ndata: {\"response\":{\"error\":{\"type\":\"usage_limit_reached\"}}}\n";
        let mut tracker = crate::usage::SseUsageTracker::new("codex");
        tracker.ingest_chunk(frame.as_bytes());
        let _ = tracker.finalize();
        assert_eq!(tracker.quota_failure(), QuotaFailure::TransientRateLimit);
        let mut tracker = crate::usage::SseUsageTracker::new("codex");
        tracker.ingest_chunk(frame.as_bytes());
        tracker.ingest_chunk(b"\n");
        assert_eq!(tracker.quota_failure(), QuotaFailure::SubscriptionExhausted);
    }

    fn gate_fixture() -> (tempfile::TempDir, db::Db, i64) {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = db::init_for_tests(&dir.path().join("oauth-gate.db")).expect("init db");
        let id = insert_test_provider(&db);
        (dir, db, id)
    }

    fn insert_snapshot(
        conn: &Connection,
        provider_id: i64,
        limit_5h_text: Option<&str>,
        limit_weekly_text: Option<&str>,
        limit_5h_reset_at: Option<i64>,
        limit_weekly_reset_at: Option<i64>,
        checked_at: i64,
    ) {
        conn.execute(
            r#"
INSERT INTO provider_oauth_limit_snapshots(
  provider_id,
  limit_5h_text,
  limit_weekly_text,
  limit_5h_remaining_percent,
  limit_weekly_remaining_percent,
  limit_5h_reset_at,
  limit_weekly_reset_at,
  reset_credit_available_count,
  checked_at,
  updated_at
) VALUES (?1, ?2, ?3, CAST(?2 AS REAL), CAST(?3 AS REAL), ?4, ?5, NULL, ?6, ?6)
"#,
            params![
                provider_id,
                limit_5h_text,
                limit_weekly_text,
                limit_5h_reset_at,
                limit_weekly_reset_at,
                checked_at
            ],
        )
        .expect("insert snapshot");
    }

    fn insert_test_provider(db: &db::Db) -> i64 {
        insert_test_provider_named(db, "OAuth limit snapshot test")
    }

    fn insert_test_provider_named(db: &db::Db, name: &str) -> i64 {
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
                auth_mode: Some(crate::providers::ProviderAuthMode::Oauth),
                api_key: None,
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
                limit_total_usd: None,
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
        .expect("insert provider")
        .id
    }

    #[test]
    fn exhausted_snapshot_limits_until_latest_reset() {
        let (_dir, db, id) = gate_fixture();
        let conn = db.open_connection().expect("open");
        insert_snapshot(
            &conn,
            id,
            Some("0%"),
            Some("0"),
            Some(1_800),
            Some(3_600),
            1_000,
        );

        let gate = gate_snapshot(&conn, id, 1_200).expect("gate");

        assert_eq!(
            gate,
            OAuthLimitGate::Limited {
                reset_at: Some(3_600)
            }
        );
    }

    #[test]
    fn expired_exhausted_snapshot_allows_provider() {
        let (_dir, db, id) = gate_fixture();
        let conn = db.open_connection().expect("open");
        insert_snapshot(&conn, id, Some("0%"), None, Some(1_800), None, 1_000);

        let gate = gate_snapshot(&conn, id, 1_800).expect("gate");

        assert_eq!(gate, OAuthLimitGate::Allow);
    }

    #[test]
    fn exhausted_snapshot_without_reset_uses_short_fallback_window() {
        let (_dir, db, id) = gate_fixture();
        let conn = db.open_connection().expect("open");
        insert_snapshot(&conn, id, Some("0 requests"), None, None, None, 1_000);

        let gate = gate_snapshot(&conn, id, 1_100).expect("gate");
        assert_eq!(
            gate,
            OAuthLimitGate::Limited {
                reset_at: Some(1_000 + FALLBACK_COOLDOWN_SECS)
            }
        );

        let expired = gate_snapshot(&conn, id, 1_000 + FALLBACK_COOLDOWN_SECS).expect("gate");
        assert_eq!(expired, OAuthLimitGate::Allow);
    }

    #[test]
    fn non_zero_snapshot_allows_provider() {
        let (_dir, db, id) = gate_fixture();
        let conn = db.open_connection().expect("open");
        insert_snapshot(
            &conn,
            id,
            Some("1%"),
            Some("2"),
            Some(1_800),
            Some(3_600),
            1_000,
        );

        let gate = gate_snapshot(&conn, id, 1_200).expect("gate");

        assert_eq!(gate, OAuthLimitGate::Allow);
    }

    #[test]
    fn refreshed_available_snapshot_overwrites_exhausted_snapshot() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = db::init_for_tests(&dir.path().join("oauth-limits.db")).expect("init db");
        let now = now_unix_seconds();
        let provider_id = insert_test_provider(&db);

        save_exhausted_snapshot(&db, provider_id, Some(now + 3_600)).expect("save exhausted");
        {
            let conn = db.open_connection().expect("open");
            let gate = gate_snapshot(&conn, provider_id, now).expect("gate");
            assert_eq!(
                gate,
                OAuthLimitGate::Limited {
                    reset_at: Some(now + 3_600)
                }
            );
        }

        save_snapshot(
            &db,
            OAuthLimitSnapshotInput {
                provider_id,
                limit_short_label: Some("5h"),
                limit_5h_text: Some("25%"),
                limit_weekly_text: Some("80%"),
                limit_5h_reset_at: None,
                limit_weekly_reset_at: None,
                reset_credit_available_count: Some(2),
            },
        )
        .expect("save refreshed snapshot");

        let conn = db.open_connection().expect("open");
        let gate = gate_snapshot(&conn, provider_id, now).expect("gate");
        assert_eq!(gate, OAuthLimitGate::Allow);
    }

    #[test]
    fn exhausted_snapshot_preserves_existing_future_reset_when_missing_new_reset() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = db::init_for_tests(&dir.path().join("oauth-limits-preserve-reset.db"))
            .expect("init db");
        let now = now_unix_seconds();
        let provider_id = insert_test_provider(&db);

        save_snapshot(
            &db,
            OAuthLimitSnapshotInput {
                provider_id,
                limit_short_label: Some("5h"),
                limit_5h_text: Some("1%"),
                limit_weekly_text: Some("10%"),
                limit_5h_reset_at: Some(now + 1_800),
                limit_weekly_reset_at: Some(now + 86_400),
                reset_credit_available_count: Some(5),
            },
        )
        .expect("save current snapshot");

        save_exhausted_snapshot(&db, provider_id, None).expect("save exhausted snapshot");

        let conn = db.open_connection().expect("open");
        let gate = gate_snapshot(&conn, provider_id, now).expect("gate");
        assert_eq!(
            gate,
            OAuthLimitGate::Limited {
                reset_at: Some(now + 86_400)
            }
        );
        let reset_count: Option<i64> = conn
            .query_row(
                "SELECT reset_credit_available_count FROM provider_oauth_limit_snapshots WHERE provider_id = ?1",
                params![provider_id],
                |row| row.get(0),
            )
            .expect("read reset count");
        assert_eq!(reset_count, Some(5));
    }

    #[test]
    fn save_snapshot_persists_reset_credit_available_count_per_provider() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db =
            db::init_for_tests(&dir.path().join("oauth-limits-reset-count.db")).expect("init db");
        let first_provider_id = insert_test_provider_named(&db, "OAuth limit snapshot test 1");
        let second_provider_id = insert_test_provider_named(&db, "OAuth limit snapshot test 2");

        save_snapshot(
            &db,
            OAuthLimitSnapshotInput {
                provider_id: first_provider_id,
                limit_short_label: Some("5h"),
                limit_5h_text: Some("25%"),
                limit_weekly_text: Some("80%"),
                limit_5h_reset_at: None,
                limit_weekly_reset_at: None,
                reset_credit_available_count: Some(4),
            },
        )
        .expect("save first snapshot");
        save_snapshot(
            &db,
            OAuthLimitSnapshotInput {
                provider_id: second_provider_id,
                limit_short_label: Some("5h"),
                limit_5h_text: Some("90%"),
                limit_weekly_text: Some("95%"),
                limit_5h_reset_at: None,
                limit_weekly_reset_at: None,
                reset_credit_available_count: Some(1),
            },
        )
        .expect("save second snapshot");

        let conn = db.open_connection().expect("open");
        let first_count: Option<i64> = conn
            .query_row(
                "SELECT reset_credit_available_count FROM provider_oauth_limit_snapshots WHERE provider_id = ?1",
                params![first_provider_id],
                |row| row.get(0),
            )
            .expect("read first count");
        let second_count: Option<i64> = conn
            .query_row(
                "SELECT reset_credit_available_count FROM provider_oauth_limit_snapshots WHERE provider_id = ?1",
                params![second_provider_id],
                |row| row.get(0),
            )
            .expect("read second count");

        assert_eq!(first_count, Some(4));
        assert_eq!(second_count, Some(1));
    }
}
