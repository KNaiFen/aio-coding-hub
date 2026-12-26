use super::fingerprint::bank::Model as FingerprintReferenceModel;
use super::fingerprint::{ProviderIqFingerprintCandidate, ProviderIqFingerprintDecision};
use super::types::{IqCaseFingerprintResult, IqTriggerSource, IqVerdict};
use regex::Regex;
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct ExactConfig {
    expected: String,
    extract_regex: Option<String>,
    #[serde(default)]
    case_sensitive: bool,
    #[serde(default = "default_true")]
    trim: bool,
    #[serde(default)]
    normalize_number: bool,
    #[serde(default)]
    strict_unique_line: bool,
}

#[derive(Deserialize, Default)]
struct KeywordConfig {
    #[serde(default)]
    must_include_all: Vec<String>,
    #[serde(default)]
    must_include_any: Vec<String>,
    #[serde(default)]
    must_not_include: Vec<String>,
    match_regex: Option<String>,
    #[serde(default)]
    case_sensitive: bool,
}

fn default_true() -> bool {
    true
}

pub(crate) fn evaluate_exact(response: &str, config_json: &str) -> Result<IqVerdict, String> {
    let config: ExactConfig = serde_json::from_str(config_json)
        .map_err(|error| format!("invalid exact evaluator config: {error}"))?;
    if config.strict_unique_line {
        let answer_pattern = Regex::new(
            r"(?i)^(?:最终答案|FINAL_ANSWER)\s*[:：]\s*([+-]?[0-9]+(?:\.[0-9]+)?)\s*(?:颗|个)?\s*[。.!！]?$",
        )
        .expect("static strict answer regex");
        let answers = response
            .lines()
            .map(|line| line.replace("**", "").replace("__", "").trim().to_owned())
            .filter(|line| {
                line.starts_with("最终答案")
                    || line.to_ascii_uppercase().starts_with("FINAL_ANSWER")
            })
            .map(|line| {
                answer_pattern
                    .captures(&line)
                    .and_then(|captures| captures.get(1))
                    .and_then(|value| {
                        value
                            .as_str()
                            .parse::<f64>()
                            .ok()
                            .filter(|number| number.is_finite())
                            .map(|_| normalize_strict_number(value.as_str()))
                    })
            })
            .collect::<Vec<_>>();
        let Some(first) = answers.first().and_then(Option::as_ref) else {
            return Ok(IqVerdict::Review);
        };
        if answers.iter().any(|answer| answer.as_ref() != Some(first)) {
            return Ok(IqVerdict::Review);
        }
        let expected = normalize_strict_number(&config.expected);
        return Ok(if first == &expected {
            IqVerdict::Pass
        } else {
            IqVerdict::Fail
        });
    }
    let extracted = if let Some(pattern) = config.extract_regex.as_deref() {
        if pattern.len() > 256 {
            return Err("extract_regex exceeds 256 bytes".into());
        }
        let regex =
            Regex::new(pattern).map_err(|error| format!("invalid extract_regex: {error}"))?;
        regex
            .captures(response)
            .and_then(|captures| captures.get(1).or_else(|| captures.get(0)))
            .map(|matched| matched.as_str())
            .map(str::to_owned)
            .unwrap_or_else(|| last_nonempty_line(response).to_owned())
    } else {
        last_nonempty_line(response).to_owned()
    };
    let actual = normalize_exact(&extracted, &config);
    let expected = normalize_exact(&config.expected, &config);
    Ok(if actual == expected {
        IqVerdict::Pass
    } else {
        IqVerdict::Fail
    })
}

fn last_nonempty_line(response: &str) -> &str {
    response
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("")
}

fn normalize_exact(value: &str, config: &ExactConfig) -> String {
    let mut value = if config.trim {
        value.trim().to_owned()
    } else {
        value.to_owned()
    };
    if config.normalize_number {
        let compact = value.replace(',', "");
        if let Ok(number) = compact.parse::<i128>() {
            value = number.to_string();
        } else if let Some(number) = compact
            .parse::<f64>()
            .ok()
            .filter(|number| number.is_finite())
        {
            value = number.to_string();
        }
    }
    if !config.case_sensitive {
        value = value.to_lowercase();
    }
    value
}

