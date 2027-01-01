//! Usage: Handle upstream non-success responses and reqwest errors inside `failover_loop::run`.

use super::attempt_record::{
    record_system_failure_and_decide, record_system_failure_and_decide_no_cooldown,
    RecordSystemFailureArgs,
};
use super::context::{
    AttemptCtx, AttemptOutcome, CommonCtx, CommonCtxOwned, LoopControl, LoopState, ProviderCtx,
    MAX_NON_SSE_BODY_BYTES,
};
use super::thinking_signature_rectifier_400;
use super::upstream_retry_policy::{
    configured_retry_backoff_delay, has_content_http_retry_rule, match_code_only_http_retry_rule,
    match_content_http_retry_rule, retry_policy_backoff_delay, retry_rule_reason,
    should_record_circuit_failure, should_retry_same_provider, transient_failure_decision,
    RetryPolicyMatch,
};
use super::{emit_attempt_event_and_log, AttemptCircuitFields};
use super::{
    emit_gateway_log, emit_request_event_and_enqueue_request_log, RequestCompletion,
    RequestEndArgs, RequestEndContextArgs, RequestEndDeps,
};
use crate::circuit_breaker;
use crate::domain::provider_oauth_limits::{self, QuotaFailure};
use crate::gateway::events::decision_chain as dc;
use crate::gateway::events::FailoverAttempt;
use crate::gateway::proxy::errors::{
    classify_reqwest_error, classify_upstream_status, error_response,
};
use crate::gateway::proxy::failover::{retry_backoff_delay, FailoverDecision};
use crate::gateway::proxy::http_util::{
    build_response, gunzip_bytes_prefix, gunzip_bytes_with_limit, has_gzip_content_encoding,
    has_non_identity_content_encoding,
};
use crate::gateway::proxy::is_claude_count_tokens_request;
use crate::gateway::proxy::provider_router;
use crate::gateway::proxy::telemetry::ResponseBytes;
use crate::gateway::proxy::upstream_client_error_rules;
use crate::gateway::proxy::upstream_error_response_rules::{
    match_response_rule, needs_bounded_body_observation, supports_bounded_body_observation,
};
use crate::gateway::proxy::{ErrorCategory, GatewayErrorCode};
use crate::gateway::response_fixer;
use crate::gateway::streams::GunzipStream;
use crate::gateway::util::{now_unix_seconds, strip_hop_headers};
use crate::gateway::{gemini_function_id_rectifier, reactive_rectifier};
use crate::shared::mutex_ext::MutexExt;
use axum::body::{Body, Bytes};
use axum::http::{header, HeaderValue, Method};

struct UpstreamErrorDecisionInput<'a> {
    is_count_tokens: bool,
    base_decision: FailoverDecision,
    configured_rule_matched: bool,
    policy: &'a crate::settings::UpstreamRetryPolicy,
    configured_retries_used: u32,
    retry_index: u32,
    configured_max_attempts_per_provider: u32,
    base_max_attempts_per_provider: u32,
}

fn upstream_error_decision(input: UpstreamErrorDecisionInput<'_>) -> (FailoverDecision, bool) {
    let UpstreamErrorDecisionInput {
        is_count_tokens,
        base_decision,
        configured_rule_matched,
        policy,
        configured_retries_used,
        retry_index,
        configured_max_attempts_per_provider,
        base_max_attempts_per_provider,
    } = input;

    if is_count_tokens {
        return (FailoverDecision::Abort, false);
    }

    if configured_rule_matched {
        let (configured_decision, configured_retry) = transient_failure_decision(
            is_count_tokens,
            RetryPolicyMatch::HttpRule,
            policy,
            configured_retries_used,
            retry_index,
            configured_max_attempts_per_provider,
        );
        if configured_retry || matches!(configured_decision, FailoverDecision::Abort) {
            return (configured_decision, configured_retry);
        }
    }

    if matches!(base_decision, FailoverDecision::RetrySameProvider)
        && retry_index >= base_max_attempts_per_provider
    {
        return (FailoverDecision::SwitchProvider, false);
    }

    (base_decision, false)
}

fn should_record_http_circuit_failure(
    category: ErrorCategory,
    policy: &crate::settings::UpstreamRetryPolicy,
    configured_retry: bool,
) -> bool {
    (matches!(category, ErrorCategory::ProviderError) || configured_retry)
        && should_record_circuit_failure(policy, configured_retry)
}

fn reqwest_error_decision(
    is_count_tokens: bool,
    transport_kind: crate::settings::UpstreamTransportRetryKind,
    policy: &crate::settings::UpstreamRetryPolicy,
    configured_retries_used: u32,
    retry_index: u32,
    max_attempts_per_provider: u32,
) -> (FailoverDecision, bool) {
    if is_count_tokens {
        return (FailoverDecision::Abort, false);
    }

    transient_failure_decision(
        is_count_tokens,
        RetryPolicyMatch::Transport(transport_kind),
        policy,
        configured_retries_used,
        retry_index,
        max_attempts_per_provider,
    )
}

fn classify_transport_retry_kind(
    err: &reqwest::Error,
) -> crate::settings::UpstreamTransportRetryKind {
    if err.is_connect() {
        crate::settings::UpstreamTransportRetryKind::Connect
    } else if err.is_timeout() {
        crate::settings::UpstreamTransportRetryKind::Timeout
    } else {
        crate::settings::UpstreamTransportRetryKind::Read
    }
}

const MAX_ENCODED_ERROR_BODY_READ_BYTES: u64 = 256 * 1024;

pub(super) struct ErrorBodyRead {
    pub(super) bytes: Bytes,
    truncated: bool,
}

impl ErrorBodyRead {
    pub(super) fn decoded_for_scan(&self, gzip_encoded: bool) -> (Option<Bytes>, bool) {
        if !gzip_encoded {
            return (Some(self.bytes.clone()), !self.truncated);
        }
        let limit = error_body_scan_limit_usize();
        if !self.truncated {
            if let Ok(decoded) = gunzip_bytes_with_limit(&self.bytes, limit) {
                return (Some(decoded), true);
            }
        }
        let prefix = gunzip_bytes_prefix(&self.bytes, limit)
            .filter(|prefix| !self.truncated || prefix.len() == limit);
        (prefix, false)
    }
}

