use super::types::{
    IqTokenUsage, IqTransportError, IqTransportProtocol, IqTransportRequest, IqTransportResponse,
};
use crate::shared::provider_headers::{
    inject_provider_custom_headers, parse_provider_custom_headers_json, ProviderCustomHeader,
};
use crate::{db, providers};
use reqwest::header::{HeaderMap, HeaderValue};
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
use std::sync::LazyLock;
use std::time::Duration;

const RESPONSE_LIMIT: usize = 256 * 1024;
const SSE_WIRE_LIMIT: usize = 2 * 1024 * 1024;
static BEARER_PATTERN: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r#"(?i)\bBearer\s+[^\s,;"']+"#).expect("static bearer regex")
});
static KEY_PATTERN: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"\bsk-[A-Za-z0-9_-]{6,}\b").expect("static key regex"));

fn protocol_for_cli(cli_key: &str) -> IqTransportProtocol {
    match cli_key {
        "claude" => IqTransportProtocol::AnthropicMessages,
        "codex" => IqTransportProtocol::OpenAiResponses,
        "gemini" => IqTransportProtocol::GeminiGenerateContent,
        _ => IqTransportProtocol::OpenAiChatCompletions,
    }
}

fn protocol_for_provider(cli_key: &str, bridge_type: Option<&str>) -> IqTransportProtocol {
    match bridge_type {
        Some(providers::CODEX_TO_OPENAI_CHAT_BRIDGE_TYPE) => {
            IqTransportProtocol::OpenAiChatCompletions
        }
        Some(providers::CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE) => {
            IqTransportProtocol::AnthropicMessages
        }
        Some(providers::CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE | providers::CX2CC_BRIDGE_TYPE) => {
            IqTransportProtocol::OpenAiResponses
        }
        _ => protocol_for_cli(cli_key),
    }
}

struct LoadedIqProvider {
    transport: providers::ProviderTransportContext,
    cli_key: String,
    bridge_type: Option<String>,
    source_provider_id: Option<i64>,
}

fn load_provider(db: &db::Db, provider_id: i64) -> Result<LoadedIqProvider, IqTransportError> {
    let conn = db
        .open_connection()
        .map_err(|_| transport_error("provider database unavailable"))?;
    #[allow(clippy::type_complexity)]
    let row: Option<(i64, String, String, String, String, String, String, Option<String>, Option<i64>, Option<String>, Option<String>)> = conn.query_row(
        "SELECT id, cli_key, base_url, base_urls_json, api_key_plaintext, auth_mode, custom_headers_json, oauth_provider_type, source_provider_id, bridge_type, proxy_preset_uuid FROM providers WHERE id = ?1 AND enabled = 1",
        [provider_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?, row.get(9)?, row.get(10)?)),
    ).optional().map_err(|_| transport_error("provider lookup failed"))?;
    let Some((
        id,
        cli_key,
        base_url,
        base_urls_json,
        api_key_plaintext,
        auth_mode,
        custom_headers_json,
        oauth_provider_type,
        source_provider_id,
        bridge_type,
        proxy_preset_uuid,
    )) = row
    else {
        return Err(transport_error("provider is missing or disabled"));
    };
    let custom_headers = parse_provider_custom_headers_json(&custom_headers_json)
        .map_err(|_| transport_error("provider headers are invalid"))?;
    let proxy_mode_raw: String = conn
        .query_row(
            "SELECT proxy_mode FROM providers WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .map_err(|_| transport_error("provider proxy configuration unavailable"))?;
    let proxy_mode = crate::domain::proxy_presets::ProviderProxyMode::from_db(&proxy_mode_raw)
        .map_err(|_| transport_error("provider proxy configuration invalid"))?;
    let mut base_urls: Vec<String> = serde_json::from_str(&base_urls_json)
        .map_err(|_| transport_error("provider URL configuration is invalid"))?;
    if base_urls.is_empty() && !base_url.trim().is_empty() {
        base_urls.push(base_url);
    }
    let mut loaded = LoadedIqProvider {
        transport: providers::ProviderTransportContext {
            proxy_mode,
            proxy_preset_uuid,
            custom_headers,
            provider_id: id,
            base_urls,
            api_key_plaintext,
            auth_mode,
            oauth_provider_type,
        },
        cli_key,
        bridge_type,
        source_provider_id,
    };
    drop(conn);
    let bridge = loaded.bridge_type.clone();
    if loaded.bridge_type.as_deref() == Some("cx2cc") && loaded.source_provider_id.is_none() {
        return Err(transport_error("CX2CC source provider is missing"));
    }
    if let (Some(source_id), Some(bridge_type)) = (loaded.source_provider_id, bridge.as_deref()) {
        let (source, source_cli_key) =
            providers::get_source_provider_for_availability(db, source_id, bridge_type)
                .map_err(|_| transport_error("bridge source provider unavailable"))?;
        loaded.transport = source.transport_context();
        loaded.cli_key = source_cli_key;
    }
    Ok(loaded)
}

fn transport_error(message: &str) -> IqTransportError {
    IqTransportError {
        message: message.to_owned(),
    }
}

fn endpoint(base_url: &str, suffix: &str) -> Result<reqwest::Url, IqTransportError> {
    crate::gateway::util::build_target_url(base_url, suffix, None)
        .map_err(|_| transport_error("provider URL is invalid"))
}

fn bounded_usage_number(value: Option<&Value>) -> u64 {
    value
        .and_then(Value::as_u64)
        .and_then(|tokens| u32::try_from(tokens).ok())
        .map_or(0, u64::from)
}

