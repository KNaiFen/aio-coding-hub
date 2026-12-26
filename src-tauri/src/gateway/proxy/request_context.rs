//! Usage: Request context (SSOT) for gateway proxy forwarding.

use super::abort_guard::RequestAbortGuard;
use super::request_body::GatewayRequestBody;
use crate::gateway::response_fixer;
use crate::gateway::runtime::GatewayAppState;
use crate::gateway::util::{strip_request_hop_headers, RequestedModelLocation};
use crate::infra::settings::MIN_UPSTREAM_STREAM_IDLE_TIMEOUT_SECONDS;
use crate::providers;
use axum::body::Bytes;
use axum::http::{header, HeaderMap, HeaderValue, Method};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub(super) struct RequestContext<R: tauri::Runtime = tauri::Wry> {
    pub(super) state: GatewayAppState<R>,
    pub(super) cli_key: String,
    pub(super) forwarded_path: String,
    pub(super) observe_request: bool,
    pub(super) req_method: Method,
    pub(super) method_hint: String,
    pub(super) query: Option<String>,
    pub(super) trace_id: String,
    pub(super) started: Instant,
    pub(super) created_at_ms: i64,
    pub(super) created_at: i64,
    pub(super) session_id: Option<String>,
    pub(super) route_generation: crate::session_manager::SessionRouteGeneration,
    pub(super) enable_session_reuse: bool,
    pub(super) requested_model: Option<String>,
    pub(super) requested_model_location: Option<RequestedModelLocation>,
    pub(super) effective_sort_mode_id: Option<i64>,
    #[allow(dead_code)] // Used by one-shot cross-provider failover work items.
    pub(super) effective_sort_mode_uuid: Option<String>,
    pub(super) providers: Vec<providers::ProviderForGateway>,
    #[allow(dead_code)] // Full request-time member snapshot; independent of baseline filtering.
    pub(super) sort_mode_members: Vec<providers::ProviderForGateway>,
    pub(super) session_bound_provider_id: Option<i64>,
    pub(super) base_headers: HeaderMap,
    pub(super) body_bytes: Bytes,
    pub(super) request_body_state: GatewayRequestBody,
    pub(super) introspection_json: Option<serde_json::Value>,
    pub(super) telemetry: super::telemetry::RequestTelemetryState,
    pub(super) strip_request_content_encoding_seed: bool,
    pub(super) special_settings: Arc<Mutex<Vec<serde_json::Value>>>,
    pub(super) provider_health_neutral: bool,
    pub(super) internal_source: Option<super::GatewayInternalSource>,
    pub(super) internal_context: Option<super::InternalGatewayRequestContext>,
    pub(super) is_codex_model_discovery: bool,
    pub(super) provider_base_url_ping_cache_ttl_seconds: u32,
    pub(super) verbose_provider_error: bool,
    pub(super) enable_debug_log: bool,
    pub(super) enable_codex_session_id_completion: bool,
    pub(super) enable_codex_responses_overload_error_rewrite: bool,
    pub(super) max_attempts_per_provider: u32,
    pub(super) max_providers_to_try: u32,
    pub(super) upstream_retry_policy: crate::settings::UpstreamRetryPolicy,
    pub(super) model_routing_policy: crate::settings::ModelRoutingPolicy,
    pub(super) upstream_error_response_rules: Vec<crate::settings::UpstreamErrorResponseRule>,
    pub(super) provider_cooldown_secs: i64,
    pub(super) upstream_first_byte_timeout_secs: u32,
    pub(super) upstream_first_byte_timeout: Option<Duration>,
    pub(super) upstream_stream_idle_timeout: Option<Duration>,
    pub(super) stream_internal_error_guard: Duration,
    pub(super) buffer_event_stream_until_complete: bool,
    pub(super) stream_internal_error_reasoning_buffer: Duration,
    pub(super) upstream_request_timeout_non_streaming: Option<Duration>,
    pub(super) fingerprint_key: u64,
    pub(super) fingerprint_debug: String,
    pub(super) unavailable_fingerprint_key: u64,
    pub(super) unavailable_fingerprint_debug: String,
    pub(super) abort_guard: RequestAbortGuard<R>,
    pub(super) enable_thinking_signature_rectifier: bool,
    pub(super) enable_thinking_budget_rectifier: bool,
    pub(super) enable_billing_header_rectifier: bool,
    pub(super) enable_thinking_effort_conflict_rectifier: bool,
    pub(super) enable_gemini_function_id_rectifier: bool,
    pub(super) enable_claude_metadata_user_id_injection: bool,
    #[allow(dead_code)]
    pub(super) cx2cc_settings: super::cx2cc::settings::Cx2ccSettings,
    pub(super) enable_response_fixer: bool,
    pub(super) response_fixer_stream_config: response_fixer::ResponseFixerConfig,
    pub(super) response_fixer_non_stream_config: response_fixer::ResponseFixerConfig,
}

