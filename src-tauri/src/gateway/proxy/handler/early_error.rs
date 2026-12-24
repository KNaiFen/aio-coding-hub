//! Shared early-error infrastructure for handler middlewares and the forwarder.
//!
//! Provides types and helpers for returning structured error responses before
//! the request reaches the failover/forwarder stage.

use super::SpecialSettings;
use crate::gateway::proxy::errors::error_response;
use crate::gateway::proxy::request_end::{
    emit_request_event_and_enqueue_request_log, emit_request_event_and_spawn_request_log,
    RequestCompletion, RequestEndArgs, RequestEndContextArgs, RequestEndDeps,
};
use crate::gateway::proxy::{ErrorCategory, GatewayErrorCode};
use crate::gateway::response_fixer;
use crate::gateway::runtime::GatewayAppState;
use axum::http::StatusCode;
use axum::response::Response;

// ---------------------------------------------------------------------------
// Early-error contract
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
pub(super) enum EarlyErrorKind {
    BodyTooLarge,
    InvalidRequestContentEncoding,
    LargeBodyMissingModel,
    InvalidCliKey,
    NoEnabledProvider,
    // Provider selection failed for infrastructure reasons (DB / blocking
    // pool), not because of anything the client sent.
    ProviderSelectionFailed,
}

#[derive(Debug, Clone, Copy)]
pub(super) struct EarlyErrorContract {
    pub(super) status: StatusCode,
    pub(super) error_code: &'static str,
    pub(super) error_category: Option<&'static str>,
    pub(super) excluded_from_stats: bool,
}

pub(super) fn early_error_contract(kind: EarlyErrorKind) -> EarlyErrorContract {
    match kind {
        EarlyErrorKind::BodyTooLarge => EarlyErrorContract {
            status: StatusCode::PAYLOAD_TOO_LARGE,
            error_code: GatewayErrorCode::BodyTooLarge.as_str(),
            error_category: None,
            excluded_from_stats: false,
        },
        EarlyErrorKind::InvalidRequestContentEncoding => EarlyErrorContract {
            status: StatusCode::BAD_REQUEST,
            error_code: GatewayErrorCode::InvalidRequestContentEncoding.as_str(),
            error_category: Some(ErrorCategory::NonRetryableClientError.as_str()),
            excluded_from_stats: false,
        },
        EarlyErrorKind::LargeBodyMissingModel => EarlyErrorContract {
            status: StatusCode::BAD_REQUEST,
            error_code: GatewayErrorCode::LargeBodyMissingModel.as_str(),
            error_category: None,
            excluded_from_stats: false,
        },
        EarlyErrorKind::InvalidCliKey => EarlyErrorContract {
            status: StatusCode::BAD_REQUEST,
            error_code: GatewayErrorCode::InvalidCliKey.as_str(),
            error_category: None,
            excluded_from_stats: false,
        },
        EarlyErrorKind::NoEnabledProvider => EarlyErrorContract {
            status: StatusCode::SERVICE_UNAVAILABLE,
            error_code: GatewayErrorCode::NoEnabledProvider.as_str(),
            error_category: None,
            excluded_from_stats: false,
        },
        // 500 (matches status_override_for_error_code's mapping for
        // GW_INTERNAL_ERROR) rather than the 400/invalid-cli-key class these
        // errors used to be misfiled under.
        EarlyErrorKind::ProviderSelectionFailed => EarlyErrorContract {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            error_code: GatewayErrorCode::InternalError.as_str(),
            error_category: Some(ErrorCategory::SystemError.as_str()),
            excluded_from_stats: false,
        },
    }
}

// ---------------------------------------------------------------------------
// Special settings helpers
// ---------------------------------------------------------------------------

pub(super) fn push_special_setting(special_settings: &SpecialSettings, setting: serde_json::Value) {
    response_fixer::push_special_setting(special_settings, setting);
}

