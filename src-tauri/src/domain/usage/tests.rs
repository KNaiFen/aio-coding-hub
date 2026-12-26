use super::*;

#[test]
fn stream_internal_error_classification_covers_protocols_and_redacts_secrets() {
    let retries = vec!["overloaded_error".to_string(), "503".to_string()];
    let no_non_retry = Vec::new();
    let cases = [
        (
            "codex",
            "response.failed",
            json!({"type":"response.failed","error":{"message":"overloaded_error"}}),
        ),
        (
            "claude",
            "error",
            json!({"type":"error","error":{"type":"overloaded_error","message":"Bearer secret-token overloaded_error"}}),
        ),
        (
            "openai_chat",
            "",
            json!({"error":{"code":503,"message":"upstream unavailable"}}),
        ),
        (
            "gemini",
            "",
            json!({"response":{"error":{"status":"UNAVAILABLE","code":503,"message":"upstream unavailable"}}}),
        ),
    ];
    for (protocol, event, data) in cases {
        let evidence = classify_stream_internal_error(
            protocol,
            event,
            &data,
            true,
            &retries,
            &no_non_retry,
            "test",
        )
        .unwrap();
        assert!(evidence.is_retryable(), "{protocol}");
        assert_eq!(evidence.disposition, "test");
        if protocol == "claude" {
            assert!(!evidence.message.unwrap().contains("secret-token"));
        }
    }
    assert!(classify_stream_internal_error(
        "gemini",
        "message",
        &json!({"error": null, "candidates": []}),
        true,
        &retries,
        &no_non_retry,
        "test",
    )
    .is_none());
    assert!(classify_stream_internal_error(
        "unknown",
        "message",
        &json!({"message":"normal"}),
        true,
        &retries,
        &no_non_retry,
        "test",
    )
    .is_none());
    assert!(classify_stream_internal_error(
        "unknown",
        "error",
        &json!({"message":"normal"}),
        true,
        &retries,
        &no_non_retry,
        "test",
    )
    .is_some());
}

