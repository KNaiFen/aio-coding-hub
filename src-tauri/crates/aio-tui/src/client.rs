use aio_observer_protocol::{
    CliScope, ObserverApiErrorResponse, ObserverDescriptorV1,
    ObserverProviderAvailabilityTestResult, ObserverProviderIqTestResult, ObserverSnapshotV1,
    OBSERVER_DESCRIPTOR_FILE_NAME, OBSERVER_PROTOCOL_VERSION, OBSERVER_PROVIDER_PROBE_TIMEOUT_MS,
};
use reqwest::StatusCode;
use std::path::{Path, PathBuf};
use std::time::Duration;

const DESCRIPTOR_MAX_BYTES: usize = 4 * 1024;
const DESCRIPTOR_TOKEN_MIN_BYTES: usize = 32;
const RESPONSE_MAX_BYTES: usize = 4 * 1024 * 1024;
const IQ_SNAPSHOT_MAX_BYTES: usize = 8 * 1024 * 1024;
const PROBE_RESPONSE_MAX_BYTES: usize = 128 * 1024;
const PROVIDER_PROBE_TIMEOUT_GRACE: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OfflineReason {
    MissingDescriptor,
    InvalidDescriptor,
    Unreachable,
    Timeout,
    Unauthorized,
    Busy,
    ProtocolMismatch,
    InvalidResponse,
}