impl<R: tauri::Runtime> RequestContext<R> {
    // abort_guard 由调用方在任何 await 之前构造并武装（见 handler/mod.rs
    // post-chain 注释）：登记到活跃注册表的请求必须已有武装的 guard 兜底，
    // 否则 handler future 在中间的 await 点被取消时注册表条目会永久泄漏。
    pub(super) fn from_handler_parts(
        parts: RequestContextParts<R>,
        abort_guard: RequestAbortGuard<R>,
    ) -> Self {
        let RequestContextParts {
            state,
            cli_key,
            forwarded_path,
            observe_request,
            req_method,
            method_hint,
            query,
            trace_id,
            started,
            created_at_ms,
            created_at,
            session_id,
            route_generation,
            enable_session_reuse,
            requested_model,
            requested_model_location,
            effective_sort_mode_id,
            effective_sort_mode_uuid,
            providers,
            sort_mode_members,
            session_bound_provider_id,
            headers,
            body_bytes,
            request_body_state,
            introspection_json,
            telemetry,
            strip_request_content_encoding_seed,
            special_settings,
            provider_health_neutral,
            internal_source,
            internal_context,
            buffer_event_stream_until_complete,
            is_codex_model_discovery,
            provider_base_url_ping_cache_ttl_seconds,
            verbose_provider_error,
            enable_debug_log,
            enable_codex_session_id_completion,
            enable_codex_responses_overload_error_rewrite,
            max_attempts_per_provider,
            max_providers_to_try,
            upstream_retry_policy,
            model_routing_policy,
            upstream_error_response_rules,
            provider_cooldown_secs,
            upstream_first_byte_timeout_secs,
            upstream_stream_idle_timeout_secs,
            stream_internal_error_guard_ms,
            stream_internal_error_reasoning_buffer_seconds,
            upstream_request_timeout_non_streaming_secs,
            fingerprint_key,
            fingerprint_debug,
            unavailable_fingerprint_key,
            unavailable_fingerprint_debug,
            enable_thinking_signature_rectifier,
            enable_thinking_budget_rectifier,
            enable_billing_header_rectifier,
            enable_thinking_effort_conflict_rectifier,
            enable_gemini_function_id_rectifier,
            enable_claude_metadata_user_id_injection,
            cx2cc_settings,
            enable_response_fixer,
            response_fixer_stream_config,
            response_fixer_non_stream_config,
        } = parts;

        let max_attempts_per_provider = Self::normalize_max_attempts_per_provider(
            &cli_key,
            enable_thinking_signature_rectifier,
            enable_thinking_budget_rectifier,
            max_attempts_per_provider,
        );
        let (
            upstream_first_byte_timeout,
            upstream_stream_idle_timeout,
            upstream_request_timeout_non_streaming,
        ) = match internal_context
            .as_ref()
            .and_then(|internal| internal.timeout_override_secs.filter(|secs| *secs > 0))
        {
            Some(secs) => {
                let timeout = duration_from_secs(secs);
                (timeout, timeout, timeout)
            }
            None => Self::upstream_timeouts_from_secs(
                upstream_first_byte_timeout_secs,
                upstream_stream_idle_timeout_secs,
                upstream_request_timeout_non_streaming_secs,
            ),
        };

        let base_headers = build_base_headers(headers);

        Self {
            state,
            cli_key,
            forwarded_path,
            observe_request,
            req_method,
            method_hint,
            query,
            trace_id,
            started,
            created_at_ms,
            created_at,
            session_id,
            route_generation,
            enable_session_reuse,
            requested_model,
            requested_model_location,
            effective_sort_mode_id,
            effective_sort_mode_uuid,
            providers,
            sort_mode_members,
            session_bound_provider_id,
            base_headers,
            body_bytes,
            request_body_state,
            introspection_json,
            telemetry,
            strip_request_content_encoding_seed,
            special_settings,
            provider_health_neutral,
            internal_source,
            internal_context,
            is_codex_model_discovery,
            provider_base_url_ping_cache_ttl_seconds,
            verbose_provider_error,
            enable_debug_log,
            enable_codex_session_id_completion,
            enable_codex_responses_overload_error_rewrite,
            max_attempts_per_provider,
            max_providers_to_try,
            upstream_retry_policy,
            model_routing_policy,
            upstream_error_response_rules,
            provider_cooldown_secs,
            upstream_first_byte_timeout_secs,
            upstream_first_byte_timeout,
            upstream_stream_idle_timeout,
            stream_internal_error_guard: Duration::from_millis(u64::from(
                stream_internal_error_guard_ms,
            )),
            buffer_event_stream_until_complete,
            stream_internal_error_reasoning_buffer: Duration::from_secs(u64::from(
                stream_internal_error_reasoning_buffer_seconds,
            )),
            upstream_request_timeout_non_streaming,
            fingerprint_key,
            fingerprint_debug,
            unavailable_fingerprint_key,
            unavailable_fingerprint_debug,
            abort_guard,
            enable_thinking_signature_rectifier,
            enable_thinking_budget_rectifier,
            enable_billing_header_rectifier,
            enable_thinking_effort_conflict_rectifier,
            enable_gemini_function_id_rectifier,
            enable_claude_metadata_user_id_injection,
            cx2cc_settings,
            enable_response_fixer,
            response_fixer_stream_config,
            response_fixer_non_stream_config,
        }
    }

