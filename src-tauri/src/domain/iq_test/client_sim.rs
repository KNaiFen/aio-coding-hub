//! Client traits adapted from xiaopeng66/magpie-model-lab.
//! MIT License, Copyright (c) 2026 renyingpeng.

use super::types::{IqClientSimulationMode, IqTransportProtocol};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde_json::{json, Value};
use std::sync::OnceLock;

static SESSION_ID: OnceLock<String> = OnceLock::new();

fn insert_if_missing(headers: &mut HeaderMap, name: &'static str, value: &'static str) {
    let name = HeaderName::from_static(name);
    if !headers.contains_key(&name) {
        headers.insert(name, HeaderValue::from_static(value));
    }
}

fn prepend_system(body: &mut Value, key: &str, prefix: &str) {
    let current = body.get(key).cloned();
    let value = match current {
        Some(Value::String(text)) => {
            json!([{ "type": "text", "text": prefix }, { "type": "text", "text": text }])
        }
        Some(Value::Array(mut items)) => {
            items.insert(0, json!({"type":"text", "text":prefix}));
            Value::Array(items)
        }
        _ => json!([{ "type": "text", "text": prefix }]),
    };
    body[key] = value;
}

fn merge_anthropic_beta(headers: &mut HeaderMap, additions: &[&str]) {
    let mut values = Vec::new();
    let existing = headers.get_all("anthropic-beta");
    for value in existing
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .chain(additions.iter().copied())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if !values.contains(&value) {
            values.push(value);
        }
    }
    let merged = HeaderValue::from_str(&values.join(","))
        .expect("Anthropic beta flags are valid header text");
    headers.insert("anthropic-beta", merged);
}

