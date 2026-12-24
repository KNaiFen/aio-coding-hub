use crate::support::TestApp;
use aio_coding_hub_lib::test_support::{self, ProviderUpsertJsonInput};
use axum::body::{to_bytes, Body};
use axum::extract::ConnectInfo;
use axum::http::{header, Method, Request, StatusCode};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tower::ServiceExt;

#[test]
fn iq_test_schema_is_present_and_provider_deletion_cascades() {
    let app = TestApp::new();
    let handle = app.handle();
    test_support::initialize_proxy_runtime_json(&handle).unwrap();
    let conn = Connection::open(test_support::db_path(&handle).unwrap()).unwrap();
    conn.pragma_update(None, "foreign_keys", true).unwrap();
    let seeded: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM iq_test_cases WHERE is_builtin = 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(seeded, 6);
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
            .unwrap(),
        61
    );
    let has_redundant_column: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('provider_iq_runs') WHERE name = 'has_visual_artifact')",
        [],
        |row| row.get(0),
    ).unwrap();
    assert!(!has_redundant_column);
    conn.execute(
        "INSERT INTO providers(provider_uuid, cli_key, name, base_url, api_key_plaintext, created_at, updated_at)
         VALUES ('d2cdca77-07e5-4e17-b870-e4e234be58a2', 'codex', 'IQ fixture', 'https://example.invalid', 'fixture', 1, 1)",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO provider_iq_configs(provider_id, updated_at) VALUES (last_insert_rowid(), 1)",
        [],
    )
    .unwrap();
    let provider_id: i64 = conn
        .query_row(
            "SELECT id FROM providers WHERE provider_uuid = 'd2cdca77-07e5-4e17-b870-e4e234be58a2'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    conn.execute("INSERT INTO provider_iq_runs(provider_id, trace_id, trigger_source, started_at_ms, finished_at_ms, overall_verdict) VALUES (?1, 'iq-integration-run', 'manual', 1, 1, 'fail')", [provider_id]).unwrap();
    let run_id = conn.last_insert_rowid();
    conn.execute("INSERT INTO provider_iq_artifacts(run_id, provider_id, case_uuid, case_name, created_at_ms, artifact_kind, content_text, judge_mode, judge_verdict) VALUES (?1, ?2, 'test-case', '测试题', 1, 'html', '<svg/>', 'none', 'fail')", rusqlite::params![run_id, provider_id]).unwrap();
    conn.execute("INSERT INTO provider_iq_quarantine(provider_id, quarantined_at_unix, trigger_run_id, trigger_verdict, updated_at) VALUES (?1, 1, ?2, 'fail', 1)", rusqlite::params![provider_id, run_id]).unwrap();
    conn.execute(
        "INSERT INTO provider_iq_fingerprint_runs(provider_id, created_at_ms, tested_model) VALUES (?1, 1, 'test-model')",
        [provider_id],
    ).unwrap();
    conn.execute("DELETE FROM providers WHERE id = ?1", [provider_id])
        .unwrap();
    for table in [
        "provider_iq_configs",
        "provider_iq_runs",
        "provider_iq_artifacts",
        "provider_iq_quarantine",
        "provider_iq_fingerprint_runs",
    ] {
        let count: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 0, "{table} should cascade with provider deletion");
    }
}

#[tokio::test]
async fn all_iq_quarantined_candidates_return_503_and_persist_skipped_attempts() {
    let app = TestApp::new();
    let handle = app.handle();
    let mut settings = test_support::settings_get_json(&handle).unwrap();
    settings["failover_max_attempts_per_provider"] = json!(1);
    settings["upstream_retry_policy"]["enabled"] = json!(false);
    settings["enable_codex_session_id_completion"] = json!(false);
    test_support::settings_set_json(&handle, settings).unwrap();

    let upstream = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream_url = format!("http://{}", upstream.local_addr().unwrap());
    let upstream_calls = Arc::new(AtomicUsize::new(0));
    let calls = Arc::clone(&upstream_calls);
    let upstream_task = tokio::spawn(async move {
        let router = axum::Router::new().fallback(move || {
            let calls = Arc::clone(&calls);
            async move {
                calls.fetch_add(1, Ordering::Relaxed);
                StatusCode::OK
            }
        });
        axum::serve(upstream, router).await.unwrap();
    });
    let mut provider_ids = Vec::new();
    for index in 0..2 {
        let provider = test_support::provider_upsert_json(
            &handle,
            ProviderUpsertJsonInput {
                provider_id: None,
                cli_key: "codex".into(),
                name: format!("IQ quarantined {index}"),
                base_urls: vec![upstream_url.clone()],
                base_url_mode: "order".into(),
                api_key: Some("test-key".into()),
                enabled: true,
                cost_multiplier: 1.0,
                priority: Some(index),
                claude_models: None,
                limit_5h_usd: None,
                limit_daily_usd: None,
                daily_reset_mode: None,
                daily_reset_time: None,
                limit_weekly_usd: None,
                limit_monthly_usd: None,
                limit_total_usd: None,
            },
        )
        .unwrap();
        provider_ids.push(provider["id"].as_i64().unwrap());
    }
    test_support::provider_default_route_set_order(&handle, "codex", provider_ids.clone()).unwrap();
    let conn = Connection::open(test_support::db_path(&handle).unwrap()).unwrap();
    for provider_id in &provider_ids {
        conn.execute(
            "INSERT INTO provider_iq_quarantine(provider_id, quarantined_at_unix, trigger_verdict, trigger_summary, consecutive_abnormal_count, updated_at) VALUES (?1, ?2, 'fail', 'IQ gate test', 1, ?2)",
            rusqlite::params![provider_id, 1_900_000_000_i64],
        ).unwrap();
    }
    drop(conn);

    let (router, writer, _) = test_support::request_telemetry_test_router(&handle).unwrap();
    let mut request = Request::builder()
        .method(Method::POST)
        .uri("/v1/chat/completions")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            r#"{"model":"gpt-5","messages":[{"role":"user","content":"hello"}]}"#,
        ))
        .unwrap();
    request
        .extensions_mut()
        .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 50000))));
    let response = router.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let trace_id = response.headers()["x-trace-id"]
        .to_str()
        .unwrap()
        .to_owned();
    let body = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(body["error_code"], "GW_ALL_PROVIDERS_UNAVAILABLE");
    assert_eq!(upstream_calls.load(Ordering::Relaxed), 0);
    upstream_task.abort();
    tokio::time::timeout(Duration::from_secs(5), writer)
        .await
        .unwrap()
        .unwrap();

    let conn = Connection::open(test_support::db_path(&handle).unwrap()).unwrap();
    let attempts_json: String = conn
        .query_row(
            "SELECT attempts_json FROM request_logs WHERE trace_id = ?1",
            [&trace_id],
            |row| row.get(0),
        )
        .unwrap();
    let attempts: Value = serde_json::from_str(&attempts_json).unwrap();
    let attempts = attempts.as_array().unwrap();
    assert_eq!(attempts.len(), 2);
    assert!(attempts.iter().all(|attempt| {
        attempt["outcome"] == "skipped"
            && attempt["error_code"] == "GW_PROVIDER_IQ_QUARANTINED"
            && attempt["upstream_sent"] == false
    }));
}