    fn normalize_max_attempts_per_provider(
        cli_key: &str,
        enable_thinking_signature_rectifier: bool,
        enable_thinking_budget_rectifier: bool,
        max_attempts_per_provider: u32,
    ) -> u32 {
        if cli_key == "claude"
            && (enable_thinking_signature_rectifier || enable_thinking_budget_rectifier)
        {
            max_attempts_per_provider.max(2)
        } else {
            max_attempts_per_provider
        }
    }

    fn upstream_timeouts_from_secs(
        upstream_first_byte_timeout_secs: u32,
        upstream_stream_idle_timeout_secs: u32,
        upstream_request_timeout_non_streaming_secs: u32,
    ) -> (Option<Duration>, Option<Duration>, Option<Duration>) {
        // Values below 60s cause premature stream disconnects during long AI thinking phases.
        let clamped_idle = if upstream_stream_idle_timeout_secs > 0 {
            upstream_stream_idle_timeout_secs.max(MIN_UPSTREAM_STREAM_IDLE_TIMEOUT_SECONDS)
        } else {
            0
        };
        (
            duration_from_secs(upstream_first_byte_timeout_secs),
            duration_from_secs(clamped_idle),
            duration_from_secs(upstream_request_timeout_non_streaming_secs),
        )
    }
}

