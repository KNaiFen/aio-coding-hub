//! Usage: Single attempt execution (build request, send upstream, return result).
//!
//! Encapsulates URL construction, header assembly, auth injection, body
//! cleaning, and the upstream send for one retry attempt.

use super::provider_iterator::PreparedProvider;
use super::*;
use crate::domain::provider_oauth_limits::{self as quota, OAuthLimitGate};
use crate::gateway::active_requests::LiveUploadReporter;
use crate::gateway::proxy::abort_guard::RequestAbortGuard;
use crate::gateway::proxy::request_context::RequestContext;
use crate::gateway::proxy::telemetry::SendTiming;
use std::sync::{Arc, Mutex};

/// Mutable per-provider state that persists across retries within one provider.
pub(super) struct RetryLoopState {
    pub(super) claude_api_key_bearer_fallback: bool,
    pub(super) oauth_reactive_refreshed_once: bool,
    pub(super) codex_previous_response_id_rectifier_retried: bool,
    pub(super) thinking_signature_rectifier_retried: bool,
    pub(super) thinking_budget_rectifier_retried: bool,
    pub(super) reactive_400_rectifier_retried: bool,
    pub(super) configured_transient_retries_used: u32,
    pub(super) allow_next_retry_beyond_max_attempts: bool,
    pub(super) upstream_compression_fallback_retried: bool,
    pub(super) last_attempt_upstream_compression:
        Option<crate::providers::ProviderRequestCompression>,
}

impl Clone for RetryLoopState {
    fn clone(&self) -> Self {
        Self {
            claude_api_key_bearer_fallback: self.claude_api_key_bearer_fallback,
            oauth_reactive_refreshed_once: self.oauth_reactive_refreshed_once,
            codex_previous_response_id_rectifier_retried: self
                .codex_previous_response_id_rectifier_retried,
            thinking_signature_rectifier_retried: self.thinking_signature_rectifier_retried,
            thinking_budget_rectifier_retried: self.thinking_budget_rectifier_retried,
            reactive_400_rectifier_retried: self.reactive_400_rectifier_retried,
            configured_transient_retries_used: self.configured_transient_retries_used,
            allow_next_retry_beyond_max_attempts: false,
            upstream_compression_fallback_retried: self.upstream_compression_fallback_retried,
            last_attempt_upstream_compression: None,
        }
    }
}

impl RetryLoopState {
    pub(super) fn new() -> Self {
        Self {
            claude_api_key_bearer_fallback: false,
            oauth_reactive_refreshed_once: false,
            codex_previous_response_id_rectifier_retried: false,
            thinking_signature_rectifier_retried: false,
            thinking_budget_rectifier_retried: false,
            reactive_400_rectifier_retried: false,
            configured_transient_retries_used: 0,
            allow_next_retry_beyond_max_attempts: false,
            upstream_compression_fallback_retried: false,
            last_attempt_upstream_compression: None,
        }
    }
}

/// Timing captured at the start of an attempt, before the upstream send.
pub(super) struct AttemptTiming {
    pub(super) send_timing: SendTiming,
    pub(super) attempt_started_ms: u128,
    pub(super) attempt_started: Instant,
    pub(super) live_phase: Option<Arc<LiveUploadReporter>>,
    pub(super) send_finished_at: tokio::time::Instant,
}

/// Result of building + sending one attempt.
pub(super) enum AttemptSendOutcome {
    Response(reqwest::Response, AttemptTiming),
    Timeout(AttemptTiming),
    ReqwestError(reqwest::Error, AttemptTiming),
    /// URL build failure already recorded; caller should apply the returned LoopControl.
    UrlBuildFailed(LoopControl),
    /// OAuth adapter injection failed; break out of retry loop for this provider.
    OAuthInjectFailed,
    /// The provider was disabled after route selection but before this send.
    ProviderDisabled(i64),
    OAuthLimited(Option<i64>),
}

/// URL build failure from the shared prepared-send primitive.
pub(super) struct PreparedUrlBuildFailure {
    pub(super) error: String,
    pub(super) attempt_started_ms: u128,
    pub(super) circuit_before: crate::circuit_breaker::CircuitSnapshot,
}

