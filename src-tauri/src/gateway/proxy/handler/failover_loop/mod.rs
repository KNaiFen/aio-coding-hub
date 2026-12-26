//! Usage: Gateway proxy failover loop (provider iteration + retries + upstream response handling).
//!
//! Submodules are organised into physical subdirectories by responsibility while
//! staying flat in the Rust module tree (via `#[path]`) so that existing
//! `use super::` imports inside each file continue to resolve against
//! `failover_loop` itself.
//!
//! - `prepare/`  — provider selection, gating, credential resolution, protocol bridging
//! - `attempt/`  — single-attempt execution, auth injection, retry decisions
//! - `response/` — response routing, stream/non-stream handling, error/finalize

// --- shared (stay in root) ---
mod context;
mod event_helpers;
mod loop_helpers;
mod request_end_helpers;

// --- prepare/ : provider selection & request shaping ---
#[path = "prepare/bridge_preparation.rs"]
mod bridge_preparation;
#[path = "prepare/claude_metadata_user_id_injection.rs"]
mod claude_metadata_user_id_injection;
#[path = "prepare/claude_model_mapping.rs"]
mod claude_model_mapping;
#[path = "prepare/codex_chatgpt.rs"]
mod codex_chatgpt;
#[path = "prepare/codex_service_tier.rs"]
mod codex_service_tier;
#[path = "prepare/codex_session_id_completion.rs"]
mod codex_session_id_completion;
#[path = "prepare/cx2cc_preparation.rs"]
mod cx2cc_preparation;
#[path = "prepare/oauth.rs"]
mod oauth;
#[path = "prepare/provider_checks.rs"]
mod provider_checks;
#[path = "prepare/provider_gate.rs"]
mod provider_gate;
#[path = "prepare/provider_iterator.rs"]
mod provider_iterator;
#[path = "prepare/provider_limits.rs"]
mod provider_limits;
pub(in crate::gateway::proxy) use provider_limits::{
    filter_routing_candidates, needs_limit_evaluation,
};
#[path = "prepare/request_sanitizer.rs"]
mod request_sanitizer;

// --- attempt/ : single-attempt execution & retry ---
#[path = "attempt/attempt_auth.rs"]
mod attempt_auth;
#[path = "attempt/attempt_executor.rs"]
mod attempt_executor;
#[path = "attempt/attempt_record.rs"]
mod attempt_record;
#[path = "attempt/retry_engine.rs"]
mod retry_engine;
#[path = "attempt/send.rs"]
mod send;
#[path = "attempt/send_timeout.rs"]
mod send_timeout;
#[path = "attempt/upstream_retry_policy.rs"]
mod upstream_retry_policy;

// --- response/ : upstream response handling & finalization ---
#[path = "response/finalize.rs"]
mod finalize;
#[path = "response/response_router.rs"]
mod response_router;
#[path = "response/success_event_stream.rs"]
mod success_event_stream;
#[path = "response/success_non_stream.rs"]
mod success_non_stream;
#[path = "response/thinking_signature_rectifier_400.rs"]
mod thinking_signature_rectifier_400;
#[path = "response/upstream_error.rs"]
mod upstream_error;

use crate::gateway::proxy::request_context::RequestContext;
use attempt_record::{
    record_system_failure_and_decide, record_system_failure_and_decide_no_cooldown,
    RecordSystemFailureArgs,
};
use codex_chatgpt::{
    is_codex_chatgpt_backend, maybe_apply_codex_chatgpt_request_compat,
    maybe_inject_codex_chatgpt_headers, original_anthropic_stream_requested,
    should_apply_claude_model_mapping, strip_incompatible_protocol_headers,
};
use event_helpers::{
    emit_attempt_event_and_log, emit_attempt_event_and_log_with_circuit_before,
    AttemptCircuitFields,
};
use loop_helpers::{
    apply_cx2cc_request_settings, finalize_owned_from_input, push_skipped_provider_attempt,
    should_finalize_as_all_providers_unavailable,
    should_finalize_as_no_enabled_provider_after_limit_exclusions, SkippedProviderAttempt,
};
use oauth::{
    refresh_oauth_credential_after_401, resolve_effective_credential,
    resolve_oauth_adapter_for_provider,
};
use request_end_helpers::{
    emit_request_event_and_enqueue_request_log, RequestCompletion, RequestEndArgs,
    RequestEndContextArgs, RequestEndDeps,
};