fn normalize_strict_number(value: &str) -> String {
    let value = value.trim();
    let negative = value.starts_with('-');
    let unsigned = value
        .strip_prefix('-')
        .or_else(|| value.strip_prefix('+'))
        .unwrap_or(value);
    let (integer, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    let integer = integer.trim_start_matches('0');
    let integer = if integer.is_empty() { "0" } else { integer };
    let fraction = fraction.trim_end_matches('0');
    if integer == "0" && fraction.is_empty() {
        "0".to_owned()
    } else if fraction.is_empty() {
        format!("{}{}", if negative { "-" } else { "" }, integer)
    } else {
        format!(
            "{}{}.{}",
            if negative { "-" } else { "" },
            integer,
            fraction
        )
    }
}

pub(crate) fn has_complete_exact_answer(
    response: &str,
    config_json: &str,
    verdict: IqVerdict,
) -> Result<bool, String> {
    let config: ExactConfig = serde_json::from_str(config_json)
        .map_err(|error| format!("invalid exact evaluator config: {error}"))?;
    if config.strict_unique_line {
        return Ok(verdict != IqVerdict::Review);
    }
    if let Some(pattern) = config.extract_regex.as_deref() {
        if pattern.len() > 256 {
            return Err("extract_regex exceeds 256 bytes".into());
        }
        return Ok(Regex::new(pattern)
            .map_err(|error| format!("invalid extract_regex: {error}"))?
            .is_match(response));
    }
    Ok(verdict == IqVerdict::Pass)
}

pub(crate) fn is_truncated(finish_reason: Option<&str>, complete_answer: bool) -> bool {
    !complete_answer && matches!(finish_reason, Some("length" | "max_tokens"))
}

pub(crate) fn evaluate_keyword_regex(
    response: &str,
    config_json: &str,
) -> Result<IqVerdict, String> {
    let config: KeywordConfig = serde_json::from_str(config_json)
        .map_err(|error| format!("invalid keyword evaluator config: {error}"))?;
    let haystack = if config.case_sensitive {
        response.to_owned()
    } else {
        response.to_lowercase()
    };
    let includes_all = config.must_include_all.iter().all(|item| {
        let needle = if config.case_sensitive {
            item.clone()
        } else {
            item.to_lowercase()
        };
        haystack.contains(&needle)
    });
    let includes_any = config.must_include_any.is_empty()
        || config.must_include_any.iter().any(|item| {
            let needle = if config.case_sensitive {
                item.clone()
            } else {
                item.to_lowercase()
            };
            haystack.contains(&needle)
        });
    let excludes_none = config.must_not_include.iter().all(|item| {
        let needle = if config.case_sensitive {
            item.clone()
        } else {
            item.to_lowercase()
        };
        !haystack.contains(&needle)
    });
    let regex_matches = match config.match_regex {
        Some(pattern) => {
            if pattern.len() > 256 {
                return Err("match_regex exceeds 256 bytes".into());
            }
            let pattern = if config.case_sensitive || pattern.contains("(?i") {
                pattern
            } else {
                format!("(?i){pattern}")
            };
            Regex::new(&pattern)
                .map_err(|error| format!("invalid match_regex: {error}"))?
                .is_match(response)
        }
        None => true,
    };
    Ok(
        if includes_all && includes_any && excludes_none && regex_matches {
            IqVerdict::Pass
        } else {
            IqVerdict::Fail
        },
    )
}

pub(crate) fn extract_html_or_svg(response: &str) -> Option<String> {
    const MAX_BYTES: usize = 256 * 1024;
    let mut fenced = None;
    let mut lines = response.lines();
    while let Some(line) = lines.next() {
        let marker = line.trim().to_ascii_lowercase();
        if marker == "```html" || marker == "```svg" {
            let body = lines
                .by_ref()
                .take_while(|line| line.trim() != "```")
                .collect::<Vec<_>>()
                .join("\n");
            if body.len() <= MAX_BYTES && has_markup(&body) {
                fenced = Some(body);
                break;
            }
        }
    }
    if fenced.is_some() {
        return fenced;
    }

    let lower = response.to_ascii_lowercase();
    let (start, close_marker) = [
        ("<!doctype html", "</html>"),
        ("<html", "</html>"),
        ("<svg", "</svg>"),
    ]
    .into_iter()
    .filter_map(|(marker, close)| lower.find(marker).map(|index| (index, close)))
    .min()?;
    let tail = &response[start..];
    let lower_tail = tail.to_ascii_lowercase();
    let end = lower_tail
        .find(close_marker)
        .map(|index| index + close_marker.len())
        .unwrap_or(tail.len());
    if end > MAX_BYTES {
        return None;
    }
    let html = &tail[..end];
    has_markup(html).then(|| html.to_owned())
}

fn has_markup(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.contains("<html") || lower.contains("<svg")
}

pub(crate) fn aggregate_verdict(verdicts: &[IqVerdict]) -> IqVerdict {
    if !verdicts.is_empty()
        && verdicts
            .iter()
            .all(|verdict| *verdict == IqVerdict::TransportError)
    {
        return IqVerdict::TransportError;
    }
    if verdicts.contains(&IqVerdict::Fail) {
        return IqVerdict::Fail;
    }
    if verdicts.contains(&IqVerdict::Degraded) {
        return IqVerdict::Degraded;
    }
    if verdicts.contains(&IqVerdict::JudgeError) {
        return IqVerdict::JudgeError;
    }
    if verdicts.contains(&IqVerdict::Truncated) {
        return IqVerdict::Truncated;
    }
    if verdicts.contains(&IqVerdict::Review) {
        return IqVerdict::Review;
    }
    if !verdicts.is_empty() && verdicts.iter().all(|verdict| *verdict == IqVerdict::Pass) {
        IqVerdict::Pass
    } else {
        IqVerdict::JudgeError
    }
}

pub(crate) struct FingerprintCaseEvaluation<'a> {
    pub trigger: IqTriggerSource,
    pub decision: ProviderIqFingerprintDecision,
    pub top_k: &'a [ProviderIqFingerprintCandidate],
    pub expected_target: Option<&'a str>,
    pub min_confidence: u8,
    pub valid_samples: u8,
    pub transport_failed: bool,
    pub truncated: bool,
    pub bank_version: Option<String>,
}

