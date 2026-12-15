//! Usage: bounded request timing and payload metadata; never retains body data.

use crate::gateway::active_requests::{ActiveRequestLivePhase, LiveUploadReporter};
use crate::gateway::http_client::ProxyPolicySnapshot;
use crate::usage::ResponseSemantics;
use axum::body::Bytes;
use axum::http::{header, HeaderMap, Version};
use futures_core::Stream;
use serde::Serialize;
use serde_json::Value;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Instant;

const PROFILE_NODE_BUDGET: usize = 4096;

#[derive(Clone, Copy, Default, PartialEq, Serialize)]
pub(super) struct RequestPayloadProfile {
    #[serde(skip_serializing_if = "Option::is_none")]
    request_decoded_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    image_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    image_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tool_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stream: Option<bool>,
}

impl RequestPayloadProfile {
    pub(super) fn inspect(json: Option<&Value>, decoded_len: Option<usize>, path: &str) -> Self {
        let mut profile = Self {
            request_decoded_bytes: decoded_len.map(|len| len as u64),
            stream: if path.contains(":streamGenerateContent") {
                Some(true)
            } else if path.contains(":generateContent") {
                Some(false)
            } else {
                None
            },
            ..Self::default()
        };
        let Some(json) = json.filter(|value| value.is_object()) else {
            return profile;
        };
        let gemini = json.get("contents").is_some() || profile.stream.is_some();
        profile.stream = profile
            .stream
            .or_else(|| json.get("stream").and_then(Value::as_bool));
        profile.message_count = ["messages", "input", "contents"]
            .into_iter()
            .find_map(|key| {
                let value = json.get(key)?;
                if key == "input" && value.is_string() {
                    return Some(1);
                }
                value.as_array().map(|items| count(items.len()))
            });
        if let Some(tools) = json.get("tools").and_then(Value::as_array) {
            if gemini {
                if tools.len() <= PROFILE_NODE_BUDGET {
                    let mut declarations = tools
                        .iter()
                        .filter_map(|tool| {
                            tool.get("functionDeclarations")
                                .or_else(|| tool.get("function_declarations"))
                                .and_then(Value::as_array)
                        })
                        .peekable();
                    profile.tool_count = Some(if declarations.peek().is_some() {
                        declarations.fold(0u32, |sum, items| sum.saturating_add(count(items.len())))
                    } else {
                        count(tools.len())
                    });
                }
            } else {
                profile.tool_count = Some(count(tools.len()));
            }
        }
        if let Some(images) = image_profile(json) {
            profile.image_count = Some(images.count);
            profile.image_bytes = images.bytes;
        }
        profile
    }
}

fn count(len: usize) -> u32 {
    u32::try_from(len).unwrap_or(u32::MAX)
}

#[derive(Default)]
struct Images {
    count: u32,
    bytes: Option<u64>,
}

impl Images {
    fn add(&mut self, data: Option<&str>) {
        self.count += 1;
        if let Some(data) = data {
            // Inspect at most the final two bytes for padding.
            let padding = u64::from(data.ends_with('=')) + u64::from(data.ends_with("=="));
            let bytes = (data.len() as u64).saturating_mul(3) / 4;
            self.bytes = Some(
                self.bytes
                    .unwrap_or(0)
                    .saturating_add(bytes.saturating_sub(padding)),
            );
        }
    }
}

fn image_profile(json: &Value) -> Option<Images> {
    let mut images = Images::default();
    let mut budget = PROFILE_NODE_BUDGET;
    // Only visit protocol-defined positions; nesting is at most four levels.
    for (key, child) in [
        ("messages", Some("content")),
        ("input", Some("content")),
        ("content", None),
        ("contents", Some("parts")),
    ] {
        let Some(items) = json.get(key).and_then(Value::as_array) else {
            continue;
        };
        budget = budget.checked_sub(items.len())?;
        for item in items {
            if key == "contents" {
                if let Some(parts) = item.get("parts").and_then(Value::as_array) {
                    budget = budget.checked_sub(parts.len())?;
                    for part in parts {
                        if let Some(inline) =
                            part.get("inlineData").or_else(|| part.get("inline_data"))
                        {
                            images.add(inline.get("data").and_then(Value::as_str));
                        } else if part
                            .get("fileData")
                            .or_else(|| part.get("file_data"))
                            .is_some()
                        {
                            images.add(None);
                        }
                    }
                }
                continue;
            }
            if matches!(key, "input" | "content") {
                inspect_content(item, &mut images);
            }
            if let Some(parts) = child
                .and_then(|key| item.get(key))
                .and_then(Value::as_array)
            {
                budget = budget.checked_sub(parts.len())?;
                for part in parts {
                    inspect_content(part, &mut images);
                }
            }
        }
    }
    Some(images)
}

