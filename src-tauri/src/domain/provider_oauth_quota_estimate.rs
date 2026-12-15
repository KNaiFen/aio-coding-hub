//! Local estimates calibrated against consecutive upstream samples of one window.

use crate::shared::error::{db_err, AppResult};
use rusqlite::{params, Connection};

#[derive(Debug, Clone, Copy, serde::Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum OAuthQuotaEstimateStatus {
    Sampling,
    Partial,
    Estimated,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct OAuthQuotaEstimate {
    pub status: OAuthQuotaEstimateStatus,
    pub used_percent: Option<f64>,
    pub remaining_percent: Option<f64>,
    pub window_end: i64,
    pub sample_count: i64,
    pub unpriced_count: i64,
}

#[derive(Debug, Clone, Default, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthQuotaEstimates {
    pub short: Option<OAuthQuotaEstimate>,
    pub weekly: Option<OAuthQuotaEstimate>,
}

#[derive(Debug, Clone, Copy, Default)]
pub(super) struct QuotaWindow {
    pub remaining: Option<f64>,
    pub reset_at: Option<i64>,
    pub duration: Option<i64>,
    pub start_ms: Option<i64>,
    pub baseline_remaining: Option<f64>,
}

impl QuotaWindow {
    pub(super) fn advance_sample(&mut self, previous: Self, start_ms: i64) {
        let Some((remaining, (end, duration))) =
            self.remaining.zip(self.reset_at.zip(self.duration))
        else {
            return;
        };
        if end.saturating_mul(1_000) <= start_ms
            || end.saturating_sub(duration).saturating_mul(1_000) > start_ms
        {
            return;
        }
        if previous.reset_at == self.reset_at
            && previous.duration == self.duration
            && previous.remaining.is_some_and(|last| remaining <= last)
            && previous.start_ms.is_some()
        {
            self.start_ms = previous.start_ms;
            self.baseline_remaining = previous.baseline_remaining;
        } else {
            self.start_ms = Some(start_ms);
            self.baseline_remaining = Some(remaining);
        }
    }
}

pub(super) fn estimate_window(
    conn: &Connection,
    provider_id: i64,
    window: QuotaWindow,
    sample_at_ms: i64,
    now_ms: i64,
) -> AppResult<Option<OAuthQuotaEstimate>> {
    let Some((at, end)) = window.start_ms.zip(window.reset_at) else {
        return Ok(None);
    };
    if end.saturating_mul(1_000) <= now_ms {
        return Ok(None);
    }
    let Some((remaining, baseline_remaining)) = window.remaining.zip(window.baseline_remaining)
    else {
        return Ok(None);
    };
    // The request start time is millisecond precision. The latest upstream
    // sample owns the inclusive prefix; only later starts can advance it.
    let (calibration_cost, newer_cost, sample_count, unpriced_count): (f64, f64, i64, i64) = conn
        .query_row(
            "SELECT
                TOTAL(CASE WHEN created_at_ms <= ?3 AND cost_usd_femto >= 0 THEN cost_usd_femto END),
                TOTAL(CASE WHEN created_at_ms > ?3 AND cost_usd_femto >= 0 THEN cost_usd_femto END),
                COUNT(*),
                COUNT(CASE WHEN cost_usd_femto IS NULL OR cost_usd_femto < 0 THEN 1 END)
             FROM usage_ledger
             WHERE oauth_cost_source_provider_id = ?1 AND created_at_ms >= ?2
               AND created_at_ms <= ?4 AND excluded_from_stats = 0
               AND status >= 200 AND status < 300 AND error_present = 0",
            params![provider_id, at, sample_at_ms, now_ms],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .map_err(|e| db_err!("failed to read OAuth quota estimate costs: {e}"))?;
    let observed_delta = baseline_remaining - remaining;
    let estimate = (calibration_cost > 0.0 && observed_delta > 0.0)
        .then(|| (remaining - newer_cost / calibration_cost * observed_delta).clamp(0.0, 100.0));
    let status = match estimate {
        None => OAuthQuotaEstimateStatus::Sampling,
        Some(_) if unpriced_count > 0 => OAuthQuotaEstimateStatus::Partial,
        Some(_) => OAuthQuotaEstimateStatus::Estimated,
    };
    Ok(Some(OAuthQuotaEstimate {
        status,
        used_percent: estimate.map(|remaining| 100.0 - remaining),
        remaining_percent: estimate,
        window_end: end,
        sample_count,
        unpriced_count,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimate_uses_millisecond_boundaries_and_transport_attribution() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE usage_ledger (
              oauth_cost_source_provider_id INTEGER, final_provider_id INTEGER,
              created_at_ms INTEGER, cost_usd_femto INTEGER,
              excluded_from_stats INTEGER, status INTEGER, error_present INTEGER
             );
             INSERT INTO usage_ledger VALUES
              (1, 5, 1000, 100, 0, 200, 0),
              (1, 5, 1001, 10, 0, 200, 0),
              (1, 6, 2000, 10, 0, 200, 0),
              (1, 1, 2001,  5, 0, 200, 0),
              (1, 6, 2500,  5, 0, 200, 0),
              (1, 1, 2500, NULL, 0, 200, 0),
              (1, 1, 2500, 100, 1, 200, 0),
              (1, 1, 2500, 100, 0, 500, 0),
              (1, 1, 2500, 100, 0, 200, 1),
              (1, 1, 2501, 100, 0, 200, 0),
              (8, 1, 2500, 100, 0, 200, 0),
              (NULL, 1, 2500, 100, 0, 200, 0);",
        )
        .unwrap();
        let window = QuotaWindow {
            remaining: Some(80.0),
            reset_at: Some(3_600),
            duration: Some(3_600),
            start_ms: Some(1_001),
            baseline_remaining: Some(100.0),
        };
        let estimate = estimate_window(&conn, 1, window, 2_000, 2_500)
            .unwrap()
            .unwrap();
        assert_eq!(estimate.used_percent, Some(30.0));
        assert_eq!(estimate.remaining_percent, Some(70.0));
        assert_eq!((estimate.sample_count, estimate.unpriced_count), (5, 1));
        assert!(matches!(estimate.status, OAuthQuotaEstimateStatus::Partial));
        assert!(estimate_window(&conn, 1, window, 2_000, 3_600_000)
            .unwrap()
            .is_none());
    }
}