pub(crate) fn evaluate_fingerprint_case(
    FingerprintCaseEvaluation {
        trigger,
        decision,
        top_k,
        expected_target,
        min_confidence,
        valid_samples,
        transport_failed,
        truncated,
        bank_version,
    }: FingerprintCaseEvaluation<'_>,
) -> (IqVerdict, Option<u8>, String, IqCaseFingerprintResult) {
    let top_k = top_k.iter().take(3).cloned().collect::<Vec<_>>();
    let top = top_k.first();
    let confidence = top.and_then(|candidate| candidate.probability);
    let expected = expected_target
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let result = |matched_expected: Option<bool>| IqCaseFingerprintResult {
        decision,
        expected_target: expected.clone(),
        min_confidence,
        matched_expected,
        predicted_model_id: top.map(|candidate| candidate.model_id.clone()),
        predicted_model_name: top.map(|candidate| candidate.model_name.clone()),
        predicted_family_id: top.map(|candidate| candidate.family_id.clone()),
        predicted_family_name: top.map(|candidate| candidate.family_name.clone()),
        confidence,
        valid_samples,
        total_samples: 3,
        bank_version: bank_version.clone(),
        top_k: top_k.clone(),
    };
    if matches!(
        trigger,
        IqTriggerSource::Scheduled | IqTriggerSource::AbnormalRetry
    ) && bank_version.is_none()
    {
        return (
            IqVerdict::Review,
            None,
            "指纹参考库尚未同步，定时任务跳过下载".into(),
            result(None),
        );
    }
    if transport_failed {
        return (
            IqVerdict::TransportError,
            None,
            "三次指纹采样全部传输失败".into(),
            result(None),
        );
    }
    if valid_samples < 3 && truncated {
        return (
            IqVerdict::Truncated,
            None,
            "指纹采样因输出上限截断".into(),
            result(None),
        );
    }
    let (ProviderIqFingerprintDecision::Scored, Some(expected), Some(top), Some(confidence)) = (
        decision,
        expected.as_deref(),
        top,
        confidence.filter(|value| *value >= f64::from(min_confidence) / 100.0),
    ) else {
        return (
            IqVerdict::Review,
            None,
            "指纹结果无法可靠判定，转人工复核".into(),
            result(None),
        );
    };
    let (scope, value) = expected.split_once(':').unwrap_or(("", expected));
    let value = value.trim().to_lowercase();
    let matches =
        |candidate: &ProviderIqFingerprintCandidate| match scope.to_ascii_lowercase().as_str() {
            "family" => [candidate.family_id.as_str(), candidate.family_name.as_str()]
                .iter()
                .any(|v| v.trim().to_lowercase() == value),
            "model" => [candidate.model_id.as_str(), candidate.model_name.as_str()]
                .iter()
                .any(|v| v.trim().to_lowercase() == value),
            _ => [
                candidate.model_id.as_str(),
                candidate.model_name.as_str(),
                candidate.family_id.as_str(),
                candidate.family_name.as_str(),
            ]
            .iter()
            .any(|v| v.trim().to_lowercase() == value),
        };
    let matched = matches(top);
    if matched {
        (
            IqVerdict::Pass,
            Some(100),
            "指纹与预期模型匹配".into(),
            result(Some(true)),
        )
    } else {
        let actual = format!("{} / {}", top.model_id, top.family_id);
        (
            IqVerdict::Fail,
            Some(0),
            format!(
                "预期目标 {}，实际判定为 {}，置信度 {:.1}%",
                expected,
                actual,
                confidence * 100.0
            ),
            result(Some(false)),
        )
    }
}

pub(crate) struct ManualFingerprintTargetResolution<'a> {
    pub tested_model: &'a str,
    pub configured_model: &'a str,
    pub model_override: Option<&'a str>,
    pub config_expected_target: Option<&'a str>,
    pub config_has_explicit_observation_intent: bool,
    pub reference_models: Option<&'a [FingerprintReferenceModel]>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ResolvedFingerprintTarget {
    pub expected_target: Option<String>,
    pub auto_aligned_missing_in_bank: bool,
}

fn normalize_version_separators(raw: &str) -> String {
    let chars: Vec<char> = raw.trim().to_ascii_lowercase().chars().collect();
    let mut output = String::with_capacity(chars.len());
    for (index, &character) in chars.iter().enumerate() {
        let is_version_sep = matches!(character, '-' | '_')
            && index > 0
            && index + 1 < chars.len()
            && chars[index - 1].is_ascii_digit()
            && chars[index + 1].is_ascii_digit();
        output.push(if is_version_sep { '.' } else { character });
    }
    output
}

fn strip_date_suffix(value: &str) -> Option<&str> {
    if value.len() > 11 {
        let split = value.len() - 11;
        if value.is_char_boundary(split) {
            let bytes = value[split..].as_bytes();
            if bytes[0] == b'-'
                && bytes[1..5].iter().all(u8::is_ascii_digit)
                && bytes[5] == b'-'
                && bytes[6..8].iter().all(u8::is_ascii_digit)
                && bytes[8] == b'-'
                && bytes[9..11].iter().all(u8::is_ascii_digit)
            {
                return Some(&value[..split]);
            }
        }
    }
    if value.len() > 9 {
        let split = value.len() - 9;
        if value.is_char_boundary(split) {
            let bytes = value[split..].as_bytes();
            if bytes[0] == b'-' && bytes[1..9].iter().all(u8::is_ascii_digit) {
                return Some(&value[..split]);
            }
        }
    }
    None
}

