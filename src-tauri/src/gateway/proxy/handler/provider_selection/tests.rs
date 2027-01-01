use super::{resolve_session_bound_provider_id, select_providers_with_session_binding};
use crate::circuit_breaker;
use crate::gateway::active_requests::ActiveRequestRegistry;
use crate::gateway::codex_session_id::CodexSessionIdCache;
use crate::gateway::proxy::{ProviderBaseUrlPingCache, RecentErrorCache};
use crate::gateway::runtime::{GatewayAppState, ProviderIqQuarantineGate};
use crate::{providers, session_manager};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

fn ids(items: &[providers::ProviderForGateway]) -> Vec<i64> {
    items.iter().map(|p| p.id).collect()
}

fn insert_provider(db: &crate::db::Db, name: &str, enabled: bool) -> providers::ProviderSummary {
    let provider = providers::upsert(
        db,
        providers::ProviderUpsertParams {
            proxy_mode: None,
            proxy_preset_uuid: None,
            upstream_http_protocol: None,
            upstream_request_compression: None,
            custom_headers: None,
            provider_id: None,
            cli_key: "claude".to_string(),
            name: name.to_string(),
            base_urls: vec!["https://example.com".to_string()],
            base_url_mode: providers::ProviderBaseUrlMode::Order,
            auth_mode: None,
            api_key: Some("k".to_string()),
            enabled,
            cost_multiplier: 1.0,
            priority: Some(100),
            claude_models: None,
            availability_test_model: None,
            availability_probe_enabled: false,
            availability_probe_interval_minutes: 10,
            limit_5h_usd: None,
            limit_daily_usd: None,
            daily_reset_mode: Some(providers::DailyResetMode::Fixed),
            daily_reset_time: Some("00:00:00".to_string()),
            limit_weekly_usd: None,
            limit_monthly_usd: None,
            limit_total_usd: None,
            tags: None,
            note: None,
            source_provider_id: None,
            bridge_type: None,
            stream_idle_timeout_seconds: None,
            model_mapping: None,
            extension_values: None,
            account_usage_credentials_patch: None,
            account_usage_credentials_copy_from_provider_id: None,
            upstream_retry_policy_override: None,
            upstream_retry_policy_override_specified: false,
            model_routing_policy_override: None,
            model_routing_policy_override_specified: false,
            oauth_min_remaining_percent: None,
            oauth_min_remaining_percent_specified: false,
            oauth_use_credits: None,
        },
    )
    .expect("insert provider");

    let mut provider_ids: Vec<i64> = providers::default_route_list(db, "claude")
        .expect("list default route")
        .into_iter()
        .map(|row| row.provider_id)
        .collect();
    provider_ids.push(provider.id);
    providers::default_route_set_order(db, "claude", provider_ids)
        .expect("append default route provider");

    provider
}

fn insert_sort_mode_with_providers(db: &crate::db::Db, provider_ids: &[i64]) -> i64 {
    let conn = db.open_connection().expect("open db");
    conn.execute(
        "INSERT INTO sort_modes(name, created_at, updated_at) VALUES (?1, ?2, ?3)",
        rusqlite::params!["Mode A", 1000, 1000],
    )
    .expect("insert mode");
    let mode_id = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO sort_mode_identities(mode_id, mode_uuid) VALUES (?1, ?2)",
        rusqlite::params![mode_id, format!("00000000-0000-4000-8000-{mode_id:012}")],
    )
    .expect("insert mode identity");
    for (idx, provider_id) in provider_ids.iter().enumerate() {
        conn.execute(
            r#"
INSERT INTO sort_mode_providers(
  mode_id,
  cli_key,
  provider_id,
  sort_order,
  enabled,
  created_at,
  updated_at
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
"#,
            rusqlite::params![mode_id, "claude", provider_id, idx as i64, 1, 1000, 1000],
        )
        .expect("insert mode provider");
    }
    mode_id
}