impl OfflineReason {
    pub const fn label(self) -> &'static str {
        match self {
            Self::MissingDescriptor => "AIO 未运行",
            Self::InvalidDescriptor => "连接信息无效",
            Self::Unreachable => "AIO 暂不可达",
            Self::Timeout => "请求超时",
            Self::Unauthorized => "本地认证已失效",
            Self::Busy => "观测繁忙",
            Self::ProtocolMismatch => "协议版本不兼容",
            Self::InvalidResponse => "观测数据无效",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IqTriggerError {
    Unsupported,
    NotFound,
    Disabled,
    NoCases,
    Busy,
    Unauthorized,
    Offline(OfflineReason),
}

impl IqTriggerError {
    pub const fn label(self) -> &'static str {
        match self {
            Self::Unsupported => "当前 AIO 版本不支持远程降智测试",
            Self::NotFound => "供应商不存在",
            Self::Disabled => "供应商已停用",
            Self::NoCases => "供应商未绑定已启用的降智测试题",
            Self::Busy => "降智测试繁忙，请稍后重试",
            Self::Unauthorized => "认证失败，请更新访问令牌",
            Self::Offline(reason) => reason.label(),
        }
    }
}

#[derive(Clone)]
pub struct ObserverClient {
    http: reqwest::Client,
    remote: Option<(String, String)>,
}

enum SnapshotFetch {
    Ready(Box<ObserverSnapshotV1>),
    ProviderQueryUnsupported,
}

impl ObserverClient {
    pub fn new() -> Result<Self, OfflineReason> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_millis(500))
            .timeout(Duration::from_millis(3500))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .map_err(|_| OfflineReason::Unreachable)?;
        Ok(Self { http, remote: None })
    }

    pub fn remote(ip: &str, port: u16, token: &str) -> Result<Self, OfflineReason> {
        let ip = ip
            .parse::<std::net::IpAddr>()
            .map_err(|_| OfflineReason::InvalidDescriptor)?;
        if port == 0
            || token.len() < DESCRIPTOR_TOKEN_MIN_BYTES
            || token.len() > 256
            || !token.bytes().all(|byte| byte.is_ascii_graphic())
        {
            return Err(OfflineReason::InvalidDescriptor);
        }
        let mut client = Self::new()?;
        client.remote = Some((
            format!("http://{}", std::net::SocketAddr::new(ip, port)),
            token.to_string(),
        ));
        Ok(client)
    }

    fn endpoint(&self) -> Result<(String, String), OfflineReason> {
        if let Some(remote) = &self.remote {
            return Ok(remote.clone());
        }
        let descriptor = read_descriptor()?;
        Ok((
            format!("http://127.0.0.1:{}", descriptor.port),
            descriptor.token,
        ))
    }

    pub async fn snapshot(
        &self,
        scope: CliScope,
        history_limit: u16,
    ) -> Result<ObserverSnapshotV1, OfflineReason> {
        match self
            .fetch_snapshot(scope, history_limit, false, None)
            .await?
        {
            SnapshotFetch::Ready(snapshot) => Ok(*snapshot),
            SnapshotFetch::ProviderQueryUnsupported => Err(OfflineReason::InvalidResponse),
        }
    }

    pub async fn snapshot_with_providers(
        &self,
        scope: CliScope,
        history_limit: u16,
    ) -> Result<ObserverSnapshotV1, OfflineReason> {
        match self
            .fetch_snapshot(scope, history_limit, true, None)
            .await?
        {
            SnapshotFetch::Ready(snapshot) => Ok(*snapshot),
            SnapshotFetch::ProviderQueryUnsupported => {
                match self
                    .fetch_snapshot(scope, history_limit, false, None)
                    .await?
                {
                    SnapshotFetch::Ready(snapshot) => Ok(*snapshot),
                    SnapshotFetch::ProviderQueryUnsupported => Err(OfflineReason::InvalidResponse),
                }
            }
        }
    }

    pub async fn snapshot_with_providers_and_buckets(
        &self,
        scope: CliScope,
        history_limit: u16,
        bucket_count: u16,
    ) -> Result<ObserverSnapshotV1, OfflineReason> {
        let counts: &[u16] = match bucket_count {
            36 => &[36, 12],
            12 => &[12],
            _ => return Err(OfflineReason::InvalidResponse),
        };
        for &count in counts {
            if let SnapshotFetch::Ready(snapshot) = self
                .fetch_snapshot(scope, history_limit, true, Some(count))
                .await?
            {
                return Ok(*snapshot);
            }
        }
        self.snapshot_with_providers(scope, history_limit).await
    }

    pub async fn test_provider_availability(
        &self,
        provider_id: i64,
    ) -> Result<ObserverProviderAvailabilityTestResult, OfflineReason> {
        if provider_id <= 0 {
            return Err(OfflineReason::InvalidResponse);
        }
        let (base, token) = self.endpoint()?;
        let url = format!("{base}/api/observer/v1/providers/{provider_id}/test-availability");
        let mut response = provider_probe_request(&self.http, &url, &token)
            .send()
            .await
            .map_err(|error| request_error_reason(&error, OfflineReason::Unreachable))?;
        if let Some(reason) = response_failure_reason(response.status()) {
            return Err(reason);
        }
        let bytes = read_bounded_response(&mut response, PROBE_RESPONSE_MAX_BYTES).await?;
        let result = serde_json::from_slice::<ObserverProviderAvailabilityTestResult>(&bytes)
            .map_err(|_| OfflineReason::InvalidResponse)?;
        if result.provider_id != provider_id {
            return Err(OfflineReason::InvalidResponse);
        }
        Ok(result)
    }

    pub async fn test_provider_iq(
        &self,
        provider_id: i64,
    ) -> Result<ObserverProviderIqTestResult, IqTriggerError> {
        if provider_id <= 0 {
            return Err(IqTriggerError::NotFound);
        }
        let (base, token) = self.endpoint().map_err(IqTriggerError::Offline)?;
        let url = format!("{base}/api/observer/v1/providers/{provider_id}/test-iq");
        let mut response = self
            .http
            .post(url)
            .bearer_auth(token)
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|error| {
                IqTriggerError::Offline(request_error_reason(&error, OfflineReason::Unreachable))
            })?;
        let status = response.status();
        if status == StatusCode::UNAUTHORIZED {
            return Err(IqTriggerError::Unauthorized);
        }
        let bytes = read_bounded_response(&mut response, DESCRIPTOR_MAX_BYTES)
            .await
            .map_err(IqTriggerError::Offline)?;
        if !status.is_success() {
            return Err(iq_trigger_failure(status, &bytes));
        }
        let mut result: ObserverProviderIqTestResult = serde_json::from_slice(&bytes)
            .map_err(|_| IqTriggerError::Offline(OfflineReason::InvalidResponse))?;
        if result.provider_id != provider_id
            || !matches!(
                (status, result.accepted, result.already_running),
                (StatusCode::ACCEPTED, true, false) | (StatusCode::OK, false, true)
            )
        {
            return Err(IqTriggerError::Offline(OfflineReason::InvalidResponse));
        }
        result.message = result
            .already_running
            .then(|| "该供应商正在进行降智测试".into());
        Ok(result)
    }

    async fn fetch_snapshot(
        &self,
        scope: CliScope,
        history_limit: u16,
        include_providers: bool,
        bucket_count: Option<u16>,
    ) -> Result<SnapshotFetch, OfflineReason> {
        let (base, token) = self.endpoint()?;
        let mut url = format!(
            "{base}/api/observer/v1/snapshot?cli={}&history_limit={}",
            scope.as_str(),
            history_limit
        );
        if include_providers {
            url.push_str("&include_providers=true");
        }
        if let Some(count) = bucket_count {
            url.push_str(&format!("&bucket_count={count}"));
        }
        let mut response = self
            .http
            .get(url)
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|error| request_error_reason(&error, OfflineReason::Unreachable))?;
        if include_providers && response.status() == reqwest::StatusCode::BAD_REQUEST {
            return Ok(SnapshotFetch::ProviderQueryUnsupported);
        }
        if let Some(reason) = response_failure_reason(response.status()) {
            return Err(reason);
        }
        let max_bytes = if bucket_count.is_some() {
            IQ_SNAPSHOT_MAX_BYTES
        } else {
            RESPONSE_MAX_BYTES
        };
        let bytes = read_bounded_response(&mut response, max_bytes).await?;
        let snapshot = serde_json::from_slice::<ObserverSnapshotV1>(&bytes)
            .map_err(|_| OfflineReason::InvalidResponse)?;
        if snapshot.protocol_version != OBSERVER_PROTOCOL_VERSION {
            return Err(OfflineReason::ProtocolMismatch);
        }
        Ok(SnapshotFetch::Ready(Box::new(snapshot)))
    }
}