fn build_base_headers(mut headers: HeaderMap) -> HeaderMap {
    strip_request_hop_headers(&mut headers);
    headers.remove(header::HOST);
    headers.remove(header::CONTENT_LENGTH);
    headers.insert(
        header::ACCEPT_ENCODING,
        HeaderValue::from_static("identity"),
    );
    headers
}

fn duration_from_secs(secs: u32) -> Option<Duration> {
    if secs == 0 {
        None
    } else {
        Some(Duration::from_secs(secs as u64))
    }
}

/// Claude Code `/compact` requests invalidate the whole prompt cache upstream,
/// so the provider must re-process a near-megabyte prompt before the first
/// byte arrives. The global default (30s) times out far too early, and the
/// resulting same-provider retries can trip the circuit breaker (2026-07-04
/// incident). Fixed floor for now; promote to a user-facing setting if one
/// size turns out not to fit all providers.
pub(super) const COMPACT_FIRST_BYTE_TIMEOUT_SECS: u32 = 300;

/// Effective first-byte timeout in seconds for a request. Compact requests are
/// widened to at least `COMPACT_FIRST_BYTE_TIMEOUT_SECS`; `0` (timeout
/// disabled) is preserved as-is.
pub(super) fn effective_first_byte_timeout_secs(
    configured_secs: u32,
    is_compact_request: bool,
) -> u32 {
    if is_compact_request && configured_secs > 0 {
        configured_secs.max(COMPACT_FIRST_BYTE_TIMEOUT_SECS)
    } else {
        configured_secs
    }
}

