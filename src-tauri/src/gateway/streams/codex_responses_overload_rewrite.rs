//! Bounded, frame-aware rewriting for native Codex Responses retryable client errors.

use axum::body::Bytes;
use serde_json::{json, Map, Value};

const MAX_PENDING_FRAME_BYTES: usize = 1024 * 1024;
const TARGET_ERROR_CODES: [&str; 2] = ["server_is_overloaded", "slow_down"];
const REWRITTEN_ERROR_CODE: &str = "server_error";
const PREMATURE_MAX_OUTPUT_TOKENS_MIN_REQUEST_LIMIT: u64 = 4096;
const PREMATURE_MAX_OUTPUT_TOKENS_MAX_OUTPUT_TOKENS: u64 = 2048;
const PREMATURE_MAX_OUTPUT_TOKENS_MAX_VISIBLE_BYTES: usize = 512;
const PREMATURE_MAX_OUTPUT_TOKENS_MAX_USAGE_LESS_STREAM_BYTES: usize = 64 * 1024;
const PREMATURE_MAX_OUTPUT_TOKENS_REWRITTEN_MESSAGE: &str =
    "Upstream returned premature incomplete response (max_output_tokens)";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(in crate::gateway) struct CodexResponsesStreamRewriteConfig {
    pub(in crate::gateway) rewrite_overload_errors: bool,
    pub(in crate::gateway) rewrite_premature_max_output_tokens: bool,
    pub(in crate::gateway) requested_max_output_tokens: Option<u64>,
}

impl CodexResponsesStreamRewriteConfig {
    pub(in crate::gateway) fn is_enabled(self) -> bool {
        self.rewrite_overload_errors || self.rewrite_premature_max_output_tokens
    }
}

pub(in crate::gateway) fn extract_requested_max_output_tokens(body: &[u8]) -> Option<u64> {
    if body.is_empty() {
        return None;
    }
    let value: Value = serde_json::from_slice(body).ok()?;
    value
        .get("max_output_tokens")
        .and_then(Value::as_u64)
        .or_else(|| value.get("max_tokens").and_then(Value::as_u64))
}

fn request_allows_premature_max_output_tokens_retry(
    requested_max_output_tokens: Option<u64>,
) -> bool {
    requested_max_output_tokens
        .is_none_or(|limit| limit >= PREMATURE_MAX_OUTPUT_TOKENS_MIN_REQUEST_LIMIT)
}

fn is_responses_tool_item(item: &Value) -> bool {
    matches!(
        item.get("type").and_then(Value::as_str),
        Some(
            "function_call"
                | "function_call_output"
                | "custom_tool_call"
                | "custom_tool_call_output"
                | "tool_call"
                | "tool_result"
                | "mcp_call"
                | "web_search_call"
                | "file_search_call"
                | "code_interpreter_call"
                | "computer_call"
                | "local_shell_call"
                | "image_generation_call"
        )
    )
}

fn responses_item_visible_text_bytes(item: &Value) -> usize {
    if item.get("type").and_then(Value::as_str) == Some("reasoning") {
        return 0;
    }
    let mut total = 0usize;
    if let Some(text) = item.get("text").and_then(Value::as_str) {
        total = total.saturating_add(text.len());
    }
    if let Some(refusal) = item.get("refusal").and_then(Value::as_str) {
        total = total.saturating_add(refusal.len());
    }
    if let Some(content) = item.get("content").and_then(Value::as_array) {
        for part in content {
            if let Some(text) = part.get("text").and_then(Value::as_str) {
                total = total.saturating_add(text.len());
            }
            if let Some(refusal) = part.get("refusal").and_then(Value::as_str) {
                total = total.saturating_add(refusal.len());
            }
        }
    }
    total
}

#[derive(Debug, Default)]
pub(in crate::gateway) struct PrematureMaxOutputTokensObserver {
    completed_non_reasoning_item_seen: bool,
    tool_output_seen: bool,
    visible_text_bytes: usize,
    observed_frame_bytes: usize,
}