#[tokio::test]
async fn mixed_iq_quarantine_circuit_and_disabled_providers_still_return_503() {
    let app = TestApp::new();
    let handle = app.handle();
    let mut settings = test_support::settings_get_json(&handle).unwrap();
    settings["failover_max_attempts_per_provider"] = json!(1);
    settings["upstream_retry_policy"]["enabled"] = json!(false);
    settings["enable_codex_session_id_completion"] = json!(false);
    test_support::settings_set_json(&handle, settings).unwrap();

    let mut provider_ids = Vec::new();
    let mut enabled_provider_ids = Vec::new();
    for (name, enabled) in [
        ("IQ gate", true),
        ("Circuit gate", true),
        ("Disabled", false),
    ] {
        let provider = test_support::provider_upsert_json(
            &handle,
            ProviderUpsertJsonInput {
                provider_id: None,
                cli_key: "codex".into(),
                name: name.into(),
                base_urls: vec!["http://127.0.0.1:39001".into()],
                base_url_mode: "order".into(),
                api_key: Some("test-key".into()),
                enabled,
                cost_multiplier: 1.0,
                priority: Some(provider_ids.len() as i64),
                claude_models: None,
                limit_5h_usd: None,
                limit_daily_usd: None,
                daily_reset_mode: None,
                daily_reset_time: None,
                limit_weekly_usd: None,
                limit_monthly_usd: None,
                limit_total_usd: None,
            },
        )
        .unwrap();
        let id = provider["id"].as_i64().unwrap();
        provider_ids.push(id);
        if enabled {
            enabled_provider_ids.push(id);
        }
    }
    test_support::provider_default_route_set_order(&handle, "codex", enabled_provider_ids).unwrap();
    let conn = Connection::open(test_support::db_path(&handle).unwrap()).unwrap();
    let now = 1_900_000_000_i64;
    conn.execute(
        "INSERT INTO provider_iq_quarantine(provider_id, quarantined_at_unix, trigger_verdict, trigger_summary, consecutive_abnormal_count, updated_at) VALUES (?1, ?2, 'fail', 'IQ gate test', 1, ?2)",
        rusqlite::params![provider_ids[0], now],
    ).unwrap();
    conn.execute(
        "INSERT INTO provider_circuit_breakers(provider_id, state, failure_count, failure_timestamps_json, half_open_success_count, open_until, updated_at) VALUES (?1, 'OPEN', 1, '[1899999999]', 0, ?2, ?3)",
        rusqlite::params![provider_ids[1], now + 600, now],
    ).unwrap();
    drop(conn);

    let (router, writer, _) = test_support::request_telemetry_test_router(&handle).unwrap();
    let mut request = Request::builder()
        .method(Method::POST)
        .uri("/v1/chat/completions")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            r#"{"model":"gpt-5","messages":[{"role":"user","content":"hello"}]}"#,
        ))
        .unwrap();
    request
        .extensions_mut()
        .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 50000))));
    let response = router.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let trace_id = response.headers()["x-trace-id"]
        .to_str()
        .unwrap()
        .to_owned();
    let body = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(body["error_code"], "GW_ALL_PROVIDERS_UNAVAILABLE");
    tokio::time::timeout(Duration::from_secs(5), writer)
        .await
        .unwrap()
        .unwrap();

    let conn = Connection::open(test_support::db_path(&handle).unwrap()).unwrap();
    let attempts_json: String = conn
        .query_row(
            "SELECT attempts_json FROM request_logs WHERE trace_id = ?1",
            [&trace_id],
            |row| row.get(0),
        )
        .unwrap();
    let attempts: Value = serde_json::from_str(&attempts_json).unwrap();
    let attempts = attempts.as_array().unwrap();
    assert_eq!(attempts.len(), 2);
    let error_codes: Vec<&str> = attempts
        .iter()
        .filter_map(|attempt| attempt["error_code"].as_str())
        .collect();
    assert!(error_codes.contains(&"GW_PROVIDER_IQ_QUARANTINED"));
    assert!(error_codes.contains(&"GW_PROVIDER_CIRCUIT_OPEN"));
    assert!(attempts
        .iter()
        .all(|attempt| attempt["upstream_sent"] == false));
}
