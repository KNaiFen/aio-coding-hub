use super::types::*;
use crate::shared::error::{db_err, AppError, AppResult};
use crate::shared::time::now_unix_millis;
use aio_observer_protocol::{
    ObserverProviderIqBucket, ObserverProviderIqBucketState, ObserverProviderIqTimeline,
};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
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

struct BucketWindow {
    start: i64,
    end: i64,
    width: i64,
    count: u16,
}

impl BucketWindow {
    fn new(hours: u32, count: u16, now_ms: i64) -> AppResult<Self> {
        if !matches!(hours, 3 | 6 | 12) || !matches!(count, 12 | 18 | 36) {
            return Err(AppError::new(
                "SEC_INVALID_INPUT",
                "invalid IQ-test timeline range",
            ));
        }
        let range_ms = i64::from(hours) * 60 * 60 * 1000;
        let width = range_ms / i64::from(count);
        let end = now_ms
            .max(0)
            .div_euclid(width)
            .saturating_add(1)
            .saturating_mul(width);
        Ok(Self {
            start: end.saturating_sub(width * i64::from(count)),
            end,
            width,
            count,
        })
    }

    fn minutes(&self) -> u32 {
        (self.width / 60_000) as u32
    }

    fn buckets<'a>(
        &self,
        points: &'a [RunPoint],
        normal_interval_ms: i64,
    ) -> impl Iterator<Item = (i64, i64, Option<&'a RunPoint>, bool)> + 'a {
        let start = self.start;
        let width = self.width;
        let carry_cutoff = start.saturating_sub(
            normal_interval_ms
                .saturating_mul(2)
                .max(12 * 60 * 60 * 1000),
        );
        let mut current = None;
        let mut by_bucket = HashMap::new();
        for point in points {
            if point.finished_at_ms < start {
                if point.finished_at_ms >= carry_cutoff && valid_carry(point.verdict) {
                    current = Some(point);
                }
            } else if point.finished_at_ms < self.end {
                let index = point.finished_at_ms.saturating_sub(start).div_euclid(width);
                let bucket = by_bucket.entry(index).or_insert((point, None));
                bucket.0 = point;
                if valid_carry(point.verdict) {
                    bucket.1 = Some(point);
                }
            }
        }
        (0..i64::from(self.count)).map(move |index| {
            let bucket_start = start.saturating_add(index * width);
            let (point, carry) = if let Some(&(sample, valid)) = by_bucket.get(&index) {
                if valid.is_some() {
                    current = valid;
                }
                let point = if matches!(sample.verdict, IqVerdict::Truncated | IqVerdict::Review) {
                    valid.unwrap_or(sample)
                } else {
                    sample
                };
                (Some(point), false)
            } else {
                (current, current.is_some())
            };
            (
                bucket_start,
                bucket_start.saturating_add(width),
                point,
                carry,
            )
        })
    }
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
    let window = BucketWindow::new(hours, bucket_count, now_ms)?;
    let buckets = window
        .buckets(points, normal_interval_ms)
        .map(
            |(start_at_ms, end_at_ms, point, is_carry_forward)| ProviderIqBucket {
                start_at_ms,
                end_at_ms,
                sample_verdict: point.filter(|_| !is_carry_forward).map(|p| p.verdict),
                effective_verdict: point.map_or(IqBucketState::NoData, |p| state(p.verdict)),
                is_carry_forward,
                latest_run_id: point.map(|p| p.id),
                latest_score: point.and_then(|p| p.score),
                latest_summary: point.map(|p| p.summary.clone()),
                has_visual_artifact: point.is_some_and(|p| p.has_artifact),
            },
        )
        .collect();
    Ok(ProviderIqTimeline {
        provider_id,
        hours,
        bucket_count,
        bucket_minutes: window.minutes(),
        active_interval_minutes,
        is_quarantined,
        quarantine_expires_at_unix: quarantine_expiry,
        buckets,
    })
}

fn observer_verdict(verdict: IqVerdict) -> ObserverProviderIqBucketState {
    match verdict {
        IqVerdict::Pass => ObserverProviderIqBucketState::Pass,
        IqVerdict::Degraded => ObserverProviderIqBucketState::Degraded,
        IqVerdict::Fail => ObserverProviderIqBucketState::Fail,
        IqVerdict::Truncated => ObserverProviderIqBucketState::Truncated,
        IqVerdict::Review => ObserverProviderIqBucketState::Review,
        IqVerdict::JudgeError => ObserverProviderIqBucketState::JudgeError,
        IqVerdict::TransportError => ObserverProviderIqBucketState::TransportError,
    }
}