fn open_circuit_for_provider(provider_id: i64, now: i64) -> circuit_breaker::CircuitBreaker {
    let circuit = circuit_breaker::CircuitBreaker::new(
        circuit_breaker::CircuitBreakerConfig {
            failure_threshold: 1,
            open_duration_secs: 3600,
        },
        HashMap::new(),
        None,
    );
    circuit.record_failure(provider_id, now, None);
    assert!(!circuit.should_allow(provider_id, now).allow);
    circuit
}

fn gateway_state_for_selection(
    db: crate::db::Db,
    session: Arc<session_manager::SessionManager>,
) -> GatewayAppState<tauri::test::MockRuntime> {
    let app = tauri::test::mock_app();
    let (log_tx, _log_rx) = tokio::sync::mpsc::channel(1);

    GatewayAppState {
        app: app.handle().clone(),
        db,
        log_tx,
        circuit: Arc::new(circuit_breaker::CircuitBreaker::new(
            circuit_breaker::CircuitBreakerConfig::default(),
            HashMap::new(),
            None,
        )),
        session,
        codex_session_cache: Arc::new(Mutex::new(CodexSessionIdCache::default())),
        recent_errors: Arc::new(Mutex::new(RecentErrorCache::default())),
        latency_cache: Arc::new(Mutex::new(ProviderBaseUrlPingCache::default())),
        provider_enable_gate: Arc::new(crate::gateway::runtime::ProviderEnableGate::default()),
        iq_quarantine_gate: Arc::new(ProviderIqQuarantineGate::default()),
        http_client_override: None,
        active_requests: Arc::new(ActiveRequestRegistry::default()),
        access_control: crate::gateway::access_token::GatewayAccessControl::default(),
    }
}

#[test]
fn provider_selection_ignores_bound_sort_mode_and_order_when_globally_disabled() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    providers::default_route_set_order(&db, "claude", vec![p1.id, p2.id])
        .expect("set default route order");

    let bound_mode_id = insert_sort_mode_with_providers(&db, &[p2.id, p1.id]);
    let session = Arc::new(session_manager::SessionManager::new());
    let route_generation = session.capture_route_generation("claude");
    session.bind_sort_mode(
        "claude",
        "sess-global-disabled",
        route_generation,
        Some(bound_mode_id),
        Some(vec![p2.id, p1.id]),
        100,
    );
    let state = gateway_state_for_selection(db, session.clone());

    let selection = select_providers_with_session_binding(
        &state,
        "claude",
        Some("sess-global-disabled"),
        101,
        false,
    )
    .expect("select providers");

    assert_eq!(selection.effective_sort_mode_id, None);
    assert_eq!(selection.effective_sort_mode_uuid, None);
    assert_eq!(ids(&selection.providers), vec![p1.id, p2.id]);
    assert!(selection.sort_mode_members.is_empty());
    assert_eq!(selection.bound_provider_order, None);
    assert_eq!(selection.session_bound_sort_mode_id, None);
    assert_eq!(
        session.list_active(101, 10)[0].expires_at,
        400,
        "disabled reuse must not refresh a stale binding"
    );
}

#[test]
fn provider_selection_keeps_legacy_bound_sort_mode_when_enabled() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    providers::default_route_set_order(&db, "claude", vec![p1.id, p2.id])
        .expect("set default route order");

    let bound_mode_id = insert_sort_mode_with_providers(&db, &[p2.id, p1.id]);
    let session = Arc::new(session_manager::SessionManager::new());
    let route_generation = session.capture_route_generation("claude");
    session.bind_sort_mode(
        "claude",
        "sess-global-enabled",
        route_generation,
        Some(bound_mode_id),
        Some(vec![p2.id, p1.id]),
        100,
    );
    let state = gateway_state_for_selection(db, session);

    let selection = select_providers_with_session_binding(
        &state,
        "claude",
        Some("sess-global-enabled"),
        101,
        true,
    )
    .expect("select providers");

    assert_eq!(selection.effective_sort_mode_id, Some(bound_mode_id));
    assert_eq!(
        selection.effective_sort_mode_uuid.as_deref(),
        Some(format!("00000000-0000-4000-8000-{bound_mode_id:012}").as_str())
    );
    assert_eq!(ids(&selection.providers), vec![p2.id, p1.id]);
    assert_eq!(ids(&selection.sort_mode_members), vec![p2.id, p1.id]);
}