pub(crate) fn apply(
    protocol: IqTransportProtocol,
    mode: IqClientSimulationMode,
    headers: &mut HeaderMap,
    body: &mut Value,
) {
    if mode != IqClientSimulationMode::MatchCli {
        return;
    }
    let session = SESSION_ID.get_or_init(crate::shared::uuid::new_uuid_v4);
    match protocol {
        IqTransportProtocol::OpenAiResponses => {
            insert_if_missing(headers, "user-agent", "Codex Desktop/0.169.0-alpha.11.1 (Windows 10.0.26220; x86_64) unknown (Codex Desktop; 26.1111.21308)");
            insert_if_missing(headers, "originator", "Codex Desktop");
            for name in ["session-id", "thread-id", "x-client-request-id"] {
                if !headers.contains_key(name) {
                    headers.insert(
                        name,
                        HeaderValue::from_str(session).expect("UUID is a valid header"),
                    );
                }
            }
            insert_if_missing(headers, "x-codex-beta-features", "remote_compaction_v2");
            body["store"] = json!(false);
            let current = body
                .get("instructions")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            body["instructions"] = json!(if current.is_empty() {
                "You are Codex, a coding agent based on GPT-5.".to_owned()
            } else {
                format!("You are Codex, a coding agent based on GPT-5.\n\n{current}")
            });
        }
        IqTransportProtocol::AnthropicMessages => {
            insert_if_missing(headers, "user-agent", "claude-cli/2.1.325 (external, cli)");
            insert_if_missing(headers, "x-app", "cli");
            if !headers.contains_key("x-claude-code-session-id") {
                headers.insert(
                    "x-claude-code-session-id",
                    HeaderValue::from_str(session).expect("UUID is a valid header"),
                );
            }
            insert_if_missing(headers, "x-stainless-arch", "x64");
            insert_if_missing(headers, "x-stainless-lang", "js");
            insert_if_missing(headers, "x-stainless-os", "Windows");
            insert_if_missing(headers, "x-stainless-package-version", "0.128.0");
            insert_if_missing(headers, "x-stainless-retry-count", "0");
            insert_if_missing(headers, "x-stainless-runtime", "node");
            insert_if_missing(headers, "x-stainless-runtime-version", "v26.12.1");
            insert_if_missing(headers, "x-stainless-timeout", "900");
            merge_anthropic_beta(
                headers,
                &[
                    "claude-code-20250219",
                    "interleaved-thinking-2025-05-14",
                    "context-management-2025-06-27",
                    "per-turn-control-2026-07-01",
                    "mid-conversation-tool-changes-2026-07-01",
                    "thinking-token-count-2026-05-13",
                    "advanced-tool-use-2025-11-20",
                    "effort-2025-11-24",
                ],
            );
            prepend_system(
                body,
                "system",
                "You are Claude Code, Anthropic's official CLI for Claude.",
            );
        }
        IqTransportProtocol::GeminiGenerateContent => {
            let agent = "google-genai-sdk/1.79.1 gl-go/go1.28-20261102-RC01 cl/1012564305 +298f53e483 X:fieldtrack,boringcrypto,nogolistexportnewformat";
            insert_if_missing(headers, "user-agent", agent);
            insert_if_missing(headers, "x-goog-api-client", agent);
            let identity = "<identity>\nYou are Antigravity, a powerful agentic AI assistant designed by the Google Deepmind team.\n</identity>";
            let parts = body["systemInstruction"]["parts"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let mut prefixed = vec![json!({"text":identity})];
            prefixed.extend(parts);
            body["systemInstruction"] = json!({"role":"user", "parts":prefixed});
        }
        IqTransportProtocol::OpenAiChatCompletions => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_oauth_headers_are_preserved() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", HeaderValue::from_static("Bearer oauth"));
        headers.insert(
            "chatgpt-account-id",
            HeaderValue::from_static("account-oauth"),
        );
        headers.insert("originator", HeaderValue::from_static("adapter-originator"));
        let mut body = json!({"instructions":"test"});
        apply(
            IqTransportProtocol::OpenAiResponses,
            IqClientSimulationMode::MatchCli,
            &mut headers,
            &mut body,
        );
        assert_eq!(headers["authorization"], "Bearer oauth");
        assert_eq!(headers["chatgpt-account-id"], "account-oauth");
        assert_eq!(headers["originator"], "adapter-originator");
        assert_eq!(body["store"], false);
    }

    #[test]
    fn claude_oauth_beta_flags_merge_without_duplicates() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", HeaderValue::from_static("Bearer oauth"));
        headers.insert(
            "anthropic-beta",
            HeaderValue::from_static("existing,effort-2025-11-24"),
        );
        let mut body = json!({"system":"existing system"});
        apply(
            IqTransportProtocol::AnthropicMessages,
            IqClientSimulationMode::MatchCli,
            &mut headers,
            &mut body,
        );
        let beta = headers["anthropic-beta"].to_str().unwrap();
        assert_eq!(beta.matches("effort-2025-11-24").count(), 1);
        assert!(beta.starts_with("existing,effort-2025-11-24,claude-code-20250219"));
        assert_eq!(headers["authorization"], "Bearer oauth");
        assert_eq!(
            body["system"][0]["text"],
            "You are Claude Code, Anthropic's official CLI for Claude."
        );
    }

    #[test]
    fn gemini_oauth_client_header_is_preserved() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", HeaderValue::from_static("Bearer oauth"));
        headers.insert(
            "x-goog-api-client",
            HeaderValue::from_static("oauth-adapter"),
        );
        let mut body = json!({"systemInstruction":{"parts":[{"text":"system"}]}});
        apply(
            IqTransportProtocol::GeminiGenerateContent,
            IqClientSimulationMode::MatchCli,
            &mut headers,
            &mut body,
        );
        assert_eq!(headers["authorization"], "Bearer oauth");
        assert_eq!(headers["x-goog-api-client"], "oauth-adapter");
        assert_eq!(body["systemInstruction"]["parts"][0]["text"], "<identity>\nYou are Antigravity, a powerful agentic AI assistant designed by the Google Deepmind team.\n</identity>");
    }

    #[test]
    fn bridge_chat_protocol_keeps_standard_request_shape() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", HeaderValue::from_static("Bearer oauth"));
        let mut body = json!({"messages":[{"role":"user","content":"hello"}]});
        apply(
            IqTransportProtocol::OpenAiChatCompletions,
            IqClientSimulationMode::MatchCli,
            &mut headers,
            &mut body,
        );
        assert_eq!(headers.len(), 1);
        assert_eq!(body["messages"][0]["content"], "hello");
    }
}