fn inspect_content(part: &Value, images: &mut Images) {
    match part.get("type").and_then(Value::as_str) {
        Some("image" | "document") => {
            let data = part
                .get("source")
                .filter(|source| source.get("type").and_then(Value::as_str) == Some("base64"))
                .and_then(|source| source.get("data"))
                .and_then(Value::as_str);
            images.add(data);
        }
        Some("image_url" | "input_image" | "input_file") => {
            let url = part
                .get("image_url")
                .or_else(|| part.get("file_url"))
                .or_else(|| part.get("file_data"));
            let data = url
                .and_then(|url| {
                    url.as_str()
                        .or_else(|| url.get("url").and_then(Value::as_str))
                })
                .and_then(|url| url.strip_prefix("data:"))
                .and_then(|url| url.split_once(";base64,"))
                .map(|(_, data)| data);
            images.add(data);
        }
        _ => {}
    }
}

fn request_encoding(headers: &HeaderMap) -> &'static str {
    let mut values = headers.get_all(header::CONTENT_ENCODING).iter();
    let Some(value) = values.next() else {
        return "identity";
    };
    if values.next().is_some() {
        return "other";
    }
    let Ok(value) = value.to_str() else {
        return "other";
    };
    let value = value.trim();
    if value.eq_ignore_ascii_case("identity") {
        "identity"
    } else if value.eq_ignore_ascii_case("gzip") || value.eq_ignore_ascii_case("x-gzip") {
        "gzip"
    } else if value.eq_ignore_ascii_case("zstd") || value.eq_ignore_ascii_case("zst") {
        "zstd"
    } else {
        "other"
    }
}

#[derive(Clone, Copy, Default, Serialize)]
pub(super) struct SendTiming {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) connect_wait_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) upload_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) response_headers_ms: Option<u64>,
}

#[derive(Default)]
pub(super) struct UploadProbe {
    first_poll_ns: AtomicU64,
    last_poll_ns: AtomicU64,
    completed: AtomicBool,
    replayed: AtomicBool,
}

impl UploadProbe {
    pub(super) fn observe(&self, ns: u64, first: bool, last: bool) {
        let encoded = ns.saturating_add(1);
        if first {
            self.first_poll_ns.store(encoded, Ordering::Relaxed);
        }
        if last {
            self.last_poll_ns.store(encoded, Ordering::Relaxed);
            self.completed.store(true, Ordering::Release);
        }
    }

    pub(super) fn mark_replayed(&self) {
        self.replayed.store(true, Ordering::Relaxed);
    }

    pub(super) fn timing(&self, response_headers_ns: Option<u64>) -> SendTiming {
        let response_headers_ms = response_headers_ns.map(|ns| ns / 1_000_000);
        if self.replayed.load(Ordering::Relaxed) {
            return SendTiming {
                response_headers_ms,
                ..SendTiming::default()
            };
        }
        let completed = self.completed.load(Ordering::Acquire);
        let first = self.first_poll_ns.load(Ordering::Relaxed).checked_sub(1);
        let first =
            first.filter(|first| response_headers_ns.is_none_or(|headers| *first <= headers));
        let upload_ms = first.and_then(|first| {
            let last = self.last_poll_ns.load(Ordering::Relaxed).checked_sub(1)?;
            (completed
                && first <= last
                && response_headers_ns.is_none_or(|headers| last <= headers))
            .then(|| last.saturating_sub(first) / 1_000_000)
        });
        SendTiming {
            connect_wait_ms: first.map(|first| first / 1_000_000),
            upload_ms,
            response_headers_ms,
        }
    }
}

#[derive(Default, Serialize)]
struct NetworkTelemetry {
    #[serde(skip_serializing_if = "Option::is_none")]
    http_version: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    proxy_mode: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    proxy_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    auth_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bridge_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    upstream_request_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cf_ray: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    upstream_processing_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ratelimit: Option<RateLimitTelemetry>,
}