// ---------------------------------------------------------------------------
// Early-error logging context
// ---------------------------------------------------------------------------

pub(super) struct EarlyErrorLogCtx<'a, R: tauri::Runtime = tauri::Wry> {
    telemetry: &'a crate::gateway::proxy::telemetry::RequestTelemetryState,
    internal_source: Option<crate::gateway::GatewayInternalSource>,
    pub(super) state: &'a GatewayAppState<R>,
    pub(super) trace_id: &'a str,
    pub(super) cli_key: &'a str,
    pub(super) method_hint: &'a str,
    pub(super) forwarded_path: &'a str,
    pub(super) observe: bool,
    pub(super) query: Option<&'a str>,
    pub(super) duration_ms: u128,
    pub(super) created_at_ms: i64,
    pub(super) created_at: i64,
}

pub(super) fn build_early_error_log_ctx<'a, R: tauri::Runtime>(
    ctx: &'a super::middleware::ProxyContext<R>,
) -> EarlyErrorLogCtx<'a, R> {
    EarlyErrorLogCtx {
        telemetry: &ctx.telemetry,
        internal_source: ctx.internal_source,
        state: &ctx.state,
        trace_id: &ctx.trace_id,
        cli_key: &ctx.cli_key,
        method_hint: &ctx.method_hint,
        forwarded_path: &ctx.forwarded_path,
        observe: ctx.observe_request,
        query: ctx.query.as_deref(),
        duration_ms: ctx.started.elapsed().as_millis(),
        created_at_ms: ctx.created_at_ms,
        created_at: ctx.created_at,
    }
}

fn build_early_error_log_ctx_from_request<'a, R: tauri::Runtime>(
    ctx: &'a crate::gateway::proxy::request_context::RequestContext<R>,
) -> EarlyErrorLogCtx<'a, R> {
    EarlyErrorLogCtx {
        telemetry: &ctx.telemetry,
        internal_source: ctx.internal_source,
        state: &ctx.state,
        trace_id: &ctx.trace_id,
        cli_key: &ctx.cli_key,
        method_hint: &ctx.method_hint,
        forwarded_path: &ctx.forwarded_path,
        observe: ctx.observe_request,
        query: ctx.query.as_deref(),
        duration_ms: ctx.started.elapsed().as_millis(),
        created_at_ms: ctx.created_at_ms,
        created_at: ctx.created_at,
    }
}

pub(in crate::gateway::proxy) async fn respond_no_enabled_provider_after_limit_exclusions<
    R: tauri::Runtime,
>(
    ctx: &crate::gateway::proxy::request_context::RequestContext<R>,
    limit_exclusion_count: usize,
    requested_model: Option<String>,
) -> Response {
    response_fixer::push_special_setting(
        &ctx.special_settings,
        serde_json::json!({
            "type": "provider_selection_diagnostic",
            "scope": "request",
            "hit": true,
            "reason": "no_enabled_provider",
            "clearedReason": "all_candidates_limit_excluded_during_gate_recheck",
            "cliKey": ctx.cli_key.as_str(),
            "limitExclusionCount": limit_exclusion_count,
        }),
    );
    let contract = early_error_contract(EarlyErrorKind::NoEnabledProvider);
    let message = if let Some(internal) = ctx.internal_context.as_ref() {
        format!(
            "指定供应商已达消费限额或 OAuth 剩余额度不足 (provider_id={})",
            internal.pinned_provider_id
        )
    } else {
        format!("no enabled provider for cli_key={}", ctx.cli_key)
    };
    let special_settings_json = response_fixer::special_settings_json(&ctx.special_settings);
    let log_ctx = build_early_error_log_ctx_from_request(ctx);
    respond_early_error_with_enqueue(
        &log_ctx,
        contract,
        message,
        special_settings_json,
        ctx.session_id.clone(),
        requested_model,
    )
    .await
}

// ---------------------------------------------------------------------------
// Early-error response builders
// ---------------------------------------------------------------------------