impl PrematureMaxOutputTokensObserver {
    pub(in crate::gateway) fn observe_frame(
        &mut self,
        event_name: &str,
        data: &Value,
        frame_bytes: usize,
    ) {
        self.observed_frame_bytes = self.observed_frame_bytes.saturating_add(frame_bytes);
        let kind = data.get("type").and_then(Value::as_str).unwrap_or(event_name);
        match kind {
            "response.output_text.delta" | "response.refusal.delta" => {
                if let Some(delta) = data.get("delta").and_then(Value::as_str) {
                    self.visible_text_bytes = self.visible_text_bytes.saturating_add(delta.len());
                }
            }
            "response.output_text.done" => {
                if let Some(text) = data.get("text").and_then(Value::as_str) {
                    self.visible_text_bytes = self.visible_text_bytes.max(text.len());
                }
            }
            "response.refusal.done" => {
                if let Some(text) = data.get("refusal").and_then(Value::as_str) {
                    self.visible_text_bytes = self.visible_text_bytes.max(text.len());
                }
            }
            "response.function_call_arguments.delta"
            | "response.function_call_arguments.done"
            | "response.custom_tool_call_input.delta"
            | "response.custom_tool_call_input.done" => {
                self.tool_output_seen = true;
            }
            "response.output_item.added" => {
                if data.get("item").is_some_and(is_responses_tool_item) {
                    self.tool_output_seen = true;
                }
            }
            "response.output_item.done" => {
                if let Some(item) = data.get("item") {
                    if is_responses_tool_item(item) {
                        self.tool_output_seen = true;
                    } else if item.get("type").and_then(Value::as_str) != Some("reasoning") {
                        self.visible_text_bytes = self
                            .visible_text_bytes
                            .max(responses_item_visible_text_bytes(item));
                        if item.get("status").and_then(Value::as_str) != Some("incomplete") {
                            self.completed_non_reasoning_item_seen = true;
                        }
                    }
                }
            }
            _ => {}
        }
    }

    pub(in crate::gateway) fn is_premature_max_output_tokens(
        &self,
        event_name: &str,
        data: &Value,
        requested_max_output_tokens: Option<u64>,
    ) -> bool {
        if !request_allows_premature_max_output_tokens_retry(requested_max_output_tokens) {
            return false;
        }
        let is_incomplete_event = event_name == "response.incomplete"
            || data.get("type").and_then(Value::as_str) == Some("response.incomplete");
        if !is_incomplete_event {
            return false;
        }
        if data
            .pointer("/response/incomplete_details/reason")
            .and_then(Value::as_str)
            != Some("max_output_tokens")
        {
            return false;
        }
        if self.completed_non_reasoning_item_seen
            || self.tool_output_seen
            || self.visible_text_bytes > PREMATURE_MAX_OUTPUT_TOKENS_MAX_VISIBLE_BYTES
        {
            return false;
        }

        if let Some(output_items) = data.pointer("/response/output").and_then(Value::as_array) {
            let mut frame_visible_bytes = 0usize;
            for item in output_items {
                if is_responses_tool_item(item) {
                    return false;
                }
                if item.get("type").and_then(Value::as_str) != Some("reasoning") {
                    if item.get("status").and_then(Value::as_str) == Some("completed") {
                        return false;
                    }
                    frame_visible_bytes =
                        frame_visible_bytes.saturating_add(responses_item_visible_text_bytes(item));
                }
            }
            if frame_visible_bytes > PREMATURE_MAX_OUTPUT_TOKENS_MAX_VISIBLE_BYTES {
                return false;
            }
        }

        match data
            .pointer("/response/usage/output_tokens")
            .and_then(Value::as_u64)
        {
            Some(output_tokens) => {
                if output_tokens > PREMATURE_MAX_OUTPUT_TOKENS_MAX_OUTPUT_TOKENS {
                    return false;
                }
                if requested_max_output_tokens
                    .is_some_and(|req_limit| output_tokens.saturating_mul(2) >= req_limit)
                {
                    return false;
                }
            }
            None => {
                if self.observed_frame_bytes
                    > PREMATURE_MAX_OUTPUT_TOKENS_MAX_USAGE_LESS_STREAM_BYTES
                {
                    return false;
                }
            }
        }

        true
    }
}