#[derive(Default, PartialEq, Serialize)]
struct RateLimitTelemetry {
    #[serde(skip_serializing_if = "Option::is_none")]
    requests_remaining: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tokens_remaining: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after_secs: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reset_requests: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reset_tokens: Option<String>,
}

fn non_empty_section<T: Default + PartialEq>(section: T) -> Option<T> {
    (section != T::default()).then_some(section)
}

fn short_text(value: &str, limit: usize) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.chars().take(limit).collect())
}

impl NetworkTelemetry {
    fn observe_headers(&mut self, version: Version, headers: &HeaderMap) {
        let values = |key: &str| {
            headers.get_all(key).iter().filter_map(|value| {
                let value = std::str::from_utf8(value.as_bytes().trim_ascii()).ok()?;
                (!value.is_empty() && value.bytes().all(|byte| matches!(byte, b' '..=b'~')))
                    .then_some(value)
            })
        };
        let text = |keys: &[&str], limit| {
            keys.iter()
                .find_map(|key| values(key).next())
                .and_then(|value| short_text(value, limit))
        };
        let number = |keys: &[&str]| {
            keys.iter().find_map(|key| {
                values(key).find_map(|value| {
                    if value.bytes().all(|byte| byte.is_ascii_digit()) {
                        value.parse::<u64>().ok()
                    } else {
                        None
                    }
                })
            })
        };
        self.http_version = match version {
            Version::HTTP_10 => Some("h1.0"),
            Version::HTTP_11 => Some("h1"),
            Version::HTTP_2 => Some("h2"),
            Version::HTTP_3 => Some("h3"),
            _ => None,
        };
        self.upstream_request_id = text(
            &[
                "x-request-id",
                "request-id",
                "anthropic-request-id",
                "openai-request-id",
                "x-amzn-requestid",
                "x-goog-request-id",
            ],
            128,
        );
        self.cf_ray = text(&["cf-ray"], 64);
        self.upstream_processing_ms =
            number(&["openai-processing-ms", "x-envoy-upstream-service-time"]);
        self.ratelimit = non_empty_section(RateLimitTelemetry {
            requests_remaining: number(&[
                "x-ratelimit-remaining-requests",
                "anthropic-ratelimit-requests-remaining",
            ]),
            tokens_remaining: number(&[
                "x-ratelimit-remaining-tokens",
                "anthropic-ratelimit-tokens-remaining",
            ]),
            retry_after_secs: number(&["retry-after"]),
            reset_requests: text(
                &[
                    "x-ratelimit-reset-requests",
                    "anthropic-ratelimit-requests-reset",
                ],
                32,
            ),
            reset_tokens: text(
                &[
                    "x-ratelimit-reset-tokens",
                    "anthropic-ratelimit-tokens-reset",
                ],
                32,
            ),
        });
    }
}

#[derive(Default, PartialEq, Serialize)]
struct ResponseTelemetry {
    #[serde(flatten)]
    semantics: ResponseSemantics,
    #[serde(skip_serializing_if = "Option::is_none")]
    chunk_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_chunk_gap_ms: Option<u64>,
}

#[derive(Default)]
struct RequestTelemetry {
    profile: RequestPayloadProfile,
    gateway_prepare_ms: Option<u64>,
    final_attempt: Option<AttemptTelemetry>,
}

struct AttemptTelemetry {
    oauth_cost_source_provider_id: Option<i64>,
    oauth_quota_version: Option<crate::domain::provider_oauth_limits::QuotaVersion>,
    send_offset_ms: u64,
    wire_bytes: u64,
    encoding: &'static str,
    send: Option<SendTiming>,
    upload: Option<Arc<UploadProbe>>,
    response: Arc<ResponseBytes>,
    network: NetworkTelemetry,
}

#[derive(Clone, Default)]
pub(in crate::gateway) struct RequestTelemetryState(Arc<Mutex<RequestTelemetry>>);

impl RequestTelemetryState {
    pub(super) fn set_profile(&self, profile: RequestPayloadProfile) {
        if let Ok(mut state) = self.0.lock() {
            state.profile = profile;
        }
    }

