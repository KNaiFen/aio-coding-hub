use super::types::*;
use crate::shared::error::{db_err, AppError, AppResult};
use crate::shared::time::now_unix_millis;
use aio_observer_protocol::{
    ObserverProviderIqBucket, ObserverProviderIqBucketState, ObserverProviderIqCaseResult,
    ObserverProviderIqFingerprintCandidate, ObserverProviderIqFingerprintSummary,
    ObserverProviderIqRunCases, ObserverProviderIqTimeline,
};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

const MAX_CARRY_FORWARD_MS: i64 = 30 * 60 * 1000;
const MAX_OBSERVER_RUNS_PER_PROVIDER: usize = 16;
const MAX_OBSERVER_RUN_DETAILS: usize = 512;
const MAX_OBSERVER_CASES_PER_RUN: usize = 12;
const MAX_OBSERVER_FINGERPRINT_TOP_K: usize = 3;
const MAX_OBSERVER_CASE_RESULTS_JSON_BYTES: usize = 1024 * 1024;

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
    ) -> impl Iterator<Item = (i64, i64, Option<&'a RunPoint>, bool)> + 'a {
        let start = self.start;
        let width = self.width;
        let carry_cutoff = start.saturating_sub(MAX_CARRY_FORWARD_MS);
        let mut current: Option<&'a RunPoint> = None;
        let mut by_bucket = HashMap::new();
        for point in points {
            if point.finished_at_ms < start {
                if point.finished_at_ms > carry_cutoff && valid_carry(point.verdict) {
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
                let carried = current.filter(|point| {
                    bucket_start.saturating_sub(point.finished_at_ms) < MAX_CARRY_FORWARD_MS
                });
                if carried.is_none() {
                    current = None;
                }
                (carried, carried.is_some())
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
        points,
    } = input;
    let window = BucketWindow::new(hours, bucket_count, now_ms)?;
    let buckets = window
        .buckets(points)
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
    observer_text(model, 128)
}

fn observer_text(raw: &str, max_chars: usize) -> String {
    raw.chars()
        .filter(|c| {
            !c.is_control() && !matches!(*c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .take(max_chars)
        .collect()
}

fn observer_optional_text(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let clean = observer_text(trimmed, max_chars);
    (!clean.is_empty()).then_some(clean)
}

fn observer_reason_text(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let collapsed = trimmed
        .chars()
        .map(|c| {
            if matches!(c, '\n' | '\r' | '\t') {
                ' '
            } else {
                c
            }
        })
        .filter(|c| {
            !c.is_control() && !matches!(*c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .take(max_chars)
        .collect::<String>();
    let clean = collapsed.trim();
    (!clean.is_empty()).then(|| clean.to_owned())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawObserverFingerprintCandidate {
    #[serde(default)]
    model_id: String,
    #[serde(default)]
    model_name: String,
    #[serde(default)]
    family_name: String,
    #[serde(default)]
    score: f64,
    #[serde(default)]
    probability: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawObserverFingerprint {
    #[serde(default)]
    decision: String,
    #[serde(default)]
    expected_target: Option<String>,
    #[serde(default)]
    min_confidence: u8,
    #[serde(default)]
    matched_expected: Option<bool>,
    #[serde(default)]
    predicted_model_id: Option<String>,
    #[serde(default)]
    predicted_model_name: Option<String>,
    #[serde(default)]
    predicted_family_id: Option<String>,
    #[serde(default)]
    predicted_family_name: Option<String>,
    #[serde(default)]
    confidence: Option<f64>,
    #[serde(default)]
    valid_samples: u8,
    #[serde(default)]
    total_samples: u8,
    #[serde(default)]
    top_k: Vec<RawObserverFingerprintCandidate>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawObserverCase {
    #[serde(default)]
    case_name: String,
    #[serde(default)]
    verdict: String,
    #[serde(default)]
    score: Option<u8>,
    #[serde(default)]
    judge_mode: Option<String>,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    finish_reason: Option<String>,
    #[serde(default)]
    response_model: Option<String>,
    #[serde(default)]
    fingerprint: Option<RawObserverFingerprint>,
}

fn observer_judge_mode(raw: Option<&str>) -> Option<String> {
    match raw?.trim() {
        "visual" => Some("visual".into()),
        "source" => Some("source".into()),
        "source_fallback" => Some("source_fallback".into()),
        "none" => Some("none".into()),
        _ => None,
    }
}

fn observer_fingerprint_decision(raw: &str) -> String {
    match raw.trim() {
        "scored" => "scored",
        "partial" => "partial",
        "unscorable" => "unscorable",
        "not_model" => "not_model",
        _ => "error",
    }
    .into()
}

fn parse_observer_case_results(raw: Option<&str>) -> Vec<ObserverProviderIqCaseResult> {
    let Some(raw) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Vec::new();
    };
    if raw.len() > MAX_OBSERVER_CASE_RESULTS_JSON_BYTES {
        return Vec::new();
    }
    let Ok(cases) = serde_json::from_str::<Vec<RawObserverCase>>(raw) else {
        return Vec::new();
    };
    cases
        .into_iter()
        .take(MAX_OBSERVER_CASES_PER_RUN)
        .filter_map(|item| {
            let verdict = parse_verdict(&item.verdict).ok().map(observer_verdict)?;
            let case_name = observer_optional_text(Some(&item.case_name), 96)?;
            let fingerprint = item.fingerprint.map(|fp| {
                let predicted_model = observer_optional_text(
                    fp.predicted_model_name
                        .as_deref()
                        .or(fp.predicted_model_id.as_deref()),
                    128,
                );
                let predicted_family = observer_optional_text(
                    fp.predicted_family_name
                        .as_deref()
                        .or(fp.predicted_family_id.as_deref()),
                    96,
                );
                let top_k = fp
                    .top_k
                    .into_iter()
                    .take(MAX_OBSERVER_FINGERPRINT_TOP_K)
                    .filter(|candidate| candidate.score.is_finite())
                    .filter_map(|candidate| {
                        let model_id = observer_optional_text(Some(&candidate.model_id), 128)?;
                        let model_name = observer_optional_text(Some(&candidate.model_name), 128)
                            .unwrap_or_else(|| model_id.clone());
                        let family_name = observer_optional_text(Some(&candidate.family_name), 96)
                            .unwrap_or_default();
                        Some(ObserverProviderIqFingerprintCandidate {
                            model_id,
                            model_name,
                            family_name,
                            score: candidate.score,
                            probability: candidate
                                .probability
                                .filter(|value| value.is_finite() && (0.0..=1.0).contains(value)),
                        })
                    })
                    .collect();
                ObserverProviderIqFingerprintSummary {
                    decision: observer_fingerprint_decision(&fp.decision),
                    expected_target: observer_optional_text(fp.expected_target.as_deref(), 128),
                    min_confidence: fp.min_confidence.min(100),
                    matched_expected: fp.matched_expected,
                    predicted_model,
                    predicted_family,
                    confidence: fp
                        .confidence
                        .filter(|value| value.is_finite() && (0.0..=1.0).contains(value)),
                    valid_samples: fp.valid_samples,
                    total_samples: fp.total_samples,
                    top_k,
                }
            });
            Some(ObserverProviderIqCaseResult {
                case_name,
                verdict,
                score: item.score.filter(|score| *score <= 100),
                judge_mode: observer_judge_mode(item.judge_mode.as_deref()),
                reason: observer_reason_text(item.reason.as_deref(), 200),
                finish_reason: observer_optional_text(item.finish_reason.as_deref(), 32),
                response_model: observer_optional_text(item.response_model.as_deref(), 128),
                fingerprint,
            })
        })
        .collect()
}

fn observer_buckets(window: &BucketWindow, points: &[RunPoint]) -> Vec<ObserverProviderIqBucket> {
    window
        .buckets(points)
        .map(
            |(start_at_ms, end_at_ms, point, is_carry_forward)| ObserverProviderIqBucket {
                start_at_ms,
                end_at_ms,
                effective_verdict: point.map_or(ObserverProviderIqBucketState::NoData, |p| {
                    observer_verdict(p.verdict)
                }),
                is_carry_forward,
                latest_score: point.and_then(|p| p.score),
                latest_run_id: point.map(|p| p.id),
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
        latest_run_id: None,
        latest_finished_at_ms: None,
        active_run: None,
        buckets: observer_buckets(&window, &[]),
        runs: Vec::new(),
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
    // Carry-forward expires after 30 minutes, so older samples cannot affect buckets in this window.
    let earliest = window.start.saturating_sub(MAX_CARRY_FORWARD_MS);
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
                ),
                latest.id, latest.finished_at_ms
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
                let latest_run_id: Option<i64> = row.get(9)?;
                let latest_finished_at_ms: Option<i64> = row.get(10)?;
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
                        latest_run_id,
                        latest_finished_at_ms,
                        active_run: None,
                        buckets: observer_buckets(&window, points),
                        runs: Vec::new(),
                    },
                ))
            },
        )
        .map_err(|error| db_err!("failed to query Observer IQ metadata: {error}"))?;
    let mut timelines: HashMap<i64, ObserverProviderIqTimeline> = rows
        .collect::<Result<_, _>>()
        .map_err(|error| db_err!("failed to read Observer IQ metadata: {error}"))?;

    let mut run_ids_by_provider = HashMap::<i64, Vec<i64>>::new();
    let mut all_run_ids = Vec::<i64>::new();
    let mut all_seen = HashSet::<i64>::new();
    for &provider_id in provider_ids {
        let Some(timeline) = timelines.get(&provider_id) else {
            continue;
        };
        let mut selected = Vec::new();
        let mut seen = HashSet::new();
        let candidates = timeline.latest_run_id.into_iter().chain(
            timeline
                .buckets
                .iter()
                .rev()
                .filter_map(|b| b.latest_run_id),
        );
        for run_id in candidates {
            if selected.len() >= MAX_OBSERVER_RUNS_PER_PROVIDER {
                break;
            }
            if seen.insert(run_id) {
                selected.push(run_id);
                if all_run_ids.len() < MAX_OBSERVER_RUN_DETAILS && all_seen.insert(run_id) {
                    all_run_ids.push(run_id);
                }
            }
        }
        if !selected.is_empty() {
            run_ids_by_provider.insert(provider_id, selected);
        }
    }

    if !all_run_ids.is_empty() {
        let placeholders = std::iter::repeat_n("?", all_run_ids.len())
            .collect::<Vec<_>>()
            .join(", ");
        let mut run_details = conn
            .prepare(&format!(
                "SELECT id, finished_at_ms, tested_model, case_results_json
                 FROM provider_iq_runs
                 WHERE id IN ({placeholders})"
            ))
            .map_err(|error| db_err!("failed to prepare Observer IQ case details: {error}"))?;
        let rows = run_details
            .query_map(params_from_iter(all_run_ids.iter().copied()), |row| {
                let run_id: i64 = row.get(0)?;
                let finished_at_ms: i64 = row.get(1)?;
                let tested_model: Option<String> = row.get(2)?;
                let case_results_json: Option<String> = row.get(3)?;
                Ok((
                    run_id,
                    ObserverProviderIqRunCases {
                        run_id,
                        finished_at_ms,
                        tested_model: tested_model.as_deref().map(observer_model),
                        cases: parse_observer_case_results(case_results_json.as_deref()),
                    },
                ))
            })
            .map_err(|error| db_err!("failed to query Observer IQ case details: {error}"))?;
        let mut cases_by_run_id = HashMap::<i64, ObserverProviderIqRunCases>::new();
        for row in rows {
            let (run_id, detail) =
                row.map_err(|error| db_err!("failed to read Observer IQ case detail: {error}"))?;
            cases_by_run_id.insert(run_id, detail);
        }
        for (provider_id, run_ids) in run_ids_by_provider {
            if let Some(timeline) = timelines.get_mut(&provider_id) {
                timeline.runs = run_ids
                    .into_iter()
                    .filter_map(|run_id| cases_by_run_id.get(&run_id).cloned())
                    .filter(|run| !run.cases.is_empty())
                    .collect();
            }
        }
    }

    Ok(timelines)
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
        let start = now
            .saturating_sub(i64::from(hours) * 60 * 60 * 1000)
            .saturating_sub(MAX_CARRY_FORWARD_MS);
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
                finished_at_ms INTEGER, overall_verdict TEXT, overall_score INTEGER,
                tested_model TEXT, case_results_json TEXT);
             CREATE INDEX idx_provider_iq_runs_provider_time ON provider_iq_runs(provider_id, finished_at_ms DESC);
             INSERT INTO providers VALUES(1), (2), (3);
             INSERT INTO provider_iq_configs VALUES(1, 90, 7);",
        ).unwrap();
        let now_ms = 30 * 60 * 60 * 1_000 + 123;
        let window = BucketWindow::new(3, 36, now_ms).unwrap();
        let model = format!("model\n\u{202e}{}", "x".repeat(150));
        let run1_cases = serde_json::json!([
            {
                "caseUuid": "c1",
                "caseName": "糖果逻辑\u{202e}",
                "verdict": "fail",
                "score": 9,
                "reason": "答案错误\n详情",
                "responseText": "<html>should never be projected</html>",
                "extractedArtifact": "<html>huge</html>",
                "judgeMode": "source",
                "finishReason": "stop",
                "responseModel": "gpt-4o-mini",
                "fingerprint": {
                    "decision": "scored",
                    "expectedTarget": "model:gpt-5.4",
                    "minConfidence": 85,
                    "matchedExpected": false,
                    "predictedModelId": "gpt-4o-mini",
                    "predictedModelName": "GPT-4o Mini",
                    "predictedFamilyId": "gpt-4o",
                    "predictedFamilyName": "GPT-4o",
                    "confidence": 0.94,
                    "validSamples": 3,
                    "totalSamples": 3,
                    "topK": [
                        {
                            "modelId": "gpt-4o-mini",
                            "modelName": "GPT-4o Mini",
                            "familyId": "gpt-4o",
                            "familyName": "GPT-4o",
                            "score": 0.98,
                            "probability": 0.94
                        }
                    ]
                }
            }
        ])
        .to_string();
        conn.execute(
            "INSERT INTO provider_iq_runs VALUES
               (1, 1, ?1, 'fail', 9, 'old', ?5),
               (2, 1, ?2, 'judge_error', NULL, ?3, '[]'),
               (3, 1, ?4, 'pass', 99, 'future', '[]')",
            params![
                window.end - 3 * window.width,
                window.end - 2 * window.width,
                model,
                now_ms + 1,
                run1_cases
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
        assert_eq!(first.latest_run_id, Some(2));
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
        assert_eq!(last.latest_run_id, Some(1));
        assert!(last.is_carry_forward);
        assert_eq!(first.runs.len(), 1);
        assert_eq!(first.runs[0].run_id, 1);
        assert_eq!(first.runs[0].cases.len(), 1);
        let case = &first.runs[0].cases[0];
        assert_eq!(case.case_name, "糖果逻辑");
        assert_eq!(case.reason.as_deref(), Some("答案错误 详情"));
        assert_eq!(case.response_model.as_deref(), Some("gpt-4o-mini"));
        let fp = case.fingerprint.as_ref().unwrap();
        assert_eq!(fp.predicted_model.as_deref(), Some("GPT-4o Mini"));
        assert_eq!(fp.matched_expected, Some(false));
        assert_eq!(fp.top_k.len(), 1);
        let second = &timelines[&2];
        assert!(second.is_quarantined);
        assert!(second.quarantine_expires_at_unix.is_none());
        assert!(second
            .buckets
            .iter()
            .all(|bucket| bucket.effective_verdict == ObserverProviderIqBucketState::NoData));
        assert!(second.runs.is_empty());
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
        assert!(timeline.buckets[1..=3]
            .iter()
            .all(
                |bucket| bucket.effective_verdict == IqBucketState::Pass && bucket.is_carry_forward
            ));
        assert!(timeline.buckets[4..17]
            .iter()
            .all(|bucket| bucket.effective_verdict == IqBucketState::NoData
                && !bucket.is_carry_forward));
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
        assert_eq!(timeline.buckets[4].effective_verdict, IqBucketState::NoData);
        assert!(!timeline.buckets[4].is_carry_forward);
    }

    #[test]
    fn carry_forward_expires_after_thirty_minutes_without_infinite_extension() {
        let now: i64 = 24 * 60 * 60 * 1000;
        let bucket_ms = 20 * 60 * 1000;
        let end = (now.div_euclid(bucket_ms) + 1) * bucket_ms;
        let start = end - 36 * bucket_ms;
        let points = [RunPoint {
            id: 10,
            finished_at_ms: start + 5 * 60 * 1000,
            verdict: IqVerdict::Pass,
            score: Some(96),
            summary: "ok".into(),
            has_artifact: false,
        }];
        let timeline = project(TimelineProjection {
            provider_id: 1,
            hours: 12,
            bucket_count: 36,
            active_interval_minutes: 60,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            points: &points,
        })
        .unwrap();
        assert_eq!(timeline.buckets[0].effective_verdict, IqBucketState::Pass);
        assert!(!timeline.buckets[0].is_carry_forward);
        assert_eq!(timeline.buckets[1].effective_verdict, IqBucketState::Pass);
        assert!(timeline.buckets[1].is_carry_forward);
        assert!(timeline.buckets[2..]
            .iter()
            .all(|bucket| bucket.effective_verdict == IqBucketState::NoData
                && !bucket.is_carry_forward));

        let ten_min = 10 * 60 * 1000;
        let end_10 = (now.div_euclid(ten_min) + 1) * ten_min;
        let start_10 = end_10 - 18 * ten_min;
        let exact_boundary = [RunPoint {
            id: 11,
            finished_at_ms: start_10,
            verdict: IqVerdict::Pass,
            score: Some(95),
            summary: "boundary".into(),
            has_artifact: false,
        }];
        let exact_timeline = project(TimelineProjection {
            provider_id: 1,
            hours: 3,
            bucket_count: 18,
            active_interval_minutes: 60,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            points: &exact_boundary,
        })
        .unwrap();
        assert!(!exact_timeline.buckets[0].is_carry_forward);
        assert!(exact_timeline.buckets[1].is_carry_forward);
        assert!(exact_timeline.buckets[2].is_carry_forward);
        assert_eq!(
            exact_timeline.buckets[3].effective_verdict,
            IqBucketState::NoData
        );
        assert!(!exact_timeline.buckets[3].is_carry_forward);
    }

    #[test]
    fn pre_window_sample_and_late_judge_error_respect_thirty_minute_carry_limit() {
        let now: i64 = 24 * 60 * 60 * 1000;
        let bucket_ms = 10 * 60 * 1000;
        let end = (now.div_euclid(bucket_ms) + 1) * bucket_ms;
        let start = end - 18 * bucket_ms;

        let expired_pre = [RunPoint {
            id: 1,
            finished_at_ms: start - MAX_CARRY_FORWARD_MS,
            verdict: IqVerdict::Pass,
            score: Some(98),
            summary: "too old".into(),
            has_artifact: false,
        }];
        let expired_timeline = project(TimelineProjection {
            provider_id: 1,
            hours: 3,
            bucket_count: 18,
            active_interval_minutes: 60,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            points: &expired_pre,
        })
        .unwrap();
        assert!(expired_timeline
            .buckets
            .iter()
            .all(|bucket| bucket.effective_verdict == IqBucketState::NoData
                && !bucket.is_carry_forward));

        let recent_pre_and_late_error = [
            RunPoint {
                id: 2,
                finished_at_ms: start - 15 * 60 * 1000,
                verdict: IqVerdict::Pass,
                score: Some(95),
                summary: "recent".into(),
                has_artifact: false,
            },
            RunPoint {
                id: 3,
                finished_at_ms: start + 4 * bucket_ms + 1,
                verdict: IqVerdict::JudgeError,
                score: None,
                summary: "late judge error".into(),
                has_artifact: false,
            },
        ];
        let recent_timeline = project(TimelineProjection {
            provider_id: 1,
            hours: 3,
            bucket_count: 18,
            active_interval_minutes: 60,
            is_quarantined: false,
            quarantine_expiry: None,
            now_ms: now,
            points: &recent_pre_and_late_error,
        })
        .unwrap();
        assert_eq!(
            recent_timeline.buckets[0].effective_verdict,
            IqBucketState::Pass
        );
        assert!(recent_timeline.buckets[0].is_carry_forward);
        assert_eq!(
            recent_timeline.buckets[1].effective_verdict,
            IqBucketState::Pass
        );
        assert!(recent_timeline.buckets[1].is_carry_forward);
        assert_eq!(
            recent_timeline.buckets[2].effective_verdict,
            IqBucketState::NoData
        );
        assert_eq!(
            recent_timeline.buckets[4].effective_verdict,
            IqBucketState::JudgeError
        );
        assert_eq!(
            recent_timeline.buckets[5].effective_verdict,
            IqBucketState::NoData
        );
        assert!(!recent_timeline.buckets[5].is_carry_forward);
    }
}