pub(in crate::gateway) struct CodexResponsesOverloadErrorRewriter {
    config: CodexResponsesStreamRewriteConfig,
    premature_max_output_tokens: PrematureMaxOutputTokensObserver,
    max_output_tokens_rewrite_recorded: bool,
    pending: Vec<u8>,
    bypass: bool,
}

impl CodexResponsesOverloadErrorRewriter {
    #[cfg(test)]
    pub(super) fn new() -> Self {
        Self::with_config(CodexResponsesStreamRewriteConfig {
            rewrite_overload_errors: true,
            rewrite_premature_max_output_tokens: false,
            requested_max_output_tokens: None,
        })
    }

    pub(super) fn with_config(config: CodexResponsesStreamRewriteConfig) -> Self {
        Self {
            config,
            premature_max_output_tokens: PrematureMaxOutputTokensObserver::default(),
            max_output_tokens_rewrite_recorded: false,
            pending: Vec::new(),
            bypass: false,
        }
    }

    pub(super) fn take_max_output_tokens_rewrite_recorded(&mut self) -> bool {
        std::mem::take(&mut self.max_output_tokens_rewrite_recorded)
    }

    pub(super) fn ingest(&mut self, chunk: Bytes) -> Vec<Bytes> {
        if chunk.is_empty() {
            return Vec::new();
        }
        if self.bypass {
            return vec![chunk];
        }

        let mut output = Vec::new();
        let mut input = chunk.as_ref();

        loop {
            if let Some(event_end) =
                crate::gateway::proxy::find_sse_event_end(self.pending.as_slice())
            {
                let mut buffered = std::mem::take(&mut self.pending);
                let tail = buffered.split_off(event_end);
                output.push(self.rewrite_frame(buffered.as_slice()));
                self.pending = tail;
                continue;
            }

            if input.is_empty() {
                break;
            }

            if self.pending.is_empty() {
                if let Some(event_end) = crate::gateway::proxy::find_sse_event_end(input) {
                    if event_end > MAX_PENDING_FRAME_BYTES {
                        output.push(Bytes::copy_from_slice(input));
                        self.bypass = true;
                        break;
                    }
                    output.push(self.rewrite_frame(&input[..event_end]));
                    input = &input[event_end..];
                    continue;
                }

                if input.len() > MAX_PENDING_FRAME_BYTES {
                    output.push(Bytes::copy_from_slice(input));
                    self.bypass = true;
                } else {
                    self.pending.extend_from_slice(input);
                }
                break;
            }

            let remaining_capacity = MAX_PENDING_FRAME_BYTES.saturating_sub(self.pending.len());
            if remaining_capacity == 0 {
                self.fail_open(&mut output, input);
                break;
            }
            let take = remaining_capacity.min(input.len());
            self.pending.extend_from_slice(&input[..take]);
            input = &input[take..];

            if crate::gateway::proxy::find_sse_event_end(self.pending.as_slice()).is_none()
                && self.pending.len() == MAX_PENDING_FRAME_BYTES
            {
                self.fail_open(&mut output, input);
                break;
            }
        }

        output
    }

    pub(super) fn finish(&mut self) -> Option<Bytes> {
        (!self.pending.is_empty()).then(|| Bytes::from(std::mem::take(&mut self.pending)))
    }

    fn fail_open(&mut self, output: &mut Vec<Bytes>, remaining: &[u8]) {
        if !self.pending.is_empty() {
            output.push(Bytes::from(std::mem::take(&mut self.pending)));
        }
        if !remaining.is_empty() {
            output.push(Bytes::copy_from_slice(remaining));
        }
        self.bypass = true;
    }

