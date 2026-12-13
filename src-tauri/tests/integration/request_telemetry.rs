use crate::support::TestApp;
use aio_coding_hub_lib::test_support as fixtures;
use axum::body::{to_bytes, Body, Bytes};
use axum::extract::ConnectInfo;
use axum::http::{header, Method, Request, StatusCode};
use flate2::{write::GzEncoder, Compression};
use serde_json::{json, Value};
use std::io::Write;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tower::ServiceExt;

const CHAT_PATH: &str = "/v1/chat/completions";
const CHAT_REQUEST: &str = r#"{"model":"gpt-5","messages":[{"role":"user","content":"hello"}]}"#;
const CHAT_RESPONSE: &[u8] = br#"{"id":"test","object":"chat.completion","choices":[]}"#;

struct ReceivedRequest {
    first_line: String,
    body: Vec<u8>,
}

async fn read_request(socket: &mut TcpStream) -> ReceivedRequest {
    let mut reader = BufReader::new(socket);
    let mut first_line = String::new();
    reader.read_line(&mut first_line).await.unwrap();
    let mut lengths = Vec::new();
    loop {
        let mut line = String::new();
        assert_ne!(reader.read_line(&mut line).await.unwrap(), 0);
        if line == "\r\n" {
            break;
        }
        let (name, value) = line.split_once(':').unwrap();
        assert!(!name.eq_ignore_ascii_case("transfer-encoding"));
        if name.eq_ignore_ascii_case("content-length") {
            lengths.push(value.trim().parse::<usize>().unwrap());
        }
    }
    let [length] = lengths.as_slice() else {
        panic!("expected exactly one Content-Length, received {lengths:?}");
    };
    let mut body = vec![0; *length];
    reader.read_exact(&mut body).await.unwrap();
    ReceivedRequest { first_line, body }
}

async fn send_reply(socket: &mut TcpStream, status: &str, headers: &str, body: &[u8]) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n",
        body.len()
    );
    socket.write_all(head.as_bytes()).await.unwrap();
    socket.write_all(body).await.unwrap();
    socket.shutdown().await.unwrap();
}

async fn bind_upstream_listener() -> TcpListener {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    if listener.local_addr().unwrap().port() == 37123 {
        return TcpListener::bind("127.0.0.1:0").await.unwrap();
    }
    listener
}

async fn upstream(
    status: &'static str,
    headers: &'static str,
    body: Vec<u8>,
) -> (String, JoinHandle<ReceivedRequest>) {
    let listener = bind_upstream_listener().await;
    let url = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let request = read_request(&mut socket).await;
        send_reply(&mut socket, status, headers, &body).await;
        request
    });
    (url, task)
}

struct LoggedResponse {
    body: Bytes,
    telemetry: Value,
    attempts: Vec<Value>,
    ttfb_ms: Option<u64>,
    provider_id: i64,
}

async fn route_request(path: &str, body: String, urls: &[String]) -> LoggedResponse {
    route_request_observed(path, body, urls, None).await
}

type LiveSnapshot = Box<dyn Fn() -> Value + Send + Sync>;