#[test]
fn stream_prefix_output_classification_separates_reasoning_and_visible_output() {
    assert_eq!(
        classify_stream_prefix_output("claude", &json!({"type":"ping"})),
        StreamPrefixOutputKind::None
    );
    assert_eq!(
        classify_stream_prefix_output(
            "claude",
            &json!({"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm"}}),
        ),
        StreamPrefixOutputKind::ReasoningOnly
    );
    assert_eq!(
        classify_stream_prefix_output(
            "claude",
            &json!({"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}),
        ),
        StreamPrefixOutputKind::Visible
    );
    assert_eq!(
        classify_stream_prefix_output(
            "openai_chat",
            &json!({"choices":[{"delta":{"reasoning_content":"hmm"}}]}),
        ),
        StreamPrefixOutputKind::ReasoningOnly
    );
    assert_eq!(
        classify_stream_prefix_output(
            "openai_chat",
            &json!({"choices":[{"delta":{"content":"hello","reasoning":"hmm"}}]}),
        ),
        StreamPrefixOutputKind::Visible
    );
    assert_eq!(
        classify_stream_prefix_output(
            "gemini",
            &json!({"candidates":[{"content":{"parts":[{"text":"hmm","thought":true}]}}]}),
        ),
        StreamPrefixOutputKind::ReasoningOnly
    );
    assert_eq!(
        classify_stream_prefix_output(
            "gemini",
            &json!({"candidates":[{"content":{"parts":[{"functionCall":{"name":"f"}}]}}]}),
        ),
        StreamPrefixOutputKind::Visible
    );
    assert_eq!(
        classify_stream_prefix_output(
            "codex",
            &json!({"type":"response.reasoning_text.delta","delta":"hmm"}),
        ),
        StreamPrefixOutputKind::ReasoningOnly
    );
    assert_eq!(
        classify_stream_prefix_output(
            "codex",
            &json!({"type":"response.output_text.delta","delta":"hello"}),
        ),
        StreamPrefixOutputKind::Visible
    );
    assert_eq!(
        classify_stream_prefix_output(
            "codex",
            &json!({"type":"response.output_item.done","item":{"type":"message","content":[{"type":"output_text","text":"done"}]}}),
        ),
        StreamPrefixOutputKind::Visible
    );
}

#[test]
fn sse_usage_tracker_records_forwarded_protocol_errors_without_normal_stream_false_positives() {
    let retries = vec!["overloaded_error".to_string(), "503".to_string()];
    for (cli, protocol_override, raw) in [
        (
            "claude",
            None,
            "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"overloaded_error\"}}\n\n",
        ),
        (
            "codex",
            Some("openai_chat"),
            "data: {\"error\":{\"code\":503,\"message\":\"upstream unavailable\"}}\n\n",
        ),
        (
            "gemini",
            None,
            "data: {\"response\":{\"error\":{\"code\":503,\"message\":\"upstream unavailable\"}}}\n\n",
        ),
    ] {
        let mut tracker = SseUsageTracker::new(cli);
        if let Some(protocol) = protocol_override {
            tracker = tracker.with_protocol_key(protocol);
        }
        let mut tracker = tracker.with_stream_internal_error_classifier(true, &retries, &[]);
        tracker.ingest_chunk(raw.as_bytes());
        assert_eq!(
            tracker.stream_internal_error_evidence().unwrap().disposition,
            "forwarded_after_commit"
        );
        assert!(tracker.terminal_error_seen());
        assert!(tracker.fake_200_detected());
    }
    for (cli, raw) in [
        (
            "claude",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        ),
        (
            "openai_chat",
            "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n",
        ),
        (
            "gemini",
            "data: {\"candidates\":[{\"finishReason\":\"STOP\"}]}\n\n",
        ),
    ] {
        let mut tracker =
            SseUsageTracker::new(cli).with_stream_internal_error_classifier(true, &retries, &[]);
        tracker.ingest_chunk(raw.as_bytes());
        assert!(tracker.stream_internal_error_evidence().is_none());
        assert!(!tracker.fake_200_detected());
    }
}

#[test]
fn response_semantics_from_json_are_independent_of_usage() {
    let cases = [
        (
            "claude",
            json!({
                "stop_reason": " max_tokens ",
                "content": [{"type": "tool_use"}, {"type": "server_tool_use"}, {"type": "thinking"}]
            }),
            "max_tokens",
            2,
            None,
        ),
        (
            "grok",
            json!({
                "choices": [
                    {"index": 1, "finish_reason": "stop"},
                    {"index": 0, "finish_reason": "length", "message": {"tool_calls": [{}]}}
                ],
                "usage": {"completion_tokens": 7, "completion_tokens_details": {"reasoning_tokens": 4}}
            }),
            "length",
            1,
            Some(4),
        ),
        (
            "openai_responses",
            json!({
                "status": "incomplete",
                "incomplete_details": {"reason": "max_output_tokens"},
                "output": [{"type": "mcp_call"}, {"type": "file_search_call"}, {"type": "message"}]
            }),
            "max_output_tokens",
            2,
            None,
        ),
        (
            "gemini",
            json!({
                "response": {
                    "candidates": [{
                        "finishReason": "STOP",
                        "content": {"parts": [{"functionCall": {"name": "lookup"}}]}
                    }, {"finishReason": "OTHER"}],
                    "usageMetadata": {"candidatesTokenCount": 8, "thoughtsTokenCount": 3}
                }
            }),
            "STOP",
            1,
            Some(3),
        ),
    ];
    for (protocol, value, reason, tools, reasoning_tokens) in cases {
        let bytes = serde_json::to_vec(&value).unwrap();
        let (usage, semantics) =
            parse_usage_and_semantics_from_json_bytes(protocol, &bytes).unwrap();
        assert_eq!(usage.is_some(), reasoning_tokens.is_some(), "{protocol}");
        assert_eq!(
            semantics,
            ResponseSemantics {
                stop_reason: Some(reason.to_owned()),
                tool_call_count: Some(tools),
                reasoning_tokens,
            },
            "{protocol}"
        );
    }
}

#[test]
fn sse_response_semantics_use_primary_choices_and_prefer_the_final_responses_snapshot() {
    type Case<'a> = (&'a str, &'a [&'a str], &'a str, u32, Option<u64>);
    let cases: [Case<'_>; 4] = [
        (
            "claude",
            &[
                r#"{"type":"content_block_start","content_block":{"type":"tool_use"}}"#,
                r#"{"type":"content_block_start","content_block":{"type":"server_tool_use"}}"#,
                r#"{"type":"message_delta","delta":{"stop_reason":"max_tokens"}}"#,
            ],
            "max_tokens",
            2,
            None,
        ),
        (
            "openai_chat",
            &[
                r#"{"choices":[{"index":1,"finish_reason":"stop"},{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call-0"},{"id":"call-1"}]}}]}"#,
                r#"{"choices":[{"delta":{"tool_calls":[{"index":0},{"id":"call-0"},{"id":"call-1"}]},"finish_reason":"length"}]}"#,
                r#"{"choices":[],"usage":{"reasoning_tokens":0}}"#,
            ],
            "length",
            2,
            Some(0),
        ),
        (
            "codex",
            &[
                r#"{"type":"response.output_item.added","output_index":0,"item":{"id":"tool-0","type":"function_call"}}"#,
                r#"{"type":"response.output_item.done","output_index":0,"item":{"id":"tool-0","type":"function_call"}}"#,
                r#"{"type":"response.output_item.done","output_index":0,"item":{"type":"function_call"}}"#,
                r#"{"type":"response.output_item.done","output_index":1,"item":{"type":"web_search_call"}}"#,
                r#"{"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[{"type":"custom_tool_call"}],"usage":{"output_tokens":9,"output_tokens_details":{"reasoning_tokens":4}}}}"#,
            ],
            "max_output_tokens",
            1,
            Some(4),
        ),
        (
            "gemini",
            &[
                r#"{"candidates":[{"content":{"parts":[{"functionCall":{"id":"same"}}]}}]}"#,
                r#"{"response":{"candidates":[{"finishReason":"STOP","content":{"parts":[{"functionCall":{"id":"same"}},{"functionCall":{"name":"other"}}]}}]}}"#,
            ],
            "STOP",
            2,
            None,
        ),
    ];
    for (protocol, frames, reason, tools, reasoning_tokens) in cases {
        let mut tracker = SseUsageTracker::new(protocol).with_response_semantics();
        for (index, payload) in frames.iter().enumerate() {
            if protocol == "codex" && index == frames.len() - 1 {
                assert_eq!(tracker.response_semantics().tool_call_count, Some(2));
            }
            tracker.ingest_chunk(format!("data: {payload}\n\n").as_bytes());
        }
        let expected = ResponseSemantics {
            stop_reason: Some(reason.to_owned()),
            tool_call_count: Some(tools),
            reasoning_tokens,
        };
        assert_eq!(tracker.response_semantics(), expected, "{protocol}");
        assert_eq!(tracker.finalize().is_some(), reasoning_tokens.is_some());
        assert_eq!(tracker.response_semantics(), expected, "{protocol}");
    }
}