use crate::gateway::proxy::model_rewrite::{
    replace_model_in_body_json, replace_model_in_path, replace_model_in_query,
};
use crate::gateway::proxy::{
    errors::{classify_upstream_status, error_response},
    failover::{retry_backoff_delay, select_provider_base_url_for_request, FailoverDecision},
    gemini_oauth,
    http_util::{
        build_response, has_gzip_content_encoding, has_non_identity_content_encoding,
        is_event_stream, maybe_gunzip_response_body_bytes_with_limit,
    },
    ErrorCategory, GatewayErrorCode,
};

use crate::usage;
use axum::{
    body::{Body, Bytes},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use crate::gateway::events::{
    bound_attempt_event, decision_chain as dc, emit_attempt_event, emit_gateway_debug_log_lazy,
    emit_gateway_log, FailoverAttempt, GatewayAttemptEvent,
};
use crate::gateway::response_fixer;
use crate::gateway::streams::{
    extract_requested_max_output_tokens, has_codex_first_output, spawn_upstream_body_timing_stream,
    spawn_upstream_output_timing_stream, spawn_usage_sse_relay_body,
    CodexResponsesStreamRewriteConfig, FirstChunkStream, FirstOutputDeadline, GunzipStream,
    PrematureMaxOutputTokensObserver, TimingOnlyTeeStream, UpstreamModelObserverStream,
    UpstreamOutputTiming, UsageBodyBufferTeeStream, UsageSseTeeStream,
};
use crate::gateway::thinking_signature_rectifier;
use crate::gateway::util::{
    body_for_introspection, build_target_url, clear_all_auth_headers, ensure_cli_required_headers,
    inject_provider_auth, lossy_utf8_preview, now_unix_seconds, redacted_headers_for_debug,
    strip_hop_headers, RequestedModelLocation, MAX_DEBUG_BODY_PREVIEW_BYTES,
};

use context::{
    build_stream_finalize_ctx, AttemptCtx, AttemptOutcome, CommonCtx, CommonCtxArgs,
    CommonCtxOwned, FailoverRunState, LoopControl, LoopState, ProviderCtx, ProviderCtxOwned,
    MAX_NON_SSE_BODY_BYTES,
};

/// Fallback stream detection from raw body bytes when introspection_json
/// parsing failed (e.g. gzip decompression exceeded limit). Looks for the
/// `"stream":true` pattern in the first 2 KB of the body.
fn stream_flag_from_raw_body(body: &[u8]) -> bool {
    let search_window = &body[..body.len().min(2048)];
    let haystack = match std::str::from_utf8(search_window) {
        Ok(s) => s,
        Err(_) => return false,
    };
    haystack.contains("\"stream\":true") || haystack.contains("\"stream\": true")
}

fn rewrite_prepared_requested_model<R: tauri::Runtime>(
    input: &RequestContext<R>,
    prepared: &mut provider_iterator::PreparedProvider,
    next_model: &str,
) -> bool {
    let location = input
        .requested_model_location
        .unwrap_or(RequestedModelLocation::BodyJson);
    let mut changed = false;

    match location {
        RequestedModelLocation::BodyJson => {
            if let Ok(mut root) =
                serde_json::from_slice::<serde_json::Value>(&prepared.upstream_body_bytes)
            {
                if replace_model_in_body_json(&mut root, next_model) {
                    if let Ok(bytes) = serde_json::to_vec(&root) {
                        prepared.upstream_body_bytes = Bytes::from(bytes);
                        prepared.strip_request_content_encoding = true;
                        prepared.request_body_mutated_before_attempt = true;
                        changed = true;
                    }
                }
            }
        }
        RequestedModelLocation::Query => {
            if let Some(query) = prepared.upstream_query.as_deref() {
                let next_query = replace_model_in_query(query, next_model);
                if next_query != query {
                    prepared.upstream_query = Some(next_query);
                    changed = true;
                }
            }
        }
        RequestedModelLocation::Path => {
            if let Some(next_path) =
                replace_model_in_path(&prepared.upstream_forwarded_path, next_model)
            {
                prepared.upstream_forwarded_path = next_path;
                changed = true;
            }
        }
    }

    if !changed {
        let Ok(mut root) =
            serde_json::from_slice::<serde_json::Value>(&prepared.upstream_body_bytes)
        else {
            return false;
        };
        if !replace_model_in_body_json(&mut root, next_model) {
            return false;
        }
        let Ok(bytes) = serde_json::to_vec(&root) else {
            return false;
        };
        prepared.upstream_body_bytes = Bytes::from(bytes);
        prepared.strip_request_content_encoding = true;
        prepared.request_body_mutated_before_attempt = true;
        changed = true;
    }

    changed
}

fn sync_codex_prepared_active_requested_model<R: tauri::Runtime>(
    input: &RequestContext<R>,
    prepared: &mut provider_iterator::PreparedProvider,
    active_requested_model: Option<&str>,
) {
    if input.cli_key != "codex" {
        return;
    }

    let Some(active_requested_model) = active_requested_model
        .map(str::trim)
        .filter(|model| !model.is_empty())
    else {
        prepared.active_requested_model = None;
        return;
    };

    if prepared.active_requested_model.as_deref() == Some(active_requested_model) {
        return;
    }

    if rewrite_prepared_requested_model(input, prepared, active_requested_model) {
        prepared.active_requested_model = Some(active_requested_model.to_string());
    }
}

enum ProviderWorkItem {
    Baseline {
        provider_index: usize,
    },
    CrossTemporary {
        target: Box<crate::providers::ProviderForGateway>,
        route: crate::gateway::configured_model_route::ConfiguredModelRoute,
    },
}

pub(in crate::gateway::proxy) fn request_reasoning_effort(
    special_settings: &std::sync::Mutex<Vec<serde_json::Value>>,
) -> Option<String> {
    special_settings.lock().ok().and_then(|settings| {
        settings.iter().rev().find_map(|setting| {
            (setting.get("type").and_then(serde_json::Value::as_str)
                == Some("request_reasoning_effort"))
            .then(|| setting.get("effort").and_then(serde_json::Value::as_str))
            .flatten()
            .map(str::to_string)
        })
    })
}

fn cross_temporary_work_item<R: tauri::Runtime>(
    input: &RequestContext<R>,
    source: &crate::providers::ProviderForGateway,
    source_reasoning_effort: Option<&str>,
) -> Option<ProviderWorkItem> {
    let source_model = input.requested_model.as_deref()?;
    let plan = crate::gateway::configured_model_route::resolve_cross_plan(
        crate::gateway::configured_model_route::CrossPlanRequest {
            cli_key: &input.cli_key,
            method: &input.method_hint,
            path: &input.forwarded_path,
            requested_model: Some(source_model),
            source_reasoning_effort,
            effective_sort_mode_uuid: input.effective_sort_mode_uuid.as_deref(),
            policy: source.cross_provider_model_routing_policy.as_ref(),
        },
    )?;
    let mode_uuid = input.effective_sort_mode_uuid.as_deref()?;
    let target = input.sort_mode_members.iter().find(|candidate| {
        candidate.provider_uuid == plan.target_provider_uuid
            && candidate.provider_uuid != source.provider_uuid
    });
    let Some(target) = target else {
        crate::gateway::configured_model_route::mark_cross_provider_route(
            &input.special_settings,
            mode_uuid,
            source.id,
            &source.provider_uuid,
            &source.name,
            None,
            None,
            source_model,
            source_reasoning_effort,
            &plan,
            "skipped",
            Some("target_not_eligible"),
        );
        return None;
    };
    let target_name = if target.name.trim().is_empty() {
        format!("Provider #{} (auto-fixed)", target.id)
    } else {
        target.name.clone()
    };
    let route = crate::gateway::configured_model_route::cross_execution_route(
        target.id,
        &target_name,
        source_model,
        &plan,
    );
    crate::gateway::configured_model_route::mark_cross_provider_route(
        &input.special_settings,
        mode_uuid,
        source.id,
        &source.provider_uuid,
        &source.name,
        Some(target.id),
        Some(&target_name),
        source_model,
        source_reasoning_effort,
        &plan,
        "matched",
        None,
    );

    Some(ProviderWorkItem::CrossTemporary {
        target: Box::new(target.clone()),
        route,
    })
}

/// Main failover loop: iterate providers, retry attempts, handle responses.
///
/// This is a thin orchestrator that delegates to:
/// - `provider_iterator` for provider preparation (gate, credential, CX2CC)
/// - `retry_engine` for the per-provider retry loop
/// - `finalize` for terminal states (all unavailable / all failed)
pub(super) async fn run<R>(mut input: RequestContext<R>) -> Response
where
    R: tauri::Runtime + 'static,
    R::Handle: Unpin,
{
    let started = input.started;
    let created_at_ms = input.created_at_ms;
    let created_at = input.created_at;

    let mut abort_guard = input.abort_guard.take();

    let introspection_body =
        body_for_introspection(&input.base_headers, input.body_bytes.as_ref()).into_owned();
    let ctx = CommonCtx::from(CommonCtxArgs {
        telemetry: &input.telemetry,
        internal_source: input.internal_source,
        state: &input.state,
        cli_key: &input.cli_key,
        forwarded_path: &input.forwarded_path,
        observe: input.observe_request,
        method_hint: &input.method_hint,
        query: &input.query,
        trace_id: &input.trace_id,
        started,
        created_at_ms,
        created_at,
        session_id: &input.session_id,
        route_generation: input.route_generation,
        enable_session_reuse: input.enable_session_reuse,
        requested_model: &input.requested_model,
        cx2cc_settings: &input.cx2cc_settings,
        effective_sort_mode_id: input.effective_sort_mode_id,
        special_settings: &input.special_settings,
        upstream_error_response_rules: &input.upstream_error_response_rules,
        provider_health_neutral: input.provider_health_neutral,
        provider_cooldown_secs: input.provider_cooldown_secs,
        upstream_first_byte_timeout_secs: input.upstream_first_byte_timeout_secs,
        upstream_first_byte_timeout: input.upstream_first_byte_timeout,
        upstream_stream_idle_timeout: input.upstream_stream_idle_timeout,
        internal_timeout_override: input
            .internal_context
            .as_ref()
            .and_then(|internal| internal.timeout_override_secs)
            .is_some(),
        stream_internal_error_guard: input.stream_internal_error_guard,
        upstream_request_timeout_non_streaming: input.upstream_request_timeout_non_streaming,
        verbose_provider_error: input.verbose_provider_error,
        enable_debug_log: input.enable_debug_log,
        enable_response_fixer: input.enable_response_fixer,
        enable_codex_responses_overload_error_rewrite: input
            .enable_codex_responses_overload_error_rewrite,
        enable_codex_responses_max_output_tokens_retry_rewrite: input
            .enable_codex_responses_max_output_tokens_retry_rewrite,
        response_fixer_stream_config: input.response_fixer_stream_config,
        response_fixer_non_stream_config: input.response_fixer_non_stream_config,
        introspection_body: introspection_body.as_ref(),
    });

    let mut run_state = FailoverRunState::new();
    run_state.active_requested_model = input.requested_model.clone();

    let max_providers_to_try = (input.max_providers_to_try as usize).max(1);
    let mut counters = provider_iterator::IterationCounters::new(max_providers_to_try);
    let anthropic_stream_requested =
        original_anthropic_stream_requested(input.introspection_json.as_ref())
            || stream_flag_from_raw_body(&introspection_body);

    let baseline_providers = input.providers.clone();
    let source_reasoning_effort = request_reasoning_effort(&input.special_settings);
    let mut work_items: VecDeque<_> = (0..baseline_providers.len())
        .map(|provider_index| ProviderWorkItem::Baseline { provider_index })
        .collect();

    while let Some(work_item) = work_items.pop_front() {
        let (provider, route_override, cross_temporary) = match work_item {
            ProviderWorkItem::Baseline { provider_index } => {
                let Some(provider) = baseline_providers.get(provider_index) else {
                    continue;
                };
                if run_state.processed_provider_ids.contains(&provider.id) {
                    continue;
                }
                if input.internal_context.is_none() && !run_state.cross_jump_used {
                    if let Some(cross_work_item) = cross_temporary_work_item(
                        &input,
                        provider,
                        source_reasoning_effort.as_deref(),
                    ) {
                        let ProviderWorkItem::CrossTemporary { target, .. } = &cross_work_item
                        else {
                            unreachable!("cross planner returned a baseline work item")
                        };
                        if !run_state.processed_provider_ids.contains(&target.id) {
                            run_state.cross_jump_used = true;
                            run_state.processed_provider_ids.insert(target.id);
                            work_items.push_front(ProviderWorkItem::Baseline { provider_index });
                            work_items.push_front(cross_work_item);
                            continue;
                        }
                    }
                }
                run_state.processed_provider_ids.insert(provider.id);
                (provider.clone(), None, false)
            }
            ProviderWorkItem::CrossTemporary { target, route } => (
                *target,
                Some(provider_iterator::RouteExecutionOverride {
                    route,
                    session_binding_allowed: false,
                }),
                true,
            ),
        };
        let preparation = provider_iterator::prepare_provider(
            ctx,
            &input,
            &provider,
            &mut counters,
            &mut run_state.attempts,
            &run_state.failed_provider_ids,
            provider_iterator::ProviderPreparationOptions {
                anthropic_stream_requested,
                route_override,
            },
        )
        .await;

        let mut prepared = match preparation {
            provider_iterator::PreparationOutcome::Ready(p) => *p,
            provider_iterator::PreparationOutcome::ReadyLimitReached => {
                if cross_temporary {
                    crate::gateway::configured_model_route::update_cross_provider_route_status(
                        &input.special_settings,
                        "skipped",
                        Some("ready_provider_limit"),
                    );
                }
                break;
            }
            provider_iterator::PreparationOutcome::Skipped => {
                if cross_temporary {
                    crate::gateway::configured_model_route::update_cross_provider_route_status(
                        &input.special_settings,
                        "skipped",
                        Some("target_gate_skipped"),
                    );
                }
                continue;
            }
            provider_iterator::PreparationOutcome::Terminal(reason) => {
                if cross_temporary {
                    crate::gateway::configured_model_route::update_cross_provider_route_status(
                        &input.special_settings,
                        "failed",
                        Some("target_prepare_terminal"),
                    );
                    run_state.active_requested_model = input.requested_model.clone();
                    crate::gateway::response_fixer::clear_configured_model_route(
                        &input.special_settings,
                    );
                    continue;
                }
                let owned = finalize_owned_from_input(&input);
                return finalize::terminal_request_error(finalize::TerminalRequestErrorInput {
                    state: &input.state,
                    abort_guard: &mut abort_guard,
                    status: StatusCode::BAD_REQUEST,
                    observe: input.observe_request,
                    attempts: std::mem::take(&mut run_state.attempts),
                    cli_key: owned.cli_key,
                    method_hint: owned.method_hint,
                    forwarded_path: owned.forwarded_path,
                    query: owned.query,
                    trace_id: owned.trace_id,
                    started,
                    created_at_ms,
                    created_at,
                    session_id: owned.session_id,
                    requested_model: run_state
                        .active_requested_model
                        .clone()
                        .or(owned.requested_model),
                    special_settings: owned.special_settings,
                    verbose_provider_error: input.verbose_provider_error,
                    error_category: reason.error_category,
                    error_code: reason.error_code,
                    reason: reason.reason,
                })
                .await;
            }
        };

        sync_codex_prepared_active_requested_model(
            &input,
            &mut prepared,
            run_state.active_requested_model.as_deref(),
        );
        let mut circuit_snapshot = prepared.circuit_snapshot.clone();

        if let Some(resp) = retry_engine::run_retry_loop(
            ctx,
            &input,
            &mut prepared,
            &mut counters,
            LoopState::new(
                &mut run_state.attempts,
                &mut run_state.failed_provider_ids,
                &mut run_state.last_outcome,
                &mut run_state.active_requested_model,
                &mut circuit_snapshot,
                &mut abort_guard,
            ),
        )
        .await
        {
            if cross_temporary && !resp.status().is_success() {
                crate::gateway::configured_model_route::update_cross_provider_route_status(
                    &input.special_settings,
                    "failed",
                    Some("target_terminal_error"),
                );
            }
            return resp;
        }
        if cross_temporary {
            crate::gateway::configured_model_route::update_cross_provider_route_status(
                &input.special_settings,
                "failed",
                Some("target_attempt_failed"),
            );
            run_state.active_requested_model = input.requested_model.clone();
            crate::gateway::response_fixer::clear_configured_model_route(&input.special_settings);
        }
    }

    // --- Finalization ---
    if should_finalize_as_no_enabled_provider_after_limit_exclusions(
        &run_state.attempts,
        counters.providers_tried,
        counters.limit_exclusions,
        counters.skipped_open,
        counters.skipped_cooldown,
        counters.skipped_iq_quarantined,
    ) {
        let resp = crate::gateway::proxy::handler::early_error::respond_no_enabled_provider_after_limit_exclusions(
            &input,
            counters.limit_exclusions,
            run_state
                .active_requested_model
                .clone()
                .or_else(|| input.requested_model.clone()),
        )
        .await;
        abort_guard.disarm();
        return resp;
    }

    if should_finalize_as_all_providers_unavailable(&run_state.attempts)
        && !input.providers.is_empty()
    {
        let owned = finalize_owned_from_input(&input);
        return finalize::all_providers_unavailable(finalize::AllUnavailableInput {
            state: &input.state,
            abort_guard: &mut abort_guard,
            observe: input.observe_request,
            attempts: std::mem::take(&mut run_state.attempts),
            cli_key: owned.cli_key,
            method_hint: owned.method_hint,
            forwarded_path: owned.forwarded_path,
            query: owned.query,
            trace_id: owned.trace_id,
            started,
            created_at_ms,
            created_at,
            session_id: owned.session_id,
            requested_model: run_state
                .active_requested_model
                .clone()
                .or(owned.requested_model),
            special_settings: owned.special_settings,
            verbose_provider_error: input.verbose_provider_error,
            earliest_available_unix: counters.earliest_available_unix,
            skipped_open: counters.skipped_open,
            skipped_cooldown: counters.skipped_cooldown,
            skipped_iq_quarantined: counters.skipped_iq_quarantined,
            limit_exclusions: counters.limit_exclusions,
            fingerprint_key: input.fingerprint_key,
            fingerprint_debug: input.fingerprint_debug.clone(),
            unavailable_fingerprint_key: input.unavailable_fingerprint_key,
            unavailable_fingerprint_debug: input.unavailable_fingerprint_debug.clone(),
        })
        .await;
    }

    let owned = finalize_owned_from_input(&input);
    finalize::all_providers_failed(finalize::AllFailedInput {
        state: &input.state,
        abort_guard: &mut abort_guard,
        observe: input.observe_request,
        attempts: std::mem::take(&mut run_state.attempts),
        last_outcome: run_state.last_outcome,
        cli_key: owned.cli_key,
        method_hint: owned.method_hint,
        forwarded_path: owned.forwarded_path,
        query: owned.query,
        trace_id: owned.trace_id,
        started,
        created_at_ms,
        created_at,
        session_id: owned.session_id,
        requested_model: run_state.active_requested_model.or(owned.requested_model),
        special_settings: owned.special_settings,
        verbose_provider_error: input.verbose_provider_error,
    })
    .await
}

#[cfg(test)]
mod tests;