async fn route_request_observed(
    path: &str,
    body: String,
    urls: &[String],
    snapshot_tx: Option<oneshot::Sender<LiveSnapshot>>,
) -> LoggedResponse {
    let app = TestApp::new();
    let handle = app.handle();
    let mut settings = fixtures::settings_get_json(&handle).unwrap();
    settings["failover_max_attempts_per_provider"] = json!(1);
    settings["upstream_retry_policy"]["enabled"] = json!(false);
    settings["enable_codex_session_id_completion"] = json!(false);
    fixtures::settings_set_json(&handle, settings).unwrap();
    fixtures::cli_proxy_set_enabled_json(&handle, "codex", true, "http://127.0.0.1:37123").unwrap();
    let mut provider_ids = Vec::with_capacity(urls.len());
    for (index, url) in urls.iter().enumerate() {
        let saved = fixtures::provider_upsert_json(
            &handle,
            fixtures::ProviderUpsertJsonInput {
                provider_id: None,
                cli_key: "codex".into(),
                name: format!("Telemetry {}", index + 1),
                base_urls: vec![url.clone()],
                base_url_mode: "order".into(),
                api_key: Some("synthetic-key".into()),
                enabled: true,
                cost_multiplier: 1.0,
                priority: Some(index as i64),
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
        provider_ids.push(saved["id"].as_i64().unwrap());
    }
    fixtures::provider_default_route_set_order(&handle, "codex", provider_ids).unwrap();
    let (router, writer, snapshot) = fixtures::request_telemetry_test_router(&handle).unwrap();
    if let Some(tx) = snapshot_tx {
        assert!(
            tx.send(Box::new(snapshot)).is_ok(),
            "snapshot reader dropped"
        );
    }
    let mut request = Request::builder()
        .method(Method::POST)
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body))
        .unwrap();
    request
        .extensions_mut()
        .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 50000))));

    let (trace, body) = tokio::time::timeout(Duration::from_secs(5), async {
        let response = router.oneshot(request).await.unwrap();
        let status = response.status();
        let trace = response
            .headers()
            .get("x-trace-id")
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();
        let body = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
        (trace, body)
    })
    .await
    .unwrap();
    tokio::time::timeout(Duration::from_secs(5), writer)
        .await
        .unwrap()
        .unwrap();
    let connection = rusqlite::Connection::open(fixtures::db_path(&handle).unwrap()).unwrap();
    let (telemetry, attempts, ttfb_ms, provider_id): (String, String, Option<i64>, i64) =
        connection
            .query_row(
                "SELECT request_telemetry_json, attempts_json, ttfb_ms, final_provider_id
             FROM request_logs WHERE trace_id = ?1",
                [&trace],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
    LoggedResponse {
        body,
        telemetry: serde_json::from_str(&telemetry).unwrap(),
        attempts: serde_json::from_str(&attempts).unwrap(),
        ttfb_ms: ttfb_ms.map(|value| u64::try_from(value).unwrap()),
        provider_id,
    }
}

#[tokio::test(flavor = "current_thread")]
async fn large_post_preserves_fixed_length_body_and_persists_wire_sizes() {
    let body = json!({
        "model":"gpt-5",
        "messages":[{"role":"user","content":"x".repeat(140 * 1024)}]
    })
    .to_string();
    let (url, upstream_task) = upstream(
        "200 OK",
        "Content-Type: application/json\r\n",
        CHAT_RESPONSE.to_vec(),
    )
    .await;
    let logged = route_request(CHAT_PATH, body.clone(), &[url]).await;
    let captured = upstream_task.await.unwrap();
    assert_eq!(
        captured.first_line,
        "POST /v1/chat/completions HTTP/1.1\r\n"
    );
    assert_eq!(captured.body, body.as_bytes());
    let downstream: Value = serde_json::from_slice(&logged.body).unwrap();
    assert_eq!(downstream["id"], "test");
    let timing = &logged.telemetry["timing"];
    assert_eq!(
        timing["gateway_prepare_ms"],
        timing["final_attempt_send_offset_ms"]
    );
    assert!(timing["connect_wait_ms"].is_u64());
    assert!(timing["upload_ms"].is_u64());
    assert!(timing["response_headers_ms"].is_u64());
    assert!(timing.get("first_output_ms").is_none());
    let payload = &logged.telemetry["payload"];
    assert_eq!(payload["request_wire_bytes"], body.len());
    assert_eq!(payload["response_bytes"], CHAT_RESPONSE.len());
}

#[tokio::test(flavor = "current_thread")]
async fn live_phase_enters_streaming_on_body_bytes_for_sse_and_buffered_json() {
    let sse = concat!(
        "event: response.output_text.delta\n",
        "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n",
        "event: response.completed\n",
        "data: {\"type\":\"response.completed\",\"response\":",
        "{\"id\":\"test\",\"status\":\"completed\",\"output\":[]}}\n\n",
    );
    for (path, request, content_type, response) in [
        (CHAT_PATH, CHAT_REQUEST, "application/json", CHAT_RESPONSE),
        (
            "/v1/responses",
            r#"{"model":"gpt-5","input":"hello","stream":true}"#,
            "text/event-stream",
            sse.as_bytes(),
        ),
    ] {
        let listener = bind_upstream_listener().await;
        let url = format!("http://{}", listener.local_addr().unwrap());
        let (snapshot_tx, snapshot_rx) = oneshot::channel::<LiveSnapshot>();
        let task = tokio::spawn(async move {
            let snapshot = snapshot_rx.await.unwrap();
            let (mut socket, _) = listener.accept().await.unwrap();
            read_request(&mut socket).await;
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                response.len()
            );
            socket.write_all(head.as_bytes()).await.unwrap();
            let waiting = &snapshot()[0];
            assert_eq!(waiting["live_phase"], "waiting_first_byte");
            assert!(waiting["upload_sent_bytes"].is_null());
            assert!(waiting["upload_total_bytes"].is_null());

            socket.write_all(&response[..1]).await.unwrap();
            tokio::time::timeout(Duration::from_secs(2), async {
                let mut ticks = tokio::time::interval(Duration::from_millis(5));
                loop {
                    ticks.tick().await;
                    if snapshot()[0]["live_phase"] == "streaming" {
                        break;
                    }
                }
            })
            .await
            .expect("first nonempty response chunk must enter streaming before EOF");
            socket.write_all(&response[1..]).await.unwrap();
            socket.shutdown().await.unwrap();
        });
        let logged = route_request_observed(path, request.into(), &[url], Some(snapshot_tx)).await;
        task.await.unwrap();
        assert!(!logged.body.is_empty());
    }
}

