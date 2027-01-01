//! Usage: Running gateway instance and router state.

use crate::shared::mutex_ext::MutexExt;
use crate::{circuit_breaker, db, request_logs, session_manager};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tokio::sync::oneshot;

use super::access_token::GatewayAccessControl;
use super::active_requests::{ActiveRequestFinishReason, ActiveRequestRegistry};
use super::background_tasks::GatewayBackgroundTasks;
use super::codex_session_id::CodexSessionIdCache;
use super::events::emit_circuit_transition;
use super::proxy::{ProviderBaseUrlPingCache, RecentErrorCache};
use super::{GatewayProviderCircuitStatus, GatewayStatus};

pub(crate) struct GatewayAppState<R: tauri::Runtime = tauri::Wry> {
    pub(super) app: tauri::AppHandle<R>,
    pub(super) db: db::Db,
    pub(super) log_tx: tokio::sync::mpsc::Sender<request_logs::RequestLogInsert>,
    pub(super) circuit: Arc<circuit_breaker::CircuitBreaker>,
    pub(super) session: Arc<session_manager::SessionManager>,
    pub(super) codex_session_cache: Arc<Mutex<CodexSessionIdCache>>,
    pub(super) recent_errors: Arc<Mutex<RecentErrorCache>>,
    pub(super) latency_cache: Arc<Mutex<ProviderBaseUrlPingCache>>,
    pub(super) provider_enable_gate: Arc<ProviderEnableGate>,
    pub(super) iq_quarantine_gate: Arc<ProviderIqQuarantineGate>,
    #[cfg(test)]
    pub(super) http_client_override: Option<reqwest::Client>,
    pub(super) active_requests: Arc<ActiveRequestRegistry>,
    pub(super) access_control: GatewayAccessControl,
}

impl<R: tauri::Runtime> Clone for GatewayAppState<R> {
    fn clone(&self) -> Self {
        Self {
            app: self.app.clone(),
            db: self.db.clone(),
            log_tx: self.log_tx.clone(),
            circuit: self.circuit.clone(),
            session: self.session.clone(),
            codex_session_cache: self.codex_session_cache.clone(),
            recent_errors: self.recent_errors.clone(),
            latency_cache: self.latency_cache.clone(),
            provider_enable_gate: self.provider_enable_gate.clone(),
            iq_quarantine_gate: self.iq_quarantine_gate.clone(),
            #[cfg(test)]
            http_client_override: self.http_client_override.clone(),
            active_requests: self.active_requests.clone(),
            access_control: self.access_control.clone(),
        }
    }
}

#[derive(Debug, Default)]
pub(crate) struct ProviderEnableGate {
    disabled_provider_ids: Mutex<HashSet<i64>>,
}

impl ProviderEnableGate {
    pub(crate) fn allows(&self, provider_id: i64) -> bool {
        !self
            .disabled_provider_ids
            .lock_or_recover()
            .contains(&provider_id)
    }