const EXPECTED_OPENAI_CACHE_CREATION_ALIASES: [&str; 8] = [
    "/cache_creation_input_tokens",
    "/cache_write_input_tokens",
    "/cache_creation_tokens",
    "/cache_write_tokens",
    "/input_tokens_details/cache_creation_tokens",
    "/input_tokens_details/cache_write_tokens",
    "/prompt_tokens_details/cache_creation_tokens",
    "/prompt_tokens_details/cache_write_tokens",
];

fn openai_usage_with_alias(pointer: &str, value: Value) -> Value {
    let mut usage = serde_json::json!({
        "input_tokens": 1000,
        "output_tokens": 50,
        "total_tokens": 1050,
        "input_tokens_details": {},
        "prompt_tokens_details": {},
    });
    let segments = pointer
        .trim_start_matches('/')
        .split('/')
        .collect::<Vec<_>>();
    match segments.as_slice() {
        [field] => {
            usage
                .as_object_mut()
                .expect("usage object")
                .insert((*field).to_string(), value);
        }
        [parent, field] => {
            usage
                .get_mut(*parent)
                .and_then(Value::as_object_mut)
                .expect("usage detail object")
                .insert((*field).to_string(), value);
        }
        _ => panic!("unsupported test pointer: {pointer}"),
    }
    usage
}

#[test]
fn parse_openai_chatcompletions_usage() {
    let body =
        br#"{"id":"x","usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}"#;
    let extract = parse_usage_from_json_bytes("codex", body).expect("should parse usage");
    assert_eq!(extract.metrics.input_tokens, Some(10));
    assert_eq!(extract.metrics.output_tokens, Some(5));
    assert_eq!(extract.metrics.total_tokens, Some(15));
    assert_eq!(extract.metrics.cache_read_input_tokens, None);
}

#[test]
fn parse_openai_responses_usage_with_cached_tokens() {
    let body = br#"{"usage":{"input_tokens":11,"output_tokens":7,"total_tokens":18,"input_tokens_details":{"cached_tokens":3},"output_tokens_details":{"reasoning_tokens":5}}}"#;
    let extract = parse_usage_from_json_bytes("codex", body).expect("should parse usage");
    assert_eq!(extract.metrics.input_tokens, Some(11));
    assert_eq!(extract.metrics.output_tokens, Some(7));
    assert_eq!(extract.metrics.total_tokens, Some(18));
    assert_eq!(extract.metrics.reasoning_tokens, Some(5));
    assert_eq!(extract.metrics.cache_read_input_tokens, Some(3));
    assert_eq!(extract.metrics.cache_creation_input_tokens, None);
    let usage_json: serde_json::Value =
        serde_json::from_str(&extract.usage_json).expect("normalized usage json");
    assert_eq!(
        usage_json
            .pointer("/output_tokens_details/reasoning_tokens")
            .and_then(serde_json::Value::as_i64),
        Some(5)
    );
}

#[test]
fn parse_openai_cache_creation_aliases_in_json_and_sse() {
    for pointer in EXPECTED_OPENAI_CACHE_CREATION_ALIASES {
        for expected in [200, 0] {
            let usage = openai_usage_with_alias(pointer, serde_json::json!(expected));
            let json_body = serde_json::to_vec(&serde_json::json!({ "usage": usage.clone() }))
                .expect("serialize JSON response");
            let json_extract = parse_usage_from_json_bytes("codex", &json_body)
                .unwrap_or_else(|| panic!("JSON alias should parse: {pointer}"));
            assert_eq!(
                json_extract.metrics.cache_creation_input_tokens,
                Some(expected),
                "JSON alias={pointer}"
            );
            assert_canonical_cache_creation_usage(&json_extract.usage_json, expected, pointer);

            let sse_payload = serde_json::json!({
                "type": "response.completed",
                "response": { "usage": usage },
            });
            let sse = format!("data: {sse_payload}\n\n");
            let sse_extract = parse_usage_from_json_or_sse_bytes("codex", sse.as_bytes())
                .unwrap_or_else(|| panic!("SSE alias should parse: {pointer}"));
            assert_eq!(
                sse_extract.metrics.cache_creation_input_tokens,
                Some(expected),
                "SSE alias={pointer}"
            );
            assert_canonical_cache_creation_usage(&sse_extract.usage_json, expected, pointer);
        }
    }
}

fn assert_canonical_cache_creation_usage(usage_json: &str, expected: i64, pointer: &str) {
    let normalized: Value = serde_json::from_str(usage_json).expect("normalized usage JSON");
    assert_eq!(
        normalized.get("cache_creation_input_tokens"),
        Some(&serde_json::json!(expected)),
        "canonical value alias={pointer}"
    );
    for alias in [
        "cache_write_input_tokens",
        "cache_creation_tokens",
        "cache_write_tokens",
        "input_tokens_details",
        "prompt_tokens_details",
    ] {
        assert!(
            normalized.get(alias).is_none(),
            "alias leaked into canonical JSON: alias={pointer} key={alias}"
        );
    }
}

