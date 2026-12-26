//! Usage: Parse upstream usage/model information from JSON and SSE streams.

use crate::domain::provider_models::REMOTE_MODEL_ID_MAX_BYTES;
use crate::shared::cli_key::CliKey;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::LazyLock;

const STREAM_INTERNAL_ERROR_MESSAGE_MAX_CHARS: usize = 2_048;
const STREAM_INTERNAL_ERROR_SHORT_FIELD_MAX_CHARS: usize = 512;

static STREAM_ERROR_BEARER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(\bbearer\s+)([^\s,;\"']+)"#).expect("valid stream-error bearer regex")
});
static STREAM_ERROR_SECRET_ASSIGNMENT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?i)([\"']?(?:access[_-]?token|refresh[_-]?token|client[_-]?secret|api[_-]?key|authorization|token)[\"']?\s*[:=]\s*[\"']?)([^\s,;&\"']+)"#,
    )
        .expect("valid stream-error secret assignment regex")
});
static STREAM_ERROR_KEYLIKE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:sk|sk-proj|ghp|github_pat|xox[baprs])[-_][a-z0-9_-]{12,}\b")
        .expect("valid stream-error key regex")
});

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct StreamInternalErrorEvidence {
    pub event_type: String,
    pub error_type: Option<String>,
    pub error_code: Option<String>,
    pub message: Option<String>,
    pub classification: String,
    pub matched_keyword: Option<String>,
    pub disposition: String,
    pub truncated: bool,
}

impl StreamInternalErrorEvidence {
    pub(crate) fn redact_diagnostics(&mut self) {
        self.event_type = "[REDACTED]".to_string();
        self.error_type = None;
        self.error_code = None;
        self.message = None;
        self.matched_keyword = None;
    }

    pub fn is_retryable(&self) -> bool {
        self.classification == "retryable"
    }

    pub fn set_disposition(&mut self, disposition: &str) {
        let (disposition, truncated) =
            bounded_stream_error_text(disposition, STREAM_INTERNAL_ERROR_SHORT_FIELD_MAX_CHARS);
        self.disposition = disposition;
        self.truncated |= truncated;
    }
}

#[derive(Debug, Clone)]
struct StreamInternalErrorClassifier {
    enabled: bool,
    retry_keywords: Vec<String>,
    non_retry_keywords: Vec<String>,
}

fn normalize_stream_error_message(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn redact_stream_error_message(value: &str) -> String {
    let bearer = STREAM_ERROR_BEARER_RE.replace_all(value, "$1[REDACTED]");
    let assigned = STREAM_ERROR_SECRET_ASSIGNMENT_RE.replace_all(&bearer, "$1[REDACTED]");
    STREAM_ERROR_KEYLIKE_RE
        .replace_all(&assigned, "[REDACTED]")
        .into_owned()
}

fn bounded_stream_error_text(value: &str, max_chars: usize) -> (String, bool) {
    let normalized = normalize_stream_error_message(value);
    let redacted = redact_stream_error_message(&normalized);
    let truncated = redacted.chars().count() > max_chars;
    (redacted.chars().take(max_chars).collect(), truncated)
}

fn is_codex_stream_terminal_type(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "error" | "response.error" | "response.failed" | "response.incomplete"
    )
}

fn stream_terminal_type(event_name: &str, data: &Value) -> Option<String> {
    if let Some(event_type) = data
        .get("type")
        .and_then(Value::as_str)
        .filter(|value| is_codex_stream_terminal_type(value))
    {
        return Some(event_type.trim().to_ascii_lowercase());
    }
    is_codex_stream_terminal_type(event_name).then(|| event_name.trim().to_ascii_lowercase())
}

fn stream_error_field<'a>(data: &'a Value, field: &str) -> Option<&'a str> {
    data.get("error")
        .and_then(|error| error.get(field))
        .and_then(Value::as_str)
        .or_else(|| {
            data.get("response")
                .and_then(|response| response.get("error"))
                .and_then(|error| error.get(field))
                .and_then(Value::as_str)
        })
        .or_else(|| {
            data.get(field)
                .and_then(Value::as_str)
                .filter(|value| field != "type" || !is_codex_stream_terminal_type(value))
        })
}

fn stream_error_message(data: &Value) -> Option<&str> {
    stream_error_field(data, "message").or_else(|| {
        data.get("response")
            .and_then(|response| response.get("incomplete_details"))
            .and_then(|details| details.get("reason"))
            .and_then(Value::as_str)
            .or_else(|| {
                data.get("incomplete_details")
                    .and_then(|details| details.get("reason"))
                    .and_then(Value::as_str)
            })
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StreamPrefixOutputKind {
    None,
    ReasoningOnly,
    Visible,
}

fn non_empty_value(value: Option<&Value>) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|text| !text.trim().is_empty())
}

fn responses_item_has_visible_output(item: &Value) -> bool {
    let Some(obj) = item.as_object() else {
        return false;
    };
    match obj.get("type").and_then(Value::as_str) {
        Some(kind) if kind.contains("reasoning") => return false,
        Some("custom_tool_call") => {
            return non_empty_value(obj.get("input"))
                || (non_empty_value(obj.get("name")) && non_empty_value(obj.get("call_id")));
        }
        Some("function_call" | "function_call_output" | "tool_call" | "tool_result") => {
            return true;
        }
        Some("output_text" | "text") => {
            return non_empty_value(obj.get("text"));
        }
        Some("refusal") => {
            return non_empty_value(obj.get("refusal"));
        }
        Some(_) | None => {}
    }
    if non_empty_value(obj.get("output_text"))
        || non_empty_value(obj.get("text"))
        || non_empty_value(obj.get("refusal"))
    {
        return true;
    }
    obj.get("content")
        .and_then(Value::as_array)
        .is_some_and(|content| content.iter().any(responses_item_has_visible_output))
}

fn responses_item_has_reasoning_output(item: &Value) -> bool {
    let Some(obj) = item.as_object() else {
        return false;
    };
    let is_reasoning_item = obj
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind.contains("reasoning"));
    if is_reasoning_item && non_empty_value(obj.get("reasoning")) {
        return true;
    }
    obj.get("summary")
        .and_then(Value::as_array)
        .is_some_and(|parts| parts.iter().any(|part| non_empty_value(part.get("text"))))
}

fn responses_output_kind(data: &Value) -> StreamPrefixOutputKind {
    let event_type = data.get("type").and_then(Value::as_str).unwrap_or_default();
    if (matches!(
        event_type,
        "response.output_text.delta"
            | "response.refusal.delta"
            | "response.function_call_arguments.delta"
            | "response.custom_tool_call_input.delta"
    ) && non_empty_value(data.get("delta")))
        || (matches!(
            event_type,
            "response.output_text.done" | "response.refusal.done"
        ) && (non_empty_value(data.get("text")) || non_empty_value(data.get("refusal"))))
        || (event_type == "response.custom_tool_call_input.done"
            && non_empty_value(data.get("input")))
    {
        return StreamPrefixOutputKind::Visible;
    }
    let mut reasoning = (matches!(
        event_type,
        "response.reasoning_summary_text.delta" | "response.reasoning_text.delta"
    ) && non_empty_value(data.get("delta")))
        || (matches!(
            event_type,
            "response.reasoning_summary_text.done" | "response.reasoning_text.done"
        ) && non_empty_value(data.get("text")));
    let mut visible = false;
    for item in data
        .get("item")
        .into_iter()
        .chain(
            data.get("output")
                .and_then(Value::as_array)
                .into_iter()
                .flatten(),
        )
        .chain(
            data.get("response")
                .and_then(|response| response.get("output"))
                .and_then(Value::as_array)
                .into_iter()
                .flatten(),
        )
    {
        if responses_item_has_visible_output(item) {
            visible = true;
        }
        if responses_item_has_reasoning_output(item) {
            reasoning = true;
        }
    }
    if visible {
        StreamPrefixOutputKind::Visible
    } else if reasoning {
        StreamPrefixOutputKind::ReasoningOnly
    } else {
        StreamPrefixOutputKind::None
    }
}

