//! Usage: Retry decision engine (error classification -> retry same / switch / abort).
//!
//! Processes the outcome of a single attempt and decides the next action:
//! continue retrying the same provider, switch to the next provider, or
//! return a final response to the client.

use super::attempt_executor::{AttemptSendOutcome, AttemptTiming, RetryLoopState};
use super::provider_iterator::{IterationCounters, PreparedProvider};
use super::*;
use crate::gateway::proxy::request_context::RequestContext;

#[derive(Clone, Copy)]
pub(super) struct AttemptIndices {
    pub(super) retry_index: u32,
    pub(super) attempt_index: u32,
}

/// Run the inner retry loop for a single prepared provider.
///
/// Returns `Some(Response)` if a final response was produced (success or
/// terminal error); returns `None` when all retries for this provider are
/// exhausted and the outer loop should try the next provider.
pub(super) async fn run_retry_loop<R>(
    ctx: CommonCtx<'_, R>,
    input: &RequestContext<R>,
    prepared: &mut PreparedProvider,
    counters: &mut IterationCounters,
    mut loop_state: LoopState<'_, R>,
) -> Option<Response>
where
    R: tauri::Runtime,
    R::Handle: Unpin,
{
    let mut retry_state = RetryLoopState::new();

    let mut retry_index = 1;
    loop {
        let beyond_max_attempts = retry_index > prepared.provider_max_attempts;
        if beyond_max_attempts && !retry_state.allow_next_retry_beyond_max_attempts {
            break;
        }
        retry_state.allow_next_retry_beyond_max_attempts = false;
        let attempt_index = loop_state.attempts.len().saturating_add(1) as u32;
        let send_outcome = attempt_executor::execute_attempt(
            ctx,
            input,
            prepared,
            &mut retry_state,
            retry_index,
            attempt_index,
            &mut loop_state,
        )
        .await;
        let release_ready_slot = should_release_ready_slot(retry_index, &send_outcome);
        if let AttemptSendOutcome::OAuthLimited(reset_at) = &send_outcome {
            counters.limit_exclusions = counters.limit_exclusions.saturating_add(1);
            if let Some(reset_at) = *reset_at {
                counters.earliest_available_unix = Some(
                    counters
                        .earliest_available_unix
                        .map_or(reset_at, |existing| existing.min(reset_at)),
                );
            }
        }

        let ctrl = dispatch_outcome(
            ctx,
            input,
            prepared,
            &mut retry_state,
            AttemptIndices {
                retry_index,
                attempt_index,
            },
            send_outcome,
            &mut loop_state,
        )
        .await;

        match ctrl {
            LoopControl::ContinueRetry => {
                retry_index = retry_index.saturating_add(1);
                continue;
            }
            LoopControl::BreakRetry => {
                if release_ready_slot {
                    counters.release_ready_slot();
                }
                break;
            }
            LoopControl::Return(resp) => return Some(resp),
        }
    }

    None
}

fn should_release_ready_slot(retry_index: u32, outcome: &AttemptSendOutcome) -> bool {
    retry_index == 1
        && matches!(
            outcome,
            AttemptSendOutcome::ProviderDisabled(_) | AttemptSendOutcome::OAuthLimited(_)
        )
}