#[test]
fn openai_cache_creation_alias_selection_preserves_explicit_zero() {
    let mut usage = openai_usage_with_alias("/cache_creation_input_tokens", serde_json::json!(0));
    usage["input_tokens_details"]["cache_write_tokens"] = serde_json::json!(200);
    assert_eq!(
        extract_openai_cache_creation_input_tokens(&usage),
        Some(200),
        "a leading zero must not mask a later positive value"
    );

    usage["cache_creation_input_tokens"] = serde_json::json!(100);
    assert_eq!(
        extract_openai_cache_creation_input_tokens(&usage),
        Some(100),
        "the first positive alias wins"
    );

    let mut zero_usage = openai_usage_with_alias(
        "/prompt_tokens_details/cache_write_tokens",
        serde_json::json!(0),
    );
    zero_usage["cache_creation_input_tokens"] = serde_json::json!(0);
    let body = serde_json::to_vec(&serde_json::json!({ "usage": zero_usage.clone() }))
        .expect("serialize zero usage");
    let extract = parse_usage_from_json_bytes("codex", &body).expect("parse explicit zero");
    assert_eq!(extract.metrics.cache_creation_input_tokens, Some(0));
    let normalized: Value = serde_json::from_str(&extract.usage_json).expect("normalized usage");
    assert_eq!(
        normalized.get("cache_creation_input_tokens"),
        Some(&serde_json::json!(0))
    );
    for alias in [
        "cache_write_input_tokens",
        "cache_creation_tokens",
        "cache_write_tokens",
        "input_tokens_details",
        "prompt_tokens_details",
    ] {
        assert!(
            normalized.get(alias).is_none(),
            "alias leaked into canonical JSON: {alias}"
        );
    }

    let sse_payload = serde_json::json!({
        "type": "response.completed",
        "response": { "usage": zero_usage },
    });
    let sse = format!("data: {sse_payload}\n\n");
    let sse_extract =
        parse_usage_from_json_or_sse_bytes("codex", sse.as_bytes()).expect("parse SSE zero");
    assert_eq!(sse_extract.metrics.cache_creation_input_tokens, Some(0));
    assert_eq!(
        serde_json::from_str::<Value>(&sse_extract.usage_json)
            .expect("normalized SSE usage")
            .get("cache_creation_input_tokens"),
        Some(&serde_json::json!(0))
    );
}

#[test]
fn parse_reasoning_tokens_from_camel_case_usage_shapes() {
    let body = br#"{"usage":{"input_tokens":11,"output_tokens":7,"total_tokens":18,"outputTokensDetails":{"reasoningTokens":6}}}"#;
    let extract = parse_usage_from_json_bytes("codex", body).expect("should parse usage");
    assert_eq!(extract.metrics.reasoning_tokens, Some(6));

    let body = br#"{"usage":{"input_tokens":11,"output_tokens":7,"total_tokens":18,"reasoningTokenCount":9}}"#;
    let extract = parse_usage_from_json_bytes("codex", body).expect("should parse usage");
    assert_eq!(extract.metrics.reasoning_tokens, Some(9));
}

#[test]
fn openai_cache_creation_aliases_ignore_invalid_values() {
    for invalid in [
        serde_json::json!(-1),
        serde_json::json!("2"),
        serde_json::json!(2.5),
        serde_json::json!(true),
        serde_json::json!({ "tokens": 2 }),
        serde_json::json!([2]),
        serde_json::json!(u64::MAX),
    ] {
        let usage = openai_usage_with_alias("/cache_write_tokens", invalid.clone());
        assert_eq!(
            extract_openai_cache_creation_input_tokens(&usage),
            None,
            "invalid alias value should be ignored: {invalid}"
        );
    }

    let mut usage = openai_usage_with_alias("/cache_creation_input_tokens", serde_json::json!(-1));
    usage["prompt_tokens_details"]["cache_write_tokens"] = serde_json::json!(200);
    assert_eq!(
        extract_openai_cache_creation_input_tokens(&usage),
        Some(200)
    );
}

#[test]
fn new_openai_cache_creation_aliases_are_protocol_scoped() {
    let usage = openai_usage_with_alias("/cache_write_tokens", serde_json::json!(200));
    let body = serde_json::to_vec(&serde_json::json!({ "usage": usage }))
        .expect("serialize protocol fixture");

    assert_eq!(
        parse_usage_from_json_bytes("codex", &body)
            .expect("codex usage")
            .metrics
            .cache_creation_input_tokens,
        Some(200)
    );
    for cli_key in ["gemini", "claude", "unknown"] {
        assert_eq!(
            parse_usage_from_json_bytes(cli_key, &body)
                .expect("base usage should still parse")
                .metrics
                .cache_creation_input_tokens,
            None,
            "cli_key={cli_key}"
        );
    }

    let claude_body = br#"{"usage":{"input_tokens":1,"cache_creation_input_tokens":0}}"#;
    assert_eq!(
        parse_usage_from_json_bytes("claude", claude_body)
            .expect("claude canonical usage")
            .metrics
            .cache_creation_input_tokens,
        Some(0)
    );
}

#[test]
fn parse_gemini_usage_metadata() {
    let body = br#"{"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":9,"thoughtsTokenCount":2,"totalTokenCount":19,"cachedContentTokenCount":4}}"#;
    let extract = parse_usage_from_json_bytes("gemini", body).expect("should parse usage");
    assert_eq!(extract.metrics.input_tokens, Some(8));
    assert_eq!(extract.metrics.output_tokens, Some(11));
    assert_eq!(extract.metrics.total_tokens, Some(19));
    assert_eq!(extract.metrics.reasoning_tokens, Some(2));
    assert_eq!(extract.metrics.cache_read_input_tokens, Some(4));
}

