//! Usage: SQLite migration v63->v64 - provider upstream HTTP protocol and request compression.

use rusqlite::{Connection, Transaction};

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

fn ensure_columns(tx: &Transaction<'_>) -> crate::shared::error::AppResult<()> {
    ensure_column(
        tx,
        "providers",
        "upstream_http_protocol",
        "ALTER TABLE providers ADD COLUMN upstream_http_protocol TEXT NOT NULL DEFAULT 'auto' CHECK (upstream_http_protocol IN ('auto', 'http1_only'));",
    )?;
    ensure_column(
        tx,
        "providers",
        "upstream_request_compression",
        "ALTER TABLE providers ADD COLUMN upstream_request_compression TEXT NOT NULL DEFAULT 'none' CHECK (upstream_request_compression IN ('none', 'gzip', 'zstd'));",
    )?;
    Ok(())
}

pub(super) fn ensure_v64_columns(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v64 ensure transaction: {error}"))?;
    ensure_columns(&tx)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v64 ensure transaction: {error}"))?;
    Ok(())
}

pub(super) fn migrate_v63_to_v64(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v63->v64 transaction: {error}"))?;
    ensure_columns(&tx)?;
    super::set_user_version(&tx, 64)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v63->v64 migration: {error}"))?;
    Ok(())
}
