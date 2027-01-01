//! Usage: Upstream request sending helpers (first-byte timeout aware).

use crate::gateway::active_requests::{ActiveRequestLivePhase, LiveUploadReporter};
use crate::gateway::http_client::{self, ResolvedProxyRoute};
use crate::gateway::proxy::telemetry::{SendTiming, UploadProbe};
use crate::providers::ProviderHttpProtocol;
use axum::body::Bytes;
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use futures_core::Stream;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

pub(super) enum SendResult {
    Ok(reqwest::Response),
    Err(reqwest::Error),
    Timeout,
}

const UPLOAD_CHUNK_BYTES: usize = 32 * 1024;
const MAX_GATEWAY_REDIRECTS: usize = 10;

fn elapsed_ns(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_nanos()).unwrap_or(u64::MAX - 1)
}

struct MeteredUploadBody {
    body: Bytes,
    offset: usize,
    started: Instant,
    probe: Arc<UploadProbe>,
    live_phase: Option<Arc<LiveUploadReporter>>,
    last_reported_at: Option<Instant>,
}

impl Stream for MeteredUploadBody {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.offset == self.body.len() {
            return Poll::Ready(None);
        }
        let total = self.body.len();
        let first = self.offset == 0;
        let end = self.offset.saturating_add(UPLOAD_CHUNK_BYTES).min(total);
        let chunk = self.body.slice(self.offset..end);
        self.probe
            .observe(elapsed_ns(self.started), first, end == total);
        if let Some(reporter) = self.live_phase.as_ref() {
            if end == total {
                reporter.report(ActiveRequestLivePhase::WaitingFirstByte, None, None);
            } else {
                let now = Instant::now();
                if first
                    || self.last_reported_at.is_some_and(|previous| {
                        now.saturating_duration_since(previous) >= Duration::from_millis(150)
                    })
                {
                    reporter.report(
                        ActiveRequestLivePhase::Uploading,
                        Some(end as u64),
                        Some(total as u64),
                    );
                    self.last_reported_at = Some(now);
                }
            }
        }
        self.offset = end;
        Poll::Ready(Some(Ok(chunk)))
    }
}

fn resolve_redirect_target(
    url: &reqwest::Url,
    method: &Method,
    headers: &HeaderMap,
    status: StatusCode,
    response_headers: &HeaderMap,
    allow_cross_origin_redirect: bool,
) -> Option<(reqwest::Url, Method, HeaderMap, bool)> {
    let (next_method, drop_body) = match status {
        StatusCode::TEMPORARY_REDIRECT | StatusCode::PERMANENT_REDIRECT => (method.clone(), false),
        StatusCode::SEE_OTHER => (
            if *method == Method::HEAD {
                Method::HEAD
            } else {
                Method::GET
            },
            true,
        ),
        StatusCode::MOVED_PERMANENTLY | StatusCode::FOUND => {
            if *method == Method::POST {
                (Method::GET, true)
            } else {
                (
                    method.clone(),
                    matches!(*method, Method::GET | Method::HEAD),
                )
            }
        }
        _ => return None,
    };
    let location = response_headers.get(header::LOCATION)?.to_str().ok()?;
    let next_url = url.join(location).ok()?;
    if !matches!(next_url.scheme(), "http" | "https") {
        return None;
    }
    let same_origin = (url.scheme(), url.host_str(), url.port_or_known_default())
        == (
            next_url.scheme(),
            next_url.host_str(),
            next_url.port_or_known_default(),
        );
    if !same_origin && !allow_cross_origin_redirect {
        return None;
    }
    if same_origin
        && next_url.path() == url.path()
        && next_url.query() == url.query()
        && next_method == *method
    {
        return None;
    }
    let mut next_headers = headers.clone();
    next_headers.remove(header::CONTENT_LENGTH);
    next_headers.remove(header::HOST);
    next_headers.remove(header::PROXY_AUTHORIZATION);
    if drop_body {
        next_headers.remove(header::CONTENT_TYPE);
        next_headers.remove(header::TRANSFER_ENCODING);
        next_headers.remove(header::CONTENT_ENCODING);
    }
    if !same_origin {
        for name in [
            header::AUTHORIZATION,
            header::COOKIE,
            header::HeaderName::from_static("x-api-key"),
            header::HeaderName::from_static("x-goog-api-key"),
        ] {
            next_headers.remove(name);
        }
    }
    Some((next_url, next_method, next_headers, drop_body))
}

