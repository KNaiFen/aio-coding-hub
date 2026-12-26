//! Usage: Handle successful event-stream upstream responses inside `failover_loop::run`.

use super::attempt_executor::RetryLoopState;
use super::provider_iterator::PreparedProvider;
use super::upstream_retry_policy::{
    configured_retry_backoff_delay, should_record_circuit_failure, transient_failure_decision,
    RetryPolicyMatch,
};
use super::*;
use crate::domain::provider_oauth_limits::{self, QuotaFailure};
use crate::gateway::proxy::gemini_oauth;
use crate::gateway::proxy::protocol_bridge;
use crate::gateway::proxy::provider_router;
use crate::gateway::proxy::status_override;
use crate::gateway::proxy::telemetry::{meter_response, FirstChunkPhaseHook};
use crate::gateway::proxy::upstream_client_error_rules;
use futures_core::Stream;
use std::pin::Pin;
use std::time::{Duration, Instant};

const MAX_STREAM_INTERNAL_ERROR_GUARD_BYTES: usize = 1024 * 1024;

type DecodedEventStream =
    Pin<Box<dyn Stream<Item = Result<Bytes, reqwest::Error>> + Send + 'static>>;

fn decode_event_stream<S>(upstream: S, gzip: bool) -> DecodedEventStream
where
    S: Stream<Item = Result<Bytes, reqwest::Error>> + Send + Unpin + 'static,
{
    if gzip {
        Box::pin(GunzipStream::new(upstream))
    } else {
        Box::pin(upstream)
    }
}

fn prepend_and_decode_event_stream(
    first_chunk: Option<Bytes>,
    upstream: DecodedEventStream,
    gzip: bool,
) -> DecodedEventStream {
    decode_event_stream(FirstChunkStream::new(first_chunk, upstream), gzip)
}

async fn next_event_stream_chunk(
    stream: &mut DecodedEventStream,
) -> Result<Option<Bytes>, reqwest::Error> {
    std::future::poll_fn(|cx| stream.as_mut().poll_next(cx))
        .await
        .transpose()
}

fn resolve_requested_model_for_log(
    requested_model: Option<String>,
    fallback_model: Option<&str>,
    cli_key: &str,
    body_bytes: &[u8],
) -> Option<String> {
    fallback_model
        .map(str::to_string)
        .or(requested_model)
        .or_else(|| {
            if body_bytes.is_empty() {
                None
            } else {
                usage::parse_model_from_json_or_sse_bytes(cli_key, body_bytes)
            }
        })
}

fn stream_transport_decision(
    kind: crate::settings::UpstreamTransportRetryKind,
    policy: &crate::settings::UpstreamRetryPolicy,
    configured_retries_used: u32,
    retry_index: u32,
    max_attempts_per_provider: u32,
) -> (FailoverDecision, bool) {
    transient_failure_decision(
        false,
        RetryPolicyMatch::Transport(kind),
        policy,
        configured_retries_used,
        retry_index,
        max_attempts_per_provider,
    )
}

#[derive(Clone, Copy)]
struct EffectiveStreamIdleTimeout {
    duration: Option<Duration>,
    #[cfg(test)]
    seconds: Option<u32>,
    source: &'static str,
}

fn resolve_effective_stream_idle_timeout(
    provider_seconds: Option<u32>,
    global_timeout: Option<Duration>,
    provider_override_allowed: bool,
) -> EffectiveStreamIdleTimeout {
    if let Some(seconds) = provider_seconds
        .filter(|seconds| *seconds > 0)
        .filter(|_| provider_override_allowed)
    {
        return EffectiveStreamIdleTimeout {
            duration: Some(Duration::from_secs(seconds as u64)),
            #[cfg(test)]
            seconds: Some(seconds),
            source: "provider",
        };
    }

    EffectiveStreamIdleTimeout {
        duration: global_timeout,
        #[cfg(test)]
        seconds: global_timeout.map(|timeout| timeout.as_secs().min(u64::from(u32::MAX)) as u32),
        source: "global",
    }
}

fn is_codex_responses_event_stream_path(cli_key: &str, path: &str) -> bool {
    cli_key == "codex"
        && matches!(
            path.trim_end_matches('/'),
            "/v1/responses" | "/responses" | "/v1/codex/responses"
        )
}

fn is_native_codex_responses_event_stream_path(
    cli_key: &str,
    path: &str,
    active_bridge_type: Option<&str>,
    provider_bridged: bool,
) -> bool {
    active_bridge_type.is_none()
        && !provider_bridged
        && is_codex_responses_event_stream_path(cli_key, path)
}

fn is_completion_sse_frame(event_name: &str, data: &serde_json::Value) -> bool {
    matches!(event_name, "response.completed")
        || data.get("type").and_then(serde_json::Value::as_str) == Some("response.completed")
        || data
            .get("status")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|status| matches!(status, "done" | "completed" | "success"))
        || data
            .get("response")
            .and_then(|response| response.get("status"))
            .and_then(serde_json::Value::as_str)
            .is_some_and(|status| matches!(status, "done" | "completed" | "success"))
}

enum BufferedStreamPrefixDecision {
    NeedMore,
    StartStreaming {
        guard_cap_reached: bool,
    },
    ProviderFailure {
        error_code: &'static str,
        evidence: Option<usage::StreamInternalErrorEvidence>,
    },
    FinalizeAsEmptyBody(&'static str),
}

#[derive(Default)]
struct BufferedStreamPrefixState {
    cursor: usize,
    reasoning_output_started_at: Option<Instant>,
    visible_output_started_at: Option<Instant>,
    any_output_seen: bool,
    first_output_satisfied_at: Option<tokio::time::Instant>,
    output_delta_started_at: Option<Instant>,
    output_delta_last_seen_at: Option<Instant>,
    output_delta_event_count: u64,
    completion_seen: bool,
    response_semantics: usage::SseResponseSemantics,
}

impl BufferedStreamPrefixState {
    fn commit_wait_remaining(
        &self,
        guard: Duration,
        reasoning_buffer: Duration,
        buffer_until_complete: bool,
    ) -> Option<Duration> {
        if buffer_until_complete {
            return None;
        }
        if let Some(started) = self.visible_output_started_at {
            return Some(guard.saturating_sub(started.elapsed()));
        }
        self.reasoning_output_started_at.map(|started| {
            if reasoning_buffer.is_zero() {
                guard.saturating_sub(started.elapsed())
            } else {
                reasoning_buffer.saturating_sub(started.elapsed())
            }
        })
    }

    fn should_commit_now(
        &self,
        guard: Duration,
        reasoning_buffer: Duration,
        buffer_until_complete: bool,
    ) -> bool {
        self.commit_wait_remaining(guard, reasoning_buffer, buffer_until_complete)
            .is_some_and(|remaining| remaining.is_zero())
    }

    fn output_timing_ms(&self, attempt_started: Instant) -> (Option<u128>, Option<u128>) {
        (
            self.output_delta_started_at.map(|started| {
                started
                    .saturating_duration_since(attempt_started)
                    .as_millis()
            }),
            self.output_delta_last_seen_at.map(|last_seen| {
                last_seen
                    .saturating_duration_since(attempt_started)
                    .as_millis()
            }),
        )
    }
}

struct BufferedStreamPrefixConfig<'a> {
    cli_key: &'a str,
    upstream_protocol_key: &'a str,
    path: &'a str,
    status: u16,
    active_bridge_type: Option<&'a str>,
    provider_bridged: bool,
    retry_policy: &'a crate::settings::UpstreamRetryPolicy,
    guard: Duration,
    buffer_event_stream_until_complete: bool,
    reasoning_buffer: Duration,
}

fn is_protocol_completion_sse_frame(
    protocol_key: &str,
    event_name: &str,
    data: &serde_json::Value,
) -> bool {
    match protocol_key {
        "openai_responses" | "codex" | "grok" => is_completion_sse_frame(event_name, data),
        "anthropic_messages" | "claude" => {
            event_name == "message_stop" || data["type"] == "message_stop"
        }
        "openai_chat" => data["choices"].as_array().is_some_and(|choices| {
            choices.iter().any(|choice| {
                choice
                    .get("finish_reason")
                    .and_then(serde_json::Value::as_str)
                    .is_some_and(|value| !value.trim().is_empty())
            })
        }),
        "gemini_generate_content" | "gemini" => data.get("response").unwrap_or(data)["candidates"]
            .as_array()
            .is_some_and(|items| {
                items.iter().any(|candidate| {
                    candidate
                        .get("finishReason")
                        .and_then(serde_json::Value::as_str)
                        .is_some_and(|value| !value.trim().is_empty())
                })
            }),
        _ => false,
    }
}