    pub(super) fn begin_send(
        &self,
        offset_ms: u128,
        headers: &HeaderMap,
        wire_bytes: usize,
        proxy: ProxyPolicySnapshot,
        auth_mode: &str,
        bridge_type: Option<&str>,
    ) -> Option<Arc<UploadProbe>> {
        let upload = (wire_bytes > 0).then(|| Arc::new(UploadProbe::default()));
        if let Ok(mut state) = self.0.lock() {
            let offset_ms = millis(offset_ms);
            state.gateway_prepare_ms.get_or_insert(offset_ms);
            state.final_attempt = Some(AttemptTelemetry {
                oauth_cost_source_provider_id: None,
                oauth_quota_version: None,
                send_offset_ms: offset_ms,
                wire_bytes: wire_bytes as u64,
                encoding: request_encoding(headers),
                send: None,
                upload: upload.clone(),
                response: Arc::new(ResponseBytes::default()),
                network: NetworkTelemetry {
                    proxy_mode: Some(proxy.mode),
                    proxy_label: proxy.label.and_then(|label| short_text(&label, 128)),
                    auth_mode: short_text(auth_mode, 32),
                    bridge_type: bridge_type.and_then(|value| short_text(value, 64)),
                    ..NetworkTelemetry::default()
                },
            });
        }
        upload
    }

    pub(super) fn set_oauth_transport(
        &self,
        source_provider_id: Option<i64>,
        version: Option<crate::domain::provider_oauth_limits::QuotaVersion>,
    ) {
        if let Ok(mut state) = self.0.lock() {
            if let Some(attempt) = state.final_attempt.as_mut() {
                attempt.oauth_cost_source_provider_id = source_provider_id;
                attempt.oauth_quota_version = version;
            }
        }
    }

    pub(in crate::gateway) fn oauth_cost_source_provider_id(&self) -> Option<i64> {
        self.0
            .lock()
            .ok()?
            .final_attempt
            .as_ref()?
            .oauth_cost_source_provider_id
    }

    pub(in crate::gateway) fn oauth_quota_version(
        &self,
    ) -> Option<crate::domain::provider_oauth_limits::QuotaVersion> {
        self.0
            .lock()
            .ok()?
            .final_attempt
            .as_ref()?
            .oauth_quota_version
    }

    pub(super) fn finish_send(&self, timing: SendTiming) {
        if let Ok(mut state) = self.0.lock() {
            if let Some(attempt) = state.final_attempt.as_mut() {
                attempt.send = Some(timing);
            }
        }
    }

    pub(super) fn response_counter(&self) -> Option<Arc<ResponseBytes>> {
        self.0
            .lock()
            .ok()?
            .final_attempt
            .as_ref()
            .map(|attempt| Arc::clone(&attempt.response))
    }

    pub(super) fn observe_response_headers(
        &self,
        version: Version,
        headers: &HeaderMap,
    ) -> Option<String> {
        let mut state = self.0.lock().ok()?;
        let network = &mut state.final_attempt.as_mut()?.network;
        network.observe_headers(version, headers);
        network.upstream_request_id.clone()
    }

    pub(super) fn set_response_semantics(&self, semantics: &ResponseSemantics) {
        if let Some(response) = self.response_counter() {
            response.set_semantics(semantics);
        }
    }

    pub(super) fn send_timing(&self) -> SendTiming {
        self.0
            .lock()
            .ok()
            .and_then(|state| {
                state
                    .final_attempt
                    .as_ref()
                    .map(AttemptTelemetry::send_timing)
            })
            .unwrap_or_default()
    }

    pub(in crate::gateway) fn json(&self, first_output_ms: Option<u128>) -> Option<String> {
        #[derive(Serialize)]
        struct Timing {
            #[serde(skip_serializing_if = "Option::is_none")]
            gateway_prepare_ms: Option<u64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            final_attempt_send_offset_ms: Option<u64>,
            #[serde(flatten)]
            send: SendTiming,
            #[serde(skip_serializing_if = "Option::is_none")]
            first_output_ms: Option<u64>,
        }
        #[derive(Serialize)]
        struct Payload {
            #[serde(flatten)]
            profile: RequestPayloadProfile,
            #[serde(skip_serializing_if = "Option::is_none")]
            request_wire_bytes: Option<u64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            request_encoding: Option<&'static str>,
            #[serde(skip_serializing_if = "Option::is_none")]
            response_bytes: Option<u64>,
        }
        #[derive(Serialize)]
        struct Report<'a> {
            v: u8,
            timing: Timing,
            payload: Payload,
            #[serde(skip_serializing_if = "Option::is_none")]
            network: Option<&'a NetworkTelemetry>,
            #[serde(skip_serializing_if = "Option::is_none")]
            response: Option<ResponseTelemetry>,
        }

