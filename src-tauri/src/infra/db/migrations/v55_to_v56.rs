//! Usage: SQLite migration v55->v56 - request timing and payload telemetry.

use rusqlite::Connection;

pub(super) fn ensure_request_log_telemetry_column(conn: &Connection) -> Result<(), String> {
    if !super::ensure::table_exists(conn, "request_logs")? {
        return Ok(());
    }
    if !super::ensure::column_exists(conn, "request_logs", "request_telemetry_json")? {
        conn.execute_batch(
            "ALTER TABLE request_logs ADD COLUMN request_telemetry_json TEXT DEFAULT NULL;",
        )
        .map_err(|error| format!("failed to add request_logs.request_telemetry_json: {error}"))?;
    }
    Ok(())
}

pub(super) fn migrate_v55_to_v56(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v55->v56 transaction: {error}"))?;
    ensure_request_log_telemetry_column(&tx)?;
    super::set_user_version(&tx, 56)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v55->v56 migration: {error}"))?;
    Ok(())
}
