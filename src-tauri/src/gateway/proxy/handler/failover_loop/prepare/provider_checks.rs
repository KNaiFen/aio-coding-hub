//! Usage: Provider pre-flight check helpers (gates, base URL, OAuth, Gemini OAuth).
//!
//! These helpers are used by `provider_iterator::prepare_provider` to validate
//! and resolve provider configuration before the retry loop begins.

use super::provider_iterator::{IterationCounters, SkipReason};
use super::*;
use crate::gateway::proxy::gemini_oauth::GeminiOAuthResponseMode;

pub(super) fn skip_with_reason(
    attempts: &mut Vec<FailoverAttempt>,
    provider_id: i64,
    provider_name: &str,
    base_url: &str,
    attempt_started_ms: u128,
    reason: SkipReason,
) {
    push_skipped_provider_attempt(
        attempts,
        SkippedProviderAttempt {
            provider_id,
            provider_name,
            base_url,
            error_category: reason.error_category,
            error_code: reason.error_code,
            reason: reason.reason,
            reason_code: None,
            attempt_started_ms,
            circuit: None,
        },
    );
}

/// Identity fields derived from a provider, used by gate/check functions.
pub(super) struct ProviderIdentity<'a> {
    pub(super) provider_id: i64,
    pub(super) provider_name_base: &'a String,
    pub(super) provider_base_url_display: &'a String,
}

pub(super) async fn run_gates<R: tauri::Runtime>(
    ctx: CommonCtx<'_, R>,
    input: &RequestContext<R>,
    provider: &crate::providers::ProviderForGateway,
    identity: &ProviderIdentity<'_>,
    counters: &mut IterationCounters,
    attempts: &mut Vec<FailoverAttempt>,
) -> Option<provider_gate::ProviderGateAllow> {
    if !ctx.state.provider_enable_gate.allows(identity.provider_id) {
        push_skipped_provider_attempt(
            attempts,
            SkippedProviderAttempt {
                provider_id: identity.provider_id,
                provider_name: identity.provider_name_base,
                base_url: identity.provider_base_url_display,
                error_category: "provider_disabled",
                error_code: GatewayErrorCode::NoEnabledProvider.as_str(),
                reason: "provider skipped because the global provider switch is disabled"
                    .to_string(),
                reason_code: Some(dc::REASON_PROVIDER_DISABLED),
                attempt_started_ms: input.started.elapsed().as_millis(),
                circuit: None,
            },
        );
        return None;
    }

    let now_unix = crate::shared::time::now_unix_seconds();
    let bypass_circuit_gates = input
        .internal_context
        .as_ref()
        .is_some_and(|internal| internal.bypass_circuit_gates);
    let quarantine = if bypass_circuit_gates {
        None
    } else {
        ctx.state
            .iq_quarantine_gate
            .check(identity.provider_id, now_unix)
    };
    if let Some(entry) = quarantine {
        counters.skipped_iq_quarantined += 1;
        if let Some(expires_at_unix) = entry.expires_at_unix {
            counters.earliest_available_unix = Some(
                counters
                    .earliest_available_unix
                    .map_or(expires_at_unix, |current| current.min(expires_at_unix)),
            );
        }
        push_skipped_provider_attempt(
            attempts,
            SkippedProviderAttempt {
                provider_id: identity.provider_id,
                provider_name: identity.provider_name_base,
                base_url: identity.provider_base_url_display,
                error_category: "iq_quarantine",
                error_code: GatewayErrorCode::ProviderIqQuarantined.as_str(),
                reason: "provider skipped because IQ quarantine is active".to_string(),
                reason_code: Some(dc::REASON_IQ_QUARANTINED),
                attempt_started_ms: input.started.elapsed().as_millis(),
                circuit: None,
            },
        );
        return None;
    }

    let skipped_open_before = counters.skipped_open;
    let skipped_cooldown_before = counters.skipped_cooldown;
    let mut deny_snapshot = None;
    let gate_allow = if bypass_circuit_gates {
        Some(provider_gate::ProviderGateAllow {
            circuit_after: ctx
                .state
                .circuit
                .peek_allow(identity.provider_id, now_unix)
                .after,
            oauth_version: None,
        })
    } else {
        provider_gate::gate_provider(provider_gate::ProviderGateInput {
            ctx,
            provider_id: identity.provider_id,
            provider_name_base: identity.provider_name_base,
            provider_base_url_display: identity.provider_base_url_display,
            earliest_available_unix: &mut counters.earliest_available_unix,
            skipped_open: &mut counters.skipped_open,
            skipped_cooldown: &mut counters.skipped_cooldown,
            deny_snapshot: &mut deny_snapshot,
        })
    };
    if gate_allow.is_none() {
        let (reason_code, reason_label) = if counters.skipped_open > skipped_open_before {
            (Some(dc::REASON_CIRCUIT_OPEN), "open")
        } else if counters.skipped_cooldown > skipped_cooldown_before {
            (Some(dc::REASON_CIRCUIT_COOLDOWN), "cooldown")
        } else {
            (None, "unknown")
        };
        push_skipped_provider_attempt(
            attempts,
            SkippedProviderAttempt {
                provider_id: identity.provider_id,
                provider_name: identity.provider_name_base,
                base_url: identity.provider_base_url_display,
                error_category: "circuit_breaker",
                error_code: GatewayErrorCode::ProviderCircuitOpen.as_str(),
                reason: format!("provider skipped by circuit breaker ({reason_label})"),
                reason_code,
                attempt_started_ms: input.started.elapsed().as_millis(),
                circuit: deny_snapshot,
            },
        );
        return None;
    }

    let mut gate_allow = gate_allow?;
    let (allowed, oauth_version) =
        provider_limits::gate_provider(provider_limits::ProviderLimitsInput {
            ctx,
            provider,
            earliest_available_unix: &mut counters.earliest_available_unix,
            limit_exclusions: &mut counters.limit_exclusions,
        })
        .await;
    gate_allow.oauth_version = oauth_version;
    allowed.then_some(gate_allow)
}

