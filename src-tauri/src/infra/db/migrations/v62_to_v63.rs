//! Usage: SQLite migration v62->v63 - low-score visual reference anchor for IQ test cases.

use crate::domain::iq_test::presets::seed_builtin_pelican_low_reference_if_empty;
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
    force_seed_low_reference: bool,
) -> crate::shared::error::AppResult<()> {
    let added_low_reference_html = ensure_column(
        tx,
        "iq_test_cases",
        "low_reference_artifact_html",
        "ALTER TABLE iq_test_cases ADD COLUMN low_reference_artifact_html TEXT;",
    )?;
    ensure_column(
        tx,
        "iq_test_cases",
        "low_reference_score",
        "ALTER TABLE iq_test_cases ADD COLUMN low_reference_score INTEGER CHECK(low_reference_score IS NULL OR low_reference_score BETWEEN 0 AND 100);",
    )?;
    ensure_column(
        tx,
        "iq_test_cases",
        "low_reference_preview_frames_json",
        "ALTER TABLE iq_test_cases ADD COLUMN low_reference_preview_frames_json TEXT;",
    )?;

    if super::ensure::table_exists(tx, "iq_test_cases")?
        && (added_low_reference_html || force_seed_low_reference)
    {
        seed_builtin_pelican_low_reference_if_empty(tx)?;
    }

    Ok(())
}

pub(super) fn ensure_v63_columns(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v63 ensure transaction: {error}"))?;
    ensure_columns(&tx, false)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v63 ensure transaction: {error}"))?;
    Ok(())
}

pub(super) fn migrate_v62_to_v63(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v62->v63 transaction: {error}"))?;
    ensure_columns(&tx, true)?;
    super::set_user_version(&tx, 63)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v62->v63 migration: {error}"))?;
    Ok(())
}