pub(crate) fn classify_stream_prefix_output(
    protocol_key: &str,
    data: &Value,
) -> StreamPrefixOutputKind {
    match protocol_key {
        "openai_responses" | "codex" | "grok" => responses_output_kind(data),
        "anthropic_messages" | "claude" => {
            let kind = data.get("type").and_then(Value::as_str).unwrap_or_default();
            match kind {
                "content_block_delta" => match data["delta"]["type"].as_str() {
                    Some("text_delta") if non_empty_value(data.pointer("/delta/text")) => {
                        StreamPrefixOutputKind::Visible
                    }
                    Some("input_json_delta")
                        if non_empty_value(data.pointer("/delta/partial_json")) =>
                    {
                        StreamPrefixOutputKind::Visible
                    }
                    Some("thinking_delta") if non_empty_value(data.pointer("/delta/thinking")) => {
                        StreamPrefixOutputKind::ReasoningOnly
                    }
                    _ => StreamPrefixOutputKind::None,
                },
                "content_block_start" if data["content_block"]["type"] == "tool_use" => {
                    StreamPrefixOutputKind::Visible
                }
                "content_block_start"
                    if data["content_block"]["type"] == "text"
                        && non_empty_value(data.pointer("/content_block/text")) =>
                {
                    StreamPrefixOutputKind::Visible
                }
                "content_block_start"
                    if data["content_block"]["type"] == "thinking"
                        && non_empty_value(data.pointer("/content_block/thinking")) =>
                {
                    StreamPrefixOutputKind::ReasoningOnly
                }
                _ => StreamPrefixOutputKind::None,
            }
        }
        "openai_chat" => {
            let choices = data.get("choices").and_then(Value::as_array);
            let mut reasoning = false;
            for choice in choices.into_iter().flatten() {
                let delta = &choice["delta"];
                if non_empty_value(delta.get("content"))
                    || delta
                        .get("tool_calls")
                        .and_then(Value::as_array)
                        .is_some_and(|calls| !calls.is_empty())
                    || delta
                        .get("function_call")
                        .and_then(Value::as_object)
                        .is_some_and(|call| !call.is_empty())
                    || non_empty_value(delta.get("refusal"))
                {
                    return StreamPrefixOutputKind::Visible;
                }
                reasoning |= non_empty_value(delta.get("reasoning_content"))
                    || non_empty_value(delta.get("reasoning"));
            }
            if reasoning {
                StreamPrefixOutputKind::ReasoningOnly
            } else {
                StreamPrefixOutputKind::None
            }
        }
        "gemini_generate_content" | "gemini" => {
            let value = data.get("response").unwrap_or(data);
            let mut reasoning = false;
            for part in value
                .pointer("/candidates")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .flat_map(|candidate| {
                    candidate
                        .pointer("/content/parts")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                })
            {
                if value_has_generated_content(part.get("functionCall"))
                    || value_has_generated_content(part.get("inlineData"))
                {
                    return StreamPrefixOutputKind::Visible;
                }
                if non_empty_value(part.get("text")) {
                    if part.get("thought").and_then(Value::as_bool) == Some(true) {
                        reasoning = true;
                    } else {
                        return StreamPrefixOutputKind::Visible;
                    }
                }
            }
            if reasoning {
                StreamPrefixOutputKind::ReasoningOnly
            } else {
                StreamPrefixOutputKind::None
            }
        }
        _ => StreamPrefixOutputKind::None,
    }
}

fn error_value_text(error: &Value, key: &str) -> Option<String> {
    error.get(key).and_then(|value| {
        value
            .as_str()
            .map(str::to_owned)
            .or_else(|| value.as_i64().map(|number| number.to_string()))
            .or_else(|| value.as_u64().map(|number| number.to_string()))
    })
}

fn non_empty_error_object(value: Option<&Value>) -> Option<&Value> {
    value.filter(|entry| entry.as_object().is_some_and(|object| !object.is_empty()))
}