#[test]
fn stale_sort_mode_write_after_clear_does_not_change_next_selection() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("stale-route-generation.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    providers::default_route_set_order(&db, "claude", vec![p1.id, p2.id])
        .expect("set default route order");

    let bound_mode_id = insert_sort_mode_with_providers(&db, &[p2.id, p1.id]);
    let session = Arc::new(session_manager::SessionManager::new());
    let stale_generation = session.capture_route_generation("claude");
    session.bind_sort_mode(
        "claude",
        "sess-stale-generation",
        stale_generation,
        Some(bound_mode_id),
        Some(vec![p2.id, p1.id]),
        100,
    );
    let state = gateway_state_for_selection(db, session.clone());

    let before_clear = select_providers_with_session_binding(
        &state,
        "claude",
        Some("sess-stale-generation"),
        101,
        true,
    )
    .expect("select providers before clear");
    assert_eq!(before_clear.effective_sort_mode_id, Some(bound_mode_id));
    assert_eq!(ids(&before_clear.providers), vec![p2.id, p1.id]);

    session.clear_cli_bindings("claude");
    session.bind_sort_mode(
        "claude",
        "sess-stale-generation",
        stale_generation,
        Some(bound_mode_id),
        Some(vec![p2.id, p1.id]),
        102,
    );

    let after_clear = select_providers_with_session_binding(
        &state,
        "claude",
        Some("sess-stale-generation"),
        103,
        true,
    )
    .expect("select providers after clear");

    assert!(after_clear.route_generation != stale_generation);
    assert_eq!(after_clear.effective_sort_mode_id, None);
    assert_eq!(ids(&after_clear.providers), vec![p1.id, p2.id]);
}

#[test]
fn lower_priority_session_binding_keeps_higher_priority_route_candidate_first() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("priority-session-binding.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let preferred = insert_provider(&db, "Preferred", true);
    let fallback = insert_provider(&db, "Fallback", true);
    providers::default_route_set_order(&db, "claude", vec![preferred.id, fallback.id])
        .expect("set default route order");
    providers::default_route_set_session_reuse_priority(&db, "claude", preferred.id, 100)
        .expect("raise preferred priority");

    let session = session_manager::SessionManager::new();
    let circuit = circuit_breaker::CircuitBreaker::new(
        circuit_breaker::CircuitBreakerConfig::default(),
        HashMap::new(),
        None,
    );
    let now = 1000;
    let route_generation = session.capture_route_generation("claude");
    session.bind_success(
        "claude",
        "priority-session",
        route_generation,
        fallback.id,
        None,
        now,
    );
    let mut providers = providers::list_enabled_for_gateway_in_mode(&db, "claude", None)
        .expect("list enabled providers");

    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &ProviderIqQuarantineGate::default(),
        "claude",
        Some("priority-session"),
        route_generation,
        now,
        true,
        true,
        &mut providers,
        Some(&[preferred.id, fallback.id]),
    );

    assert_eq!(selected, None);
    assert_eq!(ids(&providers), vec![preferred.id, fallback.id]);
}

#[test]
fn resolve_session_bound_provider_id_skips_disabled_bound_provider() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    let id1 = p1.id;
    let id2 = p2.id;

    providers::set_enabled(&db, id1, false).expect("disable provider 1");

    let session = session_manager::SessionManager::new();
    let circuit = circuit_breaker::CircuitBreaker::new(
        circuit_breaker::CircuitBreakerConfig::default(),
        HashMap::new(),
        None,
    );
    let now = 1000;
    let route_generation = session.capture_route_generation("claude");
    session.bind_success("claude", "sess_1", route_generation, id1, None, now);

    let mut enabled =
        providers::list_enabled_for_gateway_in_mode(&db, "claude", None).expect("list enabled");
    assert_eq!(ids(&enabled), vec![id2]);

    let order = vec![id1, id2];
    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &ProviderIqQuarantineGate::default(),
        "claude",
        Some("sess_1"),
        route_generation,
        now,
        true,
        true,
        &mut enabled,
        Some(&order),
    );

    // Disabled provider must NOT be re-inserted; fall through to next enabled provider
    assert_eq!(selected, None);
    assert_eq!(ids(&enabled), vec![id2]);
}

