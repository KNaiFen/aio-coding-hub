use super::provider_order;
use crate::gateway::proxy::codex_alpha_search;
use crate::gateway::proxy::failover::should_reuse_provider;
use crate::gateway::runtime::GatewayAppState;
use crate::providers;
use crate::{circuit_breaker, session_manager};

pub(super) struct ProviderSelection {
    pub(super) route_generation: session_manager::SessionRouteGeneration,
    pub(super) effective_sort_mode_id: Option<i64>,
    pub(super) effective_sort_mode_uuid: Option<String>,
    pub(super) providers: Vec<providers::ProviderForGateway>,
    pub(super) sort_mode_members: Vec<providers::ProviderForGateway>,
    pub(super) bound_provider_order: Option<Vec<i64>>,
    pub(super) active_sort_mode_id: Option<i64>,
    pub(super) session_bound_sort_mode_id: Option<Option<i64>>,
}

pub(super) fn select_providers_with_session_binding<R: tauri::Runtime>(
    state: &GatewayAppState<R>,
    cli_key: &str,
    session_id: Option<&str>,
    created_at: i64,
    enable_session_reuse: bool,
) -> crate::shared::error::AppResult<ProviderSelection> {
    let route_generation = state.session.capture_route_generation(cli_key);
    let bound_sort_mode_id = if enable_session_reuse {
        session_id.and_then(|sid| {
            state
                .session
                .get_bound_sort_mode_id(cli_key, sid, route_generation, created_at)
        })
    } else {
        None
    };

    let (active_sort_mode_id, selection) = match bound_sort_mode_id {
        Some(sort_mode_id) => {
            let active_sort_mode_id =
                providers::active_sort_mode_id_for_gateway(&state.db, cli_key)?;
            let selection = providers::list_enabled_for_gateway_in_mode_selection(
                &state.db,
                cli_key,
                sort_mode_id,
            )?;
            (active_sort_mode_id, selection)
        }
        None => {
            let selection =
                providers::list_enabled_for_gateway_using_active_mode(&state.db, cli_key)?;
            (selection.sort_mode_id, selection)
        }
    };
    let effective_sort_mode_id = selection.sort_mode_id;
    let effective_sort_mode_uuid = selection.sort_mode_uuid;
    let mut providers = selection.providers;
    let sort_mode_members = if effective_sort_mode_id.is_some() {
        providers.clone()
    } else {
        Vec::new()
    };

    let mut bound_provider_order: Option<Vec<i64>> = None;
    if enable_session_reuse {
        if let Some(sid) = session_id {
            let provider_order: Vec<i64> = providers.iter().map(|p| p.id).collect();
            state.session.bind_sort_mode(
                cli_key,
                sid,
                route_generation,
                effective_sort_mode_id,
                Some(provider_order),
                created_at,
            );

            bound_provider_order =
                state
                    .session
                    .get_bound_provider_order(cli_key, sid, route_generation, created_at);

            if let Some(order) = bound_provider_order.as_deref() {
                provider_order::reorder_providers_by_bound_order(&mut providers, order);
            }
        }
    }

    Ok(ProviderSelection {
        route_generation,
        effective_sort_mode_id,
        effective_sort_mode_uuid,
        providers,
        sort_mode_members,
        bound_provider_order,
        active_sort_mode_id,
        session_bound_sort_mode_id: bound_sort_mode_id,
    })
}

pub(super) fn resolve_session_routing_decision(
    cli_key: &str,
    headers: &axum::http::HeaderMap,
    introspection_json: Option<&serde_json::Value>,
    is_claude_count_tokens: bool,
    is_codex_alpha_search: bool,
) -> SessionRoutingDecision {
    if is_codex_alpha_search {
        // SearchRequest.id is the Codex conversation ID, even for commands-only requests.
        let session_id = codex_alpha_search::session_id(introspection_json);
        return SessionRoutingDecision {
            allow_session_reuse: session_id.is_some(),
            session_id,
        };
    }

    let extracted_session_id =
        session_manager::SessionManager::extract_session_id_from_json(headers, introspection_json);

    let session_id = if is_claude_count_tokens {
        None
    } else {
        extracted_session_id.map(|id| {
            const CONVERSATION_ESCAPE: &str = "codex_responses:";
            if cli_key == "codex"
                && (id.starts_with(codex_alpha_search::SESSION_PREFIX)
                    || id.starts_with(CONVERSATION_ESCAPE))
            {
                format!("{CONVERSATION_ESCAPE}{id}")
            } else {
                id
            }
        })
    };

    let allow_session_reuse = if is_claude_count_tokens {
        false
    } else {
        should_reuse_provider(introspection_json)
    };

    SessionRoutingDecision {
        session_id,
        allow_session_reuse,
    }
}

pub(super) fn apply_session_reuse_provider_binding(
    allow_session_reuse: bool,
    providers: &mut [providers::ProviderForGateway],
    bound_provider_id: Option<i64>,
    bound_provider_order: Option<&[i64]>,
) -> Option<i64> {
    if !allow_session_reuse {
        return None;
    }
    let bound_provider_id = bound_provider_id?;

    provider_order::apply_session_provider_preference(
        providers,
        bound_provider_id,
        bound_provider_order,
    )
}

#[allow(clippy::too_many_arguments)]
pub(super) fn resolve_session_bound_provider_id(
    session: &session_manager::SessionManager,
    circuit: &circuit_breaker::CircuitBreaker,
    cli_key: &str,
    session_id: Option<&str>,
    route_generation: session_manager::SessionRouteGeneration,
    created_at: i64,
    enable_session_reuse: bool,
    allow_session_reuse: bool,
    providers: &mut [providers::ProviderForGateway],
    bound_provider_order: Option<&[i64]>,
) -> Option<i64> {
    if !enable_session_reuse {
        return None;
    }

    let bound_provider_id = session_id
        .and_then(|sid| session.get_bound_provider(cli_key, sid, route_generation, created_at));

    if allow_session_reuse {
        if let (Some(session_id), Some(bound_provider_id)) = (session_id, bound_provider_id) {
            if !providers.iter().any(|p| p.id == bound_provider_id) {
                // The bound provider is no longer eligible for the current session's provider list
                // (e.g. sort_mode/provider membership changed). Clear the stale binding so it
                // cannot bypass selection constraints.
                session.clear_bound_provider(cli_key, session_id, route_generation, created_at);
            } else {
                let allow = circuit.should_allow(bound_provider_id, created_at).allow;
                if !allow {
                    // Keep the provider in the candidate list so the common failover gate owns
                    // the authoritative circuit decision and records the skipped attempt.
                    return None;
                }
            }
        }
    }

    apply_session_reuse_provider_binding(
        allow_session_reuse,
        providers,
        bound_provider_id,
        bound_provider_order,
    )
}

pub(super) struct SessionRoutingDecision {
    pub(super) session_id: Option<String>,
    pub(super) allow_session_reuse: bool,
}

#[cfg(test)]
mod tests;