        let state = self.0.lock().ok()?;
        let attempt = state.final_attempt.as_ref();
        if attempt.is_none() && state.profile == RequestPayloadProfile::default() {
            return None;
        }
        serde_json::to_string(&Report {
            v: 1,
            network: attempt.map(|attempt| &attempt.network),
            response: attempt.and_then(|attempt| attempt.response.snapshot()),
            timing: Timing {
                gateway_prepare_ms: state.gateway_prepare_ms,
                final_attempt_send_offset_ms: attempt.map(|attempt| attempt.send_offset_ms),
                send: attempt
                    .map(AttemptTelemetry::send_timing)
                    .unwrap_or_default(),
                first_output_ms: first_output_ms.map(millis),
            },
            payload: Payload {
                profile: state.profile,
                request_wire_bytes: attempt.map(|attempt| attempt.wire_bytes),
                request_encoding: attempt.map(|attempt| attempt.encoding),
                response_bytes: attempt.and_then(|attempt| attempt.response.total()),
            },
        })
        .ok()
    }
}

impl AttemptTelemetry {
    fn send_timing(&self) -> SendTiming {
        self.send
            .or_else(|| self.upload.as_ref().map(|probe| probe.timing(None)))
            .unwrap_or_default()
    }
}

fn millis(value: u128) -> u64 {
    u64::try_from(value).unwrap_or(u64::MAX)
}

#[derive(Default)]
pub(in crate::gateway) struct ResponseBytes {
    bytes: AtomicU64,
    semantics: Mutex<ResponseSemantics>,
    chunk_count: AtomicU32,
    stream_chunks_tracked: AtomicBool,
    max_chunk_gap_ms: AtomicU64,
    backpressure_tainted: AtomicBool,
}

impl ResponseBytes {
    // Encode "observed" in the same atomic: 0 = unread, 1 = observed empty.
    pub(super) fn observe(&self, chunk_len: Option<usize>) {
        match chunk_len {
            Some(0) => {}
            Some(len) => {
                let _ = self
                    .bytes
                    .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |value| {
                        Some(value.max(1).saturating_add(len as u64))
                    });
            }
            None => {
                let _ = self
                    .bytes
                    .compare_exchange(0, 1, Ordering::Relaxed, Ordering::Relaxed);
            }
        }
    }

    fn total(&self) -> Option<u64> {
        self.bytes.load(Ordering::Relaxed).checked_sub(1)
    }

    pub(in crate::gateway) fn set_semantics(&self, semantics: &ResponseSemantics) {
        if let Ok(mut current) = self.semantics.lock() {
            current.clone_from(semantics);
        }
    }

    pub(in crate::gateway) fn mark_backpressure(&self) {
        self.backpressure_tainted.store(true, Ordering::Relaxed);
    }

    fn observe_stream_chunk(&self, gap_ms: Option<u64>) {
        if let Some(gap) = gap_ms {
            self.max_chunk_gap_ms.fetch_max(gap, Ordering::Relaxed);
        }
        let _ = self
            .chunk_count
            .fetch_update(Ordering::Release, Ordering::Relaxed, |count| {
                Some(count.saturating_add(1))
            });
    }

    fn snapshot(&self) -> Option<ResponseTelemetry> {
        let chunk_count = self.chunk_count.load(Ordering::Acquire);
        non_empty_section(ResponseTelemetry {
            semantics: self
                .semantics
                .lock()
                .map(|value| value.clone())
                .unwrap_or_default(),
            chunk_count: self
                .stream_chunks_tracked
                .load(Ordering::Relaxed)
                .then_some(chunk_count),
            max_chunk_gap_ms: (chunk_count >= 2
                && !self.backpressure_tainted.load(Ordering::Relaxed))
            .then(|| self.max_chunk_gap_ms.load(Ordering::Relaxed)),
        })
    }
}