#[test]
fn resolve_session_bound_provider_id_does_not_insert_when_reuse_disabled() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    let id1 = p1.id;
    let id2 = p2.id;

    providers::set_enabled(&db, id1, false).expect("disable provider 1");

    let session = session_manager::SessionManager::new();
    let circuit = circuit_breaker::CircuitBreaker::new(
        circuit_breaker::CircuitBreakerConfig::default(),
        HashMap::new(),
        None,
    );
    let now = 1000;
    let route_generation = session.capture_route_generation("claude");
    session.bind_success("claude", "sess_1", route_generation, id1, None, now);

    let mut enabled =
        providers::list_enabled_for_gateway_in_mode(&db, "claude", None).expect("list enabled");
    assert_eq!(ids(&enabled), vec![id2]);

    let order = vec![id1, id2];
    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &ProviderIqQuarantineGate::default(),
        "claude",
        Some("sess_1"),
        route_generation,
        now,
        true,
        false,
        &mut enabled,
        Some(&order),
    );

    assert_eq!(selected, None);
    assert_eq!(ids(&enabled), vec![id2]);
}

#[test]
fn resolve_session_bound_provider_id_ignores_binding_when_globally_disabled() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    let now = 1000;
    let session = session_manager::SessionManager::new();
    let route_generation = session.capture_route_generation("claude");
    session.bind_success("claude", "sess_1", route_generation, p2.id, None, now);
    let circuit = circuit_breaker::CircuitBreaker::new(
        circuit_breaker::CircuitBreakerConfig::default(),
        HashMap::new(),
        None,
    );

    let mut enabled =
        providers::list_enabled_for_gateway_in_mode(&db, "claude", None).expect("list enabled");
    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &ProviderIqQuarantineGate::default(),
        "claude",
        Some("sess_1"),
        route_generation,
        now,
        false,
        true,
        &mut enabled,
        Some(&[p2.id, p1.id]),
    );

    assert_eq!(selected, None);
    assert_eq!(ids(&enabled), vec![p1.id, p2.id]);
    assert_eq!(
        session.get_bound_provider("claude", "sess_1", route_generation, now),
        Some(p2.id)
    );
}

#[test]
fn resolve_session_bound_provider_id_clears_stale_binding_when_bound_provider_not_in_candidates() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    let id1 = p1.id;
    let id2 = p2.id;

    let session = session_manager::SessionManager::new();
    let circuit = circuit_breaker::CircuitBreaker::new(
        circuit_breaker::CircuitBreakerConfig::default(),
        HashMap::new(),
        None,
    );
    let now = 1000;
    let route_generation = session.capture_route_generation("claude");
    session.bind_success("claude", "sess_1", route_generation, id1, None, now);

    // Simulate a mode/provider list that no longer contains the bound provider.
    let mut candidates =
        providers::list_enabled_for_gateway_in_mode(&db, "claude", None).expect("list enabled");
    candidates.retain(|p| p.id == id2);
    assert_eq!(ids(&candidates), vec![id2]);

    let order = vec![id1, id2];
    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &ProviderIqQuarantineGate::default(),
        "claude",
        Some("sess_1"),
        route_generation,
        now,
        true,
        true,
        &mut candidates,
        Some(&order),
    );

    // Must NOT re-insert the stale provider; reuse should fall through.
    assert_eq!(selected, None);
    assert_eq!(ids(&candidates), vec![id2]);
    assert_eq!(
        session.get_bound_provider("claude", "sess_1", route_generation, now),
        None
    );
}

