//! Usage: SQLite migration v59->v60 - IQ-test limits, observability and protected history.

use crate::domain::iq_test::presets::{seed_builtin_cases, BuiltinCaseSchema};
use rusqlite::{Connection, OptionalExtension};

const CASE_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS iq_test_cases (
  case_uuid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  case_kind TEXT NOT NULL CHECK(case_kind IN ('text', 'visual_html')),
  prompt TEXT NOT NULL,
  eval_mode TEXT NOT NULL CHECK(eval_mode IN ('exact', 'keyword_regex', 'llm_judge', 'hybrid')),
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

const HISTORY_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS provider_iq_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL UNIQUE,
  trigger_source TEXT NOT NULL CHECK(trigger_source IN ('scheduled', 'manual', 'abnormal_retry')),
  started_at_ms INTEGER NOT NULL,
  finished_at_ms INTEGER NOT NULL,
  tested_model TEXT,
  overall_verdict TEXT NOT NULL CHECK(overall_verdict IN ('pass', 'degraded', 'fail', 'truncated', 'review', 'judge_error', 'transport_error')),
  overall_score INTEGER CHECK(overall_score IS NULL OR overall_score BETWEEN 0 AND 100),
  summary TEXT NOT NULL DEFAULT '',
  case_results_json TEXT NOT NULL DEFAULT '[]',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  is_protected INTEGER NOT NULL DEFAULT 0 CHECK(is_protected IN (0, 1)),
  run_conditions_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS provider_iq_artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES provider_iq_runs(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  case_uuid TEXT NOT NULL,
  case_name TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  artifact_kind TEXT NOT NULL CHECK(artifact_kind IN ('html', 'svg')),
  content_text TEXT NOT NULL,
  preview_frame_png_base64 TEXT,
  judge_mode TEXT NOT NULL CHECK(judge_mode IN ('visual', 'source', 'source_fallback', 'none')),
  judge_verdict TEXT NOT NULL CHECK(judge_verdict IN ('pass', 'degraded', 'fail', 'truncated', 'review', 'judge_error')),
  judge_score INTEGER CHECK(judge_score IS NULL OR judge_score BETWEEN 0 AND 100),
  judge_reason TEXT NOT NULL DEFAULT '',
  runtime_errors_json TEXT NOT NULL DEFAULT '[]',
  is_protected INTEGER NOT NULL DEFAULT 0 CHECK(is_protected IN (0, 1))
);
CREATE TABLE IF NOT EXISTS provider_iq_quarantine (
  provider_id INTEGER PRIMARY KEY REFERENCES providers(id) ON DELETE CASCADE,
  quarantined_at_unix INTEGER NOT NULL,
  expires_at_unix INTEGER,
  trigger_run_id INTEGER REFERENCES provider_iq_runs(id) ON DELETE SET NULL,
  trigger_verdict TEXT NOT NULL CHECK(trigger_verdict IN ('degraded', 'fail')),
  trigger_summary TEXT NOT NULL DEFAULT '',
  consecutive_abnormal_count INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
"#;

fn create_iq_test_schema_v60(conn: &Connection) -> crate::shared::error::AppResult<()> {
    conn.execute_batch(CASE_SCHEMA)
        .and_then(|()| conn.execute_batch(HISTORY_SCHEMA))
        .map_err(|error| format!("failed to ensure v60 IQ-test tables: {error}"))?;
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS iq_global_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  default_judge_provider_uuid TEXT,
  default_judge_model TEXT,
  retention_days INTEGER NOT NULL DEFAULT 7 CHECK(retention_days BETWEEN 1 AND 90),
  max_artifacts_per_provider INTEGER NOT NULL DEFAULT 30 CHECK(max_artifacts_per_provider BETWEEN 5 AND 200),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_iq_configs (
  provider_id INTEGER PRIMARY KEY REFERENCES providers(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0, 1)),
  normal_interval_minutes INTEGER NOT NULL DEFAULT 60 CHECK(normal_interval_minutes BETWEEN 5 AND 1440),
  abnormal_interval_minutes INTEGER NOT NULL DEFAULT 10 CHECK(abnormal_interval_minutes BETWEEN 1 AND 1440),
  test_model TEXT,
  suite_mode TEXT NOT NULL DEFAULT 'all' CHECK(suite_mode IN ('all', 'round_robin')),
  case_uuids_json TEXT NOT NULL DEFAULT '[]',
  round_robin_cursor INTEGER NOT NULL DEFAULT 0,
  judge_provider_uuid TEXT,
  judge_model TEXT,
  quarantine_enabled INTEGER NOT NULL DEFAULT 0 CHECK(quarantine_enabled IN (0, 1)),
  quarantine_trigger_level TEXT NOT NULL DEFAULT 'fail_only' CHECK(quarantine_trigger_level IN ('fail_only', 'degraded_or_fail')),
  quarantine_consecutive_failures INTEGER NOT NULL DEFAULT 1 CHECK(quarantine_consecutive_failures BETWEEN 1 AND 5),
  quarantine_max_duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK(quarantine_max_duration_minutes BETWEEN 0 AND 10080),
  daily_max_runs INTEGER NOT NULL DEFAULT 24 CHECK(daily_max_runs BETWEEN 0 AND 288),
  quiet_hours_start TEXT,
  quiet_hours_end TEXT,
  reasoning_effort TEXT,
  client_simulation_mode TEXT NOT NULL DEFAULT 'standard' CHECK(client_simulation_mode IN ('standard', 'match_cli')),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_iq_fingerprint_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  created_at_ms INTEGER NOT NULL,
  tested_model TEXT NOT NULL,
  predicted_model TEXT,
  confidence REAL,
  top_k_json TEXT NOT NULL DEFAULT '[]',
  samples_json TEXT NOT NULL DEFAULT '[]',
  bank_version TEXT NOT NULL DEFAULT '',
  bank_sha256 TEXT NOT NULL DEFAULT '',
  total_tokens INTEGER NOT NULL DEFAULT 0,
  is_protected INTEGER NOT NULL DEFAULT 0 CHECK(is_protected IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_provider_iq_runs_provider_time
  ON provider_iq_runs(provider_id, finished_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_provider_iq_runs_finished_at
  ON provider_iq_runs(finished_at_ms);
CREATE INDEX IF NOT EXISTS idx_provider_iq_artifacts_provider_time
  ON provider_iq_artifacts(provider_id, created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_provider_iq_fp_provider_time
  ON provider_iq_fingerprint_runs(provider_id, created_at_ms DESC);
"#,
    )
    .map_err(|error| format!("failed to ensure v60 IQ-test schema: {error}"))?;
    Ok(())
}

pub(super) fn ensure_iq_test_schema(conn: &Connection) -> crate::shared::error::AppResult<()> {
    create_iq_test_schema_v60(conn)?;
    seed_builtin_cases(conn, BuiltinCaseSchema::V60)
}

fn ensure_config_columns(conn: &Connection) -> crate::shared::error::AppResult<()> {
    for (name, ddl) in [
        ("daily_max_runs", "ALTER TABLE provider_iq_configs ADD COLUMN daily_max_runs INTEGER NOT NULL DEFAULT 24 CHECK(daily_max_runs BETWEEN 0 AND 288)"),
        ("quiet_hours_start", "ALTER TABLE provider_iq_configs ADD COLUMN quiet_hours_start TEXT"),
        ("quiet_hours_end", "ALTER TABLE provider_iq_configs ADD COLUMN quiet_hours_end TEXT"),
        ("reasoning_effort", "ALTER TABLE provider_iq_configs ADD COLUMN reasoning_effort TEXT"),
        ("client_simulation_mode", "ALTER TABLE provider_iq_configs ADD COLUMN client_simulation_mode TEXT NOT NULL DEFAULT 'standard' CHECK(client_simulation_mode IN ('standard', 'match_cli'))"),
    ] {
        if !super::ensure::column_exists(conn, "provider_iq_configs", name)? {
            conn.execute_batch(ddl).map_err(|error| format!("failed to add provider_iq_configs.{name}: {error}"))?;
        }
    }
    Ok(())
}

fn rebuild_cases(conn: &Connection) -> crate::shared::error::AppResult<()> {
    let existing_schema: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'iq_test_cases'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("failed to inspect IQ-test cases schema: {error}"))?;
    if existing_schema
        .as_deref()
        .is_some_and(|sql| sql.contains("'fingerprint'"))
    {
        return Ok(());
    }
    conn.execute_batch(&CASE_SCHEMA.replace("iq_test_cases", "iq_test_cases_new"))
        .map_err(|error| format!("failed to create v60 IQ-test cases: {error}"))?;
    conn.execute_batch(
        r#"
INSERT INTO iq_test_cases_new SELECT * FROM iq_test_cases;
DROP TABLE iq_test_cases;
ALTER TABLE iq_test_cases_new RENAME TO iq_test_cases;
"#,
    )
    .map_err(|error| format!("failed to rebuild IQ-test cases: {error}"))?;
    Ok(())
}

fn rebuild_history_group(conn: &Connection) -> crate::shared::error::AppResult<()> {
    // Redirect both child references to the replacement parent before copying any rows.
    let schema = HISTORY_SCHEMA
        .replace("provider_iq_runs", "provider_iq_runs_new")
        .replace("provider_iq_artifacts", "provider_iq_artifacts_new")
        .replace("provider_iq_quarantine", "provider_iq_quarantine_new");
    conn.execute_batch(&schema)
        .map_err(|error| format!("failed to create v60 IQ-test history tables: {error}"))?;
    conn.execute_batch(
        r#"
INSERT INTO provider_iq_runs_new(id, provider_id, trace_id, trigger_source, started_at_ms, finished_at_ms, tested_model, overall_verdict, overall_score, summary, case_results_json)
SELECT id, provider_id, trace_id, trigger_source, started_at_ms, finished_at_ms, tested_model, overall_verdict, overall_score, summary, case_results_json FROM provider_iq_runs;
INSERT INTO provider_iq_artifacts_new(id, run_id, provider_id, case_uuid, case_name, created_at_ms, artifact_kind, content_text, preview_frame_png_base64, judge_mode, judge_verdict, judge_score, judge_reason)
SELECT id, run_id, provider_id, case_uuid, case_name, created_at_ms, artifact_kind, content_text, preview_frame_png_base64, judge_mode, judge_verdict, judge_score, judge_reason FROM provider_iq_artifacts;
INSERT INTO provider_iq_quarantine_new(provider_id, quarantined_at_unix, expires_at_unix, trigger_run_id, trigger_verdict, trigger_summary, consecutive_abnormal_count, updated_at)
SELECT provider_id, quarantined_at_unix, expires_at_unix, trigger_run_id, trigger_verdict, trigger_summary, consecutive_abnormal_count, updated_at FROM provider_iq_quarantine;
DROP TABLE provider_iq_artifacts;
DROP TABLE provider_iq_quarantine;
DROP TABLE provider_iq_runs;
ALTER TABLE provider_iq_runs_new RENAME TO provider_iq_runs;
ALTER TABLE provider_iq_artifacts_new RENAME TO provider_iq_artifacts;
ALTER TABLE provider_iq_quarantine_new RENAME TO provider_iq_quarantine;
"#,
    )
    .map_err(|error| format!("failed to rebuild IQ-test history foreign-key group: {error}"))?;
    Ok(())
}

pub(super) fn migrate_v59_to_v60(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v59->v60 transaction: {error}"))?;
    rebuild_cases(&tx)?;
    ensure_config_columns(&tx)?;
    rebuild_history_group(&tx)?;
    ensure_iq_test_schema(&tx)?;
    super::set_user_version(&tx, 60)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v59->v60 migration: {error}"))?;
    Ok(())
}