fn build_request_body(request: &IqTransportRequest, protocol: IqTransportProtocol) -> Value {
    let images = &request.images;
    let effort = request
        .reasoning_effort
        .as_deref()
        .filter(|value| !value.trim().is_empty());
    let is_thinking = effort.is_some_and(|value| value != "none");
    let temperature = request.temperature.filter(|_| !is_thinking);
    match protocol {
        IqTransportProtocol::AnthropicMessages => {
            let mut content = Vec::with_capacity(images.len() + 1);
            content.extend(images.iter().map(|image| json!({
                "type":"image", "source":{"type":"base64","media_type":"image/png","data":image.base64}
            })));
            content.push(json!({"type":"text","text":request.prompt}));
            let max_tokens = if request.max_tokens == 0 {
                64000
            } else {
                request.max_tokens
            };
            let mut body = json!({"model":request.model,"max_tokens":max_tokens,"messages":[{"role":"user","content":content}]});
            if let Some(system) = request.system_prompt.as_deref() {
                body["system"] = json!(system);
            }
            if let Some(temperature) = temperature {
                body["temperature"] = json!(temperature);
            }
            if let Some(effort) = effort {
                if effort == "none" {
                    body["thinking"] = json!({"type":"disabled"});
                } else {
                    body["thinking"] = json!({"type":"adaptive", "display":"summarized"});
                    body["output_config"] = json!({"effort":effort});
                }
            }
            body
        }
        IqTransportProtocol::OpenAiResponses => {
            let mut content = images.iter().map(|image| json!({"type":"input_image","image_url":format!("data:image/png;base64,{}", image.base64)})).collect::<Vec<_>>();
            content.push(json!({"type":"input_text","text":request.prompt}));
            let mut body = json!({"model":request.model,"input":[{"role":"user","content":content}],"store":false,"stream":false});
            if request.max_tokens > 0 {
                body["max_output_tokens"] = json!(request.max_tokens);
            }
            if let Some(system) = request.system_prompt.as_deref() {
                body["instructions"] = json!(system);
            }
            if let Some(temperature) = temperature {
                body["temperature"] = json!(temperature);
            }
            if let Some(effort) = effort {
                body["reasoning"] = json!({"effort":effort});
                if is_thinking {
                    body["reasoning"]["summary"] = json!("auto");
                }
            }
            body
        }
        IqTransportProtocol::OpenAiChatCompletions => {
            let mut messages = Vec::new();
            if let Some(system) = request.system_prompt.as_deref() {
                messages.push(json!({"role":"system","content":system}));
            }
            let mut content = images.iter().map(|image| json!({"type":"image_url","image_url":{"url":format!("data:image/png;base64,{}", image.base64)}})).collect::<Vec<_>>();
            content.push(json!({"type":"text","text":request.prompt}));
            messages.push(json!({"role":"user","content":content}));
            let mut body = json!({"model":request.model,"messages":messages,"stream":false});
            if request.max_tokens > 0 {
                body[if is_thinking {
                    "max_completion_tokens"
                } else {
                    "max_tokens"
                }] = json!(request.max_tokens);
            }
            if let Some(temperature) = temperature {
                body["temperature"] = json!(temperature);
            }
            if let Some(effort) = effort {
                body["reasoning_effort"] = json!(effort);
            }
            body
        }
        IqTransportProtocol::GeminiGenerateContent => {
            let mut parts = images
                .iter()
                .map(|image| json!({"inlineData":{"mimeType":"image/png","data":image.base64}}))
                .collect::<Vec<_>>();
            parts.push(json!({"text":request.prompt}));
            let mut body =
                json!({"contents":[{"role":"user","parts":parts}],"generationConfig":{}});
            if request.max_tokens > 0 {
                body["generationConfig"]["maxOutputTokens"] = json!(request.max_tokens);
            }
            if let Some(system) = request.system_prompt.as_deref() {
                body["systemInstruction"] = json!({"parts":[{"text":system}]});
            }
            if let Some(temperature) = request.temperature {
                body["generationConfig"]["temperature"] = json!(temperature);
            }
            if let Some(effort) = effort {
                if request.model.starts_with("gemini-2.5") || !is_thinking {
                    let budget = match effort {
                        "none" => 0,
                        "low" => 1024,
                        "medium" => 4096,
                        "high" => 8192,
                        _ => 16384,
                    };
                    body["generationConfig"]["thinkingConfig"] =
                        json!({"thinkingBudget":budget,"includeThoughts":is_thinking});
                } else {
                    body["generationConfig"]["thinkingConfig"] =
                        json!({"thinkingLevel":effort.to_ascii_uppercase(),"includeThoughts":true});
                }
            }
            body
        }
    }
}

fn credential_header(
    protocol: IqTransportProtocol,
    credential: &str,
    headers: &mut HeaderMap,
) -> Result<(), IqTransportError> {
    let (name, value) = if protocol == IqTransportProtocol::AnthropicMessages {
        ("x-api-key", credential.to_owned())
    } else {
        ("authorization", format!("Bearer {credential}"))
    };
    headers.insert(
        name,
        HeaderValue::from_str(&value)
            .map_err(|_| transport_error("provider credential is invalid"))?,
    );
    Ok(())
}

fn redact(text: &str, credentials: &[String], custom_headers: &[ProviderCustomHeader]) -> String {
    let mut value = text.to_owned();
    for credential in credentials.iter().filter(|value| !value.is_empty()) {
        value = value.replace(credential, "[REDACTED]");
    }
    for header in custom_headers {
        let name = header.name.to_ascii_lowercase();
        let auth_name = [
            "auth",
            "key",
            "token",
            "secret",
            "cookie",
            "credential",
            "pass",
        ]
        .iter()
        .any(|part| name.contains(part));
        if (auth_name || header.value.len() >= 6) && !header.value.is_empty() {
            value = value.replace(&header.value, "[REDACTED]");
        }
    }
    let cleaned = BEARER_PATTERN.replace_all(&value, "Bearer [REDACTED]");
    KEY_PATTERN.replace_all(&cleaned, "[REDACTED]").into_owned()
}

pub(crate) fn redact_runtime_text(text: &str) -> String {
    redact(text, &[], &[])
}

fn truncate_utf8(value: &str, max_bytes: usize) -> String {
    let mut end = value.len().min(max_bytes);
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].to_owned()
}