    fn rewrite_frame(&mut self, frame: &[u8]) -> Bytes {
        let Ok(text) = std::str::from_utf8(frame) else {
            return Bytes::copy_from_slice(frame);
        };
        let Some((event_name, mut data)) = crate::gateway::proxy::parse_sse_frame(text) else {
            return Bytes::copy_from_slice(frame);
        };

        if self.config.rewrite_premature_max_output_tokens
            && self
                .premature_max_output_tokens
                .is_premature_max_output_tokens(
                    &event_name,
                    &data,
                    self.config.requested_max_output_tokens,
                )
        {
            if let Some(rewritten) = build_rewritten_premature_max_output_tokens_frame(text, &data)
            {
                self.max_output_tokens_rewrite_recorded = true;
                return Bytes::from(rewritten);
            }
            return Bytes::copy_from_slice(frame);
        }

        if self.config.rewrite_premature_max_output_tokens {
            self.premature_max_output_tokens
                .observe_frame(&event_name, &data, frame.len());
        }

        if !self.config.rewrite_overload_errors || event_name != "response.failed" {
            return Bytes::copy_from_slice(frame);
        }

        let Some(code) = data
            .pointer("/response/error/code")
            .and_then(Value::as_str)
        else {
            return Bytes::copy_from_slice(frame);
        };
        if !TARGET_ERROR_CODES.contains(&code) {
            return Bytes::copy_from_slice(frame);
        }
        let Some(code) = data.pointer_mut("/response/error/code") else {
            return Bytes::copy_from_slice(frame);
        };
        *code = Value::String(REWRITTEN_ERROR_CODE.to_string());
        let Ok(json) = serde_json::to_string(&data) else {
            return Bytes::copy_from_slice(frame);
        };

        serialize_rewritten_frame(text, None, json.as_str())
            .map(Bytes::from)
            .unwrap_or_else(|| Bytes::copy_from_slice(frame))
    }
}

fn build_rewritten_premature_max_output_tokens_frame(frame: &str, data: &Value) -> Option<Vec<u8>> {
    let mut response_obj = Map::new();
    if let Some(id) = data.pointer("/response/id").and_then(Value::as_str) {
        response_obj.insert("id".to_string(), Value::String(id.to_string()));
    }
    response_obj.insert(
        "object".to_string(),
        Value::String(
            data.pointer("/response/object")
                .and_then(Value::as_str)
                .unwrap_or("response")
                .to_string(),
        ),
    );
    if let Some(model) = data.pointer("/response/model").and_then(Value::as_str) {
        response_obj.insert("model".to_string(), Value::String(model.to_string()));
    }
    response_obj.insert("status".to_string(), Value::String("failed".to_string()));
    response_obj.insert(
        "error".to_string(),
        json!({
            "code": REWRITTEN_ERROR_CODE,
            "message": PREMATURE_MAX_OUTPUT_TOKENS_REWRITTEN_MESSAGE,
        }),
    );

    let mut payload = Map::new();
    payload.insert(
        "type".to_string(),
        Value::String("response.failed".to_string()),
    );
    if let Some(seq) = data.get("sequence_number") {
        payload.insert("sequence_number".to_string(), seq.clone());
    }
    payload.insert("response".to_string(), Value::Object(response_obj));

    let json = serde_json::to_string(&Value::Object(payload)).ok()?;
    serialize_rewritten_frame(frame, Some("response.failed"), json.as_str())
}

