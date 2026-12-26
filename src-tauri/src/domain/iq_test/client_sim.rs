//! Client traits adapted from xiaopeng66/magpie-model-lab.
//! MIT License, Copyright (c) 2026 renyingpeng.

use super::types::{IqClientSimulationMode, IqTransportProtocol};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde_json::{json, Value};

fn insert_if_missing(headers: &mut HeaderMap, name: &'static str, value: &'static str) {
    let name = HeaderName::from_static(name);
    if !headers.contains_key(&name) {
        headers.insert(name, HeaderValue::from_static(value));
    }
}

fn insert_dynamic_if_missing(headers: &mut HeaderMap, name: &'static str, value: &str) {
    let name = HeaderName::from_static(name);
    if !headers.contains_key(&name) {
        headers.insert(
            name,
            HeaderValue::from_str(value).expect("session identifier is a valid header"),
        );
    }
}

fn new_random_hex_64() -> String {
    format!(
        "{}{}",
        crate::shared::uuid::new_uuid_v4().replace('-', ""),
        crate::shared::uuid::new_uuid_v4().replace('-', "")
    )
}

fn existing_session_id(headers: &HeaderMap) -> Option<String> {
    ["session_id", "x-session-id", "session-id"]
        .into_iter()
        .find_map(|name| {
            headers
                .get(name)
                .and_then(|value| value.to_str().ok())
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned)
        })
}

fn insert_claude_metadata_user_id_if_missing(
    body: &mut Value,
    mode: IqClientSimulationMode,
    session_id: &str,
) {
    let Some(root_obj) = body.as_object_mut() else {
        return;
    };
    let already_exists = root_obj
        .get("metadata")
        .and_then(Value::as_object)
        .and_then(|meta| meta.get("user_id"))
        .is_some_and(|value| !value.is_null());
    if already_exists {
        return;
    }

    let device_id = new_random_hex_64();
    let user_id = match mode {
        IqClientSimulationMode::MatchCli => json!({
            "device_id": device_id,
            "account_uuid": "",
            "session_id": session_id,
        })
        .to_string(),
        IqClientSimulationMode::Standard => {
            format!("user_{device_id}_account__session_{session_id}")
        }
    };

    let metadata = root_obj
        .entry("metadata")
        .or_insert_with(|| Value::Object(serde_json::Map::new()));
    if !metadata.is_object() {
        *metadata = Value::Object(serde_json::Map::new());
    }
    if let Some(meta_obj) = metadata.as_object_mut() {
        meta_obj.insert("user_id".to_owned(), Value::String(user_id));
    }
}