fn response_text(value: &Value, protocol: IqTransportProtocol, gemini_oauth: bool) -> String {
    match protocol {
        IqTransportProtocol::AnthropicMessages => value
            .get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|block| block.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(""),
        IqTransportProtocol::OpenAiResponses => {
            let value = value.get("response").unwrap_or(value);
            if let Some(text) = value.get("output_text").and_then(Value::as_str) {
                return text.to_owned();
            }
            value
                .get("output")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|item| item.get("type").and_then(Value::as_str) != Some("reasoning"))
                .flat_map(|item| {
                    item.get("content")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                })
                .filter(|item| {
                    matches!(
                        item.get("type").and_then(Value::as_str),
                        Some("output_text" | "text")
                    )
                })
                .filter_map(|item| item.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("")
        }
        IqTransportProtocol::OpenAiChatCompletions => value
            .get("choices")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|choice| choice.get("message").or_else(|| choice.get("delta")))
            .filter_map(|message| message.get("content"))
            .flat_map(content_text)
            .collect::<Vec<_>>()
            .join(""),
        IqTransportProtocol::GeminiGenerateContent => {
            let value = if gemini_oauth {
                match crate::gateway::probe_gemini_oauth_response(value) {
                    Ok(response) => response,
                    Err(_) => return String::new(),
                }
            } else {
                value
            };
            value
                .get("candidates")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .flat_map(|candidate| {
                    candidate
                        .get("content")
                        .and_then(|content| content.get("parts"))
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                })
                .filter(|part| part.get("thought").and_then(Value::as_bool) != Some(true))
                .filter_map(|part| part.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("")
        }
    }
}

fn content_text(value: &Value) -> Vec<&str> {
    match value {
        Value::String(text) => vec![text.as_str()],
        Value::Array(parts) => parts
            .iter()
            .filter(|part| part.get("type").and_then(Value::as_str) != Some("thinking"))
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect(),
        _ => Vec::new(),
    }
}

#[derive(Default)]
struct TransportAccumulator {
    text: String,
    reasoning: String,
    finish_reason: Option<String>,
    usage: Option<IqTokenUsage>,
    response_model: Option<String>,
}

fn parse_finish_reason(
    value: &Value,
    protocol: IqTransportProtocol,
    gemini_oauth: bool,
) -> Option<String> {
    let payload = if protocol == IqTransportProtocol::OpenAiResponses {
        value.get("response").unwrap_or(value)
    } else if protocol == IqTransportProtocol::GeminiGenerateContent && gemini_oauth {
        crate::gateway::probe_gemini_oauth_response(value).ok()?
    } else {
        value
    };
    match protocol {
        IqTransportProtocol::OpenAiResponses => {
            let reason = payload
                .get("incomplete_details")
                .and_then(|details| details.get("reason"))
                .and_then(Value::as_str);
            match reason {
                Some("max_output_tokens") => Some("max_tokens".into()),
                Some("content_filter") => Some("content_filter".into()),
                _ if payload.get("status").and_then(Value::as_str) == Some("completed") => {
                    Some("completed".into())
                }
                _ => None,
            }
        }
        IqTransportProtocol::AnthropicMessages => payload["stop_reason"]
            .as_str()
            .or_else(|| payload["message"]["stop_reason"].as_str())
            .or_else(|| payload["delta"]["stop_reason"].as_str())
            .and_then(|reason| match reason {
                "max_tokens" => Some("max_tokens"),
                "end_turn" | "stop_sequence" => Some("end_turn"),
                "refusal" => Some("content_filter"),
                _ => None,
            })
            .map(str::to_owned),
        IqTransportProtocol::OpenAiChatCompletions => payload
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|choices| choices.first())
            .and_then(|choice| choice.get("finish_reason"))
            .and_then(Value::as_str)
            .and_then(|reason| {
                matches!(reason, "length" | "stop" | "content_filter").then_some(reason)
            })
            .map(str::to_owned),
        IqTransportProtocol::GeminiGenerateContent => payload
            .get("candidates")
            .and_then(Value::as_array)
            .and_then(|candidates| candidates.first())
            .and_then(|candidate| candidate.get("finishReason"))
            .and_then(Value::as_str)
            .and_then(|reason| match reason {
                "MAX_TOKENS" => Some("max_tokens"),
                "STOP" => Some("stop"),
                "SAFETY" | "RECITATION" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "SPII"
                | "IMAGE_SAFETY" => Some("content_filter"),
                _ => None,
            })
            .map(str::to_owned),
    }
}

fn usage_from(
    value: &Value,
    protocol: IqTransportProtocol,
    gemini_oauth: bool,
) -> Option<IqTokenUsage> {
    let payload = if protocol == IqTransportProtocol::OpenAiResponses {
        value.get("response").unwrap_or(value)
    } else if protocol == IqTransportProtocol::GeminiGenerateContent && gemini_oauth {
        crate::gateway::probe_gemini_oauth_response(value).ok()?
    } else {
        value
    };
    let usage = match protocol {
        IqTransportProtocol::AnthropicMessages => payload.get("usage").or_else(|| {
            payload
                .get("message")
                .and_then(|message| message.get("usage"))
        })?,
        IqTransportProtocol::OpenAiResponses => payload.get("usage")?,
        IqTransportProtocol::OpenAiChatCompletions => payload.get("usage")?,
        IqTransportProtocol::GeminiGenerateContent => payload.get("usageMetadata")?,
    }
    .as_object()?;
    let number = bounded_usage_number;
    let (input, output, reasoning, cache, total) = match protocol {
        IqTransportProtocol::AnthropicMessages => (
            number(usage.get("input_tokens"))
                .saturating_add(number(usage.get("cache_read_input_tokens")))
                .saturating_add(number(usage.get("cache_creation_input_tokens"))),
            number(usage.get("output_tokens")),
            number(usage.get("reasoning_tokens")),
            number(usage.get("cache_read_input_tokens")),
            0,
        ),
        IqTransportProtocol::OpenAiResponses => (
            number(usage.get("input_tokens")),
            number(usage.get("output_tokens")),
            number(
                usage
                    .get("output_tokens_details")
                    .and_then(|details| details.get("reasoning_tokens")),
            ),
            number(
                usage
                    .get("input_tokens_details")
                    .and_then(|details| details.get("cached_tokens")),
            ),
            number(usage.get("total_tokens")),
        ),
        IqTransportProtocol::OpenAiChatCompletions => (
            number(usage.get("prompt_tokens")),
            number(usage.get("completion_tokens")),
            number(
                usage
                    .get("completion_tokens_details")
                    .and_then(|details| details.get("reasoning_tokens")),
            ),
            number(
                usage
                    .get("prompt_tokens_details")
                    .and_then(|details| details.get("cached_tokens")),
            ),
            number(usage.get("total_tokens")),
        ),
        IqTransportProtocol::GeminiGenerateContent => (
            number(usage.get("promptTokenCount")),
            number(usage.get("candidatesTokenCount")),
            number(usage.get("thoughtsTokenCount")),
            number(usage.get("cachedContentTokenCount")),
            number(usage.get("totalTokenCount")),
        ),
    };
    Some(IqTokenUsage {
        input_tokens: input,
        output_tokens: output,
        reasoning_tokens: reasoning,
        cache_read_tokens: cache,
        total_tokens: if total > 0 {
            total
        } else {
            input.saturating_add(output)
        },
    })
}