fn serialize_rewritten_frame(
    frame: &str,
    rewritten_event: Option<&str>,
    json: &str,
) -> Option<Vec<u8>> {
    let (line_ending, terminator) = if frame.ends_with("\r\n\r\n") {
        ("\r\n", "\r\n\r\n")
    } else if frame.ends_with("\n\n") {
        ("\n", "\n\n")
    } else {
        return None;
    };
    let body = frame.strip_suffix(terminator)?;
    let mut lines = Vec::new();
    let mut replaced_event = false;
    let mut replaced_data = false;
    for line in body.split(line_ending) {
        if line.starts_with("event:") {
            if let Some(event_name) = rewritten_event {
                if !replaced_event {
                    lines.push(format!("event: {event_name}"));
                    replaced_event = true;
                }
            } else {
                lines.push(line.to_string());
            }
        } else if line.starts_with("data:") {
            if !replaced_data {
                if let Some(event_name) = rewritten_event {
                    if !replaced_event {
                        lines.push(format!("event: {event_name}"));
                        replaced_event = true;
                    }
                }
                lines.push(format!("data: {json}"));
                replaced_data = true;
            }
        } else {
            lines.push(line.to_string());
        }
    }
    if !replaced_data {
        return None;
    }

    let mut rewritten = lines.join(line_ending).into_bytes();
    rewritten.extend_from_slice(terminator.as_bytes());
    Some(rewritten)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target_frame(code: &str, line_ending: &str) -> String {
        format!(
            "event: response.failed{line_ending}id: evt-1{line_ending}data: {{\"type\":\"response.failed\",\"response\":{{\"id\":\"resp-1\",\"error\":{{\"code\":\"{code}\",\"message\":\"busy\"}}}}}}{line_ending}{line_ending}"
        )
    }

    fn incomplete_max_tokens_frame(
        output_tokens: Option<u64>,
        reasoning_tokens: Option<u64>,
        output: Value,
        line_ending: &str,
    ) -> String {
        let mut response = json!({
            "id": "resp-inc-1",
            "object": "response",
            "model": "gpt-6.2-sol",
            "status": "incomplete",
            "incomplete_details": { "reason": "max_output_tokens" },
            "output": output,
        });
        if let Some(out) = output_tokens {
            let mut usage = json!({ "input_tokens": 1000, "output_tokens": out });
            if let Some(reason) = reasoning_tokens {
                usage["output_tokens_details"] = json!({ "reasoning_tokens": reason });
            }
            response["usage"] = usage;
        }
        let data = json!({
            "type": "response.incomplete",
            "sequence_number": 9,
            "response": response,
        });
        format!(
            "event: response.incomplete{line_ending}id: evt-9{line_ending}data: {}{line_ending}{line_ending}",
            serde_json::to_string(&data).expect("serialize frame")
        )
    }

    fn rewrite_chunks(chunks: &[&[u8]]) -> Vec<u8> {
        let mut rewriter = CodexResponsesOverloadErrorRewriter::new();
        let mut output = Vec::new();
        for chunk in chunks {
            for rewritten in rewriter.ingest(Bytes::copy_from_slice(chunk)) {
                output.extend_from_slice(rewritten.as_ref());
            }
        }
        if let Some(tail) = rewriter.finish() {
            output.extend_from_slice(tail.as_ref());
        }
        output
    }

    fn rewrite_chunks_with_config(
        config: CodexResponsesStreamRewriteConfig,
        chunks: &[&[u8]],
    ) -> (Vec<u8>, bool) {
        let mut rewriter = CodexResponsesOverloadErrorRewriter::with_config(config);
        let mut output = Vec::new();
        for chunk in chunks {
            for rewritten in rewriter.ingest(Bytes::copy_from_slice(chunk)) {
                output.extend_from_slice(rewritten.as_ref());
            }
        }
        if let Some(tail) = rewriter.finish() {
            output.extend_from_slice(tail.as_ref());
        }
        let recorded = rewriter.take_max_output_tokens_rewrite_recorded();
        (output, recorded)
    }

    #[test]
    fn rewrites_both_target_codes_and_preserves_other_fields() {
        for code in TARGET_ERROR_CODES {
            let input = target_frame(code, "\n");
            let output = rewrite_chunks(&[input.as_bytes()]);
            let text = std::str::from_utf8(&output).expect("rewritten utf8");
            assert!(text.contains("event: response.failed\nid: evt-1\n"));
            assert!(text.contains("\"code\":\"server_error\""));
            assert!(text.contains("\"message\":\"busy\""));
            assert!(text.ends_with("\n\n"));
        }
    }

    #[test]
    fn handles_chunk_boundaries_crlf_and_multiple_frames() {
        let target = target_frame("slow_down", "\r\n");
        let untouched =
            "event: response.completed\r\ndata: {\"type\":\"response.completed\"}\r\n\r\n";
        let input = format!(": keepalive\r\n\r\n{target}{untouched}");
        let split = input.len() / 2;
        let output = rewrite_chunks(&[&input.as_bytes()[..split], &input.as_bytes()[split..]]);
        let text = std::str::from_utf8(&output).expect("rewritten utf8");
        assert!(text.starts_with(": keepalive\r\n\r\n"));
        assert!(text.contains("\"code\":\"server_error\""));
        assert!(text.ends_with(untouched));
    }

    #[test]
    fn leaves_all_non_targets_byte_exact() {
        let cases = [
            "event: response.error\ndata: {\"response\":{\"error\":{\"code\":\"slow_down\"}}}\n\n",
            "event: response.failed\ndata: {\"error\":{\"code\":\"slow_down\"}}\n\n",
            "event: response.failed\ndata: {\"response\":{\"error\":{\"code\":\"other\"}}}\n\n",
            "event: response.failed\ndata: not-json\n\n",
        ];
        for input in cases {
            assert_eq!(rewrite_chunks(&[input.as_bytes()]), input.as_bytes());
        }

        let invalid_utf8 = b"event: response.failed\ndata: \xff\n\n";
        assert_eq!(rewrite_chunks(&[invalid_utf8]), invalid_utf8);
    }

    #[test]
    fn oversized_frame_and_following_data_fail_open_without_loss() {
        let oversized = vec![b'x'; MAX_PENDING_FRAME_BYTES + 1];
        let target = target_frame("server_is_overloaded", "\n");
        let mut rewriter = CodexResponsesOverloadErrorRewriter::new();
        let mut output = Vec::new();
        for item in rewriter.ingest(Bytes::from(oversized.clone())) {
            output.extend_from_slice(item.as_ref());
        }
        for item in rewriter.ingest(Bytes::copy_from_slice(target.as_bytes())) {
            output.extend_from_slice(item.as_ref());
        }

        let mut expected = oversized;
        expected.extend_from_slice(target.as_bytes());
        assert_eq!(output, expected);
        assert!(rewriter.finish().is_none());
    }

    #[test]
    fn unterminated_tail_is_flushed_byte_exact_at_eof() {
        let tail =
            b"event: response.failed\ndata: {\"response\":{\"error\":{\"code\":\"slow_down\"}}}";
        assert_eq!(rewrite_chunks(&[tail]), tail);
    }

    #[test]
    fn rewrites_premature_max_output_tokens_including_reasoning_only_truncation() {
        let config = CodexResponsesStreamRewriteConfig {
            rewrite_overload_errors: false,
            rewrite_premature_max_output_tokens: true,
            requested_max_output_tokens: None,
        };
        let reasoning = "event: response.reasoning_summary_text.delta\ndata: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"thinking...\"}\n\n";
        let incomplete = incomplete_max_tokens_frame(Some(1201), Some(1200), json!([]), "\r\n");
        let input = format!("{reasoning}{incomplete}");
        let split = input.len() - 12;
        let (output, recorded) = rewrite_chunks_with_config(
            config,
            &[&input.as_bytes()[..split], &input.as_bytes()[split..]],
        );
        let text = std::str::from_utf8(&output).expect("rewritten utf8");

        assert!(recorded);
        assert!(text.starts_with(reasoning));
        assert!(text.contains("event: response.failed\r\nid: evt-9\r\n"));
        assert!(text.contains("\"type\":\"response.failed\""));
        assert!(text.contains("\"id\":\"resp-inc-1\""));
        assert!(text.contains("\"status\":\"failed\""));
        assert!(text.contains("\"code\":\"server_error\""));
        assert!(text.ends_with("\r\n\r\n"));
    }

    #[test]
    fn rewrites_data_only_premature_max_output_tokens_frame() {
        let config = CodexResponsesStreamRewriteConfig {
            rewrite_overload_errors: false,
            rewrite_premature_max_output_tokens: true,
            requested_max_output_tokens: None,
        };
        let input = "data: {\"type\":\"response.incomplete\",\"response\":{\"id\":\"resp-2\",\"status\":\"incomplete\",\"incomplete_details\":{\"reason\":\"max_output_tokens\"},\"usage\":{\"output_tokens\":2}}}\n\n";
        let (output, recorded) = rewrite_chunks_with_config(config, &[input.as_bytes()]);
        let text = std::str::from_utf8(&output).expect("rewritten utf8");

        assert!(recorded);
        assert!(text.starts_with("event: response.failed\ndata: "));
        assert!(text.contains("\"code\":\"server_error\""));
    }

    #[test]
    fn skips_genuine_large_tool_completed_or_small_cap_max_output_tokens() {
        let base_config = CodexResponsesStreamRewriteConfig {
            rewrite_overload_errors: false,
            rewrite_premature_max_output_tokens: true,
            requested_max_output_tokens: None,
        };

        // High output_tokens (genuine exhaustion like 47,903 tokens).
        let genuine_large = incomplete_max_tokens_frame(Some(47_903), Some(0), json!([]), "\n");
        let (output, recorded) =
            rewrite_chunks_with_config(base_config, &[genuine_large.as_bytes()]);
        assert!(!recorded);
        assert_eq!(output, genuine_large.as_bytes());

        // Caller explicitly set a small max_output_tokens cap (< 4096).
        let small_cap_config = CodexResponsesStreamRewriteConfig {
            requested_max_output_tokens: Some(1024),
            ..base_config
        };
        let premature = incomplete_max_tokens_frame(Some(2), Some(0), json!([]), "\n");
        let (output, recorded) =
            rewrite_chunks_with_config(small_cap_config, &[premature.as_bytes()]);
        assert!(!recorded);
        assert_eq!(output, premature.as_bytes());

        // Tool call appeared before incomplete.
        let tool_prefix = "event: response.output_item.added\ndata: {\"type\":\"response.output_item.added\",\"item\":{\"type\":\"function_call\",\"id\":\"fc_1\"}}\n\n";
        let tool_stream = format!("{tool_prefix}{premature}");
        let (output, recorded) =
            rewrite_chunks_with_config(base_config, &[tool_stream.as_bytes()]);
        assert!(!recorded);
        assert_eq!(output, tool_stream.as_bytes());

        // Substantial visible text (> 512 bytes) appeared before incomplete.
        let long_text = format!(
            "event: response.output_text.delta\ndata: {{\"type\":\"response.output_text.delta\",\"delta\":\"{}\"}}\n\n{premature}",
            "a".repeat(PREMATURE_MAX_OUTPUT_TOKENS_MAX_VISIBLE_BYTES + 1)
        );
        let (output, recorded) = rewrite_chunks_with_config(base_config, &[long_text.as_bytes()]);
        assert!(!recorded);
        assert_eq!(output, long_text.as_bytes());

        // Completed message item appeared before incomplete.
        let completed_msg = "event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"message\",\"status\":\"completed\",\"content\":[{\"type\":\"output_text\",\"text\":\"ok\"}]}}\n\n";
        let completed_stream = format!("{completed_msg}{premature}");
        let (output, recorded) =
            rewrite_chunks_with_config(base_config, &[completed_stream.as_bytes()]);
        assert!(!recorded);
        assert_eq!(output, completed_stream.as_bytes());

        // Non-max_output_tokens reason (e.g. content_filter).
        let content_filter = "event: response.incomplete\ndata: {\"type\":\"response.incomplete\",\"response\":{\"id\":\"resp-cf\",\"status\":\"incomplete\",\"incomplete_details\":{\"reason\":\"content_filter\"},\"usage\":{\"output_tokens\":2}}}\n\n";
        let (output, recorded) =
            rewrite_chunks_with_config(base_config, &[content_filter.as_bytes()]);
        assert!(!recorded);
        assert_eq!(output, content_filter.as_bytes());
    }

    #[test]
    fn extracts_requested_max_output_tokens_from_request_body() {
        assert_eq!(
            extract_requested_max_output_tokens(br#"{"max_output_tokens":1024}"#),
            Some(1024)
        );
        assert_eq!(
            extract_requested_max_output_tokens(br#"{"max_tokens":4096}"#),
            Some(4096)
        );
        assert_eq!(
            extract_requested_max_output_tokens(br#"{"model":"gpt-6.2-sol"}"#),
            None
        );
    }
}