pub(crate) fn apply_session_isolation(
    protocol: IqTransportProtocol,
    mode: IqClientSimulationMode,
    headers: &mut HeaderMap,
    body: &mut Value,
) {
    let session = existing_session_id(headers).unwrap_or_else(crate::shared::uuid::new_uuid_v4);
    insert_dynamic_if_missing(headers, "x-session-id", &session);
    match protocol {
        IqTransportProtocol::OpenAiResponses => {
            insert_dynamic_if_missing(headers, "session_id", &session);
            if body.get("prompt_cache_key").is_none() {
                body["prompt_cache_key"] = json!(session);
            }
        }
        IqTransportProtocol::AnthropicMessages => {
            insert_claude_metadata_user_id_if_missing(body, mode, &session);
        }
        IqTransportProtocol::GeminiGenerateContent | IqTransportProtocol::OpenAiChatCompletions => {
        }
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
    let session = existing_session_id(headers).unwrap_or_else(crate::shared::uuid::new_uuid_v4);
    match protocol {
        IqTransportProtocol::OpenAiResponses => {
            insert_if_missing(headers, "user-agent", "Codex Desktop/0.169.0-alpha.11.1 (Windows 10.0.26220; x86_64) unknown (Codex Desktop; 26.1111.21308)");
            insert_if_missing(headers, "originator", "Codex Desktop");
            for name in ["session_id", "x-session-id", "session-id", "thread-id"] {
                insert_dynamic_if_missing(headers, name, &session);
            }
            let request_id = crate::shared::uuid::new_uuid_v4();
            insert_dynamic_if_missing(headers, "x-client-request-id", &request_id);
            if body.get("prompt_cache_key").is_none() {
                body["prompt_cache_key"] = json!(session);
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
            insert_dynamic_if_missing(headers, "x-session-id", &session);
            insert_dynamic_if_missing(headers, "x-claude-code-session-id", &session);
            insert_claude_metadata_user_id_if_missing(body, mode, &session);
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

    #[test]
    fn match_cli_generates_distinct_session_ids_per_request() {
        let mut codex_headers_a = HeaderMap::new();
        let mut codex_body_a = json!({"instructions":"test"});
        apply_session_isolation(
            IqTransportProtocol::OpenAiResponses,
            IqClientSimulationMode::MatchCli,
            &mut codex_headers_a,
            &mut codex_body_a,
        );
        apply(
            IqTransportProtocol::OpenAiResponses,
            IqClientSimulationMode::MatchCli,
            &mut codex_headers_a,
            &mut codex_body_a,
        );

        let mut codex_headers_b = HeaderMap::new();
        let mut codex_body_b = json!({"instructions":"test"});
        apply_session_isolation(
            IqTransportProtocol::OpenAiResponses,
            IqClientSimulationMode::MatchCli,
            &mut codex_headers_b,
            &mut codex_body_b,
        );
        apply(
            IqTransportProtocol::OpenAiResponses,
            IqClientSimulationMode::MatchCli,
            &mut codex_headers_b,
            &mut codex_body_b,
        );

        let codex_session_a = codex_headers_a["session_id"].to_str().unwrap();
        let codex_session_b = codex_headers_b["session_id"].to_str().unwrap();
        assert_ne!(codex_session_a, codex_session_b);
        assert_eq!(codex_headers_a["x-session-id"], codex_session_a);
        assert_eq!(codex_headers_a["session-id"], codex_session_a);
        assert_eq!(codex_headers_a["thread-id"], codex_session_a);
        assert_eq!(codex_body_a["prompt_cache_key"], codex_session_a);
        let codex_req_a = &codex_headers_a["x-client-request-id"];
        let codex_req_b = &codex_headers_b["x-client-request-id"];
        assert_ne!(codex_req_a, codex_req_b);

        let mut claude_headers_a = HeaderMap::new();
        let mut claude_body_a = json!({"messages":[]});
        apply_session_isolation(
            IqTransportProtocol::AnthropicMessages,
            IqClientSimulationMode::MatchCli,
            &mut claude_headers_a,
            &mut claude_body_a,
        );
        apply(
            IqTransportProtocol::AnthropicMessages,
            IqClientSimulationMode::MatchCli,
            &mut claude_headers_a,
            &mut claude_body_a,
        );

        let mut claude_headers_b = HeaderMap::new();
        let mut claude_body_b = json!({"messages":[]});
        apply_session_isolation(
            IqTransportProtocol::AnthropicMessages,
            IqClientSimulationMode::MatchCli,
            &mut claude_headers_b,
            &mut claude_body_b,
        );
        apply(
            IqTransportProtocol::AnthropicMessages,
            IqClientSimulationMode::MatchCli,
            &mut claude_headers_b,
            &mut claude_body_b,
        );

        let claude_session_a = claude_headers_a["x-claude-code-session-id"]
            .to_str()
            .unwrap();
        let claude_session_b = claude_headers_b["x-claude-code-session-id"]
            .to_str()
            .unwrap();
        assert_ne!(claude_session_a, claude_session_b);
        assert_eq!(claude_headers_a["x-session-id"], claude_session_a);
        let parsed_user_id_a: Value =
            serde_json::from_str(claude_body_a["metadata"]["user_id"].as_str().unwrap()).unwrap();
        assert_eq!(parsed_user_id_a["session_id"], claude_session_a);
        let claude_user_a = &claude_body_a["metadata"]["user_id"];
        let claude_user_b = &claude_body_b["metadata"]["user_id"];
        assert_ne!(claude_user_a, claude_user_b);
    }

    #[test]
    fn standard_session_isolation_keeps_strict_bodies_clean_and_rotates_ids() {
        let mut codex_headers_a = HeaderMap::new();
        let mut codex_body_a = json!({"model":"gpt-6.2-sol","input":[]});
        apply_session_isolation(
            IqTransportProtocol::OpenAiResponses,
            IqClientSimulationMode::Standard,
            &mut codex_headers_a,
            &mut codex_body_a,
        );
        let mut codex_headers_b = HeaderMap::new();
        let mut codex_body_b = json!({"model":"gpt-6.2-sol","input":[]});
        apply_session_isolation(
            IqTransportProtocol::OpenAiResponses,
            IqClientSimulationMode::Standard,
            &mut codex_headers_b,
            &mut codex_body_b,
        );
        let codex_key_a = &codex_body_a["prompt_cache_key"];
        let codex_key_b = &codex_body_b["prompt_cache_key"];
        assert_ne!(codex_headers_a["session_id"], codex_headers_b["session_id"]);
        assert_ne!(codex_key_a, codex_key_b);

        let mut claude_headers = HeaderMap::new();
        let mut claude_body = json!({"model":"claude-sonnet-5.6","messages":[]});
        apply_session_isolation(
            IqTransportProtocol::AnthropicMessages,
            IqClientSimulationMode::Standard,
            &mut claude_headers,
            &mut claude_body,
        );
        let claude_session = claude_headers["x-session-id"].to_str().unwrap();
        let claude_user_id = claude_body["metadata"]["user_id"].as_str().unwrap();
        assert!(claude_user_id.ends_with(&format!("_account__session_{claude_session}")));

        let mut gemini_headers = HeaderMap::new();
        let mut gemini_body = json!({"contents":[]});
        apply_session_isolation(
            IqTransportProtocol::GeminiGenerateContent,
            IqClientSimulationMode::Standard,
            &mut gemini_headers,
            &mut gemini_body,
        );
        assert!(gemini_headers.contains_key("x-session-id"));
        assert!(gemini_body.get("prompt_cache_key").is_none());
        assert!(gemini_body.get("metadata").is_none());
    }
}