fn iq_trigger_failure(status: StatusCode, bytes: &[u8]) -> IqTriggerError {
    let error = serde_json::from_slice::<ObserverApiErrorResponse>(bytes).ok();
    match (
        status,
        error.as_ref().map(|value| value.error.code.as_str()),
    ) {
        (StatusCode::NOT_FOUND, Some("OBS_PROVIDER_NOT_FOUND")) => IqTriggerError::NotFound,
        (StatusCode::NOT_FOUND, _) => IqTriggerError::Unsupported,
        (StatusCode::BAD_REQUEST, Some("OBS_IQ_PROVIDER_DISABLED")) => IqTriggerError::Disabled,
        (StatusCode::BAD_REQUEST, Some("OBS_IQ_NO_CASES")) => IqTriggerError::NoCases,
        (StatusCode::TOO_MANY_REQUESTS, Some("OBS_IQ_BUSY")) => IqTriggerError::Busy,
        (StatusCode::SERVICE_UNAVAILABLE, _) => IqTriggerError::Offline(OfflineReason::Unreachable),
        _ => IqTriggerError::Offline(
            response_failure_reason(status).unwrap_or(OfflineReason::InvalidResponse),
        ),
    }
}

fn provider_probe_timeout() -> Duration {
    Duration::from_millis(OBSERVER_PROVIDER_PROBE_TIMEOUT_MS) + PROVIDER_PROBE_TIMEOUT_GRACE
}

fn provider_probe_request(
    http: &reqwest::Client,
    url: &str,
    token: &str,
) -> reqwest::RequestBuilder {
    http.post(url)
        .bearer_auth(token)
        .timeout(provider_probe_timeout())
}

async fn read_bounded_response(
    response: &mut reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, OfflineReason> {
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err(OfflineReason::InvalidResponse);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| request_error_reason(&error, OfflineReason::InvalidResponse))?
    {
        if bytes.len().saturating_add(chunk.len()) > max_bytes {
            return Err(OfflineReason::InvalidResponse);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn request_error_reason(error: &reqwest::Error, fallback: OfflineReason) -> OfflineReason {
    if error.is_timeout() {
        OfflineReason::Timeout
    } else {
        fallback
    }
}

fn response_failure_reason(status: reqwest::StatusCode) -> Option<OfflineReason> {
    match status {
        reqwest::StatusCode::UNAUTHORIZED => Some(OfflineReason::Unauthorized),
        reqwest::StatusCode::TOO_MANY_REQUESTS => Some(OfflineReason::Busy),
        reqwest::StatusCode::GATEWAY_TIMEOUT => Some(OfflineReason::Timeout),
        status if !status.is_success() => Some(OfflineReason::InvalidResponse),
        _ => None,
    }
}

fn read_descriptor() -> Result<ObserverDescriptorV1, OfflineReason> {
    let path = descriptor_path().ok_or(OfflineReason::MissingDescriptor)?;
    read_descriptor_at(&path)
}

fn read_descriptor_at(path: &Path) -> Result<ObserverDescriptorV1, OfflineReason> {
    let bytes = std::fs::read(path).map_err(|_| OfflineReason::MissingDescriptor)?;
    if bytes.is_empty() || bytes.len() > DESCRIPTOR_MAX_BYTES {
        return Err(OfflineReason::InvalidDescriptor);
    }
    let descriptor = serde_json::from_slice::<ObserverDescriptorV1>(&bytes)
        .map_err(|_| OfflineReason::InvalidDescriptor)?;
    if descriptor.schema_version != 1
        || descriptor.protocol_version != OBSERVER_PROTOCOL_VERSION
        || descriptor.port == 0
        || descriptor.token.len() < DESCRIPTOR_TOKEN_MIN_BYTES
        || descriptor.token.len() > 256
    {
        return Err(
            if descriptor.protocol_version != OBSERVER_PROTOCOL_VERSION {
                OfflineReason::ProtocolMismatch
            } else {
                OfflineReason::InvalidDescriptor
            },
        );
    }
    Ok(descriptor)
}

fn descriptor_path() -> Option<PathBuf> {
    let home = std::env::var_os("AIO_CODING_HUB_HOME_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(platform_home_dir)?;
    let dotdir = std::env::var("AIO_CODING_HUB_DOTDIR_NAME")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| safe_dotdir(value))
        .unwrap_or_else(|| ".aio-coding-hub".to_string());
    Some(home.join(dotdir).join(OBSERVER_DESCRIPTOR_FILE_NAME))
}

fn platform_home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let primary = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let primary = std::env::var_os("HOME");

    #[cfg(windows)]
    let fallback = std::env::var_os("HOME");
    #[cfg(not(windows))]
    let fallback = std::env::var_os("USERPROFILE");

    primary
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            fallback
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
        })
}