#[cfg(test)]
fn resolve_307_308_redirect_target(
    url: &reqwest::Url,
    headers: &HeaderMap,
    response_headers: &HeaderMap,
    allow_cross_origin_redirect: bool,
) -> Option<(reqwest::Url, HeaderMap)> {
    resolve_redirect_target(
        url,
        &Method::POST,
        headers,
        StatusCode::TEMPORARY_REDIRECT,
        response_headers,
        allow_cross_origin_redirect,
    )
    .map(|(next_url, _, next_headers, _)| (next_url, next_headers))
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn send_upstream_with_first_byte_timeout(
    client: reqwest::Client,
    proxy_route: &ResolvedProxyRoute,
    http_protocol: ProviderHttpProtocol,
    method: Method,
    url: reqwest::Url,
    headers: HeaderMap,
    body: Bytes,
    first_byte_timeout: Option<Duration>,
    attempt_started: Instant,
    probe: Option<Arc<UploadProbe>>,
    live_phase: Option<&Arc<LiveUploadReporter>>,
    allow_cross_origin_redirect: bool,
) -> (SendResult, SendTiming) {
    let send = async {
        let mut current_method = method;
        let mut current_url = url;
        let mut current_headers = headers;
        let mut current_body = body;
        let request_body = if let Some(probe) = &probe {
            current_headers.insert(
                header::CONTENT_LENGTH,
                HeaderValue::from(current_body.len() as u64),
            );
            let upload = MeteredUploadBody {
                body: current_body.clone(),
                offset: 0,
                started: attempt_started,
                probe: Arc::clone(probe),
                live_phase: live_phase.cloned(),
                last_reported_at: None,
            };
            reqwest::Body::wrap_stream(upload)
        } else {
            if let Some(reporter) = live_phase {
                reporter.report(ActiveRequestLivePhase::WaitingFirstByte, None, None);
            }
            current_body.clone().into()
        };
        let mut resp = client
            .request(current_method.clone(), current_url.clone())
            .headers(current_headers.clone())
            .body(request_body)
            .send()
            .await?;
        let mut headers_ns = elapsed_ns(attempt_started);
        for _ in 0..MAX_GATEWAY_REDIRECTS {
            if resp.url() != &current_url {
                break;
            }
            let Some((next_url, next_method, next_headers, drop_body)) = resolve_redirect_target(
                &current_url,
                &current_method,
                &current_headers,
                resp.status(),
                resp.headers(),
                allow_cross_origin_redirect,
            ) else {
                break;
            };
            if http_client::validate_gateway_target(&next_url)
                .await
                .is_err()
            {
                break;
            }
            drop(resp);
            current_url = next_url;
            current_method = next_method;
            current_headers = next_headers;
            if drop_body {
                current_body = Bytes::new();
            }
            if let Some(probe) = &probe {
                probe.mark_replayed();
            }
            if let Some(reporter) = live_phase {
                reporter.report(ActiveRequestLivePhase::WaitingFirstByte, None, None);
            }
            resp = http_client::gateway_replay_client(proxy_route, http_protocol)
                .request(current_method.clone(), current_url.clone())
                .headers(current_headers.clone())
                .body(current_body.clone())
                .send()
                .await?;
            headers_ns = elapsed_ns(attempt_started);
        }
        Ok((resp, headers_ns))
    };
    let (result, headers_ns) = if let Some(timeout) = first_byte_timeout {
        match tokio::time::timeout(timeout.saturating_sub(attempt_started.elapsed()), send).await {
            Ok(Ok((resp, ns))) => (SendResult::Ok(resp), Some(ns)),
            Ok(Err(err)) => (SendResult::Err(err), None),
            Err(_) => (SendResult::Timeout, None),
        }
    } else {
        match send.await {
            Ok((resp, ns)) => (SendResult::Ok(resp), Some(ns)),
            Err(err) => (SendResult::Err(err), None),
        }
    };
    let timing = match probe {
        Some(probe) => probe.timing(headers_ns),
        None => SendTiming {
            response_headers_ms: headers_ns.map(|ns| ns / 1_000_000),
            ..Default::default()
        },
    };
    (result, timing)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gateway::active_requests::{ActiveRequestRegistry, ActiveRequestStart};
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    use tokio::net::{TcpListener, TcpStream};

    const H2_WINDOW_BYTES: usize = 64 * 1024;
    const H2_BODY_BYTES: usize = 160 * 1024;
    const H2_TEST_TIMEOUT: Duration = Duration::from_secs(5);

    const DATA: u8 = 0;
    const HEADERS: u8 = 1;
    const SETTINGS: u8 = 4;
    const PING: u8 = 6;
    const WINDOW_UPDATE: u8 = 8;
    const CONTINUATION: u8 = 9;
    const ACK: u8 = 1;
    const END_STREAM: u8 = 1;
    const END_HEADERS: u8 = 4;

    async fn write_h2_frame(socket: &mut TcpStream, kind: u8, flags: u8, stream: u32, data: &[u8]) {
        let [_, len_hi, len_mid, len_lo] = (data.len() as u32).to_be_bytes();
        let mut frame = vec![len_hi, len_mid, len_lo, kind, flags];
        frame.extend_from_slice(&stream.to_be_bytes());
        frame.extend_from_slice(data);
        socket.write_all(&frame).await.unwrap();
    }

    async fn read_h2_data(socket: &mut TcpStream) -> (u32, Vec<u8>, bool) {
        loop {
            let mut header = [0; 9];
            socket.read_exact(&mut header).await.unwrap();
            let len = u32::from_be_bytes([0, header[0], header[1], header[2]]) as usize;
            let stream = u32::from_be_bytes(header[5..].try_into().unwrap()) & 0x7fff_ffff;
            let (kind, flags) = (header[3], header[4]);
            let mut data = vec![0; len];
            socket.read_exact(&mut data).await.unwrap();
            match kind {
                DATA => {
                    assert_ne!(stream, 0);
                    assert_eq!(flags & 0x8, 0, "test client should not pad DATA frames");
                    return (stream, data, flags & END_STREAM != 0);
                }
                SETTINGS | PING if flags & ACK == 0 => {
                    let ack = if kind == PING { data.as_slice() } else { &[] };
                    write_h2_frame(socket, kind, ACK, 0, ack).await;
                }
                SETTINGS | PING | WINDOW_UPDATE | HEADERS | CONTINUATION => {}
                _ => panic!("unexpected HTTP/2 frame type {kind} on stream {stream}"),
            }
        }
    }

    async fn accept_stalled_h2_upload(listener: &TcpListener) -> (TcpStream, u32, Vec<u8>) {
        let (mut socket, _) = listener.accept().await.unwrap();
        socket.set_nodelay(true).unwrap();
        let mut preface = [0; 24];
        socket.read_exact(&mut preface).await.unwrap();
        assert_eq!(&preface, b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
        let [a, b, c, d] = (H2_WINDOW_BYTES as u32).to_be_bytes();
        let settings = [0, 4, a, b, c, d, 0, 5, 0, 0, 0x40, 0];
        write_h2_frame(&mut socket, SETTINGS, 0, 0, &settings).await;
        // SETTINGS sets a 64 KiB stream window; the connection starts at 65,535 bytes.
        write_h2_frame(&mut socket, WINDOW_UPDATE, 0, 0, &1_u32.to_be_bytes()).await;

        let (stream, mut received, mut ended) = read_h2_data(&mut socket).await;
        while received.len() < H2_WINDOW_BYTES {
            assert!(!ended, "upload ended before exhausting the initial window");
            let (next_stream, data, end_stream) = read_h2_data(&mut socket).await;
            assert_eq!(next_stream, stream);
            received.extend_from_slice(&data);
            ended = end_stream;
        }
        assert_eq!(received.len(), H2_WINDOW_BYTES);
        assert!(!ended);
        (socket, stream, received)
    }

    async fn send_h2_upload(
        listener: &TcpListener,
        body: Bytes,
        reporter: Option<&Arc<LiveUploadReporter>>,
    ) -> (reqwest::Response, SendTiming) {
        let client = reqwest::Client::builder()
            .http2_prior_knowledge()
            .no_proxy()
            .build()
            .unwrap();
        let url = format!("http://{}/upload", listener.local_addr().unwrap());
        let (result, timing) = send_upstream_with_first_byte_timeout(
            client,
            &ResolvedProxyRoute::Direct,
            ProviderHttpProtocol::Auto,
            Method::POST,
            reqwest::Url::parse(&url).unwrap(),
            HeaderMap::new(),
            body,
            Some(H2_TEST_TIMEOUT),
            Instant::now(),
            Some(Arc::new(UploadProbe::default())),
            reporter,
            false,
        )
        .await;
        let response = match result {
            SendResult::Ok(response) => response,
            SendResult::Err(err) => panic!("HTTP/2 request failed: {err}"),
            SendResult::Timeout => panic!("HTTP/2 request timed out"),
        };
        assert_eq!(response.version(), reqwest::Version::HTTP_2);
        (response, timing)
    }

    #[tokio::test]
    async fn h2_flow_control_preserves_upload_progress_and_timing() {
        tokio::time::timeout(H2_TEST_TIMEOUT, async {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let body = Bytes::from(
                (0..H2_BODY_BYTES)
                    .map(|offset| (offset % 251) as u8)
                    .collect::<Vec<_>>(),
            );
            let registry = Arc::new(ActiveRequestRegistry::default());
            registry.register(ActiveRequestStart {
                trace_id: "h2-upload".into(),
                cli_key: "codex".into(),
                method: "POST".into(),
                path: "/upload".into(),
                query: None,
                session_id: None,
                requested_model: None,
                special_settings_json: None,
                internal_source: None,
                created_at_ms: 0,
            });
            let reporter = Arc::new(LiveUploadReporter {
                trace_id: "h2-upload".into(),
                attempt_index: 1,
                active_requests: Arc::clone(&registry),
            });
            let serve = async {
                let (mut socket, stream, mut received) = accept_stalled_h2_upload(&listener).await;
                // Receiving the initial window proves the upload body has been polled.
                let uploading = &registry.snapshot()[0];
                assert_eq!(
                    uploading.live_phase,
                    Some(ActiveRequestLivePhase::Uploading)
                );
                assert_eq!(uploading.upload_total_bytes, Some(body.len() as u64));
                assert!(uploading
                    .upload_sent_bytes
                    .is_some_and(|sent| sent > 0 && sent < body.len() as u64));
                tokio::time::sleep(Duration::from_millis(60)).await;
                assert_eq!(
                    registry.snapshot()[0].live_phase,
                    Some(ActiveRequestLivePhase::Uploading)
                );

                // Leave capacity for Hyper to poll the end of the body after the last chunk.
                let credit = ((body.len() - received.len() + 1) as u32).to_be_bytes();
                write_h2_frame(&mut socket, WINDOW_UPDATE, 0, 0, &credit).await;
                write_h2_frame(&mut socket, WINDOW_UPDATE, 0, stream, &credit).await;
                loop {
                    let (next_stream, data, ended) = read_h2_data(&mut socket).await;
                    assert_eq!(next_stream, stream);
                    received.extend_from_slice(&data);
                    if ended {
                        break;
                    }
                }
                assert_eq!(received.as_slice(), body.as_ref());
                // HPACK static index 8 is :status 200.
                write_h2_frame(&mut socket, HEADERS, END_HEADERS, stream, &[0x88]).await;
                write_h2_frame(&mut socket, DATA, END_STREAM, stream, b"ok").await;
                socket
            };
            // Keep the socket open until the client has consumed the response.
            let ((response, timing), _socket) = tokio::join!(
                send_h2_upload(&listener, body.clone(), Some(&reporter)),
                serve
            );
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.bytes().await.unwrap(), Bytes::from_static(b"ok"));
            assert!(
                timing.upload_ms.is_some_and(|ms| ms >= 40),
                "expected a flow control delay, got {:?}",
                timing.upload_ms
            );
            let waiting = &registry.snapshot()[0];
            assert_eq!(
                waiting.live_phase,
                Some(ActiveRequestLivePhase::WaitingFirstByte)
            );
            assert_eq!(waiting.upload_sent_bytes, None);
            assert_eq!(waiting.upload_total_bytes, None);
        })
        .await
        .expect("HTTP/2 flow control test timed out");
    }

    #[tokio::test]
    async fn h2_early_response_does_not_report_a_complete_upload() {
        tokio::time::timeout(H2_TEST_TIMEOUT, async {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let body = Bytes::from(vec![0; H2_BODY_BYTES]);
            let serve = async {
                let (mut socket, stream, _) = accept_stalled_h2_upload(&listener).await;
                // HPACK static index 12 is :status 400. Leave the upload window exhausted.
                write_h2_frame(
                    &mut socket,
                    HEADERS,
                    END_HEADERS | END_STREAM,
                    stream,
                    &[0x8c],
                )
                .await;
                socket
            };
            let ((response, timing), _socket) =
                tokio::join!(send_h2_upload(&listener, body, None), serve);
            assert_eq!(response.status(), StatusCode::BAD_REQUEST);
            assert_eq!(timing.upload_ms, None);
        })
        .await
        .expect("HTTP/2 early response test timed out");
    }

    #[test]
    fn metered_body_reports_the_first_chunk_throttles_progress_and_clears_at_end() {
        let total = 4 * UPLOAD_CHUNK_BYTES;
        let registry = Arc::new(ActiveRequestRegistry::default());
        registry.register(ActiveRequestStart {
            trace_id: "upload".into(),
            cli_key: "codex".into(),
            method: "POST".into(),
            path: "/v1/responses".into(),
            query: None,
            session_id: None,
            requested_model: None,
            special_settings_json: None,
            internal_source: None,
            created_at_ms: 0,
        });
        let mut upload = MeteredUploadBody {
            body: Bytes::from(vec![0; total]),
            offset: 0,
            started: Instant::now(),
            probe: Arc::new(UploadProbe::default()),
            live_phase: Some(Arc::new(LiveUploadReporter {
                trace_id: "upload".into(),
                attempt_index: 1,
                active_requests: Arc::clone(&registry),
            })),
            last_reported_at: None,
        };
        let mut cx = Context::from_waker(std::task::Waker::noop());
        assert!(Pin::new(&mut upload).poll_next(&mut cx).is_ready());
        let first = &registry.snapshot()[0];
        assert_eq!(first.live_phase, Some(ActiveRequestLivePhase::Uploading));
        assert_eq!(first.upload_sent_bytes, Some(UPLOAD_CHUNK_BYTES as u64));
        assert_eq!(first.upload_total_bytes, Some(total as u64));

        upload.last_reported_at = Some(Instant::now() + Duration::from_secs(60));
        assert!(Pin::new(&mut upload).poll_next(&mut cx).is_ready());
        assert_eq!(
            registry.snapshot()[0].upload_sent_bytes,
            first.upload_sent_bytes
        );
        upload.last_reported_at = Instant::now().checked_sub(Duration::from_millis(150));
        assert!(Pin::new(&mut upload).poll_next(&mut cx).is_ready());
        assert_eq!(
            registry.snapshot()[0].upload_sent_bytes,
            Some((3 * UPLOAD_CHUNK_BYTES) as u64)
        );

        assert!(Pin::new(&mut upload).poll_next(&mut cx).is_ready());
        let waiting = &registry.snapshot()[0];
        assert_eq!(
            waiting.live_phase,
            Some(ActiveRequestLivePhase::WaitingFirstByte)
        );
        assert_eq!(waiting.upload_sent_bytes, None);
        assert_eq!(waiting.upload_total_bytes, None);
    }

    #[tokio::test(flavor = "current_thread")]
    #[allow(clippy::await_holding_lock)]
    async fn proxy_auth_is_not_forwarded_when_307_or_308_replays_to_a_bypassed_origin() {
        use crate::domain::proxy_presets::{
            self, ProviderProxyMode, ProxyPresetUpsertInput, SensitiveStringUpdate,
        };
        let _lock = crate::test_support::test_env_lock();
        let tmp = tempfile::tempdir().unwrap();
        let db = crate::db::init_for_tests(&tmp.path().join("redirect-proxy.db")).unwrap();
        http_client::sync_proxy_runtime_on_startup(&db, &crate::settings::AppSettings::default())
            .unwrap();
        async fn request_headers(stream: &mut TcpStream) -> String {
            let mut stream = BufReader::new(stream);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert!(
                    stream.read_line(&mut headers).await.unwrap() != 0 && headers.len() < 16 * 1024
                );
            }
            headers
        }

        for (index, status) in ["307 Temporary Redirect", "308 Permanent Redirect"]
            .into_iter()
            .enumerate()
        {
            let proxy = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let origin = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let origin_addr = origin.local_addr().unwrap();
            let proxy_addr = proxy.local_addr().unwrap();
            let config = proxy_presets::upsert_preset(
                &db,
                ProxyPresetUpsertInput {
                    preset_uuid: None,
                    name: format!("redirect fixture {index}"),
                    proxy_url: format!("http://{proxy_addr}"),
                    username: "fixture-user".to_string(),
                    password: Some(SensitiveStringUpdate::Replace("fixture%@:pass".to_string())),
                    bypass_rules: vec![origin_addr.to_string()],
                },
            )
            .unwrap();
            let route = http_client::resolve_provider_proxy(
                ProviderProxyMode::Preset,
                Some(&config.presets[index].preset_uuid),
            );
            let target = reqwest::Url::parse("http://upstream.invalid/first").unwrap();
            let (client, policy) = http_client::get_gateway_client_for_route(
                &route,
                false,
                &target,
                ProviderHttpProtocol::Auto,
            )
            .unwrap();
            assert_eq!(policy.mode, "explicit");
            tokio::time::timeout(Duration::from_secs(5), async {
                let serve_proxy = async {
                    let (mut conn, _) = proxy.accept().await.unwrap();
                    let request = request_headers(&mut conn).await;
                    assert!(request.starts_with("GET http://upstream.invalid/first HTTP/1.1"));
                    assert!(request.to_ascii_lowercase().contains("\r\nproxy-authorization: basic "));
                    let response = format!("HTTP/1.1 {status}\r\nLocation: http://{origin_addr}/next\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    conn.write_all(response.as_bytes()).await.unwrap();
                };
                let serve_origin = async {
                    let (mut conn, _) = origin.accept().await.unwrap();
                    let request = request_headers(&mut conn).await;
                    assert!(request.starts_with("GET /next HTTP/1.1"));
                    assert!(!request.to_ascii_lowercase().contains("proxy-authorization"));
                    conn.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
                };
                let ((), (), (result, _)) = tokio::join!(
                    serve_proxy,
                    serve_origin,
                    send_upstream_with_first_byte_timeout(
                        client,
                        &route,
                        ProviderHttpProtocol::Auto,
                        Method::GET,
                        target,
                        HeaderMap::new(),
                        Bytes::new(),
                        Some(Duration::from_secs(4)),
                        Instant::now(),
                        None,
                        None,
                        true,
                    ),
                );
                assert!(matches!(result, SendResult::Ok(response) if response.status() == StatusCode::OK));
            }).await.unwrap();
        }
        http_client::set_test_default_proxy(None).unwrap();
    }

    #[tokio::test(flavor = "current_thread")]
    async fn gateway_follows_multi_hop_redirects_preserving_method_and_body_semantics() {
        async fn read_request(stream: &mut TcpStream) -> (String, String) {
            let mut reader = BufReader::new(stream);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert!(reader.read_line(&mut headers).await.unwrap() != 0);
            }
            let content_len = headers
                .lines()
                .find_map(|line| {
                    let (k, v) = line.split_once(':')?;
                    k.eq_ignore_ascii_case("content-length")
                        .then(|| v.trim().parse::<usize>().ok())
                        .flatten()
                })
                .unwrap_or(0);
            let mut body = vec![0_u8; content_len];
            if content_len > 0 {
                reader.read_exact(&mut body).await.unwrap();
            }
            (headers, String::from_utf8(body).unwrap())
        }

        // Case 1: POST -> 307 -> 308 -> 200 preserves method and body across hops.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let route = ResolvedProxyRoute::Direct;
        let target = reqwest::Url::parse(&format!("http://{addr}/step1")).unwrap();
        let (client, _) = http_client::get_gateway_client_for_route(
            &route,
            false,
            &target,
            ProviderHttpProtocol::Auto,
        )
        .unwrap();
        let mut init_headers = HeaderMap::new();
        init_headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );

        tokio::time::timeout(Duration::from_secs(5), async {
            let serve = async {
                let (mut s1, _) = listener.accept().await.unwrap();
                let (h1, b1) = read_request(&mut s1).await;
                assert!(h1.starts_with("POST /step1 HTTP/1.1"));
                assert_eq!(b1, "{\"ok\":1}");
                s1.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: /step2\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();

                let (mut s2, _) = listener.accept().await.unwrap();
                let (h2, b2) = read_request(&mut s2).await;
                assert!(h2.starts_with("POST /step2 HTTP/1.1"));
                assert_eq!(b2, "{\"ok\":1}");
                s2.write_all(b"HTTP/1.1 308 Permanent Redirect\r\nLocation: /step3\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();

                let (mut s3, _) = listener.accept().await.unwrap();
                let (h3, b3) = read_request(&mut s3).await;
                assert!(h3.starts_with("POST /step3 HTTP/1.1"));
                assert_eq!(b3, "{\"ok\":1}");
                s3.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
            };
            let ((), (result, _)) = tokio::join!(
                serve,
                send_upstream_with_first_byte_timeout(
                    client,
                    &route,
                    ProviderHttpProtocol::Auto,
                    Method::POST,
                    target,
                    init_headers.clone(),
                    Bytes::from_static(b"{\"ok\":1}"),
                    Some(Duration::from_secs(4)),
                    Instant::now(),
                    None,
                    None,
                    true,
                ),
            );
            assert!(matches!(result, SendResult::Ok(resp) if resp.status() == StatusCode::OK));
        })
        .await
        .unwrap();

        // Case 2: POST -> 302 -> 307 -> 200 converts POST to GET with empty body and keeps GET across 307.
        let target2 = reqwest::Url::parse(&format!("http://{addr}/start")).unwrap();
        let (client2, _) = http_client::get_gateway_client_for_route(
            &route,
            false,
            &target2,
            ProviderHttpProtocol::Auto,
        )
        .unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            let serve = async {
                let (mut s1, _) = listener.accept().await.unwrap();
                let (h1, b1) = read_request(&mut s1).await;
                assert!(h1.starts_with("POST /start HTTP/1.1"));
                assert_eq!(b1, "{\"ok\":2}");
                s1.write_all(b"HTTP/1.1 302 Found\r\nLocation: /mid\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();

                let (mut s2, _) = listener.accept().await.unwrap();
                let (h2, b2) = read_request(&mut s2).await;
                assert!(h2.starts_with("GET /mid HTTP/1.1"));
                assert!(b2.is_empty());
                assert!(!h2.to_ascii_lowercase().contains("content-type:"));
                s2.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: /end\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();

                let (mut s3, _) = listener.accept().await.unwrap();
                let (h3, b3) = read_request(&mut s3).await;
                assert!(h3.starts_with("GET /end HTTP/1.1"));
                assert!(b3.is_empty());
                s3.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
            };
            let ((), (result, _)) = tokio::join!(
                serve,
                send_upstream_with_first_byte_timeout(
                    client2,
                    &route,
                    ProviderHttpProtocol::Auto,
                    Method::POST,
                    target2,
                    init_headers,
                    Bytes::from_static(b"{\"ok\":2}"),
                    Some(Duration::from_secs(4)),
                    Instant::now(),
                    None,
                    None,
                    true,
                ),
            );
            assert!(matches!(result, SendResult::Ok(resp) if resp.status() == StatusCode::OK));
        })
        .await
        .unwrap();
    }

    #[test]
    fn redirect_replays_relative_location_and_keeps_same_origin_auth() {
        let url = reqwest::Url::parse("https://example.invalid/v1/messages").unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer example"),
        );
        headers.insert(header::CONTENT_LENGTH, HeaderValue::from_static("10"));
        headers.insert(header::HOST, HeaderValue::from_static("example.invalid"));
        let mut response = HeaderMap::new();
        response.insert(header::LOCATION, HeaderValue::from_static("../next?q=1"));
        let (target, replay) =
            resolve_307_308_redirect_target(&url, &headers, &response, true).unwrap();
        assert_eq!(target.as_str(), "https://example.invalid/next?q=1");
        assert_eq!(
            replay[header::AUTHORIZATION],
            headers[header::AUTHORIZATION]
        );
        assert!(!replay.contains_key(header::CONTENT_LENGTH));
        assert!(!replay.contains_key(header::HOST));
    }

    #[test]
    fn cross_origin_redirect_drops_auth_and_rejects_unusable_locations() {
        let url = reqwest::Url::parse("https://example.invalid/original").unwrap();
        let mut headers = HeaderMap::new();
        for key in [
            "authorization",
            "proxy-authorization",
            "cookie",
            "x-api-key",
            "x-goog-api-key",
        ] {
            headers.insert(key, HeaderValue::from_static("synthetic"));
        }
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        let mut response = HeaderMap::new();
        response.insert(
            header::LOCATION,
            HeaderValue::from_static("https://example.invalid:444/next"),
        );
        assert!(resolve_307_308_redirect_target(&url, &headers, &response, false).is_none());
        let (_, replay) = resolve_307_308_redirect_target(&url, &headers, &response, true).unwrap();
        assert_eq!(replay.len(), 1);
        assert_eq!(replay[header::CONTENT_TYPE], headers[header::CONTENT_TYPE]);
        for unusable in [
            "ftp://example.invalid/next",
            "http://[::1",
            "/original",
            "#fragment",
        ] {
            response.insert(header::LOCATION, HeaderValue::from_static(unusable));
            assert!(resolve_307_308_redirect_target(&url, &headers, &response, true).is_none());
        }
    }
}
