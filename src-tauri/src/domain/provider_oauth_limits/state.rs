use super::super::provider_oauth_quota_estimate::{
    estimate_window, ProviderOAuthQuotaEstimates, QuotaWindow,
};
use crate::shared::error::{db_err, AppError, AppResult};
use crate::shared::time::{now_unix_millis, now_unix_seconds};
use crate::{db, providers};
use rusqlite::{
    named_params, params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior,
};

pub(super) const SNAPSHOT_FRESHNESS_SECS: i64 = 300;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum QuotaFailure {
    SubscriptionExhausted,
    CreditsUnavailable,
    TransientRateLimit,
    #[default]
    Unknown,
}

pub(crate) fn parse_codex_usage(
    body: &serde_json::Value,
) -> (bool, bool, Option<ProviderOAuthCreditBalance>) {
    let bool_at = |path| body.pointer(path).and_then(serde_json::Value::as_bool);
    let capped = bool_at("/spend_control/reached") == Some(true);
    let allowed = bool_at("/rate_limit/allowed");
    let reached = bool_at("/rate_limit/limit_reached");
    let subscription_restricted = allowed == Some(false) || reached == Some(true);
    let explicit_hard = body
        .get("rate_limit_reached_type")
        .is_some_and(|value| match value {
            serde_json::Value::String(value) => !value.trim().is_empty(),
            serde_json::Value::Object(fields) => fields
                .get("type")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|value| !value.trim().is_empty()),
            _ => false,
        });
    let hard = explicit_hard || (capped && subscription_restricted);
    let credits = body.get("credits").filter(|credits| credits.is_object());
    let credits = if capped || credits.is_some() {
        let credit_bool = |field| {
            credits
                .and_then(|value| value.get(field))
                .and_then(serde_json::Value::as_bool)
                == Some(true)
        };
        Some(ProviderOAuthCreditBalance {
            has_credits: !capped && credit_bool("has_credits"),
            unlimited: !capped && credit_bool("unlimited"),
            balance: credits
                .and_then(|value| value.get("balance"))
                .and_then(|value| match value {
                    serde_json::Value::String(value)
                        if value.len() <= 64
                            && value
                                .trim()
                                .parse::<f64>()
                                .is_ok_and(|balance| balance.is_finite() && balance >= 0.0) =>
                    {
                        Some(value.trim().to_string())
                    }
                    serde_json::Value::Number(value) => Some(value.to_string()),
                    _ => None,
                }),
        })
    } else {
        None
    };
    (hard || subscription_restricted, hard, credits)
}

pub(crate) fn classify_quota_json(body: &serde_json::Value) -> QuotaFailure {
    let error = body
        .pointer("/response/error")
        .or_else(|| body.get("error"))
        .unwrap_or(body);
    let codes = ["code", "type"].map(|key| error.get(key).and_then(serde_json::Value::as_str));
    if codes.into_iter().flatten().any(|code| {
        matches!(
            code,
            "usage_limit_reached"
                | "workspace_owner_usage_limit_reached"
                | "insufficient_quota"
                | "quota_exhausted"
        )
    }) || parse_codex_usage(body).0
    {
        QuotaFailure::SubscriptionExhausted
    } else if codes.into_iter().flatten().any(|code| {
        matches!(
            code,
            "credits_exhausted"
                | "insufficient_credits"
                | "credits_unavailable"
                | "spend_limit_reached"
        )
    }) || body
        .pointer("/spend_control/reached")
        .and_then(serde_json::Value::as_bool)
        == Some(true)
    {
        QuotaFailure::CreditsUnavailable
    } else if codes.into_iter().flatten().any(|code| {
        matches!(
            code,
            "rate_limit_exceeded" | "rate_limit_error" | "too_many_requests" | "resource_exhausted"
        )
    }) || error
        .get("message")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|message| {
            let message = message.to_ascii_lowercase();
            message.contains("quota")
                || message.contains("rate limit")
                || message.contains("usage limit")
        })
    {
        QuotaFailure::TransientRateLimit
    } else {
        QuotaFailure::Unknown
    }
}