pub(super) type FirstChunkPhaseHook = Arc<LiveUploadReporter>;

pub(super) fn meter_response(
    resp: reqwest::Response,
    counter: Option<Arc<ResponseBytes>>,
    track_stream_chunks: bool,
    first_chunk_phase: Option<FirstChunkPhaseHook>,
) -> impl Stream<Item = Result<Bytes, reqwest::Error>> + Send + Unpin + 'static {
    if let Some(counter) = &counter {
        counter
            .stream_chunks_tracked
            .store(track_stream_chunks, Ordering::Relaxed);
    }
    MeteredResponse {
        inner: Box::pin(resp.bytes_stream()),
        counter,
        track_stream_chunks,
        last_chunk_at: None,
        first_chunk_phase,
    }
}

struct MeteredResponse<S> {
    inner: Pin<Box<S>>,
    counter: Option<Arc<ResponseBytes>>,
    track_stream_chunks: bool,
    last_chunk_at: Option<Instant>,
    first_chunk_phase: Option<FirstChunkPhaseHook>,
}

impl<S: Stream<Item = Result<Bytes, reqwest::Error>>> Stream for MeteredResponse<S> {
    type Item = S::Item;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let next = self.inner.as_mut().poll_next(cx);
        if matches!(&next, Poll::Ready(Some(Ok(chunk))) if !chunk.is_empty()) {
            if let Some(reporter) = self.first_chunk_phase.take() {
                reporter.report(ActiveRequestLivePhase::Streaming, None, None);
            }
            if self.track_stream_chunks {
                let now = Instant::now();
                let gap = self
                    .last_chunk_at
                    .replace(now)
                    .map(|previous| millis(now.saturating_duration_since(previous).as_millis()));
                if let Some(counter) = &self.counter {
                    counter.observe_stream_chunk(gap);
                }
            }
        }
        if let (Some(counter), Poll::Ready(item)) = (&self.counter, &next) {
            match item {
                Some(Ok(chunk)) => counter.observe(Some(chunk.len())),
                None => counter.observe(None),
                Some(Err(_)) => {}
            }
        }
        next
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gateway::proxy::request_body::GatewayRequestBody;
    use axum::http::HeaderValue;
    use serde_json::json;

    #[test]
    fn profiles_only_known_attachment_positions_across_protocols() {
        let cases = [
            (
                "/v1/messages",
                json!({
                    "messages": [{"content": [
                        {"type": "image", "source": {"type": "base64", "data": "YWJjZA=="}},
                        {"type": "document", "source": {"type": "url", "url": "https://example.invalid/file"}}
                    ]}],
                    "tools": [{}], "stream": true
                }),
            ),
            (
                "/v1/chat/completions",
                json!({
                    "messages": [{"content": [
                        {"type": "image_url", "image_url": {"url": "data:image/png;base64,YWJjZA=="}},
                        {"type": "image_url", "image_url": {"url": "https://example.invalid/image"}}
                    ]}],
                    "tools": [{}], "stream": true
                }),
            ),
            (
                "/v1/responses",
                json!({
                    "input": [{"content": [
                        {"type": "input_image", "image_url": "data:image/png;base64,YWJjZA=="},
                        {"type": "input_file", "file_url": "https://example.invalid/file"}
                    ]}],
                    "tools": [{}], "stream": true
                }),
            ),
            (
                "/v1/models/gemini:streamGenerateContent",
                json!({
                    "contents": [{"parts": [
                        {"inline_data": {"data": "YWJjZA=="}},
                        {"fileData": {"fileUri": "https://example.invalid/file"}}
                    ]}],
                    "tools": [{"functionDeclarations": [{}]}, {"function_declarations": []}]
                }),
            ),
        ];
        for (path, body) in cases {
            let profile = RequestPayloadProfile::inspect(Some(&body), Some(512), path);
            assert_eq!(profile.request_decoded_bytes, Some(512), "{path}");
            assert_eq!(profile.image_count, Some(2), "{path}");
            assert_eq!(profile.image_bytes, Some(4), "{path}");
            assert_eq!(profile.message_count, Some(1), "{path}");
            assert_eq!(profile.tool_count, Some(1), "{path}");
            assert_eq!(profile.stream, Some(true), "{path}");
        }
    }