    pub(crate) fn set_enabled(&self, provider_id: i64, enabled: bool) {
        if provider_id <= 0 {
            return;
        }

        let mut disabled = self.disabled_provider_ids.lock_or_recover();
        if enabled {
            disabled.remove(&provider_id);
        } else {
            disabled.insert(provider_id);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct IqQuarantineGateEntry {
    pub(crate) expires_at_unix: Option<i64>,
}

#[derive(Debug, Default)]
pub(crate) struct ProviderIqQuarantineGate {
    entries: Mutex<HashMap<i64, IqQuarantineGateEntry>>,
}

impl ProviderIqQuarantineGate {
    pub(crate) fn load_entries(&self, entries: Vec<(i64, Option<i64>)>, now_unix: i64) {
        let mut loaded = self.entries.lock_or_recover();
        loaded.clear();
        loaded.extend(
            entries
                .into_iter()
                .filter(|(id, expiry)| *id > 0 && expiry.is_none_or(|expiry| expiry > now_unix))
                .map(|(id, expires_at_unix)| (id, IqQuarantineGateEntry { expires_at_unix })),
        );
    }

    pub(crate) fn set_quarantined(&self, provider_id: i64, expires_at_unix: Option<i64>) -> bool {
        let entry = IqQuarantineGateEntry { expires_at_unix };
        self.entries.lock_or_recover().insert(provider_id, entry) != Some(entry)
    }

    pub(crate) fn clear_quarantine(&self, provider_id: i64) -> bool {
        self.entries
            .lock_or_recover()
            .remove(&provider_id)
            .is_some()
    }

    pub(crate) fn allows(&self, provider_id: i64, now_unix: i64) -> bool {
        self.check(provider_id, now_unix).is_none()
    }

    pub(crate) fn check(&self, provider_id: i64, now_unix: i64) -> Option<IqQuarantineGateEntry> {
        let mut entries = self.entries.lock_or_recover();
        if entries.get(&provider_id).is_some_and(|entry| {
            entry
                .expires_at_unix
                .is_some_and(|expiry| expiry <= now_unix)
        }) {
            entries.remove(&provider_id);
            return None;
        }
        entries.get(&provider_id).copied()
    }
}

impl<R: tauri::Runtime> GatewayAppState<R> {
    pub(in crate::gateway) fn provider_client(
        &self,
        route: &super::http_client::ResolvedProxyRoute,
        has_custom_headers: bool,
    ) -> Result<reqwest::Client, String> {
        #[cfg(test)]
        if let Some(client) = self
            .http_client_override
            .as_ref()
            .filter(|_| !has_custom_headers)
        {
            route.fingerprint()?;
            return Ok(client.clone());
        }
        super::http_client::gateway_pool_client(route, has_custom_headers)
    }

    pub(in crate::gateway) fn provider_client_with_proxy_policy(
        &self,
        route: &super::http_client::ResolvedProxyRoute,
        has_custom_headers: bool,
        target: &reqwest::Url,
        http_protocol: crate::providers::ProviderHttpProtocol,
    ) -> Result<(reqwest::Client, super::http_client::ProxyPolicySnapshot), String> {
        #[cfg(test)]
        if let Some(client) = self
            .http_client_override
            .as_ref()
            .filter(|_| !has_custom_headers)
        {
            route.fingerprint()?;
            return Ok((
                client.clone(),
                super::http_client::ProxyPolicySnapshot::DIRECT,
            ));
        }
        super::http_client::get_gateway_client_for_route(
            route,
            has_custom_headers,
            target,
            http_protocol,
        )
    }
}

#[cfg(test)]
impl GatewayAppState {
    #[cfg(test)]
    pub(in crate::gateway) fn current_client() -> reqwest::Client {
        let route = super::http_client::resolve_provider_proxy(
            crate::providers::ProviderProxyMode::FollowDefault,
            None,
        );
        super::http_client::gateway_pool_client(&route, false).unwrap()
    }
}

pub(crate) type GatewayRuntimeHandles = (
    oneshot::Sender<()>,
    tauri::async_runtime::JoinHandle<()>,
    tauri::async_runtime::JoinHandle<()>,
    tauri::async_runtime::JoinHandle<()>,
    tokio::sync::watch::Sender<bool>,
    tauri::async_runtime::JoinHandle<()>,
);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct GatewayRouteRuntimeClearResult {
    pub(crate) cleared_sessions: usize,
    pub(crate) cleared_recent_errors: usize,
}

pub(super) struct GatewayRuntimeInit {
    pub(super) app_state: Option<GatewayAppState>,
    pub(super) port: u16,
    pub(super) base_url: String,
    pub(super) listen_addr: String,
    pub(super) circuit: Arc<circuit_breaker::CircuitBreaker>,
    pub(super) session: Arc<session_manager::SessionManager>,
    pub(super) recent_errors: Arc<Mutex<RecentErrorCache>>,
    pub(super) provider_enable_gate: Arc<ProviderEnableGate>,
    pub(super) iq_quarantine_gate: Arc<ProviderIqQuarantineGate>,
    pub(super) active_requests: Arc<ActiveRequestRegistry>,
    pub(super) shutdown: oneshot::Sender<()>,
    pub(super) task: tauri::async_runtime::JoinHandle<()>,
    pub(super) background_tasks: GatewayBackgroundTasks,
}

pub(crate) struct GatewayRuntime {
    app_state: Option<GatewayAppState>,
    port: u16,
    base_url: String,
    listen_addr: String,
    circuit: Arc<circuit_breaker::CircuitBreaker>,
    session: Arc<session_manager::SessionManager>,
    recent_errors: Arc<Mutex<RecentErrorCache>>,
    provider_enable_gate: Arc<ProviderEnableGate>,
    iq_quarantine_gate: Arc<ProviderIqQuarantineGate>,
    active_requests: Arc<ActiveRequestRegistry>,
    shutdown: oneshot::Sender<()>,
    task: tauri::async_runtime::JoinHandle<()>,
    background_tasks: GatewayBackgroundTasks,
}

impl GatewayRuntime {
    pub(super) fn new(init: GatewayRuntimeInit) -> Self {
        Self {
            app_state: init.app_state,
            port: init.port,
            base_url: init.base_url,
            listen_addr: init.listen_addr,
            circuit: init.circuit,
            session: init.session,
            recent_errors: init.recent_errors,
            provider_enable_gate: init.provider_enable_gate,
            iq_quarantine_gate: init.iq_quarantine_gate,
            active_requests: init.active_requests,
            shutdown: init.shutdown,
            task: init.task,
            background_tasks: init.background_tasks,
        }
    }

    pub(crate) fn app_state_clone(&self) -> Option<GatewayAppState> {
        self.app_state.clone()
    }

    pub(crate) fn status(&self) -> GatewayStatus {
        GatewayStatus {
            running: true,
            port: Some(self.port),
            base_url: Some(self.base_url.clone()),
            listen_addr: Some(self.listen_addr.clone()),
        }
    }

    pub(crate) fn active_sessions(
        &self,
        now_unix: i64,
        limit: usize,
    ) -> Vec<session_manager::ActiveSessionSnapshot> {
        self.session.list_active(now_unix, limit)
    }

    #[cfg(test)]
    pub(crate) fn active_session_count(&self, now_unix: i64) -> usize {
        self.session.active_count(now_unix)
    }

    pub(crate) fn clear_cli_session_bindings(&self, cli_key: &str) -> usize {
        self.session.clear_cli_bindings(cli_key)
    }

    pub(crate) fn clear_all_session_bindings(&self) -> usize {
        self.session.clear_all_bindings()
    }

    pub(crate) fn set_provider_enabled(&self, provider_id: i64, enabled: bool) {
        self.provider_enable_gate.set_enabled(provider_id, enabled);
    }

    pub(crate) fn set_iq_quarantined(&self, provider_id: i64, expires_at_unix: Option<i64>) {
        if self
            .iq_quarantine_gate
            .set_quarantined(provider_id, expires_at_unix)
        {
            self.clear_recent_errors();
        }
    }

    pub(crate) fn clear_iq_quarantine(&self, provider_id: i64) {
        if self.iq_quarantine_gate.clear_quarantine(provider_id) {
            self.clear_recent_errors();
        }
    }

    pub(crate) fn clear_recent_errors(&self) -> usize {
        self.recent_errors.lock_or_recover().clear()
    }

    pub(crate) fn clear_cli_route_runtime_state(
        &self,
        cli_key: &str,
    ) -> GatewayRouteRuntimeClearResult {
        GatewayRouteRuntimeClearResult {
            cleared_sessions: self.clear_cli_session_bindings(cli_key),
            cleared_recent_errors: self.clear_recent_errors(),
        }
    }

    pub(crate) fn active_requests_snapshot(
        &self,
    ) -> Vec<super::active_requests::ActiveRequestSnapshotItem> {
        self.active_requests.snapshot()
    }

    pub(crate) fn circuit_status(
        &self,
        provider_ids: &[i64],
        now_unix: i64,
    ) -> Vec<GatewayProviderCircuitStatus> {
        provider_ids
            .iter()
            .copied()
            .map(|provider_id| {
                let check = self.circuit.should_allow(provider_id, now_unix);
                let snap = check.after;
                GatewayProviderCircuitStatus {
                    provider_id,
                    state: snap.state.as_str().to_string(),
                    failure_count: snap.failure_count,
                    failure_threshold: snap.failure_threshold,
                    open_until: snap.open_until,
                    cooldown_until: snap.cooldown_until,
                }
            })
            .collect()
    }

    pub(crate) fn circuit_status_peek(
        &self,
        provider_ids: &[i64],
        now_unix: i64,
    ) -> Vec<GatewayProviderCircuitStatus> {
        provider_ids
            .iter()
            .copied()
            .map(|provider_id| {
                let check = self.circuit.peek_allow(provider_id, now_unix);
                let snap = check.after;
                GatewayProviderCircuitStatus {
                    provider_id,
                    state: snap.state.as_str().to_string(),
                    failure_count: snap.failure_count,
                    failure_threshold: snap.failure_threshold,
                    open_until: snap.open_until,
                    cooldown_until: snap.cooldown_until,
                }
            })
            .collect()
    }

    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn record_availability_probe_outcome<R: tauri::Runtime>(
        &self,
        app: Option<&tauri::AppHandle<R>>,
        trace_id: &str,
        cli_key: &str,
        provider_id: i64,
        provider_name: &str,
        provider_base_url: &str,
        now_unix: i64,
        ok: bool,
    ) -> bool {
        let mut consumed = false;
        let effects = self
            .circuit
            .record_probe_outcome_if(provider_id, now_unix, ok, |apply| {
                consumed = apply().is_some();
                true
            });
        Self::publish_availability_probe_outcome(
            app,
            trace_id,
            cli_key,
            provider_id,
            provider_name,
            provider_base_url,
            now_unix,
            effects,
        );
        consumed
    }

    pub(crate) fn availability_probe_circuit(&self) -> Arc<circuit_breaker::CircuitBreaker> {
        self.circuit.clone()
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn publish_availability_probe_outcome<R: tauri::Runtime>(
        app: Option<&tauri::AppHandle<R>>,
        trace_id: &str,
        cli_key: &str,
        provider_id: i64,
        provider_name: &str,
        provider_base_url: &str,
        now_unix: i64,
        transitions: Vec<circuit_breaker::CircuitTransition>,
    ) {
        if let Some(app) = app {
            for transition in transitions {
                emit_circuit_transition(
                    app,
                    trace_id,
                    cli_key,
                    provider_id,
                    provider_name,
                    provider_base_url,
                    &transition,
                    now_unix,
                    None,
                    None,
                );
            }
        }
    }

    pub(crate) fn circuit_is_half_open(&self, provider_id: i64, now_unix: i64) -> bool {
        self.circuit.snapshot(provider_id, now_unix).state
            == circuit_breaker::CircuitState::HalfOpen
    }

    pub(crate) fn circuit_reset_provider(&self, provider_id: i64, now_unix: i64) {
        self.circuit.reset(provider_id, now_unix);
        self.clear_recent_errors();
    }

    pub(crate) fn circuit_reset_cli(&self, provider_ids: &[i64], now_unix: i64) {
        for provider_id in provider_ids {
            self.circuit.reset(*provider_id, now_unix);
        }
        self.clear_recent_errors();
    }

    pub(crate) fn update_circuit_config(&self, failure_threshold: u32, open_duration_secs: i64) {
        self.circuit
            .update_config(circuit_breaker::CircuitBreakerConfig {
                failure_threshold,
                open_duration_secs,
            });
    }

    pub(super) fn into_handles(self) -> GatewayRuntimeHandles {
        self.active_requests
            .finish_all(ActiveRequestFinishReason::GatewayStopped);
        let (log_task, circuit_task, oauth_refresh_shutdown, oauth_refresh_task) =
            self.background_tasks.into_handles();
        (
            self.shutdown,
            self.task,
            log_task,
            circuit_task,
            oauth_refresh_shutdown,
            oauth_refresh_task,
        )
    }

    #[cfg(test)]
    pub(crate) fn for_probe_tests(rt: &tokio::runtime::Runtime) -> Self {
        Self::for_tests(
            rt,
            Arc::new(session_manager::SessionManager::new()),
            Arc::new(Mutex::new(RecentErrorCache::default())),
        )
    }

    #[cfg(test)]
    pub(super) fn set_test_listener(&mut self, addr: std::net::SocketAddr) {
        self.port = addr.port();
        self.base_url = format!("http://{addr}");
        self.listen_addr = addr.to_string();
    }

    #[cfg(test)]
    pub(super) fn for_tests(
        rt: &tokio::runtime::Runtime,
        session: Arc<session_manager::SessionManager>,
        recent_errors: Arc<Mutex<RecentErrorCache>>,
    ) -> Self {
        let circuit = Arc::new(circuit_breaker::CircuitBreaker::new(
            circuit_breaker::CircuitBreakerConfig::default(),
            std::collections::HashMap::new(),
            None,
        ));
        let (shutdown, _shutdown_rx) = oneshot::channel();

        Self {
            app_state: None,
            port: 1,
            base_url: "http://127.0.0.1:1".to_string(),
            listen_addr: "127.0.0.1:1".to_string(),
            circuit,
            session,
            recent_errors,
            provider_enable_gate: Arc::new(ProviderEnableGate::default()),
            iq_quarantine_gate: Arc::new(ProviderIqQuarantineGate::default()),
            active_requests: Arc::new(ActiveRequestRegistry::default()),
            shutdown,
            task: tauri::async_runtime::JoinHandle::Tokio(rt.spawn(async {})),
            background_tasks: GatewayBackgroundTasks::for_tests(rt),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gateway::active_requests::ActiveRequestStart;

    fn active_request_start(trace_id: &str) -> ActiveRequestStart {
        ActiveRequestStart {
            trace_id: trace_id.to_string(),
            cli_key: "codex".to_string(),
            method: "POST".to_string(),
            path: "/v1/responses".to_string(),
            query: None,
            session_id: Some("sess-runtime".to_string()),
            requested_model: Some("gpt-5".to_string()),
            special_settings_json: None,
            internal_source: None,
            created_at_ms: 1_700_000_000_000,
        }
    }

    #[test]
    fn into_handles_finishes_active_requests() {
        let rt = tokio::runtime::Runtime::new().expect("runtime");
        let session = Arc::new(session_manager::SessionManager::new());
        let recent_errors = Arc::new(Mutex::new(RecentErrorCache::default()));
        let runtime = GatewayRuntime::for_tests(&rt, session, recent_errors);
        let active_requests = runtime.active_requests.clone();
        active_requests.register(active_request_start("trace-runtime-active"));

        assert_eq!(active_requests.snapshot().len(), 1);
        let _handles = runtime.into_handles();

        assert!(active_requests.snapshot().is_empty());
    }

    #[test]
    fn provider_enable_gate_tracks_runtime_switch_changes() {
        let gate = ProviderEnableGate::default();

        assert!(gate.allows(7));
        gate.set_enabled(7, false);
        assert!(!gate.allows(7));
        assert!(gate.allows(8));

        gate.set_enabled(7, true);
        assert!(gate.allows(7));
    }

    #[test]
    fn iq_quarantine_gate_loads_updates_and_lazily_expires_entries() {
        let gate = ProviderIqQuarantineGate::default();
        gate.load_entries(vec![(1, None), (2, Some(10)), (3, Some(11))], 10);
        assert!(!gate.allows(1, 10));
        assert!(gate.allows(2, 10));
        assert!(!gate.allows(3, 10));
        assert_eq!(gate.check(3, 11), None);
        gate.set_quarantined(4, Some(20));
        assert_eq!(gate.check(4, 19).unwrap().expires_at_unix, Some(20));
        gate.clear_quarantine(4);
        assert!(gate.allows(4, 19));
    }

    fn availability_runtime() -> (tokio::runtime::Runtime, GatewayRuntime) {
        let runtime = tokio::runtime::Runtime::new().expect("runtime");
        let gateway = GatewayRuntime::for_tests(
            &runtime,
            Arc::new(session_manager::SessionManager::new()),
            Arc::new(Mutex::new(RecentErrorCache::default())),
        );
        (runtime, gateway)
    }

    fn record_availability_probe_outcome(
        gateway: &GatewayRuntime,
        provider_id: i64,
        now_unix: i64,
        ok: bool,
    ) -> bool {
        gateway.record_availability_probe_outcome(
            None::<&tauri::AppHandle<tauri::Wry>>,
            "availability-probe:test",
            "codex",
            provider_id,
            "Provider test",
            "https://provider.test",
            now_unix,
            ok,
        )
    }

    #[test]
    fn availability_success_does_not_shorten_an_open_circuit() {
        let (_runtime, gateway) = availability_runtime();
        let provider_id = 7;
        let now = 1_000;
        gateway.update_circuit_config(1, 60);
        gateway.circuit.record_failure(provider_id, now, None);
        let before = gateway.circuit.snapshot(provider_id, now);

        assert!(!record_availability_probe_outcome(
            &gateway,
            provider_id,
            now + 1,
            true,
        ));

        let after = gateway.circuit.snapshot(provider_id, now + 1);
        assert_eq!(after.state, circuit_breaker::CircuitState::Open);
        assert_eq!(after.failure_count, before.failure_count);
        assert_eq!(after.open_until, before.open_until);
    }

    #[test]
    fn availability_success_closes_only_after_three_half_open_results() {
        let (_runtime, gateway) = availability_runtime();
        let provider_id = 8;
        let now = 1_000;
        gateway.update_circuit_config(1, 60);
        gateway.circuit.record_failure(provider_id, now, None);
        let open_until = gateway
            .circuit
            .snapshot(provider_id, now)
            .open_until
            .expect("open_until");

        assert!(record_availability_probe_outcome(
            &gateway,
            provider_id,
            open_until,
            true,
        ));
        assert_eq!(
            gateway.circuit.snapshot(provider_id, open_until).state,
            circuit_breaker::CircuitState::HalfOpen
        );
        assert!(record_availability_probe_outcome(
            &gateway,
            provider_id,
            open_until + 1,
            true,
        ));
        assert_eq!(
            gateway.circuit.snapshot(provider_id, open_until + 1).state,
            circuit_breaker::CircuitState::HalfOpen
        );
        assert!(record_availability_probe_outcome(
            &gateway,
            provider_id,
            open_until + 2,
            true,
        ));
        assert_eq!(
            gateway.circuit.snapshot(provider_id, open_until + 2).state,
            circuit_breaker::CircuitState::Closed
        );
    }

    #[test]
    fn availability_failure_reopens_a_half_open_circuit() {
        let (_runtime, gateway) = availability_runtime();
        let provider_id = 9;
        let now = 1_000;
        gateway.update_circuit_config(1, 60);
        gateway.circuit.record_failure(provider_id, now, None);
        let open_until = gateway
            .circuit
            .snapshot(provider_id, now)
            .open_until
            .expect("open_until");

        assert!(record_availability_probe_outcome(
            &gateway,
            provider_id,
            open_until,
            false,
        ));

        let after = gateway.circuit.snapshot(provider_id, open_until);
        assert_eq!(after.state, circuit_breaker::CircuitState::Open);
        assert!(after.open_until.is_some_and(|until| until > open_until));
    }

    #[test]
    fn availability_outcomes_do_not_clear_closed_failure_history() {
        let (_runtime, gateway) = availability_runtime();
        let provider_id = 10;
        let now = 1_000;
        gateway.update_circuit_config(2, 60);
        gateway.circuit.record_failure(provider_id, now, None);

        assert!(!record_availability_probe_outcome(
            &gateway,
            provider_id,
            now + 1,
            true,
        ));

        let after = gateway.circuit.snapshot(provider_id, now + 1);
        assert_eq!(after.state, circuit_breaker::CircuitState::Closed);
        assert_eq!(after.failure_count, 1);
    }
}