pub(crate) fn classify_quota_response(status: u16, body: &[u8], complete: bool) -> QuotaFailure {
    if complete {
        if let Ok(json) = serde_json::from_slice(body) {
            let result = classify_quota_json(&json);
            if result != QuotaFailure::Unknown {
                return result;
            }
        }
    }
    if matches!(status, 402 | 429) || !complete {
        QuotaFailure::TransientRateLimit
    } else {
        QuotaFailure::Unknown
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct QuotaVersion {
    pub provider_id: i64,
    generation: i64,
    revision: i64,
}

impl QuotaVersion {
    pub(crate) fn same_account(self, other: Self) -> bool {
        self.provider_id == other.provider_id && self.generation == other.generation
    }
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthCreditBalance {
    pub has_credits: bool,
    pub unlimited: bool,
    pub balance: Option<String>,
}

#[derive(Debug, Clone, Default, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthLimitsResult {
    pub limit_short_label: Option<String>,
    pub limit_5h_text: Option<String>,
    pub limit_weekly_text: Option<String>,
    pub limit_5h_remaining_percent: Option<f64>,
    pub limit_weekly_remaining_percent: Option<f64>,
    pub limit_5h_reset_at: Option<i64>,
    pub limit_weekly_reset_at: Option<i64>,
    pub limit_5h_duration_seconds: Option<i64>,
    pub limit_weekly_duration_seconds: Option<i64>,
    pub reset_credit_available_count: Option<i64>,
    pub credits: Option<ProviderOAuthCreditBalance>,
    pub usage_limit_reached: bool,
    pub hard_unavailable: bool,
    pub quota_recheck_at: Option<i64>,
    pub checked_at: i64,
    pub quota_estimates: ProviderOAuthQuotaEstimates,
}

#[derive(Debug, Clone, Default)]
pub(super) struct Snapshot {
    pub result: ProviderOAuthLimitsResult,
    sample_at_ms: Option<i64>,
    short: QuotaWindow,
    weekly: QuotaWindow,
}

impl Snapshot {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        let has_credits = row.get::<_, Option<bool>>("credits_has_credits")?;
        let credits = has_credits
            .map(|has_credits| {
                Ok::<_, rusqlite::Error>(ProviderOAuthCreditBalance {
                    has_credits,
                    unlimited: row.get("credits_unlimited")?,
                    balance: row.get("credits_balance")?,
                })
            })
            .transpose()?;
        let result = ProviderOAuthLimitsResult {
            checked_at: row.get::<_, Option<i64>>("checked_at")?.unwrap_or(0),
            limit_short_label: row.get("limit_short_label")?,
            limit_5h_text: row.get("limit_5h_text")?,
            limit_weekly_text: row.get("limit_weekly_text")?,
            limit_5h_reset_at: row.get("limit_5h_reset_at")?,
            limit_weekly_reset_at: row.get("limit_weekly_reset_at")?,
            limit_5h_remaining_percent: row.get("limit_5h_remaining_percent")?,
            limit_weekly_remaining_percent: row.get("limit_weekly_remaining_percent")?,
            limit_5h_duration_seconds: row.get("limit_5h_duration_seconds")?,
            limit_weekly_duration_seconds: row.get("limit_weekly_duration_seconds")?,
            reset_credit_available_count: row.get("reset_credit_available_count")?,
            usage_limit_reached: row
                .get::<_, Option<bool>>("usage_limit_reached")?
                .unwrap_or(false),
            hard_unavailable: row
                .get::<_, Option<bool>>("hard_unavailable")?
                .unwrap_or(false),
            quota_recheck_at: row.get("quota_recheck_at")?,
            credits,
            quota_estimates: ProviderOAuthQuotaEstimates::default(),
        };
        Ok(Self {
            short: QuotaWindow {
                remaining: result.limit_5h_remaining_percent,
                reset_at: result.limit_5h_reset_at,
                duration: result.limit_5h_duration_seconds,
                start_ms: row.get("limit_5h_sample_start_ms")?,
                baseline_remaining: row.get("limit_5h_baseline_remaining_percent")?,
            },
            weekly: QuotaWindow {
                remaining: result.limit_weekly_remaining_percent,
                reset_at: result.limit_weekly_reset_at,
                duration: result.limit_weekly_duration_seconds,
                start_ms: row.get("limit_weekly_sample_start_ms")?,
                baseline_remaining: row.get("limit_weekly_baseline_remaining_percent")?,
            },
            sample_at_ms: row.get("sample_at_ms")?,
            result,
        })
    }

    fn observe(
        &self,
        mut result: ProviderOAuthLimitsResult,
        sample_at_ms: i64,
        cost_start_ms: i64,
    ) -> Self {
        for (text, max) in [
            (&mut result.limit_short_label, 32),
            (&mut result.limit_5h_text, 96),
            (&mut result.limit_weekly_text, 96),
        ] {
            *text = text.take().and_then(|value| {
                let value = value.trim();
                (!value.is_empty()).then(|| value.chars().take(max).collect())
            });
        }
        let start = sample_at_ms.saturating_add(1).max(cost_start_ms);
        let mut short = QuotaWindow {
            remaining: result.limit_5h_remaining_percent,
            reset_at: result.limit_5h_reset_at,
            duration: result.limit_5h_duration_seconds,
            ..QuotaWindow::default()
        };
        let mut weekly = QuotaWindow {
            remaining: result.limit_weekly_remaining_percent,
            reset_at: result.limit_weekly_reset_at,
            duration: result.limit_weekly_duration_seconds,
            ..QuotaWindow::default()
        };
        short.advance_sample(self.short, start);
        weekly.advance_sample(self.weekly, start);
        result.checked_at = sample_at_ms / 1_000;
        Self {
            result,
            sample_at_ms: Some(sample_at_ms),
            short,
            weekly,
        }
    }
}

pub(crate) fn validate_policy(
    oauth: bool,
    codex: bool,
    threshold: Option<f64>,
    use_credits: bool,
) -> AppResult<()> {
    if threshold.is_some_and(|value| !(0.0..=100.0).contains(&value)) {
        return Err(
            "SEC_INVALID_INPUT: oauth_min_remaining_percent must be within [0, 100]".into(),
        );
    }
    if !oauth && (threshold.is_some() || use_credits) {
        return Err(
            "SEC_INVALID_INPUT: OAuth quota policy requires a direct OAuth provider".into(),
        );
    }
    if use_credits && !codex {
        return Err("SEC_INVALID_INPUT: oauth_use_credits requires Codex OAuth".into());
    }
    Ok(())
}

pub(crate) fn policy_allows_credits(cli_key: &str, adapter: Option<&str>) -> bool {
    cli_key == "codex" && adapter.is_none_or(|value| matches!(value.trim(), "" | "codex_oauth"))
}

struct AccountState {
    version: QuotaVersion,
    cost_start_ms: Option<i64>,
}

fn account_state(conn: &Connection, provider_id: i64) -> AppResult<Option<AccountState>> {
    conn.query_row(
        "SELECT COALESCE(s.account_generation, 0), COALESCE(s.revision, 0), p.oauth_cost_start_at
         FROM providers p LEFT JOIN provider_oauth_limit_snapshots s ON s.provider_id = p.id
         WHERE p.id = ?1 AND p.auth_mode = 'oauth'
           AND p.source_provider_id IS NULL AND p.bridge_type IS NULL",
        [provider_id],
        |row| {
            Ok(AccountState {
                version: QuotaVersion {
                    provider_id,
                    generation: row.get(0)?,
                    revision: row.get(1)?,
                },
                cost_start_ms: row.get(2)?,
            })
        },
    )
    .optional()
    .map_err(|e| db_err!("failed to read OAuth quota account: {e}"))
}

pub(crate) fn capture_version(
    conn: &Connection,
    provider_id: i64,
) -> AppResult<Option<QuotaVersion>> {
    Ok(account_state(conn, provider_id)?.map(|state| state.version))
}

pub(super) fn read_snapshot(conn: &Connection, provider_id: i64) -> AppResult<Option<Snapshot>> {
    conn.query_row(
        "SELECT * FROM provider_oauth_limit_snapshots WHERE provider_id = ?1 AND checked_at > 0",
        [provider_id],
        Snapshot::from_row,
    )
    .optional()
    .map_err(|e| db_err!("failed to read OAuth quota snapshot: {e}"))
}

fn persist_snapshot(
    tx: &Transaction<'_>,
    version: QuotaVersion,
    snapshot: &Snapshot,
) -> AppResult<()> {
    let data = &snapshot.result;
    let credits = data.credits.as_ref();
    tx.execute(
        "INSERT INTO provider_oauth_limit_snapshots(
           provider_id, account_generation, revision, checked_at, updated_at,
           limit_short_label, limit_5h_text, limit_weekly_text, limit_5h_reset_at,
           limit_weekly_reset_at, reset_credit_available_count, usage_limit_reached,
           hard_unavailable, quota_recheck_at, limit_5h_remaining_percent, limit_weekly_remaining_percent,
           limit_5h_duration_seconds, limit_weekly_duration_seconds,
           credits_has_credits, credits_unlimited, credits_balance, sample_at_ms,
           limit_5h_sample_start_ms, limit_weekly_sample_start_ms,
           limit_5h_baseline_remaining_percent, limit_weekly_baseline_remaining_percent
         ) VALUES (
           :provider, :generation, :revision, :checked, :updated,
           :label, :short_text, :weekly_text, :short_reset, :weekly_reset,
           :reset_credits, :reached, :hard, :recheck, :short_remaining, :weekly_remaining,
           :short_duration, :weekly_duration, :has_credits, :unlimited, :balance,
           :sample, :short_start, :weekly_start, :short_baseline, :weekly_baseline
         ) ON CONFLICT(provider_id) DO UPDATE SET
           account_generation = excluded.account_generation,
           revision = excluded.revision, checked_at = excluded.checked_at,
           updated_at = excluded.updated_at, limit_short_label = excluded.limit_short_label,
           limit_5h_text = excluded.limit_5h_text, limit_weekly_text = excluded.limit_weekly_text,
           limit_5h_reset_at = excluded.limit_5h_reset_at, limit_weekly_reset_at = excluded.limit_weekly_reset_at,
           reset_credit_available_count = excluded.reset_credit_available_count,
           usage_limit_reached = excluded.usage_limit_reached, hard_unavailable = excluded.hard_unavailable,
           quota_recheck_at = excluded.quota_recheck_at,
           limit_5h_remaining_percent = excluded.limit_5h_remaining_percent,
           limit_weekly_remaining_percent = excluded.limit_weekly_remaining_percent,
           limit_5h_duration_seconds = excluded.limit_5h_duration_seconds,
           limit_weekly_duration_seconds = excluded.limit_weekly_duration_seconds,
           credits_has_credits = excluded.credits_has_credits, credits_unlimited = excluded.credits_unlimited,
           credits_balance = excluded.credits_balance, sample_at_ms = excluded.sample_at_ms,
           limit_5h_sample_start_ms = excluded.limit_5h_sample_start_ms,
           limit_weekly_sample_start_ms = excluded.limit_weekly_sample_start_ms,
           limit_5h_baseline_remaining_percent = excluded.limit_5h_baseline_remaining_percent,
           limit_weekly_baseline_remaining_percent = excluded.limit_weekly_baseline_remaining_percent",
        named_params! {
            ":provider": version.provider_id, ":generation": version.generation,
            ":revision": version.revision, ":checked": data.checked_at, ":updated": now_unix_seconds(),
            ":label": data.limit_short_label, ":short_text": data.limit_5h_text,
            ":weekly_text": data.limit_weekly_text, ":short_reset": data.limit_5h_reset_at,
            ":weekly_reset": data.limit_weekly_reset_at, ":reset_credits": data.reset_credit_available_count,
            ":reached": data.usage_limit_reached, ":hard": data.hard_unavailable,
            ":recheck": data.quota_recheck_at,
            ":short_remaining": data.limit_5h_remaining_percent, ":weekly_remaining": data.limit_weekly_remaining_percent,
            ":short_duration": data.limit_5h_duration_seconds, ":weekly_duration": data.limit_weekly_duration_seconds,
            ":has_credits": credits.map(|credits| credits.has_credits),
            ":unlimited": credits.map(|credits| credits.unlimited),
            ":balance": credits.and_then(|credits| credits.balance.as_deref()),
            ":sample": snapshot.sample_at_ms, ":short_start": snapshot.short.start_ms,
            ":weekly_start": snapshot.weekly.start_ms, ":short_baseline": snapshot.short.baseline_remaining,
            ":weekly_baseline": snapshot.weekly.baseline_remaining,
        },
    )
    .map_err(|e| db_err!("failed to store OAuth quota snapshot: {e}"))?;
    Ok(())
}

