pub(crate) mod access_token;
pub(crate) mod active_requests;
mod background_tasks;
mod billing_header_rectifier;
mod binder;
mod claude_metadata_user_id_injection;
pub(crate) mod cli_auth;
mod codex_session_id;
mod configured_model_route;
pub(crate) mod control_service;
pub(crate) mod events;
mod gemini_function_id_rectifier;
pub(crate) mod http_client;
pub(crate) mod listen;
pub(crate) mod manager;
mod model_route_mapping;
pub(crate) mod oauth;
pub(crate) mod observation;
mod proxy;
mod reactive_rectifier;
mod response_fixer;
mod response_input_rectifier;
mod routes;
pub(crate) mod runtime;
pub(crate) mod session_manager;
mod streams;
mod thinking_budget_rectifier;
mod thinking_effort_conflict_rectifier;
mod thinking_signature_rectifier;
mod upstream_fingerprint;
mod upstream_identity;
pub(crate) mod util;
mod warmup;

#[cfg(test)]
pub(crate) use routes::tests::gateway_state as mock_gateway_app_state;

use crate::settings;
use serde::Serialize;

/// Gives the integration suite the production router, log writer, and active snapshot.
#[doc(hidden)]
pub fn request_telemetry_test_router<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<(
    axum::Router,
    tauri::async_runtime::JoinHandle<()>,
    impl Fn() -> serde_json::Value + Send + Sync + 'static,
)>
where
    R::Handle: Unpin,
{
    use std::sync::{Arc, Mutex};

    let db = crate::db::init(app)?;
    let (log_tx, writer) = crate::request_logs::start_buffered_writer(app.clone(), db.clone());
    let active_requests = Arc::new(active_requests::ActiveRequestRegistry::default());
    let circuit_initial = crate::provider_circuit_breakers::load_all(&db)?;
    let iq_quarantine_gate = Arc::new(runtime::ProviderIqQuarantineGate::default());
    let now_unix = crate::shared::time::now_unix_seconds();
    let entries = crate::domain::iq_test::store::load_quarantines(&db, now_unix)?;
    iq_quarantine_gate.load_entries(entries, now_unix);
    let router = routes::build_router(runtime::GatewayAppState {
        app: app.clone(),
        db,
        log_tx,
        circuit: Arc::new(crate::circuit_breaker::CircuitBreaker::new(
            crate::circuit_breaker::CircuitBreakerConfig::default(),
            circuit_initial,
            None,
        )),
        session: Arc::new(session_manager::SessionManager::new()),
        codex_session_cache: Arc::new(Mutex::new(codex_session_id::CodexSessionIdCache::default())),
        recent_errors: Arc::new(Mutex::new(proxy::RecentErrorCache::default())),
        latency_cache: Arc::new(Mutex::new(proxy::ProviderBaseUrlPingCache::default())),
        provider_enable_gate: Arc::new(runtime::ProviderEnableGate::default()),
        iq_quarantine_gate,
        #[cfg(test)]
        http_client_override: None,
        active_requests: Arc::clone(&active_requests),
        access_control: access_token::GatewayAccessControl::default(),
    });
    let snapshot = move || serde_json::to_value(active_requests.snapshot()).unwrap();
    Ok((router, writer, snapshot))
}

#[derive(Debug, Clone, Serialize, specta::Type, Default, PartialEq, Eq)]
pub struct GatewayStatus {
    pub running: bool,
    pub port: Option<u16>,
    pub base_url: Option<String>,
    pub listen_addr: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct GatewayProviderCircuitStatus {
    pub provider_id: i64,
    pub state: String,
    pub failure_count: u32,
    pub failure_threshold: u32,
    pub open_until: Option<i64>,
    pub cooldown_until: Option<i64>,
}

pub(crate) fn listen_rebind_required(
    previous: &settings::AppSettings,
    next: &settings::AppSettings,
) -> bool {
    binder::listen_rebind_required(previous, next)
}

pub(crate) fn listener_accepts_non_loopback(
    cfg: &settings::AppSettings,
) -> crate::shared::error::AppResult<bool> {
    binder::listener_accepts_non_loopback(cfg)
}

pub(crate) use proxy::protocol_bridge::probe::gemini_oauth_response as probe_gemini_oauth_response;
pub(crate) use proxy::protocol_bridge::probe::parse_codex_chatgpt_account_id as probe_codex_account_id;
pub(crate) use proxy::protocol_bridge::probe::{
    next_frame_end, validate_json as validate_probe_json, ProbeProtocol, ProbeStream,
};
pub(crate) use proxy::{
    dispatch_internal_gateway_request, GatewayInternalSource, InternalGatewayRequestContext,
    INTERNAL_BUFFERED_SSE_WIRE_LIMIT_BYTES,
};