/// Dispatch one attempt outcome to the appropriate handler and return
/// a `LoopControl` for the retry loop.
async fn dispatch_outcome<R>(
    ctx: CommonCtx<'_, R>,
    input: &RequestContext<R>,
    prepared: &mut PreparedProvider,
    retry_state: &mut RetryLoopState,
    indices: AttemptIndices,
    send_outcome: AttemptSendOutcome,
    loop_state: &mut LoopState<'_, R>,
) -> LoopControl
where
    R: tauri::Runtime,
    R::Handle: Unpin,
{
    match send_outcome {
        AttemptSendOutcome::UrlBuildFailed(ctrl) => ctrl,
        AttemptSendOutcome::OAuthInjectFailed => LoopControl::BreakRetry,
        AttemptSendOutcome::OAuthLimited(_) => LoopControl::BreakRetry,
        AttemptSendOutcome::ProviderDisabled(disabled_provider_id) => {
            push_skipped_provider_attempt(
                loop_state.attempts,
                SkippedProviderAttempt {
                    provider_id: prepared.provider_id,
                    provider_name: &prepared.provider_name_base,
                    base_url: &prepared.provider_base_url_display,
                    error_category: "provider_disabled",
                    error_code: GatewayErrorCode::NoEnabledProvider.as_str(),
                    reason: format!(
                        "provider skipped because global provider #{disabled_provider_id} is disabled"
                    ),
                    reason_code: Some(dc::REASON_PROVIDER_DISABLED),
                    attempt_started_ms: ctx.started.elapsed().as_millis(),
                    circuit: None,
                },
            );
            LoopControl::BreakRetry
        }
        AttemptSendOutcome::Response(resp, timing) => {
            response_router::route_response(
                ctx,
                input,
                prepared,
                retry_state,
                indices,
                resp,
                timing,
                loop_state,
            )
            .await
        }
        AttemptSendOutcome::Timeout(timing) => {
            let (attempt_ctx, provider_ctx) = build_error_contexts(
                input,
                prepared,
                &timing,
                indices.attempt_index,
                indices.retry_index,
            );
            send_timeout::handle_timeout(
                ctx,
                provider_ctx,
                attempt_ctx,
                loop_state.reborrow(),
                &mut retry_state.configured_transient_retries_used,
            )
            .await
        }
        AttemptSendOutcome::ReqwestError(err, timing) => {
            let (attempt_ctx, provider_ctx) = build_error_contexts(
                input,
                prepared,
                &timing,
                indices.attempt_index,
                indices.retry_index,
            );
            upstream_error::handle_reqwest_error(
                ctx,
                provider_ctx,
                attempt_ctx,
                loop_state.reborrow(),
                &mut retry_state.configured_transient_retries_used,
                err,
            )
            .await
        }
    }
}

/// Build `AttemptCtx` and `ProviderCtx` for error-path handling (timeout / reqwest error).
fn build_error_contexts<'a, R: tauri::Runtime>(
    _input: &RequestContext<R>,
    prepared: &'a PreparedProvider,
    timing: &AttemptTiming,
    attempt_index: u32,
    retry_index: u32,
) -> (AttemptCtx<'a>, ProviderCtx<'a>) {
    let attempt_ctx = AttemptCtx {
        has_custom_headers: !prepared.custom_headers.is_empty(),
        attempt_index,
        retry_index,
        attempt_started_ms: timing.attempt_started_ms,
        attempt_started: timing.attempt_started,
        send_timing: timing.send_timing,
        upstream_request_id: None,
        circuit_before: &prepared.circuit_snapshot,
        gemini_oauth_response_mode: prepared.gemini_oauth_response_mode,
        cx2cc_active: prepared.cx2cc_active,
        active_bridge_type: prepared.active_bridge_type.as_deref(),
        responses_cache_namespace: prepared.responses_cache_namespace.as_deref(),
        responses_cache_input: prepared.responses_cache_input.as_deref(),
        anthropic_stream_requested: prepared.anthropic_stream_requested,
    };
    let provider_ctx = ProviderCtx {
        provider_id: prepared.provider_id,
        provider_name_base: &prepared.provider_name_base,
        provider_base_url_base: &prepared.provider_base_url_base,
        active_requested_model: prepared.active_requested_model.as_deref(),
        provider_index: prepared.provider_index,
        provider_bridged: prepared.provider_bridged,
        session_reuse: prepared.session_reuse,
        session_binding_allowed: prepared.session_binding_allowed,
        provider_max_attempts: prepared.provider_max_attempts,
        stream_idle_timeout_seconds: prepared.stream_idle_timeout_seconds,
        upstream_retry_policy: &prepared.upstream_retry_policy,
        claude_model_mapping: prepared.claude_model_mapping.as_ref(),
    };
    (attempt_ctx, provider_ctx)
}

#[cfg(test)]
mod tests {
    use super::{should_release_ready_slot, AttemptSendOutcome};

    #[test]
    fn only_first_send_provider_disable_releases_ready_slot() {
        assert!(should_release_ready_slot(
            1,
            &AttemptSendOutcome::ProviderDisabled(7)
        ));
        assert!(!should_release_ready_slot(
            2,
            &AttemptSendOutcome::ProviderDisabled(7)
        ));
        assert!(!should_release_ready_slot(
            1,
            &AttemptSendOutcome::OAuthInjectFailed
        ));
    }
}