fn strip_deterministic_model_suffixes(raw: &str) -> Option<String> {
    let mut current = raw.trim().to_ascii_lowercase();
    let original = current.clone();
    for _ in 0..3 {
        if let Some((head, _)) = current.split_once(':') {
            let trimmed = head.trim();
            if !trimmed.is_empty() && trimmed.len() < current.len() {
                current = trimmed.to_owned();
                continue;
            }
        }
        if let Some(stripped) = strip_date_suffix(&current) {
            let trimmed = stripped.trim_end_matches('-');
            if !trimmed.is_empty() {
                current = trimmed.to_owned();
                continue;
            }
        }
        if let Some(stripped) = current
            .strip_suffix("-thinking")
            .or_else(|| current.strip_suffix("-latest"))
        {
            if !stripped.is_empty() {
                current = stripped.to_owned();
                continue;
            }
        }
        break;
    }
    (current != original && !current.is_empty()).then_some(current)
}

fn expand_model_aliases(model: &FingerprintReferenceModel) -> Vec<String> {
    let mut aliases = Vec::new();
    let mut push_unique = |candidate: String| {
        if !candidate.is_empty() && !aliases.iter().any(|existing| existing == &candidate) {
            aliases.push(candidate);
        }
    };
    push_unique(model.id.trim().to_ascii_lowercase());
    let display = model.display_name.trim().to_ascii_lowercase();
    push_unique(display.clone());
    if display.contains('/') {
        let parts: Vec<&str> = display
            .split('/')
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .collect();
        let prefix = parts
            .first()
            .and_then(|first| {
                first
                    .find(|character: char| character.is_ascii_digit())
                    .map(|idx| &first[..idx])
            })
            .unwrap_or("");
        for part in parts {
            push_unique(part.to_owned());
            if !prefix.is_empty() && part.starts_with(|c: char| c.is_ascii_digit()) {
                push_unique(format!("{prefix}{part}"));
            }
        }
    }
    aliases
}

fn find_unique_model<'a>(
    models: &'a [FingerprintReferenceModel],
    predicate: impl Fn(&FingerprintReferenceModel) -> bool,
) -> Option<&'a FingerprintReferenceModel> {
    let mut found = None;
    for model in models {
        if predicate(model) {
            if found.is_some() {
                return None;
            }
            found = Some(model);
        }
    }
    found
}

fn match_reference_model<'a>(
    tested_model: &str,
    models: &'a [FingerprintReferenceModel],
) -> Option<&'a FingerprintReferenceModel> {
    let trimmed = tested_model.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut base_candidates = vec![trimmed.to_ascii_lowercase()];
    if let Some((_, tail)) = trimmed.rsplit_once('/') {
        let tail_lower = tail.trim().to_ascii_lowercase();
        if !tail_lower.is_empty() && tail_lower != base_candidates[0] {
            base_candidates.push(tail_lower);
        }
    }
    for candidate in &base_candidates {
        if let Some(matched) = find_unique_model(models, |model| {
            expand_model_aliases(model)
                .iter()
                .any(|alias| alias == candidate)
        }) {
            return Some(matched);
        }
    }
    for candidate in &base_candidates {
        let normalized = normalize_version_separators(candidate);
        if let Some(matched) = find_unique_model(models, |model| {
            expand_model_aliases(model)
                .iter()
                .any(|alias| normalize_version_separators(alias) == normalized)
        }) {
            return Some(matched);
        }
    }
    for candidate in &base_candidates {
        if let Some(stripped) = strip_deterministic_model_suffixes(candidate) {
            let normalized = normalize_version_separators(&stripped);
            if let Some(matched) = find_unique_model(models, |model| {
                expand_model_aliases(model).iter().any(|alias| {
                    alias == &stripped || normalize_version_separators(alias) == normalized
                })
            }) {
                return Some(matched);
            }
        }
    }
    None
}

fn match_reference_family<'a>(
    tested_model: &str,
    models: &'a [FingerprintReferenceModel],
) -> Option<&'a str> {
    let trimmed = tested_model.trim();
    let candidate = trimmed
        .rsplit_once('/')
        .map_or(trimmed, |(_, tail)| tail.trim())
        .to_ascii_lowercase();
    if candidate.is_empty() {
        return None;
    }
    let mut matched_family: Option<&'a str> = None;
    for model in models {
        let family = model.family.trim();
        if family.is_empty() {
            continue;
        }
        let family_lower = family.to_ascii_lowercase();
        let is_match = candidate == family_lower
            || candidate.strip_prefix(&family_lower).is_some_and(|rest| {
                rest.starts_with('-')
                    || rest.starts_with('_')
                    || rest.starts_with('.')
                    || rest.starts_with(':')
                    || rest.starts_with(|character: char| character.is_ascii_digit())
            });
        if is_match {
            match matched_family {
                Some(existing) if existing.eq_ignore_ascii_case(family) => {}
                Some(_) => return None,
                None => matched_family = Some(family),
            }
        }
    }
    matched_family
}

fn is_explicit_family_target(target: &str) -> bool {
    target
        .trim()
        .split_once(':')
        .is_some_and(|(scope, _)| scope.trim().eq_ignore_ascii_case("family"))
}

fn is_explicit_model_target(target: &str) -> bool {
    target
        .trim()
        .split_once(':')
        .is_some_and(|(scope, _)| scope.trim().eq_ignore_ascii_case("model"))
}