/// Result of the shared prepared-send primitive before retry-loop side effects
/// such as recording URL/OAuth failures into the public attempt list.
pub(super) enum PreparedSendOutcome {
    Response(reqwest::Response, AttemptTiming),
    Timeout(AttemptTiming),
    ReqwestError(reqwest::Error, AttemptTiming),
    UrlBuildFailed(PreparedUrlBuildFailure),
    OAuthInjectFailed(Box<FailoverAttempt>),
    ProviderDisabled(i64),
    OAuthLimited(Option<i64>),
}

/// Build request headers, inject auth, clean body, send upstream, and return
/// the raw outcome. The caller (retry engine / response router) handles the
/// result.
pub(super) async fn execute_attempt<R>(
    ctx: CommonCtx<'_, R>,
    input: &RequestContext<R>,
    prepared: &mut PreparedProvider,
    retry_state: &mut RetryLoopState,
    retry_index: u32,
    attempt_index: u32,
    loop_state: &mut LoopState<'_, R>,
) -> AttemptSendOutcome
where
    R: tauri::Runtime,
    R::Handle: Unpin,
{
    match send_prepared_upstream(
        ctx,
        input,
        prepared,
        retry_state,
        retry_index,
        attempt_index,
        ctx.upstream_first_byte_timeout,
        Some(loop_state.abort_guard),
    )
    .await
    {
        PreparedSendOutcome::Response(resp, timing) => AttemptSendOutcome::Response(resp, timing),
        PreparedSendOutcome::Timeout(timing) => AttemptSendOutcome::Timeout(timing),
        PreparedSendOutcome::ReqwestError(err, timing) => {
            AttemptSendOutcome::ReqwestError(err, timing)
        }
        PreparedSendOutcome::UrlBuildFailed(failure) => {
            let circuit_before = failure.circuit_before;
            let attempt_ctx = build_attempt_ctx(
                attempt_index,
                retry_index,
                failure.attempt_started_ms,
                &circuit_before,
                prepared,
            );
            let provider_ctx = ProviderCtx {
                active_requested_model: None,
                ..build_provider_ctx(prepared)
            };
            let ctrl = handle_url_build_failure(
                ctx,
                input,
                attempt_ctx,
                provider_ctx,
                failure.error,
                loop_state,
            )
            .await;
            AttemptSendOutcome::UrlBuildFailed(ctrl)
        }
        PreparedSendOutcome::OAuthInjectFailed(failed_attempt) => {
            loop_state.attempts.push(*failed_attempt);
            AttemptSendOutcome::OAuthInjectFailed
        }
        PreparedSendOutcome::ProviderDisabled(provider_id) => {
            AttemptSendOutcome::ProviderDisabled(provider_id)
        }
        PreparedSendOutcome::OAuthLimited(reset_at) => AttemptSendOutcome::OAuthLimited(reset_at),
    }
}