fn inspect_single_sse_frame(
    config: &BufferedStreamPrefixConfig<'_>,
    state: &mut BufferedStreamPrefixState,
    frame: &str,
) -> Option<BufferedStreamPrefixDecision> {
    if crate::gateway::proxy::sse::sse_frame_has_done_data(frame) {
        if matches!(
            config.upstream_protocol_key,
            "openai_chat" | "openai_responses" | "codex" | "grok"
        ) {
            state.completion_seen = true;
        }
        return None;
    }
    let (event_name, data) = crate::gateway::proxy::sse::parse_sse_frame(frame)?;
    let observed_at = Instant::now();
    state
        .response_semantics
        .observe_prefix_frame(config.upstream_protocol_key, &event_name, &data);
    if usage::has_stream_output_delta(config.upstream_protocol_key, &data) {
        state.output_delta_started_at.get_or_insert(observed_at);
        state.output_delta_last_seen_at = Some(observed_at);
        state.output_delta_event_count = state.output_delta_event_count.saturating_add(1);
    }
    let native_codex = is_native_codex_responses_event_stream_path(
        config.cli_key,
        config.path,
        config.active_bridge_type,
        config.provider_bridged,
    );
    if native_codex
        && state.first_output_satisfied_at.is_none()
        && (is_protocol_completion_sse_frame(config.upstream_protocol_key, &event_name, &data)
            || has_codex_first_output(&data))
    {
        state.first_output_satisfied_at = Some(tokio::time::Instant::now());
    }
    if let Some(evidence) = usage::classify_stream_internal_error(
        config.upstream_protocol_key,
        &event_name,
        &data,
        config.retry_policy.enabled && config.retry_policy.stream_internal_errors.enabled,
        &config.retry_policy.stream_internal_errors.retry_keywords,
        &config
            .retry_policy
            .stream_internal_errors
            .non_retry_keywords,
        "buffered_before_commit",
    ) {
        if native_codex {
            state
                .first_output_satisfied_at
                .get_or_insert_with(tokio::time::Instant::now);
        }
        if evidence.is_retryable() {
            return Some(BufferedStreamPrefixDecision::ProviderFailure {
                error_code: GatewayErrorCode::Fake200.as_str(),
                evidence: Some(evidence),
            });
        }
        if native_codex || config.buffer_event_stream_until_complete || state.any_output_seen {
            return Some(BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false,
            });
        }
        return Some(BufferedStreamPrefixDecision::FinalizeAsEmptyBody(
            GatewayErrorCode::Fake200.as_str(),
        ));
    }
    match usage::classify_stream_prefix_output(config.upstream_protocol_key, &data) {
        usage::StreamPrefixOutputKind::Visible => {
            state.any_output_seen = true;
            state.visible_output_started_at.get_or_insert(observed_at);
        }
        usage::StreamPrefixOutputKind::ReasoningOnly => {
            state.any_output_seen = true;
            state.reasoning_output_started_at.get_or_insert(observed_at);
        }
        usage::StreamPrefixOutputKind::None => {}
    }
    state.completion_seen |=
        is_protocol_completion_sse_frame(config.upstream_protocol_key, &event_name, &data);
    None
}

fn inspect_buffered_event_stream_prefix(
    config: &BufferedStreamPrefixConfig<'_>,
    state: &mut BufferedStreamPrefixState,
    raw: &[u8],
) -> BufferedStreamPrefixDecision {
    let inspect_empty_success = is_native_codex_responses_event_stream_path(
        config.cli_key,
        config.path,
        config.active_bridge_type,
        config.provider_bridged,
    );
    let buffer_cap = if config.buffer_event_stream_until_complete {
        crate::gateway::proxy::INTERNAL_BUFFERED_SSE_WIRE_LIMIT_BYTES
    } else {
        MAX_STREAM_INTERNAL_ERROR_GUARD_BYTES
    };
    let buffer_cap_reached = raw.len() >= buffer_cap;
    if buffer_cap_reached {
        return BufferedStreamPrefixDecision::StartStreaming {
            guard_cap_reached: true,
        };
    }

    while let Some(relative_end) =
        crate::gateway::proxy::sse::find_sse_event_end(&raw[state.cursor..])
    {
        let event_end = state.cursor + relative_end;
        let frame = match std::str::from_utf8(&raw[state.cursor..event_end]) {
            Ok(frame) => frame,
            Err(_) => {
                return BufferedStreamPrefixDecision::StartStreaming {
                    guard_cap_reached: false,
                }
            }
        };
        state.cursor = event_end;

        if let Some(decision) = inspect_single_sse_frame(config, state, frame) {
            return decision;
        }
    }

    if state.completion_seen {
        if inspect_empty_success {
            let mut tracker = usage::SseUsageTracker::new(config.cli_key);
            tracker.ingest_chunk(raw);
            let usage = tracker.finalize();
            if tracker.is_empty_success(config.path, config.status, usage.as_ref()) {
                return BufferedStreamPrefixDecision::ProviderFailure {
                    error_code: GatewayErrorCode::EmptyResponse.as_str(),
                    evidence: None,
                };
            }
        }
        return BufferedStreamPrefixDecision::StartStreaming {
            guard_cap_reached: false,
        };
    }

    if state.should_commit_now(
        config.guard,
        config.reasoning_buffer,
        config.buffer_event_stream_until_complete,
    ) {
        return BufferedStreamPrefixDecision::StartStreaming {
            guard_cap_reached: false,
        };
    }

    BufferedStreamPrefixDecision::NeedMore
}

fn inspect_buffered_event_stream_eof(
    config: &BufferedStreamPrefixConfig<'_>,
    state: &mut BufferedStreamPrefixState,
    raw: &[u8],
) -> BufferedStreamPrefixDecision {
    if raw.len() > state.cursor {
        let tail = &raw[state.cursor..];
        let Ok(frame) = std::str::from_utf8(tail) else {
            return BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false,
            };
        };
        state.cursor = raw.len();
        if let Some(decision) = inspect_single_sse_frame(config, state, frame) {
            return decision;
        }
    }
    if is_native_codex_responses_event_stream_path(
        config.cli_key,
        config.path,
        config.active_bridge_type,
        config.provider_bridged,
    ) && state.completion_seen
    {
        let mut tracker = usage::SseUsageTracker::new(config.cli_key);
        tracker.ingest_chunk(raw);
        let usage = tracker.finalize();
        if tracker.is_empty_success(config.path, config.status, usage.as_ref()) {
            return BufferedStreamPrefixDecision::ProviderFailure {
                error_code: GatewayErrorCode::EmptyResponse.as_str(),
                evidence: None,
            };
        }
    }
    BufferedStreamPrefixDecision::StartStreaming {
        guard_cap_reached: false,
    }
}

#[allow(clippy::too_many_arguments)]
async fn record_buffered_provider_failure<R: tauri::Runtime>(
    ctx: CommonCtx<'_, R>,
    provider_ctx: ProviderCtx<'_>,
    attempt_ctx: AttemptCtx<'_>,
    loop_state: LoopState<'_, R>,
    status: StatusCode,
    raw: &[u8],
    error_code: &'static str,
    mut evidence: Option<usage::StreamInternalErrorEvidence>,
    retry_state: &mut RetryLoopState,
) -> LoopControl {
    crate::gateway::model_route_mapping::observe_model_route_from_bytes(
        crate::gateway::model_route_mapping::ModelRouteBytesInput {
            cli_key: ctx.cli_key.as_str(),
            requested_model: provider_ctx
                .active_requested_model
                .or(ctx.requested_model.as_deref()),
            response_bytes: if attempt_ctx.has_custom_headers {
                &[]
            } else {
                raw
            },
            special_settings: ctx.special_settings,
            provider_id: provider_ctx.provider_id,
            provider_name: provider_ctx.provider_name_base.as_str(),
        },
    );

    if attempt_ctx.has_custom_headers {
        if let Some(evidence) = evidence.as_mut() {
            evidence.redact_diagnostics();
        }
    }
    let retry_policy = provider_ctx.upstream_retry_policy;
    let provider_max_attempts = provider_ctx.provider_max_attempts;
    let CommonCtx {
        state,
        trace_id,
        cli_key,
        provider_health_neutral,
        provider_cooldown_secs,
        upstream_first_byte_timeout_secs,
        ..
    } = ctx;
    let ProviderCtx {
        provider_id,
        provider_name_base,
        provider_base_url_base,
        provider_index,
        provider_bridged,
        session_reuse,
        active_requested_model,
        ..
    } = provider_ctx;
    let AttemptCtx {
        retry_index,
        attempt_started_ms,
        attempt_started,
        circuit_before,
        ..
    } = attempt_ctx;
    let LoopState {
        attempts,
        failed_provider_ids,
        last_outcome,
        circuit_snapshot,
        ..
    } = loop_state;

    let category = ErrorCategory::ProviderError;
    let (mut decision, configured_retry) = if evidence
        .as_ref()
        .is_some_and(usage::StreamInternalErrorEvidence::is_retryable)
    {
        transient_failure_decision(
            false,
            RetryPolicyMatch::StreamInternalError,
            retry_policy,
            retry_state.configured_transient_retries_used,
            retry_index,
            provider_max_attempts,
        )
    } else {
        (FailoverDecision::SwitchProvider, false)
    };
    if configured_retry {
        retry_state.configured_transient_retries_used = retry_state
            .configured_transient_retries_used
            .saturating_add(1);
    }
    let effective_status =
        status_override::effective_status(Some(status.as_u16()), Some(error_code));
    let now_unix = now_unix_seconds() as i64;
    let quota_exhausted = error_code == GatewayErrorCode::Fake200.as_str()
        && upstream_client_error_rules::match_quota_exhausted(raw);
    let quota_failure = if error_code == GatewayErrorCode::Fake200.as_str()
        && ctx.telemetry.oauth_cost_source_provider_id().is_some()
    {
        provider_oauth_limits::classify_quota_sse(cli_key, raw)
    } else {
        QuotaFailure::Unknown
    };
    let oauth_quota_exhausted = quota_failure == QuotaFailure::SubscriptionExhausted;
    let record_circuit_failure = should_record_circuit_failure(retry_policy, configured_retry);

    provider_oauth_limits::record_response_failure(
        &state.app,
        &state.db,
        ctx.telemetry.oauth_quota_version(),
        quota_failure,
        None,
    );
    let change = if oauth_quota_exhausted {
        None
    } else if record_circuit_failure {
        Some(provider_router::record_failure_and_emit_transition(
            provider_router::RecordCircuitArgs::from_state(
                state,
                trace_id.as_str(),
                cli_key.as_str(),
                provider_id,
                provider_name_base.as_str(),
                provider_base_url_base.as_str(),
                now_unix,
            )
            .with_trigger(Some(error_code), Some(upstream_first_byte_timeout_secs))
            .with_provider_health_neutral(provider_health_neutral),
        ))
    } else {
        None
    };
    if let Some(change) = &change {
        *circuit_snapshot = change.after.clone();
        if matches!(decision, FailoverDecision::RetrySameProvider)
            && matches!(
                change.after.state,
                crate::circuit_breaker::CircuitState::Open
            )
        {
            decision = FailoverDecision::SwitchProvider;
        }
    }

    if !oauth_quota_exhausted
        && provider_cooldown_secs > 0
        && matches!(
            decision,
            FailoverDecision::SwitchProvider | FailoverDecision::Abort
        )
    {
        *circuit_snapshot = provider_router::trigger_cooldown(
            state.circuit.as_ref(),
            provider_id,
            now_unix,
            provider_cooldown_secs,
            provider_health_neutral,
        );
    }

    let (circuit_state_after, circuit_failure_count, circuit_failure_threshold) =
        if let Some(change) = &change {
            (
                Some(change.after.state.as_str()),
                Some(change.after.failure_count),
                Some(change.after.failure_threshold),
            )
        } else if oauth_quota_exhausted {
            (None, None, None)
        } else {
            (
                None,
                Some(circuit_before.failure_count),
                Some(circuit_before.failure_threshold),
            )
        };
    let circuit_state_before = Some(
        change
            .as_ref()
            .map(|change| change.before.state.as_str())
            .unwrap_or(circuit_before.state.as_str()),
    );
    let outcome = if error_code == GatewayErrorCode::Fake200.as_str() {
        format!(
            "stream_internal_error: category={} code={} decision={}",
            category.as_str(),
            error_code,
            decision.as_str()
        )
    } else {
        format!(
            "empty_response: category={} code={} decision={}",
            category.as_str(),
            error_code,
            decision.as_str()
        )
    };
    if let Some(evidence) = evidence.as_mut() {
        evidence.set_disposition(match decision {
            FailoverDecision::RetrySameProvider => "retry_same_provider",
            FailoverDecision::SwitchProvider => "switch_provider",
            FailoverDecision::Abort => "retry_exhausted",
        });
    }

    attempts.push(FailoverAttempt {
        provider_id,
        provider_name: provider_name_base.clone(),
        base_url: provider_base_url_base.clone(),
        outcome: outcome.clone(),
        upstream_sent: true,
        status: effective_status,
        provider_index: Some(provider_index),
        retry_index: Some(retry_index),
        session_reuse,
        provider_bridged: Some(provider_bridged),
        error_category: Some(category.as_str()),
        error_code: Some(error_code),
        decision: Some(decision.as_str()),
        reason: Some(buffered_provider_failure_reason(
            error_code,
            quota_exhausted,
        )),
        selection_method: dc::selection_method(provider_index, retry_index, session_reuse),
        reason_code: Some(category.reason_code()),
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
        stream_internal_error: evidence,
        requested_upstream_model: active_requested_model.map(str::to_string),
    });

    emit_attempt_event_and_log(
        ctx,
        provider_ctx,
        attempt_ctx,
        outcome,
        effective_status,
        AttemptCircuitFields {
            state_before: circuit_state_before,
            state_after: circuit_state_after,
            failure_count: circuit_failure_count,
            failure_threshold: circuit_failure_threshold,
        },
    )
    .await;

    *last_outcome = Some(AttemptOutcome::new(category.as_str(), error_code));
    if matches!(decision, FailoverDecision::RetrySameProvider) {
        if let Some(delay) = configured_retry_backoff_delay(retry_policy, configured_retry) {
            tokio::time::sleep(delay).await;
        }
        LoopControl::ContinueRetry
    } else {
        if matches!(decision, FailoverDecision::SwitchProvider) {
            failed_provider_ids.insert(provider_id);
        }
        LoopControl::BreakRetry
    }
}