pub(crate) fn observer_model(model: &str) -> String {
    model
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(*c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .take(128)
        .collect()
}

fn observer_buckets(
    window: &BucketWindow,
    points: &[RunPoint],
    normal_interval_minutes: u16,
) -> Vec<ObserverProviderIqBucket> {
    window
        .buckets(points, i64::from(normal_interval_minutes) * 60_000)
        .map(
            |(start_at_ms, end_at_ms, point, is_carry_forward)| ObserverProviderIqBucket {
                start_at_ms,
                end_at_ms,
                effective_verdict: point.map_or(ObserverProviderIqBucketState::NoData, |p| {
                    observer_verdict(p.verdict)
                }),
                is_carry_forward,
                latest_score: point.and_then(|p| p.score),
            },
        )
        .collect()
}

pub(crate) fn observer_timeline_shell(
    hours: u32,
    count: u16,
    now_ms: i64,
) -> ObserverProviderIqTimeline {
    let window = BucketWindow::new(hours, count, now_ms).expect("validated observer timeline");
    ObserverProviderIqTimeline {
        hours,
        bucket_minutes: window.minutes(),
        active_interval_minutes: 60,
        is_quarantined: false,
        quarantine_expires_at_unix: None,
        latest_verdict: None,
        latest_score: None,
        latest_model: None,
        active_run: None,
        buckets: observer_buckets(&window, &[], 60),
    }
}

pub(crate) fn observer_timelines(
    conn: &Connection,
    provider_ids: &[i64],
    hours: u32,
    bucket_count: u16,
    now_ms: i64,
) -> AppResult<HashMap<i64, ObserverProviderIqTimeline>> {
    let window = BucketWindow::new(hours, bucket_count, now_ms)?;
    if provider_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let ids = std::iter::repeat_n("?", provider_ids.len())
        .collect::<Vec<_>>()
        .join(", ");
    let mut samples = conn
        .prepare(&format!(
            "SELECT id, provider_id, finished_at_ms, overall_verdict, overall_score
         FROM provider_iq_runs
         WHERE finished_at_ms BETWEEN ? AND ? AND provider_id IN ({ids})
         ORDER BY provider_id, finished_at_ms, id"
        ))
        .map_err(|error| db_err!("failed to prepare Observer IQ samples: {error}"))?;
    // The longest supported interval is 24 h; the bucket projector applies each provider's cutoff.
    let earliest = window.start.saturating_sub(48 * 60 * 60 * 1_000);
    let rows = samples
        .query_map(
            params_from_iter(
                [earliest, now_ms]
                    .into_iter()
                    .chain(provider_ids.iter().copied()),
            ),
            |row| {
                Ok((
                    row.get::<_, i64>(1)?,
                    RunPoint {
                        id: row.get(0)?,
                        finished_at_ms: row.get(2)?,
                        verdict: parse_verdict(&row.get::<_, String>(3)?)?,
                        score: row.get(4)?,
                        summary: String::new(),
                        has_artifact: false,
                    },
                ))
            },
        )
        .map_err(|error| db_err!("failed to query Observer IQ samples: {error}"))?;
    let mut points_by_provider = HashMap::<i64, Vec<RunPoint>>::new();
    for row in rows {
        let (provider_id, point) =
            row.map_err(|error| db_err!("failed to read Observer IQ sample: {error}"))?;
        points_by_provider
            .entry(provider_id)
            .or_default()
            .push(point);
    }
    let mut metadata = conn
        .prepare(&format!(
            "SELECT p.id, COALESCE(c.normal_interval_minutes, 60),
                COALESCE(c.abnormal_interval_minutes, 10), q.provider_id IS NOT NULL,
                q.expires_at_unix, latest.overall_verdict, latest.overall_score,
                latest.tested_model, (
                    SELECT overall_verdict FROM provider_iq_runs
                    WHERE provider_id = p.id AND finished_at_ms <= ?1
                      AND overall_verdict IN ('pass', 'degraded', 'fail')
                    ORDER BY finished_at_ms DESC, id DESC LIMIT 1
                )
         FROM providers p
         LEFT JOIN provider_iq_configs c ON c.provider_id = p.id
         LEFT JOIN provider_iq_quarantine q ON q.provider_id = p.id
            AND (q.expires_at_unix IS NULL OR q.expires_at_unix > ?2)
         LEFT JOIN provider_iq_runs latest ON latest.id = (
            SELECT id FROM provider_iq_runs WHERE provider_id = p.id AND finished_at_ms <= ?1
            ORDER BY finished_at_ms DESC, id DESC LIMIT 1
         )
         WHERE p.id IN ({ids})"
        ))
        .map_err(|error| db_err!("failed to prepare Observer IQ metadata: {error}"))?;
    let rows = metadata
        .query_map(
            params_from_iter(
                [now_ms, now_ms / 1_000]
                    .into_iter()
                    .chain(provider_ids.iter().copied()),
            ),
            |row| {
                let provider_id = row.get(0)?;
                let normal_interval = row.get(1)?;
                let is_quarantined = row.get(3)?;
                let latest_valid: Option<String> = row.get(8)?;
                let active_interval_minutes = if is_quarantined
                    || matches!(latest_valid.as_deref(), Some("degraded" | "fail"))
                {
                    row.get(2)?
                } else {
                    normal_interval
                };
                let latest_verdict: Option<String> = row.get(5)?;
                let latest_model: Option<String> = row.get(7)?;
                let points = points_by_provider
                    .get(&provider_id)
                    .map_or(&[][..], Vec::as_slice);
                Ok((
                    provider_id,
                    ObserverProviderIqTimeline {
                        hours,
                        bucket_minutes: window.minutes(),
                        active_interval_minutes,
                        is_quarantined,
                        quarantine_expires_at_unix: row.get(4)?,
                        latest_verdict: latest_verdict
                            .as_deref()
                            .map(parse_verdict)
                            .transpose()?
                            .map(observer_verdict),
                        latest_score: row.get(6)?,
                        latest_model: latest_model.as_deref().map(observer_model),
                        active_run: None,
                        buckets: observer_buckets(&window, points, normal_interval),
                    },
                ))
            },
        )
        .map_err(|error| db_err!("failed to query Observer IQ metadata: {error}"))?;
    rows.collect::<Result<_, _>>()
        .map_err(|error| db_err!("failed to read Observer IQ metadata: {error}"))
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
    fn observer_timeline_uses_the_shared_clock_without_reading_artifacts_or_summaries() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE providers(id INTEGER PRIMARY KEY);
             CREATE TABLE provider_iq_configs(provider_id INTEGER PRIMARY KEY,
                normal_interval_minutes INTEGER, abnormal_interval_minutes INTEGER);
             CREATE TABLE provider_iq_quarantine(provider_id INTEGER PRIMARY KEY, expires_at_unix INTEGER);
             CREATE TABLE provider_iq_runs(id INTEGER PRIMARY KEY, provider_id INTEGER,
                finished_at_ms INTEGER, overall_verdict TEXT, overall_score INTEGER, tested_model TEXT);
             CREATE INDEX idx_provider_iq_runs_provider_time ON provider_iq_runs(provider_id, finished_at_ms DESC);
             INSERT INTO providers VALUES(1), (2), (3);
             INSERT INTO provider_iq_configs VALUES(1, 90, 7);",
        ).unwrap();
        let now_ms = 30 * 60 * 60 * 1_000 + 123;
        let window = BucketWindow::new(3, 36, now_ms).unwrap();
        let model = format!("model\n\u{202e}{}", "x".repeat(150));
        conn.execute(
            "INSERT INTO provider_iq_runs VALUES
               (1, 1, ?1, 'fail', 9, 'old'),
               (2, 1, ?2, 'judge_error', NULL, ?3),
               (3, 1, ?4, 'pass', 99, 'future')",
            params![
                window.end - 3 * window.width,
                window.end - 2 * window.width,
                model,
                now_ms + 1
            ],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO provider_iq_quarantine VALUES(1, ?1), (2, NULL)",
            [now_ms / 1000],
        )
        .unwrap();
        let timelines = observer_timelines(&conn, &[1, 2], 3, 36, now_ms).unwrap();
        assert_eq!(timelines.len(), 2);
        let first = &timelines[&1];
        assert_eq!(
            first.latest_verdict,
            Some(ObserverProviderIqBucketState::JudgeError)
        );
        assert_eq!(first.latest_model.as_deref().unwrap().chars().count(), 128);
        assert!(first
            .latest_model
            .as_deref()
            .unwrap()
            .chars()
            .all(|c| !c.is_control() && c != '\u{202e}'));
        assert_eq!(first.active_interval_minutes, 7);
        assert!(!first.is_quarantined);
        let last = first.buckets.last().unwrap();
        assert_eq!(last.start_at_ms, window.end - window.width);
        assert_eq!(last.end_at_ms, window.end);
        assert_eq!(last.effective_verdict, ObserverProviderIqBucketState::Fail);
        assert_eq!(last.latest_score, Some(9));
        assert!(last.is_carry_forward);
        let second = &timelines[&2];
        assert!(second.is_quarantined);
        assert!(second.quarantine_expires_at_unix.is_none());
        assert!(second
            .buckets
            .iter()
            .all(|bucket| bucket.effective_verdict == ObserverProviderIqBucketState::NoData));
    }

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