fn response_reasoning(value: &Value, protocol: IqTransportProtocol, gemini_oauth: bool) -> String {
    let payload = if protocol == IqTransportProtocol::OpenAiResponses {
        value.get("response").unwrap_or(value)
    } else if protocol == IqTransportProtocol::GeminiGenerateContent && gemini_oauth {
        match crate::gateway::probe_gemini_oauth_response(value) {
            Ok(value) => value,
            Err(_) => return String::new(),
        }
    } else {
        value
    };
    match protocol {
        IqTransportProtocol::AnthropicMessages => payload
            .get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|block| block.get("type").and_then(Value::as_str) == Some("thinking"))
            .filter_map(|block| block.get("thinking").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(""),
        IqTransportProtocol::OpenAiResponses => payload
            .get("output")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|item| item.get("type").and_then(Value::as_str) == Some("reasoning"))
            .flat_map(|item| {
                item.get("summary")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
            })
            .filter_map(|item| item.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(""),
        IqTransportProtocol::OpenAiChatCompletions => payload
            .get("choices")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|choice| choice.get("message").or_else(|| choice.get("delta")))
            .filter_map(|message| {
                message
                    .get("reasoning_content")
                    .or_else(|| message.get("reasoning"))
            })
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(""),
        IqTransportProtocol::GeminiGenerateContent => payload
            .get("candidates")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .flat_map(|candidate| {
                candidate
                    .get("content")
                    .and_then(|content| content.get("parts"))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
            })
            .filter(|part| part.get("thought").and_then(Value::as_bool) == Some(true))
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(""),
    }
}

fn model_from(value: &Value, protocol: IqTransportProtocol, gemini_oauth: bool) -> Option<String> {
    let payload = if protocol == IqTransportProtocol::OpenAiResponses {
        value.get("response").unwrap_or(value)
    } else if protocol == IqTransportProtocol::GeminiGenerateContent && gemini_oauth {
        crate::gateway::probe_gemini_oauth_response(value).ok()?
    } else {
        value
    };
    payload
        .get("model")
        .or_else(|| payload.get("modelVersion"))
        .or_else(|| {
            payload
                .get("message")
                .and_then(|message| message.get("model"))
        })
        .and_then(Value::as_str)
        .map(str::to_owned)
}

fn add_metadata(
    acc: &mut TransportAccumulator,
    value: &Value,
    protocol: IqTransportProtocol,
    gemini_oauth: bool,
) {
    if let Some(reason) = parse_finish_reason(value, protocol, gemini_oauth) {
        acc.finish_reason = Some(reason);
    }
    if let Some(usage) = usage_from(value, protocol, gemini_oauth) {
        let mut merged = if let Some(previous) = &acc.usage {
            IqTokenUsage {
                input_tokens: previous.input_tokens.max(usage.input_tokens),
                output_tokens: previous.output_tokens.max(usage.output_tokens),
                reasoning_tokens: previous.reasoning_tokens.max(usage.reasoning_tokens),
                cache_read_tokens: previous.cache_read_tokens.max(usage.cache_read_tokens),
                total_tokens: previous.total_tokens.max(usage.total_tokens),
            }
        } else {
            usage
        };
        merged.total_tokens = merged
            .total_tokens
            .max(merged.input_tokens.saturating_add(merged.output_tokens));
        acc.usage = Some(merged);
    }
    if let Some(model) = model_from(value, protocol, gemini_oauth) {
        acc.response_model = Some(model);
    }
}