    #[test]
    fn omits_unavailable_and_over_budget_totals() {
        let mut headers = HeaderMap::new();
        headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
        let body =
            GatewayRequestBody::from_wire(Bytes::from_static(b"invalid gzip"), &headers, 512);
        let profile = RequestPayloadProfile::inspect(None, body.decoded_len(), "/v1/messages");
        assert_eq!(serde_json::to_value(profile).unwrap(), json!({}));

        let text = json!({"input": "text", "other": {"type": "image_url"}});
        let profile = RequestPayloadProfile::inspect(Some(&text), Some(128), "/v1/responses");
        assert_eq!(profile.image_count, Some(0));
        assert_eq!(profile.image_bytes, None);
        assert_eq!(profile.message_count, Some(1));

        let url =
            json!({"input": [{"type": "input_image", "image_url": "https://example.invalid"}]});
        let profile = RequestPayloadProfile::inspect(Some(&url), None, "/v1/responses");
        assert_eq!(profile.image_count, Some(1));
        assert_eq!(profile.image_bytes, None);

        let body = json!({
            "messages": [{"content": [{"type": "image"}]}],
            "input": vec![Value::Null; 4096]
        });
        let profile = RequestPayloadProfile::inspect(Some(&body), None, "/v1/responses");
        assert_eq!(profile.image_count, None);
        assert_eq!(profile.image_bytes, None);
        assert_eq!(profile.message_count, Some(1));
    }

