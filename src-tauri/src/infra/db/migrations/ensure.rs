//! Usage: Idempotent ensure patches applied after all versioned migrations.
//!
//! These patches add columns, tables, and indexes without bumping user_version.
//! They are safe to run repeatedly and handle missing tables/columns gracefully.

use crate::shared::time::now_unix_seconds;
use rusqlite::{params, Connection, OptionalExtension};

const MAX_SESSION_REUSE_PRIORITY: i64 = 1000;

/// Apply all idempotent ensure patches.
pub(super) fn apply_ensure_patches(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    ensure_provider_bridge_columns(conn)?;
    ensure_provider_limits(conn)?;
    super::v54_to_v55::ensure_provider_limit_resets(conn)?;
    ensure_provider_oauth_columns(conn)?;
    ensure_provider_oauth_limit_snapshots(conn)?;
    ensure_sort_mode_providers_enabled(conn)?;
    ensure_provider_route_order_tables(conn)?;
    ensure_route_session_reuse_priorities(conn)?;
    ensure_usage_indexes(conn)?;
    ensure_provider_tags(conn)?;
    ensure_provider_note(conn)?;
    drop_legacy_request_attempt_logs_table(conn)?;
    ensure_request_logs_extended_columns(conn)?;
    ensure_usage_ledger(conn)?;
    ensure_usage_provider_daily_rollups(conn)?;
    ensure_provider_stream_idle_timeout(conn)?;
    ensure_provider_custom_headers(conn)?;
    ensure_provider_availability_test_model(conn)?;
    super::v51_to_v52::ensure_provider_availability_probe_columns(conn)?;
    ensure_provider_upstream_retry_policy(conn)?;
    ensure_provider_model_routing_policy(conn)?;
    ensure_plugins_table(conn)?;
    super::v59_to_v60::ensure_iq_test_schema(conn)?;
    super::v60_to_v61::ensure_v61_columns(conn)?;
    super::v61_to_v62::ensure_v62_columns(conn)?;
    super::v62_to_v63::ensure_v63_columns(conn)?;
    super::v63_to_v64::ensure_v64_columns(conn)?;
    Ok(())
}