#[allow(clippy::too_many_arguments)]
async fn finalize_buffered_stream_error_response<R: tauri::Runtime>(
    ctx: CommonCtx<'_, R>,
    provider_ctx: ProviderCtx<'_>,
    attempt_ctx: AttemptCtx<'_>,
    loop_state: LoopState<'_, R>,
    status: StatusCode,
    mut response_headers: HeaderMap,
    raw: &[u8],
    initial_first_byte_ms: Option<u128>,
    error_code: &'static str,
) -> LoopControl {
    let common = CommonCtxOwned::from(ctx);
    let provider_ctx_owned = ProviderCtxOwned::from(provider_ctx);
    let AttemptCtx {
        retry_index,
        attempt_started_ms,
        attempt_started,
        circuit_before,
        ..
    } = attempt_ctx;
    let LoopState {
        attempts,
        last_outcome,
        circuit_snapshot,
        abort_guard,
        ..
    } = loop_state;
    let provider_id = provider_ctx_owned.provider_id;
    let provider_index = provider_ctx_owned.provider_index;
    let session_reuse = provider_ctx_owned.session_reuse;
    let outcome = "success".to_string();

    attempts.push(FailoverAttempt {
        provider_id,
        provider_name: provider_ctx_owned.provider_name_base.clone(),
        base_url: provider_ctx_owned.provider_base_url_base.clone(),
        outcome: outcome.clone(),
        upstream_sent: true,
        status: Some(status.as_u16()),
        provider_index: Some(provider_index),
        retry_index: Some(retry_index),
        session_reuse,
        error_category: None,
        error_code: None,
        decision: Some("success"),
        reason: None,
        selection_method: dc::selection_method(provider_index, retry_index, session_reuse),
        reason_code: Some(dc::success_reason_code(provider_index, retry_index)),
        attempt_started_ms: Some(attempt_started_ms),
        connect_wait_ms: attempt_ctx.send_timing.connect_wait_ms.map(u128::from),
        upload_ms: attempt_ctx.send_timing.upload_ms.map(u128::from),
        response_headers_ms: attempt_ctx.send_timing.response_headers_ms.map(u128::from),
        upstream_request_id: attempt_ctx.upstream_request_id.map(str::to_owned),
        attempt_duration_ms: Some(attempt_started.elapsed().as_millis()),
        circuit_state_before: Some(circuit_before.state.as_str()),
        circuit_state_after: None,
        circuit_failure_count: Some(circuit_before.failure_count),
        circuit_failure_threshold: Some(circuit_before.failure_threshold),
        circuit_recover_at_unix: None,
        circuit_trigger_error_code: None,
        provider_bridged: Some(provider_ctx_owned.provider_bridged),
        timeout_secs: None,
        stream_internal_error: None,
        requested_upstream_model: provider_ctx_owned.active_requested_model.clone(),
    });

    emit_attempt_event_and_log_with_circuit_before(
        ctx,
        provider_ctx,
        attempt_ctx,
        outcome,
        Some(status.as_u16()),
    )
    .await;

    codex_service_tier::append_result_if_detected(
        common.cli_key.as_str(),
        common.introspection_body.as_slice(),
        None,
        &common.special_settings,
    );

    let requested_model_for_log = resolve_requested_model_for_log(
        common.requested_model.clone(),
        provider_ctx_owned.active_requested_model.as_deref(),
        common.cli_key.as_str(),
        if attempt_ctx.has_custom_headers {
            &[]
        } else {
            raw
        },
    );
    crate::gateway::model_route_mapping::observe_model_route_from_bytes(
        crate::gateway::model_route_mapping::ModelRouteBytesInput {
            cli_key: common.cli_key.as_str(),
            requested_model: provider_ctx_owned
                .active_requested_model
                .as_deref()
                .or(common.requested_model.as_deref()),
            response_bytes: if attempt_ctx.has_custom_headers {
                &[]
            } else {
                raw
            },
            special_settings: &common.special_settings,
            provider_id,
            provider_name: provider_ctx_owned.provider_name_base.as_str(),
        },
    );

    let now_unix = now_unix_seconds() as i64;
    let change = provider_router::record_failure_and_emit_transition(
        provider_router::RecordCircuitArgs::from_state(
            common.state,
            common.trace_id.as_str(),
            common.cli_key.as_str(),
            provider_id,
            provider_ctx_owned.provider_name_base.as_str(),
            provider_ctx_owned.provider_base_url_base.as_str(),
            now_unix,
        )
        .with_trigger(
            Some(error_code),
            Some(common.upstream_first_byte_timeout_secs),
        )
        .with_provider_health_neutral(common.provider_health_neutral),
    );
    *circuit_snapshot = change.after.clone();
    if common.provider_cooldown_secs > 0 {
        *circuit_snapshot = provider_router::trigger_cooldown(
            common.state.circuit.as_ref(),
            provider_id,
            now_unix,
            common.provider_cooldown_secs,
            common.provider_health_neutral,
        );
    }
    if let Some(last) = attempts.last_mut() {
        last.outcome = format!("stream_error: code={error_code}");
        last.error_category = Some(ErrorCategory::ProviderError.as_str());
        last.error_code = Some(error_code);
        last.attempt_duration_ms = Some(attempt_started.elapsed().as_millis());
        last.circuit_state_after = Some(circuit_snapshot.state.as_str());
        last.circuit_failure_count = Some(circuit_snapshot.failure_count);
        last.circuit_failure_threshold = Some(circuit_snapshot.failure_threshold);
    }

    *last_outcome = Some(AttemptOutcome::new(
        ErrorCategory::ProviderError.as_str(),
        error_code,
    ));
    let duration_ms = common.started.elapsed().as_millis();
    emit_request_event_and_enqueue_request_log(
        RequestEndArgs::from_context(RequestEndContextArgs {
            request_telemetry_json: abort_guard.telemetry_json(),
            internal_source: abort_guard.internal_source(),
            oauth_cost_source_provider_id: abort_guard.oauth_cost_source_provider_id(),
            deps: RequestEndDeps::new(
                &common.state.app,
                &common.state.db,
                &common.state.log_tx,
                &common.state.active_requests,
            ),
            trace_id: common.trace_id.as_str(),
            cli_key: common.cli_key.as_str(),
            method: common.method_hint.as_str(),
            path: common.forwarded_path.as_str(),
            observe: common.observe,
            query: common.query.as_deref(),
            excluded_from_stats: false,
            duration_ms,
            attempts: attempts.as_slice(),
            special_settings_json: response_fixer::special_settings_json(&common.special_settings),
            session_id: common.session_id.clone(),
            requested_model: requested_model_for_log,
            created_at_ms: common.created_at_ms,
            created_at: common.created_at,
        })
        .with_completion(RequestCompletion::failure_with_visible_ttfb(
            status.as_u16(),
            Some(ErrorCategory::ProviderError.as_str()),
            error_code,
            initial_first_byte_ms,
            Some(duration_ms),
        )),
    )
    .await;

    response_headers.remove(header::CONTENT_LENGTH);
    response_headers.remove(header::CONTENT_ENCODING);
    let mut builder = Response::builder().status(status);
    for (k, v) in response_headers.iter() {
        builder = builder.header(k, v);
    }
    builder = builder.header("x-trace-id", common.trace_id.as_str());
    abort_guard.disarm();
    LoopControl::Return(match builder.body(Body::from(Bytes::new())) {
        Ok(response) => response,
        Err(_) => {
            let mut fallback = (
                StatusCode::INTERNAL_SERVER_ERROR,
                GatewayErrorCode::ResponseBuildError.as_str(),
            )
                .into_response();
            fallback.headers_mut().insert(
                "x-trace-id",
                HeaderValue::from_str(common.trace_id.as_str())
                    .unwrap_or(HeaderValue::from_static("unknown")),
            );
            fallback
        }
    })
}