fn begin_write(conn: &mut Connection) -> AppResult<Transaction<'_>> {
    conn.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| db_err!("failed to start OAuth quota transaction: {e}"))
}

fn update_snapshot(
    db: &db::Db,
    version: QuotaVersion,
    change: impl FnOnce(&Transaction<'_>, &AccountState, Snapshot) -> AppResult<Snapshot>,
) -> AppResult<bool> {
    let mut conn = db.open_connection()?;
    let tx = begin_write(&mut conn)?;
    let Some(account) = account_state(&tx, version.provider_id)?.filter(|a| a.version == version)
    else {
        return Ok(false);
    };
    let snapshot = read_snapshot(&tx, version.provider_id)?.unwrap_or_default();
    let snapshot = change(&tx, &account, snapshot)?;
    persist_snapshot(
        &tx,
        QuotaVersion {
            revision: version.revision + 1,
            ..version
        },
        &snapshot,
    )?;
    tx.commit()
        .map_err(|e| db_err!("failed to commit OAuth quota snapshot: {e}"))?;
    Ok(true)
}

pub(crate) fn save_observation(
    db: &db::Db,
    version: QuotaVersion,
    observation: ProviderOAuthLimitsResult,
    sample_at_ms: i64,
) -> AppResult<bool> {
    update_snapshot(db, version, |tx, account, previous| {
        if account.cost_start_ms.is_none() {
            tx.execute(
                "UPDATE providers SET oauth_cost_start_at = ?2 WHERE id = ?1",
                params![version.provider_id, sample_at_ms],
            )
            .map_err(|e| db_err!("failed to initialize OAuth cost sampling: {e}"))?;
        }
        Ok(previous.observe(
            observation,
            sample_at_ms,
            account.cost_start_ms.unwrap_or(sample_at_ms),
        ))
    })
}

pub(crate) fn save_failure(
    db: &db::Db,
    version: QuotaVersion,
    failure: QuotaFailure,
    reset_at: Option<i64>,
) -> AppResult<bool> {
    if matches!(
        failure,
        QuotaFailure::TransientRateLimit | QuotaFailure::Unknown
    ) {
        return Ok(false);
    }
    update_snapshot(db, version, |_, _, mut previous| {
        match failure {
            QuotaFailure::SubscriptionExhausted => {
                let now = now_unix_seconds();
                previous.result.checked_at = now;
                previous.result.usage_limit_reached = true;
                previous.result.hard_unavailable = true;
                previous.result.quota_recheck_at = reset_at.or_else(|| {
                    [
                        previous.result.limit_5h_reset_at,
                        previous.result.limit_weekly_reset_at,
                    ]
                    .into_iter()
                    .flatten()
                    .filter(|reset| *reset > now)
                    .max()
                });
            }
            QuotaFailure::CreditsUnavailable => {
                let balance = previous
                    .result
                    .credits
                    .take()
                    .and_then(|credits| credits.balance);
                previous.result.credits = Some(ProviderOAuthCreditBalance {
                    has_credits: false,
                    unlimited: false,
                    balance,
                });
                if previous.result.checked_at == 0 {
                    previous.result.checked_at = now_unix_seconds();
                }
            }
            QuotaFailure::TransientRateLimit | QuotaFailure::Unknown => unreachable!(),
        }
        Ok(previous)
    })
}

pub(crate) fn get_cached_limits(
    db: &db::Db,
    provider_id: i64,
) -> AppResult<Option<ProviderOAuthLimitsResult>> {
    if provider_id <= 0 {
        return Err(AppError::from(
            "SEC_INVALID_INPUT: invalid OAuth provider id",
        ));
    }
    let conn = db.open_connection()?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| db_err!("failed to open OAuth quota read: {e}"))?;
    let Some(mut snapshot) = read_snapshot(&tx, provider_id)? else {
        return Ok(None);
    };
    if let Some(sample_at_ms) = snapshot.sample_at_ms {
        let now_ms = now_unix_millis();
        snapshot.result.quota_estimates = ProviderOAuthQuotaEstimates {
            short: estimate_window(&tx, provider_id, snapshot.short, sample_at_ms, now_ms)?,
            weekly: estimate_window(&tx, provider_id, snapshot.weekly, sample_at_ms, now_ms)?,
        };
    }
    Ok(Some(snapshot.result))
}

