//! Route regressions for protocol isolation, repairs, and stream deadlines.

use super::*;
use std::io::Read;

async fn scripted_upstream(
    responses: Vec<(&'static str, &'static str, &'static str, bool)>,
) -> (
    String,
    tokio::sync::mpsc::Receiver<CapturedRawRequest>,
    tokio::task::JoinHandle<()>,
) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (tx, rx) = tokio::sync::mpsc::channel(responses.len());
    let task = tokio::spawn(async move {
        for (status, content_type, body, chunked) in responses {
            let (mut socket, _) = listener.accept().await.unwrap();
            let request =
                split_raw_http_request(read_complete_http_request_bytes(&mut socket).await);
            tx.send(request).await.unwrap();
            let (framing, wire_body) = if chunked {
                let wire = if body.is_empty() {
                    "0\r\n\r\n".to_string()
                } else {
                    format!("{:X}\r\n{body}\r\n0\r\n\r\n", body.len())
                };
                ("transfer-encoding: chunked".to_string(), wire)
            } else {
                (format!("content-length: {}", body.len()), body.to_string())
            };
            let response = format!(
                "HTTP/1.1 {status}\r\ncontent-type: {content_type}\r\n{framing}\r\nconnection: close\r\n\r\n{wire_body}"
            );
            socket.write_all(response.as_bytes()).await.unwrap();
            socket.shutdown().await.unwrap();
        }
    });
    (format!("http://{address}"), rx, task)
}

fn json_request(path: &str) -> axum::http::request::Builder {
    Request::builder()
        .method(Method::POST)
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json")
}

fn gzipped_request_json(capture: &CapturedRawRequest) -> Value {
    assert!(capture.has_header_line("content-encoding: gzip"));
    let mut plain = Vec::new();
    flate2::read::GzDecoder::new(capture.body.as_slice())
        .read_to_end(&mut plain)
        .unwrap();
    serde_json::from_slice(&plain).unwrap()
}

fn parse_special_settings_or_empty(log: &request_logs::RequestLogInsert) -> Vec<Value> {
    if log.special_settings_json.is_none() {
        return Vec::new();
    }
    parse_special_settings(log)
}