fn drop_legacy_request_attempt_logs_table(
    conn: &mut Connection,
) -> crate::shared::error::AppResult<()> {
    if !table_exists(conn, "request_attempt_logs")? {
        return Ok(());
    }
    conn.execute_batch("DROP TABLE IF EXISTS request_attempt_logs;")
        .map_err(|e| format!("failed to drop legacy request_attempt_logs table: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_limits (from v29_to_v30_provider_limits.rs)
// ---------------------------------------------------------------------------
fn ensure_provider_limits(conn: &mut Connection) -> Result<(), String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("failed to start sqlite transaction: {e}"))?;

    let has_providers_table: bool = tx
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_providers_table {
        tx.commit()
            .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
        return Ok(());
    }

    let mut existing: std::collections::HashSet<String> = std::collections::HashSet::new();
    {
        let mut stmt = tx
            .prepare("PRAGMA table_info(providers)")
            .map_err(|e| format!("failed to prepare providers table_info query: {e}"))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| format!("failed to query providers table_info: {e}"))?;

        while let Some(row) = rows
            .next()
            .map_err(|e| format!("failed to read providers table_info row: {e}"))?
        {
            let name: String = row
                .get(1)
                .map_err(|e| format!("failed to read providers column name: {e}"))?;
            existing.insert(name);
        }
    }

    let mut ddl: Vec<&'static str> = Vec::new();

    if !existing.contains("limit_5h_usd") {
        ddl.push("ALTER TABLE providers ADD COLUMN limit_5h_usd REAL;");
    }
    if !existing.contains("limit_daily_usd") {
        ddl.push("ALTER TABLE providers ADD COLUMN limit_daily_usd REAL;");
    }
    if !existing.contains("daily_reset_mode") {
        ddl.push(
            "ALTER TABLE providers ADD COLUMN daily_reset_mode TEXT NOT NULL DEFAULT 'fixed';",
        );
    }
    if !existing.contains("daily_reset_time") {
        ddl.push(
            "ALTER TABLE providers ADD COLUMN daily_reset_time TEXT NOT NULL DEFAULT '00:00:00';",
        );
    }
    if !existing.contains("limit_weekly_usd") {
        ddl.push("ALTER TABLE providers ADD COLUMN limit_weekly_usd REAL;");
    }
    if !existing.contains("limit_monthly_usd") {
        ddl.push("ALTER TABLE providers ADD COLUMN limit_monthly_usd REAL;");
    }
    if !existing.contains("limit_total_usd") {
        ddl.push("ALTER TABLE providers ADD COLUMN limit_total_usd REAL;");
    }
    if !existing.contains("window_5h_start_ts") {
        ddl.push("ALTER TABLE providers ADD COLUMN window_5h_start_ts INTEGER;");
    }

    if !ddl.is_empty() {
        tx.execute_batch(ddl.join("\n").as_str())
            .map_err(|e| format!("failed to ensure providers spend limit columns: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_oauth_columns (from v29_to_v30.rs)
// ---------------------------------------------------------------------------
fn ensure_provider_oauth_columns(conn: &mut Connection) -> Result<(), String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("failed to start sqlite transaction: {e}"))?;

    let has_providers_table: bool = tx
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_providers_table {
        tx.commit()
            .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
        return Ok(());
    }

    let mut existing: std::collections::HashSet<String> = std::collections::HashSet::new();
    {
        let mut stmt = tx
            .prepare("PRAGMA table_info(providers)")
            .map_err(|e| format!("failed to prepare providers table_info query: {e}"))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| format!("failed to query providers table_info: {e}"))?;

        while let Some(row) = rows
            .next()
            .map_err(|e| format!("failed to read providers table_info row: {e}"))?
        {
            let name: String = row
                .get(1)
                .map_err(|e| format!("failed to read providers column name: {e}"))?;
            existing.insert(name);
        }
    }

    let mut ddl: Vec<&'static str> = Vec::new();
    let adding_auth_mode = !existing.contains("auth_mode");
    let adding_oauth_refresh_lead_s = !existing.contains("oauth_refresh_lead_s");

    if adding_auth_mode {
        ddl.push("ALTER TABLE providers ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'api_key';");
    }
    if !existing.contains("oauth_provider_type") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_provider_type TEXT;");
    }
    if !existing.contains("oauth_access_token") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_access_token TEXT;");
    }
    if !existing.contains("oauth_refresh_token") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_refresh_token TEXT;");
    }
    if !existing.contains("oauth_id_token") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_id_token TEXT;");
    }
    if !existing.contains("oauth_token_uri") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_token_uri TEXT;");
    }
    if !existing.contains("oauth_client_id") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_client_id TEXT;");
    }
    if !existing.contains("oauth_client_secret") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_client_secret TEXT;");
    }
    if !existing.contains("oauth_expires_at") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_expires_at INTEGER;");
    }
    if !existing.contains("oauth_email") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_email TEXT;");
    }
    if !existing.contains("oauth_last_refreshed_at") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_last_refreshed_at INTEGER;");
    }
    if !existing.contains("oauth_last_error") {
        ddl.push("ALTER TABLE providers ADD COLUMN oauth_last_error TEXT;");
    }
    if adding_oauth_refresh_lead_s {
        ddl.push(
            "ALTER TABLE providers ADD COLUMN oauth_refresh_lead_s INTEGER NOT NULL DEFAULT 3600;",
        );
    }

    if !ddl.is_empty() {
        tx.execute_batch(ddl.join("\n").as_str())
            .map_err(|e| format!("failed to ensure providers oauth columns: {e}"))?;
    }

    if existing.contains("auth_mode") || adding_auth_mode {
        tx.execute_batch(
            r#"
UPDATE providers
SET auth_mode = 'api_key'
WHERE auth_mode IS NULL OR TRIM(auth_mode) = '';
"#,
        )
        .map_err(|e| format!("failed to backfill providers.auth_mode: {e}"))?;
    }

    if existing.contains("oauth_refresh_lead_s") || adding_oauth_refresh_lead_s {
        tx.execute_batch(
            r#"
UPDATE providers
SET oauth_refresh_lead_s = 3600
WHERE oauth_refresh_lead_s IS NULL OR oauth_refresh_lead_s <= 0;
"#,
        )
        .map_err(|e| format!("failed to backfill providers.oauth_refresh_lead_s: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
    Ok(())
}

fn ensure_provider_oauth_limit_snapshots(
    conn: &mut Connection,
) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("failed to start OAuth quota schema ensure: {e}"))?;
    tx.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS provider_oauth_limit_snapshots (
  provider_id INTEGER PRIMARY KEY,
  limit_short_label TEXT,
  limit_5h_text TEXT,
  limit_weekly_text TEXT,
  limit_5h_reset_at INTEGER,
  limit_weekly_reset_at INTEGER,
  reset_credit_available_count INTEGER,
  checked_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(provider_id) REFERENCES providers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_provider_oauth_limit_snapshots_checked_at
  ON provider_oauth_limit_snapshots(checked_at);
"#,
    )
    .map_err(|e| format!("failed to ensure provider OAuth limit snapshots table: {e}"))?;

    for (table, columns) in [
        (
            "providers",
            &[
                ("oauth_min_remaining_percent", "REAL"),
                ("oauth_use_credits", "INTEGER NOT NULL DEFAULT 0"),
                ("oauth_cost_start_at", "INTEGER"),
            ][..],
        ),
        (
            "provider_oauth_limit_snapshots",
            &[
                ("reset_credit_available_count", "INTEGER"),
                ("account_generation", "INTEGER NOT NULL DEFAULT 0"),
                ("revision", "INTEGER NOT NULL DEFAULT 0"),
                ("usage_limit_reached", "INTEGER NOT NULL DEFAULT 0"),
                ("hard_unavailable", "INTEGER NOT NULL DEFAULT 0"),
                ("quota_recheck_at", "INTEGER"),
                ("limit_5h_remaining_percent", "REAL"),
                ("limit_weekly_remaining_percent", "REAL"),
                ("limit_5h_duration_seconds", "INTEGER"),
                ("limit_weekly_duration_seconds", "INTEGER"),
                ("credits_has_credits", "INTEGER"),
                ("credits_unlimited", "INTEGER"),
                ("credits_balance", "TEXT"),
                ("sample_at_ms", "INTEGER"),
                ("limit_5h_sample_start_ms", "INTEGER"),
                ("limit_weekly_sample_start_ms", "INTEGER"),
                ("limit_5h_baseline_remaining_percent", "REAL"),
                ("limit_weekly_baseline_remaining_percent", "REAL"),
            ][..],
        ),
    ] {
        for (column, declaration) in columns {
            if !column_exists(&tx, table, column)? {
                tx.execute_batch(&format!(
                    "ALTER TABLE {table} ADD COLUMN {column} {declaration};"
                ))
                .map_err(|e| format!("failed to add {table}.{column}: {e}"))?;
            }
        }
    }

    tx.commit()
        .map_err(|e| format!("failed to commit OAuth quota schema ensure: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_sort_mode_providers_enabled (from v29_to_v30_sort_mode_providers_enabled.rs)
// ---------------------------------------------------------------------------
fn ensure_sort_mode_providers_enabled(conn: &mut Connection) -> Result<(), String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("failed to start sqlite transaction: {e}"))?;

    let has_table: bool = tx
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sort_mode_providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_table {
        tx.commit()
            .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
        return Ok(());
    }

    let mut existing: std::collections::HashSet<String> = std::collections::HashSet::new();
    {
        let mut stmt = tx
            .prepare("PRAGMA table_info(sort_mode_providers)")
            .map_err(|e| format!("failed to prepare sort_mode_providers table_info query: {e}"))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| format!("failed to query sort_mode_providers table_info: {e}"))?;
        while let Some(row) = rows
            .next()
            .map_err(|e| format!("failed to read sort_mode_providers table_info row: {e}"))?
        {
            let name: String = row
                .get(1)
                .map_err(|e| format!("failed to read sort_mode_providers column name: {e}"))?;
            existing.insert(name);
        }
    }

    if !existing.contains("enabled") {
        tx.execute_batch(
            "ALTER TABLE sort_mode_providers ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;",
        )
        .map_err(|e| format!("failed to ensure sort_mode_providers.enabled column: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_route_order_tables (from v32_to_v33.rs)
// ---------------------------------------------------------------------------
fn ensure_provider_route_order_tables(conn: &mut Connection) -> Result<(), String> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS provider_pool_order (
  cli_key TEXT NOT NULL,
  provider_id INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(cli_key, provider_id),
  FOREIGN KEY(provider_id) REFERENCES providers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_provider_pool_order_cli_sort_order
  ON provider_pool_order(cli_key, sort_order);
CREATE INDEX IF NOT EXISTS idx_provider_pool_order_provider_id
  ON provider_pool_order(provider_id);

CREATE TABLE IF NOT EXISTS default_route_providers (
  cli_key TEXT NOT NULL,
  provider_id INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(cli_key, provider_id),
  FOREIGN KEY(provider_id) REFERENCES providers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_default_route_providers_cli_sort_order
  ON default_route_providers(cli_key, sort_order);
CREATE INDEX IF NOT EXISTS idx_default_route_providers_provider_id
  ON default_route_providers(provider_id);
"#,
    )
    .map_err(|e| format!("failed to ensure provider route order tables: {e}"))?;

    let providers_table_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers')",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|e| format!("failed to inspect providers table: {e}"))?
        != 0;

    if !providers_table_exists {
        return Ok(());
    }

    let now = now_unix_seconds();
    conn.execute(
        r#"
INSERT OR IGNORE INTO provider_pool_order(
  cli_key,
  provider_id,
  sort_order,
  created_at,
  updated_at
)
SELECT
  cli_key,
  id,
  sort_order,
  ?1,
  ?1
FROM providers
ORDER BY cli_key ASC, sort_order ASC, id DESC
"#,
        [now],
    )
    .map_err(|e| format!("failed to ensure provider_pool_order rows: {e}"))?;

    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_route_session_reuse_priorities (from v41_to_v42.rs)
// ---------------------------------------------------------------------------
fn ensure_route_session_reuse_priorities(conn: &Connection) -> Result<(), String> {
    for table in ["default_route_providers", "sort_mode_providers"] {
        let table_exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                [table],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| format!("failed to inspect {table} table: {error}"))?
            != 0;

        if table_exists && !column_exists(conn, table, "session_reuse_priority")? {
            let add_column_sql = format!(
                "ALTER TABLE {table} ADD COLUMN session_reuse_priority INTEGER NOT NULL DEFAULT 0 \
                 CHECK(session_reuse_priority BETWEEN 0 AND {MAX_SESSION_REUSE_PRIORITY});"
            );
            conn.execute_batch(&add_column_sql).map_err(|error| {
                format!(
                    "failed to ensure {table}.session_reuse_priority (maximum {MAX_SESSION_REUSE_PRIORITY}): {error}"
                )
            })?;
        }
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_usage_indexes (from v29_to_v30_usage_indexes.rs)
// ---------------------------------------------------------------------------
fn ensure_usage_indexes(conn: &mut Connection) -> Result<(), String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("failed to start sqlite transaction: {e}"))?;

    let has_request_logs: bool = tx
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'request_logs' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_request_logs {
        tx.commit()
            .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
        return Ok(());
    }

    // Index 1: Composite index for usage stats summary queries (usage_stats/summary.rs:44-113)
    // Optimizes WHERE cli_key = ? AND created_at >= ? AND created_at < ? AND excluded_from_stats = 0
    tx.execute_batch(
        r#"
CREATE INDEX IF NOT EXISTS idx_request_logs_cli_created_at_excluded
  ON request_logs(cli_key, created_at, excluded_from_stats);
"#,
    )
    .map_err(|e| format!("failed to create idx_request_logs_cli_created_at_excluded: {e}"))?;

    // Index 2: Partial index for provider cost queries (provider_limits.rs)
    // Optimizes queries on successful requests with valid cost data
    tx.execute_batch(
        r#"
CREATE INDEX IF NOT EXISTS idx_request_logs_provider_success_cost
  ON request_logs(final_provider_id, created_at)
  WHERE status >= 200 AND status < 300
    AND error_code IS NULL
    AND cost_usd_femto IS NOT NULL
    AND excluded_from_stats = 0;
"#,
    )
    .map_err(|e| format!("failed to create idx_request_logs_provider_success_cost: {e}"))?;

    // Index 3: Request log pages sort by created_at_ms DESC, id DESC. Keep
    // path in the key for Claude's visible `/v1/messages` filter.
    tx.execute_batch(
        r#"
CREATE INDEX IF NOT EXISTS idx_request_logs_cli_path_created_at_ms_id
  ON request_logs(cli_key, path, created_at_ms DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_request_logs_cli_created_at_ms_id
  ON request_logs(cli_key, created_at_ms DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_request_logs_visible_created_at_ms_id
  ON request_logs(created_at_ms DESC, id DESC)
  WHERE cli_key != 'claude' OR path = '/v1/messages';

CREATE INDEX IF NOT EXISTS idx_request_logs_cli_id
  ON request_logs(cli_key, id);
"#,
    )
    .map_err(|e| format!("failed to create request log list indexes: {e}"))?;

    tx.commit()
        .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_tags (from ensure_provider_tags.rs)
// ---------------------------------------------------------------------------

fn ensure_provider_tags(conn: &mut Connection) -> Result<(), String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("failed to start sqlite transaction: {e}"))?;

    let has_providers_table: bool = tx
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_providers_table {
        tx.commit()
            .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
        return Ok(());
    }

    let mut existing: std::collections::HashSet<String> = std::collections::HashSet::new();
    {
        let mut stmt = tx
            .prepare("PRAGMA table_info(providers)")
            .map_err(|e| format!("failed to prepare providers table_info query: {e}"))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| format!("failed to query providers table_info: {e}"))?;

        while let Some(row) = rows
            .next()
            .map_err(|e| format!("failed to read providers table_info row: {e}"))?
        {
            let name: String = row
                .get(1)
                .map_err(|e| format!("failed to read providers column name: {e}"))?;
            existing.insert(name);
        }
    }

    if !existing.contains("tags_json") {
        tx.execute_batch("ALTER TABLE providers ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';")
            .map_err(|e| format!("failed to ensure providers tags_json column: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("failed to commit sqlite transaction: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_note
// ---------------------------------------------------------------------------

fn ensure_provider_note(conn: &mut Connection) -> Result<(), String> {
    let has_providers_table: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_providers_table {
        return Ok(());
    }

    if !column_exists(conn, "providers", "note")? {
        conn.execute_batch("ALTER TABLE providers ADD COLUMN note TEXT NOT NULL DEFAULT '';")
            .map_err(|e| format!("failed to ensure providers note column: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_source_provider_id (CX2CC translation provider)
// ---------------------------------------------------------------------------

pub(super) fn ensure_provider_bridge_columns(conn: &Connection) -> Result<(), String> {
    ensure_provider_source_provider_id(conn)?;
    ensure_provider_bridge_type(conn)?;
    Ok(())
}

fn ensure_provider_source_provider_id(conn: &Connection) -> Result<(), String> {
    let has_providers_table = table_exists(conn, "providers")?;

    if !has_providers_table {
        return Ok(());
    }

    if !column_exists(conn, "providers", "source_provider_id")? {
        conn.execute_batch(
            "ALTER TABLE providers ADD COLUMN source_provider_id INTEGER DEFAULT NULL REFERENCES providers(id) ON DELETE SET NULL;",
        )
        .map_err(|e| format!("failed to ensure providers source_provider_id column: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_bridge_type (protocol bridge type identifier)
// ---------------------------------------------------------------------------

fn ensure_provider_bridge_type(conn: &Connection) -> Result<(), String> {
    let has_providers_table = table_exists(conn, "providers")?;

    if !has_providers_table {
        return Ok(());
    }

    if !column_exists(conn, "providers", "bridge_type")? {
        conn.execute_batch("ALTER TABLE providers ADD COLUMN bridge_type TEXT DEFAULT NULL;")
            .map_err(|e| format!("failed to ensure providers bridge_type column: {e}"))?;

        // Back-fill existing CX2CC providers.
        conn.execute_batch(
            "UPDATE providers SET bridge_type = 'cx2cc' WHERE source_provider_id IS NOT NULL AND bridge_type IS NULL;",
        )
        .map_err(|e| format!("failed to back-fill bridge_type for cx2cc providers: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_stream_idle_timeout
// ---------------------------------------------------------------------------

fn ensure_provider_stream_idle_timeout(conn: &mut Connection) -> Result<(), String> {
    let has_providers_table: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_providers_table {
        return Ok(());
    }

    if !column_exists(conn, "providers", "stream_idle_timeout_seconds")? {
        conn.execute_batch(
            "ALTER TABLE providers ADD COLUMN stream_idle_timeout_seconds INTEGER DEFAULT NULL;",
        )
        .map_err(|e| format!("failed to ensure providers.stream_idle_timeout_seconds: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_custom_headers
// ---------------------------------------------------------------------------

fn ensure_provider_custom_headers(conn: &mut Connection) -> Result<(), String> {
    let has_providers_table = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);
    if has_providers_table && !column_exists(conn, "providers", "custom_headers_json")? {
        conn.execute_batch(
            "ALTER TABLE providers ADD COLUMN custom_headers_json TEXT NOT NULL DEFAULT '[]';",
        )
        .map_err(|e| format!("failed to ensure providers.custom_headers_json: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_availability_test_model
// ---------------------------------------------------------------------------

fn ensure_provider_availability_test_model(conn: &mut Connection) -> Result<(), String> {
    let has_providers_table: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_providers_table {
        return Ok(());
    }

    if !column_exists(conn, "providers", "availability_test_model")? {
        conn.execute_batch(
            "ALTER TABLE providers ADD COLUMN availability_test_model TEXT DEFAULT NULL;",
        )
        .map_err(|e| format!("failed to ensure providers.availability_test_model: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_provider_upstream_retry_policy
// ---------------------------------------------------------------------------
fn ensure_provider_upstream_retry_policy(conn: &mut Connection) -> Result<(), String> {
    let providers_table_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='providers')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("failed to check providers table: {e}"))?;
    if !providers_table_exists {
        return Ok(());
    }

    if !column_exists(conn, "providers", "upstream_retry_policy_json")? {
        conn.execute(
            "ALTER TABLE providers ADD COLUMN upstream_retry_policy_json TEXT DEFAULT NULL;",
            [],
        )
        .map_err(|e| format!("failed to ensure providers.upstream_retry_policy_json: {e}"))?;
    }

    Ok(())
}

fn ensure_provider_model_routing_policy(conn: &mut Connection) -> Result<(), String> {
    let providers_table_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='providers')",
            [],
            |row| row.get(0),
        )
        .map_err(|error| format!("failed to check providers table: {error}"))?;
    if !providers_table_exists {
        return Ok(());
    }

    if !column_exists(conn, "providers", "model_routing_policy_json")? {
        conn.execute(
            "ALTER TABLE providers ADD COLUMN model_routing_policy_json TEXT DEFAULT NULL;",
            [],
        )
        .map_err(|error| {
            format!("failed to ensure providers.model_routing_policy_json: {error}")
        })?;
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_request_logs_extended_columns
// (provider_chain_json, error_details_json, request/stream timing, activity fields)
// ---------------------------------------------------------------------------

fn ensure_request_logs_extended_columns(conn: &mut Connection) -> Result<(), String> {
    let has_request_logs: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'request_logs' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("failed to query sqlite_master: {e}"))?
        .unwrap_or(false);

    if !has_request_logs {
        return Ok(());
    }

    if !column_exists(conn, "request_logs", "provider_chain_json")? {
        conn.execute_batch("ALTER TABLE request_logs ADD COLUMN provider_chain_json TEXT;")
            .map_err(|e| format!("failed to ensure request_logs.provider_chain_json: {e}"))?;
    }

    if !column_exists(conn, "request_logs", "error_details_json")? {
        conn.execute_batch("ALTER TABLE request_logs ADD COLUMN error_details_json TEXT;")
            .map_err(|e| format!("failed to ensure request_logs.error_details_json: {e}"))?;
    }

    if !column_exists(conn, "request_logs", "visible_ttfb_ms")? {
        conn.execute_batch("ALTER TABLE request_logs ADD COLUMN visible_ttfb_ms INTEGER;")
            .map_err(|e| format!("failed to ensure request_logs.visible_ttfb_ms: {e}"))?;
    }

    if !column_exists(conn, "request_logs", "last_activity_ms")? {
        conn.execute_batch("ALTER TABLE request_logs ADD COLUMN last_activity_ms INTEGER;")
            .map_err(|e| format!("failed to ensure request_logs.last_activity_ms: {e}"))?;
    }

    if !column_exists(conn, "request_logs", "activity_details_json")? {
        conn.execute_batch("ALTER TABLE request_logs ADD COLUMN activity_details_json TEXT;")
            .map_err(|e| format!("failed to ensure request_logs.activity_details_json: {e}"))?;
    }

    super::v47_to_v48::ensure_request_log_stream_timing_columns(conn)?;
    super::v48_to_v49::ensure_request_log_final_attempt_timing_columns(conn)?;
    super::v55_to_v56::ensure_request_log_telemetry_column(conn)?;
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_request_logs_unresolved_pending
         ON request_logs(trace_id) WHERE status IS NULL AND error_code IS NULL;",
    )
    .map_err(|error| format!("failed to ensure unresolved request log index: {error}"))?;

    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_usage_ledger
// ---------------------------------------------------------------------------

fn ensure_usage_ledger(conn: &mut Connection) -> Result<(), String> {
    let ledger_existed = table_exists(conn, "usage_ledger")?;
    let state_table_existed = table_exists(conn, "usage_ledger_backfill_state")?;
    let state_row_existed = if state_table_existed {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM usage_ledger_backfill_state WHERE id = 1)",
            [],
            |row| row.get::<_, bool>(0),
        )
        .map_err(|error| format!("failed to inspect usage ledger backfill state: {error}"))?
    } else {
        false
    };

    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start usage ledger ensure transaction: {error}"))?;
    super::v42_to_v43::create_usage_ledger_schema(&tx)?;
    super::v47_to_v48::ensure_usage_ledger_stream_timing_columns(&tx)?;
    super::v48_to_v49::ensure_usage_ledger_final_attempt_timing_columns(&tx)?;
    if !column_exists(&tx, "usage_ledger", "oauth_cost_source_provider_id")? {
        tx.execute_batch(
            "ALTER TABLE usage_ledger ADD COLUMN oauth_cost_source_provider_id INTEGER;",
        )
        .map_err(|e| format!("failed to add usage ledger OAuth attribution: {e}"))?;
    }
    tx.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_usage_ledger_oauth_cost_source_created_ms
         ON usage_ledger(oauth_cost_source_provider_id, created_at_ms)
         WHERE oauth_cost_source_provider_id IS NOT NULL;",
    )
    .map_err(|e| format!("failed to index usage ledger OAuth attribution: {e}"))?;

    if !ledger_existed || !state_row_existed {
        let target_request_log_id: i64 = tx
            .query_row("SELECT COALESCE(MAX(id), 0) FROM request_logs", [], |row| {
                row.get(0)
            })
            .map_err(|error| {
                format!("failed to capture usage ledger ensure high-water mark: {error}")
            })?;
        let now = now_unix_seconds();
        let status = if target_request_log_id == 0 {
            super::v42_to_v43::USAGE_LEDGER_STATUS_COMPLETE
        } else {
            super::v42_to_v43::USAGE_LEDGER_STATUS_INCOMPLETE
        };
        let completed_at = (target_request_log_id == 0).then_some(now);

        tx.execute(
            r#"
INSERT INTO usage_ledger_backfill_state(
  id,
  status,
  target_request_log_id,
  last_request_log_id,
  completed_at,
  updated_at
) VALUES (1, ?1, ?2, 0, ?3, ?4)
ON CONFLICT(id) DO UPDATE SET
  status = excluded.status,
  target_request_log_id = excluded.target_request_log_id,
  last_request_log_id = 0,
  completed_at = excluded.completed_at,
  updated_at = excluded.updated_at
"#,
            params![status, target_request_log_id, completed_at, now],
        )
        .map_err(|error| format!("failed to repair usage ledger backfill state: {error}"))?;
    }

    if !schema_sql_matches(
        &tx,
        "view",
        "usage_events",
        super::v42_to_v43::USAGE_EVENTS_VIEW_SQL,
    )? {
        super::v42_to_v43::refresh_usage_events_view(&tx)?;
    }
    tx.commit()
        .map_err(|error| format!("failed to commit usage ledger ensure transaction: {error}"))?;
    Ok(())
}

fn schema_sql_matches(
    conn: &Connection,
    kind: &str,
    name: &str,
    expected: &str,
) -> Result<bool, String> {
    let actual: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = ?1 AND name = ?2",
            params![kind, name],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("failed to inspect {kind} {name}: {error}"))?;
    Ok(actual.is_some_and(|sql| {
        sql.trim().trim_end_matches(';') == expected.trim().trim_end_matches(';')
    }))
}

fn ensure_usage_provider_daily_rollups(conn: &mut Connection) -> Result<(), String> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start Provider daily rollup ensure: {error}"))?;
    let mut projection_schema_incomplete = tx
        .query_row(
            r#"
SELECT
  (SELECT COUNT(*)
   FROM sqlite_master
   WHERE type = 'table'
     AND name IN (
       'usage_provider_daily_rollup_days',
       'usage_provider_daily_rollups',
       'usage_provider_daily_rollup_backfill_state'
     )) != 3
"#,
            [],
            |row| row.get::<_, bool>(0),
        )
        .map_err(|error| format!("failed to inspect Provider daily rollup schema: {error}"))?;
    for (name, sql) in super::v46_to_v47::PROVIDER_DAILY_ROLLUP_TRIGGERS {
        projection_schema_incomplete |= !schema_sql_matches(&tx, "trigger", name, sql)?;
    }
    super::v46_to_v47::create_provider_daily_rollup_tables(&tx)?;
    if projection_schema_incomplete {
        super::v46_to_v47::recreate_provider_daily_rollup_triggers(&tx)?;
    }
    let tps_sum_column_added =
        super::v51_to_v52::ensure_usage_provider_daily_rollup_tps_sum_column(&tx)?;
    if projection_schema_incomplete || tps_sum_column_added {
        super::v51_to_v52::reset_provider_daily_rollup_projection(&tx)?;
        if projection_schema_incomplete {
            tx.execute("DELETE FROM usage_provider_daily_rollup_days", [])
                .map_err(|error| format!("failed to reset Provider daily rollup days: {error}"))?;
        }
    }
    tx.commit()
        .map_err(|error| format!("failed to commit Provider daily rollup ensure: {error}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ensure_plugins_table
// ---------------------------------------------------------------------------

fn ensure_plugins_table(conn: &Connection) -> crate::shared::error::AppResult<()> {
    // Provider extension values reference this table, including built-in account usage.
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS plugins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  current_version TEXT,
  install_source TEXT NOT NULL,
  status TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  granted_permissions_json TEXT NOT NULL DEFAULT '[]',
  last_error TEXT,
  installed_dir TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
"#,
    )
    .map_err(|e| format!("failed to ensure plugins table: {e}"))?;

    Ok(())
}

// ---------------------------------------------------------------------------
// Shared helper
// ---------------------------------------------------------------------------

pub(super) fn column_exists(
    conn: &Connection,
    table: &str,
    column: &str,
) -> crate::shared::error::AppResult<bool> {
    let sql = format!("PRAGMA table_info({table})");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("failed to prepare {sql}: {e}"))?;
    let mut rows = stmt
        .query([])
        .map_err(|e| format!("failed to query {sql}: {e}"))?;
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("failed to read table_info row: {e}"))?
    {
        let name: String = row
            .get(1)
            .map_err(|e| format!("failed to read column name from table_info: {e}"))?;
        if name == column {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(super) fn table_exists(conn: &Connection, table: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        [table],
        |row| row.get(0),
    )
    .map_err(|error| format!("failed to inspect table {table}: {error}"))
}