pub(crate) fn invalidate_account(tx: &Transaction<'_>, provider_id: i64) -> AppResult<()> {
    tx.execute(
        "UPDATE providers SET oauth_cost_start_at = CASE
           WHEN auth_mode = 'oauth' AND source_provider_id IS NULL AND bridge_type IS NULL THEN ?2
           ELSE NULL END WHERE id = ?1",
        params![provider_id, now_unix_millis()],
    )
    .map_err(|e| db_err!("failed to reset OAuth account cost start: {e}"))?;
    let version = tx.query_row(
        "SELECT account_generation, revision FROM provider_oauth_limit_snapshots WHERE provider_id = ?1",
        [provider_id],
        |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
    ).optional().map_err(|e| db_err!("failed to read OAuth account generation: {e}"))?
        .unwrap_or((0, 0));
    persist_snapshot(
        tx,
        QuotaVersion {
            provider_id,
            generation: version.0 + 1,
            revision: version.1 + 1,
        },
        &Snapshot::default(),
    )
}

pub(crate) fn invalidate_sampling(tx: &Transaction<'_>, provider_id: i64) -> AppResult<bool> {
    let Some(account) = account_state(tx, provider_id)? else {
        return Ok(false);
    };
    tx.execute(
        "UPDATE providers SET oauth_cost_start_at = ?2 WHERE id = ?1",
        params![provider_id, now_unix_millis()],
    )
    .map_err(|e| db_err!("failed to reset OAuth cost sampling start: {e}"))?;
    let mut snapshot = read_snapshot(tx, provider_id)?.unwrap_or_default();
    snapshot.sample_at_ms = None;
    snapshot.short.start_ms = None;
    snapshot.short.baseline_remaining = None;
    snapshot.weekly.start_ms = None;
    snapshot.weekly.baseline_remaining = None;
    persist_snapshot(
        tx,
        QuotaVersion {
            revision: account.version.revision + 1,
            ..account.version
        },
        &snapshot,
    )?;
    Ok(true)
}