#[allow(clippy::too_many_arguments)]
pub fn classify_stream_internal_error(
    protocol_key: &str,
    event_name: &str,
    data: &Value,
    enabled: bool,
    retry_keywords: &[String],
    non_retry_keywords: &[String],
    disposition: &str,
) -> Option<StreamInternalErrorEvidence> {
    let (event_type, error_type, error_code, message) = match protocol_key {
        "openai_responses" | "codex" | "grok" => {
            let event_type = stream_terminal_type(event_name, data)?;
            (
                event_type,
                stream_error_field(data, "type").map(str::to_owned),
                stream_error_field(data, "code").map(str::to_owned),
                stream_error_message(data).map(str::to_owned),
            )
        }
        "anthropic_messages" | "claude" | "openai_chat" => {
            let error = non_empty_error_object(data.get("error"));
            if event_name != "error"
                && data.get("type").and_then(Value::as_str) != Some("error")
                && error.is_none()
            {
                return None;
            }
            (
                if event_name == "error" {
                    event_name.to_owned()
                } else {
                    "error".to_owned()
                },
                error.and_then(|value| error_value_text(value, "type")),
                error.and_then(|value| error_value_text(value, "code")),
                error.and_then(|value| error_value_text(value, "message")),
            )
        }
        "gemini_generate_content" | "gemini" => {
            let root = data.get("response").unwrap_or(data);
            let error = non_empty_error_object(data.get("error"))
                .or_else(|| non_empty_error_object(root.get("error")));
            if event_name != "error" && error.is_none() {
                return None;
            }
            (
                if event_name == "error" {
                    event_name.to_owned()
                } else {
                    "error".to_owned()
                },
                error
                    .and_then(|value| error_value_text(value, "status"))
                    .or_else(|| error.and_then(|value| error_value_text(value, "type"))),
                error.and_then(|value| error_value_text(value, "code")),
                error.and_then(|value| error_value_text(value, "message")),
            )
        }
        _ => {
            if event_name != "error" && data.get("type").and_then(Value::as_str) != Some("error") {
                return None;
            }
            (
                "error".to_owned(),
                stream_error_field(data, "type").map(str::to_owned),
                stream_error_field(data, "code").map(str::to_owned),
                stream_error_message(data).map(str::to_owned),
            )
        }
    };
    let raw_data_type = data.get("type").and_then(Value::as_str);
    let searchable = [
        Some(event_name),
        raw_data_type,
        Some(event_type.as_str()),
        error_type.as_deref(),
        error_code.as_deref(),
        message.as_deref(),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join("\n")
    .to_lowercase();
    let retry_match = retry_keywords
        .iter()
        .find(|keyword| !keyword.trim().is_empty() && searchable.contains(&keyword.to_lowercase()));
    let non_retry_match = non_retry_keywords
        .iter()
        .find(|keyword| !keyword.trim().is_empty() && searchable.contains(&keyword.to_lowercase()));
    let (classification, matched_keyword) = if !enabled {
        ("disabled", None)
    } else if let Some(keyword) = retry_match {
        ("retryable", Some(keyword.as_str()))
    } else if let Some(keyword) = non_retry_match {
        ("non_retryable", Some(keyword.as_str()))
    } else {
        ("unknown", None)
    };
    let mut truncated = false;
    let bound = |value: Option<&str>, max: usize, truncated: &mut bool| {
        value.map(|value| {
            let (value, was_truncated) = bounded_stream_error_text(value, max);
            *truncated |= was_truncated;
            value
        })
    };
    let (event_type, was_truncated) =
        bounded_stream_error_text(&event_type, STREAM_INTERNAL_ERROR_SHORT_FIELD_MAX_CHARS);
    truncated |= was_truncated;
    let error_type = bound(
        error_type.as_deref(),
        STREAM_INTERNAL_ERROR_SHORT_FIELD_MAX_CHARS,
        &mut truncated,
    );
    let error_code = bound(
        error_code.as_deref(),
        STREAM_INTERNAL_ERROR_SHORT_FIELD_MAX_CHARS,
        &mut truncated,
    );
    let message = bound(
        message.as_deref(),
        STREAM_INTERNAL_ERROR_MESSAGE_MAX_CHARS,
        &mut truncated,
    );
    let matched_keyword = bound(
        matched_keyword,
        STREAM_INTERNAL_ERROR_SHORT_FIELD_MAX_CHARS,
        &mut truncated,
    );
    let (disposition, was_truncated) =
        bounded_stream_error_text(disposition, STREAM_INTERNAL_ERROR_SHORT_FIELD_MAX_CHARS);
    Some(StreamInternalErrorEvidence {
        event_type,
        error_type,
        error_code,
        message,
        classification: classification.to_string(),
        matched_keyword,
        disposition,
        truncated: truncated || was_truncated,
    })
}

#[cfg(test)]
pub fn classify_codex_stream_internal_error(
    event_name: &str,
    data: &Value,
    enabled: bool,
    retry_keywords: &[String],
    non_retry_keywords: &[String],
    disposition: &str,
) -> Option<StreamInternalErrorEvidence> {
    classify_stream_internal_error(
        "openai_responses",
        event_name,
        data,
        enabled,
        retry_keywords,
        non_retry_keywords,
        disposition,
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UsageSemantics {
    OpenAi,
    Claude,
    Gemini,
    Other,
}

impl UsageSemantics {
    fn from_cli_key(cli_key: &str) -> Self {
        match cli_key {
            "openai_responses" | "openai_chat" => return Self::OpenAi,
            "anthropic_messages" => return Self::Claude,
            "gemini_generate_content" => return Self::Gemini,
            _ => {}
        }
        match CliKey::parse(cli_key) {
            Ok(CliKey::Codex | CliKey::Grok) => Self::OpenAi,
            Ok(CliKey::Claude) => Self::Claude,
            Ok(CliKey::Gemini) => Self::Gemini,
            Err(_) => Self::Other,
        }
    }
}

const OPENAI_CACHE_CREATION_ALIASES: [&str; 8] = [
    "/cache_creation_input_tokens",
    "/cache_write_input_tokens",
    "/cache_creation_tokens",
    "/cache_write_tokens",
    "/input_tokens_details/cache_creation_tokens",
    "/input_tokens_details/cache_write_tokens",
    "/prompt_tokens_details/cache_creation_tokens",
    "/prompt_tokens_details/cache_write_tokens",
];

#[derive(Debug, Clone, Default)]
pub struct UsageMetrics {
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub cache_read_input_tokens: Option<i64>,
    pub cache_creation_input_tokens: Option<i64>,
    pub cache_creation_5m_input_tokens: Option<i64>,
    pub cache_creation_1h_input_tokens: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct UsageExtract {
    pub metrics: UsageMetrics,
    pub usage_json: String,
}

fn as_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(n) => n
            .as_i64()
            .or_else(|| n.as_u64().and_then(|v| i64::try_from(v).ok())),
        _ => None,
    }
}

fn object_i64(obj: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<i64> {
    keys.iter().find_map(|key| as_i64(obj.get(*key)))
}

fn nested_object_i64(
    obj: &serde_json::Map<String, Value>,
    container_keys: &[&str],
    value_keys: &[&str],
) -> Option<i64> {
    container_keys.iter().find_map(|container_key| {
        obj.get(*container_key)
            .and_then(|v| v.as_object())
            .and_then(|m| object_i64(m, value_keys))
    })
}

pub(crate) fn extract_openai_cache_creation_input_tokens(value: &Value) -> Option<i64> {
    let mut saw_zero = false;

    for pointer in OPENAI_CACHE_CREATION_ALIASES {
        let Some(tokens) = as_i64(value.pointer(pointer)).filter(|tokens| *tokens >= 0) else {
            continue;
        };
        if tokens > 0 {
            return Some(tokens);
        }
        saw_zero = true;
    }

    saw_zero.then_some(0)
}

fn has_any_metric(metrics: &UsageMetrics) -> bool {
    metrics.input_tokens.is_some()
        || metrics.output_tokens.is_some()
        || metrics.total_tokens.is_some()
        || metrics.reasoning_tokens.is_some()
        || metrics.cache_read_input_tokens.is_some()
        || metrics.cache_creation_input_tokens.is_some()
        || metrics.cache_creation_5m_input_tokens.is_some()
        || metrics.cache_creation_1h_input_tokens.is_some()
}

fn normalize_usage_json(metrics: &UsageMetrics) -> String {
    let mut obj = serde_json::Map::new();

    if let Some(v) = metrics.input_tokens {
        obj.insert("input_tokens".to_string(), json!(v));
    }
    if let Some(v) = metrics.output_tokens {
        obj.insert("output_tokens".to_string(), json!(v));
    }
    if let Some(v) = metrics.total_tokens {
        obj.insert("total_tokens".to_string(), json!(v));
    }
    if let Some(v) = metrics.reasoning_tokens {
        obj.insert(
            "output_tokens_details".to_string(),
            json!({ "reasoning_tokens": v }),
        );
    }
    if let Some(v) = metrics.cache_read_input_tokens {
        obj.insert("cache_read_input_tokens".to_string(), json!(v));
    }
    if let Some(v) = metrics.cache_creation_input_tokens {
        obj.insert("cache_creation_input_tokens".to_string(), json!(v));
    }
    if let Some(v) = metrics.cache_creation_5m_input_tokens {
        obj.insert("cache_creation_5m_input_tokens".to_string(), json!(v));
    }
    if let Some(v) = metrics.cache_creation_1h_input_tokens {
        obj.insert("cache_creation_1h_input_tokens".to_string(), json!(v));
    }

    Value::Object(obj).to_string()
}

fn sanitize_model(model: &str) -> Option<String> {
    let model = model.trim();
    if model.is_empty() {
        return None;
    }
    if model.len() <= REMOTE_MODEL_ID_MAX_BYTES {
        return Some(model.to_string());
    }

    let mut end = REMOTE_MODEL_ID_MAX_BYTES;
    while !model.is_char_boundary(end) {
        end -= 1;
    }
    Some(model[..end].to_string())
}

fn sanitize_reasoning_effort(effort: &str) -> Option<String> {
    let effort = effort.trim();
    if effort.is_empty() {
        return None;
    }

    // Effort names are short ASCII protocol values. Keep future values visible,
    // but bound untrusted upstream strings before retaining them in a tracker.
    let mut end = effort.len().min(64);
    while !effort.is_char_boundary(end) {
        end -= 1;
    }
    Some(effort[..end].to_ascii_lowercase())
}

fn extract_model_from_json_value(value: &Value) -> Option<String> {
    if let Some(model) = value.get("model").and_then(|v| v.as_str()) {
        return sanitize_model(model);
    }

    if let Some(model) = value
        .get("message")
        .and_then(|v| v.as_object())
        .and_then(|m| m.get("model"))
        .and_then(|v| v.as_str())
    {
        return sanitize_model(model);
    }

    if let Some(model) = value
        .get("response")
        .and_then(|v| v.as_object())
        .and_then(|m| m.get("model"))
        .and_then(|v| v.as_str())
    {
        return sanitize_model(model);
    }

    None
}

fn extract_reasoning_effort_from_json_value(value: &Value) -> Option<String> {
    let direct = value
        .get("reasoning")
        .and_then(Value::as_object)
        .and_then(|reasoning| reasoning.get("effort"))
        .and_then(Value::as_str)
        .or_else(|| value.get("reasoning_effort").and_then(Value::as_str))
        .or_else(|| value.get("reasoningEffort").and_then(Value::as_str));
    if let Some(effort) = direct.and_then(sanitize_reasoning_effort) {
        return Some(effort);
    }

    for container in ["response", "message"] {
        if let Some(effort) = value
            .get(container)
            .and_then(extract_reasoning_effort_from_json_value)
        {
            return Some(effort);
        }
    }

    None
}

pub fn parse_model_from_json_bytes(body: &[u8]) -> Option<String> {
    let value: Value = serde_json::from_slice(body).ok()?;

    // The input `value` might be a full response, a partial wrapper, or an SSE data payload.
    if let Some(model) = extract_model_from_json_value(&value) {
        return Some(model);
    }

    // Object root: try common containers.
    if let Some(obj) = value.as_object() {
        if let Some(model) = obj.get("message").and_then(extract_model_from_json_value) {
            return Some(model);
        }
        if let Some(model) = obj.get("response").and_then(extract_model_from_json_value) {
            return Some(model);
        }
    }

    None
}

#[cfg(test)]
pub fn parse_reasoning_effort_from_json_bytes(body: &[u8]) -> Option<String> {
    let value: Value = serde_json::from_slice(body).ok()?;
    extract_reasoning_effort_from_json_value(&value)
}

fn extract_usage_metrics(value: &Value, semantics: UsageSemantics) -> Option<UsageMetrics> {
    let obj = value.as_object()?;

    let mut metrics = UsageMetrics::default();

    // OpenAI ChatCompletions: {prompt_tokens, completion_tokens, total_tokens}
    metrics.input_tokens = metrics
        .input_tokens
        .or_else(|| as_i64(obj.get("prompt_tokens")));
    metrics.output_tokens = metrics
        .output_tokens
        .or_else(|| as_i64(obj.get("completion_tokens")));
    metrics.total_tokens = metrics
        .total_tokens
        .or_else(|| as_i64(obj.get("total_tokens")));
    metrics.reasoning_tokens = metrics.reasoning_tokens.or_else(|| {
        nested_object_i64(
            obj,
            &["completion_tokens_details", "completionTokensDetails"],
            &["reasoning_tokens", "reasoningTokens", "reasoningTokenCount"],
        )
    });

    // OpenAI Responses API: {input_tokens, output_tokens, total_tokens}
    metrics.input_tokens = metrics
        .input_tokens
        .or_else(|| as_i64(obj.get("input_tokens")));
    metrics.output_tokens = metrics
        .output_tokens
        .or_else(|| as_i64(obj.get("output_tokens")));
    metrics.total_tokens = metrics
        .total_tokens
        .or_else(|| as_i64(obj.get("total_tokens")));
    metrics.reasoning_tokens = metrics.reasoning_tokens.or_else(|| {
        nested_object_i64(
            obj,
            &["output_tokens_details", "outputTokensDetails"],
            &["reasoning_tokens", "reasoningTokens", "reasoningTokenCount"],
        )
    });
    metrics.reasoning_tokens = metrics.reasoning_tokens.or_else(|| {
        object_i64(
            obj,
            &[
                "reasoning_tokens",
                "reasoningTokens",
                "reasoningTokenCount",
                "thinking_tokens",
                "thinkingTokens",
            ],
        )
    });

    // OpenAI detail: input_tokens_details.cached_tokens OR prompt_tokens_details.cached_tokens
    metrics.cache_read_input_tokens = metrics.cache_read_input_tokens.or_else(|| {
        obj.get("input_tokens_details")
            .and_then(|v| v.as_object())
            .and_then(|m| as_i64(m.get("cached_tokens")))
    });
    metrics.cache_read_input_tokens = metrics.cache_read_input_tokens.or_else(|| {
        obj.get("prompt_tokens_details")
            .and_then(|v| v.as_object())
            .and_then(|m| as_i64(m.get("cached_tokens")))
    });

    // Claude: cache_creation fields may be top-level or nested under cache_creation
    metrics.cache_read_input_tokens = metrics
        .cache_read_input_tokens
        .or_else(|| as_i64(obj.get("cache_read_input_tokens")));

    metrics.cache_creation_input_tokens = if semantics == UsageSemantics::OpenAi {
        extract_openai_cache_creation_input_tokens(value)
    } else {
        as_i64(obj.get("cache_creation_input_tokens"))
    };

    metrics.cache_creation_5m_input_tokens = metrics.cache_creation_5m_input_tokens.or_else(|| {
        as_i64(obj.get("cache_creation_5m_input_tokens"))
            .or_else(|| as_i64(obj.get("claude_cache_creation_5_m_tokens")))
    });
    metrics.cache_creation_1h_input_tokens = metrics.cache_creation_1h_input_tokens.or_else(|| {
        as_i64(obj.get("cache_creation_1h_input_tokens"))
            .or_else(|| as_i64(obj.get("claude_cache_creation_1_h_tokens")))
    });

    if let Some(cache_creation) = obj.get("cache_creation").and_then(|v| v.as_object()) {
        metrics.cache_creation_5m_input_tokens = metrics
            .cache_creation_5m_input_tokens
            .or_else(|| as_i64(cache_creation.get("ephemeral_5m_input_tokens")));
        metrics.cache_creation_1h_input_tokens = metrics
            .cache_creation_1h_input_tokens
            .or_else(|| as_i64(cache_creation.get("ephemeral_1h_input_tokens")));
    }

    if metrics.cache_creation_input_tokens.is_none() {
        let summed = match (
            metrics.cache_creation_5m_input_tokens,
            metrics.cache_creation_1h_input_tokens,
        ) {
            (Some(a), Some(b)) => Some(a.saturating_add(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        };
        metrics.cache_creation_input_tokens = summed;
    }

    // Gemini usageMetadata
    metrics.input_tokens = metrics
        .input_tokens
        .or_else(|| as_i64(obj.get("promptTokenCount")));
    let candidates = as_i64(obj.get("candidatesTokenCount"));
    let thoughts = as_i64(obj.get("thoughtsTokenCount"));
    metrics.reasoning_tokens = metrics.reasoning_tokens.or(thoughts);
    metrics.output_tokens = metrics
        .output_tokens
        .or_else(|| candidates.map(|v| v.saturating_add(thoughts.unwrap_or(0))));
    metrics.total_tokens = metrics
        .total_tokens
        .or_else(|| as_i64(obj.get("totalTokenCount")));
    metrics.cache_read_input_tokens = metrics
        .cache_read_input_tokens
        .or_else(|| as_i64(obj.get("cachedContentTokenCount")));

    if has_any_metric(&metrics) {
        Some(metrics)
    } else {
        None
    }
}

fn extract_from_json_value(value: &Value, semantics: UsageSemantics) -> Option<UsageMetrics> {
    // The input `value` might be a full response, a partial wrapper, or already a usage object.
    if let Some(metrics) = extract_usage_metrics(value, semantics) {
        return Some(metrics);
    }

    // Object root: prioritize well-known usage containers.
    if let Some(obj) = value.as_object() {
        if let Some(usage) = obj
            .get("usage")
            .and_then(|value| extract_usage_metrics(value, semantics))
        {
            return Some(usage);
        }
        if let Some(usage_meta) = obj
            .get("usageMetadata")
            .and_then(|value| extract_usage_metrics(value, semantics))
        {
            return Some(usage_meta);
        }

        if let Some(resp) = obj.get("response") {
            if let Some(usage) = resp
                .get("usage")
                .and_then(|value| extract_usage_metrics(value, semantics))
            {
                return Some(usage);
            }
            if let Some(usage_meta) = resp
                .get("usageMetadata")
                .and_then(|value| extract_usage_metrics(value, semantics))
            {
                return Some(usage_meta);
            }
        }

        if let Some(output) = obj.get("output").and_then(|v| v.as_array()) {
            for item in output {
                if let Some(usage) = item
                    .get("usage")
                    .and_then(|value| extract_usage_metrics(value, semantics))
                {
                    return Some(usage);
                }
            }
        }
    }

    // Array root: scan items (best-effort).
    if let Some(arr) = value.as_array() {
        for item in arr {
            if let Some(usage) = item
                .get("usage")
                .and_then(|value| extract_usage_metrics(value, semantics))
            {
                return Some(usage);
            }
            if let Some(data_usage) = item
                .get("data")
                .and_then(|v| v.get("usage"))
                .and_then(|value| extract_usage_metrics(value, semantics))
            {
                return Some(data_usage);
            }
        }
    }

    None
}

#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct ResponseSemantics {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_call_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_tokens: Option<u64>,
}

fn non_empty_text(value: &Value) -> Option<&str> {
    let text = value.as_str()?.trim();
    (!text.is_empty()).then_some(text)
}

fn primary_choice(value: &Value) -> Option<&Value> {
    let choices = value["choices"].as_array()?;
    choices
        .iter()
        .find(|choice| choice["index"].as_u64() == Some(0))
        .or_else(|| choices.first())
}

fn is_claude_tool(value: &Value) -> bool {
    matches!(value["type"].as_str(), Some("tool_use" | "server_tool_use"))
}

fn is_responses_tool(value: &Value) -> bool {
    matches!(
        value["type"].as_str(),
        Some(
            "function_call"
                | "custom_tool_call"
                | "mcp_call"
                | "web_search_call"
                | "code_interpreter_call"
                | "file_search_call"
                | "computer_call"
        )
    )
}

fn responses_stop_reason(value: &Value) -> Option<&str> {
    let status = non_empty_text(&value["status"])?;
    if status == "incomplete" {
        non_empty_text(&value["incomplete_details"]["reason"]).or(Some(status))
    } else {
        Some(status)
    }
}

fn gemini_candidate(value: &Value) -> &Value {
    &value.get("response").unwrap_or(value)["candidates"][0]
}

fn gemini_function_calls(candidate: &Value) -> impl Iterator<Item = &Value> {
    candidate["content"]["parts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|part| part.get("functionCall"))
}

fn array_items(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn positive_count(count: usize) -> Option<u32> {
    (count > 0).then(|| u32::try_from(count).unwrap_or(u32::MAX))
}

fn bounded_stop_reason(reason: &str) -> String {
    reason.chars().take(64).collect()
}

fn reasoning_count(metrics: &UsageMetrics) -> Option<u64> {
    u64::try_from(metrics.reasoning_tokens?).ok()
}

impl ResponseSemantics {
    pub(crate) fn from_json(cli_key: &str, value: &Value) -> Self {
        let protocol = UsageSemantics::from_cli_key(cli_key);
        let metrics = extract_from_json_value(value, protocol);
        Self::from_json_with_metrics(protocol, value, metrics.as_ref())
    }

    fn from_json_with_metrics(
        protocol: UsageSemantics,
        value: &Value,
        metrics: Option<&UsageMetrics>,
    ) -> Self {
        let (reason, tools) = match protocol {
            UsageSemantics::Claude => (
                non_empty_text(&value["stop_reason"]),
                array_items(&value["content"])
                    .filter(|item| is_claude_tool(item))
                    .count(),
            ),
            UsageSemantics::OpenAi => {
                if let Some(choice) = primary_choice(value) {
                    (
                        non_empty_text(&choice["finish_reason"]),
                        array_items(&choice["message"]["tool_calls"]).count(),
                    )
                } else {
                    let response = value.get("response").unwrap_or(value);
                    (
                        responses_stop_reason(response),
                        array_items(&response["output"])
                            .filter(|item| is_responses_tool(item))
                            .count(),
                    )
                }
            }
            UsageSemantics::Gemini => {
                let candidate = gemini_candidate(value);
                (
                    non_empty_text(&candidate["finishReason"]),
                    gemini_function_calls(candidate).count(),
                )
            }
            UsageSemantics::Other => (None, 0),
        };
        Self {
            stop_reason: reason.map(bounded_stop_reason),
            tool_call_count: positive_count(tools),
            reasoning_tokens: metrics.and_then(reasoning_count),
        }
    }
}

pub fn parse_usage_from_json_bytes(cli_key: &str, body: &[u8]) -> Option<UsageExtract> {
    let value: Value = serde_json::from_slice(body).ok()?;
    let metrics = extract_from_json_value(&value, UsageSemantics::from_cli_key(cli_key))?;
    Some(UsageExtract {
        usage_json: normalize_usage_json(&metrics),
        metrics,
    })
}

pub(crate) fn parse_usage_and_semantics_from_json_bytes(
    cli_key: &str,
    body: &[u8],
) -> serde_json::Result<(Option<UsageExtract>, ResponseSemantics)> {
    let value: Value = serde_json::from_slice(body)?;
    let protocol = UsageSemantics::from_cli_key(cli_key);
    let metrics = extract_from_json_value(&value, protocol);
    let semantics = ResponseSemantics::from_json_with_metrics(protocol, &value, metrics.as_ref());
    let usage = metrics.map(|metrics| UsageExtract {
        usage_json: normalize_usage_json(&metrics),
        metrics,
    });
    Ok((usage, semantics))
}

#[derive(Debug, Default)]
pub(crate) struct SseResponseSemantics {
    observed: ResponseSemantics,
    tool_indices: HashSet<u64>,
    tool_ids: HashSet<String>,
    tool_calls: u32,
    final_output_seen: bool,
}

impl SseResponseSemantics {
    pub(crate) fn observed(&self) -> &ResponseSemantics {
        &self.observed
    }

    pub(crate) fn observe_prefix_frame(&mut self, cli_key: &str, event: &str, data: &Value) {
        let protocol = UsageSemantics::from_cli_key(cli_key);
        self.observe_frame(protocol, event, data);
        if let Some(reasoning) =
            extract_from_json_value(data, protocol).and_then(|metrics| reasoning_count(&metrics))
        {
            if reasoning > 0 || self.observed.reasoning_tokens.is_none() {
                self.observed.reasoning_tokens = Some(reasoning);
            }
        }
    }

    fn observe_tool_keys(
        &mut self,
        index: Option<u64>,
        id: Option<&str>,
    ) -> (Option<bool>, Option<bool>) {
        let new_index = index.map(|index| self.tool_indices.insert(index));
        let new_id =
            id.map(|id| !self.tool_ids.contains(id) && self.tool_ids.insert(id.to_owned()));
        (new_index, new_id)
    }

    fn observe_frame(&mut self, protocol: UsageSemantics, event: &str, data: &Value) {
        let kind = data["type"].as_str();
        let is = |name| event == name || kind == Some(name);
        let reason = match protocol {
            UsageSemantics::Claude => {
                if is("content_block_start") && is_claude_tool(&data["content_block"]) {
                    self.tool_calls = self.tool_calls.saturating_add(1);
                }
                let delta_reason = if is("message_delta") {
                    non_empty_text(&data["delta"]["stop_reason"])
                } else {
                    None
                };
                delta_reason.or_else(|| non_empty_text(&data["stop_reason"]))
            }
            UsageSemantics::OpenAi => {
                if let Some(choice) = primary_choice(data) {
                    for tool in array_items(&choice["delta"]["tool_calls"]) {
                        let (index, id) = self
                            .observe_tool_keys(tool["index"].as_u64(), non_empty_text(&tool["id"]));
                        if index.or(id) == Some(true) {
                            self.tool_calls = self.tool_calls.saturating_add(1);
                        }
                    }
                    non_empty_text(&choice["finish_reason"])
                } else if let Some(response) = data.get("response").filter(|response| {
                    [
                        "response.completed",
                        "response.done",
                        "response.incomplete",
                        "response.failed",
                        "response.cancelled",
                        "response.canceled",
                        "response.error",
                    ]
                    .into_iter()
                    .any(is)
                        || response["status"].as_str().is_some_and(|status| {
                            status == "incomplete"
                                || is_completion_status(status)
                                || is_terminal_error_status(status)
                        })
                }) {
                    if let Some(output) = response["output"].as_array() {
                        self.final_output_seen = true;
                        self.observed.tool_call_count = positive_count(
                            output.iter().filter(|item| is_responses_tool(item)).count(),
                        );
                    }
                    responses_stop_reason(response)
                } else {
                    if !self.final_output_seen
                        && (is("response.output_item.added") || is("response.output_item.done"))
                        && is_responses_tool(&data["item"])
                    {
                        let (index, id) = self.observe_tool_keys(
                            data["output_index"].as_u64(),
                            non_empty_text(&data["item"]["id"]),
                        );
                        if id.or(index) == Some(true) {
                            self.tool_calls = self.tool_calls.saturating_add(1);
                        }
                    }
                    None
                }
            }
            UsageSemantics::Gemini => {
                let candidate = gemini_candidate(data);
                for call in gemini_function_calls(candidate) {
                    let (_, id) = self.observe_tool_keys(None, non_empty_text(&call["id"]));
                    if id != Some(false) {
                        self.tool_calls = self.tool_calls.saturating_add(1);
                    }
                }
                non_empty_text(&candidate["finishReason"])
            }
            UsageSemantics::Other => None,
        };
        if let Some(reason) = reason {
            self.observed.stop_reason = Some(bounded_stop_reason(reason));
        }
        if !self.final_output_seen {
            self.observed.tool_call_count = (self.tool_calls > 0).then_some(self.tool_calls);
        }
    }
}

pub fn parse_usage_from_json_or_sse_bytes(cli_key: &str, body: &[u8]) -> Option<UsageExtract> {
    parse_usage_from_json_bytes(cli_key, body).or_else(|| parse_usage_from_sse_bytes(cli_key, body))
}

pub(crate) fn parse_usage_from_sse_bytes(cli_key: &str, body: &[u8]) -> Option<UsageExtract> {
    let mut tracker = SseUsageTracker::new(cli_key);
    tracker.ingest_chunk(body);
    tracker.finalize()
}

pub fn parse_model_from_json_or_sse_bytes(cli_key: &str, body: &[u8]) -> Option<String> {
    parse_model_from_json_bytes(body).or_else(|| {
        let mut tracker = SseUsageTracker::new(cli_key);
        tracker.ingest_chunk(body);
        let _ = tracker.finalize();
        tracker.best_effort_model()
    })
}

#[cfg(test)]
pub fn parse_reasoning_effort_from_json_or_sse_bytes(cli_key: &str, body: &[u8]) -> Option<String> {
    parse_reasoning_effort_from_json_bytes(body).or_else(|| {
        let mut tracker = SseUsageTracker::new(cli_key);
        tracker.ingest_chunk(body);
        let _ = tracker.finalize();
        tracker.best_effort_reasoning_effort()
    })
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ModelRouteEvidence {
    pub first_model: Option<String>,
    pub first_conflicting_model: Option<String>,
    pub reasoning_effort: Option<String>,
}

pub fn parse_model_route_evidence_from_json_or_sse_bytes(
    cli_key: &str,
    body: &[u8],
) -> ModelRouteEvidence {
    if let Ok(value) = serde_json::from_slice::<Value>(body) {
        return ModelRouteEvidence {
            first_model: extract_model_from_json_value(&value),
            first_conflicting_model: None,
            reasoning_effort: extract_reasoning_effort_from_json_value(&value),
        };
    }

    let mut tracker = SseUsageTracker::new(cli_key);
    tracker.ingest_chunk(body);
    let _ = tracker.finalize();
    tracker.best_effort_route_evidence()
}

fn merge_metrics(base: &UsageMetrics, patch: &UsageMetrics) -> UsageMetrics {
    UsageMetrics {
        input_tokens: patch.input_tokens.or(base.input_tokens),
        output_tokens: patch.output_tokens.or(base.output_tokens),
        total_tokens: patch.total_tokens.or(base.total_tokens),
        reasoning_tokens: merge_reasoning_tokens(base.reasoning_tokens, patch.reasoning_tokens),
        cache_read_input_tokens: patch
            .cache_read_input_tokens
            .or(base.cache_read_input_tokens),
        cache_creation_input_tokens: patch
            .cache_creation_input_tokens
            .or(base.cache_creation_input_tokens),
        cache_creation_5m_input_tokens: patch
            .cache_creation_5m_input_tokens
            .or(base.cache_creation_5m_input_tokens),
        cache_creation_1h_input_tokens: patch
            .cache_creation_1h_input_tokens
            .or(base.cache_creation_1h_input_tokens),
    }
}

fn merge_reasoning_tokens(base: Option<i64>, patch: Option<i64>) -> Option<i64> {
    match (base, patch) {
        (_, Some(value)) if value > 0 => Some(value),
        (Some(value), Some(_)) if value > 0 => Some(value),
        (Some(_), Some(value)) => Some(value),
        (Some(value), None) => Some(value),
        (None, Some(value)) => Some(value),
        (None, None) => None,
    }
}

#[derive(Debug)]
pub struct SseUsageTracker {
    quota_failure: crate::domain::provider_oauth_limits::QuotaFailure,
    quota_frame_discarded: bool,
    semantics: UsageSemantics,
    protocol_key: String,
    response_semantics: Option<SseResponseSemantics>,
    buffer: Vec<u8>,
    current_event: Vec<u8>,
    current_data: Vec<u8>,

    claude_message_start: Option<UsageMetrics>,
    claude_message_delta: Option<UsageMetrics>,
    last_generic: Option<UsageMetrics>,
    first_model: Option<String>,
    first_conflicting_model: Option<String>,
    last_model: Option<String>,
    last_reasoning_effort: Option<String>,
    completion_seen: bool,
    protocol_completion_seen: bool,
    terminal_error_seen: bool,
    fake_200_detected: bool,
    meaningful_output_seen: bool,
    output_delta_event_count: u64,
    stream_internal_error_classifier: Option<StreamInternalErrorClassifier>,
    stream_internal_error_evidence: Option<StreamInternalErrorEvidence>,
    #[cfg(test)]
    event_json_parse_attempts: std::cell::Cell<usize>,
}

const MAX_SSE_USAGE_TRACKER_PENDING_BYTES: usize = 1024 * 1024;

fn trim_ascii(bytes: &[u8]) -> &[u8] {
    let mut start = 0;
    let mut end = bytes.len();

    while start < end && bytes[start].is_ascii_whitespace() {
        start += 1;
    }
    while end > start && bytes[end - 1].is_ascii_whitespace() {
        end -= 1;
    }

    &bytes[start..end]
}

fn eq_ignore_ascii_case_bytes(left: &[u8], right: &[u8]) -> bool {
    left.eq_ignore_ascii_case(right)
}

fn normalize_ascii_lower(input: &str) -> String {
    input.trim().to_ascii_lowercase()
}

fn is_completion_event_name(event: &[u8]) -> bool {
    let event = trim_ascii(event);
    [
        b"done".as_slice(),
        b"completed".as_slice(),
        b"message_stop".as_slice(),
        b"response.completed".as_slice(),
        b"response.done".as_slice(),
        b"message.completed".as_slice(),
    ]
    .iter()
    .any(|candidate| eq_ignore_ascii_case_bytes(event, candidate))
}

fn is_terminal_error_event_name(event: &[u8]) -> bool {
    let event = trim_ascii(event);
    [
        b"error".as_slice(),
        b"response.error".as_slice(),
        b"response.failed".as_slice(),
        b"response.incomplete".as_slice(),
    ]
    .iter()
    .any(|candidate| eq_ignore_ascii_case_bytes(event, candidate))
}

fn is_completion_event_type(event_type: &str) -> bool {
    let normalized = normalize_ascii_lower(event_type);
    matches!(
        normalized.as_str(),
        "done"
            | "completed"
            | "response.done"
            | "response.completed"
            | "message.done"
            | "message.completed"
            | "message_stop"
            | "message.stop"
    )
}

fn is_terminal_error_event_type(event_type: &str) -> bool {
    let normalized = normalize_ascii_lower(event_type);
    matches!(
        normalized.as_str(),
        "error" | "response.error" | "response.failed" | "response.incomplete"
    ) || normalized.ends_with(".error")
}

fn is_completion_status(status: &str) -> bool {
    matches!(
        normalize_ascii_lower(status).as_str(),
        "done" | "completed" | "finished_successfully" | "succeeded" | "success"
    )
}

fn is_terminal_error_status(status: &str) -> bool {
    matches!(
        normalize_ascii_lower(status).as_str(),
        "error" | "failed" | "cancelled" | "canceled" | "aborted" | "timed_out" | "timeout"
    )
}

fn is_non_empty_marker_value(value: &Value) -> bool {
    !value.is_null()
        && value
            .as_str()
            .map(|value| !value.trim().is_empty())
            .unwrap_or(true)
}

fn is_codex_responses_path(path: &str) -> bool {
    matches!(
        path.trim_end_matches('/'),
        "/v1/responses" | "/responses" | "/v1/codex/responses"
    )
}

fn non_empty_string(value: Option<&Value>) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|text| !text.trim().is_empty())
}

fn is_meaningful_output_item(value: &Value) -> bool {
    let Some(obj) = value.as_object() else {
        return false;
    };

    match obj.get("type").and_then(Value::as_str) {
        Some("function_call" | "function_call_output" | "tool_call" | "tool_result") => {
            return true;
        }
        Some("output_text" | "text") => {
            return non_empty_string(obj.get("text"));
        }
        Some("refusal") => {
            return non_empty_string(obj.get("refusal"));
        }
        Some(_) | None => {}
    }

    if non_empty_string(obj.get("text")) || non_empty_string(obj.get("refusal")) {
        return true;
    }

    if let Some(content) = obj.get("content").and_then(Value::as_array) {
        if content.iter().any(is_meaningful_output_item) {
            return true;
        }
    }

    if let Some(summary) = obj.get("summary").and_then(Value::as_array) {
        return summary.iter().any(is_meaningful_output_item);
    }

    false
}

pub(crate) fn has_codex_meaningful_output(data: &Value) -> bool {
    match data.get("type").and_then(Value::as_str) {
        Some(
            "response.output_text.delta"
            | "response.refusal.delta"
            | "response.reasoning_summary_text.delta",
        ) if non_empty_string(data.get("delta")) => {
            return true;
        }
        Some("response.function_call_arguments.delta") if non_empty_string(data.get("delta")) => {
            return true;
        }
        Some(
            "response.output_text.done"
            | "response.refusal.done"
            | "response.reasoning_summary_text.done",
        ) if non_empty_string(data.get("text")) || non_empty_string(data.get("refusal")) => {
            return true;
        }
        _ => {}
    }

    if let Some(item) = data.get("item") {
        if is_meaningful_output_item(item) {
            return true;
        }
    }

    let output_arrays = [
        data.get("output").and_then(Value::as_array),
        data.get("response")
            .and_then(|v| v.get("output"))
            .and_then(Value::as_array),
    ];
    output_arrays
        .into_iter()
        .flatten()
        .any(|items| items.iter().any(is_meaningful_output_item))
}

fn value_has_generated_content(value: Option<&Value>) -> bool {
    match value {
        Some(Value::String(text)) => !text.trim().is_empty(),
        Some(Value::Array(items)) => !items.is_empty(),
        Some(Value::Object(fields)) => !fields.is_empty(),
        Some(Value::Bool(_) | Value::Number(_)) => true,
        Some(Value::Null) | None => false,
    }
}

fn has_openai_output_delta(data: &Value) -> bool {
    match data.get("type").and_then(Value::as_str) {
        Some(
            "response.output_text.delta"
            | "response.refusal.delta"
            | "response.reasoning_summary_text.delta"
            | "response.function_call_arguments.delta",
        ) if value_has_generated_content(data.get("delta")) => return true,
        _ => {}
    }

    data.get("choices")
        .and_then(Value::as_array)
        .is_some_and(|choices| {
            choices.iter().any(|choice| {
                let delta = choice.get("delta").or_else(|| choice.get("message"));
                delta.is_some_and(|delta| {
                    [
                        "content",
                        "reasoning_content",
                        "reasoning",
                        "refusal",
                        "tool_calls",
                        "function_call",
                    ]
                    .into_iter()
                    .any(|field| value_has_generated_content(delta.get(field)))
                })
            })
        })
}

fn has_claude_output_delta(data: &Value) -> bool {
    match data.get("type").and_then(Value::as_str) {
        Some("content_block_delta") => {
            let delta = data.get("delta");
            delta.is_some_and(|delta| {
                ["text", "thinking", "partial_json"]
                    .into_iter()
                    .any(|field| value_has_generated_content(delta.get(field)))
            })
        }
        Some("content_block_start") => data.get("content_block").is_some_and(|block| {
            ["text", "thinking", "input"]
                .into_iter()
                .any(|field| value_has_generated_content(block.get(field)))
                || block
                    .get("type")
                    .and_then(Value::as_str)
                    .is_some_and(|kind| matches!(kind, "tool_use" | "server_tool_use"))
        }),
        _ => false,
    }
}

fn has_gemini_output_delta(data: &Value) -> bool {
    data.get("candidates")
        .and_then(Value::as_array)
        .is_some_and(|candidates| {
            candidates.iter().any(|candidate| {
                candidate
                    .get("content")
                    .and_then(|content| content.get("parts"))
                    .and_then(Value::as_array)
                    .is_some_and(|parts| {
                        parts.iter().any(|part| {
                            [
                                "text",
                                "thought",
                                "functionCall",
                                "function_call",
                                "executableCode",
                                "codeExecutionResult",
                            ]
                            .into_iter()
                            .any(|field| value_has_generated_content(part.get(field)))
                        })
                    })
            })
        })
}

fn has_stream_output_delta_for_semantics(semantics: UsageSemantics, data: &Value) -> bool {
    match semantics {
        UsageSemantics::OpenAi => has_openai_output_delta(data),
        UsageSemantics::Claude => has_claude_output_delta(data),
        UsageSemantics::Gemini => has_gemini_output_delta(data),
        UsageSemantics::Other => ["delta", "text", "content", "output"]
            .into_iter()
            .any(|field| value_has_generated_content(data.get(field))),
    }
}

pub(crate) fn has_stream_output_delta(cli_key: &str, data: &Value) -> bool {
    has_stream_output_delta_for_semantics(UsageSemantics::from_cli_key(cli_key), data)
}

impl SseUsageTracker {
    pub fn new(cli_key: &str) -> Self {
        Self {
            semantics: UsageSemantics::from_cli_key(cli_key),
            protocol_key: match cli_key {
                "anthropic_messages" | "claude" => "anthropic_messages".to_string(),
                "gemini_generate_content" | "gemini" => "gemini_generate_content".to_string(),
                "openai_chat" => "openai_chat".to_string(),
                "openai_responses" | "codex" | "grok" => "openai_responses".to_string(),
                _ => cli_key.to_string(),
            },
            response_semantics: None,
            buffer: Vec::new(),
            current_event: Vec::new(),
            current_data: Vec::new(),
            claude_message_start: None,
            claude_message_delta: None,
            last_generic: None,
            first_model: None,
            first_conflicting_model: None,
            last_model: None,
            last_reasoning_effort: None,
            completion_seen: false,
            protocol_completion_seen: false,
            terminal_error_seen: false,
            fake_200_detected: false,
            meaningful_output_seen: false,
            output_delta_event_count: 0,
            stream_internal_error_classifier: None,
            stream_internal_error_evidence: None,
            quota_failure: Default::default(),
            quota_frame_discarded: false,
            #[cfg(test)]
            event_json_parse_attempts: std::cell::Cell::new(0),
        }
    }

    pub fn completion_seen(&self) -> bool {
        self.completion_seen
    }

    pub(crate) fn with_protocol_key(mut self, protocol_key: &str) -> Self {
        self.protocol_key = protocol_key.to_string();
        self
    }

    pub(crate) fn with_response_semantics(mut self) -> Self {
        self.response_semantics = Some(SseResponseSemantics::default());
        self
    }

    pub(crate) fn response_semantics(&self) -> ResponseSemantics {
        let mut observed = self
            .response_semantics
            .as_ref()
            .map(|state| state.observed().clone())
            .unwrap_or_default();
        let reasoning = |metrics: Option<&UsageMetrics>| metrics.and_then(reasoning_count);
        let start_and_delta = (&self.claude_message_start, &self.claude_message_delta);
        observed.reasoning_tokens = match start_and_delta {
            (Some(start), Some(delta)) => {
                merge_reasoning_tokens(start.reasoning_tokens, delta.reasoning_tokens)
                    .and_then(|tokens| u64::try_from(tokens).ok())
            }
            (Some(start), None) => reasoning(Some(start)),
            (None, Some(delta)) => reasoning(Some(delta)),
            (None, None) => reasoning(self.last_generic.as_ref()),
        };
        observed
    }

    /// Exact stream-level completion evidence suitable for freezing an upstream
    /// attempt. Broader finish/status heuristics remain useful for response
    /// classification but must drain to a clean EOF before they own timing.
    pub fn protocol_completion_seen(&self) -> bool {
        self.protocol_completion_seen
    }

    pub fn terminal_error_seen(&self) -> bool {
        self.terminal_error_seen
    }

    pub fn fake_200_detected(&self) -> bool {
        self.fake_200_detected
    }

    pub fn with_stream_internal_error_classifier(
        mut self,
        enabled: bool,
        retry_keywords: &[String],
        non_retry_keywords: &[String],
    ) -> Self {
        self.stream_internal_error_classifier = Some(StreamInternalErrorClassifier {
            enabled,
            retry_keywords: retry_keywords.to_vec(),
            non_retry_keywords: non_retry_keywords.to_vec(),
        });
        self
    }

    pub fn stream_internal_error_evidence(&self) -> Option<&StreamInternalErrorEvidence> {
        self.stream_internal_error_evidence.as_ref()
    }

    pub(crate) fn quota_failure(&self) -> crate::domain::provider_oauth_limits::QuotaFailure {
        self.quota_failure
    }

    #[cfg(test)]
    pub fn meaningful_output_seen(&self) -> bool {
        self.meaningful_output_seen
    }

    pub fn output_delta_event_count(&self) -> u64 {
        self.output_delta_event_count
    }

    pub(crate) fn live_output_tokens(&self) -> Option<u64> {
        [
            self.claude_message_delta.as_ref(),
            self.last_generic.as_ref(),
            self.claude_message_start.as_ref(),
        ]
        .into_iter()
        .flatten()
        .filter_map(|metrics| metrics.output_tokens)
        .find_map(|tokens| u64::try_from(tokens).ok())
    }

    pub fn is_empty_success(&self, path: &str, status: u16, usage: Option<&UsageExtract>) -> bool {
        self.semantics == UsageSemantics::OpenAi
            && is_codex_responses_path(path)
            && (200..300).contains(&status)
            && self.completion_seen
            && !self.terminal_error_seen
            && !self.fake_200_detected
            && !self.meaningful_output_seen
            && usage
                .and_then(|extract| extract.metrics.output_tokens)
                .is_some_and(|output_tokens| output_tokens == 0)
    }

    pub fn ingest_chunk(&mut self, chunk: &[u8]) {
        let mut start = 0usize;

        for (idx, b) in chunk.iter().enumerate() {
            if *b != b'\n' {
                continue;
            }

            self.ingest_complete_line(&chunk[start..idx]);
            start = idx + 1;
        }

        if start < chunk.len() {
            self.append_pending_line_fragment(&chunk[start..]);
        }
    }

    fn clear_pending_event(&mut self) {
        self.quota_frame_discarded = true;
        self.buffer.clear();
        self.current_event.clear();
        self.current_data.clear();
    }

    fn append_pending_line_fragment(&mut self, fragment: &[u8]) -> bool {
        if fragment.is_empty() {
            return true;
        }

        if self.buffer.len().saturating_add(fragment.len()) > MAX_SSE_USAGE_TRACKER_PENDING_BYTES {
            self.clear_pending_event();
            return false;
        }

        self.buffer.extend_from_slice(fragment);
        true
    }

    fn ingest_complete_line(&mut self, fragment: &[u8]) {
        if self.buffer.is_empty() {
            if fragment.len() > MAX_SSE_USAGE_TRACKER_PENDING_BYTES {
                self.clear_pending_event();
                return;
            }

            let mut line = fragment;
            if line.last() == Some(&b'\r') {
                line = &line[..line.len().saturating_sub(1)];
            }
            self.ingest_line(line);
            return;
        }

        if !self.append_pending_line_fragment(fragment) {
            return;
        }

        let mut line = std::mem::take(&mut self.buffer);
        if line.last() == Some(&b'\r') {
            line.pop();
        }
        self.ingest_line(&line);
        line.clear();
        if line.capacity() > MAX_SSE_USAGE_TRACKER_PENDING_BYTES {
            line.shrink_to(MAX_SSE_USAGE_TRACKER_PENDING_BYTES);
        }
        self.buffer = line;
    }

    fn ingest_line(&mut self, line: &[u8]) {
        if line.is_empty() {
            self.flush_event(true);
            self.quota_frame_discarded = false;
            return;
        }

        if line[0] == b':' {
            return;
        }

        if let Some(rest) = line.strip_prefix(b"event:") {
            let rest = trim_ascii(rest);
            if rest.len() > MAX_SSE_USAGE_TRACKER_PENDING_BYTES {
                self.clear_pending_event();
                return;
            }
            self.current_event.clear();
            self.current_event.extend_from_slice(rest);
            return;
        }

        if let Some(rest) = line.strip_prefix(b"data:") {
            let mut rest = rest;
            if rest.first() == Some(&b' ') {
                rest = &rest[1..];
            }
            if rest == b"[DONE]" {
                self.completion_seen = true;
                self.protocol_completion_seen = true;
                return;
            }

            let separator_len = usize::from(!self.current_data.is_empty());
            if self
                .current_data
                .len()
                .saturating_add(separator_len)
                .saturating_add(rest.len())
                > MAX_SSE_USAGE_TRACKER_PENDING_BYTES
            {
                self.clear_pending_event();
                return;
            }

            if !self.current_data.is_empty() {
                self.current_data.push(b'\n');
            }
            self.current_data.extend_from_slice(rest);
        }
    }

    fn flush_event(&mut self, complete: bool) {
        if self.current_data.is_empty() {
            self.current_event.clear();
            return;
        }

        #[cfg(test)]
        self.event_json_parse_attempts
            .set(self.event_json_parse_attempts.get().saturating_add(1));
        let data_json: Value = match serde_json::from_slice(&self.current_data) {
            Ok(v) => v,
            Err(_) => {
                self.current_event.clear();
                self.current_data.clear();
                return;
            }
        };

        let mut event = std::mem::take(&mut self.current_event);
        let event_name = if event.is_empty() {
            b"message"
        } else {
            event.as_slice()
        };
        if stream_terminal_type(
            std::str::from_utf8(event_name).unwrap_or_default(),
            &data_json,
        )
        .is_some()
        {
            use crate::domain::provider_oauth_limits::{classify_quota_json, QuotaFailure};
            let failure = if complete && !self.quota_frame_discarded {
                classify_quota_json(&data_json)
            } else {
                QuotaFailure::TransientRateLimit
            };
            if matches!(
                failure,
                QuotaFailure::SubscriptionExhausted | QuotaFailure::CreditsUnavailable
            ) || self.quota_failure == QuotaFailure::Unknown
            {
                self.quota_failure = failure;
            }
        }
        self.ingest_event(event_name, &data_json);
        event.clear();
        self.current_event = event;
        self.current_data.clear();
    }

    fn ingest_event(&mut self, event: &[u8], data: &Value) {
        if let Some(semantics) = self.response_semantics.as_mut() {
            semantics.observe_frame(
                self.semantics,
                std::str::from_utf8(event).unwrap_or_default(),
                data,
            );
        }
        if self.stream_internal_error_evidence.is_none() {
            if let (Some(classifier), Ok(event_name)) = (
                self.stream_internal_error_classifier.as_ref(),
                std::str::from_utf8(event),
            ) {
                self.stream_internal_error_evidence = classify_stream_internal_error(
                    &self.protocol_key,
                    event_name,
                    data,
                    classifier.enabled,
                    &classifier.retry_keywords,
                    &classifier.non_retry_keywords,
                    "forwarded_after_commit",
                );
            }
        }
        if self.stream_internal_error_evidence.is_some() {
            self.terminal_error_seen = true;
            self.fake_200_detected = true;
        }

        if self.semantics == UsageSemantics::OpenAi && has_codex_meaningful_output(data) {
            self.meaningful_output_seen = true;
        }
        if has_stream_output_delta_for_semantics(self.semantics, data) {
            self.output_delta_event_count = self.output_delta_event_count.saturating_add(1);
        }

        if is_completion_event_name(event) {
            self.completion_seen = true;
            self.protocol_completion_seen = true;
        }
        if is_terminal_error_event_name(event) {
            self.terminal_error_seen = true;
            // Fake 200: upstream returned HTTP 200 but body contains an error event.
            // Detect patterns: SSE `event: error` with a JSON body containing "error" object
            // or `"type":"error"` in the data payload.
            if data.get("error").is_some()
                || data.get("type").and_then(|v| v.as_str()) == Some("error")
            {
                self.fake_200_detected = true;
            }
        }

        if let Some(event_type) = data.get("type").and_then(|v| v.as_str()) {
            if is_completion_event_type(event_type) {
                self.completion_seen = true;
                self.protocol_completion_seen = true;
            }
            if is_terminal_error_event_type(event_type) {
                self.terminal_error_seen = true;
                // Also detect fake 200 from data.type == "error" with an error object
                if data.get("error").is_some() {
                    self.fake_200_detected = true;
                }
            }
        }

        let status_fields = [
            data.get("status").and_then(|v| v.as_str()),
            data.get("response")
                .and_then(|v| v.get("status"))
                .and_then(|v| v.as_str()),
            data.get("message")
                .and_then(|v| v.get("status"))
                .and_then(|v| v.as_str()),
        ];
        for status in status_fields.into_iter().flatten() {
            if is_completion_status(status) {
                self.completion_seen = true;
            }
            if is_terminal_error_status(status) {
                self.terminal_error_seen = true;
            }
        }

        let done_like = [
            data.get("done").and_then(|v| v.as_bool()),
            data.get("is_done").and_then(|v| v.as_bool()),
            data.get("is_final").and_then(|v| v.as_bool()),
            data.get("response")
                .and_then(|v| v.get("done"))
                .and_then(|v| v.as_bool()),
            data.get("message")
                .and_then(|v| v.get("done"))
                .and_then(|v| v.as_bool()),
        ];
        if done_like.into_iter().flatten().any(|v| v) {
            self.completion_seen = true;
        }

        let finish_fields = [
            data.get("finish_reason"),
            data.get("finishReason"),
            data.get("response").and_then(|v| v.get("finish_reason")),
            data.get("response").and_then(|v| v.get("finishReason")),
        ];
        if finish_fields
            .into_iter()
            .flatten()
            .any(is_non_empty_marker_value)
        {
            self.completion_seen = true;
        }

        for array_name in ["choices", "candidates"] {
            if data
                .get(array_name)
                .and_then(Value::as_array)
                .is_some_and(|items| {
                    items.iter().any(|item| {
                        item.get("finish_reason")
                            .or_else(|| item.get("finishReason"))
                            .is_some_and(is_non_empty_marker_value)
                    })
                })
            {
                self.completion_seen = true;
            }
        }

        if let Some(model) = extract_model_from_json_value(data) {
            self.record_model_evidence(&model);
            self.last_model = Some(model);
        }
        if let Some(effort) = extract_reasoning_effort_from_json_value(data) {
            self.last_reasoning_effort = Some(effort);
        }

        // Claude SSE: merge message_start + message_delta usage
        if self.semantics == UsageSemantics::Claude {
            if event == b"message_start" {
                let usage_value = data
                    .get("message")
                    .and_then(|m| m.get("usage"))
                    .or_else(|| data.get("usage"));
                if let Some(metrics) =
                    usage_value.and_then(|value| extract_usage_metrics(value, self.semantics))
                {
                    self.claude_message_start = Some(match &self.claude_message_start {
                        Some(prev) => merge_metrics(prev, &metrics),
                        None => metrics,
                    });
                }
                return;
            }

            if event == b"message_delta" {
                let usage_value = data
                    .get("usage")
                    .or_else(|| data.get("delta").and_then(|d| d.get("usage")));
                if let Some(metrics) =
                    usage_value.and_then(|value| extract_usage_metrics(value, self.semantics))
                {
                    self.claude_message_delta = Some(match &self.claude_message_delta {
                        Some(prev) => merge_metrics(prev, &metrics),
                        None => metrics,
                    });
                }
                return;
            }

            // Best-effort fallback: some proxies omit the `event:` field and only stream `data: ...`.
            // In that case we may still see a Claude-shaped payload with `message.usage` or `delta.usage`.
            let usage_value = data
                .get("message")
                .and_then(|m| m.get("usage"))
                .or_else(|| data.get("usage"))
                .or_else(|| data.get("delta").and_then(|d| d.get("usage")));
            if let Some(metrics) =
                usage_value.and_then(|value| extract_usage_metrics(value, self.semantics))
            {
                self.last_generic = Some(match &self.last_generic {
                    Some(prev) => merge_metrics(prev, &metrics),
                    None => metrics,
                });
                return;
            }
        }

        // Generic SSE: attempt to extract usage/usageMetadata from the event payload.
        if let Some(metrics) = extract_from_json_value(data, self.semantics) {
            self.last_generic = Some(match &self.last_generic {
                Some(prev) => merge_metrics(prev, &metrics),
                None => metrics,
            });
        }
    }

    pub fn best_effort_route(&self) -> (Option<String>, Option<String>) {
        (self.last_model.clone(), self.last_reasoning_effort.clone())
    }

    pub fn best_effort_route_evidence(&self) -> ModelRouteEvidence {
        ModelRouteEvidence {
            first_model: self.first_model.clone(),
            first_conflicting_model: self.first_conflicting_model.clone(),
            reasoning_effort: self.last_reasoning_effort.clone(),
        }
    }

    pub fn best_effort_model(&self) -> Option<String> {
        self.best_effort_route().0
    }

    #[cfg(test)]
    pub fn best_effort_reasoning_effort(&self) -> Option<String> {
        self.best_effort_route().1
    }

    fn record_model_evidence(&mut self, model: &str) {
        let Some(first) = self.first_model.as_deref() else {
            self.first_model = Some(model.to_string());
            return;
        };
        if self.first_conflicting_model.is_none()
            && !first.trim().eq_ignore_ascii_case(model.trim())
        {
            self.first_conflicting_model = Some(model.to_string());
        }
    }

    #[cfg(test)]
    pub(crate) fn event_json_parse_attempts(&self) -> usize {
        self.event_json_parse_attempts.get()
    }

    pub fn finalize(&mut self) -> Option<UsageExtract> {
        // Best-effort: handle a trailing line without '\n'.
        if !self.buffer.is_empty() {
            let mut tail = std::mem::take(&mut self.buffer);
            if tail.last() == Some(&b'\r') {
                tail.pop();
            }
            if !tail.is_empty() {
                self.ingest_line(&tail);
            }
        }

        // Flush any trailing buffered event if the stream ended without a blank line.
        self.flush_event(false);

        let merged = if self.semantics == UsageSemantics::Claude {
            match (&self.claude_message_start, &self.claude_message_delta) {
                (Some(start), Some(delta)) => Some(merge_metrics(start, delta)),
                (Some(start), None) => Some(start.clone()),
                (None, Some(delta)) => Some(delta.clone()),
                (None, None) => self.last_generic.clone(),
            }
        } else {
            self.last_generic.clone()
        }?;

        Some(UsageExtract {
            usage_json: normalize_usage_json(&merged),
            metrics: merged,
        })
    }
}

#[cfg(test)]
mod tests;
