use crate::db;
use crate::shared::error::db_err;
use chrono::{Duration, NaiveDate};
use rusqlite::{params, params_from_iter, Connection};

use super::filters::{
    build_optional_range_cli_provider_filters, sql_exclude_cx2cc_gateway_bridge_clause,
};
use super::input::{normalize_day, normalize_day_start_hour, normalize_provider_id_filter};
use super::tokens::{sql_effective_input_tokens_expr, sql_effective_total_tokens_expr};
use super::types::UsageDayHourRow;
use super::{normalize_cli_filter, UsageDayDetailParams, UsageDayDetailV1};

fn local_start_ts(conn: &Connection, day: &str, day_start_hour: i64) -> Result<i64, String> {
    let time = format!("{day_start_hour:02}:00:00");
    let ts = conn
        .query_row(
            "SELECT CAST(strftime('%s', ?1 || ' ' || ?2, 'utc') AS INTEGER)",
            params![day, time],
            |row| row.get::<_, Option<i64>>(0),
        )
        .map_err(|e| db_err!("failed to compute local day start ts: {e}"))?
        .ok_or_else(|| format!("SEC_INVALID_INPUT: invalid day={day}"))?;
    Ok(ts)
}

fn local_day_bounds(
    conn: &Connection,
    day: &str,
    day_start_hour: i64,
) -> Result<(String, i64, i64), String> {
    let normalized = normalize_day(day)?;
    let date = NaiveDate::parse_from_str(&normalized, "%Y-%m-%d")
        .map_err(|_| format!("SEC_INVALID_INPUT: invalid day={normalized}"))?;
    let next_day = date
        .checked_add_signed(Duration::days(1))
        .ok_or_else(|| "SEC_INVALID_INPUT: day out of range".to_string())?
        .format("%Y-%m-%d")
        .to_string();
    let start_ts = local_start_ts(conn, &normalized, day_start_hour)?;
    let end_ts = local_start_ts(conn, &next_day, day_start_hour)?;
    if start_ts >= end_ts {
        return Err("SEC_INVALID_INPUT: invalid local day bounds".to_string());
    }
    Ok((normalized, start_ts, end_ts))
}

pub(super) fn day_detail_v1_with_conn(
    conn: &Connection,
    params: &UsageDayDetailParams,
) -> Result<UsageDayDetailV1, String> {
    let day_start_hour = normalize_day_start_hour(params.day_start_hour)?;
    let (day, start_ts, end_ts) = local_day_bounds(conn, &params.day, day_start_hour)?;
    let cli_key = normalize_cli_filter(params.cli_key.as_deref())?;
    let provider_id = normalize_provider_id_filter(params.provider_id)?;
    let (filters, values) = build_optional_range_cli_provider_filters(
        "created_at",
        "cli_key",
        "final_provider_id",
        Some(start_ts),
        Some(end_ts),
        cli_key,
        provider_id,
    );
    let cx2cc_filter = sql_exclude_cx2cc_gateway_bridge_clause(
        None,
        params.exclude_cx2cc_gateway_bridge.unwrap_or(false),
    );
    let effective_input = sql_effective_input_tokens_expr();
    let effective_total = sql_effective_total_tokens_expr();
    let sql = format!(
        r#"
SELECT
  CAST(strftime('%H', created_at, 'unixepoch', 'localtime') AS INTEGER) AS hour,
  COUNT(*) AS requests_total,
  SUM({effective_total}) AS total_tokens,
  SUM(({effective_input}) + COALESCE(output_tokens, 0)) AS io_total_tokens
FROM usage_events
WHERE excluded_from_stats = 0
{filters}
{cx2cc_filter}
GROUP BY hour
"#
    );
    let mut stmt = conn
        .prepare_cached(&sql)
        .map_err(|e| db_err!("failed to prepare usage day detail query: {e}"))?;
    let rows = stmt
        .query_map(params_from_iter(values), |row| {
            Ok(UsageDayHourRow {
                hour: row.get("hour")?,
                requests_total: row.get("requests_total")?,
                total_tokens: row.get("total_tokens")?,
                io_total_tokens: row.get("io_total_tokens")?,
            })
        })
        .map_err(|e| db_err!("failed to query usage day detail: {e}"))?;

    let mut hours: Vec<_> = (0..24)
        .map(|hour| UsageDayHourRow {
            hour,
            requests_total: 0,
            total_tokens: 0,
            io_total_tokens: 0,
        })
        .collect();
    for row in rows {
        let bucket = row.map_err(|e| db_err!("failed to read usage day detail row: {e}"))?;
        let hour = bucket.hour as usize;
        hours[hour] = bucket;
    }
    Ok(UsageDayDetailV1 { day, hours })
}

pub fn day_detail_v1(
    db: &db::Db,
    params: &UsageDayDetailParams,
) -> crate::shared::error::AppResult<UsageDayDetailV1> {
    let conn = db.open_connection()?;
    Ok(day_detail_v1_with_conn(&conn, params)?)
}