/// Build request headers, inject auth, clean the body, and
/// send one prepared upstream request. When supplied, `abort_guard` tracks the
/// active request for cancellation.
#[allow(clippy::too_many_arguments)]
pub(super) async fn send_prepared_upstream<R>(
    ctx: CommonCtx<'_, R>,
    input: &RequestContext<R>,
    prepared: &mut PreparedProvider,
    retry_state: &mut RetryLoopState,
    retry_index: u32,
    attempt_index: u32,
    first_byte_timeout: Option<std::time::Duration>,
    mut abort_guard: Option<&mut RequestAbortGuard<R>>,
) -> PreparedSendOutcome
where
    R: tauri::Runtime,
    R::Handle: Unpin,
{
    retry_state.last_attempt_upstream_compression = None;
    let attempt_started_ms = input.started.elapsed().as_millis();
    let circuit_before = prepared.circuit_snapshot.clone();

    if prepared.configured_model_route.is_none() {
        if let Some(abort_guard) = abort_guard.as_deref_mut() {
            emit_started_event(
                input,
                prepared,
                attempt_index,
                retry_index,
                attempt_started_ms,
                &circuit_before,
                abort_guard,
            );
        }
    }

    // --- Build headers + inject auth ---
    let mut headers = input.base_headers.clone();
    headers.extend(prepared.custom_headers.clone());
    ensure_cli_required_headers(&input.cli_key, &mut headers);
    if let Some((_, source_cli_key)) = prepared.bridge_source.as_ref() {
        ensure_cli_required_headers(source_cli_key, &mut headers);
    }
    codex_session_id_completion::inject_session_headers_if_needed(
        &mut headers,
        prepared.cx2cc_codex_session_id.as_deref(),
    );

    if let Err(failed_attempt) = attempt_auth::inject_auth(
        ctx,
        input,
        prepared,
        retry_state,
        &attempt_auth::AuthErrorCtx {
            attempt_index,
            retry_index,
            attempt_started_ms,
            circuit_before: &circuit_before,
        },
        &mut headers,
    ) {
        return PreparedSendOutcome::OAuthInjectFailed(failed_attempt);
    }

    // --- Clean body + send upstream ---
    let clean_outcome = request_sanitizer::clean_body(input, prepared);
    apply_body_sanitizer_outcome(
        ctx.special_settings,
        prepared.provider_id,
        &prepared.provider_name_base,
        &clean_outcome,
    );

    let mut body_state_for_attempt = input.request_body_state.clone();
    let body_changed = prepared.request_body_mutated_before_attempt
        || clean_outcome.changed()
        || clean_outcome.body != body_state_for_attempt.decoded_clone();
    if body_changed {
        body_state_for_attempt.replace_decoded(clean_outcome.body);
    }

    // Repairs start from the routed body. Reapplying the route could put back rejected effort.
    if let Some(route) = prepared
        .configured_model_route
        .as_ref()
        .filter(|_| !retry_state.reactive_400_rectifier_retried)
    {
        let priced_cli_key = prepared
            .bridge_source
            .as_ref()
            .map(|(_, source_cli_key)| source_cli_key.as_str())
            .unwrap_or(input.cli_key.as_str())
            .to_string();
        let outcome = crate::gateway::configured_model_route::apply(
            route,
            &priced_cli_key,
            &mut prepared.upstream_forwarded_path,
            &mut prepared.upstream_query,
            body_state_for_attempt.decoded().as_ref(),
        );
        if let Some(body) = outcome.body.as_ref() {
            body_state_for_attempt.replace_decoded(body.clone());
            prepared.upstream_body_bytes = body.clone();
            prepared.strip_request_content_encoding = true;
            prepared.request_body_mutated_before_attempt = true;
        }
        crate::gateway::configured_model_route::mark_result(
            &input.special_settings,
            route,
            &priced_cli_key,
            &outcome,
        );
    }
    sync_final_wire_model(input, prepared, &body_state_for_attempt);
    if prepared.configured_model_route.is_some() {
        if let Some(abort_guard) = abort_guard.as_deref_mut() {
            emit_started_event(
                input,
                prepared,
                attempt_index,
                retry_index,
                attempt_started_ms,
                &circuit_before,
                abort_guard,
            );
        }
    }
    let url = match try_build_url(prepared).await {
        Ok(url) => url,
        Err(error) => {
            return PreparedSendOutcome::UrlBuildFailed(PreparedUrlBuildFailure {
                error,
                attempt_started_ms,
                circuit_before,
            });
        }
    };
    if crate::gateway::proxy::codex_alpha_search::is_request(
        &input.cli_key,
        &input.req_method,
        &input.forwarded_path,
    ) {
        if let Some(mut setting) = crate::gateway::proxy::codex_alpha_search::sanitize(
            &mut headers,
            &mut body_state_for_attempt,
        ) {
            setting["providerId"] = serde_json::json!(prepared.provider_id);
            response_fixer::push_special_setting(ctx.special_settings, setting);
        }
    }
    let upstream_body = body_state_for_attempt
        .finalize_for_upstream(&mut headers, crate::gateway::util::max_request_body_bytes());
    let (upstream_body, applied_compression) = if !retry_state.upstream_compression_fallback_retried
    {
        crate::gateway::proxy::http_util::maybe_compress_upstream_request_body(
            prepared.upstream_request_compression,
            &input.req_method,
            &mut headers,
            upstream_body,
        )
        .await
    } else {
        (upstream_body, None)
    };
    retry_state.last_attempt_upstream_compression = applied_compression;

    let mut quota_version = None;
    if let Some(source_id) = prepared.oauth_cost_source_provider_id {
        let db = ctx.state.db.clone();
        let prepared_version = prepared.oauth_version;
        let result = crate::blocking::run("gateway_oauth_quota_before_send", move || {
            let conn = db.open_connection()?;
            let view = conn.unchecked_transaction().map_err(|e| {
                crate::shared::error::db_err!("failed to open OAuth quota gate snapshot: {e}")
            })?;
            let (gate, refresh_due) =
                quota::gate_transport(&view, source_id, crate::shared::time::now_unix_seconds())?;
            let version = if let Some(prepared_version) = prepared_version {
                quota::capture_version(&view, source_id)?
                    .filter(|version| version.same_account(prepared_version))
            } else {
                None
            };
            Ok::<_, crate::shared::error::AppError>((gate, version, refresh_due))
        })
        .await;
        match result {
            Ok((gate, version, refresh_due)) => {
                if refresh_due && !ctx.provider_health_neutral {
                    crate::app::provider_oauth::limits::schedule_quota_refresh();
                }
                if let OAuthLimitGate::Limited { reset_at } = gate {
                    return PreparedSendOutcome::OAuthLimited(reset_at);
                }
                quota_version = version;
            }
            Err(err) => tracing::warn!(
                provider_id = source_id,
                "OAuth quota check failed before send; allowing request: {err}"
            ),
        }
    }
    let disabled_provider_id = std::iter::once(prepared.provider_id)
        .chain(prepared.bridge_source.as_ref().map(|(source, _)| source.id))
        .find(|provider_id| !ctx.state.provider_enable_gate.allows(*provider_id));
    if let Some(disabled_provider_id) = disabled_provider_id {
        tracing::info!(
            trace_id = %input.trace_id,
            cli_key = %input.cli_key,
            provider_id = prepared.provider_id,
            disabled_provider_id,
            retry_index,
            "provider skipped because the global provider switch is disabled"
        );
        return PreparedSendOutcome::ProviderDisabled(disabled_provider_id);
    }

    emit_upstream_attempt_fingerprint(
        ctx,
        input,
        prepared,
        retry_index,
        &url,
        &headers,
        &upstream_body,
    );

    let (client, proxy_policy) = match ctx.state.provider_client_with_proxy_policy(
        &prepared.proxy_route,
        !prepared.custom_headers.is_empty(),
        &url,
        prepared.upstream_http_protocol,
    ) {
        Ok(selected) => selected,
        Err(error) => {
            return PreparedSendOutcome::UrlBuildFailed(PreparedUrlBuildFailure {
                error,
                attempt_started_ms,
                circuit_before,
            });
        }
    };
    if let Some(abort_guard) = abort_guard {
        abort_guard.mark_in_flight_upstream_sent();
    }
    let attempt_started = Instant::now();
    let upload_probe = input.telemetry.begin_send(
        attempt_started
            .saturating_duration_since(input.started)
            .as_millis(),
        &headers,
        upstream_body.len(),
        proxy_policy,
        prepared.auth_mode.as_str(),
        prepared.active_bridge_type.as_deref(),
    );
    input
        .telemetry
        .set_oauth_transport(prepared.oauth_cost_source_provider_id, quota_version);
    let live_phase = input.observe_request.then(|| {
        Arc::new(LiveUploadReporter {
            trace_id: input.trace_id.clone(),
            attempt_index,
            active_requests: Arc::clone(&input.state.active_requests),
        })
    });
    let (send_result, send_timing) = send::send_upstream_with_first_byte_timeout(
        client,
        &prepared.proxy_route,
        prepared.upstream_http_protocol,
        input.req_method.clone(),
        url,
        headers,
        upstream_body,
        first_byte_timeout,
        attempt_started,
        upload_probe,
        live_phase.as_ref(),
        prepared.custom_headers.is_empty(),
    )
    .await;
    let send_finished_at = tokio::time::Instant::now();
    input.telemetry.finish_send(send_timing);
    let timing = AttemptTiming {
        attempt_started_ms,
        attempt_started,
        send_timing,
        live_phase,
        send_finished_at,
    };

    match send_result {
        send::SendResult::Ok(resp) => PreparedSendOutcome::Response(resp, timing),
        send::SendResult::Timeout => PreparedSendOutcome::Timeout(timing),
        send::SendResult::Err(err) => {
            let err = if prepared.custom_headers.is_empty() {
                err
            } else {
                err.without_url()
            };
            PreparedSendOutcome::ReqwestError(err, timing)
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn sync_final_wire_model<R: tauri::Runtime>(
    input: &RequestContext<R>,
    prepared: &mut PreparedProvider,
    body: &crate::gateway::proxy::request_body::GatewayRequestBody,
) {
    if !should_sync_final_wire_model(&input.cli_key, prepared.configured_model_route.is_some()) {
        return;
    }

    let body_json = serde_json::from_slice::<serde_json::Value>(body.decoded().as_ref()).ok();
    let final_model = crate::gateway::util::infer_requested_model_info(
        &prepared.upstream_forwarded_path,
        prepared.upstream_query.as_deref(),
        body_json.as_ref(),
    )
    .model;

    prepared.active_requested_model = final_model;
}

fn should_sync_final_wire_model(cli_key: &str, configured_model_route: bool) -> bool {
    configured_model_route || cli_key == "codex"
}

async fn build_target_url_for_attempt(
    base_url: &str,
    forwarded_path: &str,
    query: Option<&str>,
) -> Result<reqwest::Url, String> {
    let url = build_target_url(base_url, forwarded_path, query).map_err(|e| e.to_string())?;
    crate::gateway::http_client::validate_gateway_target(&url).await?;
    Ok(url)
}

async fn try_build_url(prepared: &PreparedProvider) -> Result<reqwest::Url, String> {
    build_target_url_for_attempt(
        &prepared.provider_base_url_base,
        &prepared.upstream_forwarded_path,
        prepared.upstream_query.as_deref(),
    )
    .await
}

fn apply_body_sanitizer_outcome(
    special_settings: &Arc<Mutex<Vec<serde_json::Value>>>,
    provider_id: i64,
    provider_name_base: &str,
    clean_outcome: &request_sanitizer::CleanBodyOutcome,
) {
    if !clean_outcome.changed() {
        return;
    }
    response_fixer::push_special_setting(
        special_settings,
        serde_json::json!({
            "type": "request_body_sanitizer",
            "scope": "attempt",
            "hit": true,
            "providerId": provider_id,
            "providerName": provider_name_base,
            "reason": "claude_oauth_empty_text_blocks",
            "removedEmptyTextBlocks": clean_outcome.removed_empty_text_blocks,
        }),
    );
}

fn emit_upstream_attempt_fingerprint<R: tauri::Runtime>(
    ctx: CommonCtx<'_, R>,
    input: &RequestContext<R>,
    prepared: &PreparedProvider,
    retry_index: u32,
    url: &reqwest::Url,
    headers: &HeaderMap,
    body: &Bytes,
) {
    let fingerprint = crate::gateway::upstream_fingerprint::compute_upstream_request_fingerprint(
        &input.req_method,
        url,
        headers,
        body,
    );
    tracing::debug!(
        trace_id = %input.trace_id,
        cli_key = %input.cli_key,
        provider_id = prepared.provider_id,
        retry_index,
        upstream_fingerprint_key = fingerprint.key,
        upstream_fingerprint_debug = %fingerprint.debug,
        "computed upstream attempt request fingerprint"
    );
    emit_gateway_debug_log_lazy(&ctx.state.app, || {
        format!(
            "[UPSTREAM_FP] trace_id={} provider={} (id={}) retry={} key={} debug={}",
            input.trace_id,
            prepared.provider_name_base,
            prepared.provider_id,
            retry_index,
            fingerprint.key,
            fingerprint.debug,
        )
    });
}

async fn handle_url_build_failure<R: tauri::Runtime>(
    ctx: CommonCtx<'_, R>,
    input: &RequestContext<R>,
    attempt_ctx: AttemptCtx<'_>,
    provider_ctx: ProviderCtx<'_>,
    err: String,
    loop_state: &mut LoopState<'_, R>,
) -> LoopControl {
    tracing::warn!(
        trace_id = %input.trace_id,
        cli_key = %input.cli_key,
        provider_id = provider_ctx.provider_id,
        provider_name = %provider_ctx.provider_name_base,
        base_url = %provider_ctx.provider_base_url_base,
        "build_target_url failed: {err}"
    );
    let error_code = GatewayErrorCode::InternalError.as_str();
    let decision = FailoverDecision::SwitchProvider;
    let outcome = format!(
        "build_target_url_error: category={} code={} decision={} err={err}",
        ErrorCategory::SystemError.as_str(),
        error_code,
        decision.as_str(),
    );
    record_system_failure_and_decide_no_cooldown(RecordSystemFailureArgs {
        ctx,
        provider_ctx,
        attempt_ctx,
        loop_state: loop_state.reborrow(),
        status: None,
        error_code,
        decision,
        outcome,
        reason: format!("invalid base_url: {err}"),
        record_circuit_failure: true,
        configured_retry_backoff: None,
        timeout_secs: None,
    })
    .await
}

fn build_attempt_ctx<'a>(
    attempt_index: u32,
    retry_index: u32,
    attempt_started_ms: u128,
    circuit_before: &'a crate::circuit_breaker::CircuitSnapshot,
    prepared: &'a PreparedProvider,
) -> AttemptCtx<'a> {
    AttemptCtx {
        has_custom_headers: !prepared.custom_headers.is_empty(),
        send_timing: SendTiming::default(),
        upstream_request_id: None,
        attempt_index,
        retry_index,
        attempt_started_ms,
        attempt_started: Instant::now(),
        circuit_before,
        gemini_oauth_response_mode: prepared.gemini_oauth_response_mode,
        cx2cc_active: prepared.cx2cc_active,
        active_bridge_type: prepared.active_bridge_type.as_deref(),
        responses_cache_namespace: prepared.responses_cache_namespace.as_deref(),
        responses_cache_input: prepared.responses_cache_input.as_deref(),
        anthropic_stream_requested: prepared.anthropic_stream_requested,
    }
}

fn build_provider_ctx(prepared: &PreparedProvider) -> ProviderCtx<'_> {
    ProviderCtx {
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
    }
}