#[test]
fn default_mode_switches_to_enabled_provider_after_bound_provider_disabled_and_circuit_open() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    let now = 1000;
    let session = session_manager::SessionManager::new();
    let route_generation = session.capture_route_generation("claude");
    session.bind_success("claude", "sess_1", route_generation, p1.id, None, now);
    let circuit = open_circuit_for_provider(p1.id, now);

    providers::set_enabled(&db, p1.id, false).expect("disable provider 1 globally");

    let mut enabled =
        providers::list_enabled_for_gateway_in_mode(&db, "claude", None).expect("list enabled");
    assert_eq!(ids(&enabled), vec![p2.id]);

    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &ProviderIqQuarantineGate::default(),
        "claude",
        Some("sess_1"),
        route_generation,
        now,
        true,
        true,
        &mut enabled,
        Some(&[p1.id, p2.id]),
    );

    assert_eq!(ids(&enabled), vec![p2.id]);
    assert_eq!(selected, None);
    assert_eq!(
        session.get_bound_provider("claude", "sess_1", route_generation, now),
        None
    );
}

#[test]
fn sort_mode_excludes_globally_disabled_open_bound_provider() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("test.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let p1 = insert_provider(&db, "P1", true);
    let p2 = insert_provider(&db, "P2", true);
    let mode_id = insert_sort_mode_with_providers(&db, &[p1.id, p2.id]);
    let now = 1000;
    let session = session_manager::SessionManager::new();
    let route_generation = session.capture_route_generation("claude");
    session.bind_success(
        "claude",
        "sess_1",
        route_generation,
        p1.id,
        Some(mode_id),
        now,
    );
    let circuit = open_circuit_for_provider(p1.id, now);

    providers::set_enabled(&db, p1.id, false).expect("disable provider 1 globally");

    let mut enabled = providers::list_enabled_for_gateway_in_mode(&db, "claude", Some(mode_id))
        .expect("list enabled");
    assert_eq!(ids(&enabled), vec![p2.id]);

    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &ProviderIqQuarantineGate::default(),
        "claude",
        Some("sess_1"),
        route_generation,
        now,
        true,
        true,
        &mut enabled,
        Some(&[p1.id, p2.id]),
    );

    assert_eq!(ids(&enabled), vec![p2.id]);
    assert_eq!(selected, None);
    assert_eq!(
        session.get_bound_provider("claude", "sess_1", route_generation, now),
        None
    );
    assert!(!circuit.should_allow(p1.id, now).allow);
    assert!(circuit.should_allow(p2.id, now).allow);
}

#[test]
fn iq_quarantine_does_not_promote_a_session_bound_provider() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db =
        crate::db::init_for_tests(&dir.path().join("iq-quarantine-session.db")).expect("init db");
    let p1 = insert_provider(&db, "IQ quarantined", true);
    let p2 = insert_provider(&db, "Healthy", true);
    providers::default_route_set_order(&db, "claude", vec![p2.id, p1.id]).expect("set route order");
    let session = session_manager::SessionManager::new();
    let generation = session.capture_route_generation("claude");
    let now = crate::shared::time::now_unix_seconds();
    session.bind_success("claude", "iq-session", generation, p1.id, None, now);
    let circuit = circuit_breaker::CircuitBreaker::new(
        circuit_breaker::CircuitBreakerConfig::default(),
        HashMap::new(),
        None,
    );
    let iq_gate = ProviderIqQuarantineGate::default();
    iq_gate.set_quarantined(p1.id, None);
    let mut candidates =
        providers::list_enabled_for_gateway_in_mode(&db, "claude", None).expect("list candidates");

    let selected = resolve_session_bound_provider_id(
        &session,
        &circuit,
        &iq_gate,
        "claude",
        Some("iq-session"),
        generation,
        now,
        true,
        true,
        &mut candidates,
        None,
    );

    assert_eq!(selected, None);
    assert_eq!(ids(&candidates), vec![p2.id, p1.id]);
    assert_eq!(
        session.get_bound_provider("claude", "iq-session", generation, now),
        Some(p1.id)
    );
}