#[tokio::test(flavor = "current_thread")]
async fn claude_failover_keeps_billing_and_client_agent_through_oauth_refresh() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let mut _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    settings::write(
        &handle,
        &settings::AppSettings {
            enable_billing_header_rectifier: true,
            provider_cooldown_seconds: 0,
            ..Default::default()
        },
    )
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let db = db::init_for_tests(&dir.path().join("claude-oauth-route.sqlite")).unwrap();
    let (third_url, mut third_rx, third_task) = scripted_upstream(vec![(
        "402 Payment Required",
        "application/json",
        r#"{"error":{"message":"fixture-select-next"}}"#,
        false,
    )])
    .await;
    let (oauth_url, mut oauth_rx, oauth_task) = scripted_upstream(vec![
        (
            "401 Unauthorized",
            "application/json",
            r#"{"error":{"message":"fixture-expired"}}"#,
            false,
        ),
        (
            "200 OK",
            "application/json",
            r#"{"id":"msg-replayed","type":"message","content":[]}"#,
            false,
        ),
    ])
    .await;
    let token_response = (
        "200 OK",
        "application/json",
        r#"{"access_token":"fixture-renewed","token_type":"Bearer","expires_in":7200}"#,
        false,
    );
    let (token_url, mut token_rx, token_task) = scripted_upstream(vec![token_response; 2]).await;
    let token_addr: std::net::SocketAddr =
        token_url.strip_prefix("http://").unwrap().parse().unwrap();
    let token_url = format!(
        "http://platform.claude.com:{}/v1/oauth/token",
        token_addr.port()
    );
    insert_provider_with_priority(&db, "claude", "Third party", third_url, 0);
    _env.set_var(
        "AIO_CODING_HUB_TEST_CLAUDE_OAUTH_BASE_URL",
        oauth_url.clone(),
    );
    let oauth_provider = insert_provider_with_priority(&db, "claude", "Claude OAuth", oauth_url, 1);
    providers::update_oauth_tokens(
        &db,
        oauth_provider,
        "oauth",
        "claude_oauth",
        "fixture-original",
        Some("fixture-refresh"),
        None,
        &token_url,
        "fixture-client",
        None,
        Some(crate::shared::time::now_unix_seconds() + 7_200),
        None,
    )
    .unwrap();

    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
    let mut state = gateway_state(handle, db, log_tx);
    let client = reqwest::Client::builder()
        .no_proxy()
        .resolve("platform.claude.com", token_addr)
        .user_agent(crate::gateway::oauth::DEFAULT_OAUTH_USER_AGENT)
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    crate::gateway::oauth::token_exchange::exchange_authorization_code(
        &client,
        &crate::gateway::oauth::token_exchange::TokenExchangeRequest {
            token_uri: token_url,
            client_id: "fixture-client".to_string(),
            client_secret: None,
            code: "fixture-authorization-code".to_string(),
            redirect_uri: "http://localhost/callback".to_string(),
            code_verifier: "fixture-verifier".to_string(),
            state: Some("fixture-state".to_string()),
        },
    )
    .await
    .unwrap();
    state.http_client_override = Some(client);
    let router = build_router(state);
    let body = r#"{"model":"claude-test","max_tokens":10,"messages":[{"role":"user","content":"hi"}],"system":[{"type":"text","text":"x-anthropic-billing-header: billing-fixture"},{"type":"text","text":"keep"}]}"#;
    let request = json_request("/claude/v1/messages")
        .header(header::USER_AGENT, "claude-cli/2.1.77")
        .header("x-session-id", "claude-route-session")
        .body(Body::from(body))
        .unwrap();
    let response = router.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let _ = to_bytes(response.into_body(), 1024).await.unwrap();

    assert!(
        !String::from_utf8_lossy(&third_rx.recv().await.unwrap().body).contains("billing-fixture")
    );
    for _ in 0..2 {
        let request = oauth_rx.recv().await.unwrap();
        assert!(request.has_header_line("user-agent: claude-cli/2.1.77"));
        let forwarded: Value = serde_json::from_slice(&request.body).unwrap();
        assert_eq!(
            forwarded["system"],
            serde_json::from_str::<Value>(body).unwrap()["system"]
        );
        assert!(forwarded["metadata"]["user_id"]
            .as_str()
            .unwrap()
            .contains("_account__session_"));
    }
    for grant_type in ["authorization_code", "refresh_token"] {
        let token_request = token_rx.recv().await.unwrap();
        assert!(token_request.has_header_line("user-agent: axios/1.13.6"));
        assert_eq!(
            serde_json::from_slice::<Value>(&token_request.body).unwrap()["grant_type"],
            grant_type
        );
    }
    let log = recv_terminal_request_log(&mut log_rx).await;
    assert!(!log.attempts_json.contains("fixture-expired"));
    assert!(parse_special_settings(&log)
        .iter()
        .any(|setting| setting["type"] == "billing_header_rectifier"));
    third_task.await.unwrap();
    oauth_task.await.unwrap();
    token_task.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn alpha_search_isolates_session_and_excludes_responses_repairs() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let mut _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    let mut config = settings::AppSettings {
        failover_max_attempts_per_provider: 1,
        failover_max_providers_to_try: 2,
        provider_cooldown_seconds: 0,
        ..Default::default()
    };
    disable_upstream_retry_policy(&mut config);
    settings::write(&handle, &config).unwrap();

    let dir = tempfile::tempdir().unwrap();
    let db = db::init_for_tests(&dir.path().join("alpha-search.sqlite")).unwrap();
    let continuation = r#"{"error":{"message":"No response found for previous_response_id resp_old","param":"previous_response_id"}}"#;
    let (key_url, mut key_rx, key_task) = scripted_upstream(vec![
        ("404 Not Found", "application/json", continuation, false),
        (
            "200 OK",
            "application/json",
            r#"{"id":"different-id"}"#,
            false,
        ),
        (
            "200 OK",
            "application/json",
            r#"{"id":"ordinary-responses"}"#,
            false,
        ),
        ("400 Bad Request", "application/json", continuation, false),
    ])
    .await;
    let (oauth_url, mut oauth_rx, oauth_task) = scripted_upstream(vec![
        (
            "200 OK",
            "application/json",
            r#"{"id":"first-search"}"#,
            false,
        ),
        (
            "200 OK",
            "application/json",
            r#"{"id":"same-search"}"#,
            false,
        ),
        (
            "200 OK",
            "application/json",
            r#"{"id":"continued","object":"response","output":[]}"#,
            false,
        ),
    ])
    .await;
    let key_provider = insert_codex_provider_with_priority(&db, "API key", key_url, 0);
    let codex_oauth_base = format!("{oauth_url}/backend-api/codex");
    _env.set_var(
        "AIO_CODING_HUB_TEST_CODEX_OAUTH_BASE_URL",
        codex_oauth_base.clone(),
    );
    let oauth_provider =
        insert_codex_oauth_provider_with_base_urls(&db, "Codex OAuth", vec![codex_oauth_base], 1);
    db.open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET custom_headers_json = ?1 WHERE id = ?2",
            rusqlite::params![
                r#"[{"name":"x-tenant","value":"synthetic-oauth-route"}]"#,
                oauth_provider
            ],
        )
        .unwrap();
    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(16);
    let state = gateway_state(handle, db, log_tx);
    let session = Arc::clone(&state.session);
    let router = build_router(state);
    let shared = "session-shared-alpha-and-responses";

    for (path, id, expected_provider) in [
        ("/v1/alpha/search/", shared, oauth_provider),
        ("/v1/codex/alpha/search", shared, oauth_provider),
        ("/codex/v1/alpha/search", "other", key_provider),
    ] {
        let body = serde_json::json!({
            "id": id, "input": "search", "commands": {}, "settings": {"store": true},
            "store": false, "previous_response_id": "resp_old", "prompt_cache_key": "remove"
        });
        let request = json_request(path)
            .header(header::CONTENT_ENCODING, "gzip")
            .header("session_id", "ordinary-header")
            .header("openai-beta", "responses=experimental")
            .header("x-codex-turn-state", "responses-only")
            .header("x-codex-turn-metadata", "search-metadata")
            .header("x-search-custom", "preserved")
            .body(Body::from(gzip_bytes(body.to_string().as_bytes())))
            .unwrap();
        let response = router.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let _ = to_bytes(response.into_body(), 1024).await.unwrap();
        let log = recv_terminal_request_log(&mut log_rx).await;
        let attempts: Value = serde_json::from_str(&log.attempts_json).unwrap();
        assert_eq!(
            attempts.as_array().unwrap().last().unwrap()["provider_id"],
            expected_provider
        );
        assert_eq!(
            log.session_id.as_deref(),
            Some(format!("codex_alpha_search:{id}").as_str())
        );
        assert_eq!(
            attempts.as_array().unwrap().len(),
            if path == "/v1/alpha/search/" { 2 } else { 1 }
        );
        assert!(
            !parse_special_settings_or_empty(&log).iter().any(|setting| {
                matches!(
                    setting["type"].as_str(),
                    Some("codex_session_id_completion" | "codex_previous_response_id_rectifier")
                )
            })
        );
    }

    let ordinary = json_request("/v1/responses")
        .header("session_id", shared)
        .body(Body::from(
            r#"{"model":"gpt-test","input":"ordinary","previous_response_id":"resp_old"}"#,
        ))
        .unwrap();
    assert_eq!(
        router.clone().oneshot(ordinary).await.unwrap().status(),
        StatusCode::OK
    );
    let ordinary_log = recv_terminal_request_log(&mut log_rx).await;
    assert_single_success_attempt(&ordinary_log, key_provider);
    assert!(parse_special_settings(&ordinary_log)
        .iter()
        .any(|setting| setting["type"] == "codex_session_id_completion"));
    let generation = session.capture_route_generation("codex");
    let now = crate::shared::time::now_unix_seconds();
    assert_eq!(
        session.get_bound_provider("codex", shared, generation, now),
        Some(key_provider)
    );
    assert_eq!(
        session.get_bound_provider(
            "codex",
            &format!("codex_alpha_search:{shared}"),
            generation,
            now
        ),
        Some(oauth_provider)
    );

    let error = json_request("/codex/alpha/search")
        .body(Body::from(
            r#"{"id":"bad","input":"search","previous_response_id":"resp_old"}"#,
        ))
        .unwrap();
    assert_eq!(
        router.clone().oneshot(error).await.unwrap().status(),
        StatusCode::BAD_REQUEST
    );
    let error_log = recv_terminal_request_log(&mut log_rx).await;
    assert!(!parse_special_settings_or_empty(&error_log)
        .iter()
        .any(|setting| setting["type"] == "codex_previous_response_id_rectifier"));

    for (rx, id, oauth) in [(&mut key_rx, shared, false), (&mut oauth_rx, shared, true)] {
        let capture = rx.recv().await.unwrap();
        assert!(!capture.has_header_line("openai-beta:"));
        assert!(!capture.has_header_line("session_id:"));
        assert!(!capture.has_header_line("x-codex-turn-state:"));
        assert!(capture.has_header_line("authorization: bearer "));
        assert!(capture.has_header_line("x-codex-turn-metadata: search-metadata"));
        assert!(capture.has_header_line("x-search-custom: preserved"));
        assert_eq!(
            capture.has_header_line("x-tenant: synthetic-oauth-route"),
            oauth
        );
        let upstream_body = gzipped_request_json(&capture);
        assert_eq!(
            upstream_body,
            serde_json::json!({"id":id,"input":"search","commands":{},"settings":{"store":true}})
        );
        if oauth {
            assert!(capture
                .head
                .starts_with("POST /backend-api/codex/alpha/search HTTP/1.1"));
        }
    }
    assert_eq!(
        gzipped_request_json(&key_rx.try_recv().expect("different search ID capture"))["id"],
        "other"
    );
    let ordinary_wire: Value = serde_json::from_slice(&key_rx.recv().await.unwrap().body).unwrap();
    assert_eq!(ordinary_wire["previous_response_id"], "resp_old");
    assert_eq!(ordinary_wire["prompt_cache_key"], shared);
    assert_eq!(
        serde_json::from_slice::<Value>(&key_rx.recv().await.unwrap().body).unwrap()["id"],
        "bad"
    );
    assert!(session.bind_success(
        "codex",
        "session-bound-for-continuation",
        generation,
        oauth_provider,
        None,
        now,
    ));
    let continuation = json_request("/v1/responses")
        .header("session_id", "session-bound-for-continuation")
        .body(Body::from(
            r#"{"model":"gpt-test","input":"one item","previous_response_id":" resp_old "}"#,
        ))
        .unwrap();
    let response = router.oneshot(continuation).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let _ = to_bytes(response.into_body(), 1024).await.unwrap();
    let continued = recv_terminal_request_log(&mut log_rx).await;
    assert_single_success_attempt(&continued, oauth_provider);
    let first_search = oauth_rx.try_recv().expect("second search capture");
    let continued = oauth_rx.try_recv().expect("continued Responses capture");
    assert!(first_search
        .head
        .starts_with("POST /backend-api/codex/alpha/search HTTP/1.1"));
    assert!(continued
        .head
        .starts_with("POST /backend-api/codex/responses HTTP/1.1"));
    assert!(continued.has_header_line("authorization: bearer access-token"));
    assert!(continued.has_header_line("originator:"));
    assert!(continued.has_header_line("x-tenant: synthetic-oauth-route"));
    assert_eq!(
        serde_json::from_slice::<Value>(&continued.body).unwrap()["previous_response_id"],
        " resp_old "
    );
    key_task.await.unwrap();
    oauth_task.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn claude_official_api_key_preserves_original_billing_after_third_party_failover() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    settings::write(
        &handle,
        &settings::AppSettings {
            enable_billing_header_rectifier: true,
            ..Default::default()
        },
    )
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let db = db::init_for_tests(&dir.path().join("official-claude-billing.sqlite")).unwrap();
    let (third_url, mut third_rx, third_task) = scripted_upstream(vec![(
        "402 Payment Required",
        "application/json",
        r#"{"error":"provider unavailable"}"#,
        false,
    )])
    .await;
    let (official_loopback, mut official_rx, official_task) = scripted_upstream(vec![(
        "200 OK",
        "application/json",
        r#"{"id":"msg-official","type":"message","content":[]}"#,
        false,
    )])
    .await;
    let address: std::net::SocketAddr = official_loopback
        .strip_prefix("http://")
        .unwrap()
        .parse()
        .unwrap();
    insert_provider_with_priority(&db, "claude", "Third party", third_url, 0);
    let official_provider = insert_provider_with_priority(
        &db,
        "claude",
        "Anthropic",
        format!("http://api.anthropic.com:{}", address.port()),
        1,
    );
    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
    let mut state = gateway_state(handle, db, log_tx);
    state.http_client_override = Some(
        reqwest::Client::builder()
            .no_proxy()
            .resolve("api.anthropic.com", address)
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap(),
    );
    let router = build_router(state);
    let body = r#"{"model":"claude-test","max_tokens":10,"messages":[{"role":"user","content":"hi"}],"system":"x-anthropic-billing-header: billing-fixture"}"#;
    let response = router
        .oneshot(
            json_request("/claude/v1/messages")
                .header("x-session-id", "official-billing-session")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let _ = to_bytes(response.into_body(), 1024).await.unwrap();
    let third = third_rx.try_recv().expect("third-party request");
    let official = official_rx.try_recv().expect("official request");
    assert!(!String::from_utf8_lossy(&third.body).contains("billing-fixture"));
    let original: Value = serde_json::from_slice(&official.body).unwrap();
    assert_eq!(
        original["system"],
        "x-anthropic-billing-header: billing-fixture"
    );
    let meta: Value =
        serde_json::from_str(original["metadata"]["user_id"].as_str().unwrap()).unwrap();
    assert_eq!(meta["session_id"], "official-billing-session");
    assert_eq!(meta["account_uuid"], "");
    let log = recv_terminal_request_log(&mut log_rx).await;
    let attempts: Value = serde_json::from_str(&log.attempts_json).unwrap();
    assert_eq!(attempts.as_array().unwrap().len(), 2);
    assert_eq!(attempts[1]["provider_id"], official_provider);
    third_task.await.unwrap();
    official_task.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn non_sse_conversation_faults_are_detected_for_fixed_and_chunked_bodies() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    settings::write(&handle, &settings::AppSettings::default()).unwrap();
    for chunked in [false, true] {
        for (upstream_status, content_type, body, reason) in [
            (
                "200 OK",
                "text/html",
                "<!doctype html><title>Unexpected page</title>",
                Some("fake_200_html_body"),
            ),
            (
                "200 OK",
                "application/json",
                r#"{"type":"response.failed","response":{"status":"failed"}}"#,
                Some("fake_200_openai_response_failed"),
            ),
            (
                "200 OK",
                "application/json",
                "",
                Some("fake_200_empty_body"),
            ),
            ("204 No Content", "application/json", "", None),
        ] {
            // 204 is bodyless at the HTTP framing layer.
            let chunked = chunked && reason.is_some();
            let dir = tempfile::tempdir().unwrap();
            let db = db::init_for_tests(&dir.path().join("non-sse-fault.sqlite")).unwrap();
            let (url, _requests, server) =
                scripted_upstream(vec![(upstream_status, content_type, body, chunked)]).await;
            let path = if chunked {
                insert_provider_with_priority(&db, "grok", "Chunked conversation", url, 0);
                "/grok/v1/chat/completions"
            } else {
                insert_codex_provider(&db, url);
                "/v1/codex/responses"
            };
            let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
            let router = build_router(gateway_state(handle.clone(), db, log_tx));
            let request = json_request(path)
                .body(Body::from(r#"{"model":"gpt-test","input":[]}"#))
                .unwrap();
            let response = router.oneshot(request).await.unwrap();
            let expected = match (reason, chunked) {
                (None, _) => StatusCode::NO_CONTENT,
                (Some(_), true) => StatusCode::OK,
                (Some(_), false) => StatusCode::BAD_GATEWAY,
            };
            assert_eq!(response.status(), expected);
            let downstream = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
            if chunked {
                assert_eq!(downstream.as_ref(), body.as_bytes());
            }
            let log = recv_terminal_request_log(&mut log_rx).await;
            assert_eq!(log.error_code.as_deref(), reason.map(|_| "GW_FAKE_200"));
            if let Some(reason) = reason {
                assert!(
                    log.attempts_json.contains(reason)
                        || parse_special_settings(&log)
                            .iter()
                            .any(|entry| entry["reason"] == reason)
                );
            }
            server.await.unwrap();
        }
    }
}

#[tokio::test(flavor = "current_thread")]
async fn responses_input_switch_controls_normalization_of_compressed_requests() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    let dir = tempfile::tempdir().unwrap();
    let db = db::init_for_tests(&dir.path().join("responses-input-gzip.sqlite")).unwrap();
    let (url, mut captured, server) = scripted_upstream(vec![
        (
            "200 OK",
            "application/json",
            r#"{"id":"resp_ok","object":"response","output":[]}"#,
            false,
        );
        2
    ])
    .await;
    insert_codex_provider(&db, url);
    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
    let router = build_router(gateway_state(handle.clone(), db, log_tx));
    let request = r#"{"model":"gpt-test","input":{"type":"function_call_output","call_id":"call_1","output":"ok"}}"#;
    for enabled in [true, false] {
        settings::write(
            &handle,
            &settings::AppSettings {
                enable_codex_session_id_completion: false,
                enable_response_input_rectifier: enabled,
                ..Default::default()
            },
        )
        .unwrap();
        let response = router
            .clone()
            .oneshot(
                json_request("/v1/codex/responses")
                    .header(header::CONTENT_ENCODING, "gzip")
                    .body(Body::from(gzip_bytes(request.as_bytes())))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let _ = to_bytes(response.into_body(), 1024).await.unwrap();
        let wire = captured.try_recv().expect("captured Responses request");
        assert!(!wire.has_header_line("content-encoding:"));
        let body: Value = serde_json::from_slice(&wire.body).unwrap();
        let original = serde_json::from_str::<Value>(request).unwrap();
        assert_eq!(
            body["input"],
            if enabled {
                serde_json::json!([original["input"]])
            } else {
                original["input"].clone()
            }
        );
        let log = recv_terminal_request_log(&mut log_rx).await;
        assert_eq!(
            parse_special_settings_or_empty(&log).iter().any(|entry| {
                entry["type"] == "response_input_rectifier" && entry["action"] == "object_to_array"
            }),
            enabled
        );
    }
    server.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn gemini_repair_uses_only_non_transient_budget_and_replays_once() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    let error = r#"{"error":{"message":"Unknown name \"id\" at 'contents[0].parts[0].function_call': Cannot find field."}}"#;
    let echoed_error = r#"{"detail":[{"loc":["body","model"],"msg":"Unrecognized model","input":{"message":"Unknown name \"id\" at 'contents[0].parts[0].function_call'"}}]}"#;
    for (budget, policy_enabled, repair_enabled, error_body, expected_calls) in [
        (1, false, true, error, 1),
        (1, true, true, error, 1),
        (3, true, false, error, 1),
        (3, true, true, echoed_error, 1),
        (3, true, true, error, 2),
    ] {
        let mut config = settings::AppSettings {
            failover_max_attempts_per_provider: budget,
            failover_max_providers_to_try: 1,
            enable_gemini_function_id_rectifier: repair_enabled,
            provider_cooldown_seconds: 0,
            ..Default::default()
        };
        config.upstream_retry_policy.enabled = policy_enabled;
        config.upstream_retry_policy.max_retries = 4;
        config.upstream_retry_policy.counts_toward_circuit_breaker = true;
        settings::write(&handle, &config).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let db = db::init_for_tests(&dir.path().join("gemini-repair-budget.sqlite")).unwrap();
        let (url, mut captured, server) = scripted_upstream(vec![
            (
                "400 Bad Request",
                "application/json",
                error_body,
                false
            );
            3
        ])
        .await;
        insert_provider_with_priority(&db, "gemini", "Gemini upstream", url, 0);
        let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
        let router = build_router(gateway_state(handle.clone(), db, log_tx));
        let response = router.oneshot(json_request("/gemini/v1beta/models/test:generateContent")
            .body(Body::from(r#"{"contents":[{"parts":[{"functionCall":{"id":"func-1","name":"lookup","args":{"key":1}}}]}]}"#))
            .unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let _ = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
        let log = recv_terminal_request_log(&mut log_rx).await;
        let attempts: Value = serde_json::from_str(&log.attempts_json).unwrap();
        assert_eq!(attempts.as_array().unwrap().len(), expected_calls);
        for index in 0..expected_calls {
            let captured = captured.try_recv().expect("captured upstream request");
            let root: Value = serde_json::from_slice(&captured.body).unwrap();
            let function = &root["contents"][0]["parts"][0]["functionCall"];
            assert_eq!(function["name"], "lookup");
            assert_eq!(function.get("id").is_some(), index == 0);
        }
        assert!(captured.try_recv().is_err());
        let fix_count = parse_special_settings_or_empty(&log)
            .iter()
            .filter(|entry| entry["type"] == "gemini_function_id_rectifier" && entry["hit"] == true)
            .count();
        assert_eq!(fix_count, expected_calls - 1);
        if expected_calls == 2 {
            assert_eq!(attempts[0]["decision"], "retry");
            assert_eq!(attempts[0]["circuit_failure_count"], 0);
            assert!(!attempts[0]["reason"]
                .as_str()
                .unwrap()
                .contains("retry_rule"));
        }
        server.abort();
    }
}

#[tokio::test(flavor = "current_thread")]
async fn oauth_limited_cross_source_still_routes_and_attributes_to_oauth_target() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let mut env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    let mut config = settings::AppSettings {
        failover_max_attempts_per_provider: 1,
        failover_max_providers_to_try: 1,
        ..Default::default()
    };
    disable_upstream_retry_policy(&mut config);
    settings::write(&handle, &config).unwrap();
    let db = db::init_for_tests(&home.path().join("quota-cross-target.sqlite")).unwrap();
    let (url, mut captured, server) = scripted_upstream(vec![(
        "200 OK", "application/json",
        r#"{"id":"resp-target","object":"response","status":"completed","model":"codex-target","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}]}"#,
        false,
    )]).await;
    env.set_var("AIO_CODING_HUB_TEST_CODEX_OAUTH_BASE_URL", url);
    let source = insert_codex_oauth_provider_with_priority(&db, "Limited Source", 0);
    let target = insert_codex_oauth_provider_with_priority(&db, "Healthy Target", 1);
    crate::domain::provider_oauth_limits::save_exhausted_snapshot(&db, source, None).unwrap();
    let mode = insert_sort_mode_route(&db, "OAuth cross route", "codex", vec![source, target]);
    crate::sort_modes::set_active(&db, "codex", Some(mode)).unwrap();
    set_member_cross_routing_policy(
        &db,
        mode,
        "codex",
        source,
        &gateway_provider_uuid(&db, target),
        "codex-target",
        None,
    );
    let (tx, mut rx) = tokio::sync::mpsc::channel(8);
    let router = build_router(gateway_state(handle, db, tx));
    let response = router
        .oneshot(
            json_request("/v1/responses")
                .body(Body::from(
                    r#"{"model":"grok-source","input":"hello","stream":false}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let _ = to_bytes(response.into_body(), 4_096).await.unwrap();
    let request: Value = serde_json::from_slice(&captured.recv().await.unwrap().body).unwrap();
    assert_eq!(request["model"], "codex-target");
    let log = recv_terminal_request_log(&mut rx).await;
    assert_single_success_attempt(&log, target);
    assert_eq!(log.oauth_cost_source_provider_id, Some(target));
    server.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn temporary_claude_target_replays_without_reintroducing_effort_then_falls_back() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let mut env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    let mut config = settings::AppSettings {
        failover_max_attempts_per_provider: 2,
        failover_max_providers_to_try: 2,
        provider_cooldown_seconds: 0,
        ..Default::default()
    };
    disable_upstream_retry_policy(&mut config);
    settings::write(&handle, &config).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let db =
        db::init_for_tests(&dir.path().join("thinking-effort-temporary-target.sqlite")).unwrap();
    let (source_url, mut source, source_task) = scripted_upstream(vec![(
        "200 OK",
        "application/json",
        r#"{"id":"msg-source","type":"message","content":[]}"#,
        false,
    )])
    .await;
    let (target_url, mut target, target_task) = scripted_upstream(vec![
        ("400 Bad Request", "application/json", r#"{"error":{"message":"thinking cannot be disabled when output_config.effort is set"}}"#, false),
        ("404 Not Found", "application/json", r#"{"error":{"message":"model not found"}}"#, false),
    ]).await;
    env.set_var(
        "AIO_CODING_HUB_TEST_CLAUDE_OAUTH_BASE_URL",
        source_url.clone(),
    );
    let source_id = insert_provider_with_priority(&db, "claude", "Source", source_url, 0);
    providers::update_oauth_tokens(
        &db,
        source_id,
        "oauth",
        "claude_oauth",
        "source-access-token",
        None,
        None,
        "https://example.invalid/token",
        "test-client",
        None,
        Some(crate::shared::time::now_unix_seconds() + 7_200),
        None,
    )
    .unwrap();
    let target_id = insert_provider_with_priority(&db, "claude", "Temporary target", target_url, 1);
    let mode = insert_sort_mode_route(&db, "Claude route", "claude", vec![source_id, target_id]);
    crate::sort_modes::set_active(&db, "claude", Some(mode)).unwrap();
    set_member_cross_routing_policy(
        &db,
        mode,
        "claude",
        source_id,
        &gateway_provider_uuid(&db, target_id),
        "claude-target",
        Some("low"),
    );
    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
    let state = gateway_state(handle, db, log_tx);
    let session = Arc::clone(&state.session);
    let router = build_router(state);
    let response = router.oneshot(json_request("/claude/v1/messages")
        .header("x-session-id", "effort-original")
        .body(Body::from(r#"{"model":"grok-source","max_tokens":10,"thinking":{"type":"disabled"},"output_config":{"effort":"high","verbosity":"high"},"messages":[{"role":"user","content":"hi"}]}"#))
        .unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let _ = to_bytes(response.into_body(), 1024).await.unwrap();
    let first_target: Value = serde_json::from_slice(&target.recv().await.unwrap().body).unwrap();
    let replay: Value = serde_json::from_slice(&target.recv().await.unwrap().body).unwrap();
    let original: Value = serde_json::from_slice(&source.recv().await.unwrap().body).unwrap();
    assert_eq!(first_target["model"], "claude-target");
    assert_eq!(first_target["output_config"]["effort"], "low");
    assert_eq!(replay["model"], "claude-target");
    assert_eq!(
        replay["output_config"],
        serde_json::json!({"verbosity":"high"})
    );
    assert_eq!(original["model"], "grok-source");
    assert_eq!(original["output_config"]["effort"], "high");
    let log = recv_terminal_request_log(&mut log_rx).await;
    assert_eq!(log.oauth_cost_source_provider_id, Some(source_id));
    let attempts: Value = serde_json::from_str(&log.attempts_json).unwrap();
    assert_eq!(attempts.as_array().unwrap().len(), 3);
    assert_eq!(attempts[0]["provider_id"], target_id);
    assert_eq!(attempts[0]["decision"], "retry");
    assert_eq!(attempts[0]["circuit_failure_count"], 0);
    assert_eq!(attempts[1]["provider_id"], target_id);
    assert_eq!(attempts[2]["provider_id"], source_id);
    assert_eq!(
        session.get_bound_provider(
            "claude",
            "effort-original",
            session.capture_route_generation("claude"),
            crate::shared::time::now_unix_seconds(),
        ),
        Some(source_id)
    );
    source_task.await.unwrap();
    target_task.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn native_codex_heartbeats_timeout_before_commit_then_retry_or_switch() {
    assert_native_codex_heartbeat_recovery(true).await;
    assert_native_codex_heartbeat_recovery(false).await;
}

async fn assert_native_codex_heartbeat_recovery(retry: bool) {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    let mut config = settings::AppSettings {
        failover_max_attempts_per_provider: 1,
        failover_max_providers_to_try: if retry { 1 } else { 2 },
        upstream_first_byte_timeout_seconds: if retry { 5 } else { 0 },
        provider_cooldown_seconds: 0,
        ..Default::default()
    };
    config.upstream_retry_policy.enabled = retry;
    config.upstream_retry_policy.backoff_ms = 0;
    settings::write(&handle, &config).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let db = db::init_for_tests(&dir.path().join("first-output-heartbeat.sqlite")).unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let provider = insert_codex_provider(&db, format!("http://{}", listener.local_addr().unwrap()));
    db.open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET stream_idle_timeout_seconds = 1 WHERE id = ?1",
            [provider],
        )
        .unwrap();
    let (next_listener, success_provider) = if retry {
        (None, provider)
    } else {
        let next = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let next_id = insert_codex_provider_with_priority(
            &db,
            "Fallback",
            format!("http://{}", next.local_addr().unwrap()),
            1,
        );
        (Some(next), next_id)
    };
    let upstream = tokio::spawn(async move {
        let (mut first, _) = listener.accept().await.unwrap();
        let _ = read_complete_http_request_bytes(&mut first).await;
        first.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n").await.unwrap();
        let heartbeat = tokio::spawn(async move {
            let frame = ": never-visible\n\n";
            let wire = format!("{:X}\r\n{frame}\r\n", frame.len());
            let mut ticks = tokio::time::interval(Duration::from_millis(50));
            loop {
                ticks.tick().await;
                if first.write_all(wire.as_bytes()).await.is_err() {
                    break;
                }
            }
        });
        let (mut second, _) = next_listener
            .as_ref()
            .unwrap_or(&listener)
            .accept()
            .await
            .unwrap();
        heartbeat.abort();
        let _ = read_complete_http_request_bytes(&mut second).await;
        let success = concat!(
            "data: {\"type\":\"response.output_text.delta\",\"delta\":\"recovered\"}\n\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"recovered\"}]}],\"usage\":{\"input_tokens\":2,\"output_tokens\":1}}}\n\n"
        );
        let wire = format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{success}", success.len());
        second.write_all(wire.as_bytes()).await.unwrap();
        second.shutdown().await.unwrap();
    });
    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
    let router = build_router(gateway_state(handle, db, log_tx));
    let request = json_request("/v1/responses")
        .body(Body::from(
            r#"{"model":"gpt-test","input":[],"stream":true}"#,
        ))
        .unwrap();
    let response = tokio::time::timeout(Duration::from_secs(4), router.oneshot(request))
        .await
        .expect("heartbeats must not hold the route")
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
    assert!(String::from_utf8_lossy(&body).contains("recovered"));
    assert!(!String::from_utf8_lossy(&body).contains("never-visible"));
    let log = recv_terminal_request_log(&mut log_rx).await;
    assert_eq!(log.error_code, None);
    let attempts: Value = serde_json::from_str(&log.attempts_json).unwrap();
    assert_eq!(attempts.as_array().unwrap().len(), 2);
    assert_eq!(attempts[0]["provider_id"], provider);
    assert_eq!(attempts[0]["error_code"], "GW_UPSTREAM_TIMEOUT");
    assert_eq!(
        attempts[0]["decision"],
        if retry { "retry" } else { "switch" }
    );
    assert_eq!(attempts[0]["timeout_secs"], 1);
    assert!(attempts[0]["outcome"]
        .as_str()
        .unwrap()
        .starts_with("stream_first_output_timeout"));
    assert_eq!(attempts[1]["provider_id"], success_provider);
    assert_eq!(attempts[1]["outcome"], "success");
    upstream.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn native_codex_prefix_cap_hands_deadline_to_committed_relay() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    settings::write(
        &handle,
        &settings::AppSettings {
            upstream_first_byte_timeout_seconds: 5,
            enable_codex_responses_overload_error_rewrite: true,
            ..Default::default()
        },
    )
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let db = db::init_for_tests(&dir.path().join("first-output-after-commit.sqlite")).unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let provider = insert_codex_provider(&db, format!("http://{}", listener.local_addr().unwrap()));
    db.open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET stream_idle_timeout_seconds = 2 WHERE id = ?1",
            [provider],
        )
        .unwrap();
    let upstream = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let _ = read_complete_http_request_bytes(&mut socket).await;
        socket.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n").await.unwrap();
        let frame = format!(": {}\n\n", "x".repeat(4096));
        let payload = frame.repeat(300);
        let wire = format!("{:X}\r\n{payload}\r\n", payload.len());
        socket.write_all(wire.as_bytes()).await.unwrap();
        let heartbeat = ": keepalive\n\n";
        let wire = format!("{:X}\r\n{heartbeat}\r\n", heartbeat.len());
        let mut ticks = tokio::time::interval(Duration::from_millis(10));
        loop {
            ticks.tick().await;
            if socket.write_all(wire.as_bytes()).await.is_err() {
                break;
            }
        }
    });
    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
    let router = build_router(gateway_state(handle, db, log_tx));
    let request = json_request("/v1/responses")
        .body(Body::from(
            r#"{"model":"gpt-test","input":[],"stream":true}"#,
        ))
        .unwrap();
    let response = tokio::time::timeout(Duration::from_secs(5), router.oneshot(request))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    // Keep the downstream body unpolled until timeout finalization has been persisted.
    let log = tokio::time::timeout(Duration::from_secs(5), log_rx.recv())
        .await
        .expect("committed relay must stop under backpressure")
        .unwrap();
    assert_eq!(log.error_code.as_deref(), Some("GW_STREAM_IDLE_TIMEOUT"));
    let settings = parse_special_settings(&log);
    assert!(settings
        .iter()
        .any(|entry| entry["reason"] == "buffer_cap_reached"));
    assert!(settings.iter().any(|entry| {
        entry["type"] == "stream_first_output_timeout" && entry["phase"] == "after_commit"
    }));
    let body = to_bytes(response.into_body(), 2 * 1024 * 1024)
        .await
        .unwrap();
    assert!(body.starts_with(b": "));
    assert!(log_rx.try_recv().is_err());
    upstream.abort();
}

#[tokio::test(flavor = "current_thread")]
async fn native_codex_gzip_failed_keeps_negative_unknown_and_disabled_classification() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    for (message, enabled, classification) in [
        ("content_policy rejected the request", true, "non_retryable"),
        ("temporary unspecified reason", true, "unknown"),
        ("Selected model is at capacity", false, "disabled"),
    ] {
        let mut config = settings::AppSettings {
            failover_max_attempts_per_provider: 1,
            failover_max_providers_to_try: 1,
            ..Default::default()
        };
        config.upstream_retry_policy.stream_internal_errors.enabled = enabled;
        settings::write(&handle, &config).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let db = db::init_for_tests(&dir.path().join("gzip-failed.sqlite")).unwrap();
        let error = serde_json::json!({
            "type": "response.failed",
            "response": {"id": "resp_gzip", "status": "failed", "error": {"message": message}}
        });
        let first = format!("event: response.failed\ndata: {error}\n\n");
        let (url, calls, upstream) =
            spawn_retrying_sse_upstream(gzip_bytes(first.as_bytes()), true, "unexpected retry")
                .await;
        insert_codex_provider(&db, url);
        let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
        let router = build_router(gateway_state(handle.clone(), db, log_tx));
        let response = router
            .oneshot(
                json_request("/v1/responses")
                    .body(Body::from(
                        r#"{"model":"gpt-test","input":[],"stream":true}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert!(!response.headers().contains_key(header::CONTENT_ENCODING));
        let body = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
        assert!(String::from_utf8_lossy(&body).contains(message));
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
        let log = recv_terminal_request_log(&mut log_rx).await;
        let attempts: Value = serde_json::from_str(&log.attempts_json).unwrap();
        assert_eq!(attempts.as_array().unwrap().len(), 1);
        assert_eq!(
            attempts[0]["stream_internal_error"]["classification"],
            classification
        );
        assert_eq!(
            attempts[0]["stream_internal_error"]["disposition"],
            "forwarded_after_commit"
        );
        upstream.abort();
    }
}

#[tokio::test(flavor = "current_thread")]
async fn provider_upstream_compression_and_http1_only_route_behavior() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    settings::write(
        &handle,
        &settings::AppSettings {
            enable_codex_session_id_completion: false,
            failover_max_attempts_per_provider: 1,
            failover_max_providers_to_try: 1,
            ..Default::default()
        },
    )
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let db = db::init_for_tests(&dir.path().join("upstream-compression-h1.sqlite")).unwrap();
    let (url, mut captured, server) = scripted_upstream(vec![(
        "200 OK",
        "application/json",
        r#"{"id":"resp_zstd","object":"response","output":[]}"#,
        false,
    )])
    .await;
    let provider_id = insert_codex_provider(&db, url);
    db.open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET upstream_http_protocol = 'http1_only', upstream_request_compression = 'zstd' WHERE id = ?1",
            [provider_id],
        )
        .unwrap();

    let payload = serde_json::json!({
        "model": "gpt-6.2-sol",
        "input": [{
            "role": "user",
            "content": [{
                "type": "input_text",
                "text": "compress this repeated payload ".repeat(90),
            }],
        }],
    })
    .to_string();
    assert!(payload.len() >= 1024);

    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
    let router = build_router(gateway_state(handle, db, log_tx));
    let response = router
        .oneshot(
            json_request("/v1/responses")
                .body(Body::from(payload.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let _ = to_bytes(response.into_body(), 4096).await.unwrap();

    let wire = captured.try_recv().expect("captured zstd request");
    assert!(wire.has_header_line("content-encoding: zstd"));
    assert!(wire.body.len() < payload.len());
    let decoded = zstd::stream::decode_all(wire.body.as_slice()).expect("valid zstd upstream body");
    assert_eq!(decoded, payload.as_bytes());

    let log = recv_terminal_request_log(&mut log_rx).await;
    let telemetry: Value = serde_json::from_str(
        log.request_telemetry_json
            .as_deref()
            .expect("request telemetry json"),
    )
    .unwrap();
    assert_eq!(telemetry["payload"]["request_encoding"], "zstd");
    assert_eq!(telemetry["payload"]["request_wire_bytes"], wire.body.len());
    assert_eq!(telemetry["payload"]["request_decoded_bytes"], payload.len());
    assert_eq!(telemetry["network"]["http_version"], "h1");
    server.await.unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn provider_upstream_compression_falls_back_to_identity_on_415_and_parse_400_only() {
    let _env_lock = crate::test_support::test_env_lock();
    let home = tempfile::tempdir().unwrap();
    let _env = isolate_app_env(home.path());
    let app = tauri::test::mock_app();
    let handle = app.handle().clone();
    settings::write(
        &handle,
        &settings::AppSettings {
            enable_codex_session_id_completion: false,
            failover_max_attempts_per_provider: 1,
            failover_max_providers_to_try: 1,
            ..Default::default()
        },
    )
    .unwrap();
    let payload = serde_json::json!({
        "model": "gpt-6.2-sol",
        "input": [{
            "role": "user",
            "content": [{
                "type": "input_text",
                "text": "fallback test repeated content ".repeat(80),
            }],
        }],
    })
    .to_string();

    // Case 1: 415 Unsupported Media Type retries once in plaintext even when max_attempts=1.
    {
        let dir = tempfile::tempdir().unwrap();
        let db = db::init_for_tests(&dir.path().join("compression-415.sqlite")).unwrap();
        let (url, mut captured, server) = scripted_upstream(vec![
            (
                "415 Unsupported Media Type",
                "application/json",
                r#"{"error":"unsupported content-encoding"}"#,
                false,
            ),
            (
                "200 OK",
                "application/json",
                r#"{"id":"resp_415_ok","object":"response","output":[]}"#,
                false,
            ),
        ])
        .await;
        let provider_id = insert_codex_provider(&db, url);
        db.open_connection()
            .unwrap()
            .execute(
                "UPDATE providers SET upstream_request_compression = 'zstd' WHERE id = ?1",
                [provider_id],
            )
            .unwrap();
        let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
        let router = build_router(gateway_state(handle.clone(), db, log_tx));
        let response = router
            .oneshot(
                json_request("/v1/responses")
                    .body(Body::from(payload.clone()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let _ = to_bytes(response.into_body(), 4096).await.unwrap();
        let first = captured.try_recv().expect("first compressed attempt");
        let second = captured
            .try_recv()
            .expect("second identity fallback attempt");
        assert!(first.has_header_line("content-encoding: zstd"));
        assert!(!second.has_header_line("content-encoding:"));
        assert_eq!(second.body, payload.as_bytes());
        let log = recv_terminal_request_log(&mut log_rx).await;
        assert!(parse_special_settings_or_empty(&log).iter().any(|entry| {
            entry["type"] == "upstream_request_compression_fallback"
                && entry["encoding"] == "zstd"
                && entry["status"] == 415
        }));
        server.await.unwrap();
    }

    // Case 2: 400 JSON parse error retries once in plaintext; semantic 400 does not retry.
    {
        let dir = tempfile::tempdir().unwrap();
        let db = db::init_for_tests(&dir.path().join("compression-400.sqlite")).unwrap();
        let (url, mut captured, server) = scripted_upstream(vec![
            (
                "400 Bad Request",
                "application/json",
                r#"{"error":{"message":"invalid character '\\x1f' looking for beginning of value"}}"#,
                false,
            ),
            (
                "200 OK",
                "application/json",
                r#"{"id":"resp_400_ok","object":"response","output":[]}"#,
                false,
            ),
            (
                "400 Bad Request",
                "application/json",
                r#"{"error":{"code":"context_length_exceeded","message":"input too long"}}"#,
                false,
            ),
        ])
        .await;
        let provider_id = insert_codex_provider(&db, url);
        db.open_connection()
            .unwrap()
            .execute(
                "UPDATE providers SET upstream_request_compression = 'gzip' WHERE id = ?1",
                [provider_id],
            )
            .unwrap();
        let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(8);
        let router = build_router(gateway_state(handle.clone(), db, log_tx));

        // 2a: parse 400 falls back to identity and succeeds.
        let response = router
            .clone()
            .oneshot(
                json_request("/v1/responses")
                    .body(Body::from(payload.clone()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let _ = to_bytes(response.into_body(), 4096).await.unwrap();
        let first = captured.try_recv().expect("first gzip attempt");
        let second = captured
            .try_recv()
            .expect("second identity fallback attempt");
        assert!(first.has_header_line("content-encoding: gzip"));
        assert!(!second.has_header_line("content-encoding:"));
        assert_eq!(second.body, payload.as_bytes());
        let log = recv_terminal_request_log(&mut log_rx).await;
        assert!(parse_special_settings_or_empty(&log).iter().any(|entry| {
            entry["type"] == "upstream_request_compression_fallback"
                && entry["encoding"] == "gzip"
                && entry["status"] == 400
        }));

        // 2b: semantic 400 does NOT trigger fallback retry.
        let response = router
            .oneshot(
                json_request("/v1/responses")
                    .body(Body::from(payload))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let _ = to_bytes(response.into_body(), 4096).await.unwrap();
        let third = captured.try_recv().expect("single semantic 400 attempt");
        assert!(third.has_header_line("content-encoding: gzip"));
        assert!(captured.try_recv().is_err());
        let _ = recv_terminal_request_log(&mut log_rx).await;
        server.await.unwrap();
    }
}