    #[test]
    fn classifies_the_final_encoding_without_retaining_header_values() {
        let mut headers = HeaderMap::new();
        assert_eq!(request_encoding(&headers), "identity");
        for (raw, expected) in [
            ("IDENTITY", "identity"),
            ("x-gzip", "gzip"),
            ("zstd", "zstd"),
            ("gzip, br", "other"),
            ("br", "other"),
        ] {
            headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static(raw));
            assert_eq!(request_encoding(&headers), expected);
        }
    }

    #[test]
    fn response_counter_and_send_phases_belong_to_the_last_actual_send() {
        let telemetry = RequestTelemetryState::default();
        let headers = HeaderMap::new();
        let upload = telemetry
            .begin_send(
                10,
                &headers,
                50,
                ProxyPolicySnapshot::DIRECT,
                "api_key",
                None,
            )
            .unwrap();
        upload.observe(1_500_000, true, false);
        assert_eq!(telemetry.send_timing().connect_wait_ms, Some(1));
        assert_eq!(telemetry.send_timing().upload_ms, None);
        upload.observe(2_500_000, false, true);
        assert_eq!(upload.timing(Some(2_000_000)).upload_ms, None);
        assert_eq!(upload.timing(Some(3_000_000)).upload_ms, Some(1));
        let old_response = telemetry.response_counter().unwrap();
        old_response.observe(Some(42));
        let mut response_headers = HeaderMap::new();
        response_headers.insert("x-request-id", HeaderValue::from_static("limited-attempt"));
        response_headers.insert("retry-after", HeaderValue::from_static("12"));
        assert_eq!(
            telemetry
                .observe_response_headers(Version::HTTP_2, &response_headers)
                .as_deref(),
            Some("limited-attempt")
        );
        let limited: Value = serde_json::from_str(&telemetry.json(None).unwrap()).unwrap();
        assert_eq!(limited["network"]["upstream_request_id"], "limited-attempt");
        assert_eq!(limited["network"]["ratelimit"]["retry_after_secs"], 12);

        assert!(telemetry
            .begin_send(30, &headers, 0, ProxyPolicySnapshot::DIRECT, "oauth", None)
            .is_none());
        old_response.observe(Some(24));
        let response = telemetry.response_counter().unwrap();
        let report: Value = serde_json::from_str(&telemetry.json(None).unwrap()).unwrap();
        assert_eq!(report["timing"]["gateway_prepare_ms"], 10);
        assert_eq!(report["timing"]["final_attempt_send_offset_ms"], 30);
        assert!(report["timing"].get("connect_wait_ms").is_none());
        assert!(report["payload"].get("response_bytes").is_none());
        assert_eq!(
            report["network"],
            json!({"proxy_mode": "direct", "auth_mode": "oauth"})
        );
        response.observe(None);
        let report: Value = serde_json::from_str(&telemetry.json(None).unwrap()).unwrap();
        assert_eq!(report["payload"]["response_bytes"], 0);
    }

    #[test]
    fn response_header_metadata_uses_valid_allowlisted_values_in_priority_order() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-request-id",
            HeaderValue::from_bytes(b"invalid\xff").unwrap(),
        );
        headers.append("x-request-id", HeaderValue::from_static("  "));
        headers.insert(
            "request-id",
            HeaderValue::from_str(&"a".repeat(150)).unwrap(),
        );
        headers.insert(
            "anthropic-request-id",
            HeaderValue::from_static("secondary"),
        );
        headers.insert("cf-ray", HeaderValue::from_static("  ray  "));
        headers.insert("openai-processing-ms", HeaderValue::from_static("+4"));
        headers.insert(
            "x-envoy-upstream-service-time",
            HeaderValue::from_static("7"),
        );
        headers.insert(
            "x-ratelimit-remaining-requests",
            HeaderValue::from_static("-2"),
        );
        headers.insert(
            "anthropic-ratelimit-requests-remaining",
            HeaderValue::from_static("0"),
        );
        headers.insert(
            "x-ratelimit-remaining-tokens",
            HeaderValue::from_static("42"),
        );
        headers.insert(
            "retry-after",
            HeaderValue::from_static("Wed, 21 Oct 2015 07:28:00 GMT"),
        );
        headers.insert(
            "x-ratelimit-reset-tokens",
            HeaderValue::from_static("  2m  "),
        );
        headers.insert(
            "authorization",
            HeaderValue::from_static("synthetic-secret"),
        );
        let mut network = NetworkTelemetry::default();
        network.observe_headers(Version::HTTP_2, &headers);
        assert_eq!(
            serde_json::to_value(network).unwrap(),
            json!({
                "http_version": "h2",
                "upstream_request_id": "a".repeat(128),
                "cf_ray": "ray",
                "upstream_processing_ms": 7,
                "ratelimit": {"requests_remaining": 0, "tokens_remaining": 42, "reset_tokens": "2m"}
            })
        );
    }

    #[test]
    fn metered_sse_counts_only_nonempty_chunks_and_discards_backpressured_gaps() {
        struct ChunkStream(std::collections::VecDeque<Result<Bytes, reqwest::Error>>);

        impl Stream for ChunkStream {
            type Item = Result<Bytes, reqwest::Error>;

            fn poll_next(
                mut self: Pin<&mut Self>,
                _: &mut Context<'_>,
            ) -> Poll<Option<Self::Item>> {
                Poll::Ready(self.0.pop_front())
            }
        }

        let counter = Arc::new(ResponseBytes::default());
        counter.stream_chunks_tracked.store(true, Ordering::Relaxed);
        let chunks = std::collections::VecDeque::from([
            Ok(Bytes::from_static(b"first")),
            Ok(Bytes::new()),
            Ok(Bytes::from_static(b"second")),
        ]);
        let mut stream = MeteredResponse {
            inner: Box::pin(ChunkStream(chunks)),
            counter: Some(Arc::clone(&counter)),
            track_stream_chunks: true,
            last_chunk_at: None,
            first_chunk_phase: None,
        };
        let mut cx = Context::from_waker(std::task::Waker::noop());
        assert!(Pin::new(&mut stream).poll_next(&mut cx).is_ready());
        assert_eq!(counter.snapshot().unwrap().max_chunk_gap_ms, None);
        assert!(Pin::new(&mut stream).poll_next(&mut cx).is_ready());
        assert_eq!(counter.snapshot().unwrap().chunk_count, Some(1));
        stream.last_chunk_at = Instant::now().checked_sub(std::time::Duration::from_secs(3));
        assert!(Pin::new(&mut stream).poll_next(&mut cx).is_ready());
        let report = counter.snapshot().unwrap();
        assert_eq!(report.chunk_count, Some(2));
        assert!(report.max_chunk_gap_ms.unwrap() >= 3_000);
        assert!(matches!(
            Pin::new(&mut stream).poll_next(&mut cx),
            Poll::Ready(None)
        ));
        counter.mark_backpressure();
        assert_eq!(counter.snapshot().unwrap().max_chunk_gap_ms, None);
    }
}