fn build_early_error_response(
    trace_id: &str,
    contract: EarlyErrorContract,
    message: String,
) -> Response {
    error_response(
        contract.status,
        trace_id.to_string(),
        contract.error_code,
        message,
        vec![],
    )
}

fn early_error_request_end_args<'a, R: tauri::Runtime>(
    ctx: &'a EarlyErrorLogCtx<'a, R>,
    contract: EarlyErrorContract,
    special_settings_json: Option<String>,
    session_id: Option<String>,
    requested_model: Option<String>,
) -> RequestEndArgs<'a, R> {
    RequestEndArgs::from_context(RequestEndContextArgs {
        oauth_cost_source_provider_id: ctx.telemetry.oauth_cost_source_provider_id(),
        internal_source: ctx.internal_source,
        request_telemetry_json: ctx.telemetry.json(None),
        deps: RequestEndDeps::new(
            &ctx.state.app,
            &ctx.state.db,
            &ctx.state.log_tx,
            &ctx.state.active_requests,
        ),
        trace_id: ctx.trace_id,
        cli_key: ctx.cli_key,
        method: ctx.method_hint,
        path: ctx.forwarded_path,
        observe: ctx.observe,
        query: ctx.query,
        excluded_from_stats: contract.excluded_from_stats,
        duration_ms: ctx.duration_ms,
        attempts: &[],
        special_settings_json,
        session_id,
        requested_model,
        created_at_ms: ctx.created_at_ms,
        created_at: ctx.created_at,
    })
    .with_completion(RequestCompletion::failure(
        contract.status.as_u16(),
        contract.error_category,
        contract.error_code,
    ))
}

pub(super) async fn respond_early_error_with_enqueue<R: tauri::Runtime>(
    ctx: &EarlyErrorLogCtx<'_, R>,
    contract: EarlyErrorContract,
    message: String,
    special_settings_json: Option<String>,
    session_id: Option<String>,
    requested_model: Option<String>,
) -> Response {
    let resp = build_early_error_response(ctx.trace_id, contract, message);
    emit_request_event_and_enqueue_request_log(early_error_request_end_args(
        ctx,
        contract,
        special_settings_json,
        session_id,
        requested_model,
    ))
    .await;
    resp
}

pub(super) fn respond_early_error_with_spawn<R: tauri::Runtime>(
    ctx: &EarlyErrorLogCtx<'_, R>,
    contract: EarlyErrorContract,
    message: String,
    special_settings_json: Option<String>,
    session_id: Option<String>,
    requested_model: Option<String>,
) -> Response {
    let resp = build_early_error_response(ctx.trace_id, contract, message);
    emit_request_event_and_spawn_request_log(early_error_request_end_args(
        ctx,
        contract,
        special_settings_json,
        session_id,
        requested_model,
    ));
    resp
}

pub(super) fn respond_invalid_cli_key_with_spawn<R: tauri::Runtime>(
    ctx: &EarlyErrorLogCtx<'_, R>,
    special_settings_json: Option<String>,
    session_id: Option<String>,
    requested_model: Option<String>,
    err: String,
) -> Response {
    let contract = early_error_contract(EarlyErrorKind::InvalidCliKey);
    respond_early_error_with_spawn(
        ctx,
        contract,
        err,
        special_settings_json,
        session_id,
        requested_model,
    )
}

pub(super) fn respond_provider_selection_failed_with_spawn<R: tauri::Runtime>(
    ctx: &EarlyErrorLogCtx<'_, R>,
    special_settings_json: Option<String>,
    session_id: Option<String>,
    requested_model: Option<String>,
    err: String,
) -> Response {
    let contract = early_error_contract(EarlyErrorKind::ProviderSelectionFailed);
    respond_early_error_with_spawn(
        ctx,
        contract,
        err,
        special_settings_json,
        session_id,
        requested_model,
    )
}