fn target_matches_model(
    expected_target: &str,
    tested_model: &str,
    reference_models: Option<&[FingerprintReferenceModel]>,
) -> bool {
    let expected = expected_target.trim();
    let tested = tested_model.trim();
    if expected.is_empty() || tested.is_empty() {
        return false;
    }
    let (scope, value) = expected.split_once(':').unwrap_or(("", expected));
    let value_lower = value.trim().to_ascii_lowercase();
    if value_lower.is_empty() {
        return false;
    }
    let tested_lower = tested.to_ascii_lowercase();
    if scope.trim().eq_ignore_ascii_case("family") {
        if let Some(models) = reference_models {
            if let Some(matched) = match_reference_model(tested, models) {
                return matched.family.trim().eq_ignore_ascii_case(&value_lower)
                    || matched
                        .family_name
                        .trim()
                        .eq_ignore_ascii_case(&value_lower);
            }
            if let Some(family) = match_reference_family(tested, models) {
                return family.eq_ignore_ascii_case(&value_lower);
            }
        }
        return tested_lower == value_lower || tested_lower.starts_with(&format!("{value_lower}-"));
    }
    if tested_lower == value_lower
        || normalize_version_separators(tested) == normalize_version_separators(&value_lower)
    {
        return true;
    }
    if let Some(models) = reference_models {
        if let Some(matched) = match_reference_model(tested, models) {
            return matched.id.trim().eq_ignore_ascii_case(&value_lower)
                || matched
                    .display_name
                    .trim()
                    .eq_ignore_ascii_case(&value_lower);
        }
    }
    false
}

pub(crate) fn resolve_manual_fingerprint_expected_target(
    input: ManualFingerprintTargetResolution<'_>,
) -> ResolvedFingerprintTarget {
    let tested = input.tested_model.trim();
    let configured = input.configured_model.trim();
    let override_model = input
        .model_override
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let config_target = input
        .config_expected_target
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let should_align = if let Some(override_model) = override_model {
        let model_overridden = !override_model.eq_ignore_ascii_case(configured);
        if model_overridden {
            true
        } else if let Some(target) = config_target {
            is_explicit_model_target(target)
                && !target_matches_model(target, tested, input.reference_models)
        } else {
            !input.config_has_explicit_observation_intent
        }
    } else {
        config_target.is_none() && !input.config_has_explicit_observation_intent
    };

    if !should_align {
        return ResolvedFingerprintTarget {
            expected_target: config_target.map(str::to_owned),
            auto_aligned_missing_in_bank: false,
        };
    }
    if tested.is_empty() {
        return ResolvedFingerprintTarget {
            expected_target: None,
            auto_aligned_missing_in_bank: false,
        };
    }

    let Some(models) = input.reference_models else {
        return ResolvedFingerprintTarget {
            expected_target: Some(format!("model:{tested}")),
            auto_aligned_missing_in_bank: false,
        };
    };

    if let Some(matched) = match_reference_model(tested, models) {
        return ResolvedFingerprintTarget {
            expected_target: Some(format!("model:{}", matched.id)),
            auto_aligned_missing_in_bank: false,
        };
    }
    if config_target.is_some_and(is_explicit_family_target) {
        if let Some(family) = match_reference_family(tested, models) {
            return ResolvedFingerprintTarget {
                expected_target: Some(format!("family:{family}")),
                auto_aligned_missing_in_bank: false,
            };
        }
    }
    ResolvedFingerprintTarget {
        expected_target: None,
        auto_aligned_missing_in_bank: true,
    }
}

pub(crate) fn fingerprint_finish_reason_truncated(finish_reason: Option<&str>) -> bool {
    finish_reason.is_some_and(|reason| {
        matches!(
            reason.to_ascii_lowercase().as_str(),
            "max_tokens" | "length" | "max_output_tokens"
        )
    })
}

