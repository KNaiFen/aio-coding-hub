//! Usage: SQLite migration v60->v61 - model-fingerprint configuration and request source.

use crate::domain::iq_test::presets::{seed_builtin_cases, BuiltinCaseSchema};
use rusqlite::{Connection, OptionalExtension, Transaction};

const CASE_SCHEMA: &str = r#"
CREATE TABLE iq_test_cases_v61_new (
  case_uuid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  case_kind TEXT NOT NULL CHECK(case_kind IN ('text', 'visual_html', 'fingerprint')),
  prompt TEXT NOT NULL,
  eval_mode TEXT NOT NULL CHECK(eval_mode IN ('exact', 'keyword_regex', 'llm_judge', 'hybrid', 'fingerprint')),
  eval_config_json TEXT NOT NULL DEFAULT '{}',
  max_tokens INTEGER NOT NULL DEFAULT 1024 CHECK(max_tokens = 0 OR max_tokens BETWEEN 64 AND 65536),
  timeout_secs INTEGER NOT NULL DEFAULT 90 CHECK(timeout_secs BETWEEN 15 AND 300),
  temperature REAL,
  is_builtin INTEGER NOT NULL DEFAULT 0 CHECK(is_builtin IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
"#;

fn rebuild_cases(tx: &Transaction<'_>) -> crate::shared::error::AppResult<()> {
    tx.execute_batch(CASE_SCHEMA)
        .map_err(|error| format!("failed to create v61 IQ-test cases: {error}"))?;
    tx.execute_batch(
        r#"
INSERT INTO iq_test_cases_v61_new (
  case_uuid, name, description, case_kind, prompt, eval_mode, eval_config_json,
  max_tokens, timeout_secs, temperature, is_builtin, enabled, sort_order, created_at, updated_at
)
SELECT case_uuid, name, description, case_kind, prompt, eval_mode, eval_config_json,
  max_tokens, timeout_secs, temperature, is_builtin, enabled, sort_order, created_at, updated_at
FROM iq_test_cases;
DROP TABLE iq_test_cases;
ALTER TABLE iq_test_cases_v61_new RENAME TO iq_test_cases;
"#,
    )
    .map_err(|error| format!("failed to rebuild v61 IQ-test cases: {error}"))?;
    Ok(())
}

fn ensure_column(
    tx: &Transaction<'_>,
    table: &str,
    name: &str,
    ddl: &str,
) -> crate::shared::error::AppResult<()> {
    if !super::ensure::table_exists(tx, table)? {
        return Ok(());
    }
    if !super::ensure::column_exists(tx, table, name)? {
        tx.execute_batch(ddl)
            .map_err(|error| format!("failed to add {table}.{name}: {error}"))?;
    }
    Ok(())
}

fn ensure_columns_and_seed(tx: &Transaction<'_>) -> crate::shared::error::AppResult<()> {
    for (table, name, ddl) in [
        (
            "iq_global_settings",
            "fingerprint_auto_sync_enabled",
            "ALTER TABLE iq_global_settings ADD COLUMN fingerprint_auto_sync_enabled INTEGER NOT NULL DEFAULT 1 CHECK(fingerprint_auto_sync_enabled IN (0, 1));",
        ),
        (
            "iq_global_settings",
            "fingerprint_last_sync_check_at",
            "ALTER TABLE iq_global_settings ADD COLUMN fingerprint_last_sync_check_at INTEGER;",
        ),
        (
            "provider_iq_configs",
            "fingerprint_expected_target",
            "ALTER TABLE provider_iq_configs ADD COLUMN fingerprint_expected_target TEXT;",
        ),
        (
            "provider_iq_configs",
            "fingerprint_min_confidence",
            "ALTER TABLE provider_iq_configs ADD COLUMN fingerprint_min_confidence INTEGER NOT NULL DEFAULT 85 CHECK(fingerprint_min_confidence BETWEEN 50 AND 99);",
        ),
        (
            "request_logs",
            "internal_source",
            "ALTER TABLE request_logs ADD COLUMN internal_source TEXT;",
        ),
    ] {
        ensure_column(tx, table, name, ddl)?;
    }
    if super::ensure::table_exists(tx, "iq_test_cases")? {
        seed_builtin_cases(tx, BuiltinCaseSchema::V61)?;
    }
    Ok(())
}

pub(super) fn ensure_v61_columns(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v61 ensure transaction: {error}"))?;
    let case_schema: Option<String> = tx
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'iq_test_cases'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("failed to read IQ-test cases schema: {error}"))?;
    if case_schema
        .as_deref()
        .is_some_and(|sql| !sql.contains("'fingerprint'"))
    {
        rebuild_cases(&tx)?;
    }
    ensure_columns_and_seed(&tx)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v61 ensure transaction: {error}"))?;
    Ok(())
}

pub(super) fn migrate_v60_to_v61(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v60->v61 transaction: {error}"))?;
    rebuild_cases(&tx)?;
    ensure_columns_and_seed(&tx)?;
    super::set_user_version(&tx, 61)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v60->v61 migration: {error}"))?;
    Ok(())
}
