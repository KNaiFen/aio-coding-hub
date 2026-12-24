//! Usage: SQLite migration v58->v59 - isolated provider IQ-test storage.

use crate::domain::iq_test::presets::{seed_builtin_cases, BuiltinCaseSchema};
use rusqlite::Connection;

pub(super) fn create_iq_test_schema(conn: &Connection) -> crate::shared::error::AppResult<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS iq_test_cases (
  case_uuid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  case_kind TEXT NOT NULL CHECK(case_kind IN ('text', 'visual_html')),
  prompt TEXT NOT NULL,
  eval_mode TEXT NOT NULL CHECK(eval_mode IN ('exact', 'keyword_regex', 'llm_judge', 'hybrid')),
  eval_config_json TEXT NOT NULL DEFAULT '{}',
  max_tokens INTEGER NOT NULL DEFAULT 1024 CHECK(max_tokens BETWEEN 64 AND 32768),
  timeout_secs INTEGER NOT NULL DEFAULT 90 CHECK(timeout_secs BETWEEN 15 AND 300),
  temperature REAL,
  is_builtin INTEGER NOT NULL DEFAULT 0 CHECK(is_builtin IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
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
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_iq_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL UNIQUE,
  trigger_source TEXT NOT NULL CHECK(trigger_source IN ('scheduled', 'manual', 'abnormal_retry')),
  started_at_ms INTEGER NOT NULL,
  finished_at_ms INTEGER NOT NULL,
  tested_model TEXT,
  overall_verdict TEXT NOT NULL CHECK(overall_verdict IN ('pass', 'degraded', 'fail', 'judge_error', 'transport_error')),
  overall_score INTEGER CHECK(overall_score IS NULL OR overall_score BETWEEN 0 AND 100),
  summary TEXT NOT NULL DEFAULT '',
  case_results_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_provider_iq_runs_provider_time
  ON provider_iq_runs(provider_id, finished_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_provider_iq_runs_finished_at
  ON provider_iq_runs(finished_at_ms);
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
  judge_verdict TEXT NOT NULL CHECK(judge_verdict IN ('pass', 'degraded', 'fail', 'judge_error')),
  judge_score INTEGER CHECK(judge_score IS NULL OR judge_score BETWEEN 0 AND 100),
  judge_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_provider_iq_artifacts_provider_time
  ON provider_iq_artifacts(provider_id, created_at_ms DESC);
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
"#,
    )
    .map_err(|error| format!("failed to ensure v59 IQ-test schema: {error}"))?;
    Ok(())
}

pub(super) fn ensure_iq_test_schema(conn: &Connection) -> crate::shared::error::AppResult<()> {
    create_iq_test_schema(conn)?;
    seed_builtin_cases(conn, BuiltinCaseSchema::V59)
}

pub(super) fn migrate_v58_to_v59(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v58->v59 transaction: {error}"))?;
    ensure_iq_test_schema(&tx)?;
    super::set_user_version(&tx, 59)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v58->v59 migration: {error}"))?;
    Ok(())
}