pub(crate) fn judge_config_string(config_json: &str, key: &str) -> Result<Option<String>, String> {
    let config: Value = serde_json::from_str(config_json)
        .map_err(|error| format!("invalid judge config: {error}"))?;
    let Some(value) = config.get(key) else {
        return Ok(None);
    };
    value
        .as_str()
        .map(str::to_owned)
        .map(Some)
        .ok_or_else(|| format!("judge config field {key} must be a string"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candidate() -> ProviderIqFingerprintCandidate {
        ProviderIqFingerprintCandidate {
            model_id: "Model-X".into(),
            model_name: "Model X Name".into(),
            family_id: "Family-X".into(),
            family_name: "Family X Name".into(),
            score: 4.0,
            probability: Some(0.91),
        }
    }

    fn fingerprint(
        decision: ProviderIqFingerprintDecision,
        expected: Option<&str>,
        confidence: Option<f64>,
        trigger: IqTriggerSource,
        cache: bool,
        valid: u8,
        (failed, truncated): (bool, bool),
    ) -> (IqVerdict, Option<u8>, String, IqCaseFingerprintResult) {
        let mut top = candidate();
        top.probability = confidence;
        evaluate_fingerprint_case(FingerprintCaseEvaluation {
            trigger,
            decision,
            top_k: &[top],
            expected_target: expected,
            min_confidence: 85,
            valid_samples: valid,
            transport_failed: failed,
            truncated,
            bank_version: cache.then(|| "v1".into()),
        })
    }

    #[test]
    fn fingerprint_scheduled_without_cache_reviews_without_downloading() {
        let (verdict, score, reason, result) = fingerprint(
            ProviderIqFingerprintDecision::Scored,
            Some("model-x"),
            Some(0.99),
            IqTriggerSource::Scheduled,
            false,
            0,
            (false, false),
        );
        assert_eq!(verdict, IqVerdict::Review);
        assert_eq!(score, None);
        assert!(reason.contains("定时任务跳过下载"));
        assert_eq!(result.total_samples, 3);
    }

    #[test]
    fn fingerprint_transport_and_truncation_precede_scoring() {
        let (verdict, score, _, _) = fingerprint(
            ProviderIqFingerprintDecision::Error,
            Some("model-x"),
            None,
            IqTriggerSource::Manual,
            true,
            0,
            (true, true),
        );
        assert_eq!((verdict, score), (IqVerdict::TransportError, None));
        for finish in ["MAX_TOKENS", "Length", "max_output_tokens"] {
            assert!(fingerprint_finish_reason_truncated(Some(finish)));
            let (verdict, score, _, _) = fingerprint(
                ProviderIqFingerprintDecision::Partial,
                Some("model-x"),
                None,
                IqTriggerSource::Manual,
                true,
                2,
                (false, true),
            );
            assert_eq!((verdict, score), (IqVerdict::Truncated, None));
        }
        assert!(!fingerprint_finish_reason_truncated(Some("stop")));
    }

    #[test]
    fn fingerprint_unscorable_or_uncertain_results_are_review() {
        for decision in [
            ProviderIqFingerprintDecision::Partial,
            ProviderIqFingerprintDecision::Unscorable,
            ProviderIqFingerprintDecision::NotModel,
            ProviderIqFingerprintDecision::Error,
        ] {
            let (verdict, score, _, result) = fingerprint(
                decision,
                Some("model-x"),
                Some(0.99),
                IqTriggerSource::Manual,
                true,
                3,
                (false, false),
            );
            assert_eq!((verdict, score), (IqVerdict::Review, None));
            assert_eq!(result.matched_expected, None);
        }
        assert_eq!(
            fingerprint(
                ProviderIqFingerprintDecision::Scored,
                None,
                Some(0.99),
                IqTriggerSource::Manual,
                true,
                3,
                (false, false)
            )
            .0,
            IqVerdict::Review
        );
        assert_eq!(
            fingerprint(
                ProviderIqFingerprintDecision::Scored,
                Some("model-x"),
                Some(0.84),
                IqTriggerSource::Manual,
                true,
                3,
                (false, false)
            )
            .0,
            IqVerdict::Review
        );
        assert_eq!(
            fingerprint(
                ProviderIqFingerprintDecision::Error,
                Some("model-x"),
                None,
                IqTriggerSource::Manual,
                false,
                0,
                (false, false)
            )
            .0,
            IqVerdict::Review
        );
    }

    #[test]
    fn fingerprint_scored_matches_family_model_and_bare_targets_case_insensitively() {
        for expected in [
            "FAMILY:family-x",
            "family: FAMILY X NAME",
            "MODEL:model-x",
            "model: MODEL X NAME",
            "MODEL-X",
            "Family X Name",
        ] {
            let (verdict, score, _, result) = fingerprint(
                ProviderIqFingerprintDecision::Scored,
                Some(expected),
                Some(0.85),
                IqTriggerSource::Manual,
                true,
                3,
                (false, false),
            );
            assert_eq!((verdict, score), (IqVerdict::Pass, Some(100)), "{expected}");
            assert_eq!(result.matched_expected, Some(true));
        }
    }

    #[test]
    fn fingerprint_scored_mismatch_fails_with_target_actual_and_confidence() {
        let (verdict, score, reason, result) = fingerprint(
            ProviderIqFingerprintDecision::Scored,
            Some("model:other"),
            Some(0.93),
            IqTriggerSource::Manual,
            true,
            3,
            (false, false),
        );
        assert_eq!((verdict, score), (IqVerdict::Fail, Some(0)));
        assert!(
            reason.contains("model:other")
                && reason.contains("Model-X / Family-X")
                && reason.contains("93.0%")
        );
        assert_eq!(result.matched_expected, Some(false));
    }

    #[test]
    fn fingerprint_result_caps_top_k_at_three_and_requires_probability() {
        let candidates = vec![candidate(); 5];
        let (verdict, score, _, result) = evaluate_fingerprint_case(FingerprintCaseEvaluation {
            trigger: IqTriggerSource::Manual,
            decision: ProviderIqFingerprintDecision::Scored,
            top_k: &candidates,
            expected_target: Some("model-x"),
            min_confidence: 85,
            valid_samples: 3,
            transport_failed: false,
            truncated: false,
            bank_version: Some("v1".into()),
        });
        assert_eq!((verdict, score), (IqVerdict::Pass, Some(100)));
        assert_eq!(result.top_k.len(), 3);
        assert_eq!(
            fingerprint(
                ProviderIqFingerprintDecision::Scored,
                Some("model-x"),
                None,
                IqTriggerSource::Manual,
                true,
                3,
                (false, false)
            )
            .0,
            IqVerdict::Review
        );
    }

    #[test]
    fn exact_extracts_capture_group_and_normalizes_number() {
        assert_eq!(
            evaluate_exact(
                "work\nFINAL_ANSWER: 009\n",
                r#"{"expected":"9","extract_regex":"FINAL_ANSWER:\\s*(-?\\d+)","normalize_number":true}"#,
            )
            .unwrap(),
            IqVerdict::Pass
        );
    }

    #[test]
    fn keyword_regex_checks_all_conditions() {
        assert_eq!(
            evaluate_keyword_regex(
                "A=3\nN=2",
                r#"{"must_include_all":["A=3","N=2"],"must_not_include":["A=2"],"match_regex":"(?is)^a=3\\nn=2$"}"#,
            )
            .unwrap(),
            IqVerdict::Pass
        );
        assert_eq!(
            evaluate_keyword_regex("A=2\nN=2", r#"{"must_include_all":["A=3"]}"#).unwrap(),
            IqVerdict::Fail
        );
    }

    #[test]
    fn html_extract_prefers_code_fence_and_limits_content() {
        assert_eq!(
            extract_html_or_svg("hello\n```html\n<html><body>ok</body></html>\n```\n"),
            Some("<html><body>ok</body></html>".into())
        );
        assert!(extract_html_or_svg(&format!("<svg>{}</svg>", "x".repeat(256 * 1024))).is_none());
        assert_eq!(
            extract_html_or_svg("<html><svg></svg><body>complete</body></html>"),
            Some("<html><svg></svg><body>complete</body></html>".into())
        );
    }

    #[test]
    fn judge_error_is_not_hidden_by_a_pass() {
        assert_eq!(
            aggregate_verdict(&[IqVerdict::Pass, IqVerdict::JudgeError]),
            IqVerdict::JudgeError
        );
    }

    #[test]
    fn strict_unique_line_requires_valid_consistent_conclusions() {
        let config = r#"{"expected":"21","normalize_number":true,"strict_unique_line":true}"#;
        assert_eq!(
            evaluate_exact("最终答案：**21**", config).unwrap(),
            IqVerdict::Pass
        );
        assert_eq!(
            evaluate_exact("最终答案：21\n最终答案：21", config).unwrap(),
            IqVerdict::Pass
        );
        assert_eq!(
            evaluate_exact("最终答案：+00021.00", config).unwrap(),
            IqVerdict::Pass
        );
        assert_eq!(
            evaluate_exact("最终答案：21\n最终答案：22", config).unwrap(),
            IqVerdict::Review
        );
        assert_eq!(
            evaluate_exact("答案是 21", config).unwrap(),
            IqVerdict::Review
        );
        assert_eq!(
            evaluate_exact("最终答案：不确定", config).unwrap(),
            IqVerdict::Review
        );
    }

    #[test]
    fn aggregate_prioritizes_truncation_and_review_after_judge_errors() {
        assert_eq!(
            aggregate_verdict(&[IqVerdict::Pass, IqVerdict::Truncated]),
            IqVerdict::Truncated
        );
        assert_eq!(
            aggregate_verdict(&[IqVerdict::Review, IqVerdict::Truncated]),
            IqVerdict::Truncated
        );
        assert_eq!(aggregate_verdict(&[IqVerdict::Review]), IqVerdict::Review);
        assert_eq!(
            aggregate_verdict(&[IqVerdict::JudgeError, IqVerdict::Truncated]),
            IqVerdict::JudgeError
        );
        assert_eq!(
            aggregate_verdict(&[IqVerdict::Degraded, IqVerdict::Truncated]),
            IqVerdict::Degraded
        );
        assert_eq!(
            aggregate_verdict(&[IqVerdict::Fail, IqVerdict::Review]),
            IqVerdict::Fail
        );
        assert_eq!(
            aggregate_verdict(&[IqVerdict::TransportError, IqVerdict::TransportError]),
            IqVerdict::TransportError
        );
        assert_eq!(aggregate_verdict(&[]), IqVerdict::JudgeError);
    }

    #[test]
    fn output_limit_only_marks_incomplete_answers_as_truncated() {
        let config = r#"{"expected":"21","strict_unique_line":true}"#;
        for (answer, truncated) in [
            ("计算到一半", true),
            ("最终答案：21", false),
            ("最终答案：22", false),
        ] {
            let verdict = evaluate_exact(answer, config).unwrap();
            let complete = has_complete_exact_answer(answer, config, verdict).unwrap();
            assert_eq!(is_truncated(Some("max_tokens"), complete), truncated);
        }
        assert!(is_truncated(Some("length"), false));
        assert!(!is_truncated(Some("content_filter"), false));
    }

    fn reference_models() -> Vec<FingerprintReferenceModel> {
        vec![
            FingerprintReferenceModel {
                id: "gpt-6.2-sol".into(),
                display_name: "gpt-6.2-sol".into(),
                family: "gpt".into(),
                family_name: "GPT".into(),
            },
            FingerprintReferenceModel {
                id: "gpt-6.3-astra".into(),
                display_name: "gpt-6.3-astra".into(),
                family: "gpt".into(),
                family_name: "GPT".into(),
            },
            FingerprintReferenceModel {
                id: "gpt-6-astra".into(),
                display_name: "gpt-6-astra/6.1-sol".into(),
                family: "gpt".into(),
                family_name: "GPT".into(),
            },
            FingerprintReferenceModel {
                id: "claude-sonnet-4.6".into(),
                display_name: "claude-sonnet-4.6".into(),
                family: "claude".into(),
                family_name: "Claude".into(),
            },
            FingerprintReferenceModel {
                id: "deepseek-v4.1-flash".into(),
                display_name: "deepseek-v4.1-flash".into(),
                family: "deepseek".into(),
                family_name: "DeepSeek".into(),
            },
            FingerprintReferenceModel {
                id: "deepseek-v4.1-flash-1214".into(),
                display_name: "deepseek-v4.1-flash-1214".into(),
                family: "deepseek".into(),
                family_name: "DeepSeek".into(),
            },
        ]
    }

    #[test]
    fn manual_fingerprint_target_aligns_to_overridden_model_and_aliases() {
        let models = reference_models();

        let aligned =
            resolve_manual_fingerprint_expected_target(ManualFingerprintTargetResolution {
                tested_model: "gpt-6.3-astra",
                configured_model: "gpt-6.2-sol",
                model_override: Some("gpt-6.3-astra"),
                config_expected_target: Some("model:gpt-6.2-sol"),
                config_has_explicit_observation_intent: true,
                reference_models: Some(&models),
            });
        assert_eq!(
            aligned,
            ResolvedFingerprintTarget {
                expected_target: Some("model:gpt-6.3-astra".into()),
                auto_aligned_missing_in_bank: false,
            }
        );

        for (input_model, expected_id) in [
            ("openai/gpt-6.3-astra", "model:gpt-6.3-astra"),
            ("gpt-6.1-sol", "model:gpt-6-astra"),
            ("claude-sonnet-4-6", "model:claude-sonnet-4.6"),
            ("claude-sonnet-4-6-20260514", "model:claude-sonnet-4.6"),
            ("claude-sonnet-4-6-thinking", "model:claude-sonnet-4.6"),
            ("gpt-6.3-astra:thinking", "model:gpt-6.3-astra"),
            ("deepseek-v4.1-flash-1214", "model:deepseek-v4.1-flash-1214"),
        ] {
            let resolved =
                resolve_manual_fingerprint_expected_target(ManualFingerprintTargetResolution {
                    tested_model: input_model,
                    configured_model: "gpt-6.2-sol",
                    model_override: Some(input_model),
                    config_expected_target: Some("model:gpt-6.2-sol"),
                    config_has_explicit_observation_intent: true,
                    reference_models: Some(&models),
                });
            assert_eq!(
                resolved.expected_target.as_deref(),
                Some(expected_id),
                "{input_model}"
            );
            assert!(!resolved.auto_aligned_missing_in_bank);
        }
    }

    #[test]
    fn manual_fingerprint_target_handles_unlisted_models_and_preserves_explicit_config() {
        let models = reference_models();

        // Unknown overridden model falls back to observation instead of failing against old 6.2S target.
        let unlisted =
            resolve_manual_fingerprint_expected_target(ManualFingerprintTargetResolution {
                tested_model: "my-custom-model",
                configured_model: "gpt-6.2-sol",
                model_override: Some("my-custom-model"),
                config_expected_target: Some("model:gpt-6.2-sol"),
                config_has_explicit_observation_intent: true,
                reference_models: Some(&models),
            });
        assert_eq!(
            unlisted,
            ResolvedFingerprintTarget {
                expected_target: None,
                auto_aligned_missing_in_bank: true,
            }
        );

        // Family target stays family-scoped when overridden model is unlisted but matches a bank family.
        let family_fallback =
            resolve_manual_fingerprint_expected_target(ManualFingerprintTargetResolution {
                tested_model: "claude-opus-9.9",
                configured_model: "gpt-6.2-sol",
                model_override: Some("claude-opus-9.9"),
                config_expected_target: Some("family:gpt"),
                config_has_explicit_observation_intent: true,
                reference_models: Some(&models),
            });
        assert_eq!(
            family_fallback,
            ResolvedFingerprintTarget {
                expected_target: Some("family:claude".into()),
                auto_aligned_missing_in_bank: false,
            }
        );

        // Without override, explicit configured target is preserved as-is.
        let preserved =
            resolve_manual_fingerprint_expected_target(ManualFingerprintTargetResolution {
                tested_model: "gpt-6.2-sol",
                configured_model: "gpt-6.2-sol",
                model_override: None,
                config_expected_target: Some("family:gpt"),
                config_has_explicit_observation_intent: true,
                reference_models: Some(&models),
            });
        assert_eq!(preserved.expected_target.as_deref(), Some("family:gpt"));

        // Explicit scheduled observation-only config (None) stays None when not overriding model.
        let observe_only =
            resolve_manual_fingerprint_expected_target(ManualFingerprintTargetResolution {
                tested_model: "gpt-6.2-sol",
                configured_model: "gpt-6.2-sol",
                model_override: None,
                config_expected_target: None,
                config_has_explicit_observation_intent: true,
                reference_models: Some(&models),
            });
        assert_eq!(
            observe_only,
            ResolvedFingerprintTarget {
                expected_target: None,
                auto_aligned_missing_in_bank: false,
            }
        );

        // Ad-hoc custom fingerprint run on a provider without scheduled fingerprint config aligns automatically.
        let adhoc = resolve_manual_fingerprint_expected_target(ManualFingerprintTargetResolution {
            tested_model: "gpt-6.3-astra",
            configured_model: "gpt-6.3-astra",
            model_override: None,
            config_expected_target: None,
            config_has_explicit_observation_intent: false,
            reference_models: Some(&models),
        });
        assert_eq!(
            adhoc.expected_target.as_deref(),
            Some("model:gpt-6.3-astra")
        );
    }
}