#[tokio::test(flavor = "current_thread")]
async fn post_redirect_sends_the_original_endpoint_once_and_omits_upload_timing() {
    for status in ["307 Temporary Redirect", "308 Permanent Redirect"] {
        assert_post_redirect_phase(status).await;
    }
}

async fn assert_post_redirect_phase(status: &'static str) {
    let listener = bind_upstream_listener().await;
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (snapshot_tx, snapshot_rx) = oneshot::channel::<LiveSnapshot>();
    let upstream_task = tokio::spawn(async move {
        let snapshot = snapshot_rx.await.unwrap();
        let (mut first, _) = listener.accept().await.unwrap();
        let first_request = read_request(&mut first).await;
        send_reply(&mut first, status, "Location: /redirected\r\n", b"").await;
        let (mut second, _) = listener.accept().await.unwrap();
        let second_request = read_request(&mut second).await;
        let replay = &snapshot()[0];
        assert_eq!(replay["live_phase"], "waiting_first_byte");
        assert!(replay["upload_sent_bytes"].is_null());
        assert!(replay["upload_total_bytes"].is_null());
        if second_request.first_line.starts_with("POST /redirected ") {
            send_reply(
                &mut second,
                "200 OK",
                "Content-Type: application/json\r\n",
                CHAT_RESPONSE,
            )
            .await;
        } else {
            send_reply(
                &mut second,
                "409 Conflict",
                "",
                b"original endpoint was visited twice",
            )
            .await;
        }
        (first_request, second_request)
    });
    let logged =
        route_request_observed(CHAT_PATH, CHAT_REQUEST.into(), &[url], Some(snapshot_tx)).await;
    let (original, redirected) = upstream_task.await.unwrap();
    assert_eq!(
        original.first_line,
        "POST /v1/chat/completions HTTP/1.1\r\n"
    );
    assert_eq!(redirected.first_line, "POST /redirected HTTP/1.1\r\n");
    assert_eq!(original.body, CHAT_REQUEST.as_bytes());
    assert_eq!(redirected.body, original.body);
    assert_eq!(logged.attempts.len(), 1);
    assert!(logged.telemetry["timing"].get("connect_wait_ms").is_none());
    assert!(logged.telemetry["timing"].get("upload_ms").is_none());
    assert!(logged.attempts[0]["connect_wait_ms"].is_null());
    assert!(logged.attempts[0]["upload_ms"].is_null());
    assert_eq!(
        logged.telemetry["timing"]["response_headers_ms"],
        logged.attempts[0]["response_headers_ms"]
    );
}

#[tokio::test(flavor = "current_thread")]
async fn gzip_sse_counts_compressed_bytes_before_probe_and_records_true_first_output() {
    let heartbeat = b": heartbeat\n\nevent: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"test\",\"status\":\"in_progress\"}}\n\n";
    let output = b"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\nevent: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"test\",\"status\":\"completed\",\"output\":[{\"id\":\"tool-1\",\"type\":\"function_call\"}],\"usage\":{\"input_tokens\":1,\"output_tokens\":4,\"total_tokens\":5,\"output_tokens_details\":{\"reasoning_tokens\":3}}}}\n\n";
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(heartbeat).unwrap();
    encoder.flush().unwrap();
    let prefix_len = encoder.get_ref().len();
    encoder.write_all(output).unwrap();
    let encoded = encoder.finish().unwrap();
    let compressed_len = encoded.len();
    let listener = bind_upstream_listener().await;
    let url = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        read_request(&mut socket).await;
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Encoding: gzip\r\nContent-Length: {compressed_len}\r\nConnection: close\r\n\r\n"
        );
        socket.write_all(head.as_bytes()).await.unwrap();
        socket.write_all(&encoded[..prefix_len]).await.unwrap();
        tokio::task::yield_now().await;
        socket.write_all(&encoded[prefix_len..]).await.unwrap();
        socket.shutdown().await.unwrap();
    });
    let logged = route_request(
        "/v1/responses",
        r#"{"model":"gpt-5","input":"hello","stream":true}"#.into(),
        &[url],
    )
    .await;
    task.await.unwrap();
    assert!(String::from_utf8_lossy(&logged.body).contains("response.output_text.delta"));
    assert_eq!(
        logged.telemetry["payload"]["response_bytes"],
        compressed_len
    );
    assert_ne!(compressed_len, heartbeat.len() + output.len());
    let timing = &logged.telemetry["timing"];
    assert!(timing["response_headers_ms"].as_u64().unwrap() <= logged.ttfb_ms.unwrap());
    assert!(logged.ttfb_ms.unwrap() <= timing["first_output_ms"].as_u64().unwrap());
    let response = &logged.telemetry["response"];
    assert_eq!(response["stop_reason"], "completed");
    assert_eq!(response["tool_call_count"], 1);
    assert_eq!(response["reasoning_tokens"], 3);
    assert!(response["chunk_count"].as_u64().unwrap() > 0);
}