fn safe_dotdir(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value.starts_with('.')
        && !value.contains('/')
        && !value.contains('\\')
        && value
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '.' | '-' | '_'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};

    fn scripted_observer(
        replies: Vec<(&'static str, &'static str, String)>,
    ) -> (ObserverClient, std::thread::JoinHandle<()>) {
        let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            for (expected, status, body) in replies {
                let (mut stream, _) = listener.accept().unwrap();
                let mut line = String::new();
                BufReader::new(&mut stream).read_line(&mut line).unwrap();
                assert_eq!(line.trim_end(), expected);
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        let client = ObserverClient::remote("127.0.0.1", port, &"x".repeat(32)).unwrap();
        (client, server)
    }

    #[tokio::test]
    async fn bucket_queries_retry_legacy_observers_in_order() {
        let body = serde_json::json!({
            "protocolVersion": 1, "appVersion": "test", "generatedAtMs": 1, "scope": "codex",
            "gateway": {"running": true}, "activeInferenceCount": 0,
            "preferredProvider": {"available": true}, "lastRequest": {"available": true},
            "dominantProvider": {"available": true}, "today": {"available": true},
            "activeRequests": {"available": true}, "recentRequests": {"available": true}
        });
        let queries = [
            "GET /api/observer/v1/snapshot?cli=codex&history_limit=5&include_providers=true&bucket_count=36 HTTP/1.1",
            "GET /api/observer/v1/snapshot?cli=codex&history_limit=5&include_providers=true&bucket_count=12 HTTP/1.1",
            "GET /api/observer/v1/snapshot?cli=codex&history_limit=5&include_providers=true HTTP/1.1",
            "GET /api/observer/v1/snapshot?cli=codex&history_limit=5 HTTP/1.1",
        ];
        for accepted in 0..queries.len() {
            let replies = queries[..=accepted]
                .iter()
                .enumerate()
                .map(|(index, query)| {
                    if index == accepted {
                        (*query, "200 OK", body.to_string())
                    } else {
                        (*query, "400 Bad Request", String::new())
                    }
                })
                .collect();
            let (client, server) = scripted_observer(replies);
            let result = client
                .snapshot_with_providers_and_buckets(CliScope::Codex, 5, 36)
                .await
                .unwrap();
            assert_eq!(result.protocol_version, 1);
            server.join().unwrap();
        }
    }

    #[tokio::test]
    async fn iq_trigger_distinguishes_missing_route_from_missing_provider() {
        let path = "POST /api/observer/v1/providers/7/test-iq HTTP/1.1";
        let errors = [
            ("404 Not Found", "", IqTriggerError::Unsupported),
            (
                "404 Not Found",
                "OBS_PROVIDER_NOT_FOUND",
                IqTriggerError::NotFound,
            ),
            (
                "400 Bad Request",
                "OBS_IQ_PROVIDER_DISABLED",
                IqTriggerError::Disabled,
            ),
            (
                "400 Bad Request",
                "OBS_IQ_NO_CASES",
                IqTriggerError::NoCases,
            ),
            ("429 Too Many Requests", "OBS_IQ_BUSY", IqTriggerError::Busy),
            (
                "401 Unauthorized",
                "OBS_UNAUTHORIZED",
                IqTriggerError::Unauthorized,
            ),
        ];
        let mut replies = vec![
            (
                path,
                "202 Accepted",
                r#"{"accepted":true,"alreadyRunning":false,"providerId":7}"#.into(),
            ),
            (
                path,
                "200 OK",
                r#"{"accepted":false,"alreadyRunning":true,"providerId":7}"#.into(),
            ),
        ];
        replies.extend(errors.iter().map(|(status, code, _)| {
            (
                path,
                *status,
                serde_json::json!({"error":{"code":code,"message":"private"}}).to_string(),
            )
        }));
        let (client, server) = scripted_observer(replies);
        assert!(client.test_provider_iq(7).await.unwrap().accepted);
        assert!(client.test_provider_iq(7).await.unwrap().already_running);
        for (_, _, error) in errors {
            assert_eq!(client.test_provider_iq(7).await.unwrap_err(), error);
        }
        server.join().unwrap();
    }

    #[test]
    fn rejects_unsafe_dotdir_names() {
        assert!(safe_dotdir(".aio-coding-hub"));
        assert!(!safe_dotdir("../aio"));
        assert!(!safe_dotdir("aio"));
        assert!(!safe_dotdir("."));
    }

    #[test]
    fn observer_busy_is_distinct_from_invalid_responses() {
        assert_eq!(
            response_failure_reason(reqwest::StatusCode::TOO_MANY_REQUESTS),
            Some(OfflineReason::Busy)
        );
        assert_eq!(
            response_failure_reason(reqwest::StatusCode::INTERNAL_SERVER_ERROR),
            Some(OfflineReason::InvalidResponse)
        );
        assert_eq!(
            response_failure_reason(reqwest::StatusCode::GATEWAY_TIMEOUT),
            Some(OfflineReason::Timeout)
        );
        assert_eq!(response_failure_reason(reqwest::StatusCode::OK), None);
    }

    #[test]
    fn provider_probe_request_overrides_the_snapshot_timeout() {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_millis(3500))
            .build()
            .expect("build test client");
        let request = provider_probe_request(
            &http,
            "http://127.0.0.1:37124/api/observer/v1/providers/1/test-availability",
            "token",
        )
        .build()
        .expect("build provider probe request");

        assert_eq!(request.timeout().copied(), Some(provider_probe_timeout()));
        assert_eq!(
            provider_probe_timeout(),
            Duration::from_millis(OBSERVER_PROVIDER_PROBE_TIMEOUT_MS)
                + PROVIDER_PROBE_TIMEOUT_GRACE
        );
    }

    #[tokio::test]
    async fn response_body_timeout_is_explicit() {
        use std::io::{Read, Write};

        let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .expect("bind delayed response server");
        let address = listener.local_addr().expect("read delayed server address");
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept request");
            let mut request = [0_u8; 1024];
            let _ = stream.read(&mut request).expect("read request");
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\nabc")
                .expect("write partial response");
            stream.flush().expect("flush partial response");
            std::thread::sleep(Duration::from_millis(1200));
        });
        let http = reqwest::Client::builder()
            .timeout(Duration::from_millis(500))
            .no_proxy()
            .build()
            .expect("build timeout client");
        let mut response = http
            .get(format!("http://{address}/"))
            .send()
            .await
            .expect("receive response headers");

        let result = read_bounded_response(&mut response, 1024).await;
        server.join().expect("join delayed response server");
        assert_eq!(result, Err(OfflineReason::Timeout));
    }

    #[test]
    fn descriptor_reader_is_bounded_and_versioned() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("aio-tui-test-{}-{unique}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let path = dir.join("descriptor.json");
        let descriptor = ObserverDescriptorV1 {
            schema_version: 1,
            protocol_version: OBSERVER_PROTOCOL_VERSION,
            app_version: "0.60.39".to_string(),
            pid: 1,
            port: 37124,
            started_at_ms: 1,
            token: "0123456789abcdef0123456789abcdef".to_string(),
        };
        std::fs::write(&path, serde_json::to_vec(&descriptor).expect("serialize"))
            .expect("write descriptor");
        assert_eq!(read_descriptor_at(&path).map(|value| value.port), Ok(37124));

        let mut weak = descriptor.clone();
        weak.token = "short".to_string();
        std::fs::write(
            &path,
            serde_json::to_vec(&weak).expect("serialize weak descriptor"),
        )
        .expect("write weak descriptor");
        assert!(matches!(
            read_descriptor_at(&path),
            Err(OfflineReason::InvalidDescriptor)
        ));

        std::fs::write(&path, vec![b'x'; DESCRIPTOR_MAX_BYTES + 1]).expect("write oversized");
        assert!(matches!(
            read_descriptor_at(&path),
            Err(OfflineReason::InvalidDescriptor)
        ));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