fn append_sse_frame(
    output: &mut TransportAccumulator,
    bytes: &[u8],
    protocol: IqTransportProtocol,
    gemini_oauth: bool,
) -> Result<(), IqTransportError> {
    let frame =
        std::str::from_utf8(bytes).map_err(|_| transport_error("upstream stream was not UTF-8"))?;
    let data = frame
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .map(|line| line.strip_prefix(' ').unwrap_or(line))
        .collect::<Vec<_>>()
        .join("\n");
    if data.trim().is_empty() || data.trim() == "[DONE]" {
        return Ok(());
    }
    let value: Value = serde_json::from_str(&data)
        .map_err(|_| transport_error("upstream stream frame was invalid"))?;
    let kind = value.get("type").and_then(Value::as_str).or_else(|| {
        frame
            .lines()
            .find_map(|line| line.strip_prefix("event:").map(str::trim))
    });
    if value.get("error").is_some_and(|error| !error.is_null())
        || matches!(kind, Some("error" | "response.failed"))
    {
        return Err(transport_error("upstream stream reported an error"));
    }
    match protocol {
        IqTransportProtocol::GeminiGenerateContent => {
            let value = if gemini_oauth {
                crate::gateway::probe_gemini_oauth_response(&value)
                    .map_err(|_| transport_error("Gemini OAuth response frame was invalid"))?
            } else {
                &value
            };
            output.text.push_str(&response_text(value, protocol, false));
            output
                .reasoning
                .push_str(&response_reasoning(value, protocol, false));
            add_metadata(output, value, protocol, false);
        }
        IqTransportProtocol::OpenAiChatCompletions => {
            output
                .text
                .push_str(&response_text(&value, protocol, false));
            output
                .reasoning
                .push_str(&response_reasoning(&value, protocol, false));
            add_metadata(output, &value, protocol, false);
        }
        IqTransportProtocol::OpenAiResponses => {
            if kind == Some("response.output_text.delta") {
                output.text.push_str(
                    value["delta"]
                        .as_str()
                        .ok_or_else(|| transport_error("invalid response text delta"))?,
                );
            } else if matches!(
                kind,
                Some("response.reasoning_summary_text.delta" | "response.reasoning_text.delta")
            ) {
                output.reasoning.push_str(
                    value["delta"]
                        .as_str()
                        .ok_or_else(|| transport_error("invalid response reasoning delta"))?,
                );
            } else if matches!(kind, Some("response.completed" | "response.incomplete")) {
                if output.text.is_empty() {
                    output
                        .text
                        .push_str(&response_text(&value, protocol, false));
                }
                if output.reasoning.is_empty() {
                    output
                        .reasoning
                        .push_str(&response_reasoning(&value, protocol, false));
                }
            }
            add_metadata(output, &value, protocol, false);
            if kind == Some("response.incomplete") && output.finish_reason.is_none() {
                return Err(transport_error(
                    "upstream reported an unknown incomplete response reason",
                ));
            }
        }
        IqTransportProtocol::AnthropicMessages => {
            if matches!(kind, Some("message_start" | "message_delta")) {
                add_metadata(output, &value, protocol, false);
            }
            if let Some(block) = match kind {
                Some("content_block_start") => value.get("content_block"),
                Some("content_block_delta") => value.get("delta"),
                _ => None,
            } {
                match block["type"].as_str() {
                    Some("text" | "text_delta") => output
                        .text
                        .push_str(block["text"].as_str().unwrap_or_default()),
                    Some("thinking" | "thinking_delta") => output
                        .reasoning
                        .push_str(block["thinking"].as_str().unwrap_or_default()),
                    _ => {}
                }
            }
        }
    }
    if output.text.len() > RESPONSE_LIMIT || output.reasoning.len() > RESPONSE_LIMIT {
        return Err(transport_error("upstream response exceeded 256 KiB"));
    }
    Ok(())
}

async fn read_response(
    response: reqwest::Response,
    protocol: IqTransportProtocol,
    gemini_oauth: bool,
) -> Result<TransportAccumulator, IqTransportError> {
    let is_sse = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(';')
                .next()
                .is_some_and(|mime| mime.trim() == "text/event-stream")
        });
    let mut response = response;
    let mut bytes = Vec::new();
    let mut output = TransportAccumulator::default();
    let mut wire_bytes = 0;
    let limit = if is_sse {
        SSE_WIRE_LIMIT
    } else {
        RESPONSE_LIMIT
    };
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        transport_error(if error.is_timeout() {
            "upstream response timed out"
        } else {
            "upstream response read failed"
        })
    })? {
        wire_bytes += chunk.len();
        if wire_bytes > limit {
            return Err(transport_error("upstream response exceeded its size limit"));
        }
        bytes.extend_from_slice(&chunk);
        if is_sse {
            let mut consumed = 0;
            while let Some(size) = crate::gateway::next_frame_end(&bytes[consumed..]) {
                append_sse_frame(
                    &mut output,
                    &bytes[consumed..consumed + size],
                    protocol,
                    gemini_oauth,
                )?;
                consumed += size;
            }
            drop(bytes.drain(..consumed));
        }
    }
    if is_sse {
        append_sse_frame(&mut output, &bytes, protocol, gemini_oauth)?;
    } else {
        let value: Value = serde_json::from_slice(&bytes)
            .map_err(|_| transport_error("upstream response JSON was invalid"))?;
        output.text = response_text(&value, protocol, gemini_oauth);
        output.reasoning = response_reasoning(&value, protocol, gemini_oauth);
        output.finish_reason = parse_finish_reason(&value, protocol, gemini_oauth);
        output.usage = usage_from(&value, protocol, gemini_oauth);
        output.response_model = model_from(&value, protocol, gemini_oauth);
    }
    if output.text.trim().is_empty() && output.finish_reason.is_none() {
        return Err(transport_error(
            "upstream response contained no answer text",
        ));
    }
    Ok(output)
}

