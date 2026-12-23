use super::types::*;
use crate::shared::error::{db_err, AppError, AppResult};
use crate::shared::time::now_unix_millis;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;

struct RunPoint {
    id: i64,
    finished_at_ms: i64,
    verdict: IqVerdict,
    score: Option<u8>,
    summary: String,
    has_artifact: bool,
}

fn parse_verdict(value: &str) -> rusqlite::Result<IqVerdict> {
    match value {
        "pass" => Ok(IqVerdict::Pass),
        "degraded" => Ok(IqVerdict::Degraded),
        "fail" => Ok(IqVerdict::Fail),
        "truncated" => Ok(IqVerdict::Truncated),
        "review" => Ok(IqVerdict::Review),
        "judge_error" => Ok(IqVerdict::JudgeError),
        "transport_error" => Ok(IqVerdict::TransportError),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn state(verdict: IqVerdict) -> IqBucketState {
    match verdict {
        IqVerdict::Pass => IqBucketState::Pass,
        IqVerdict::Degraded => IqBucketState::Degraded,
        IqVerdict::Fail => IqBucketState::Fail,
        IqVerdict::Truncated => IqBucketState::Truncated,
        IqVerdict::Review => IqBucketState::Review,
        IqVerdict::JudgeError => IqBucketState::JudgeError,
        IqVerdict::TransportError => IqBucketState::TransportError,
    }
}

fn valid_carry(verdict: IqVerdict) -> bool {
    verdict.is_carry_forward_verdict()
}

struct TimelineProjection<'a> {
    provider_id: i64,
    hours: u32,
    bucket_count: u16,
    active_interval_minutes: u16,
    is_quarantined: bool,
    quarantine_expiry: Option<i64>,
    now_ms: i64,
    normal_interval_ms: i64,
    points: &'a [RunPoint],
}

fn project(input: TimelineProjection<'_>) -> AppResult<ProviderIqTimeline> {
    let TimelineProjection {
        provider_id,
        hours,
        bucket_count,
        active_interval_minutes,
        is_quarantined,
        quarantine_expiry,
        now_ms,
        normal_interval_ms,
        points,
    } = input;
    if !matches!(hours, 3 | 6 | 12) || !matches!(bucket_count, 12 | 18 | 36) {
        return Err(AppError::new(
            "SEC_INVALID_INPUT",
            "invalid IQ-test timeline range",
        ));
    }
    let count = i64::from(bucket_count);
    let range_ms = i64::from(hours).saturating_mul(60 * 60 * 1000);
    let bucket_ms = range_ms.checked_div(count).ok_or_else(|| {
        AppError::new("SEC_INVALID_INPUT", "invalid IQ-test timeline bucket count")
    })?;
    let end_at_ms = now_ms
        .max(0)
        .div_euclid(bucket_ms)
        .saturating_add(1)
        .saturating_mul(bucket_ms);
    let start_at_ms = end_at_ms.saturating_sub(bucket_ms.saturating_mul(count));
    let carry_lookback_ms = normal_interval_ms
        .saturating_mul(2)
        .max(12 * 60 * 60 * 1000);
    let carry_cutoff = start_at_ms.saturating_sub(carry_lookback_ms);

    let mut prior = None;
    let mut by_bucket = HashMap::new();
    for point in points {
        if point.finished_at_ms < start_at_ms {
            if point.finished_at_ms >= carry_cutoff && valid_carry(point.verdict) {
                prior = Some(point);
            }
            continue;
        }
        if point.finished_at_ms >= end_at_ms {
            continue;
        }
        let index = point
            .finished_at_ms
            .saturating_sub(start_at_ms)
            .div_euclid(bucket_ms);
        let Ok(index) = usize::try_from(index) else {
            continue;
        };
        let bucket = by_bucket.entry(index).or_insert((point, None));
        bucket.0 = point;
        if valid_carry(point.verdict) {
            bucket.1 = Some(point);
        }
    }
    let mut current = prior;
    let buckets = (0..bucket_count)
        .map(|index| {
            let bucket_start =
                start_at_ms.saturating_add(i64::from(index).saturating_mul(bucket_ms));
            let bucket_end = bucket_start.saturating_add(bucket_ms);
            if let Some(&(sample, valid)) = by_bucket.get(&usize::from(index)) {
                if let Some(valid) = valid {
                    current = Some(valid);
                }
                let point = if matches!(sample.verdict, IqVerdict::Truncated | IqVerdict::Review) {
                    valid.unwrap_or(sample)
                } else {
                    sample
                };
                ProviderIqBucket {
                    start_at_ms: bucket_start,
                    end_at_ms: bucket_end,
                    sample_verdict: Some(point.verdict),
                    effective_verdict: state(point.verdict),
                    is_carry_forward: false,
                    latest_run_id: Some(point.id),
                    latest_score: point.score,
                    latest_summary: Some(point.summary.clone()),
                    has_visual_artifact: point.has_artifact,
                }
            } else if let Some(point) = current {
                ProviderIqBucket {
                    start_at_ms: bucket_start,
                    end_at_ms: bucket_end,
                    sample_verdict: None,
                    effective_verdict: state(point.verdict),
                    is_carry_forward: true,
                    latest_run_id: Some(point.id),
                    latest_score: point.score,
                    latest_summary: Some(point.summary.clone()),
                    has_visual_artifact: point.has_artifact,
                }
            } else {
                ProviderIqBucket {
                    start_at_ms: bucket_start,
                    end_at_ms: bucket_end,
                    sample_verdict: None,
                    effective_verdict: IqBucketState::NoData,
                    is_carry_forward: false,
                    latest_run_id: None,
                    latest_score: None,
                    latest_summary: None,
                    has_visual_artifact: false,
                }
            }
        })
        .collect();
    let bucket_minutes = u32::try_from(bucket_ms / 60_000)
        .map_err(|_| AppError::new("SEC_INVALID_STATE", "invalid IQ-test timeline bucket width"))?;
    Ok(ProviderIqTimeline {
        provider_id,
        hours,
        bucket_count,
        bucket_minutes,
        active_interval_minutes,
        is_quarantined,
        quarantine_expires_at_unix: quarantine_expiry,
        buckets,
    })
}

pub(crate) fn timelines(
    conn: &Connection,
    provider_ids: &[i64],
    hours: u32,
    bucket_count: u16,
) -> AppResult<Vec<ProviderIqTimeline>> {
    if provider_ids.len() > 512 || provider_ids.iter().any(|provider_id| *provider_id <= 0) {
        return Err(AppError::new(
            "SEC_INVALID_INPUT",
            "invalid IQ-test timeline provider IDs",
        ));
    }
    let now = now_unix_millis();
    let mut output = Vec::with_capacity(provider_ids.len());
    for provider_id in provider_ids {
        let config: Option<(i64, i64)> = conn.query_row(
            "SELECT normal_interval_minutes, abnormal_interval_minutes FROM provider_iq_configs WHERE provider_id = ?1",
            [provider_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).optional().map_err(|error| db_err!("failed to read IQ-test timeline interval: {error}"))?;
        let (normal_interval, abnormal_interval) = config.unwrap_or((60, 10));
        let normal_interval_ms = normal_interval.saturating_mul(60_000);
        let lookback = normal_interval_ms
            .saturating_mul(2)
            .max(12 * 60 * 60 * 1000);
        let start = now
            .saturating_sub(i64::from(hours) * 60 * 60 * 1000)
            .saturating_sub(lookback);
        let mut statement = conn.prepare("SELECT r.id, r.finished_at_ms, r.overall_verdict, r.overall_score, r.summary, EXISTS(SELECT 1 FROM provider_iq_artifacts a WHERE a.run_id = r.id) FROM provider_iq_runs r WHERE r.provider_id = ?1 AND r.finished_at_ms >= ?2 AND r.finished_at_ms <= ?3 ORDER BY r.finished_at_ms, r.id")
            .map_err(|error| db_err!("failed to prepare IQ-test timeline query: {error}"))?;
        let points = statement
            .query_map(params![provider_id, start, now], |row| {
                Ok(RunPoint {
                    id: row.get(0)?,
                    finished_at_ms: row.get(1)?,
                    verdict: parse_verdict(&row.get::<_, String>(2)?)?,
                    score: row
                        .get::<_, Option<i64>>(3)?
                        .map(u8::try_from)
                        .transpose()
                        .map_err(|_| rusqlite::Error::InvalidQuery)?,
                    summary: row.get(4)?,
                    has_artifact: row.get(5)?,
                })
            })
            .map_err(|error| db_err!("failed to query IQ-test timeline: {error}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| db_err!("failed to decode IQ-test timeline: {error}"))?;
        let last_valid: Option<String> = conn.query_row(
            "SELECT overall_verdict FROM provider_iq_runs WHERE provider_id = ?1 AND overall_verdict IN ('pass','degraded','fail') ORDER BY finished_at_ms DESC, id DESC LIMIT 1",
            [provider_id],
            |row| row.get(0),
        ).optional().map_err(|error| db_err!("failed to read current IQ-test verdict: {error}"))?;
        let quarantine = super::store::quarantine_expiry(conn, *provider_id)?;
        let is_quarantined = quarantine.is_some();
        let active_interval =
            if is_quarantined || matches!(last_valid.as_deref(), Some("degraded" | "fail")) {
                abnormal_interval
            } else {
                normal_interval
            };
        let timeline = project(TimelineProjection {
            provider_id: *provider_id,
            hours,
            bucket_count,
            active_interval_minutes: active_interval
                .try_into()
                .map_err(|_| AppError::new("DB_ERROR", "invalid IQ-test interval"))?,
            is_quarantined,
            quarantine_expiry: quarantine.flatten(),
            now_ms: now,
            normal_interval_ms,
            points: &points,
        })?;
        output.push(timeline);
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timeline_uses_availability_bucket_alignment_and_carries_valid_results() {
        let now: i64 = 10 * 60 * 60 * 1000 + 17 * 60 * 1000;
        let bucket_ms = 10 * 60 * 1000;
        let sampled_at = now.div_euclid(bucket_ms) * bucket_ms + 1;
        let start = (now.div_euclid(bucket_ms) + 1) * bucket_ms - 18 * bucket_ms;
        let points = [
            RunPoint {
                id: 3,
                finished_at_ms: start + bucket_ms / 2,
                verdict: IqVerdict::Pass,
                score: Some(90),
                summary: "prior".into(),
                has_artifact: false,
            },
            RunPoint {
                id: 4,
                finished_at_ms: sampled_at,
                verdict: IqVerdict::Pass,
                score: Some(92),
                summary: "ok".into(),
                has_artifact: true,
            },
        ];
        let timeline = project(TimelineProjection {
            provider_id: 7,
            hours: 3,
            bucket_count: 18,
            active_interval_minutes: 60,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            normal_interval_ms: 60_000,
            points: &points,
        })
        .unwrap();
        assert_eq!(
            timeline.buckets.last().unwrap().start_at_ms,
            now.div_euclid(bucket_ms) * bucket_ms
        );
        assert_eq!(
            timeline.buckets.last().unwrap().sample_verdict,
            Some(IqVerdict::Pass)
        );
        assert!(timeline.buckets.last().unwrap().has_visual_artifact);
        assert!(timeline
            .buckets
            .iter()
            .skip(1)
            .any(|bucket| bucket.is_carry_forward));
    }

    #[test]
    fn judge_error_does_not_replace_previous_carried_iq_state() {
        let now: i64 = 14 * 60 * 60 * 1000;
        let bucket_ms = 10 * 60 * 1000;
        let base = now.div_euclid(bucket_ms) * bucket_ms - bucket_ms;
        let points = [
            RunPoint {
                id: 1,
                finished_at_ms: base - bucket_ms,
                verdict: IqVerdict::Fail,
                score: Some(20),
                summary: "bad".into(),
                has_artifact: false,
            },
            RunPoint {
                id: 2,
                finished_at_ms: base,
                verdict: IqVerdict::JudgeError,
                score: None,
                summary: "judge".into(),
                has_artifact: false,
            },
        ];
        let timeline = project(TimelineProjection {
            provider_id: 1,
            hours: 3,
            bucket_count: 18,
            active_interval_minutes: 60,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            normal_interval_ms: 60_000,
            points: &points,
        })
        .unwrap();
        assert!(timeline
            .buckets
            .iter()
            .any(|bucket| bucket.effective_verdict == IqBucketState::JudgeError));
        assert!(timeline
            .buckets
            .iter()
            .rev()
            .take(1)
            .all(|bucket| bucket.effective_verdict == IqBucketState::Fail));
    }

    #[test]
    fn later_judge_error_in_same_bucket_does_not_replace_the_last_valid_verdict() {
        let now: i64 = 20 * 60 * 60 * 1000;
        let bucket_ms = 10 * 60 * 1000;
        let end = (now.div_euclid(bucket_ms) + 1) * bucket_ms;
        let start = end - 18 * bucket_ms;
        let fail_at = start + 4 * bucket_ms + 1;
        let judge_error_at = fail_at + 1;
        let points = [
            RunPoint {
                id: 1,
                finished_at_ms: fail_at,
                verdict: IqVerdict::Fail,
                score: Some(20),
                summary: "fail".into(),
                has_artifact: false,
            },
            RunPoint {
                id: 2,
                finished_at_ms: judge_error_at,
                verdict: IqVerdict::JudgeError,
                score: None,
                summary: "judge error".into(),
                has_artifact: false,
            },
        ];
        let timeline = project(TimelineProjection {
            provider_id: 1,
            hours: 3,
            bucket_count: 18,
            active_interval_minutes: 10,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            normal_interval_ms: 60_000,
            points: &points,
        })
        .unwrap();

        let bucket = &timeline.buckets[4];
        assert_eq!(bucket.sample_verdict, Some(IqVerdict::JudgeError));
        assert_eq!(timeline.buckets[5].effective_verdict, IqBucketState::Fail);
        assert!(timeline.buckets[5].is_carry_forward);
    }

    #[test]
    fn truncated_and_review_show_as_samples_without_replacing_carried_verdicts() {
        let now: i64 = 24 * 60 * 60 * 1000;
        let bucket_ms = 10 * 60 * 1000;
        let end = (now.div_euclid(bucket_ms) + 1) * bucket_ms;
        let start = end - 18 * bucket_ms;
        let points = [
            RunPoint {
                id: 1,
                finished_at_ms: start + 1,
                verdict: IqVerdict::Fail,
                score: Some(10),
                summary: "fail".into(),
                has_artifact: false,
            },
            RunPoint {
                id: 2,
                finished_at_ms: start + bucket_ms + 1,
                verdict: IqVerdict::Truncated,
                score: None,
                summary: "truncated".into(),
                has_artifact: false,
            },
            RunPoint {
                id: 3,
                finished_at_ms: start + 2 * bucket_ms + 1,
                verdict: IqVerdict::Review,
                score: None,
                summary: "review".into(),
                has_artifact: false,
            },
        ];
        let timeline = project(TimelineProjection {
            provider_id: 1,
            hours: 3,
            bucket_count: 18,
            active_interval_minutes: 5,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            normal_interval_ms: 60_000,
            points: &points,
        })
        .unwrap();
        assert_eq!(
            timeline.buckets[1].sample_verdict,
            Some(IqVerdict::Truncated)
        );
        assert_eq!(
            timeline.buckets[1].effective_verdict,
            IqBucketState::Truncated
        );
        assert!(!timeline.buckets[1].is_carry_forward);
        assert_eq!(timeline.buckets[2].sample_verdict, Some(IqVerdict::Review));
        assert_eq!(timeline.buckets[3].effective_verdict, IqBucketState::Fail);
        assert!(timeline.buckets[3].is_carry_forward);
    }
}