pub(crate) fn reset_account_quota(
    db: &db::Db,
    version: QuotaVersion,
) -> AppResult<Option<QuotaVersion>> {
    let mut conn = db.open_connection()?;
    let tx = begin_write(&mut conn)?;
    let Some(current) =
        capture_version(&tx, version.provider_id)?.filter(|current| current.same_account(version))
    else {
        return Ok(None);
    };
    // A successful consume is newer than any sample taken before the reset.
    invalidate_account(&tx, version.provider_id)?;
    tx.commit()
        .map_err(|e| db_err!("failed to commit OAuth quota reset: {e}"))?;
    Ok(Some(QuotaVersion {
        generation: current.generation + 1,
        revision: current.revision + 1,
        ..current
    }))
}

pub(crate) fn emit_updated<R: tauri::Runtime>(app: &tauri::AppHandle<R>, provider_ids: Vec<i64>) {
    if !provider_ids.is_empty() {
        #[derive(Clone, serde::Serialize)]
        struct Update {
            provider_ids: Vec<i64>,
        }
        crate::app::heartbeat_watchdog::gated_emit(
            app,
            "provider:oauth_limits_updated",
            Update { provider_ids },
        );
    }
}

pub(crate) fn refresh_candidates(db: &db::Db) -> AppResult<Vec<i64>> {
    let conn = db.open_connection()?;
    let now = now_unix_seconds();
    let mut stmt = conn
        .prepare(
            "SELECT p.id FROM providers p
         LEFT JOIN provider_oauth_limit_snapshots s ON s.provider_id = p.id
         WHERE p.enabled = 1 AND p.auth_mode = 'oauth' AND p.source_provider_id IS NULL
           AND p.bridge_type IS NULL AND p.cli_key IN ('codex', 'claude', 'gemini')
           AND LENGTH(TRIM(COALESCE(p.oauth_access_token, ''))) > 0
           AND (
             COALESCE(s.checked_at, 0) <= ?2
             OR s.quota_recheck_at BETWEEN s.checked_at AND ?1
             OR s.limit_5h_reset_at BETWEEN s.checked_at AND ?1
             OR s.limit_weekly_reset_at BETWEEN s.checked_at AND ?1
           ) ORDER BY s.checked_at, p.id",
        )
        .map_err(|e| db_err!("failed to prepare OAuth quota refresh list: {e}"))?;
    let rows = stmt
        .query_map(params![now, now - SNAPSHOT_FRESHNESS_SECS], |row| {
            row.get(0)
        })
        .map_err(|e| db_err!("failed to query OAuth quota refresh list: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| db_err!("failed to read OAuth quota refresh list: {e}"))
}

pub(crate) fn read_details_and_version(
    db: &db::Db,
    provider_id: i64,
) -> AppResult<(providers::ProviderOAuthDetails, QuotaVersion)> {
    // Capture before loading credentials: any credential replacement between
    // these reads invalidates the token before a sample can be accepted.
    let version = {
        let conn = db.open_connection()?;
        capture_version(&conn, provider_id)?
            .ok_or_else(|| AppError::from("DB_NOT_FOUND: direct OAuth account not found"))?
    };
    Ok((providers::get_oauth_details(db, provider_id)?, version))
}