pub(crate) async fn send(
    db: db::Db,
    request: &IqTransportRequest,
) -> Result<IqTransportResponse, IqTransportError> {
    if request.provider_id <= 0
        || !(request.max_tokens == 0 || (64..=65536).contains(&request.max_tokens))
        || !(15..=300).contains(&request.timeout_secs)
        || request.model.trim().is_empty()
        || request.model.len() > 256
        || request.model.chars().any(char::is_control)
        || request
            .temperature
            .is_some_and(|value| !value.is_finite() || !(0.0..=2.0).contains(&value))
        || request.reasoning_effort.as_deref().is_some_and(|value| {
            !value.trim().is_empty()
                && !matches!(value, "none" | "low" | "medium" | "high" | "xhigh")
        })
        || request
            .images
            .iter()
            .any(|image| image.base64.len() > 256 * 1024)
    {
        return Err(transport_error("IQ-test transport request is out of range"));
    }
    let load_db = db.clone();
    let provider_id = request.provider_id;
    let provider = crate::blocking::run("iq_test_provider_load", move || {
        load_provider(&load_db, provider_id).map_err(|error| error.message)
    })
    .await
    .map_err(|_| transport_error("provider setup failed"))?;
    let protocol = protocol_for_provider(&provider.cli_key, provider.bridge_type.as_deref());
    if protocol == IqTransportProtocol::GeminiGenerateContent
        && (request.model == "."
            || request.model.contains("..")
            || !request
                .model
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.')))
    {
        return Err(transport_error("invalid Gemini model path segment"));
    }
    let custom_headers = provider.transport.custom_headers.clone();
    let base = crate::gateway::resolve_transport_base_url(&provider.transport, &provider.cli_key)
        .map_err(|_| transport_error("provider endpoint unavailable"))?;
    let route = crate::gateway::http_client::resolve_provider_proxy(
        provider.transport.proxy_mode,
        provider.transport.proxy_preset_uuid.as_deref(),
    );
    let client = crate::gateway::http_client::with_proxy_route(
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(request.timeout_secs.into()))
            .redirect(reqwest::redirect::Policy::none()),
        &route,
    )
    .map_err(|_| transport_error("HTTP client setup failed"))?
    .build()
    .map_err(|_| transport_error("HTTP client setup failed"))?;
    let mut url = match protocol {
        IqTransportProtocol::AnthropicMessages => endpoint(&base, "/v1/messages")?,
        IqTransportProtocol::OpenAiResponses => endpoint(&base, "/v1/responses")?,
        IqTransportProtocol::OpenAiChatCompletions => endpoint(&base, "/v1/chat/completions")?,
        IqTransportProtocol::GeminiGenerateContent => endpoint(
            &base,
            &format!("/v1beta/models/{}:generateContent", request.model),
        )?,
    };
    let mut body = build_request_body(request, protocol);
    let mut headers = HeaderMap::new();
    headers.insert(
        reqwest::header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    if matches!(protocol, IqTransportProtocol::AnthropicMessages) {
        headers.insert("anthropic-version", HeaderValue::from_static("2023-06-01"));
    }
    inject_provider_custom_headers(&mut headers, &custom_headers)
        .map_err(|_| transport_error("provider headers are invalid"))?;
    let effective_credential = providers::resolve_effective_transport_credential(
        &db,
        &client,
        &provider.cli_key,
        &provider.transport,
    )
    .await;
    let effective_credential = match effective_credential {
        Ok(value) => value,
        Err(_) => return Err(transport_error("provider credential unavailable")),
    };
    if effective_credential.is_empty() {
        return Err(transport_error("provider credential unavailable"));
    }
    let mut credentials = vec![effective_credential.clone()];
    if provider.transport.auth_mode == "oauth" {
        headers.remove("x-api-key");
        let adapter = crate::gateway::oauth::registry::resolve_oauth_adapter(
            &provider.cli_key,
            provider.transport.provider_id,
            provider.transport.oauth_provider_type.as_deref(),
        )
        .map_err(|_| transport_error("provider OAuth adapter unavailable"))?;
        adapter
            .inject_upstream_headers(&mut headers, &effective_credential)
            .map_err(|_| transport_error("provider OAuth headers invalid"))?;
        if provider.cli_key == "codex" && protocol == IqTransportProtocol::OpenAiResponses {
            url = endpoint(&base, "/responses")?;
            body["stream"] = json!(true);
            body["store"] = json!(false);
            let details = providers::get_oauth_details_for_credential(
                &db,
                provider.transport.provider_id,
                None,
            )
            .await
            .map_err(|_| transport_error("provider OAuth account unavailable"))?;
            if let Some(account_id) = crate::gateway::probe_codex_account_id(
                details.oauth_id_token.as_deref(),
            )
            .or_else(|| crate::gateway::probe_codex_account_id(Some(&details.oauth_access_token)))
            {
                headers.insert(
                    "chatgpt-account-id",
                    HeaderValue::from_str(&account_id)
                        .map_err(|_| transport_error("provider OAuth account invalid"))?,
                );
                credentials.push(account_id);
            }
        } else if provider.cli_key == "gemini" {
            super::client_sim::apply(
                protocol,
                request.client_simulation_mode,
                &mut headers,
                &mut body,
            );
            let prepared = crate::gateway::prepare_gemini_oauth_probe(
                &client,
                &effective_credential,
                url.path(),
                &body,
            )
            .await
            .map_err(|_| transport_error("Gemini OAuth request preparation failed"))?;
            url = reqwest::Url::parse(&prepared.0)
                .map_err(|_| transport_error("Gemini OAuth endpoint invalid"))?;
            body = prepared.1;
        }
    } else if protocol == IqTransportProtocol::GeminiGenerateContent {
        url.query_pairs_mut()
            .append_pair("key", &effective_credential);
    } else {
        credential_header(protocol, &effective_credential, &mut headers)?;
    }
    let gemini_oauth = provider.transport.auth_mode == "oauth" && provider.cli_key == "gemini";
    if !gemini_oauth {
        super::client_sim::apply(
            protocol,
            request.client_simulation_mode,
            &mut headers,
            &mut body,
        );
    }
    if provider.transport.auth_mode == "oauth"
        && provider.cli_key == "codex"
        && protocol == IqTransportProtocol::OpenAiResponses
    {
        body = crate::gateway::probe_codex_oauth_body(&body);
    }
    if protocol == IqTransportProtocol::AnthropicMessages
        && request.client_simulation_mode == super::types::IqClientSimulationMode::MatchCli
    {
        url.query_pairs_mut().append_pair("beta", "true");
    }
    let response = client
        .post(url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|error| {
            transport_error(if error.is_timeout() {
                "upstream request timed out"
            } else {
                "upstream request failed"
            })
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(transport_error(&format!(
            "upstream returned HTTP {}",
            status.as_u16()
        )));
    }
    let result = read_response(response, protocol, gemini_oauth).await?;
    let reasoning_preview = (!result.reasoning.is_empty()).then(|| {
        truncate_utf8(
            &redact(&result.reasoning, &credentials, &custom_headers),
            4 * 1024,
        )
    });
    Ok(IqTransportResponse {
        text: truncate_utf8(
            &redact(&result.text, &credentials, &custom_headers),
            RESPONSE_LIMIT,
        ),
        reasoning_chars: result.reasoning.chars().count() as u32,
        reasoning_preview,
        finish_reason: result.finish_reason,
        usage: result.usage,
        response_model: result
            .response_model
            .map(|model| redact(&model, &credentials, &custom_headers)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::iq_test::types::IqClientSimulationMode;

    #[test]
    fn bridge_protocol_controls_wire_format_and_credential_header() {
        use IqTransportProtocol::{AnthropicMessages, OpenAiChatCompletions, OpenAiResponses};

        for (cli, bridge_type, expected, header, value) in [
            (
                "claude",
                Some(providers::CODEX_TO_OPENAI_CHAT_BRIDGE_TYPE),
                OpenAiChatCompletions,
                "authorization",
                "Bearer example",
            ),
            (
                "codex",
                Some(providers::CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE),
                AnthropicMessages,
                "x-api-key",
                "example",
            ),
            (
                "claude",
                Some(providers::CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE),
                OpenAiResponses,
                "authorization",
                "Bearer example",
            ),
            (
                "claude",
                Some(providers::CX2CC_BRIDGE_TYPE),
                OpenAiResponses,
                "authorization",
                "Bearer example",
            ),
            ("claude", None, AnthropicMessages, "x-api-key", "example"),
            (
                "codex",
                None,
                OpenAiResponses,
                "authorization",
                "Bearer example",
            ),
            (
                "grok",
                None,
                OpenAiChatCompletions,
                "authorization",
                "Bearer example",
            ),
        ] {
            let protocol = protocol_for_provider(cli, bridge_type);
            assert_eq!(protocol, expected);
            let mut headers = HeaderMap::new();
            credential_header(protocol, "example", &mut headers).unwrap();
            assert_eq!(headers.len(), 1);
            assert_eq!(headers[header], value);
        }
        assert_eq!(
            protocol_for_provider("gemini", None),
            IqTransportProtocol::GeminiGenerateContent
        );
    }

    #[test]
    fn redacts_short_auth_header_values_and_regular_values() {
        let headers = vec![
            ProviderCustomHeader {
                name: "x-auth".into(),
                value: "a1".into(),
            },
            ProviderCustomHeader {
                name: "x-tenant".into(),
                value: "tenant-secret".into(),
            },
        ];
        let cleaned = redact(
            "echo a1 tenant-secret and Bearer visible-token and sk-12345678",
            &[],
            &headers,
        );
        assert!(!cleaned.contains("a1"));
        assert!(!cleaned.contains("tenant-secret"));
        assert!(!cleaned.contains("visible-token"));
        assert!(!cleaned.contains("sk-12345678"));
    }

    #[test]
    fn response_parsers_omit_thinking_blocks() {
        let value = json!({"content":[{"type":"thinking","thinking":"hidden"},{"type":"text","text":"visible"}]});
        assert_eq!(
            response_text(&value, IqTransportProtocol::AnthropicMessages, false),
            "visible"
        );
    }

    #[test]
    fn response_parsers_unwrap_gemini_oauth_and_completed_responses_frames() {
        let gemini =
            json!({"response":{"candidates":[{"content":{"parts":[{"text":"gemini answer"}]}}]}});
        assert_eq!(
            response_text(&gemini, IqTransportProtocol::GeminiGenerateContent, true),
            "gemini answer"
        );
        let mut responses = TransportAccumulator::default();
        append_sse_frame(&mut responses, b"data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output_text\":\"complete\",\"usage\":{\"input_tokens\":4,\"output_tokens\":2},\"model\":\"actual\"}}\n\n", IqTransportProtocol::OpenAiResponses, false).unwrap();
        assert_eq!(responses.text, "complete");
        assert_eq!(responses.finish_reason.as_deref(), Some("completed"));
        assert_eq!(
            responses.usage.as_ref().map(|usage| usage.total_tokens),
            Some(6)
        );
        assert_eq!(responses.response_model.as_deref(), Some("actual"));
        let mut stream = TransportAccumulator::default();
        for text in ["gemini ", "stream"] {
            let frame = format!(
                "data: {}\n\n",
                json!({"response":{"candidates":[{"content":{"parts":[{"text":text}]}}]}})
            );
            append_sse_frame(
                &mut stream,
                frame.as_bytes(),
                IqTransportProtocol::GeminiGenerateContent,
                true,
            )
            .unwrap();
        }
        assert_eq!(stream.text, "gemini stream");
    }

    #[test]
    fn finish_reasons_are_normalized_and_incomplete_responses_are_not_errors() {
        assert_eq!(
            parse_finish_reason(
                &json!({"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}),
                IqTransportProtocol::OpenAiResponses,
                false
            )
            .as_deref(),
            Some("max_tokens")
        );
        assert_eq!(
            parse_finish_reason(
                &json!({"status":"incomplete","incomplete_details":{"reason":"content_filter"}}),
                IqTransportProtocol::OpenAiResponses,
                false
            )
            .as_deref(),
            Some("content_filter")
        );
        assert_eq!(
            parse_finish_reason(
                &json!({"stop_reason":"stop_sequence"}),
                IqTransportProtocol::AnthropicMessages,
                false
            )
            .as_deref(),
            Some("end_turn")
        );
        assert_eq!(
            parse_finish_reason(
                &json!({"stop_reason":"refusal"}),
                IqTransportProtocol::AnthropicMessages,
                false
            )
            .as_deref(),
            Some("content_filter")
        );
        assert_eq!(
            parse_finish_reason(
                &json!({"candidates":[{"finishReason":"SAFETY"}]}),
                IqTransportProtocol::GeminiGenerateContent,
                false
            )
            .as_deref(),
            Some("content_filter")
        );
        assert_eq!(
            parse_finish_reason(
                &json!({"choices":[{"finish_reason":"length"}]}),
                IqTransportProtocol::OpenAiChatCompletions,
                false
            )
            .as_deref(),
            Some("length")
        );
        let mut incomplete = TransportAccumulator::default();
        append_sse_frame(&mut incomplete, b"data: {\"type\":\"response.incomplete\",\"response\":{\"status\":\"incomplete\",\"incomplete_details\":{\"reason\":\"max_output_tokens\"},\"output_text\":\"partial\",\"usage\":{\"input_tokens\":10,\"output_tokens\":5}}}\n\n", IqTransportProtocol::OpenAiResponses, false).unwrap();
        assert_eq!(incomplete.text, "partial");
        assert_eq!(incomplete.finish_reason.as_deref(), Some("max_tokens"));
        assert_eq!(
            incomplete.usage.as_ref().map(|usage| usage.total_tokens),
            Some(15)
        );
    }

    #[test]
    fn anthropic_stream_combines_start_usage_with_final_stop_reason() {
        let mut response = TransportAccumulator::default();
        for frame in [
            r#"data: {"type":"message_start","message":{"model":"actual","usage":{"input_tokens":15,"cache_read_input_tokens":3}}}"#,
            r#"data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"note"}}"#,
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"answer"}}"#,
            r#"data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":5}}"#,
        ] {
            append_sse_frame(
                &mut response,
                frame.as_bytes(),
                IqTransportProtocol::AnthropicMessages,
                false,
            )
            .unwrap();
        }
        assert_eq!(response.text, "answer");
        assert_eq!(response.reasoning, "note");
        assert_eq!(response.finish_reason.as_deref(), Some("max_tokens"));
        assert_eq!(response.response_model.as_deref(), Some("actual"));
        assert_eq!(response.usage.unwrap().total_tokens, 23);
    }

    #[test]
    fn usage_and_reasoning_observation_cover_all_protocol_shapes() {
        let responses = json!({"response":{"usage":{"input_tokens":10,"output_tokens":7,"output_tokens_details":{"reasoning_tokens":3},"input_tokens_details":{"cached_tokens":2}},"model":"m"}});
        assert_eq!(
            usage_from(&responses, IqTransportProtocol::OpenAiResponses, false)
                .unwrap()
                .total_tokens,
            17
        );
        let anthropic = json!({"usage":{"input_tokens":11,"output_tokens":8,"cache_read_input_tokens":4},"content":[{"type":"thinking","thinking":"reason"},{"type":"text","text":"answer"}]});
        let anthropic_usage =
            usage_from(&anthropic, IqTransportProtocol::AnthropicMessages, false).unwrap();
        assert_eq!(
            (
                anthropic_usage.input_tokens,
                anthropic_usage.cache_read_tokens,
                anthropic_usage.total_tokens
            ),
            (15, 4, 23)
        );
        assert_eq!(
            response_reasoning(&anthropic, IqTransportProtocol::AnthropicMessages, false),
            "reason"
        );
        let chat = json!({"usage":{"prompt_tokens":12,"completion_tokens":9,"completion_tokens_details":{"reasoning_tokens":5}},"choices":[{"message":{"reasoning_content":"think","content":"answer"}}]});
        assert_eq!(
            usage_from(&chat, IqTransportProtocol::OpenAiChatCompletions, false)
                .unwrap()
                .reasoning_tokens,
            5
        );
        assert_eq!(
            response_reasoning(&chat, IqTransportProtocol::OpenAiChatCompletions, false),
            "think"
        );
        let gemini = json!({"response":{"usageMetadata":{"promptTokenCount":13,"candidatesTokenCount":10,"thoughtsTokenCount":6,"cachedContentTokenCount":2,"totalTokenCount":23},"candidates":[{"content":{"parts":[{"thought":true,"text":"thinking"}]}}]}});
        let gemini_usage =
            usage_from(&gemini, IqTransportProtocol::GeminiGenerateContent, true).unwrap();
        assert_eq!(
            (
                gemini_usage.reasoning_tokens,
                gemini_usage.cache_read_tokens,
                gemini_usage.total_tokens
            ),
            (6, 2, 23)
        );
        assert_eq!(
            response_reasoning(&gemini, IqTransportProtocol::GeminiGenerateContent, true),
            "thinking"
        );
    }

    #[test]
    fn zero_max_tokens_is_omitted_except_anthropic_fallback() {
        let mut request = IqTransportRequest {
            provider_id: 1,
            model: "m".into(),
            prompt: "p".into(),
            system_prompt: None,
            max_tokens: 0,
            timeout_secs: 30,
            temperature: None,
            images: vec![],
            reasoning_effort: None,
            client_simulation_mode: IqClientSimulationMode::Standard,
        };
        assert_eq!(
            build_request_body(&request, IqTransportProtocol::AnthropicMessages)["max_tokens"],
            64000
        );
        assert!(
            build_request_body(&request, IqTransportProtocol::OpenAiResponses)
                .get("max_output_tokens")
                .is_none()
        );
        assert!(
            build_request_body(&request, IqTransportProtocol::OpenAiChatCompletions)
                .get("max_tokens")
                .is_none()
        );
        assert!(
            build_request_body(&request, IqTransportProtocol::GeminiGenerateContent)
                ["generationConfig"]
                .get("maxOutputTokens")
                .is_none()
        );
        request.reasoning_effort = Some("high".into());
        assert_eq!(
            build_request_body(&request, IqTransportProtocol::OpenAiResponses)["reasoning"]
                ["effort"],
            "high"
        );
        assert_eq!(
            build_request_body(&request, IqTransportProtocol::OpenAiChatCompletions)
                ["reasoning_effort"],
            "high"
        );
        assert_eq!(
            build_request_body(&request, IqTransportProtocol::AnthropicMessages)["output_config"]
                ["effort"],
            "high"
        );
        assert_eq!(
            build_request_body(&request, IqTransportProtocol::GeminiGenerateContent)
                ["generationConfig"]["thinkingConfig"]["thinkingLevel"],
            "HIGH"
        );
        request.reasoning_effort = Some(String::new());
        assert!(
            build_request_body(&request, IqTransportProtocol::OpenAiResponses)
                .get("reasoning")
                .is_none()
        );
    }
}