#[test]
fn parse_claude_sse_merge_message_start_and_delta() {
    let sse = b"event: message_start\n\
            data: {\"message\":{\"model\":\"claude-haiku-4-5-20251001\",\"usage\":{\"cache_creation\":{\"ephemeral_5m_input_tokens\":20,\"ephemeral_1h_input_tokens\":5},\"cache_read_input_tokens\":4}}}\n\
            \n\
            event: message_delta\n\
            data: {\"delta\":{\"usage\":{\"input_tokens\":30,\"output_tokens\":10,\"total_tokens\":40}}}\n\
            \n";

    let mut tracker = SseUsageTracker::new("claude");
    tracker.ingest_chunk(&sse[..20]);
    tracker.ingest_chunk(&sse[20..]);
    let extract = tracker.finalize().expect("should parse usage");

    assert_eq!(
        tracker.best_effort_model().as_deref(),
        Some("claude-haiku-4-5-20251001")
    );
    assert_eq!(extract.metrics.input_tokens, Some(30));
    assert_eq!(extract.metrics.output_tokens, Some(10));
    assert_eq!(extract.metrics.total_tokens, Some(40));
    assert_eq!(extract.metrics.cache_read_input_tokens, Some(4));
    assert_eq!(extract.metrics.cache_creation_5m_input_tokens, Some(20));
    assert_eq!(extract.metrics.cache_creation_1h_input_tokens, Some(5));
    assert_eq!(extract.metrics.cache_creation_input_tokens, Some(25));
}

#[test]
fn parse_model_top_level() {
    let body = br#"{"model":"claude-opus-4-5-20251101"}"#;
    assert_eq!(
        parse_model_from_json_bytes(body).as_deref(),
        Some("claude-opus-4-5-20251101")
    );
}

#[test]
fn parse_model_nested_message() {
    let body = br#"{"message":{"model":"claude-haiku-4-5-20251001"}}"#;
    assert_eq!(
        parse_model_from_json_bytes(body).as_deref(),
        Some("claude-haiku-4-5-20251001")
    );
}

#[test]
fn parse_model_truncates_at_256_byte_utf8_character_boundary() {
    let model = "模".repeat(86);
    let body = serde_json::to_vec(&serde_json::json!({ "model": model })).expect("json body");

    let parsed = parse_model_from_json_bytes(&body).expect("model");

    assert_eq!(parsed, "模".repeat(85));
    assert_eq!(parsed.len(), 255);
}

