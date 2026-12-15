//! Usage: Upstream request sending helpers (first-byte timeout aware).

use crate::gateway::active_requests::{ActiveRequestLivePhase, LiveUploadReporter};
use crate::gateway::proxy::telemetry::{SendTiming, UploadProbe};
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

fn resolve_307_308_redirect_target(
    url: &reqwest::Url,
    headers: &HeaderMap,
    response_headers: &HeaderMap,
    allow_cross_origin_redirect: bool,
) -> Option<(reqwest::Url, HeaderMap)> {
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
    if same_origin && next_url.path() == url.path() && next_url.query() == url.query() {
        return None;
    }
    let mut next_headers = headers.clone();
    next_headers.remove(header::CONTENT_LENGTH);
    next_headers.remove(header::HOST);
    if !same_origin {
        for name in [
            header::AUTHORIZATION,
            header::PROXY_AUTHORIZATION,
            header::COOKIE,
            header::HeaderName::from_static("x-api-key"),
            header::HeaderName::from_static("x-goog-api-key"),
        ] {
            next_headers.remove(name);
        }
    }
    Some((next_url, next_headers))
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn send_upstream_with_first_byte_timeout(
    client: reqwest::Client,
    method: Method,
    url: reqwest::Url,
    mut headers: HeaderMap,
    body: Bytes,
    first_byte_timeout: Option<Duration>,
    attempt_started: Instant,
    probe: Option<Arc<UploadProbe>>,
    live_phase: Option<&Arc<LiveUploadReporter>>,
    allow_cross_origin_redirect: bool,
) -> (SendResult, SendTiming) {
    let send = async {
        if let Some(probe) = &probe {
            headers.insert(header::CONTENT_LENGTH, HeaderValue::from(body.len() as u64));
            let upload = MeteredUploadBody {
                body: body.clone(),
                offset: 0,
                started: attempt_started,
                probe: Arc::clone(probe),
                live_phase: live_phase.cloned(),
                last_reported_at: None,
            };
            let resp = client
                .request(method.clone(), url.clone())
                .headers(headers.clone())
                .body(reqwest::Body::wrap_stream(upload))
                .send()
                .await?;
            let headers_ns = elapsed_ns(attempt_started);
            if matches!(
                resp.status(),
                StatusCode::TEMPORARY_REDIRECT | StatusCode::PERMANENT_REDIRECT
            ) && resp.url() == &url
            {
                if let Some((next_url, next_headers)) = resolve_307_308_redirect_target(
                    &url,
                    &headers,
                    resp.headers(),
                    allow_cross_origin_redirect,
                ) {
                    if crate::gateway::http_client::validate_gateway_target(&next_url)
                        .await
                        .is_ok()
                    {
                        drop(resp);
                        probe.mark_replayed();
                        if let Some(reporter) = live_phase {
                            reporter.report(ActiveRequestLivePhase::WaitingFirstByte, None, None);
                        }
                        let resp = client
                            .request(method, next_url)
                            .headers(next_headers)
                            .body(body)
                            .send()
                            .await?;
                        return Ok((resp, elapsed_ns(attempt_started)));
                    }
                }
            }
            Ok((resp, headers_ns))
        } else {
            if let Some(reporter) = live_phase {
                reporter.report(ActiveRequestLivePhase::WaitingFirstByte, None, None);
            }
            let resp = client
                .request(method, url)
                .headers(headers)
                .body(body)
                .send()
                .await?;
            Ok((resp, elapsed_ns(attempt_started)))
        }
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