#[tokio::test(flavor = "current_thread")]
async fn failover_keeps_send_timings_on_their_attempt_and_reports_the_selected_payload() {
    let (first, failed) = upstream(
        "503 Service Unavailable",
        "Content-Type: application/json\r\nX-Request-Id: failed-attempt\r\nRetry-After: 12\r\n",
        br#"{"error":{"message":"temporary upstream failure"}}"#.to_vec(),
    )
    .await;
    let listener = bind_upstream_listener().await;
    let second = format!("http://{}", listener.local_addr().unwrap());
    let (snapshot_tx, snapshot_rx) = oneshot::channel::<LiveSnapshot>();
    let succeeded = tokio::spawn(async move {
        let snapshot = snapshot_rx.await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        let request = read_request(&mut socket).await;
        let current = &snapshot()[0];
        assert_eq!(current["current_attempt"]["attempt_index"], 2);
        assert_eq!(current["live_phase"], "waiting_first_byte");
        assert!(current["upload_sent_bytes"].is_null());
        assert!(current["upload_total_bytes"].is_null());
        send_reply(
            &mut socket,
            "200 OK",
            concat!(
                "Content-Type: application/json\r\n",
                "OpenAI-Request-Id: winning-attempt\r\n",
                "CF-Ray: synthetic-ray\r\n",
                "OpenAI-Processing-Ms: 23\r\n",
                "X-RateLimit-Remaining-Requests: 5\r\n"
            ),
            CHAT_RESPONSE,
        )
        .await;
        request
    });
    let logged = route_request_observed(
        CHAT_PATH,
        CHAT_REQUEST.into(),
        &[first, second],
        Some(snapshot_tx),
    )
    .await;
    assert_eq!(failed.await.unwrap().body, CHAT_REQUEST.as_bytes());
    assert_eq!(succeeded.await.unwrap().body, CHAT_REQUEST.as_bytes());
    let timing = &logged.telemetry["timing"];
    let prepare = timing["gateway_prepare_ms"].as_u64().unwrap();
    let offset = timing["final_attempt_send_offset_ms"].as_u64().unwrap();
    assert!(offset >= prepare);
    let [first, second] = logged.attempts.as_slice() else {
        panic!("expected two attempts: {:?}", logged.attempts);
    };
    assert_eq!(first["status"], 503);
    assert_eq!(second["status"], 200);
    assert_eq!(first["upstream_request_id"], "failed-attempt");
    assert_eq!(second["upstream_request_id"], "winning-attempt");
    let network = &logged.telemetry["network"];
    assert_eq!(network["http_version"], "h1");
    assert_eq!(network["upstream_request_id"], "winning-attempt");
    assert_eq!(network["cf_ray"], "synthetic-ray");
    assert_eq!(network["upstream_processing_ms"], 23);
    assert_eq!(network["proxy_mode"], "system");
    assert_eq!(network["auth_mode"], "api_key");
    assert_eq!(network["ratelimit"], json!({"requests_remaining": 5}));
    assert!(logged.telemetry.get("response").is_none());
    assert_ne!(first["provider_id"], second["provider_id"]);
    assert_eq!(logged.provider_id, second["provider_id"]);
    for key in ["connect_wait_ms", "upload_ms", "response_headers_ms"] {
        assert!(first[key].is_u64());
        assert_eq!(
            second[key], timing[key],
            "{key} belongs to the winning attempt"
        );
    }
    assert_eq!(
        logged.telemetry["payload"]["response_bytes"],
        CHAT_RESPONSE.len()
    );
}