fn buffered_provider_failure_reason(error_code: &str, quota_exhausted: bool) -> String {
    if error_code == GatewayErrorCode::Fake200.as_str() {
        if quota_exhausted {
            "successful HTTP status with quota exhausted SSE error event".to_string()
        } else {
            "successful HTTP status with SSE error event".to_string()
        }
    } else {
        "successful Codex Responses stream completed with no meaningful output and output_tokens=0"
            .to_string()
    }
}

async fn record_first_output_timeout<R: tauri::Runtime>(
    ctx: CommonCtx<'_, R>,
    provider_ctx: ProviderCtx<'_>,
    attempt_ctx: AttemptCtx<'_>,
    loop_state: LoopState<'_, R>,
    status: StatusCode,
    deadline: FirstOutputDeadline,
    retry_state: &mut RetryLoopState,
) -> LoopControl {
    let policy = provider_ctx.upstream_retry_policy;
    let (decision, configured_retry) = stream_transport_decision(
        crate::settings::UpstreamTransportRetryKind::Timeout,
        policy,
        retry_state.configured_transient_retries_used,
        attempt_ctx.retry_index,
        provider_ctx.provider_max_attempts,
    );
    if configured_retry {
        retry_state.configured_transient_retries_used = retry_state
            .configured_transient_retries_used
            .saturating_add(1);
    }
    response_fixer::push_special_setting(ctx.special_settings, deadline.setting("before_commit"));
    let error_code = GatewayErrorCode::UpstreamTimeout.as_str();
    let timeout_secs = deadline.budget.as_secs().min(u64::from(u32::MAX)) as u32;
    record_system_failure_and_decide(RecordSystemFailureArgs {
        ctx,
        provider_ctx,
        attempt_ctx,
        loop_state,
        status: Some(status.as_u16()),
        error_code,
        decision,
        outcome: format!(
            "stream_first_output_timeout: code={error_code} decision={}",
            decision.as_str()
        ),
        reason: "stream_first_output_timeout: no meaningful output before deadline".to_string(),
        record_circuit_failure: should_record_circuit_failure(policy, configured_retry),
        configured_retry_backoff: configured_retry_backoff_delay(policy, configured_retry),
        timeout_secs: Some(timeout_secs),
    })
    .await
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn handle_success_event_stream<R>(
    ctx: CommonCtx<'_, R>,
    provider_ctx: ProviderCtx<'_>,
    attempt_ctx: AttemptCtx<'_>,
    _prepared: PreparedProvider,
    loop_state: LoopState<'_, R>,
    retry_state: &mut RetryLoopState,
    resp: reqwest::Response,
    status: StatusCode,
    mut response_headers: HeaderMap,
    first_chunk_phase: Option<FirstChunkPhaseHook>,
    response_headers_at: tokio::time::Instant,
) -> LoopControl
where
    R: tauri::Runtime,
    R::Handle: Unpin,
{
    let common = CommonCtxOwned::from(ctx);
    let provider_ctx_owned = ProviderCtxOwned::from(provider_ctx);

    let upstream_first_byte_timeout_secs = common.upstream_first_byte_timeout_secs;
    let upstream_first_byte_timeout = common.upstream_first_byte_timeout;
    let effective_stream_idle_timeout = resolve_effective_stream_idle_timeout(
        provider_ctx_owned.stream_idle_timeout_seconds,
        common.upstream_stream_idle_timeout,
        !common.internal_timeout_override,
    );
    let upstream_stream_idle_timeout = effective_stream_idle_timeout.duration;
    let enable_response_fixer = common.enable_response_fixer;
    let response_fixer_stream_config = common.response_fixer_stream_config;
    let provider_max_attempts = provider_ctx_owned.provider_max_attempts;

    let provider_id = provider_ctx_owned.provider_id;
    let provider_index = provider_ctx_owned.provider_index;
    let session_reuse = provider_ctx_owned.session_reuse;

    let AttemptCtx {
        retry_index,
        attempt_started_ms,
        attempt_started,
        circuit_before,
        gemini_oauth_response_mode,
        cx2cc_active,
        active_bridge_type,
        responses_cache_namespace,
        responses_cache_input,
        anthropic_stream_requested: _,
        ..
    } = attempt_ctx;
    let selection_method = dc::selection_method(provider_index, retry_index, session_reuse);
    let reason_code = dc::success_reason_code(provider_index, retry_index);

    let LoopState {
        attempts,
        failed_provider_ids,
        last_outcome,
        active_requested_model,
        circuit_snapshot,
        abort_guard,
    } = loop_state;

    if is_event_stream(&response_headers) {
        strip_hop_headers(&mut response_headers);
        let native_codex_responses = is_native_codex_responses_event_stream_path(
            common.cli_key.as_str(),
            common.forwarded_path.as_str(),
            active_bridge_type,
            provider_ctx_owned.provider_bridged,
        );
        let mut first_output = upstream_stream_idle_timeout
            .filter(|budget| native_codex_responses && !budget.is_zero())
            .map(|budget| {
                FirstOutputDeadline::new(
                    response_headers_at,
                    budget,
                    effective_stream_idle_timeout.source,
                )
            });
        let rewrite_codex_responses_overload_errors =
            common.enable_codex_responses_overload_error_rewrite && native_codex_responses;
        if rewrite_codex_responses_overload_errors {
            response_headers.remove(header::CONTENT_LENGTH);
        }
        tracing::info!(
            trace_id = %common.trace_id,
            provider_id,
            cx2cc_active,
            "handling successful upstream event-stream response"
        );
        if cx2cc_active {
            emit_gateway_log(
                &common.state.app,
                "info",
                "CX2CC_SUCCESS_EVENT_STREAM",
                format!(
                    "[CX2CC] handling successful upstream event-stream response trace_id={} provider_id={}",
                    common.trace_id, provider_id
                ),
            );
        }

        let should_gunzip = has_gzip_content_encoding(&response_headers);
        if should_gunzip {
            // Decode once: before the native Codex guard, or later for legacy SSE paths.
            response_headers.remove(header::CONTENT_ENCODING);
            response_headers.remove(header::CONTENT_LENGTH);
        }
        let decode_gzip_before_guard = should_gunzip;
        let mut upstream = decode_event_stream(
            meter_response(
                resp,
                common.telemetry.response_counter(),
                true,
                first_chunk_phase,
            ),
            decode_gzip_before_guard,
        );

        enum FirstChunkProbe {
            Skipped,
            Ok(Option<Bytes>, Option<u128>),
            ReadError(reqwest::Error),
            Timeout,
        }

        let first_byte_deadline = upstream_first_byte_timeout
            .map(|total| tokio::time::Instant::from_std(attempt_started) + total);
        let first_output_owns_probe = first_byte_deadline
            .and_then(|byte| first_output.filter(|output| output.deadline < byte));
        let probe_deadline = first_output_owns_probe
            .map(|output| output.deadline)
            .or(first_byte_deadline);
        let probe_result = match probe_deadline {
            Some(deadline) if tokio::time::Instant::now() < deadline => Some(
                tokio::time::timeout_at(deadline, next_event_stream_chunk(&mut upstream)).await,
            ),
            _ => None,
        };
        if let Some(output) = first_output_owns_probe.filter(|output| output.expired()) {
            drop(upstream);
            return record_first_output_timeout(
                ctx,
                provider_ctx,
                attempt_ctx,
                LoopState {
                    attempts,
                    failed_provider_ids,
                    last_outcome,
                    active_requested_model,
                    circuit_snapshot,
                    abort_guard,
                },
                status,
                output,
                retry_state,
            )
            .await;
        }
        let probe = match probe_result {
            Some(Ok(Ok(Some(chunk)))) => {
                FirstChunkProbe::Ok(Some(chunk), Some(attempt_started.elapsed().as_millis()))
            }
            Some(Ok(Ok(None))) => FirstChunkProbe::Ok(None, None),
            Some(Ok(Err(err))) => FirstChunkProbe::ReadError(err),
            Some(Err(_)) => FirstChunkProbe::Timeout,
            None if probe_deadline.is_some() => FirstChunkProbe::Timeout,
            None => FirstChunkProbe::Skipped,
        };
        let probe_is_empty_event_stream = matches!(probe, FirstChunkProbe::Ok(None, None));

        let mut first_chunk: Option<Bytes> = None;
        let mut initial_first_byte_ms: Option<u128> = None;

        match probe {
            FirstChunkProbe::Ok(chunk, ttfb_ms) => {
                first_chunk = chunk;
                initial_first_byte_ms = ttfb_ms;
            }
            FirstChunkProbe::ReadError(err) => {
                let error_code = GatewayErrorCode::StreamError.as_str();
                let (decision, configured_retry) = stream_transport_decision(
                    crate::settings::UpstreamTransportRetryKind::Read,
                    &provider_ctx_owned.upstream_retry_policy,
                    retry_state.configured_transient_retries_used,
                    retry_index,
                    provider_max_attempts,
                );
                if configured_retry {
                    retry_state.configured_transient_retries_used = retry_state
                        .configured_transient_retries_used
                        .saturating_add(1);
                }

                let outcome = format!(
                    "stream_first_chunk_error: category={} code={} decision={} timeout_secs={}",
                    ErrorCategory::SystemError.as_str(),
                    error_code,
                    decision.as_str(),
                    upstream_first_byte_timeout_secs,
                );

                return record_system_failure_and_decide(RecordSystemFailureArgs {
                    ctx,
                    provider_ctx,
                    attempt_ctx,
                    loop_state: LoopState {
                        attempts,
                        failed_provider_ids,
                        last_outcome,
                        active_requested_model,
                        circuit_snapshot,
                        abort_guard,
                    },
                    status: Some(status.as_u16()),
                    error_code,
                    decision,
                    outcome,
                    reason: if attempt_ctx.has_custom_headers {
                        "first chunk read error (event-stream)".to_string()
                    } else {
                        format!("first chunk read error (event-stream): {err}")
                    },
                    record_circuit_failure: should_record_circuit_failure(
                        &provider_ctx_owned.upstream_retry_policy,
                        configured_retry,
                    ),
                    configured_retry_backoff: configured_retry_backoff_delay(
                        &provider_ctx_owned.upstream_retry_policy,
                        configured_retry,
                    ),
                    timeout_secs: Some(upstream_first_byte_timeout_secs),
                })
                .await;
            }
            FirstChunkProbe::Timeout => {
                let error_code = GatewayErrorCode::UpstreamTimeout.as_str();
                let (decision, configured_retry) = stream_transport_decision(
                    crate::settings::UpstreamTransportRetryKind::Timeout,
                    &provider_ctx_owned.upstream_retry_policy,
                    retry_state.configured_transient_retries_used,
                    retry_index,
                    provider_max_attempts,
                );
                if configured_retry {
                    retry_state.configured_transient_retries_used = retry_state
                        .configured_transient_retries_used
                        .saturating_add(1);
                }

                let outcome = format!(
                    "stream_first_byte_timeout: category={} code={} decision={} timeout_secs={}",
                    ErrorCategory::SystemError.as_str(),
                    error_code,
                    decision.as_str(),
                    upstream_first_byte_timeout_secs,
                );

                return record_system_failure_and_decide(RecordSystemFailureArgs {
                    ctx,
                    provider_ctx,
                    attempt_ctx,
                    loop_state: LoopState {
                        attempts,
                        failed_provider_ids,
                        last_outcome,
                        active_requested_model,
                        circuit_snapshot,
                        abort_guard,
                    },
                    status: Some(status.as_u16()),
                    error_code,
                    decision,
                    outcome,
                    reason: "first byte timeout (event-stream)".to_string(),
                    record_circuit_failure: should_record_circuit_failure(
                        &provider_ctx_owned.upstream_retry_policy,
                        configured_retry,
                    ),
                    configured_retry_backoff: configured_retry_backoff_delay(
                        &provider_ctx_owned.upstream_retry_policy,
                        configured_retry,
                    ),
                    timeout_secs: Some(upstream_first_byte_timeout_secs),
                })
                .await;
            }
            FirstChunkProbe::Skipped => {}
        }

        if upstream_first_byte_timeout.is_some()
            && first_chunk.is_none()
            && initial_first_byte_ms.is_none()
            && probe_is_empty_event_stream
        {
            let error_code = GatewayErrorCode::StreamError.as_str();
            let (decision, configured_retry) = stream_transport_decision(
                crate::settings::UpstreamTransportRetryKind::Read,
                &provider_ctx_owned.upstream_retry_policy,
                retry_state.configured_transient_retries_used,
                retry_index,
                provider_max_attempts,
            );
            if configured_retry {
                retry_state.configured_transient_retries_used = retry_state
                    .configured_transient_retries_used
                    .saturating_add(1);
            }

            let outcome = format!(
                "stream_first_chunk_eof: category={} code={} decision={} timeout_secs={}",
                ErrorCategory::SystemError.as_str(),
                error_code,
                decision.as_str(),
                upstream_first_byte_timeout_secs,
            );

            return record_system_failure_and_decide(RecordSystemFailureArgs {
                ctx,
                provider_ctx,
                attempt_ctx,
                loop_state: LoopState {
                    attempts,
                    failed_provider_ids,
                    last_outcome,
                    active_requested_model,
                    circuit_snapshot,
                    abort_guard,
                },
                status: Some(status.as_u16()),
                error_code,
                decision,
                outcome,
                reason: "upstream returned empty event-stream".to_string(),
                record_circuit_failure: should_record_circuit_failure(
                    &provider_ctx_owned.upstream_retry_policy,
                    configured_retry,
                ),
                configured_retry_backoff: configured_retry_backoff_delay(
                    &provider_ctx_owned.upstream_retry_policy,
                    configured_retry,
                ),
                timeout_secs: Some(upstream_first_byte_timeout_secs),
            })
            .await;
        }

        let upstream_protocol_key = match active_bridge_type.and_then(protocol_bridge::get_bridge) {
            Some(bridge) => bridge.outbound.protocol(),
            None if common
                .forwarded_path
                .trim_end_matches('/')
                .ends_with("/chat/completions") =>
            {
                "openai_chat"
            }
            None => common.cli_key.as_str(),
        };
        let mut buffered_prefix = first_chunk
            .take()
            .map(|chunk| chunk.to_vec())
            .unwrap_or_default();
        let mut prefix_state = BufferedStreamPrefixState::default();
        let prefix_config = BufferedStreamPrefixConfig {
            cli_key: common.cli_key.as_str(),
            upstream_protocol_key,
            path: common.forwarded_path.as_str(),
            status: status.as_u16(),
            active_bridge_type,
            provider_bridged: provider_ctx_owned.provider_bridged,
            retry_policy: &provider_ctx_owned.upstream_retry_policy,
            guard: common.stream_internal_error_guard,
            buffer_event_stream_until_complete: common.buffer_event_stream_until_complete,
            reasoning_buffer: common.stream_internal_error_reasoning_buffer,
        };
        let expired_first_output = loop {
            if let Some(output) = first_output.filter(|output| output.expired()) {
                break Some(output);
            }
            let decision = inspect_buffered_event_stream_prefix(
                &prefix_config,
                &mut prefix_state,
                buffered_prefix.as_slice(),
            );
            if let Some(output) = first_output {
                if prefix_state
                    .first_output_satisfied_at
                    .is_some_and(|observed| observed < output.deadline)
                {
                    first_output = None;
                } else if output.expired() {
                    break Some(output);
                }
            }
            common
                .telemetry
                .set_response_semantics(prefix_state.response_semantics.observed());
            match decision {
                BufferedStreamPrefixDecision::ProviderFailure {
                    error_code,
                    evidence,
                } => {
                    return record_buffered_provider_failure(
                        ctx,
                        provider_ctx,
                        attempt_ctx,
                        LoopState {
                            attempts,
                            failed_provider_ids,
                            last_outcome,
                            active_requested_model,
                            circuit_snapshot,
                            abort_guard,
                        },
                        status,
                        buffered_prefix.as_slice(),
                        error_code,
                        evidence,
                        retry_state,
                    )
                    .await;
                }
                BufferedStreamPrefixDecision::StartStreaming { guard_cap_reached } => {
                    if guard_cap_reached {
                        let buffer_cap = if common.buffer_event_stream_until_complete {
                            crate::gateway::proxy::INTERNAL_BUFFERED_SSE_WIRE_LIMIT_BYTES
                        } else {
                            MAX_STREAM_INTERNAL_ERROR_GUARD_BYTES
                        };
                        tracing::warn!(
                            trace_id = %common.trace_id,
                            provider_id,
                            buffered_bytes = buffered_prefix.len(),
                            cap_bytes = buffer_cap,
                            "stream-internal-error guard reached its buffer cap; committing response"
                        );
                        response_fixer::push_special_setting(
                            &common.special_settings,
                            serde_json::json!({
                                "type": "stream_internal_error_guard",
                                "reason": "buffer_cap_reached",
                                "buffered_bytes": buffered_prefix.len(),
                                "cap_bytes": buffer_cap,
                            }),
                        );
                    }
                    first_chunk =
                        (!buffered_prefix.is_empty()).then(|| Bytes::from(buffered_prefix));
                    break None;
                }
                BufferedStreamPrefixDecision::FinalizeAsEmptyBody(error_code) => {
                    return finalize_buffered_stream_error_response(
                        ctx,
                        provider_ctx,
                        attempt_ctx,
                        LoopState {
                            attempts,
                            failed_provider_ids,
                            last_outcome,
                            active_requested_model,
                            circuit_snapshot,
                            abort_guard,
                        },
                        status,
                        response_headers,
                        buffered_prefix.as_slice(),
                        initial_first_byte_ms,
                        error_code,
                    )
                    .await;
                }
                BufferedStreamPrefixDecision::NeedMore => {}
            }

            let guard_remaining = if common.buffer_event_stream_until_complete {
                None
            } else {
                prefix_state.commit_wait_remaining(
                    common.stream_internal_error_guard,
                    common.stream_internal_error_reasoning_buffer,
                    false,
                )
            };
            let wait = match (upstream_stream_idle_timeout, guard_remaining) {
                (Some(idle), Some(guard)) => Some((idle.min(guard), guard <= idle)),
                (Some(idle), None) => Some((idle, false)),
                (None, Some(guard)) => Some((guard, true)),
                (None, None) => None,
            };
            let chunk_result = match (first_output, wait) {
                (Some(output), _) => {
                    // The fixed deadline comes before a fresh idle window.
                    match tokio::time::timeout_at(
                        output.deadline,
                        next_event_stream_chunk(&mut upstream),
                    )
                    .await
                    {
                        Ok(result) if !output.expired() => result,
                        _ => break Some(output),
                    }
                }
                (None, Some((wait, guard_timeout))) => {
                    match tokio::time::timeout(wait, next_event_stream_chunk(&mut upstream)).await {
                        Ok(result) => result,
                        Err(_) if guard_timeout => {
                            first_chunk =
                                (!buffered_prefix.is_empty()).then(|| Bytes::from(buffered_prefix));
                            break None;
                        }
                        Err(_) => {
                            let error_code = GatewayErrorCode::UpstreamTimeout.as_str();
                            let (decision, configured_retry) = stream_transport_decision(
                                crate::settings::UpstreamTransportRetryKind::Timeout,
                                &provider_ctx_owned.upstream_retry_policy,
                                retry_state.configured_transient_retries_used,
                                retry_index,
                                provider_max_attempts,
                            );
                            if configured_retry {
                                retry_state.configured_transient_retries_used = retry_state
                                    .configured_transient_retries_used
                                    .saturating_add(1);
                            }
                            let timeout_secs = upstream_stream_idle_timeout
                                .map(|value| value.as_secs().min(u64::from(u32::MAX)) as u32);
                            let outcome = format!(
                                "stream_prefix_idle_timeout: category={} code={} decision={} timeout_secs={}",
                                ErrorCategory::SystemError.as_str(),
                                error_code,
                                decision.as_str(),
                                timeout_secs.unwrap_or_default(),
                            );

                            return record_system_failure_and_decide(RecordSystemFailureArgs {
                                ctx,
                                provider_ctx,
                                attempt_ctx,
                                loop_state: LoopState {
                                    attempts,
                                    failed_provider_ids,
                                    last_outcome,
                                    active_requested_model,
                                    circuit_snapshot,
                                    abort_guard,
                                },
                                status: Some(status.as_u16()),
                                error_code,
                                decision,
                                outcome,
                                reason: "event-stream idle timeout while inspecting prefix"
                                    .to_string(),
                                record_circuit_failure: should_record_circuit_failure(
                                    &provider_ctx_owned.upstream_retry_policy,
                                    configured_retry,
                                ),
                                configured_retry_backoff: configured_retry_backoff_delay(
                                    &provider_ctx_owned.upstream_retry_policy,
                                    configured_retry,
                                ),
                                timeout_secs,
                            })
                            .await;
                        }
                    }
                }
                (None, None) => next_event_stream_chunk(&mut upstream).await,
            };

            let next_chunk = match chunk_result {
                Ok(chunk) => chunk,
                Err(err) => {
                    let error_code = GatewayErrorCode::StreamError.as_str();
                    let (decision, configured_retry) = stream_transport_decision(
                        crate::settings::UpstreamTransportRetryKind::Read,
                        &provider_ctx_owned.upstream_retry_policy,
                        retry_state.configured_transient_retries_used,
                        retry_index,
                        provider_max_attempts,
                    );
                    if configured_retry {
                        retry_state.configured_transient_retries_used = retry_state
                            .configured_transient_retries_used
                            .saturating_add(1);
                    }
                    let outcome = format!(
                        "stream_prefix_read_error: category={} code={} decision={}",
                        ErrorCategory::SystemError.as_str(),
                        error_code,
                        decision.as_str(),
                    );

                    return record_system_failure_and_decide(RecordSystemFailureArgs {
                        ctx,
                        provider_ctx,
                        attempt_ctx,
                        loop_state: LoopState {
                            attempts,
                            failed_provider_ids,
                            last_outcome,
                            active_requested_model,
                            circuit_snapshot,
                            abort_guard,
                        },
                        status: Some(status.as_u16()),
                        error_code,
                        decision,
                        outcome,
                        reason: if attempt_ctx.has_custom_headers {
                            "failed to inspect event-stream prefix".to_string()
                        } else {
                            format!("failed to inspect event-stream prefix: {err}")
                        },
                        record_circuit_failure: should_record_circuit_failure(
                            &provider_ctx_owned.upstream_retry_policy,
                            configured_retry,
                        ),
                        configured_retry_backoff: configured_retry_backoff_delay(
                            &provider_ctx_owned.upstream_retry_policy,
                            configured_retry,
                        ),
                        timeout_secs: None,
                    })
                    .await;
                }
            };

            let Some(chunk) = next_chunk else {
                match inspect_buffered_event_stream_eof(
                    &prefix_config,
                    &mut prefix_state,
                    &buffered_prefix,
                ) {
                    BufferedStreamPrefixDecision::ProviderFailure {
                        error_code,
                        evidence,
                    } => {
                        return record_buffered_provider_failure(
                            ctx,
                            provider_ctx,
                            attempt_ctx,
                            LoopState {
                                attempts,
                                failed_provider_ids,
                                last_outcome,
                                active_requested_model,
                                circuit_snapshot,
                                abort_guard,
                            },
                            status,
                            buffered_prefix.as_slice(),
                            error_code,
                            evidence,
                            retry_state,
                        )
                        .await;
                    }
                    BufferedStreamPrefixDecision::FinalizeAsEmptyBody(error_code) => {
                        return finalize_buffered_stream_error_response(
                            ctx,
                            provider_ctx,
                            attempt_ctx,
                            LoopState {
                                attempts,
                                failed_provider_ids,
                                last_outcome,
                                active_requested_model,
                                circuit_snapshot,
                                abort_guard,
                            },
                            status,
                            response_headers,
                            buffered_prefix.as_slice(),
                            initial_first_byte_ms,
                            error_code,
                        )
                        .await;
                    }
                    _ => {}
                }
                first_chunk = (!buffered_prefix.is_empty()).then(|| Bytes::from(buffered_prefix));
                break None;
            };
            if initial_first_byte_ms.is_none() {
                initial_first_byte_ms = Some(attempt_started.elapsed().as_millis());
            }
            let buffer_cap = if common.buffer_event_stream_until_complete {
                crate::gateway::proxy::INTERNAL_BUFFERED_SSE_WIRE_LIMIT_BYTES
            } else {
                MAX_STREAM_INTERNAL_ERROR_GUARD_BYTES
            };
            if buffered_prefix.len().saturating_add(chunk.len()) >= buffer_cap {
                buffered_prefix.extend_from_slice(chunk.as_ref());
                response_fixer::push_special_setting(
                    &common.special_settings,
                    serde_json::json!({
                        "type": "stream_internal_error_guard",
                        "reason": "buffer_cap_reached",
                        "buffered_bytes": buffered_prefix.len(),
                        "cap_bytes": buffer_cap,
                    }),
                );
                first_chunk = (!buffered_prefix.is_empty()).then(|| Bytes::from(buffered_prefix));
                break None;
            }
            buffered_prefix.extend_from_slice(chunk.as_ref());
        };
        if let Some(output) = expired_first_output {
            drop(upstream);
            return record_first_output_timeout(
                ctx,
                provider_ctx,
                attempt_ctx,
                LoopState {
                    attempts,
                    failed_provider_ids,
                    last_outcome,
                    active_requested_model,
                    circuit_snapshot,
                    abort_guard,
                },
                status,
                output,
                retry_state,
            )
            .await;
        }

        let outcome = "success".to_string();

        attempts.push(FailoverAttempt {
            provider_id,
            provider_name: provider_ctx_owned.provider_name_base.clone(),
            base_url: provider_ctx_owned.provider_base_url_base.clone(),
            outcome: outcome.clone(),
            upstream_sent: true,
            status: Some(status.as_u16()),
            provider_index: Some(provider_index),
            retry_index: Some(retry_index),
            session_reuse,
            error_category: None,
            error_code: None,
            decision: Some("success"),
            reason: None,
            selection_method,
            reason_code: Some(reason_code),
            attempt_started_ms: Some(attempt_started_ms),
            connect_wait_ms: attempt_ctx.send_timing.connect_wait_ms.map(u128::from),
            upload_ms: attempt_ctx.send_timing.upload_ms.map(u128::from),
            response_headers_ms: attempt_ctx.send_timing.response_headers_ms.map(u128::from),
            upstream_request_id: attempt_ctx.upstream_request_id.map(str::to_owned),
            attempt_duration_ms: Some(attempt_started.elapsed().as_millis()),
            circuit_state_before: Some(circuit_before.state.as_str()),
            circuit_state_after: None,
            circuit_failure_count: Some(circuit_before.failure_count),
            circuit_failure_threshold: Some(circuit_before.failure_threshold),
            circuit_recover_at_unix: None,
            circuit_trigger_error_code: None,
            provider_bridged: Some(provider_ctx_owned.provider_bridged),
            timeout_secs: None,
            stream_internal_error: None,
            requested_upstream_model: provider_ctx_owned.active_requested_model.clone(),
        });

        emit_attempt_event_and_log_with_circuit_before(
            ctx,
            provider_ctx,
            attempt_ctx,
            outcome,
            Some(status.as_u16()),
        )
        .await;

        codex_service_tier::append_result_if_detected(
            common.cli_key.as_str(),
            common.introspection_body.as_slice(),
            None,
            &common.special_settings,
        );

        let (buffered_output_started_ms, buffered_output_last_seen_ms) =
            prefix_state.output_timing_ms(attempt_started);
        let upstream_output_timing = UpstreamOutputTiming::from_buffered_prefix(
            buffered_output_started_ms,
            buffered_output_last_seen_ms,
        );
        let buffered_output_event_count = prefix_state.output_delta_event_count;

        let mut ctx = build_stream_finalize_ctx(
            &common,
            &provider_ctx_owned,
            attempts.as_slice(),
            status.as_u16(),
            attempt_ctx,
            true,
        );
        ctx.first_output_deadline = first_output;
        ctx.upstream_output_timing = upstream_output_timing.clone();

        let enable_response_fixer_for_this_response =
            enable_response_fixer && !has_non_identity_content_encoding(&response_headers);

        if enable_response_fixer_for_this_response {
            response_headers.remove(header::CONTENT_LENGTH);
            response_headers.insert(
                "x-cch-response-fixer",
                HeaderValue::from_static("processed"),
            );
        }

        let use_sse_relay = is_codex_responses_event_stream_path(
            common.cli_key.as_str(),
            common.forwarded_path.as_str(),
        );
        let upstream_route_tracker = ctx.upstream_route_tracker.clone();
        let observed_upstream_model = ctx.observed_upstream_model.clone();
        let observed_upstream_conflicting_model = ctx.observed_upstream_conflicting_model.clone();
        let observed_upstream_reasoning_effort = ctx.observed_upstream_reasoning_effort.clone();
        let active_requested_model_for_bridge = provider_ctx_owned
            .active_requested_model
            .clone()
            .or_else(|| common.requested_model.clone());
        let upstream = prepend_and_decode_event_stream(
            first_chunk,
            upstream,
            should_gunzip && !decode_gzip_before_guard,
        );
        let upstream = spawn_upstream_output_timing_stream(
            upstream,
            upstream_protocol_key,
            upstream_output_timing,
            attempt_started,
            buffered_output_event_count,
            common.telemetry.response_counter(),
        );

        let upstream =
            gemini_oauth::GeminiOAuthSseStream::new(upstream, gemini_oauth_response_mode);
        let upstream = UpstreamModelObserverStream::new(
            upstream,
            upstream_route_tracker,
            observed_upstream_model,
            observed_upstream_conflicting_model,
            observed_upstream_reasoning_effort,
        );
        let upstream = protocol_bridge::stream::BridgeStream::for_bridge_type_with_cache(
            upstream,
            active_bridge_type,
            active_requested_model_for_bridge,
            common.cx2cc_settings.clone(),
            responses_cache_namespace.map(str::to_string),
            responses_cache_input.map(<[_]>::to_vec),
        );
        let body = if enable_response_fixer_for_this_response {
            let upstream = response_fixer::ResponseFixerStream::new(
                upstream,
                response_fixer_stream_config,
                common.special_settings.clone(),
            );
            if use_sse_relay {
                spawn_usage_sse_relay_body(
                    upstream,
                    ctx,
                    upstream_stream_idle_timeout,
                    initial_first_byte_ms,
                    rewrite_codex_responses_overload_errors,
                )
            } else {
                let stream = UsageSseTeeStream::new(
                    upstream,
                    ctx,
                    upstream_stream_idle_timeout,
                    initial_first_byte_ms,
                );
                Body::from_stream(stream)
            }
        } else if use_sse_relay {
            spawn_usage_sse_relay_body(
                upstream,
                ctx,
                upstream_stream_idle_timeout,
                initial_first_byte_ms,
                rewrite_codex_responses_overload_errors,
            )
        } else {
            let stream = UsageSseTeeStream::new(
                upstream,
                ctx,
                upstream_stream_idle_timeout,
                initial_first_byte_ms,
            );
            Body::from_stream(stream)
        };

        let mut builder = Response::builder().status(status);
        for (k, v) in response_headers.iter() {
            builder = builder.header(k, v);
        }
        builder = builder.header("x-trace-id", common.trace_id.as_str());

        abort_guard.disarm();
        return LoopControl::Return(match builder.body(body) {
            Ok(r) => r,
            Err(_) => {
                let mut fallback = (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    GatewayErrorCode::ResponseBuildError.as_str(),
                )
                    .into_response();
                fallback.headers_mut().insert(
                    "x-trace-id",
                    HeaderValue::from_str(common.trace_id.as_str())
                        .unwrap_or(HeaderValue::from_static("unknown")),
                );
                fallback
            }
        });
    }

    unreachable!("expected event-stream response")
}

#[cfg(test)]
mod tests {
    use super::{
        inspect_buffered_event_stream_eof, inspect_buffered_event_stream_prefix,
        is_native_codex_responses_event_stream_path, resolve_effective_stream_idle_timeout,
        resolve_requested_model_for_log, BufferedStreamPrefixConfig, BufferedStreamPrefixDecision,
        BufferedStreamPrefixState, MAX_STREAM_INTERNAL_ERROR_GUARD_BYTES,
    };
    use std::time::Duration;

    fn native_prefix_config(
        retry_policy: &crate::settings::UpstreamRetryPolicy,
        guard: Duration,
    ) -> BufferedStreamPrefixConfig<'_> {
        BufferedStreamPrefixConfig {
            cli_key: "codex",
            upstream_protocol_key: "codex",
            path: "/v1/responses",
            status: 200,
            active_bridge_type: None,
            provider_bridged: false,
            retry_policy,
            guard,
            buffer_event_stream_until_complete: false,
            reasoning_buffer: Duration::ZERO,
        }
    }

    fn protocol_prefix_config<'a>(
        cli_key: &'a str,
        protocol: &'a str,
        retry_policy: &'a crate::settings::UpstreamRetryPolicy,
        buffer_until_complete: bool,
        reasoning_buffer: Duration,
    ) -> BufferedStreamPrefixConfig<'a> {
        BufferedStreamPrefixConfig {
            cli_key,
            upstream_protocol_key: protocol,
            path: "/v1/messages",
            status: 200,
            active_bridge_type: None,
            provider_bridged: false,
            retry_policy,
            guard: Duration::from_secs(60),
            buffer_event_stream_until_complete: buffer_until_complete,
            reasoning_buffer,
        }
    }

    #[test]
    fn resolve_requested_model_for_log_prefers_fallback_model() {
        let raw = concat!(
            "event: response.created\n",
            "data: {\"response\":{\"id\":\"resp_123\",\"model\":\"gpt-5.4-mini\",\"status\":\"in_progress\",\"output\":[]}}\n\n"
        );

        let requested_model = resolve_requested_model_for_log(
            Some("gpt-5.5".to_string()),
            Some("gpt-5.4"),
            "codex",
            raw.as_bytes(),
        );

        assert_eq!(requested_model.as_deref(), Some("gpt-5.4"));
    }

    #[test]
    fn resolve_requested_model_for_log_falls_back_to_sse_payload_model() {
        let raw = concat!(
            "event: response.created\n",
            "data: {\"response\":{\"id\":\"resp_123\",\"model\":\"gpt-5.4-mini\",\"status\":\"in_progress\",\"output\":[]}}\n\n"
        );

        let requested_model = resolve_requested_model_for_log(None, None, "codex", raw.as_bytes());

        assert_eq!(requested_model.as_deref(), Some("gpt-5.4-mini"));
    }

    #[test]
    fn effective_stream_idle_timeout_uses_one_policy_for_execution_and_diagnostics() {
        let provider_override =
            resolve_effective_stream_idle_timeout(Some(90), Some(Duration::from_secs(300)), true);
        assert_eq!(provider_override.duration, Some(Duration::from_secs(90)));
        assert_eq!(provider_override.seconds, Some(90));
        assert_eq!(provider_override.source, "provider");

        let provider_zero_inherits_global =
            resolve_effective_stream_idle_timeout(Some(0), Some(Duration::from_secs(300)), true);
        assert_eq!(
            provider_zero_inherits_global.duration,
            Some(Duration::from_secs(300))
        );
        assert_eq!(provider_zero_inherits_global.seconds, Some(300));
        assert_eq!(provider_zero_inherits_global.source, "global");

        let internal_budget =
            resolve_effective_stream_idle_timeout(Some(90), Some(Duration::from_secs(120)), false);
        assert_eq!(internal_budget.duration, Some(Duration::from_secs(120)));
        assert_eq!(internal_budget.seconds, Some(120));
        assert_eq!(internal_budget.source, "global");

        let disabled_global = resolve_effective_stream_idle_timeout(None, None, true);
        assert_eq!(disabled_global.duration, None);
        assert_eq!(disabled_global.seconds, None);
        assert_eq!(disabled_global.source, "global");
    }

    #[test]
    fn empty_response_detection_is_native_codex_only_and_error_detection_is_protocol_wide() {
        assert!(is_native_codex_responses_event_stream_path(
            "codex",
            "/v1/responses",
            None,
            false,
        ));
        assert!(is_native_codex_responses_event_stream_path(
            "codex",
            "/responses",
            None,
            false,
        ));
        assert!(is_native_codex_responses_event_stream_path(
            "codex",
            "/v1/codex/responses",
            None,
            false,
        ));
        assert!(!is_native_codex_responses_event_stream_path(
            "claude",
            "/v1/responses",
            None,
            false,
        ));
        assert!(!is_native_codex_responses_event_stream_path(
            "codex",
            "/v1/chat/completions",
            None,
            false,
        ));
        assert!(!is_native_codex_responses_event_stream_path(
            "codex",
            "/v1/responses",
            Some("cx2cc"),
            false,
        ));
        assert!(!is_native_codex_responses_event_stream_path(
            "codex",
            "/v1/responses",
            None,
            true,
        ));
    }

    #[test]
    fn buffered_native_stream_retries_capacity_before_commit() {
        let raw = concat!(
            "event: response.created\n",
            "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\"}}\n\n",
            "event: response.in_progress\n",
            "data: {\"type\":\"response.in_progress\",\"response\":{\"id\":\"resp_1\"}}\n\n",
            "event: response.incomplete\n",
            "data: {\"type\":\"response.incomplete\",\"response\":{\"status\":\"incomplete\",",
            "\"incomplete_details\":{\"reason\":\"max_output_tokens\"},",
            "\"output\":[{\"type\":\"function_call\"}],",
            "\"error\":{\"message\":\"Selected model is at capacity\"}}}\n\n"
        )
        .as_bytes();
        let mut state = BufferedStreamPrefixState::default();
        let decision = inspect_buffered_event_stream_prefix(
            &native_prefix_config(
                &crate::settings::UpstreamRetryPolicy::default(),
                Duration::from_millis(500),
            ),
            &mut state,
            raw,
        );

        match decision {
            BufferedStreamPrefixDecision::ProviderFailure {
                error_code,
                evidence: Some(evidence),
            } => {
                assert_eq!(error_code, "GW_FAKE_200");
                assert_eq!(evidence.classification, "retryable");
                assert_eq!(
                    evidence.matched_keyword.as_deref(),
                    Some("selected model is at capacity")
                );
            }
            _ => panic!("capacity terminal event should be retried before commit"),
        }
        assert_eq!(
            state.response_semantics.observed().stop_reason.as_deref(),
            Some("max_output_tokens")
        );
        assert_eq!(state.response_semantics.observed().tool_call_count, Some(1));
    }

    #[test]
    fn buffered_native_stream_forwards_nonretry_and_unknown_terminal_errors() {
        for message in ["content policy rejected", "unrecognized terminal failure"] {
            let raw = format!(
                "event: response.failed\ndata: {{\"error\":{{\"message\":{message:?}}}}}\n\n"
            );
            let mut state = BufferedStreamPrefixState::default();
            assert!(matches!(
                inspect_buffered_event_stream_prefix(
                    &native_prefix_config(
                        &crate::settings::UpstreamRetryPolicy::default(),
                        Duration::from_millis(500),
                    ),
                    &mut state,
                    raw.as_bytes(),
                ),
                BufferedStreamPrefixDecision::StartStreaming {
                    guard_cap_reached: false
                }
            ));
        }

        let mut disabled_policy = crate::settings::UpstreamRetryPolicy::default();
        disabled_policy.stream_internal_errors.enabled = false;
        let mut disabled_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &native_prefix_config(&disabled_policy, Duration::from_millis(500)),
                &mut disabled_state,
                b"event: response.failed\ndata: {\"error\":{\"message\":\"Selected model is at capacity\"}}\n\n",
            ),
            BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false
            }
        ));
    }

    #[test]
    fn buffered_native_stream_does_not_promote_legacy_broad_terminal_signals() {
        let raw = concat!(
            "event: response.output_text.delta\n",
            "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n",
            "event: response.custom.error\n",
            "data: {\"type\":\"response.custom.error\",\"status\":\"failed\",\"error\":{\"message\":\"Selected model is at capacity\"}}\n\n",
            "event: response.completed\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n"
        );
        let mut state = BufferedStreamPrefixState::default();

        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &native_prefix_config(
                    &crate::settings::UpstreamRetryPolicy::default(),
                    Duration::from_millis(500),
                ),
                &mut state,
                raw.as_bytes(),
            ),
            BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false
            }
        ));
    }

    #[test]
    fn buffered_native_stream_commits_completed_output_without_waiting_for_guard() {
        let raw = concat!(
            "event: response.completed\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"done\"}]}]}}\n\n"
        );
        let mut state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &native_prefix_config(
                    &crate::settings::UpstreamRetryPolicy::default(),
                    Duration::from_secs(5),
                ),
                &mut state,
                raw.as_bytes(),
            ),
            BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false
            }
        ));
    }

    #[test]
    fn custom_tool_progress_ends_first_output_wait_and_starts_visible_guard() {
        let mut state = BufferedStreamPrefixState::default();
        let policy = crate::settings::UpstreamRetryPolicy::default();
        let config = native_prefix_config(&policy, Duration::from_secs(30));
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &config,
                &mut state,
                b"data: {\"type\":\"response.custom_tool_call_input.delta\",\"delta\":\"patch\"}\n\n",
            ),
            BufferedStreamPrefixDecision::NeedMore
        ));
        assert!(state.first_output_satisfied_at.is_some());
        assert!(state.visible_output_started_at.is_some());
    }

    #[test]
    fn protocol_metadata_waits_for_output_and_protocol_errors_retry_before_commit() {
        let mut policy = crate::settings::UpstreamRetryPolicy::default();
        policy.stream_internal_errors.retry_keywords =
            vec!["overloaded_error".to_string(), "503".to_string()];

        let mut claude_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &protocol_prefix_config(
                    "claude",
                    "anthropic_messages",
                    &policy,
                    false,
                    Duration::ZERO,
                ),
                &mut claude_state,
                b"event: message_start\ndata: {\"type\":\"message_start\"}\n\nevent: ping\ndata: {\"type\":\"ping\"}\n\n",
            ),
            BufferedStreamPrefixDecision::NeedMore
        ));

        let mut error_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &protocol_prefix_config(
                    "claude",
                    "anthropic_messages",
                    &policy,
                    false,
                    Duration::ZERO,
                ),
                &mut error_state,
                b"event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"overloaded_error\"}}\n\n",
            ),
            BufferedStreamPrefixDecision::ProviderFailure { .. }
        ));

        let mut non_retryable_claude_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &protocol_prefix_config(
                    "claude",
                    "anthropic_messages",
                    &policy,
                    false,
                    Duration::ZERO,
                ),
                &mut non_retryable_claude_state,
                b"event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"bad\"}}\n\n",
            ),
            BufferedStreamPrefixDecision::FinalizeAsEmptyBody("GW_FAKE_200")
        ));

        let mut after_output_claude_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &protocol_prefix_config(
                    "claude",
                    "anthropic_messages",
                    &policy,
                    false,
                    Duration::ZERO,
                ),
                &mut after_output_claude_state,
                concat!(
                    "event: content_block_delta\n",
                    "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"hi\"}}\n\n",
                    "event: error\n",
                    "data: {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"bad\"}}\n\n",
                )
                .as_bytes(),
            ),
            BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false
            }
        ));

        let mut chat_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &protocol_prefix_config(
                    "openai_chat",
                    "openai_chat",
                    &policy,
                    false,
                    Duration::ZERO
                ),
                &mut chat_state,
                b"data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n",
            ),
            BufferedStreamPrefixDecision::NeedMore
        ));
        let mut done_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &protocol_prefix_config(
                    "openai_chat",
                    "openai_chat",
                    &policy,
                    false,
                    Duration::ZERO
                ),
                &mut done_state,
                b"data: [DONE]\n\n",
            ),
            BufferedStreamPrefixDecision::StartStreaming { .. }
        ));
        assert!(done_state.completion_seen);

        let mut gemini_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &protocol_prefix_config(
                    "gemini",
                    "gemini_generate_content",
                    &policy,
                    false,
                    Duration::ZERO,
                ),
                &mut gemini_state,
                b"data: {\"response\":{\"error\":{\"status\":\"UNAVAILABLE\",\"code\":503,\"message\":\"upstream down\"}}}\n\n",
            ),
            BufferedStreamPrefixDecision::ProviderFailure { .. }
        ));

        let mut bridged_config =
            protocol_prefix_config("claude", "openai_responses", &policy, false, Duration::ZERO);
        bridged_config.active_bridge_type = Some("cx2cc");
        bridged_config.provider_bridged = true;
        let mut bridged_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &bridged_config,
                &mut bridged_state,
                b"event: response.failed\ndata: {\"type\":\"response.failed\",\"error\":{\"message\":\"overloaded_error\"}}\n\n",
            ),
            BufferedStreamPrefixDecision::ProviderFailure { .. }
        ));
    }

    #[test]
    fn internal_buffered_stream_handles_eof_tail_frames_and_passes_through_non_retryable_errors() {
        let mut policy = crate::settings::UpstreamRetryPolicy::default();
        policy.stream_internal_errors.retry_keywords = vec!["Upstream".to_string()];
        let mut config = native_prefix_config(&policy, Duration::ZERO);
        config.buffer_event_stream_until_complete = true;

        let mut retryable_eof_state = BufferedStreamPrefixState::default();
        let raw_retryable_tail = concat!(
            "event: response.reasoning_summary_text.delta\n",
            "data: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"thinking\"}\n\n",
            "event: response.failed\n",
            "data: {\"type\":\"response.failed\",\"error\":{\"message\":\"Upstream request failed\"}}"
        )
        .as_bytes();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &config,
                &mut retryable_eof_state,
                raw_retryable_tail
            ),
            BufferedStreamPrefixDecision::NeedMore
        ));
        assert!(matches!(
            inspect_buffered_event_stream_eof(
                &config,
                &mut retryable_eof_state,
                raw_retryable_tail
            ),
            BufferedStreamPrefixDecision::ProviderFailure {
                error_code: "GW_FAKE_200",
                evidence: Some(_),
            }
        ));

        let mut incomplete_state = BufferedStreamPrefixState::default();
        let raw_incomplete = concat!(
            "event: response.output_text.delta\n",
            "data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}\n\n",
            "event: response.incomplete\n",
            "data: {\"type\":\"response.incomplete\",\"response\":{\"incomplete_details\":{\"reason\":\"max_output_tokens\"}}}\n\n"
        )
        .as_bytes();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(&config, &mut incomplete_state, raw_incomplete),
            BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false
            }
        ));
    }

    #[test]
    fn reasoning_buffer_uses_its_own_deadline_then_visible_output_uses_guard() {
        let policy = crate::settings::UpstreamRetryPolicy::default();
        let mut reasoning_config = native_prefix_config(&policy, Duration::ZERO);
        reasoning_config.reasoning_buffer = Duration::from_secs(15);
        let mut prefix_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &reasoning_config,
                &mut prefix_state,
                b"event: response.reasoning_summary_text.delta\ndata: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"thinking\"}\n\n",
            ),
            BufferedStreamPrefixDecision::NeedMore
        ));
        assert!(prefix_state.first_output_satisfied_at.is_some());
        assert!(prefix_state.reasoning_output_started_at.is_some());
        assert!(prefix_state.visible_output_started_at.is_none());

        let reasoning_at = std::time::Instant::now().checked_sub(Duration::from_secs(8));
        let mut state = BufferedStreamPrefixState {
            reasoning_output_started_at: reasoning_at,
            ..Default::default()
        };
        if state.reasoning_output_started_at.is_some() {
            let guard_only = state
                .commit_wait_remaining(Duration::from_secs(60), Duration::ZERO, false)
                .expect("guard remaining");
            assert!(guard_only > Duration::from_secs(50) && guard_only <= Duration::from_secs(52));
            assert_eq!(
                state.commit_wait_remaining(Duration::from_secs(60), Duration::from_secs(5), false),
                Some(Duration::ZERO)
            );
        }
        state.visible_output_started_at =
            std::time::Instant::now().checked_sub(Duration::from_secs(3));
        if state.visible_output_started_at.is_some() {
            let visible_guard = state
                .commit_wait_remaining(Duration::from_secs(20), Duration::from_secs(60), false)
                .expect("visible guard remaining");
            assert!(
                visible_guard > Duration::from_secs(15) && visible_guard <= Duration::from_secs(17)
            );
        }
        assert_eq!(
            state.commit_wait_remaining(Duration::from_secs(20), Duration::from_secs(60), true),
            None
        );
    }

    #[test]
    fn buffered_native_stream_waits_through_preamble_then_commits_at_guard_or_cap() {
        let policy = crate::settings::UpstreamRetryPolicy::default();
        let mut preamble_state = BufferedStreamPrefixState::default();
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &native_prefix_config(&policy, Duration::ZERO),
                &mut preamble_state,
                b": keepalive\n\n",
            ),
            BufferedStreamPrefixDecision::NeedMore
        ));

        let meaningful = b"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n";
        let mut guarded_prefix = b": keepalive\n\n".to_vec();
        guarded_prefix.extend_from_slice(meaningful);
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &native_prefix_config(&policy, Duration::ZERO),
                &mut preamble_state,
                &guarded_prefix,
            ),
            BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: false
            }
        ));

        let mut cap_state = BufferedStreamPrefixState::default();
        let oversized = vec![b' '; MAX_STREAM_INTERNAL_ERROR_GUARD_BYTES + 1];
        assert!(matches!(
            inspect_buffered_event_stream_prefix(
                &native_prefix_config(&policy, Duration::from_millis(500)),
                &mut cap_state,
                &oversized,
            ),
            BufferedStreamPrefixDecision::StartStreaming {
                guard_cap_reached: true
            }
        ));
    }
}