#[test]
fn parse_reasoning_effort_from_common_json_shapes() {
    assert_eq!(
        parse_reasoning_effort_from_json_bytes(br#"{"reasoning":{"effort":" HIGH "}}"#).as_deref(),
        Some("high")
    );
    assert_eq!(
        parse_reasoning_effort_from_json_bytes(br#"{"response":{"reasoning":{"effort":"xhigh"}}}"#)
            .as_deref(),
        Some("xhigh")
    );
    assert_eq!(
        parse_reasoning_effort_from_json_bytes(br#"{"reasoning_effort":"minimal"}"#).as_deref(),
        Some("minimal")
    );
}

#[test]
fn parse_reasoning_effort_from_chunked_sse() {
    let sse = b"event: response.completed\n\
                data: {\"type\":\"response.completed\",\"response\":{\"model\":\"gpt-5.5\",\"reasoning\":{\"effort\":\"high\"}}}\n\n";
    let split = sse.len() / 2;
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(&sse[..split]);
    tracker.ingest_chunk(&sse[split..]);
    let _ = tracker.finalize();

    assert_eq!(tracker.best_effort_model().as_deref(), Some("gpt-5.5"));
    assert_eq!(
        tracker.best_effort_reasoning_effort().as_deref(),
        Some("high")
    );
    assert_eq!(
        parse_reasoning_effort_from_json_or_sse_bytes("codex", sse).as_deref(),
        Some("high")
    );
}

#[test]
fn best_effort_route_reads_finalized_unterminated_event() {
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(
        b"event: response.completed\ndata: {\"response\":{\"model\":\"gpt-5.5\",\"reasoning\":{\"effort\":\"high\"}}}",
    );

    assert_eq!(tracker.best_effort_route(), (None, None));
    assert_eq!(tracker.event_json_parse_attempts(), 0);

    let _ = tracker.finalize();
    let (model, reasoning_effort) = tracker.best_effort_route();
    assert_eq!(model.as_deref(), Some("gpt-5.5"));
    assert_eq!(reasoning_effort.as_deref(), Some("high"));
    assert_eq!(tracker.event_json_parse_attempts(), 1);
    assert!(tracker.completion_seen());
}

#[test]
fn route_evidence_keeps_first_conflict_when_later_frames_return_to_first_model() {
    let sse = b"data: {\"model\":\"wire-model\"}\n\n\
                data: {\"model\":\"other-model\"}\n\n\
                data: {\"model\":\"wire-model\"}\n\n";
    let evidence = parse_model_route_evidence_from_json_or_sse_bytes("codex", sse);

    assert_eq!(evidence.first_model.as_deref(), Some("wire-model"));
    assert_eq!(
        evidence.first_conflicting_model.as_deref(),
        Some("other-model")
    );
}

#[test]
fn parse_generic_sse_usage_without_event_name() {
    let sse =
        b"data: {\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":2,\"total_tokens\":3}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let extract = tracker.finalize().expect("should parse usage");
    assert_eq!(extract.metrics.input_tokens, Some(1));
    assert_eq!(extract.metrics.output_tokens, Some(2));
    assert_eq!(extract.metrics.total_tokens, Some(3));
}

#[test]
fn parse_sse_done_marker_marks_completion_seen() {
    let sse = b"data: [DONE]\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    assert!(tracker.completion_seen());
    assert!(tracker.finalize().is_none());
}

#[test]
fn parse_claude_message_stop_type_marks_completion_seen() {
    let sse = b"data: {\"type\":\"message_stop\"}\n\n";
    let mut tracker = SseUsageTracker::new("claude");
    tracker.ingest_chunk(sse);
    let _ = tracker.finalize();
    assert!(tracker.completion_seen());
}

#[test]
fn parse_codex_response_completed_marks_completion_seen() {
    let sse = b"data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":1,\"output_tokens\":2,\"total_tokens\":3}}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let extract = tracker.finalize().expect("should parse usage");
    assert!(tracker.completion_seen());
    assert_eq!(extract.metrics.input_tokens, Some(1));
    assert_eq!(extract.metrics.output_tokens, Some(2));
    assert_eq!(extract.metrics.total_tokens, Some(3));
}

#[test]
fn parse_openai_chat_finish_reason_marks_completion_seen() {
    let sse = b"data: {\"choices\":[{\"finish_reason\":\"stop\"}]}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let _ = tracker.finalize();
    assert!(tracker.completion_seen());
}

#[test]
fn parse_gemini_finish_reason_marks_completion_seen() {
    let sse = b"data: {\"candidates\":[{\"finishReason\":\"STOP\"}]}\n\n";
    let mut tracker = SseUsageTracker::new("gemini");
    tracker.ingest_chunk(sse);
    let _ = tracker.finalize();
    assert!(tracker.completion_seen());
}

#[test]
fn codex_output_text_delta_marks_meaningful_output() {
    let sse = b"event: response.output_text.delta\n\
                data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n\
                event: response.completed\n\
                data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"usage\":{\"input_tokens\":1,\"output_tokens\":0,\"total_tokens\":1}}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let usage = tracker.finalize();

    assert!(tracker.meaningful_output_seen());
    assert_eq!(tracker.output_delta_event_count(), 1);
    assert!(!tracker.is_empty_success("/v1/responses", 200, usage.as_ref()));
}

#[test]
fn stream_output_delta_count_tracks_supported_protocols_without_counting_final_snapshots() {
    let fixtures = [
        (
            "codex",
            b"data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\n".as_slice(),
        ),
        (
            "claude",
            b"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"hello\"}}\n\n".as_slice(),
        ),
        (
            "gemini",
            b"data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"hello\"}]}}]}\n\n".as_slice(),
        ),
        (
            "openai_responses",
            b"data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n"
                .as_slice(),
        ),
        (
            "openai_chat",
            b"data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\n".as_slice(),
        ),
        (
            "anthropic_messages",
            b"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"hello\"}}\n\n".as_slice(),
        ),
    ];

    for (cli_key, sse) in fixtures {
        let mut tracker = SseUsageTracker::new(cli_key);
        tracker.ingest_chunk(sse);
        assert_eq!(tracker.output_delta_event_count(), 1, "cli={cli_key}");
    }

    let mut completed_snapshot = SseUsageTracker::new("codex");
    completed_snapshot.ingest_chunk(
        b"data: {\"type\":\"response.completed\",\"response\":{\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"done\"}]}]}}\n\n",
    );
    assert_eq!(completed_snapshot.output_delta_event_count(), 0);
}

#[test]
fn codex_completed_output_text_marks_meaningful_output() {
    let sse = b"data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"done\"}]}],\"usage\":{\"input_tokens\":1,\"output_tokens\":0,\"total_tokens\":1}}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let usage = tracker.finalize();

    assert!(tracker.meaningful_output_seen());
    assert!(!tracker.is_empty_success("/responses", 200, usage.as_ref()));
}

#[test]
fn codex_function_call_output_marks_meaningful_output() {
    let sse = b"event: response.output_item.done\n\
                data: {\"type\":\"response.output_item.done\",\"item\":{\"id\":\"call_1\",\"type\":\"function_call\",\"name\":\"lookup\",\"arguments\":\"{}\"}}\n\n\
                event: response.completed\n\
                data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"usage\":{\"input_tokens\":1,\"output_tokens\":0,\"total_tokens\":1}}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let usage = tracker.finalize();

    assert!(tracker.meaningful_output_seen());
    assert!(!tracker.is_empty_success("/v1/responses", 200, usage.as_ref()));
}

#[test]
fn codex_reasoning_delta_does_not_mask_empty_success() {
    let sse = b"event: response.reasoning_text.delta\n\
                data: {\"type\":\"response.reasoning_text.delta\",\"delta\":\"internal reasoning\"}\n\n\
                event: response.completed\n\
                data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":1,\"output_tokens\":0,\"total_tokens\":1}}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let usage = tracker.finalize();

    assert!(tracker.completion_seen());
    assert!(!tracker.meaningful_output_seen());
    assert!(tracker.is_empty_success("/v1/responses", 200, usage.as_ref()));
    assert!(tracker.is_empty_success("/v1/codex/responses", 200, usage.as_ref()));
}

#[test]
fn codex_empty_success_requires_zero_output_tokens() {
    let sse = b"event: response.completed\n\
                data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":1,\"output_tokens\":0,\"total_tokens\":1}}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let usage = tracker.finalize();

    assert!(tracker.completion_seen());
    assert!(!tracker.meaningful_output_seen());
    assert!(tracker.is_empty_success("/v1/responses", 200, usage.as_ref()));
}

#[test]
fn empty_success_is_scoped_to_codex_responses_success_without_errors() {
    let sse = b"event: response.completed\n\
                data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":1,\"output_tokens\":0,\"total_tokens\":1}}}\n\n";

    let mut codex_tracker = SseUsageTracker::new("codex");
    codex_tracker.ingest_chunk(sse);
    let codex_usage = codex_tracker.finalize();
    assert!(!codex_tracker.is_empty_success("/v1/chat/completions", 200, codex_usage.as_ref()));
    assert!(!codex_tracker.is_empty_success("/v1/responses", 500, codex_usage.as_ref()));

    let mut claude_tracker = SseUsageTracker::new("claude");
    claude_tracker.ingest_chunk(sse);
    let claude_usage = claude_tracker.finalize();
    assert!(!claude_tracker.is_empty_success("/v1/responses", 200, claude_usage.as_ref()));

    let error_sse = b"event: response.error\n\
                    data: {\"type\":\"response.error\",\"error\":{\"message\":\"broken\"},\"usage\":{\"input_tokens\":1,\"output_tokens\":0,\"total_tokens\":1}}\n\n";
    let mut error_tracker = SseUsageTracker::new("codex");
    error_tracker.ingest_chunk(error_sse);
    let error_usage = error_tracker.finalize();
    assert!(!error_tracker.is_empty_success("/v1/responses", 200, error_usage.as_ref()));
}

#[test]
fn parse_codex_sse_keeps_positive_reasoning_when_later_usage_reports_zero() {
    let sse = b"data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":10,\"output_tokens\":20,\"total_tokens\":30,\"output_tokens_details\":{\"reasoning_tokens\":304}}}}\n\n\
                data: {\"type\":\"response.done\",\"response\":{\"usage\":{\"input_tokens\":10,\"output_tokens\":20,\"total_tokens\":30,\"output_tokens_details\":{\"reasoning_tokens\":0}}}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    let extract = tracker.finalize().expect("should parse usage");
    assert_eq!(extract.metrics.reasoning_tokens, Some(304));
    let usage_json: serde_json::Value =
        serde_json::from_str(&extract.usage_json).expect("normalized usage json");
    assert_eq!(
        usage_json
            .pointer("/output_tokens_details/reasoning_tokens")
            .and_then(serde_json::Value::as_i64),
        Some(304)
    );
}

#[test]
fn parse_sse_error_event_marks_terminal_error_seen() {
    let sse = b"event: error\ndata: {\"error\":{\"message\":\"upstream failed\"}}\n\n";
    let mut tracker = SseUsageTracker::new("claude");
    tracker.ingest_chunk(sse);
    assert!(tracker.terminal_error_seen());
}

#[test]
fn parse_response_error_type_marks_terminal_error_seen() {
    let sse = b"data: {\"type\":\"response.error\",\"error\":{\"message\":\"broken\"}}\n\n";
    let mut tracker = SseUsageTracker::new("codex");
    tracker.ingest_chunk(sse);
    assert!(tracker.terminal_error_seen());
}

#[test]
fn sse_usage_tracker_drops_oversized_pending_line() {
    let mut tracker = SseUsageTracker::new("codex");
    let oversized = vec![b'a'; MAX_SSE_USAGE_TRACKER_PENDING_BYTES + 1];

    tracker.ingest_chunk(&oversized);

    assert!(tracker.buffer.is_empty());
    assert!(tracker.current_event.is_empty());
    assert!(tracker.current_data.is_empty());
    assert!(tracker.finalize().is_none());
}

#[test]
fn sse_usage_tracker_recovers_after_oversized_pending_line() {
    let mut tracker = SseUsageTracker::new("codex");
    let oversized = vec![b'a'; MAX_SSE_USAGE_TRACKER_PENDING_BYTES + 1];

    tracker.ingest_chunk(&oversized);
    tracker.ingest_chunk(b"\n\n");
    tracker.ingest_chunk(
        b"data: {\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":2,\"total_tokens\":3}}\n\n",
    );
    let extract = tracker.finalize().expect("should parse later valid usage");

    assert_eq!(extract.metrics.input_tokens, Some(1));
    assert_eq!(extract.metrics.output_tokens, Some(2));
    assert_eq!(extract.metrics.total_tokens, Some(3));
}

#[test]
fn sse_usage_tracker_drops_oversized_event_data() {
    let mut tracker = SseUsageTracker::new("codex");
    let half = vec![b'a'; (MAX_SSE_USAGE_TRACKER_PENDING_BYTES / 2) + 1];

    tracker.ingest_chunk(b"data: ");
    tracker.ingest_chunk(&half);
    tracker.ingest_chunk(b"\n");
    tracker.ingest_chunk(b"data: ");
    tracker.ingest_chunk(&half);
    tracker.ingest_chunk(b"\n\n");

    assert!(tracker.buffer.is_empty());
    assert!(tracker.current_event.is_empty());
    assert!(tracker.current_data.is_empty());
    assert!(tracker.finalize().is_none());
}

#[test]
fn codex_stream_internal_error_classifier_accepts_only_exact_terminal_types() {
    let retry = vec!["selected model is at capacity".to_string()];
    let non_retry = vec!["policy".to_string()];
    for event_type in [
        "error",
        "response.error",
        "response.failed",
        "response.incomplete",
    ] {
        let data = serde_json::json!({
            "type": event_type,
            "error": {"message": "Selected model is at capacity"}
        });
        let evidence = classify_codex_stream_internal_error(
            "message",
            &data,
            true,
            &retry,
            &non_retry,
            "buffered_before_commit",
        )
        .expect("terminal type should classify");
        assert_eq!(evidence.event_type, event_type);
        assert_eq!(evidence.error_type, None);
        assert_eq!(evidence.classification, "retryable");
    }

    let top_level_error_type = serde_json::json!({
        "type": "server_error",
        "message": "Selected model is at capacity"
    });
    let evidence = classify_codex_stream_internal_error(
        "response.failed",
        &top_level_error_type,
        true,
        &retry,
        &non_retry,
        "buffered_before_commit",
    )
    .expect("terminal event name should classify");
    assert_eq!(evidence.event_type, "response.failed");
    assert_eq!(evidence.error_type.as_deref(), Some("server_error"));

    let unrelated = serde_json::json!({
        "type": "response.done",
        "error": {"message": "Selected model is at capacity"}
    });
    assert!(classify_codex_stream_internal_error(
        "message",
        &unrelated,
        true,
        &retry,
        &non_retry,
        "buffered_before_commit",
    )
    .is_none());
}

#[test]
fn codex_stream_internal_error_positive_keyword_wins_and_disabled_policy_is_observable() {
    let data = serde_json::json!({
        "type": "response.failed",
        "error": {"message": "Selected model is at capacity due to policy"}
    });
    let retry = vec!["selected model is at capacity".to_string()];
    let non_retry = vec!["policy".to_string()];
    let retryable = classify_codex_stream_internal_error(
        "",
        &data,
        true,
        &retry,
        &non_retry,
        "buffered_before_commit",
    )
    .expect("terminal error");
    assert_eq!(retryable.classification, "retryable");
    assert_eq!(
        retryable.matched_keyword.as_deref(),
        Some("selected model is at capacity")
    );

    let disabled = classify_codex_stream_internal_error(
        "",
        &data,
        false,
        &retry,
        &non_retry,
        "forwarded_after_commit",
    )
    .expect("disabled terminal error remains observable");
    assert_eq!(disabled.classification, "disabled");
    assert!(disabled.matched_keyword.is_none());
}

#[test]
fn codex_stream_internal_error_evidence_redacts_secrets_and_bounds_unicode() {
    const SYNTHETIC_SECRET_JSON: &str = "SYNTHETIC_SECRET_JSON";
    const SYNTHETIC_SECRET_KEY: &str = "SYNTHETIC_SECRET_KEY";
    const SYNTHETIC_SECRET_AUTH: &str = "SYNTHETIC_SECRET_AUTH";
    const SYNTHETIC_SECRET_QUERY: &str = "SYNTHETIC_SECRET_QUERY";
    const SYNTHETIC_SECRET_QUERY_KEY: &str = "SYNTHETIC_SECRET_QUERY_KEY";
    const SYNTHETIC_SECRET_HEADER: &str = "SYNTHETIC_SECRET_HEADER";
    let message = format!(
        "{{\"access_token\":\"{SYNTHETIC_SECRET_JSON}\",\"api_key\":\"{SYNTHETIC_SECRET_KEY}\",\"authorization\":\"Bearer {SYNTHETIC_SECRET_AUTH}\"}} ?access_token={SYNTHETIC_SECRET_QUERY}&api_key={SYNTHETIC_SECRET_QUERY_KEY} Bearer {SYNTHETIC_SECRET_HEADER} {}",
        "😀".repeat(2_100)
    );
    let data = serde_json::json!({
        "type": "response.failed",
        "error": {"message": message}
    });
    let evidence = classify_codex_stream_internal_error(
        "response.failed",
        &data,
        true,
        &[],
        &[],
        "forwarded_after_commit",
    )
    .expect("terminal error");
    let redacted = evidence.message.expect("message");
    for secret in [
        SYNTHETIC_SECRET_JSON,
        SYNTHETIC_SECRET_KEY,
        SYNTHETIC_SECRET_AUTH,
        SYNTHETIC_SECRET_QUERY,
        SYNTHETIC_SECRET_QUERY_KEY,
        SYNTHETIC_SECRET_HEADER,
    ] {
        assert!(!redacted.contains(secret), "secret leaked: {secret}");
    }
    assert!(redacted.contains("[REDACTED]"));
    assert_eq!(
        redacted.chars().count(),
        STREAM_INTERNAL_ERROR_MESSAGE_MAX_CHARS
    );
    assert!(evidence.truncated);
}

#[test]
fn codex_reasoning_summary_counts_as_meaningful_output() {
    assert!(has_codex_meaningful_output(&serde_json::json!({
        "type": "response.reasoning_summary_text.delta",
        "delta": "working"
    })));
    assert!(has_codex_meaningful_output(&serde_json::json!({
        "type": "response.output_item.done",
        "item": {
            "type": "reasoning",
            "summary": [{"type": "summary_text", "text": "working"}]
        }
    })));
}

#[test]
fn sse_usage_tracker_keeps_post_commit_stream_internal_error_evidence() {
    let retry = vec!["selected model is at capacity".to_string()];
    let mut tracker =
        SseUsageTracker::new("codex").with_stream_internal_error_classifier(true, &retry, &[]);
    tracker.ingest_chunk(
        b"event: response.failed\ndata: {\"error\":{\"message\":\"Selected model is at capacity\"}}\n\n",
    );

    let evidence = tracker
        .stream_internal_error_evidence()
        .expect("stream evidence");
    assert_eq!(evidence.classification, "retryable");
    assert_eq!(evidence.disposition, "forwarded_after_commit");
}