pub(super) async fn resolve_base_url<R: tauri::Runtime>(
    input: &RequestContext<R>,
    provider: &crate::providers::ProviderForGateway,
    provider_id: i64,
    provider_name_base: &str,
    provider_base_url_display: &str,
    attempts: &mut Vec<FailoverAttempt>,
) -> Option<String> {
    match select_provider_base_url_for_request(
        &input.state,
        provider,
        &input.cli_key,
        input.provider_base_url_ping_cache_ttl_seconds,
    )
    .await
    {
        Ok(base_url) => {
            tracing::debug!(
                trace_id = %input.trace_id,
                cli_key = %input.cli_key,
                provider_id = provider_id,
                provider_name = %provider_name_base,
                auth_mode = %provider.auth_mode,
                base_url_resolved = %base_url,
                base_urls_count = provider.base_urls.len(),
                "resolved provider base_url for request"
            );
            Some(base_url)
        }
        Err(err) => {
            tracing::warn!(
                trace_id = %input.trace_id,
                cli_key = %input.cli_key,
                provider_id = provider_id,
                provider_name = %provider_name_base,
                "provider skipped by base_url resolution: {}",
                err
            );
            skip_with_reason(
                attempts,
                provider_id,
                provider_name_base,
                provider_base_url_display,
                input.started.elapsed().as_millis(),
                SkipReason {
                    error_category: "system",
                    error_code: GatewayErrorCode::InternalError.as_str(),
                    reason: format!("provider skipped by base_url resolution: {err}"),
                },
            );
            None
        }
    }
}
pub(super) fn resolve_oauth<R: tauri::Runtime>(
    input: &RequestContext<R>,
    provider: &crate::providers::ProviderForGateway,
    provider_id: i64,
    provider_name_base: &str,
    provider_base_url_display: &str,
    attempts: &mut Vec<FailoverAttempt>,
) -> Option<Option<&'static dyn crate::gateway::oauth::provider_trait::OAuthProvider>> {
    if provider.auth_mode != "oauth" {
        return Some(None);
    }
    match resolve_oauth_adapter_for_provider(
        &input.cli_key,
        provider.id,
        provider.oauth_provider_type.as_deref(),
    ) {
        Ok(adapter) => Some(Some(adapter)),
        Err(err) => {
            let err_text = err.to_string();
            tracing::warn!(
                trace_id = %input.trace_id,
                cli_key = %input.cli_key,
                provider_id = provider_id,
                provider_name = %provider_name_base,
                "provider skipped by oauth adapter mismatch: {}",
                err_text
            );
            skip_with_reason(
                attempts,
                provider_id,
                provider_name_base,
                provider_base_url_display,
                input.started.elapsed().as_millis(),
                SkipReason {
                    error_category: "auth",
                    error_code: GatewayErrorCode::InternalError.as_str(),
                    reason: format!("provider skipped by oauth adapter mismatch: {err_text}"),
                },
            );
            None
        }
    }
}

pub(super) struct GeminiOAuthPrepared {
    pub(super) forwarded_path: String,
    pub(super) query: Option<String>,
    pub(super) body_bytes: Bytes,
    pub(super) strip_request_content_encoding: bool,
    pub(super) response_mode: GeminiOAuthResponseMode,
}

pub(super) async fn prepare_gemini_oauth<R: tauri::Runtime>(
    input: &RequestContext<R>,
    provider: &crate::providers::ProviderForGateway,
    effective_credential: &str,
    provider_base_url_base: &mut String,
) -> Option<GeminiOAuthPrepared> {
    let route = crate::gateway::http_client::resolve_provider_proxy(
        provider.proxy_mode,
        provider.proxy_preset_uuid.as_deref(),
    );
    let client = input.state.provider_client(&route, false).ok()?;
    match gemini_oauth::prepare_upstream_request(
        &client,
        effective_credential.trim(),
        input.forwarded_path.as_str(),
        input.query.as_deref(),
        input.introspection_json.as_ref(),
        &input.body_bytes,
        input.requested_model.as_deref(),
    )
    .await
    {
        Ok(prepared) => {
            *provider_base_url_base = prepared.base_url;
            Some(GeminiOAuthPrepared {
                forwarded_path: prepared.forwarded_path,
                query: prepared.query,
                body_bytes: prepared.body_bytes,
                strip_request_content_encoding: prepared.strip_request_content_encoding,
                response_mode: prepared.response_mode,
            })
        }
        Err(err) => {
            tracing::warn!(
                trace_id = %input.trace_id,
                "provider skipped by gemini oauth request translation: {}",
                err
            );
            None
        }
    }
}