async fn read_response_body_with_truncation(
    mut resp: reqwest::Response,
    max_bytes: u64,
    counter: Option<&ResponseBytes>,
) -> Result<ErrorBodyRead, reqwest::Error> {
    let limit = max_bytes.min(usize::MAX as u64) as usize;
    if limit == 0 {
        return Ok(ErrorBodyRead {
            bytes: Bytes::new(),
            truncated: resp.content_length().is_some_and(|length| length > 0),
        });
    }

    let mut out = Vec::with_capacity(limit.min(16 * 1024));
    let mut truncated = resp
        .content_length()
        .is_some_and(|length| length > max_bytes);
    loop {
        if out.len() >= limit {
            truncated = true;
            break;
        }
        let chunk = resp.chunk().await?;
        if let Some(counter) = counter {
            counter.observe(chunk.as_ref().map(Bytes::len));
        }
        let Some(chunk) = chunk else {
            break;
        };
        let remaining = limit - out.len();
        if chunk.len() > remaining {
            out.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        out.extend_from_slice(&chunk);
    }
    Ok(ErrorBodyRead {
        bytes: Bytes::from(out),
        truncated,
    })
}

fn error_body_scan_limit_bytes() -> u64 {
    upstream_client_error_rules::max_body_read_bytes().min(MAX_NON_SSE_BODY_BYTES as u64)
}

fn error_body_scan_limit_usize() -> usize {
    error_body_scan_limit_bytes().min(usize::MAX as u64) as usize
}

fn retry_after_reset_at(headers: &axum::http::HeaderMap, now_unix: i64) -> Option<i64> {
    headers
        .get(header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .and_then(|value| {
            if let Ok(seconds) = value.parse::<i64>() {
                return (seconds > 0).then_some(now_unix.saturating_add(seconds));
            }
            chrono::DateTime::parse_from_rfc2822(value)
                .ok()
                .map(|value| value.timestamp())
                .filter(|timestamp| *timestamp > 0)
        })
}

pub(super) async fn read_response_body_for_rule_scan(
    resp: reqwest::Response,
    gzip_encoded: bool,
    counter: Option<&ResponseBytes>,
) -> Result<ErrorBodyRead, reqwest::Error> {
    let max_bytes = if gzip_encoded {
        MAX_ENCODED_ERROR_BODY_READ_BYTES
    } else {
        error_body_scan_limit_bytes()
    };
    read_response_body_with_truncation(resp, max_bytes, counter).await
}

#[cfg(test)]
pub(super) async fn read_response_body_for_error_scan(
    resp: reqwest::Response,
) -> Result<Bytes, reqwest::Error> {
    read_response_body_with_truncation(resp, error_body_scan_limit_bytes(), None)
        .await
        .map(|read| read.bytes)
}

pub(super) struct UpstreamRequestState<'a> {
    pub(super) upstream_body_bytes: &'a mut Bytes,
    pub(super) strip_request_content_encoding: &'a mut bool,
    pub(super) codex_previous_response_id_rectifier_retried: &'a mut bool,
    pub(super) thinking_signature_rectifier_retried: &'a mut bool,
    pub(super) thinking_budget_rectifier_retried: &'a mut bool,
    pub(super) reactive_400_rectifier_retried: &'a mut bool,
    pub(super) configured_transient_retries_used: &'a mut u32,
    pub(super) strict_configured_limit: bool,
    pub(super) last_attempt_upstream_compression:
        Option<crate::providers::ProviderRequestCompression>,
    pub(super) upstream_compression_fallback_retried: &'a mut bool,
    pub(super) allow_next_retry_beyond_max_attempts: &'a mut bool,
}

pub(super) fn matches_upstream_compression_rejection_400(body: &[u8]) -> bool {
    if body.is_empty() {
        return true;
    }
    let haystack = String::from_utf8_lossy(body).to_ascii_lowercase();
    [
        "content-encoding",
        "content encoding",
        "unsupported encoding",
        "unsupported compression",
        "unsupported media type",
        "decompress",
        "uncompress",
        "gunzip",
        "gzip",
        "zstd",
        "invalid character",
        "unexpected token",
        "invalid json",
        "malformed json",
        "bad json",
        "json decode",
        "json parse",
        "failed to parse",
        "unable to parse",
        "could not parse",
        "cannot parse",
        "parse request body",
        "parse body",
        "decode body",
        "decode request",
        "invalid request body",
        "invalid utf-8",
        "utf-8 codec",
        "failed to unmarshal",
        "cannot unmarshal",
        "expecting value",
        "<html>",
        "<!doctype html",
    ]
    .iter()
    .any(|needle| haystack.contains(needle))
}

pub(super) fn push_upstream_compression_fallback_special_setting(
    special_settings: &std::sync::Arc<std::sync::Mutex<Vec<serde_json::Value>>>,
    provider_id: i64,
    provider_name: &str,
    compression: crate::providers::ProviderRequestCompression,
    status: u16,
    retry_index: u32,
) {
    response_fixer::push_special_setting(
        special_settings,
        serde_json::json!({
            "type": "upstream_request_compression_fallback",
            "scope": "attempt",
            "hit": true,
            "action": "fallback_to_identity_and_retry",
            "encoding": compression.as_str(),
            "providerId": provider_id,
            "providerName": provider_name,
            "status": status,
            "retryAttemptNumber": retry_index,
            "retryAttemptNumberNext": retry_index + 1,
        }),
    );
}

fn codex_request_has_previous_response_id(body: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(body)
        .ok()
        .and_then(|root| {
            root.get("previous_response_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .map(str::to_string)
        })
        .is_some_and(|value| !value.is_empty())
}

fn should_scan_codex_previous_response_id_error(
    cli_key: &str,
    status: reqwest::StatusCode,
    already_retried: bool,
    upstream_body: &[u8],
) -> bool {
    // grok 与 codex 同走 OpenAI Responses API：failover 切换供应商后
    // previous_response_id 在新供应商侧不存在，同样需要摘除后重试。
    matches!(cli_key, "codex" | "grok")
        && !already_retried
        && matches!(
            status,
            reqwest::StatusCode::BAD_REQUEST | reqwest::StatusCode::NOT_FOUND
        )
        && codex_request_has_previous_response_id(upstream_body)
}

fn matches_codex_previous_response_id_error(status: reqwest::StatusCode, body: &[u8]) -> bool {
    if !matches!(
        status,
        reqwest::StatusCode::BAD_REQUEST | reqwest::StatusCode::NOT_FOUND
    ) {
        return false;
    }
    if body.is_empty() {
        return false;
    }

    let haystack = String::from_utf8_lossy(body).to_ascii_lowercase();
    let mentions_previous_response = haystack.contains("previous_response_id")
        || haystack.contains("previous response")
        || haystack.contains("previous response id");
    let says_missing = haystack.contains("not found")
        || haystack.contains("no response")
        || haystack.contains("could not find")
        || haystack.contains("does not exist")
        || haystack.contains("unknown")
        || haystack.contains("invalid");

    mentions_previous_response && says_missing
}

fn remove_codex_previous_response_id(body: &mut Bytes) -> bool {
    let Ok(mut root) = serde_json::from_slice::<serde_json::Value>(body) else {
        return false;
    };

    let Some(obj) = root.as_object_mut() else {
        return false;
    };
    if obj.remove("previous_response_id").is_none() {
        return false;
    }

    match serde_json::to_vec(&root) {
        Ok(next) => {
            *body = Bytes::from(next);
            true
        }
        Err(_) => false,
    }
}

pub(super) struct HandleNonSuccessResponseInput<'a, R: tauri::Runtime = tauri::Wry> {
    pub(super) ctx: CommonCtx<'a, R>,
    pub(super) provider_ctx: ProviderCtx<'a>,
    pub(super) attempt_ctx: AttemptCtx<'a>,
    pub(super) loop_state: LoopState<'a, R>,
    pub(super) enable_thinking_signature_rectifier: bool,
    pub(super) enable_thinking_budget_rectifier: bool,
    pub(super) enable_thinking_effort_conflict_rectifier: bool,
    pub(super) enable_gemini_function_id_rectifier: bool,
    pub(super) request_method: &'a Method,
    pub(super) provider_base_max_attempts: u32,
    pub(super) resp: reqwest::Response,
    pub(super) upstream: UpstreamRequestState<'a>,
}

pub(super) async fn handle_non_success_response<R: tauri::Runtime>(
    input: HandleNonSuccessResponseInput<'_, R>,
) -> LoopControl {
    let HandleNonSuccessResponseInput {
        ctx,
        provider_ctx,
        attempt_ctx,
        loop_state,
        enable_thinking_signature_rectifier,
        enable_thinking_budget_rectifier,
        enable_thinking_effort_conflict_rectifier,
        enable_gemini_function_id_rectifier,
        request_method,
        provider_base_max_attempts,
        resp,
        upstream,
    } = input;
    let status = resp.status();
    let response_headers = resp.headers().clone();
    let is_count_tokens =
        is_claude_count_tokens_request(ctx.cli_key.as_str(), ctx.forwarded_path.as_str());

    if !is_count_tokens
        && ctx.cli_key == "claude"
        && status.as_u16() == 400
        && !attempt_ctx.cx2cc_active
        && (enable_thinking_signature_rectifier
            || enable_thinking_budget_rectifier
            || enable_thinking_effort_conflict_rectifier
                && !*upstream.reactive_400_rectifier_retried
                && attempt_ctx.retry_index < provider_base_max_attempts)
    {
        return thinking_signature_rectifier_400::handle_thinking_rectifiers_400(
            thinking_signature_rectifier_400::HandleThinkingRectifiers400Input {
                ctx,
                provider_ctx,
                attempt_ctx,
                loop_state,
                enable_thinking_signature_rectifier,
                enable_thinking_budget_rectifier,
                enable_thinking_effort_conflict_rectifier,
                provider_base_max_attempts,
                resp,
                status,
                response_headers,
                upstream,
            },
        )
        .await;
    }

    let mut resp = Some(resp);

    let state = ctx.state;
    let provider_cooldown_secs = ctx.provider_cooldown_secs;

    let ProviderCtx {
        provider_id,
        provider_name_base,
        provider_base_url_base,
        active_requested_model: _,
        provider_index,
        provider_bridged,
        session_reuse,
        provider_max_attempts,
        upstream_retry_policy,
        ..
    } = provider_ctx;

    let AttemptCtx {
        attempt_index: _,
        retry_index,
        attempt_started_ms,
        attempt_started,
        circuit_before,
        cx2cc_active,
        ..
    } = attempt_ctx;

    let LoopState {
        attempts,
        failed_provider_ids,
        last_outcome,
        active_requested_model,
        circuit_snapshot,
        abort_guard,
    } = loop_state;

    let (base_category, error_code, base_decision) = classify_upstream_status(status);
    let mut category = base_category;
    let configured_http_retry_available = !is_count_tokens
        && should_retry_same_provider(
            upstream_retry_policy,
            RetryPolicyMatch::HttpRule,
            *upstream.configured_transient_retries_used,
            retry_index,
            provider_max_attempts,
        );
    let mut matched_http_retry_rule = configured_http_retry_available
        .then(|| match_code_only_http_retry_rule(upstream_retry_policy, status.as_u16()))
        .flatten();
    let (mut decision, mut configured_retry) =
        upstream_error_decision(UpstreamErrorDecisionInput {
            is_count_tokens,
            base_decision,
            configured_rule_matched: matched_http_retry_rule.is_some(),
            policy: upstream_retry_policy,
            configured_retries_used: *upstream.configured_transient_retries_used,
            retry_index,
            configured_max_attempts_per_provider: provider_max_attempts,
            base_max_attempts_per_provider: provider_base_max_attempts,
        });

    let mut abort_body_bytes: Option<Bytes> = None;
    let mut abort_response_headers: Option<axum::http::HeaderMap> = None;
    let mut response_rule_body: Option<Bytes> = None;
    let mut matched_rule_id: Option<&'static str> = None;
    let mut quota_failure = QuotaFailure::Unknown;
    let mut probe_auth_failure = false;
    let mut matched_429_concurrency_limit = false;
    let mut gemini_repair = None;
    let can_repair_gemini = enable_gemini_function_id_rectifier
        && ctx.cli_key == "gemini"
        && status.as_u16() == 400
        && retry_index < provider_base_max_attempts
        && !*upstream.reactive_400_rectifier_retried;
    // Body preview for errors where preserving the upstream diagnostic text matters.
    let mut upstream_body_preview: Option<String> = None;
    let mut cx2cc_upstream_body_preview: Option<String> = None;
    let need_client_error_scan = !is_count_tokens
        && (upstream_client_error_rules::should_attempt_non_retryable_match(
            status,
            resp.as_ref().and_then(|r| r.content_length()),
        ) || matches!(status.as_u16(), 402 | 429));
    // Error classification and diagnostic capture are separate concerns. Authentication bodies
    // may be scanned in memory when required, but must never reach console or persisted previews.
    let auth_error = matches!(status.as_u16(), 401 | 403);
    let persist_error_body_preview = !attempt_ctx.has_custom_headers && !auth_error;
    let need_error_body_buffer = !is_count_tokens
        && !auth_error
        && (status.is_client_error() || status.is_server_error())
        && !need_client_error_scan;
    let need_codex_previous_response_id_scan = !is_count_tokens
        && !crate::gateway::proxy::codex_alpha_search::is_request(
            ctx.cli_key,
            request_method,
            ctx.forwarded_path,
        )
        && should_scan_codex_previous_response_id_error(
            ctx.cli_key.as_str(),
            status,
            *upstream.codex_previous_response_id_rectifier_retried,
            upstream.upstream_body_bytes,
        );
    let need_upstream_compression_fallback_scan = !is_count_tokens
        && !upstream.strict_configured_limit
        && status == reqwest::StatusCode::BAD_REQUEST
        && upstream.last_attempt_upstream_compression.is_some()
        && !*upstream.upstream_compression_fallback_retried;
    let need_retry_rule_body_scan = configured_http_retry_available
        && matched_http_retry_rule.is_none()
        && has_content_http_retry_rule(upstream_retry_policy, status.as_u16());
    let response_rule_body_read_limit = if has_gzip_content_encoding(&response_headers) {
        MAX_ENCODED_ERROR_BODY_READ_BYTES
    } else {
        error_body_scan_limit_bytes()
    };
    let need_response_rule_body_scan = needs_bounded_body_observation(
        ctx.upstream_error_response_rules,
        ctx.cli_key.as_str(),
        provider_id,
        status,
    ) && supports_bounded_body_observation(&response_headers)
        && resp
            .as_ref()
            .and_then(|response| response.content_length())
            .map(|length| length <= response_rule_body_read_limit)
            .unwrap_or(true);
    if need_client_error_scan
        || need_error_body_buffer
        || need_codex_previous_response_id_scan
        || need_upstream_compression_fallback_scan
        || need_retry_rule_body_scan
        || need_response_rule_body_scan
        || can_repair_gemini
    {
        if let Some(r) = resp.take() {
            let gzip_encoded = has_gzip_content_encoding(&response_headers);
            let read_result = read_response_body_for_rule_scan(
                r,
                gzip_encoded,
                ctx.telemetry.response_counter().as_deref(),
            )
            .await;
            if let Ok(read) = read_result {
                let mut headers_for_scan = response_headers.clone();
                strip_hop_headers(&mut headers_for_scan);
                let (decoded, complete) = read.decoded_for_scan(gzip_encoded);
                if gzip_encoded && decoded.is_some() {
                    headers_for_scan.remove(header::CONTENT_ENCODING);
                    headers_for_scan.remove(header::CONTENT_LENGTH);
                }
                let body_for_abort = decoded.as_ref().cloned().unwrap_or(read.bytes);
                let body_for_scan = decoded.unwrap_or_default();
                if let Some(compression) = upstream
                    .last_attempt_upstream_compression
                    .filter(|_| need_upstream_compression_fallback_scan)
                {
                    if matches_upstream_compression_rejection_400(&body_for_abort) {
                        *upstream.upstream_compression_fallback_retried = true;
                        *upstream.allow_next_retry_beyond_max_attempts = true;
                        push_upstream_compression_fallback_special_setting(
                            ctx.special_settings,
                            provider_id,
                            provider_name_base.as_str(),
                            compression,
                            status.as_u16(),
                            retry_index,
                        );
                        return LoopControl::ContinueRetry;
                    }
                }
                probe_auth_failure = ctx.internal_source
                    == Some(crate::gateway::GatewayInternalSource::AvailabilityProbe)
                    && crate::domain::provider_availability::probe_body_indicates_auth_failure(
                        &body_for_scan,
                    );
                if !is_count_tokens
                    && matches!(status.as_u16(), 402 | 429)
                    && ctx.telemetry.oauth_cost_source_provider_id().is_some()
                {
                    quota_failure = provider_oauth_limits::classify_quota_response(
                        status.as_u16(),
                        &body_for_scan,
                        complete,
                    );
                }
                response_rule_body = (complete
                    && supports_bounded_body_observation(&response_headers))
                .then(|| body_for_scan.clone());

                if can_repair_gemini {
                    let trigger = response_rule_body.as_deref().and_then(|body| {
                        reactive_rectifier::error_messages(body)
                            .iter()
                            .find_map(|message| {
                                gemini_function_id_rectifier::detect_trigger(message)
                            })
                    });
                    if let Some(trigger) = trigger {
                        if let Ok(mut root) = serde_json::from_slice(upstream.upstream_body_bytes) {
                            let result = gemini_function_id_rectifier::rectify(&mut root);
                            if result.applied {
                                *upstream.upstream_body_bytes = Bytes::from(root.to_string());
                                *upstream.strip_request_content_encoding = true;
                                *upstream.reactive_400_rectifier_retried = true;
                                gemini_repair = Some(trigger);
                                response_fixer::push_special_setting(
                                    ctx.special_settings,
                                    serde_json::json!({
                                        "type": "gemini_function_id_rectifier",
                                        "scope": "attempt",
                                        "hit": true,
                                        "providerId": provider_id,
                                        "trigger": trigger,
                                        "attemptNumber": retry_index,
                                        "retryAttemptNumber": retry_index + 1,
                                        "strippedFunctionCallIds": result.stripped_function_call_ids,
                                        "strippedFunctionResponseIds": result.stripped_function_response_ids,
                                    }),
                                );
                            }
                        }
                    }
                }

                if need_retry_rule_body_scan {
                    if let Some(matched) = match_content_http_retry_rule(
                        upstream_retry_policy,
                        status.as_u16(),
                        body_for_scan.as_ref(),
                    ) {
                        matched_http_retry_rule = Some(matched);
                        (decision, configured_retry) =
                            upstream_error_decision(UpstreamErrorDecisionInput {
                                is_count_tokens,
                                base_decision,
                                configured_rule_matched: true,
                                policy: upstream_retry_policy,
                                configured_retries_used: *upstream
                                    .configured_transient_retries_used,
                                retry_index,
                                configured_max_attempts_per_provider: provider_max_attempts,
                                base_max_attempts_per_provider: provider_base_max_attempts,
                            });
                    }
                }
                // CX2CC: log upstream error body to console for debugging.
                if cx2cc_active
                    && retry_index == 1
                    && persist_error_body_preview
                    && !probe_auth_failure
                {
                    let preview = String::from_utf8_lossy(&body_for_scan);
                    let truncated: String = preview.chars().take(500).collect();
                    cx2cc_upstream_body_preview = (!truncated.is_empty()).then_some(truncated);
                }
                // Extract a bounded body preview for diagnostics on upstream errors.
                if persist_error_body_preview
                    && !probe_auth_failure
                    && (status.is_server_error() || status.is_client_error())
                {
                    let preview = String::from_utf8_lossy(&body_for_scan);
                    let truncated: String = preview.chars().take(500).collect();
                    if !truncated.is_empty() {
                        upstream_body_preview = Some(truncated);
                    }
                }
                if need_client_error_scan {
                    if matches!(
                        quota_failure,
                        QuotaFailure::SubscriptionExhausted | QuotaFailure::CreditsUnavailable
                    ) || (ctx.telemetry.oauth_cost_source_provider_id().is_none()
                        && matches!(status.as_u16(), 402 | 429)
                        && upstream_client_error_rules::match_quota_exhausted(
                            body_for_scan.as_ref(),
                        ))
                    {
                        category = ErrorCategory::ProviderError;
                        if !configured_retry {
                            decision = FailoverDecision::SwitchProvider;
                        }
                        matched_rule_id =
                            Some(if quota_failure == QuotaFailure::CreditsUnavailable {
                                "credits_unavailable"
                            } else {
                                "quota_exhausted"
                            });
                    }
                    if status.as_u16() == 429 {
                        matched_429_concurrency_limit =
                            upstream_client_error_rules::match_429_concurrency_limit(
                                body_for_scan.as_ref(),
                            );
                    }
                    let matched_non_retryable_rule =
                        upstream_client_error_rules::match_non_retryable_client_error(
                            ctx.cli_key.as_str(),
                            status,
                            body_for_scan.as_ref(),
                        );
                    if matched_non_retryable_rule.is_some() {
                        matched_rule_id = matched_non_retryable_rule;
                    }
                    if !configured_retry
                        && (matched_non_retryable_rule.is_some() || matched_429_concurrency_limit)
                    {
                        category = ErrorCategory::NonRetryableClientError;
                        decision = FailoverDecision::Abort;
                    }
                }
                // Preserve consumed body/headers so downstream (e.g. Abort
                // pass-through) can still use them after resp.take().
                if abort_body_bytes.is_none() {
                    abort_body_bytes = Some(body_for_abort);
                    abort_response_headers = Some(headers_for_scan);
                }
            }
        }
    }

    if need_codex_previous_response_id_scan {
        if let Some(body) = abort_body_bytes.as_deref() {
            if matches_codex_previous_response_id_error(status, body)
                && remove_codex_previous_response_id(upstream.upstream_body_bytes)
            {
                *upstream.codex_previous_response_id_rectifier_retried = true;
                *upstream.strip_request_content_encoding = true;
                ctx.special_settings
                    .lock_or_recover()
                    .push(serde_json::json!({
                        "type": "codex_previous_response_id_rectifier",
                        "scope": "attempt",
                        "hit": true,
                        "action": "remove_previous_response_id_and_retry",
                        "providerId": provider_id,
                        "providerName": provider_name_base,
                        "status": status.as_u16(),
                        "retryAttemptNumber": retry_index,
                        "retryAttemptNumberNext": retry_index + 1,
                    }));
                return LoopControl::ContinueRetry;
            }
        }
    }

    if gemini_repair.is_some() {
        decision = FailoverDecision::RetrySameProvider;
        configured_retry = false;
        upstream_body_preview = None;
    } else if !configured_retry
        && !is_count_tokens
        && upstream_client_error_rules::should_abort_unmatched_client_error(status, matched_rule_id)
    {
        category = ErrorCategory::NonRetryableClientError;
        decision = FailoverDecision::Abort;
        // Extract body preview for diagnostic logging when aborting unmatched 4xx.
        if persist_error_body_preview && !probe_auth_failure && upstream_body_preview.is_none() {
            if let Some(ref bytes) = abort_body_bytes {
                let preview = String::from_utf8_lossy(bytes);
                let truncated: String = preview.chars().take(500).collect();
                if !truncated.is_empty() {
                    upstream_body_preview = Some(truncated);
                }
            }
        }
    }

    if configured_retry {
        *upstream.configured_transient_retries_used =
            upstream.configured_transient_retries_used.saturating_add(1);
    }

    let oauth_quota_exhausted = quota_failure == QuotaFailure::SubscriptionExhausted;
    let mut circuit_state_before = Some(circuit_before.state.as_str());
    let mut circuit_state_after: Option<&'static str> = None;
    let mut circuit_failure_count = Some(circuit_before.failure_count);
    let circuit_failure_threshold = Some(circuit_before.failure_threshold);

    let now_unix = now_unix_seconds() as i64;
    provider_oauth_limits::record_response_failure(
        &state.app,
        &state.db,
        ctx.telemetry.oauth_quota_version(),
        quota_failure,
        retry_after_reset_at(&response_headers, now_unix),
    );

    if gemini_repair.is_none()
        && !is_count_tokens
        && !oauth_quota_exhausted
        && should_record_http_circuit_failure(category, upstream_retry_policy, configured_retry)
    {
        let change = provider_router::record_failure_and_emit_transition(
            provider_router::RecordCircuitArgs::from_state(
                state,
                ctx.trace_id.as_str(),
                ctx.cli_key.as_str(),
                provider_id,
                provider_name_base.as_str(),
                provider_base_url_base.as_str(),
                now_unix,
            )
            .with_trigger(Some(error_code), Some(ctx.upstream_first_byte_timeout_secs))
            .with_provider_health_neutral(ctx.provider_health_neutral),
        );
        *circuit_snapshot = change.after.clone();
        circuit_state_before = Some(change.before.state.as_str());
        circuit_state_after = Some(change.after.state.as_str());
        circuit_failure_count = Some(change.after.failure_count);

        if change.after.state == circuit_breaker::CircuitState::Open {
            decision = FailoverDecision::SwitchProvider;
        }
    }

    if !is_count_tokens
        && provider_cooldown_secs > 0
        && matches!(category, ErrorCategory::ProviderError)
        && !oauth_quota_exhausted
        && matches!(
            decision,
            FailoverDecision::SwitchProvider | FailoverDecision::Abort
        )
    {
        let snap = provider_router::trigger_cooldown(
            state.circuit.as_ref(),
            provider_id,
            now_unix,
            provider_cooldown_secs,
            ctx.provider_health_neutral,
        );
        *circuit_snapshot = snap;
    }

    configured_retry &= matches!(decision, FailoverDecision::RetrySameProvider);

    let error_response_rewrite = match_response_rule(
        ctx.upstream_error_response_rules,
        ctx.cli_key.as_str(),
        provider_id,
        provider_name_base.as_str(),
        status,
        response_rule_body.as_deref(),
        &response_headers,
    );
    if error_response_rewrite.is_some() {
        upstream_body_preview = None;
    }
    if error_response_rewrite.is_none() {
        if let Some(preview) = cx2cc_upstream_body_preview.as_deref() {
            emit_gateway_log(
                &state.app,
                "warn",
                "CX2CC_UPSTREAM_ERROR",
                format!(
                    "[CX2CC] upstream {}: {} (provider={})",
                    status.as_u16(),
                    preview,
                    provider_name_base,
                ),
            );
        }
    }

    let configured_rule_reason = configured_retry
        .then(|| matched_http_retry_rule.map(retry_rule_reason))
        .flatten();
    let reason = if let Some(trigger) = gemini_repair {
        format!("status={status} rectifier=gemini_function_id_rectifier trigger={trigger}")
    } else if matched_429_concurrency_limit && !configured_retry {
        format!("status={} rule=429_concurrency_limit", status.as_u16())
    } else {
        let base = match matched_rule_id {
            Some(rule_id) => format!("status={} rule={rule_id}", status.as_u16()),
            None => format!("status={}", status.as_u16()),
        };
        match (configured_rule_reason, upstream_body_preview) {
            (Some(rule), _) => format!("{base}, {rule}"),
            (None, Some(ref preview)) => format!("{base}, upstream_body={preview}"),
            (None, None) => base,
        }
    };
    let outcome = format!(
        "upstream_error: status={} category={} code={} decision={}",
        status.as_u16(),
        category.as_str(),
        error_code,
        decision.as_str()
    );
    let selection_method = dc::selection_method(provider_index, retry_index, session_reuse);
    let reason_code = category.reason_code();

    attempts.push(FailoverAttempt {
        provider_id,
        provider_name: provider_name_base.clone(),
        base_url: provider_base_url_base.clone(),
        outcome: outcome.clone(),
        upstream_sent: true,
        status: Some(status.as_u16()),
        provider_index: Some(provider_index),
        retry_index: Some(retry_index),
        session_reuse,
        provider_bridged: Some(provider_bridged),
        error_category: Some(category.as_str()),
        error_code: Some(error_code),
        decision: Some(decision.as_str()),
        reason: Some(reason),
        selection_method,
        reason_code: Some(reason_code),
        attempt_started_ms: Some(attempt_started_ms),
        connect_wait_ms: attempt_ctx.send_timing.connect_wait_ms.map(u128::from),
        upload_ms: attempt_ctx.send_timing.upload_ms.map(u128::from),
        response_headers_ms: attempt_ctx.send_timing.response_headers_ms.map(u128::from),
        upstream_request_id: attempt_ctx.upstream_request_id.map(str::to_owned),
        attempt_duration_ms: Some(attempt_started.elapsed().as_millis()),
        circuit_state_before,
        circuit_state_after,
        circuit_failure_count,
        circuit_failure_threshold,
        circuit_recover_at_unix: None,
        circuit_trigger_error_code: None,
        timeout_secs: None,
        stream_internal_error: None,
        requested_upstream_model: provider_ctx.active_requested_model.map(str::to_string),
    });

    emit_attempt_event_and_log(
        ctx,
        provider_ctx,
        attempt_ctx,
        outcome,
        Some(status.as_u16()),
        AttemptCircuitFields {
            state_before: circuit_state_before,
            state_after: circuit_state_after,
            failure_count: circuit_failure_count,
            failure_threshold: circuit_failure_threshold,
        },
    )
    .await;

    let mut outcome = AttemptOutcome::new(category.as_str(), error_code)
        .with_error_response_rewrite(error_response_rewrite.clone());
    outcome.probe_auth_failure = probe_auth_failure;
    *last_outcome = Some(outcome);

    match decision {
        FailoverDecision::RetrySameProvider if gemini_repair.is_some() => {
            LoopControl::ContinueRetry
        }
        FailoverDecision::RetrySameProvider => {
            if let Some(delay) = retry_policy_backoff_delay(upstream_retry_policy)
                .or_else(|| retry_backoff_delay(status, retry_index))
            {
                tokio::time::sleep(delay).await;
            }
            LoopControl::ContinueRetry
        }
        FailoverDecision::SwitchProvider => {
            failed_provider_ids.insert(provider_id);
            LoopControl::BreakRetry
        }
        FailoverDecision::Abort => {
            // On abort, we intentionally do NOT use stream tee finalizers, to avoid triggering

            let CommonCtxOwned {
                cli_key,
                method_hint,
                forwarded_path,
                query,
                trace_id,
                started,
                created_at_ms,
                created_at,
                session_id,
                requested_model,
                special_settings,
                enable_response_fixer,
                response_fixer_non_stream_config,
                ..
            } = CommonCtxOwned::from(ctx);
            let requested_model_for_log = active_requested_model.clone().or(requested_model);

            if let Some(rewrite) = error_response_rewrite.as_ref() {
                if let Some(mut response) =
                    rewrite.build_response(cli_key.as_str(), trace_id.as_str())
                {
                    response_fixer::push_special_setting(
                        &special_settings,
                        rewrite.special_setting(),
                    );
                    let special_settings_json =
                        response_fixer::special_settings_json(&special_settings);
                    let duration_ms = started.elapsed().as_millis();

                    emit_request_event_and_enqueue_request_log(
                        RequestEndArgs::from_context(RequestEndContextArgs {
                            request_telemetry_json: abort_guard.telemetry_json(),
                            internal_source: abort_guard.internal_source(),
                            oauth_cost_source_provider_id: abort_guard
                                .oauth_cost_source_provider_id(),
                            deps: RequestEndDeps::new(
                                &state.app,
                                &state.db,
                                &state.log_tx,
                                &state.active_requests,
                            ),
                            trace_id: trace_id.as_str(),
                            cli_key: cli_key.as_str(),
                            method: method_hint.as_str(),
                            path: forwarded_path.as_str(),
                            observe: ctx.observe,
                            query: query.as_deref(),
                            excluded_from_stats: false,
                            duration_ms,
                            attempts: attempts.as_slice(),
                            special_settings_json,
                            session_id,
                            requested_model: requested_model_for_log,
                            created_at_ms,
                            created_at,
                        })
                        .with_completion(
                            RequestCompletion::failure_with_ttfb(
                                rewrite.client_status.as_u16(),
                                Some(category.as_str()),
                                error_code,
                                duration_ms,
                            ),
                        ),
                    )
                    .await;

                    abort_guard.disarm();
                    if probe_auth_failure {
                        response
                            .extensions_mut()
                            .insert(crate::domain::provider_availability::ProbeAuthFailure);
                    }
                    return LoopControl::Return(response);
                }
            }

            if let (Some(mut response_headers), Some(mut body_bytes)) =
                (abort_response_headers, abort_body_bytes)
            {
                let enable_response_fixer_for_this_response =
                    enable_response_fixer && !has_non_identity_content_encoding(&response_headers);
                if enable_response_fixer_for_this_response {
                    response_headers.remove(header::CONTENT_LENGTH);
                    let outcome = response_fixer::process_non_stream(
                        body_bytes,
                        response_fixer_non_stream_config,
                    );
                    response_headers.insert(
                        "x-cch-response-fixer",
                        HeaderValue::from_static(outcome.header_value),
                    );
                    if let Some(setting) = outcome.special_setting {
                        response_fixer::push_special_setting(&special_settings, setting);
                    }
                    body_bytes = outcome.body;
                }

                let special_settings_json =
                    response_fixer::special_settings_json(&special_settings);
                let duration_ms = started.elapsed().as_millis();

                emit_request_event_and_enqueue_request_log(
                    RequestEndArgs::from_context(RequestEndContextArgs {
                        request_telemetry_json: abort_guard.telemetry_json(),
                        internal_source: abort_guard.internal_source(),
                        oauth_cost_source_provider_id: abort_guard.oauth_cost_source_provider_id(),
                        deps: RequestEndDeps::new(
                            &state.app,
                            &state.db,
                            &state.log_tx,
                            &state.active_requests,
                        ),
                        trace_id: trace_id.as_str(),
                        cli_key: cli_key.as_str(),
                        method: method_hint.as_str(),
                        path: forwarded_path.as_str(),
                        observe: ctx.observe,
                        query: query.as_deref(),
                        excluded_from_stats: false,
                        duration_ms,
                        attempts: attempts.as_slice(),
                        special_settings_json,
                        session_id,
                        requested_model: requested_model_for_log.clone(),
                        created_at_ms,
                        created_at,
                    })
                    .with_completion(RequestCompletion::failure_with_ttfb(
                        status.as_u16(),
                        Some(category.as_str()),
                        error_code,
                        duration_ms,
                    )),
                )
                .await;

                abort_guard.disarm();

                let mut response = build_response(
                    status,
                    &response_headers,
                    trace_id.as_str(),
                    Body::from(body_bytes),
                );
                if probe_auth_failure {
                    response
                        .extensions_mut()
                        .insert(crate::domain::provider_availability::ProbeAuthFailure);
                }
                return LoopControl::Return(response);
            }

            let special_settings_json = response_fixer::special_settings_json(&special_settings);
            let duration_ms = started.elapsed().as_millis();

            emit_request_event_and_enqueue_request_log(
                RequestEndArgs::from_context(RequestEndContextArgs {
                    request_telemetry_json: abort_guard.telemetry_json(),
                    internal_source: abort_guard.internal_source(),
                    oauth_cost_source_provider_id: abort_guard.oauth_cost_source_provider_id(),
                    deps: RequestEndDeps::new(
                        &state.app,
                        &state.db,
                        &state.log_tx,
                        &state.active_requests,
                    ),
                    trace_id: trace_id.as_str(),
                    cli_key: cli_key.as_str(),
                    method: method_hint.as_str(),
                    path: forwarded_path.as_str(),
                    observe: ctx.observe,
                    query: query.as_deref(),
                    excluded_from_stats: false,
                    duration_ms,
                    attempts: attempts.as_slice(),
                    special_settings_json,
                    session_id,
                    requested_model: requested_model_for_log,
                    created_at_ms,
                    created_at,
                })
                .with_completion(RequestCompletion::failure_with_ttfb(
                    status.as_u16(),
                    Some(category.as_str()),
                    error_code,
                    duration_ms,
                )),
            )
            .await;

            abort_guard.disarm();

            let mut response_headers = response_headers;
            strip_hop_headers(&mut response_headers);
            let should_gunzip = has_gzip_content_encoding(&response_headers);
            if should_gunzip {
                // 上游可能无视 accept-encoding: identity 返回 gzip；
                response_headers.remove(header::CONTENT_ENCODING);
                response_headers.remove(header::CONTENT_LENGTH);
            }

            let Some(resp) = resp else {
                let client_attempts = if ctx.verbose_provider_error {
                    attempts.clone()
                } else {
                    vec![]
                };
                return LoopControl::Return(error_response(
                    axum::http::StatusCode::BAD_GATEWAY,
                    trace_id.clone(),
                    GatewayErrorCode::UpstreamReadError.as_str(),
                    "failed to stream upstream error body".to_string(),
                    client_attempts,
                ));
            };
            let body = if should_gunzip {
                let upstream = GunzipStream::new(resp.bytes_stream());
                Body::from_stream(upstream)
            } else {
                Body::from_stream(resp.bytes_stream())
            };

            LoopControl::Return(build_response(
                status,
                &response_headers,
                trace_id.as_str(),
                body,
            ))
        }
    }
}

pub(super) async fn handle_reqwest_error<R: tauri::Runtime>(
    ctx: CommonCtx<'_, R>,
    provider_ctx: ProviderCtx<'_>,
    attempt_ctx: AttemptCtx<'_>,
    loop_state: LoopState<'_, R>,
    configured_transient_retries_used: &mut u32,
    err: reqwest::Error,
) -> LoopControl {
    tracing::warn!(
        trace_id = %ctx.trace_id,
        cli_key = %ctx.cli_key,
        provider_id = provider_ctx.provider_id,
        provider_name = %provider_ctx.provider_name_base,
        base_url = %provider_ctx.provider_base_url_base,
        is_connect = err.is_connect(),
        is_timeout = err.is_timeout(),
        is_request = err.is_request(),
        "reqwest upstream error: {err}"
    );
    let is_count_tokens =
        is_claude_count_tokens_request(ctx.cli_key.as_str(), ctx.forwarded_path.as_str());
    let transport_kind = classify_transport_retry_kind(&err);
    let (_, error_code) = classify_reqwest_error(&err);
    let (decision, configured_retry) = reqwest_error_decision(
        is_count_tokens,
        transport_kind,
        provider_ctx.upstream_retry_policy,
        *configured_transient_retries_used,
        attempt_ctx.retry_index,
        provider_ctx.provider_max_attempts,
    );
    let outcome = format!(
        "request_error: category={} code={} decision={} err={err}",
        ErrorCategory::SystemError.as_str(),
        error_code,
        decision.as_str(),
    );
    let reason = format!("reqwest {transport_kind:?} error");
    if configured_retry {
        *configured_transient_retries_used = configured_transient_retries_used.saturating_add(1);
    }

    if is_count_tokens {
        return record_system_failure_and_decide_no_cooldown(RecordSystemFailureArgs {
            ctx,
            provider_ctx,
            attempt_ctx,
            loop_state,
            status: None,
            error_code,
            decision,
            outcome,
            reason: reason.clone(),
            record_circuit_failure: true,
            configured_retry_backoff: None,
            timeout_secs: None,
        })
        .await;
    }

    record_system_failure_and_decide(RecordSystemFailureArgs {
        ctx,
        provider_ctx,
        attempt_ctx,
        loop_state,
        status: None,
        error_code,
        decision,
        outcome,
        reason,
        record_circuit_failure: should_record_circuit_failure(
            provider_ctx.upstream_retry_policy,
            configured_retry,
        ),
        configured_retry_backoff: configured_retry_backoff_delay(
            provider_ctx.upstream_retry_policy,
            configured_retry,
        ),
        timeout_secs: None,
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{
        error_body_scan_limit_usize, matches_codex_previous_response_id_error,
        read_response_body_for_error_scan, read_response_body_for_rule_scan,
        remove_codex_previous_response_id, reqwest_error_decision, retry_after_reset_at,
        should_record_http_circuit_failure, should_scan_codex_previous_response_id_error,
        upstream_error_decision, FailoverDecision, UpstreamErrorDecisionInput,
        MAX_ENCODED_ERROR_BODY_READ_BYTES,
    };
    use crate::gateway::proxy::ErrorCategory;
    use crate::settings::{UpstreamRetryPolicy, UpstreamTransportRetryKind};
    use axum::body::Bytes;
    use axum::http::{header, HeaderMap, HeaderValue};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn known_length_response(
        body: Vec<u8>,
    ) -> (reqwest::Response, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind test upstream");
        let addr = listener.local_addr().expect("local addr");
        let task = tokio::spawn(async move {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let mut request_buf = [0u8; 1024];
            let _ = socket.read(&mut request_buf).await;
            let headers = format!(
                "HTTP/1.1 500 Internal Server Error\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = socket.write_all(headers.as_bytes()).await;
            let _ = socket.write_all(&body).await;
        });
        let response = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{addr}/error"))
            .send()
            .await
            .expect("fetch test response");
        (response, task)
    }

    #[test]
    fn upstream_error_decision_aborts_for_count_tokens() {
        let (decision, configured_retry) = upstream_error_decision(UpstreamErrorDecisionInput {
            is_count_tokens: true,
            base_decision: FailoverDecision::RetrySameProvider,
            configured_rule_matched: true,
            policy: &UpstreamRetryPolicy::default(),
            configured_retries_used: 0,
            retry_index: 1,
            configured_max_attempts_per_provider: 5,
            base_max_attempts_per_provider: 5,
        });
        assert!(matches!(decision, FailoverDecision::Abort));
        assert!(!configured_retry);
    }

    #[test]
    fn upstream_error_decision_keeps_base_decision_before_retry_limit() {
        let (decision, configured_retry) = upstream_error_decision(UpstreamErrorDecisionInput {
            is_count_tokens: false,
            base_decision: FailoverDecision::RetrySameProvider,
            configured_rule_matched: false,
            policy: &UpstreamRetryPolicy::default(),
            configured_retries_used: 0,
            retry_index: 1,
            configured_max_attempts_per_provider: 5,
            base_max_attempts_per_provider: 5,
        });
        assert!(matches!(decision, FailoverDecision::RetrySameProvider));
        assert!(!configured_retry);
    }

    #[test]
    fn upstream_error_decision_switches_after_retry_limit() {
        let (decision, configured_retry) = upstream_error_decision(UpstreamErrorDecisionInput {
            is_count_tokens: false,
            base_decision: FailoverDecision::RetrySameProvider,
            configured_rule_matched: false,
            policy: &UpstreamRetryPolicy::default(),
            configured_retries_used: 0,
            retry_index: 5,
            configured_max_attempts_per_provider: 5,
            base_max_attempts_per_provider: 5,
        });
        assert!(matches!(decision, FailoverDecision::SwitchProvider));
        assert!(!configured_retry);
    }

    #[test]
    fn unmatched_rule_cannot_consume_configured_retry_reservation() {
        let (decision, configured_retry) = upstream_error_decision(UpstreamErrorDecisionInput {
            is_count_tokens: false,
            base_decision: FailoverDecision::RetrySameProvider,
            configured_rule_matched: false,
            policy: &UpstreamRetryPolicy::default(),
            configured_retries_used: 0,
            retry_index: 1,
            configured_max_attempts_per_provider: 2,
            base_max_attempts_per_provider: 1,
        });

        assert!(matches!(decision, FailoverDecision::SwitchProvider));
        assert!(!configured_retry);
    }

    #[test]
    fn upstream_error_decision_keeps_switch_and_abort_decisions() {
        let (switch_decision, switch_configured_retry) =
            upstream_error_decision(UpstreamErrorDecisionInput {
                is_count_tokens: false,
                base_decision: FailoverDecision::SwitchProvider,
                configured_rule_matched: false,
                policy: &UpstreamRetryPolicy::default(),
                configured_retries_used: 0,
                retry_index: 1,
                configured_max_attempts_per_provider: 5,
                base_max_attempts_per_provider: 5,
            });
        assert!(matches!(switch_decision, FailoverDecision::SwitchProvider));
        assert!(!switch_configured_retry);

        let (abort_decision, abort_configured_retry) =
            upstream_error_decision(UpstreamErrorDecisionInput {
                is_count_tokens: false,
                base_decision: FailoverDecision::Abort,
                configured_rule_matched: false,
                policy: &UpstreamRetryPolicy::default(),
                configured_retries_used: 0,
                retry_index: 1,
                configured_max_attempts_per_provider: 5,
                base_max_attempts_per_provider: 5,
            });
        assert!(matches!(abort_decision, FailoverDecision::Abort));
        assert!(!abort_configured_retry);
    }

    #[test]
    fn upstream_error_decision_retries_a_matched_configured_rule() {
        let (decision, configured_retry) = upstream_error_decision(UpstreamErrorDecisionInput {
            is_count_tokens: false,
            base_decision: FailoverDecision::SwitchProvider,
            configured_rule_matched: true,
            policy: &UpstreamRetryPolicy::default(),
            configured_retries_used: 0,
            retry_index: 1,
            configured_max_attempts_per_provider: 2,
            base_max_attempts_per_provider: 1,
        });
        assert!(matches!(decision, FailoverDecision::RetrySameProvider));
        assert!(configured_retry);
    }

    #[test]
    fn upstream_error_decision_respects_disabled_provider_override() {
        let policy = UpstreamRetryPolicy {
            enabled: false,
            ..Default::default()
        };

        let (decision, configured_retry) = upstream_error_decision(UpstreamErrorDecisionInput {
            is_count_tokens: false,
            base_decision: FailoverDecision::SwitchProvider,
            configured_rule_matched: true,
            policy: &policy,
            configured_retries_used: 0,
            retry_index: 1,
            configured_max_attempts_per_provider: 2,
            base_max_attempts_per_provider: 1,
        });

        assert!(matches!(decision, FailoverDecision::SwitchProvider));
        assert!(!configured_retry);
    }

    #[test]
    fn configured_retry_circuit_accounting_applies_to_resource_not_found() {
        let not_counted = UpstreamRetryPolicy {
            counts_toward_circuit_breaker: false,
            ..Default::default()
        };
        assert!(!should_record_http_circuit_failure(
            ErrorCategory::ResourceNotFound,
            &not_counted,
            true,
        ));

        let counted = UpstreamRetryPolicy {
            counts_toward_circuit_breaker: true,
            ..Default::default()
        };
        assert!(should_record_http_circuit_failure(
            ErrorCategory::ResourceNotFound,
            &counted,
            true,
        ));
        assert!(!should_record_http_circuit_failure(
            ErrorCategory::ResourceNotFound,
            &counted,
            false,
        ));
        assert!(should_record_http_circuit_failure(
            ErrorCategory::ProviderError,
            &not_counted,
            false,
        ));
    }

    #[tokio::test]
    async fn error_scan_body_reader_truncates_known_length_bodies() {
        let limit = error_body_scan_limit_usize();
        let payload = vec![b'x'; limit + 4096];
        let (response, server_task) = known_length_response(payload).await;

        assert_eq!(response.content_length(), Some((limit + 4096) as u64));
        let body = read_response_body_for_error_scan(response)
            .await
            .expect("read limited body");
        server_task.abort();

        assert_eq!(body.len(), limit);
        assert!(body.iter().all(|byte| *byte == b'x'));
    }

    #[tokio::test]
    async fn gzip_rule_scan_reader_bounds_encoded_input() {
        let limit = MAX_ENCODED_ERROR_BODY_READ_BYTES as usize;
        let payload = vec![b'x'; limit + 4096];
        let (response, server_task) = known_length_response(payload).await;

        let read = read_response_body_for_rule_scan(response, true, None)
            .await
            .expect("read bounded gzip input");
        server_task.abort();

        assert_eq!(read.bytes.len(), limit);
        assert!(read.truncated);
    }

    #[test]
    fn retry_after_reset_at_accepts_delta_seconds() {
        let mut headers = HeaderMap::new();
        headers.insert(header::RETRY_AFTER, HeaderValue::from_static("120"));

        assert_eq!(retry_after_reset_at(&headers, 1_000), Some(1_120));
    }

    #[test]
    fn retry_after_reset_at_accepts_http_date() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::RETRY_AFTER,
            HeaderValue::from_static("Wed, 21 Oct 2015 07:28:00 GMT"),
        );

        assert_eq!(retry_after_reset_at(&headers, 1_000), Some(1_445_412_480));
    }

    #[test]
    fn codex_previous_response_id_scan_requires_codex_400_or_404_with_previous_response_id() {
        let body = br#"{"previous_response_id":"resp_old"}"#;

        assert!(should_scan_codex_previous_response_id_error(
            "codex",
            reqwest::StatusCode::BAD_REQUEST,
            false,
            body,
        ));
        assert!(should_scan_codex_previous_response_id_error(
            "codex",
            reqwest::StatusCode::NOT_FOUND,
            false,
            body,
        ));
        assert!(should_scan_codex_previous_response_id_error(
            "grok",
            reqwest::StatusCode::BAD_REQUEST,
            false,
            body,
        ));
        assert!(!should_scan_codex_previous_response_id_error(
            "grok",
            reqwest::StatusCode::BAD_REQUEST,
            true,
            body,
        ));
        assert!(!should_scan_codex_previous_response_id_error(
            "grok",
            reqwest::StatusCode::BAD_REQUEST,
            false,
            br#"{"model":"grok-build"}"#,
        ));
        assert!(!should_scan_codex_previous_response_id_error(
            "claude",
            reqwest::StatusCode::BAD_REQUEST,
            false,
            body,
        ));
        assert!(!should_scan_codex_previous_response_id_error(
            "codex",
            reqwest::StatusCode::BAD_REQUEST,
            true,
            body,
        ));
        assert!(!should_scan_codex_previous_response_id_error(
            "codex",
            reqwest::StatusCode::INTERNAL_SERVER_ERROR,
            false,
            body,
        ));
    }

    #[test]
    fn codex_previous_response_id_error_match_is_specific_to_missing_previous_response() {
        assert!(matches_codex_previous_response_id_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"message":"No response found for previous_response_id resp_old"}}"#,
        ));
        assert!(matches_codex_previous_response_id_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"message":"No response found with id 'resp_old'","param":"previous_response_id"}}"#,
        ));
        assert!(matches_codex_previous_response_id_error(
            reqwest::StatusCode::NOT_FOUND,
            br#"Previous response id does not exist"#,
        ));
        assert!(!matches_codex_previous_response_id_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"message":"model is required"}}"#,
        ));
    }

    #[test]
    fn remove_codex_previous_response_id_keeps_other_body_fields() {
        let mut body = Bytes::from_static(
            br#"{"model":"gpt-5","previous_response_id":"resp_old","input":"hello"}"#,
        );

        assert!(remove_codex_previous_response_id(&mut body));
        let json: serde_json::Value = serde_json::from_slice(&body).expect("json body");

        assert_eq!(json.get("previous_response_id"), None);
        assert_eq!(json["model"], "gpt-5");
        assert_eq!(json["input"], "hello");
    }

    #[test]
    fn reqwest_error_decision_aborts_count_tokens_even_for_connect_errors() {
        let (decision, configured_retry) = reqwest_error_decision(
            true,
            UpstreamTransportRetryKind::Connect,
            &UpstreamRetryPolicy::default(),
            0,
            1,
            5,
        );
        assert!(matches!(decision, FailoverDecision::Abort));
        assert!(!configured_retry);
    }

    #[test]
    fn reqwest_error_decision_retries_configured_connect_errors() {
        let (decision, configured_retry) = reqwest_error_decision(
            false,
            UpstreamTransportRetryKind::Connect,
            &UpstreamRetryPolicy::default(),
            0,
            1,
            5,
        );
        assert!(matches!(decision, FailoverDecision::RetrySameProvider));
        assert!(configured_retry);
    }

    #[test]
    fn reqwest_error_decision_switches_unconfigured_transport_errors() {
        let policy = UpstreamRetryPolicy {
            transport_errors: vec![],
            ..Default::default()
        };
        let (decision, configured_retry) =
            reqwest_error_decision(false, UpstreamTransportRetryKind::Read, &policy, 0, 1, 5);
        assert!(matches!(decision, FailoverDecision::SwitchProvider));
        assert!(!configured_retry);
    }

    #[test]
    fn reqwest_error_decision_respects_disabled_transport_policy() {
        let policy = UpstreamRetryPolicy {
            enabled: false,
            ..Default::default()
        };
        let (decision, configured_retry) =
            reqwest_error_decision(false, UpstreamTransportRetryKind::Connect, &policy, 0, 1, 5);
        assert!(matches!(decision, FailoverDecision::SwitchProvider));
        assert!(!configured_retry);
    }

    #[test]
    fn reqwest_error_decision_switches_configured_transport_errors_at_limit() {
        let (decision, configured_retry) = reqwest_error_decision(
            false,
            UpstreamTransportRetryKind::Read,
            &UpstreamRetryPolicy::default(),
            0,
            5,
            5,
        );
        assert!(matches!(decision, FailoverDecision::SwitchProvider));
        assert!(!configured_retry);
    }

    #[test]
    fn upstream_compression_rejection_400_matcher_detects_encoding_and_parse_errors_only() {
        for body in [
            b"".as_slice(),
            br#"{"error":{"message":"invalid character '\\x1f' looking for beginning of value"}}"#,
            br#"{"error":{"message":"invalid character '(' looking for beginning of value"}}"#,
            br#"{"error":"Unsupported Content-Encoding: zstd"}"#,
            br#"{"detail":"JSON decode error: Expecting value"}"#,
            b"<html><body>400 Bad Request</body></html>",
        ] {
            assert!(
                super::matches_upstream_compression_rejection_400(body),
                "expected match for {:?}",
                String::from_utf8_lossy(body)
            );
        }

        for body in [
            br#"{"error":{"code":"context_length_exceeded","message":"Your input exceeds the context window"}}"#.as_slice(),
            br#"{"error":{"type":"invalid_request_error","message":"The model `foo` does not exist"}}"#,
            br#"{"error":{"type":"invalid_request_error","message":"Invalid signature in thinking block"}}"#,
            br#"{"error":{"message":"previous_response_id not found"}}"#,
        ] {
            assert!(
                !super::matches_upstream_compression_rejection_400(body),
                "unexpected match for {:?}",
                String::from_utf8_lossy(body)
            );
        }
    }
}
