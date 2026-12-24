//! Usage: SQLite migration v61->v62 - fingerprint concurrency and visual reference artifacts.

use crate::domain::iq_test::presets::{
    seed_builtin_pelican_reference_if_empty, upgrade_builtin_legacy_max_tokens,
};
use rusqlite::{Connection, Transaction};

fn ensure_column(
    tx: &Transaction<'_>,
    table: &str,
    name: &str,
    ddl: &str,
) -> crate::shared::error::AppResult<bool> {
    if !super::ensure::table_exists(tx, table)? {
        return Ok(false);
    }
    if !super::ensure::column_exists(tx, table, name)? {
        tx.execute_batch(ddl)
            .map_err(|error| format!("failed to add {table}.{name}: {error}"))?;
        return Ok(true);
    }
    Ok(false)
}

fn ensure_columns(
    tx: &Transaction<'_>,
    force_seed_reference: bool,
) -> crate::shared::error::AppResult<()> {
    ensure_column(
        tx,
        "iq_global_settings",
        "fingerprint_concurrency",
        "ALTER TABLE iq_global_settings ADD COLUMN fingerprint_concurrency INTEGER NOT NULL DEFAULT 3 CHECK(fingerprint_concurrency BETWEEN 1 AND 3);",
    )?;
    let added_reference_html = ensure_column(
        tx,
        "iq_test_cases",
        "reference_artifact_html",
        "ALTER TABLE iq_test_cases ADD COLUMN reference_artifact_html TEXT;",
    )?;
    ensure_column(
        tx,
        "iq_test_cases",
        "reference_score",
        "ALTER TABLE iq_test_cases ADD COLUMN reference_score INTEGER CHECK(reference_score IS NULL OR reference_score BETWEEN 0 AND 100);",
    )?;
    ensure_column(
        tx,
        "iq_test_cases",
        "reference_preview_frames_json",
        "ALTER TABLE iq_test_cases ADD COLUMN reference_preview_frames_json TEXT;",
    )?;
    ensure_column(
        tx,
        "iq_test_cases",
        "capture_frame_count",
        "ALTER TABLE iq_test_cases ADD COLUMN capture_frame_count INTEGER NOT NULL DEFAULT 6 CHECK(capture_frame_count IN (4, 6, 8));",
    )?;
    ensure_column(
        tx,
        "provider_iq_artifacts",
        "preview_sheet_base64",
        "ALTER TABLE provider_iq_artifacts ADD COLUMN preview_sheet_base64 TEXT;",
    )?;

    if super::ensure::table_exists(tx, "iq_test_cases")? {
        if added_reference_html || force_seed_reference {
            seed_builtin_pelican_reference_if_empty(tx)?;
        }
        upgrade_builtin_legacy_max_tokens(tx)?;
    }

    Ok(())
}

pub(super) fn ensure_v62_columns(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v62 ensure transaction: {error}"))?;
    ensure_columns(&tx, false)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v62 ensure transaction: {error}"))?;
    Ok(())
}

pub(super) fn migrate_v61_to_v62(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v61->v62 transaction: {error}"))?;
    ensure_columns(&tx, true)?;
    super::set_user_version(&tx, 62)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v61->v62 migration: {error}"))?;
    Ok(())
}