fn emit_started_event<R: tauri::Runtime>(
    input: &RequestContext<R>,
    prepared: &PreparedProvider,
    attempt_index: u32,
    retry_index: u32,
    attempt_started_ms: u128,
    circuit_before: &crate::circuit_breaker::CircuitSnapshot,
    abort_guard: &mut RequestAbortGuard<R>,
) {
    let started_attempt = FailoverAttempt {
        provider_id: prepared.provider_id,
        provider_name: prepared.provider_name_base.clone(),
        base_url: prepared.provider_base_url_base.clone(),
        outcome: "started".to_string(),
        upstream_sent: false,
        status: None,
        provider_index: Some(prepared.provider_index),
        retry_index: Some(retry_index),
        session_reuse: prepared.session_reuse,
        error_category: None,
        error_code: None,
        decision: None,
        reason: None,
        selection_method: dc::selection_method(
            prepared.provider_index,
            retry_index,
            prepared.session_reuse,
        ),
        reason_code: None,
        attempt_started_ms: Some(attempt_started_ms),
        connect_wait_ms: None,
        upload_ms: None,
        response_headers_ms: None,
        upstream_request_id: None,
        attempt_duration_ms: Some(0),
        circuit_state_before: Some(circuit_before.state.as_str()),
        circuit_state_after: None,
        circuit_failure_count: Some(circuit_before.failure_count),
        circuit_failure_threshold: Some(circuit_before.failure_threshold),
        circuit_recover_at_unix: None,
        circuit_trigger_error_code: None,
        provider_bridged: Some(prepared.provider_bridged),
        timeout_secs: None,
        stream_internal_error: None,
        requested_upstream_model: prepared.active_requested_model.clone(),
    };
    let audit_requested_model = prepared
        .active_requested_model
        .clone()
        .or_else(|| input.requested_model.clone());
    abort_guard.update_requested_model(audit_requested_model.clone());
    let started_event = input.observe_request.then(|| {
        bound_attempt_event(GatewayAttemptEvent {
            trace_id: input.trace_id.clone(),
            cli_key: input.cli_key.clone(),
            session_id: input.session_id.clone(),
            method: input.method_hint.clone(),
            path: input.forwarded_path.clone(),
            query: input.query.clone(),
            requested_model: audit_requested_model,
            requested_upstream_model: prepared.active_requested_model.clone(),
            special_settings_json: crate::gateway::response_fixer::special_settings_json(
                &input.special_settings,
            ),
            attempt_index,
            provider_id: prepared.provider_id,
            session_reuse: prepared.session_reuse,
            provider_name: prepared.provider_name_base.clone(),
            base_url: prepared.provider_base_url_base.clone(),
            outcome: "started".to_string(),
            status: None,
            attempt_started_ms,
            attempt_duration_ms: 0,
            circuit_state_before: Some(circuit_before.state.as_str()),
            circuit_state_after: None,
            circuit_failure_count: Some(circuit_before.failure_count),
            circuit_failure_threshold: Some(circuit_before.failure_threshold),
            claude_model_mapping: prepared.claude_model_mapping.clone(),
        })
    });
    if let Some(started_event) = started_event.as_ref() {
        let elapsed_ms = i64::try_from(attempt_started_ms).unwrap_or(i64::MAX);
        input.state.active_requests.record_attempt_start(
            started_event.clone(),
            input.created_at_ms.saturating_add(elapsed_ms),
        );
    }
    abort_guard.capture_in_flight_attempt(&started_attempt);
    if let Some(started_event) = started_event {
        emit_attempt_event(&input.state.app, started_event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn target_url_builder_rejects_current_gateway_and_allows_other_targets() {
        let _guard = crate::test_support::test_env_lock();
        crate::gateway::http_client::sync_runtime_context(37123, "127.0.0.1", "localhost");
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("test runtime");
        runtime.block_on(async {
            let error = build_target_url_for_attempt(
                "http://LOCALHOST:37123/v1",
                "/v1/responses",
                Some("stream=true"),
            )
            .await
            .expect_err("current gateway target must be rejected before send");

            assert_eq!(
                error,
                "Provider URL points to the gateway itself (self-loop detected)"
            );

            let different_port =
                build_target_url_for_attempt("http://localhost:37124/v1", "/v1/responses", None)
                    .await
                    .expect("same host on a different port is a separate upstream");
            let external =
                build_target_url_for_attempt("https://192.0.2.1:37123/v1", "/v1/responses", None)
                    .await
                    .expect("external Provider target must remain allowed");

            assert_eq!(different_port.port(), Some(37124));
            assert_eq!(external.host_str(), Some("192.0.2.1"));
        });
    }

    #[test]
    fn final_wire_model_sync_is_scoped_to_codex_or_managed_routes() {
        assert!(should_sync_final_wire_model("codex", false));
        assert!(should_sync_final_wire_model("claude", true));
        assert!(!should_sync_final_wire_model("claude", false));
        assert!(!should_sync_final_wire_model("grok", false));
    }

    #[test]
    fn body_sanitizer_outcome_records_setting_without_touching_headers() {
        let special_settings = Arc::new(Mutex::new(Vec::new()));
        let clean_outcome = request_sanitizer::CleanBodyOutcome {
            body: Bytes::from_static(br#"{"messages":[]}"#),
            removed_empty_text_blocks: 2,
        };

        apply_body_sanitizer_outcome(&special_settings, 42, "Claude OAuth", &clean_outcome);

        let settings = special_settings.lock().unwrap();
        assert_eq!(settings.len(), 1);
        assert_eq!(
            settings[0],
            json!({
                "type": "request_body_sanitizer",
                "scope": "attempt",
                "hit": true,
                "providerId": 42,
                "providerName": "Claude OAuth",
                "reason": "claude_oauth_empty_text_blocks",
                "removedEmptyTextBlocks": 2,
            })
        );
    }

    #[test]
    fn body_sanitizer_outcome_is_noop_when_body_unchanged() {
        let special_settings = Arc::new(Mutex::new(Vec::new()));
        let clean_outcome = request_sanitizer::CleanBodyOutcome {
            body: Bytes::from_static(br#"{"messages":[]}"#),
            removed_empty_text_blocks: 0,
        };

        apply_body_sanitizer_outcome(&special_settings, 42, "Claude OAuth", &clean_outcome);

        assert!(special_settings.lock().unwrap().is_empty());
    }
}