pub(super) struct RequestContextParts<R: tauri::Runtime = tauri::Wry> {
    pub(super) state: GatewayAppState<R>,
    pub(super) cli_key: String,
    pub(super) forwarded_path: String,
    pub(super) observe_request: bool,
    pub(super) req_method: Method,
    pub(super) method_hint: String,
    pub(super) query: Option<String>,
    pub(super) trace_id: String,
    pub(super) started: Instant,
    pub(super) created_at_ms: i64,
    pub(super) created_at: i64,
    pub(super) session_id: Option<String>,
    pub(super) route_generation: crate::session_manager::SessionRouteGeneration,
    pub(super) enable_session_reuse: bool,
    pub(super) requested_model: Option<String>,
    pub(super) requested_model_location: Option<RequestedModelLocation>,
    pub(super) effective_sort_mode_id: Option<i64>,
    pub(super) effective_sort_mode_uuid: Option<String>,
    pub(super) providers: Vec<providers::ProviderForGateway>,
    pub(super) sort_mode_members: Vec<providers::ProviderForGateway>,
    pub(super) session_bound_provider_id: Option<i64>,
    pub(super) headers: HeaderMap,
    pub(super) body_bytes: Bytes,
    pub(super) request_body_state: GatewayRequestBody,
    pub(super) introspection_json: Option<serde_json::Value>,
    pub(super) telemetry: super::telemetry::RequestTelemetryState,
    pub(super) strip_request_content_encoding_seed: bool,
    pub(super) special_settings: Arc<Mutex<Vec<serde_json::Value>>>,
    pub(super) provider_health_neutral: bool,
    pub(super) internal_source: Option<super::GatewayInternalSource>,
    pub(super) internal_context: Option<super::InternalGatewayRequestContext>,
    pub(super) is_codex_model_discovery: bool,
    pub(super) provider_base_url_ping_cache_ttl_seconds: u32,
    pub(super) verbose_provider_error: bool,
    pub(super) enable_debug_log: bool,
    pub(super) enable_codex_session_id_completion: bool,
    pub(super) enable_codex_responses_overload_error_rewrite: bool,
    pub(super) max_attempts_per_provider: u32,
    pub(super) max_providers_to_try: u32,
    pub(super) upstream_retry_policy: crate::settings::UpstreamRetryPolicy,
    pub(super) model_routing_policy: crate::settings::ModelRoutingPolicy,
    pub(super) upstream_error_response_rules: Vec<crate::settings::UpstreamErrorResponseRule>,
    pub(super) provider_cooldown_secs: i64,
    pub(super) upstream_first_byte_timeout_secs: u32,
    pub(super) upstream_stream_idle_timeout_secs: u32,
    pub(super) stream_internal_error_guard_ms: u32,
    pub(super) buffer_event_stream_until_complete: bool,
    pub(super) stream_internal_error_reasoning_buffer_seconds: u32,
    pub(super) upstream_request_timeout_non_streaming_secs: u32,
    pub(super) fingerprint_key: u64,
    pub(super) fingerprint_debug: String,
    pub(super) unavailable_fingerprint_key: u64,
    pub(super) unavailable_fingerprint_debug: String,
    pub(super) enable_thinking_signature_rectifier: bool,
    pub(super) enable_thinking_budget_rectifier: bool,
    pub(super) enable_billing_header_rectifier: bool,
    pub(super) enable_thinking_effort_conflict_rectifier: bool,
    pub(super) enable_gemini_function_id_rectifier: bool,
    pub(super) enable_claude_metadata_user_id_injection: bool,
    pub(super) cx2cc_settings: super::cx2cc::settings::Cx2ccSettings,
    pub(super) enable_response_fixer: bool,
    pub(super) response_fixer_stream_config: response_fixer::ResponseFixerConfig,
    pub(super) response_fixer_non_stream_config: response_fixer::ResponseFixerConfig,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_headers_strip_connection_nominated_and_static_hop_headers() {
        let mut headers = HeaderMap::new();
        headers.append(
            header::CONNECTION,
            HeaderValue::from_static("Keep-Alive,  X-Custom-Hop , , x-request-id;"),
        );
        headers.append(
            header::CONNECTION,
            HeaderValue::from_bytes(b"bad-\xff,\tX-Second-Hop").unwrap(),
        );
        headers.append("x-custom-hop", HeaderValue::from_static("first"));
        headers.append("x-custom-hop", HeaderValue::from_static("second"));
        headers.insert("x-second-hop", HeaderValue::from_static("one"));
        headers.insert("keep-alive", HeaderValue::from_static("timeout=5"));
        headers.insert(header::TE, HeaderValue::from_static("trailers"));
        headers.insert(header::UPGRADE, HeaderValue::from_static("synthetic"));
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        headers.insert("x-request-id", HeaderValue::from_static("keep-me"));

        let base = build_base_headers(headers);

        for key in [
            "connection",
            "x-custom-hop",
            "x-second-hop",
            "keep-alive",
            "te",
            "upgrade",
        ] {
            assert!(!base.contains_key(key), "unexpected header: {key}");
        }
        assert_eq!(base[header::CONTENT_TYPE], "application/json");
        assert_eq!(base["x-request-id"], "keep-me");
    }

    #[test]
    fn compact_request_widens_first_byte_timeout_to_floor() {
        assert_eq!(effective_first_byte_timeout_secs(30, true), 300);
        assert_eq!(
            effective_first_byte_timeout_secs(COMPACT_FIRST_BYTE_TIMEOUT_SECS - 1, true),
            COMPACT_FIRST_BYTE_TIMEOUT_SECS
        );
    }

    #[test]
    fn compact_request_keeps_configured_timeout_above_floor() {
        assert_eq!(effective_first_byte_timeout_secs(400, true), 400);
    }

    #[test]
    fn non_compact_request_keeps_configured_timeout() {
        assert_eq!(effective_first_byte_timeout_secs(30, false), 30);
        assert_eq!(effective_first_byte_timeout_secs(400, false), 400);
    }

    #[test]
    fn disabled_timeout_stays_disabled_for_compact_request() {
        assert_eq!(effective_first_byte_timeout_secs(0, true), 0);
    }
}
