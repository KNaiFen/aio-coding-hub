use super::types::IqVerdict;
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
}
