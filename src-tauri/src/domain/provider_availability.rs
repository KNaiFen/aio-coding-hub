//! Usage: Lightweight provider availability probe.
//!
//! Sends a minimal API request to verify that a provider's base URL + credentials
//! are reachable and functional. Supports all recognized provider CLI types.

use crate::settings::{GrokApiBackend, DEFAULT_GROK_MODEL};
use crate::shared::error::{db_err, AppError, AppResult};
use crate::{blocking, db};
use axum::body::Body;
use axum::http::{header, Request};
use axum::response::Response;
use futures_core::Stream;
use rusqlite::{params, params_from_iter, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::future::{poll_fn, Future};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const WORK_TIMEOUT: Duration = Duration::from_secs(60);
const PROBE_PROMPT: &str = "Reply with the single word OK.";
const PROBE_RESPONSE_BODY_LIMIT: usize = 64 * 1024;
const PROBE_RESPONSE_PREVIEW_LIMIT: usize = 500;
const AVAILABILITY_RETENTION_MS: i64 = 24 * 60 * 60 * 1_000;
const AVAILABILITY_RETENTION_BATCH_SIZE: usize = 1_000;
const AVAILABILITY_RETENTION_INTERVAL: Duration = Duration::from_secs(60 * 60);
static AVAILABILITY_RETENTION_STARTED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
pub const TUI_PROVIDER_AVAILABILITY_BUCKETS: u16 = 12;
pub const TRAY_PROVIDER_AVAILABILITY_BUCKETS: u16 = 18;
pub const DESKTOP_PROVIDER_AVAILABILITY_BUCKETS: u16 = 36;

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct ProviderAvailabilityResult {
    pub ok: bool,
    pub provider_id: i64,
    pub provider_name: String,
    pub base_url: String,
    pub status: Option<u16>,
    pub latency_ms: i64,
    pub error: Option<String>,
    pub response_preview: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub requested_model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub tested_model: Option<String>,
}

pub(crate) struct ProbeBudget {
    pub(crate) deadline: tokio::time::Instant,
    started: tokio::time::Instant,
    clock: tokio::runtime::Handle,
    evidence: Mutex<Option<ProviderAvailabilityResult>>,
    preassigned_trace_id: Mutex<Option<String>>,
    current: Mutex<bool>,
    #[cfg(test)]
    pub(crate) pause: Mutex<Option<ProbeTestPause>>,
    #[cfg(test)]
    pub(crate) completion_waiting: tokio::sync::Notify,
    #[cfg(test)]
    pub(crate) oauth_read_waiting: tokio::sync::Notify,
    #[cfg(test)]
    pub(crate) oauth_read_completed: tokio::sync::Notify,
}

#[derive(Clone)]
pub(crate) struct ProbeAuthFailure;

pub(crate) fn probe_body_indicates_auth_failure(body: &[u8]) -> bool {
    let lower = String::from_utf8_lossy(body).to_ascii_lowercase();
    [
        "api key not valid",
        "invalid api key",
        "invalid_api_key",
        "invalid x-api-key",
        "authentication",
        "unauthorized",
        "permission denied",
    ]
    .into_iter()
    .any(|needle| lower.contains(needle))
}

#[cfg(test)]
pub(crate) struct ProbeTestPause {
    pub(crate) stage: &'static str,
    pub(crate) entered: tokio::sync::oneshot::Sender<()>,
    pub(crate) release: std::sync::mpsc::Receiver<()>,
    pub(crate) exited: tokio::sync::oneshot::Sender<()>,
}

impl ProbeBudget {
    pub(crate) fn new() -> Arc<Self> {
        let started = tokio::time::Instant::now();
        Arc::new(Self {
            started,
            deadline: started + WORK_TIMEOUT,
            clock: tokio::runtime::Handle::current(),
            evidence: Mutex::new(None),
            preassigned_trace_id: Mutex::new(None),
            current: Mutex::new(true),
            #[cfg(test)]
            pause: Mutex::new(None),
            #[cfg(test)]
            completion_waiting: tokio::sync::Notify::new(),
            #[cfg(test)]
            oauth_read_waiting: tokio::sync::Notify::new(),
            #[cfg(test)]
            oauth_read_completed: tokio::sync::Notify::new(),
        })
    }

    pub(crate) fn expired(&self) -> bool {
        let _clock = self.clock.enter();
        tokio::time::Instant::now() >= self.deadline
    }

    pub(crate) fn check(&self) -> AppResult<()> {
        self.check_current(*self.current.lock().expect("probe acceptance"))
    }

    fn check_current(&self, current: bool) -> AppResult<()> {
        if self.expired() {
            Err(probe_failure(&AppError::from("PROBE_TIMEOUT")))
        } else if !current {
            Err(AppError::new(
                "PROBE_PREPARATION",
                "供应商配置已变化或本次探测已完成",
            ))
        } else {
            Ok(())
        }
    }

    pub(crate) fn invalidate(&self) {
        *self.current.lock().expect("probe acceptance") = false;
    }

    pub(crate) fn set_preassigned_trace_id(&self, trace_id: String) {
        *self.preassigned_trace_id.lock().expect("probe trace id") = Some(trace_id);
    }

    fn preassigned_trace_id(&self) -> Option<String> {
        self.preassigned_trace_id
            .lock()
            .expect("probe trace id")
            .clone()
    }

    pub(crate) fn checkpoint(&self, _stage: &'static str) -> AppResult<()> {
        #[cfg(test)]
        self.pause_at(_stage);
        self.check()
    }

    pub(crate) fn accept_oauth_write(&self) -> AppResult<()> {
        #[cfg(test)]
        self.pause_at("oauth_accept");
        // Invalidation and this acceptance are ordered by the same short lock.
        // Once accepted, the existing SQL transaction may commit after expiry.
        {
            let current = self.current.lock().expect("probe acceptance");
            self.check_current(*current)?;
        }
        #[cfg(test)]
        self.pause_at("oauth_accepted");
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn pause_at(&self, stage: &'static str) {
        let pause = {
            let mut slot = self.pause.lock().expect("probe test pause");
            if slot.as_ref().is_some_and(|pause| pause.stage == stage) {
                slot.take()
            } else {
                None
            }
        };
        if let Some(pause) = pause {
            pause.entered.send(()).expect("probe pause observer");
            pause.release.recv().expect("probe pause release");
            let _ = pause.exited.send(());
        }
    }

    fn remember(&self, result: &ProviderAvailabilityResult) {
        *self.evidence.lock().expect("probe model evidence") = Some(result.clone());
    }

    fn elapsed_ms(&self) -> i64 {
        let _clock = self.clock.enter();
        self.started.elapsed().as_millis().min(i64::MAX as u128) as i64
    }

    pub(crate) fn timeout_result(&self) -> AppResult<ProviderAvailabilityResult> {
        let error = probe_failure(&AppError::from("PROBE_TIMEOUT"));
        match self.evidence.lock().expect("probe model evidence").clone() {
            Some(mut result) => {
                result.ok = false;
                result.error = Some(error.to_string());
                result.latency_ms = self.elapsed_ms();
                Ok(result)
            }
            None => Err(error),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, specta::Type, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProviderAvailabilityState {
    Healthy,
    Degraded,
    Unhealthy,
    NoData,
}

#[derive(Debug, Clone, Serialize, specta::Type, PartialEq, Eq)]
pub struct ProviderAvailabilityBucket {
    pub start_at_ms: i64,
    pub end_at_ms: i64,
    pub success_count: u32,
    pub failure_count: u32,
    pub state: ProviderAvailabilityState,
}

#[derive(Debug, Clone, Serialize, specta::Type, PartialEq, Eq)]
pub struct ProviderAvailabilityTimeline {
    pub provider_id: i64,
    pub hours: u32,
    pub bucket_count: u16,
    pub bucket_minutes: u32,
    pub success_count: u32,
    pub failure_count: u32,
    pub buckets: Vec<ProviderAvailabilityBucket>,
}

#[derive(Debug, Deserialize)]
struct AvailabilityAttempt {
    provider_id: i64,
    outcome: String,
    error_category: Option<String>,
    #[serde(default)]
    upstream_sent: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct AvailabilityObservation {
    trace_id: String,
    cli_key: String,
    provider_id: i64,
    observed_at_ms: i64,
    success: bool,
}

struct LoadedProvider {
    id: i64,
    cli_key: String,
    name: String,
    base_urls: Vec<String>,
    availability_test_model: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ProbeResponseBody {
    bytes: Vec<u8>,
    truncated: bool,
}

fn append_probe_response_chunk(bytes: &mut Vec<u8>, chunk: &[u8], limit: usize) -> bool {
    let remaining = limit.saturating_sub(bytes.len());
    if remaining == 0 {
        return !chunk.is_empty();
    }

    let keep = chunk.len().min(remaining);
    bytes.extend_from_slice(&chunk[..keep]);
    keep < chunk.len()
}

async fn read_probe_response_body_with_limit(
    resp: Response,
    limit: usize,
) -> Result<ProbeResponseBody, &'static str> {
    let mut stream = Box::pin(resp.into_body().into_data_stream());
    let mut bytes = Vec::with_capacity(limit.min(64 * 1024));
    let mut truncated = false;
    while let Some(chunk) = poll_fn(|cx| stream.as_mut().poll_next(cx)).await {
        let chunk = chunk.map_err(|_| "PROBE_READ")?;
        truncated |= append_probe_response_chunk(&mut bytes, &chunk, limit);
    }

    Ok(ProbeResponseBody { bytes, truncated })
}

async fn load_provider_for_test(
    db: db::Db,
    provider_id: i64,
    budget: Arc<ProbeBudget>,
) -> AppResult<LoadedProvider> {
    blocking::run("provider_availability_load", move || -> AppResult<LoadedProvider> {
        budget.checkpoint("configuration")?;
        if provider_id <= 0 {
            return Err(format!("SEC_INVALID_INPUT: invalid provider_id={provider_id}").into());
        }
        let conn = db.open_connection()?;
        let row: Option<(i64, String, String, String, String, Option<String>)> = conn
            .query_row(
                "SELECT id, cli_key, name, base_url, base_urls_json, availability_test_model FROM providers WHERE id = ?1",
                [provider_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
            )
            .optional()
            .map_err(|error| format!("DB_ERROR: {error}"))?;
        let Some((id, cli_key, name, base_url, base_urls_json, availability_test_model)) = row else {
            return Err("DB_NOT_FOUND: provider not found".into());
        };
        let mut base_urls = serde_json::from_str::<Vec<String>>(&base_urls_json)
            .unwrap_or_default()
            .into_iter()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>();
        if base_urls.is_empty() && !base_url.trim().is_empty() {
            base_urls.push(base_url.trim().to_string());
        }
        Ok(LoadedProvider {
            id,
            cli_key,
            name,
            base_urls,
            availability_test_model: normalize_probe_model(availability_test_model.as_deref()),
        })
    })
    .await
}

#[derive(Default)]
pub(crate) struct ProbeOverrides {
    model: Option<String>,
    prompt: Option<String>,
}

impl ProbeOverrides {
    pub(crate) fn parse(model: Option<String>, prompt: Option<String>) -> AppResult<Option<Self>> {
        let model = validate_probe_override(model, 256, "model")?;
        let prompt = validate_probe_override(prompt, 2000, "prompt")?;
        Ok((model.is_some() || prompt.is_some()).then_some(Self { model, prompt }))
    }
}

fn validate_probe_override(
    raw: Option<String>,
    max_bytes: usize,
    field: &str,
) -> AppResult<Option<String>> {
    if let Some(raw) = raw.as_deref() {
        if raw.len() > max_bytes || raw.chars().any(char::is_control) {
            return Err(AppError::new(
                "SEC_INVALID_INPUT",
                format!("invalid probe {field} override"),
            ));
        }
    }
    Ok(normalize_probe_model(raw.as_deref()))
}

fn normalize_probe_model(value: Option<&str>) -> Option<String> {
    let trimmed = value?.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.to_string())
}

fn probe_failure(error: &AppError) -> AppError {
    let raw = error.to_string();
    let code = if error.code() == "INTERNAL_ERROR" {
        raw.strip_prefix("INTERNAL_ERROR: ").unwrap_or_default()
    } else {
        error.code()
    };
    let (code, message) = match code {
        "PROBE_NO_TEXT" => (
            "PROBE_NO_TEXT",
            "本次探测未获得有效回答；仅推理内容不算回答，输出预算可能已耗尽",
        ),
        "PROBE_UNFINISHED" => ("PROBE_UNFINISHED", "响应提前结束，未收到完整结束标记"),
        "PROBE_TERMINATION" => ("PROBE_TERMINATION", "上游以不支持的原因结束了生成"),
        "PROBE_READ" => ("PROBE_READ", "读取上游响应失败"),
        "PROBE_TOO_LARGE" => ("PROBE_TOO_LARGE", "上游响应超过 64 KiB 限制"),
        "PROBE_TIMEOUT" => ("PROBE_TIMEOUT", "本次探测超时，请稍后重试"),
        "PROBE_HTTP" => ("PROBE_HTTP", "上游 HTTP 请求失败"),
        "PROBE_PROVIDER_DISABLED" => ("PROBE_PROVIDER_DISABLED", "供应商已禁用，无法执行探测"),
        "PROBE_AUTH" | "AUTH_RELOGIN_REQUIRED" | "OAUTH_REFRESH_FAILED" => {
            ("PROBE_AUTH", "认证失败，请检查凭据或重新登录")
        }
        "PROBE_MODEL_QUOTA" => (
            "PROBE_MODEL_QUOTA",
            "上游拒绝请求，请检查模型、配额或频率限制",
        ),
        "PROBE_STRUCTURE" => ("PROBE_STRUCTURE", "上游响应格式不符合预期协议"),
        "PROBE_UPSTREAM_ERROR" => ("PROBE_UPSTREAM_ERROR", "上游返回错误，本次生成失败"),
        "PROBE_OAUTH_PROTOCOL" => ("PROBE_OAUTH_PROTOCOL", "OAuth 认证不支持当前请求协议"),
        "PROBE_INVALID_URL" => ("PROBE_INVALID_URL", "供应商地址格式无效"),
        _ => ("PROBE_PREPARATION", "探测准备失败，请检查供应商配置"),
    };
    AppError::new(code, message)
}

#[cfg(test)]
pub async fn test_provider_availability<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: db::Db,
    provider_id: i64,
) -> AppResult<ProviderAvailabilityResult> {
    test_provider_availability_isolated(app, db, provider_id, ProbeOverrides::default()).await
}

#[cfg(test)]
pub(crate) async fn test_provider_availability_isolated<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: db::Db,
    provider_id: i64,
    overrides: ProbeOverrides,
) -> AppResult<ProviderAvailabilityResult> {
    test_provider_availability_isolated_with_trace_id(app, db, provider_id, overrides, None).await
}

pub(crate) async fn test_provider_availability_isolated_with_trace_id<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: db::Db,
    provider_id: i64,
    overrides: ProbeOverrides,
    trace_id: Option<String>,
) -> AppResult<ProviderAvailabilityResult> {
    let budget = ProbeBudget::new();
    if let Some(trace_id) = trace_id {
        budget.set_preassigned_trace_id(trace_id);
    }
    match tokio::time::timeout_at(
        budget.deadline,
        execute_probe(app, db, provider_id, budget.clone(), overrides),
    )
    .await
    {
        Ok(_) if budget.expired() => budget.timeout_result(),
        Ok(result) => result,
        Err(_) => budget.timeout_result(),
    }
}

pub(crate) async fn test_provider_availability_with_budget<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: db::Db,
    provider_id: i64,
    budget: Arc<ProbeBudget>,
) -> AppResult<ProviderAvailabilityResult> {
    execute_probe(app, db, provider_id, budget, ProbeOverrides::default()).await
}

async fn execute_probe<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: db::Db,
    provider_id: i64,
    budget: Arc<ProbeBudget>,
    overrides: ProbeOverrides,
) -> AppResult<ProviderAvailabilityResult> {
    execute_probe_with_dispatch(
        app,
        db,
        provider_id,
        budget,
        overrides,
        |cli_key, forwarded_path, request, context| {
            crate::app::gateway_runtime_access::app_dispatch_internal_gateway_request(
                app,
                cli_key,
                forwarded_path,
                request,
                context,
            )
        },
    )
    .await
}

async fn execute_probe_with_dispatch<R, F, Fut>(
    app: &tauri::AppHandle<R>,
    db: db::Db,
    provider_id: i64,
    budget: Arc<ProbeBudget>,
    overrides: ProbeOverrides,
    dispatch: F,
) -> AppResult<ProviderAvailabilityResult>
where
    R: tauri::Runtime,
    F: FnOnce(String, String, Request<Body>, crate::gateway::InternalGatewayRequestContext) -> Fut,
    Fut: Future<Output = Result<Response, String>>,
{
    let provider = load_provider_for_test(db.clone(), provider_id, budget.clone()).await?;
    budget.check()?;
    let model_override = overrides
        .model
        .as_deref()
        .or(provider.availability_test_model.as_deref());
    let grok_preferences = if provider.cli_key == "grok" {
        crate::settings::read(app)?.grok_proxy_preferences
    } else {
        None
    };
    let grok_model = grok_preferences
        .as_ref()
        .map(|preferences| preferences.model_id.trim())
        .filter(|model| !model.is_empty());
    let grok_backend = grok_preferences
        .as_ref()
        .filter(|_| model_override.is_some() || grok_model.is_some())
        .map_or(GrokApiBackend::Responses, |preferences| {
            preferences.api_backend
        });
    let model = if let Some(model) = model_override {
        model.to_string()
    } else {
        match provider.cli_key.as_str() {
            "claude" => "claude-sonnet-4-6".to_string(),
            "gemini" => "gemini-2.0-flash".to_string(),
            "codex" => crate::settings::read(app)?.codex_provider_test_model,
            "grok" => grok_model.unwrap_or(DEFAULT_GROK_MODEL).to_string(),
            _ => crate::settings::DEFAULT_CODEX_PROVIDER_TEST_MODEL.to_string(),
        }
    };
    let prompt = overrides.prompt.unwrap_or_else(|| PROBE_PROMPT.to_string());
    let base_url = provider.base_urls.first().cloned().unwrap_or_default();
    let started = budget.elapsed_ms();
    let mut result = ProviderAvailabilityResult {
        ok: false,
        provider_id: provider.id,
        provider_name: provider.name.clone(),
        base_url,
        status: None,
        latency_ms: 0,
        error: None,
        response_preview: None,
        requested_model: Some(model.clone()),
        tested_model: Some(model.clone()),
    };
    budget.remember(&result);
    let execution = execute_probe_request_with_dispatch(
        &provider,
        &model,
        &prompt,
        grok_backend,
        &budget,
        dispatch,
    )
    .await;
    result.latency_ms = budget.elapsed_ms().saturating_sub(started);
    match execution {
        Ok((status, preview)) => {
            result.ok = true;
            result.status = Some(status);
            result.response_preview = preview;
        }
        Err((error, status)) => {
            result.status = status;
            result.error = Some(if error == "GW_NOT_RUNNING" {
                "GW_NOT_RUNNING: 本地网关未运行，无法执行测试".to_string()
            } else {
                probe_failure(&AppError::from(error)).to_string()
            });
        }
    }
    Ok(result)
}

async fn execute_probe_request_with_dispatch<F, Fut>(
    provider: &LoadedProvider,
    model: &str,
    prompt: &str,
    grok_backend: GrokApiBackend,
    budget: &Arc<ProbeBudget>,
    dispatch: F,
) -> Result<(u16, Option<String>), (String, Option<u16>)>
where
    F: FnOnce(String, String, Request<Body>, crate::gateway::InternalGatewayRequestContext) -> Fut,
    Fut: Future<Output = Result<Response, String>>,
{
    if provider.cli_key == "gemini"
        && (model == "."
            || model.contains("..")
            || !model
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.')))
    {
        return Err(("PROBE_PREPARATION".into(), None));
    }
    let session_id = crate::shared::uuid::new_uuid_v4();
    let (path, protocol, body) = match provider.cli_key.as_str() {
        "claude" => {
            let claude_device_id = format!(
                "{}{}",
                crate::shared::uuid::new_uuid_v4().replace('-', ""),
                crate::shared::uuid::new_uuid_v4().replace('-', "")
            );
            (
                "/v1/messages".to_string(),
                crate::gateway::ProbeProtocol::Anthropic,
                serde_json::json!({
                    "model": model,
                    "max_tokens": 100,
                    "stream": true,
                    "messages": [{"role": "user", "content": prompt}],
                    "metadata": {
                        "user_id": format!("user_{claude_device_id}_account__session_{session_id}")
                    },
                }),
            )
        }
        "gemini" => (
            format!("/v1beta/models/{model}:streamGenerateContent?alt=sse"),
            crate::gateway::ProbeProtocol::Gemini,
            serde_json::json!({
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"maxOutputTokens": 100},
            }),
        ),
        "grok" if grok_backend == GrokApiBackend::ChatCompletions => (
            "/v1/chat/completions".to_string(),
            crate::gateway::ProbeProtocol::Chat,
            serde_json::json!({
                "model": model,
                "max_tokens": 100,
                "stream": true,
                "messages": [{"role": "user", "content": prompt}],
            }),
        ),
        "codex" => (
            "/v1/responses".to_string(),
            crate::gateway::ProbeProtocol::Responses,
            serde_json::json!({
                "model": model,
                "max_output_tokens": 100,
                "input": [{"role": "user", "content": prompt}],
                "prompt_cache_key": session_id,
                "store": false,
                "stream": true,
            }),
        ),
        "grok" => (
            "/v1/responses".to_string(),
            crate::gateway::ProbeProtocol::Responses,
            serde_json::json!({
                "model": model,
                "max_output_tokens": 100,
                "input": prompt,
                "store": false,
                "stream": true,
            }),
        ),
        _ => return Err(("PROBE_PREPARATION".into(), None)),
    };
    let request_body =
        serde_json::to_vec(&body).map_err(|_| ("PROBE_STRUCTURE".to_owned(), None))?;
    let mut request = Request::builder()
        .method("POST")
        .uri(path.as_str())
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, "text/event-stream")
        .header("x-session-id", session_id.as_str());
    if provider.cli_key == "codex" {
        request = request.header("session_id", session_id.as_str());
    }
    if protocol == crate::gateway::ProbeProtocol::Anthropic {
        request = request.header("anthropic-version", "2023-06-01");
    }
    let request = request
        .body(Body::from(request_body))
        .map_err(|_| ("PROBE_STRUCTURE".to_owned(), None))?;
    let remaining = budget
        .deadline
        .saturating_duration_since(tokio::time::Instant::now());
    let timeout_secs = probe_timeout_override_secs(remaining);
    let response = tokio::time::timeout_at(
        budget.deadline,
        dispatch(
            provider.cli_key.clone(),
            path.split('?').next().unwrap_or(path.as_str()).to_string(),
            request,
            crate::gateway::InternalGatewayRequestContext {
                source: crate::gateway::GatewayInternalSource::AvailabilityProbe,
                pinned_provider_id: provider.id,
                bypass_circuit_gates: true,
                provider_health_neutral: true,
                preassigned_trace_id: Some(
                    budget
                        .preassigned_trace_id()
                        .unwrap_or_else(crate::gateway::util::new_trace_id),
                ),
                timeout_override_secs: Some(timeout_secs),
                probe_budget: Some(Arc::clone(budget)),
            },
        ),
    )
    .await
    .map_err(|_| ("PROBE_TIMEOUT".to_string(), None))?
    .map_err(|error| {
        if error.starts_with("GW_NOT_RUNNING:") {
            ("GW_NOT_RUNNING".to_string(), None)
        } else {
            ("PROBE_HTTP".to_string(), None)
        }
    })?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        if response.extensions().get::<ProbeAuthFailure>().is_some() {
            return Err(("PROBE_AUTH".into(), Some(status)));
        }
        let body = read_probe_response_body_with_limit(response, PROBE_RESPONSE_BODY_LIMIT)
            .await
            .map_err(|error| (error.to_string(), Some(status)))?;
        let body_text = String::from_utf8_lossy(&body.bytes).to_ascii_lowercase();
        let code = if probe_body_indicates_auth_failure(&body.bytes) {
            "PROBE_AUTH"
        } else if body_text.contains("disabled") || body_text.contains("已禁用") {
            "PROBE_PROVIDER_DISABLED"
        } else {
            probe_http_failure(status)
        };
        return Err((code.into(), Some(status)));
    }
    let is_sse = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(';')
                .next()
                .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("text/event-stream"))
        });
    let response_body = read_probe_response_body_with_limit(response, PROBE_RESPONSE_BODY_LIMIT)
        .await
        .map_err(|error| (error.to_string(), Some(status)))?;
    if response_body.truncated {
        return Err(("PROBE_TOO_LARGE".into(), Some(status)));
    }
    if is_sse {
        let answer = validate_probe_sse(&response_body.bytes, protocol)
            .map_err(|error| (error, Some(status)))?;
        let preview = String::from_utf8_lossy(&response_body.bytes)
            .chars()
            .take(PROBE_RESPONSE_PREVIEW_LIMIT)
            .collect::<String>();
        let preview = if answer.trim().is_empty() {
            preview
        } else {
            answer.chars().take(PROBE_RESPONSE_PREVIEW_LIMIT).collect()
        };
        return Ok((status, Some(preview)));
    }
    let value: serde_json::Value = serde_json::from_slice(&response_body.bytes)
        .map_err(|_| ("PROBE_STRUCTURE".to_owned(), Some(status)))?;
    crate::gateway::validate_probe_json(protocol, &value)
        .map_err(|error| (error.to_string(), Some(status)))?;
    let answer = probe_json_answer(&value, protocol);
    Ok((
        status,
        (!answer.is_empty()).then(|| answer.chars().take(PROBE_RESPONSE_PREVIEW_LIMIT).collect()),
    ))
}

fn probe_timeout_override_secs(remaining: Duration) -> u32 {
    remaining
        .as_secs()
        .saturating_add(u64::from(remaining.subsec_nanos() > 0))
        .clamp(1, 60) as u32
}

fn probe_http_failure(status: u16) -> &'static str {
    if matches!(status, 401 | 403) {
        "PROBE_AUTH"
    } else if matches!(status, 400 | 404 | 429) {
        "PROBE_MODEL_QUOTA"
    } else {
        "PROBE_HTTP"
    }
}

fn validate_probe_sse(
    bytes: &[u8],
    protocol: crate::gateway::ProbeProtocol,
) -> Result<String, String> {
    let mut stream = crate::gateway::ProbeStream::new(protocol);
    let mut buffer = bytes.to_vec();
    let mut answer = String::new();
    while let Some(end) = crate::gateway::next_frame_end(&buffer) {
        let frame = &buffer[..end];
        let frame_text = std::str::from_utf8(frame).map_err(|_| "PROBE_STRUCTURE")?;
        for line in frame_text.lines() {
            if let Some(data) = line.strip_prefix("data:") {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(data.trim()) {
                    let extracted = probe_stream_answer(&value, protocol);
                    if protocol == crate::gateway::ProbeProtocol::Responses
                        && value
                            .get("response")
                            .is_some_and(serde_json::Value::is_object)
                    {
                        if !extracted.is_empty() {
                            answer = extracted;
                        }
                    } else {
                        answer.push_str(&extracted);
                    }
                }
            }
        }
        stream.frame(frame).map_err(str::to_string)?;
        buffer.drain(..end);
    }
    if !buffer.iter().all(u8::is_ascii_whitespace) || !stream.terminal() {
        return Err("PROBE_UNFINISHED".into());
    }
    if answer.trim().is_empty() {
        return Err("PROBE_NO_TEXT".into());
    }
    Ok(answer)
}

fn probe_json_answer(value: &serde_json::Value, protocol: crate::gateway::ProbeProtocol) -> String {
    match protocol {
        crate::gateway::ProbeProtocol::Responses => value["output"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["type"] == "message")
            .flat_map(|item| item["content"].as_array().into_iter().flatten())
            .filter(|part| part["type"] == "output_text")
            .filter_map(|part| part["text"].as_str())
            .collect(),
        crate::gateway::ProbeProtocol::Chat => value["choices"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|choice| choice["message"]["content"].as_str())
            .collect(),
        crate::gateway::ProbeProtocol::Anthropic => value["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|part| part["type"] == "text")
            .filter_map(|part| part["text"].as_str())
            .collect(),
        crate::gateway::ProbeProtocol::Gemini => value["candidates"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|candidate| {
                candidate["content"]["parts"]
                    .as_array()
                    .into_iter()
                    .flatten()
            })
            .filter(|part| part["thought"] != true)
            .filter_map(|part| part["text"].as_str())
            .collect(),
    }
}

fn probe_stream_answer(
    value: &serde_json::Value,
    protocol: crate::gateway::ProbeProtocol,
) -> String {
    match protocol {
        crate::gateway::ProbeProtocol::Responses => value["delta"]
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| {
                value
                    .get("response")
                    .map(|response| probe_json_answer(response, protocol))
                    .unwrap_or_default()
            }),
        crate::gateway::ProbeProtocol::Chat => value["choices"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|choice| choice["delta"]["content"].as_str())
            .collect(),
        crate::gateway::ProbeProtocol::Anthropic => value["content_block"]["text"]
            .as_str()
            .or_else(|| value["delta"]["text"].as_str())
            .unwrap_or_default()
            .to_string(),
        crate::gateway::ProbeProtocol::Gemini => value["candidates"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|candidate| {
                candidate["content"]["parts"]
                    .as_array()
                    .into_iter()
                    .flatten()
            })
            .filter(|part| part["thought"] != true)
            .filter_map(|part| part["text"].as_str())
            .collect(),
    }
}

pub fn is_valid_availability_hours(hours: u32) -> bool {
    matches!(hours, 3 | 6 | 12)
}

pub fn normalized_availability_hours(hours: u32) -> u32 {
    if is_valid_availability_hours(hours) {
        hours
    } else {
        crate::settings::DEFAULT_PROVIDER_AVAILABILITY_HOURS
    }
}

fn is_request_level_abort(error_code: Option<&str>) -> bool {
    matches!(
        error_code,
        Some(
            "GW_REQUEST_ABORTED"
                | "GW_STREAM_ABORTED"
                | "GW_REQUEST_INTERRUPTED_BY_RESTART"
                | "GW_REQUEST_INTERRUPTED_BY_GATEWAY_STOP"
        )
    )
}

fn is_provider_attributed_failure(attempt: &AvailabilityAttempt) -> bool {
    if attempt
        .outcome
        .starts_with("cx2cc_event_stream_aggregate_error:")
    {
        return false;
    }
    matches!(
        attempt.error_category.as_deref(),
        Some("SYSTEM_ERROR" | "PROVIDER_ERROR" | "RESOURCE_NOT_FOUND")
    )
}

fn observations_from_attempts(
    trace_id: &str,
    cli_key: &str,
    observed_at_ms: i64,
    request_error_code: Option<&str>,
    attempts_json: &str,
) -> Vec<AvailabilityObservation> {
    if is_request_level_abort(request_error_code) {
        return Vec::new();
    }
    let attempts =
        serde_json::from_str::<Vec<AvailabilityAttempt>>(attempts_json).unwrap_or_default();
    let mut outcomes = HashMap::<i64, bool>::new();
    for attempt in attempts {
        if attempt.provider_id <= 0 || !attempt.upstream_sent {
            continue;
        }
        if attempt.outcome == "success" {
            outcomes.insert(attempt.provider_id, true);
        } else if is_provider_attributed_failure(&attempt) {
            outcomes.entry(attempt.provider_id).or_insert(false);
        }
    }
    outcomes
        .into_iter()
        .map(|(provider_id, success)| AvailabilityObservation {
            trace_id: trace_id.to_string(),
            cli_key: cli_key.to_string(),
            provider_id,
            observed_at_ms: observed_at_ms.max(0),
            success,
        })
        .collect()
}

/// Projects terminal request attempts inside the request-log transaction so
/// both records become visible together. Failures are diagnostic-only.
pub(crate) fn record_request_observations_best_effort(
    tx: &rusqlite::Transaction<'_>,
    items: &[crate::request_logs::RequestLogInsert],
) {
    let observations = items
        .iter()
        .filter(|item| item.internal_source.is_none())
        .flat_map(|item| {
            let observed_at_ms = if item.created_at_ms > 0 {
                item.created_at_ms
            } else {
                item.created_at.saturating_mul(1_000)
            };
            observations_from_attempts(
                &item.trace_id,
                &item.cli_key,
                observed_at_ms,
                item.error_code.as_deref(),
                &item.attempts_json,
            )
        })
        .collect::<Vec<_>>();
    if observations.is_empty() {
        return;
    }

    let result = (|| -> AppResult<()> {
        {
            let mut statement = tx
                .prepare_cached(
                    r#"
INSERT INTO provider_availability_observations(
  trace_id, cli_key, provider_id, observed_at_ms, success
)
SELECT ?1, ?2, ?3, ?4, ?5
WHERE EXISTS (SELECT 1 FROM providers WHERE id = ?3)
ON CONFLICT(trace_id, provider_id) DO UPDATE SET
  cli_key = excluded.cli_key,
  observed_at_ms = excluded.observed_at_ms,
  success = CASE
    WHEN provider_availability_observations.success = 1 OR excluded.success = 1 THEN 1
    ELSE 0
  END
"#,
                )
                .map_err(|error| db_err!("failed to prepare availability projection: {error}"))?;
            for observation in observations {
                statement
                    .execute(params![
                        observation.trace_id,
                        observation.cli_key,
                        observation.provider_id,
                        observation.observed_at_ms,
                        i64::from(observation.success),
                    ])
                    .map_err(|error| db_err!("failed to write availability fact: {error}"))?;
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        tracing::warn!(
            error = %error.code(),
            "provider availability observation projection failed"
        );
    }
}

/// Persists one completed manual or scheduled probe as a normal availability
/// fact. The runtime owns generation checks; this function owns the durable,
/// provider-backed projection boundary and deliberately has no error/detail
/// parameters to keep probe diagnostics out of the status timeline.
#[cfg(test)]
pub(crate) fn record_probe_observation(
    db: &db::Db,
    trace_id: &str,
    provider_id: i64,
    observed_at_ms: i64,
    success: bool,
) -> AppResult<()> {
    if provider_id <= 0 || trace_id.trim().is_empty() {
        return Err("SEC_INVALID_INPUT: invalid provider availability observation".into());
    }
    let conn = db.open_connection()?;
    record_probe_observation_in_conn(&conn, trace_id, provider_id, observed_at_ms, success)
}

pub(crate) fn record_probe_observation_in_conn(
    conn: &rusqlite::Connection,
    trace_id: &str,
    provider_id: i64,
    observed_at_ms: i64,
    success: bool,
) -> AppResult<()> {
    conn.execute(
        r#"
INSERT INTO provider_availability_observations(
  trace_id, cli_key, provider_id, observed_at_ms, success
)
SELECT ?1, p.cli_key, p.id, ?3, ?4
FROM providers p
WHERE p.id = ?2
ON CONFLICT(trace_id, provider_id) DO NOTHING
"#,
        params![
            trace_id,
            provider_id,
            observed_at_ms.max(0),
            i64::from(success),
        ],
    )
    .map_err(|error| db_err!("failed to write provider probe availability fact: {error}"))?;
    Ok(())
}

fn bucket_state(success_count: u32, failure_count: u32) -> ProviderAvailabilityState {
    let success_count = u64::from(success_count);
    let total = success_count.saturating_add(u64::from(failure_count));
    if total == 0 {
        ProviderAvailabilityState::NoData
    } else if success_count.saturating_mul(100) < total.saturating_mul(50) {
        ProviderAvailabilityState::Unhealthy
    } else if success_count.saturating_mul(100) < total.saturating_mul(90) {
        ProviderAvailabilityState::Degraded
    } else {
        ProviderAvailabilityState::Healthy
    }
}

pub fn timelines(
    db: &db::Db,
    provider_ids: &[i64],
    hours: u32,
    bucket_count: u16,
    now_ms: i64,
) -> AppResult<Vec<ProviderAvailabilityTimeline>> {
    let hours = normalized_availability_hours(hours);
    if !matches!(
        bucket_count,
        TUI_PROVIDER_AVAILABILITY_BUCKETS
            | TRAY_PROVIDER_AVAILABILITY_BUCKETS
            | DESKTOP_PROVIDER_AVAILABILITY_BUCKETS
    ) {
        return Err("SEC_INVALID_INPUT: bucket_count must be 12, 18, or 36".into());
    }
    let mut seen = HashSet::new();
    let provider_ids = provider_ids
        .iter()
        .copied()
        .filter(|provider_id| *provider_id > 0 && seen.insert(*provider_id))
        .take(512)
        .collect::<Vec<_>>();
    if provider_ids.is_empty() {
        return Ok(Vec::new());
    }

    let bucket_count_i64 = i64::from(bucket_count);
    let range_ms = i64::from(hours).saturating_mul(60 * 60 * 1_000);
    let bucket_ms = range_ms
        .checked_div(bucket_count_i64)
        .ok_or_else(|| "SEC_INVALID_INPUT: invalid availability range".to_string())?;
    let now_ms = now_ms.max(0);
    let end_at_ms = now_ms
        .div_euclid(bucket_ms)
        .saturating_add(1)
        .saturating_mul(bucket_ms);
    let start_at_ms = end_at_ms.saturating_sub(bucket_ms.saturating_mul(bucket_count_i64));
    let current_period_start_ms = end_at_ms.saturating_sub(bucket_ms);

    let empty_buckets = || {
        (0..bucket_count_i64)
            .map(|index| {
                let start = start_at_ms.saturating_add(index.saturating_mul(bucket_ms));
                ProviderAvailabilityBucket {
                    start_at_ms: start,
                    end_at_ms: start.saturating_add(bucket_ms),
                    success_count: 0,
                    failure_count: 0,
                    state: ProviderAvailabilityState::NoData,
                }
            })
            .collect::<Vec<_>>()
    };
    let mut output = provider_ids
        .iter()
        .map(|provider_id| ProviderAvailabilityTimeline {
            provider_id: *provider_id,
            hours,
            bucket_count,
            bucket_minutes: u32::try_from(bucket_ms / 60_000).unwrap_or_default(),
            success_count: 0,
            failure_count: 0,
            buckets: empty_buckets(),
        })
        .collect::<Vec<_>>();
    let positions = output
        .iter()
        .enumerate()
        .map(|(index, timeline)| (timeline.provider_id, index))
        .collect::<HashMap<_, _>>();
    let mut current_last_success = vec![None; output.len()];

    let placeholders = std::iter::repeat_n("?", provider_ids.len())
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        r#"
SELECT provider_id, observed_at_ms, success, rowid
FROM provider_availability_observations
WHERE observed_at_ms >= ?
  AND observed_at_ms < ?
  AND provider_id IN ({placeholders})
ORDER BY observed_at_ms ASC, success DESC, rowid ASC
"#
    );
    let mut values = Vec::<rusqlite::types::Value>::with_capacity(provider_ids.len() + 2);
    values.push(start_at_ms.into());
    values.push(end_at_ms.into());
    values.extend(provider_ids.iter().copied().map(Into::into));
    let conn = db.open_connection()?;
    let mut statement = conn
        .prepare(&sql)
        .map_err(|error| db_err!("failed to prepare availability timeline: {error}"))?;
    let rows = statement
        .query_map(params_from_iter(values), |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)? != 0,
                row.get::<_, i64>(3)?,
            ))
        })
        .map_err(|error| db_err!("failed to query availability timeline: {error}"))?;
    for row in rows {
        let (provider_id, observed_at_ms, success, _rowid) =
            row.map_err(|error| db_err!("failed to read availability timeline row: {error}"))?;
        let Some(position) = positions.get(&provider_id).copied() else {
            continue;
        };
        let bucket_index = observed_at_ms
            .saturating_sub(start_at_ms)
            .div_euclid(bucket_ms);
        let Ok(bucket_index) = usize::try_from(bucket_index) else {
            continue;
        };
        let timeline = &mut output[position];
        let Some(bucket) = timeline.buckets.get_mut(bucket_index) else {
            continue;
        };
        if success {
            bucket.success_count = bucket.success_count.saturating_add(1);
            timeline.success_count = timeline.success_count.saturating_add(1);
        } else {
            bucket.failure_count = bucket.failure_count.saturating_add(1);
            timeline.failure_count = timeline.failure_count.saturating_add(1);
        }
        if observed_at_ms >= current_period_start_ms {
            current_last_success[position] = Some(success);
        }
    }
    for (position, timeline) in output.iter_mut().enumerate() {
        for bucket in &mut timeline.buckets {
            bucket.state = bucket_state(bucket.success_count, bucket.failure_count);
        }
        if let Some(current) = timeline.buckets.last_mut() {
            current.state = match current_last_success[position] {
                Some(true) if current.state == ProviderAvailabilityState::Healthy => {
                    ProviderAvailabilityState::Healthy
                }
                Some(true) => ProviderAvailabilityState::Degraded,
                Some(false) => ProviderAvailabilityState::Unhealthy,
                None => ProviderAvailabilityState::NoData,
            };
        }
    }
    Ok(output)
}

pub fn purge_expired_observations(db: &db::Db, now_ms: i64) -> AppResult<u64> {
    let cutoff = now_ms.max(0).saturating_sub(AVAILABILITY_RETENTION_MS);
    let mut deleted = 0_u64;
    loop {
        let mut conn = db.open_connection()?;
        let has_expired = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM provider_availability_observations WHERE observed_at_ms < ?1)",
                [cutoff],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| db_err!("failed to inspect expired availability facts: {error}"))?;
        if !has_expired {
            break;
        }
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|error| db_err!("failed to begin availability retention: {error}"))?;
        let affected = tx
            .execute(
                r#"
DELETE FROM provider_availability_observations
WHERE rowid IN (
  SELECT rowid
  FROM provider_availability_observations
  WHERE observed_at_ms < ?1
  ORDER BY observed_at_ms ASC
  LIMIT ?2
)
"#,
                params![cutoff, AVAILABILITY_RETENTION_BATCH_SIZE as i64],
            )
            .map_err(|error| db_err!("failed to purge availability facts: {error}"))?;
        tx.commit()
            .map_err(|error| db_err!("failed to commit availability retention: {error}"))?;
        deleted = deleted.saturating_add(affected as u64);
        if affected < AVAILABILITY_RETENTION_BATCH_SIZE {
            break;
        }
        std::thread::yield_now();
    }
    Ok(deleted)
}

pub(crate) fn spawn_retention_task(db: db::Db) {
    if AVAILABILITY_RETENTION_STARTED.swap(true, std::sync::atomic::Ordering::AcqRel) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let first_run = tokio::time::Instant::now() + Duration::from_secs(30);
        let mut interval = tokio::time::interval_at(first_run, AVAILABILITY_RETENTION_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            run_retention_once(db.clone()).await;
        }
    });
}

async fn run_retention_once(db: db::Db) {
    let result = blocking::run("provider_availability_retention", move || {
        purge_expired_observations(&db, crate::shared::time::now_unix_millis())
    })
    .await;
    match result {
        Ok(deleted) if deleted > 0 => {
            tracing::info!(deleted, "purged expired provider availability observations");
        }
        Ok(_) => {}
        Err(error) => {
            tracing::warn!(
                error = %error.code(),
                "provider availability retention task failed"
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::{
        upsert, DailyResetMode, ProviderAuthMode, ProviderBaseUrlMode, ProviderUpsertParams,
    };

    #[test]
    fn request_observations_merge_retries_and_keep_failover_providers() {
        let attempts = serde_json::json!([
            {"provider_id": 1, "outcome": "request_error", "error_category": "SYSTEM_ERROR", "upstream_sent": true},
            {"provider_id": 1, "outcome": "upstream_error", "error_category": "PROVIDER_ERROR", "upstream_sent": true},
            {"provider_id": 2, "outcome": "success", "upstream_sent": true},
            {"provider_id": 2, "outcome": "skipped", "error_category": "PROVIDER_ERROR", "upstream_sent": false}
        ]);

        let mut observations =
            observations_from_attempts("trace", "codex", 1_000, None, &attempts.to_string());
        observations.sort_by_key(|item| item.provider_id);

        assert_eq!(observations.len(), 2);
        assert_eq!(
            (observations[0].provider_id, observations[0].success),
            (1, false)
        );
        assert_eq!(
            (observations[1].provider_id, observations[1].success),
            (2, true)
        );
    }

    #[test]
    fn request_observations_prefer_eventual_success_and_ignore_local_failures() {
        let attempts = serde_json::json!([
            {"provider_id": 1, "outcome": "request_error", "error_category": "SYSTEM_ERROR", "upstream_sent": true},
            {"provider_id": 1, "outcome": "success", "upstream_sent": true},
            {"provider_id": 2, "outcome": "managed_model_invalid", "error_category": "NON_RETRYABLE_CLIENT_ERROR", "upstream_sent": false},
            {"provider_id": 3, "outcome": "bridge_response_translate_error", "error_category": "NON_RETRYABLE_CLIENT_ERROR", "upstream_sent": true}
        ]);

        let observations =
            observations_from_attempts("trace", "codex", 1_000, None, &attempts.to_string());

        assert_eq!(observations.len(), 1);
        assert_eq!(observations[0].provider_id, 1);
        assert!(observations[0].success);
        assert!(observations_from_attempts(
            "trace",
            "codex",
            1_000,
            Some("GW_REQUEST_ABORTED"),
            &attempts.to_string(),
        )
        .is_empty());
    }

    #[test]
    fn request_observations_ignore_internal_gateway_sources() {
        let temp = tempfile::tempdir().expect("tempdir");
        let db = crate::db::init_for_tests(&temp.path().join("internal-observations.sqlite3"))
            .expect("init db");
        let provider = upsert(&db, default_provider_params("internal-neutral-provider"))
            .expect("insert provider");
        let attempts_json = serde_json::json!([
            {"provider_id": provider.id, "outcome": "success", "upstream_sent": true}
        ])
        .to_string();
        fn make_item(
            trace_id: &str,
            internal_source: Option<&str>,
            attempts_json: &str,
        ) -> crate::request_logs::RequestLogInsert {
            crate::request_logs::RequestLogInsert {
                oauth_cost_source_provider_id: None,
                trace_id: trace_id.to_string(),
                cli_key: "codex".to_string(),
                session_id: None,
                method: "POST".to_string(),
                path: "/v1/responses".to_string(),
                query: None,
                excluded_from_stats: false,
                internal_source: internal_source.map(str::to_string),
                special_settings_json: None,
                status: Some(200),
                error_code: None,
                duration_ms: 10,
                ttfb_ms: Some(5),
                visible_ttfb_ms: Some(5),
                upstream_stream_duration_ms: Some(5),
                upstream_stream_timing_version: 1,
                request_telemetry_json: None,
                final_upstream_attempt_duration_ms: Some(10),
                final_upstream_attempt_timing_version: 1,
                estimated_final_upstream_attempt_duration_ms: None,
                attempts_json: attempts_json.to_string(),
                input_tokens: Some(1),
                output_tokens: Some(1),
                total_tokens: Some(2),
                cache_read_input_tokens: None,
                cache_creation_input_tokens: None,
                cache_creation_5m_input_tokens: None,
                cache_creation_1h_input_tokens: None,
                usage_json: None,
                requested_model: Some("gpt-5".to_string()),
                provider_chain_json: None,
                error_details_json: None,
                created_at_ms: 1_000,
                last_activity_ms: Some(1_010),
                activity_details_json: None,
                created_at: 1,
            }
        }
        let items = [
            make_item(
                "trace-internal-probe",
                Some("availability_probe"),
                &attempts_json,
            ),
            make_item("trace-internal-iq", Some("iq_test"), &attempts_json),
            make_item("trace-internal-judge", Some("iq_judge"), &attempts_json),
            make_item(
                "trace-internal-fingerprint",
                Some("iq_fingerprint"),
                &attempts_json,
            ),
            make_item("trace-external-user", None, &attempts_json),
        ];

        let mut conn = db.open_connection().expect("open db");
        let tx = conn.transaction().expect("start transaction");
        record_request_observations_best_effort(&tx, &items);
        tx.commit().expect("commit transaction");

        let traces: Vec<String> = conn
            .prepare(
                "SELECT trace_id FROM provider_availability_observations WHERE provider_id = ?1 ORDER BY trace_id",
            )
            .expect("prepare observation query")
            .query_map([provider.id], |row| row.get(0))
            .expect("query observations")
            .collect::<Result<Vec<_>, _>>()
            .expect("collect traces");
        assert_eq!(traces, vec!["trace-external-user".to_string()]);
    }

    #[test]
    fn probe_observations_are_idempotent_provider_backed_and_secret_free() {
        let temp = tempfile::tempdir().expect("tempdir");
        let db = crate::db::init_for_tests(&temp.path().join("probe-observations.sqlite3"))
            .expect("init db");
        let provider =
            upsert(&db, default_provider_params("probe-provider")).expect("insert provider");

        record_probe_observation(&db, "availability-probe:success", provider.id, 1_000, true)
            .expect("record successful probe");
        record_probe_observation(&db, "availability-probe:failure", provider.id, 2_000, false)
            .expect("record failed probe");
        record_probe_observation(&db, "availability-probe:success", provider.id, 9_999, false)
            .expect("duplicate probe remains idempotent");

        let conn = db.open_connection().expect("open db");
        let success = conn
            .query_row(
                "SELECT cli_key, observed_at_ms, success FROM provider_availability_observations WHERE trace_id = ?1 AND provider_id = ?2",
                params!["availability-probe:success", provider.id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?)),
            )
            .expect("read successful probe");
        let failure: i64 = conn
            .query_row(
                "SELECT success FROM provider_availability_observations WHERE trace_id = ?1 AND provider_id = ?2",
                params!["availability-probe:failure", provider.id],
                |row| row.get(0),
            )
            .expect("read failed probe");
        assert_eq!(success, ("codex".to_string(), 1_000, 1));
        assert_eq!(failure, 0);

        let mut columns_statement = conn
            .prepare("SELECT name FROM pragma_table_info('provider_availability_observations') ORDER BY cid")
            .expect("prepare observation schema");
        let columns = columns_statement
            .query_map([], |row| row.get::<_, String>(0))
            .expect("read observation schema")
            .collect::<Result<Vec<_>, _>>()
            .expect("collect observation schema");
        assert_eq!(
            columns,
            vec![
                "trace_id",
                "cli_key",
                "provider_id",
                "observed_at_ms",
                "success",
            ],
            "availability facts may not carry probe URLs, credentials, response bodies, or errors"
        );
        drop(columns_statement);
        drop(conn);

        crate::providers::delete(&db, provider.id, false).expect("delete provider");
        record_probe_observation(&db, "availability-probe:deleted", provider.id, 3_000, true)
            .expect("deleted provider is ignored");
        let deleted_rows: i64 = db
            .open_connection()
            .expect("open db")
            .query_row(
                "SELECT COUNT(1) FROM provider_availability_observations WHERE trace_id = 'availability-probe:deleted'",
                [],
                |row| row.get(0),
            )
            .expect("count deleted provider observations");
        assert_eq!(deleted_rows, 0);
    }

    #[test]
    fn availability_state_uses_fifty_and_ninety_percent_boundaries() {
        assert_eq!(bucket_state(0, 0), ProviderAvailabilityState::NoData);
        assert_eq!(bucket_state(49, 51), ProviderAvailabilityState::Unhealthy);
        assert_eq!(bucket_state(1, 1), ProviderAvailabilityState::Degraded);
        assert_eq!(bucket_state(89, 11), ProviderAvailabilityState::Degraded);
        assert_eq!(bucket_state(9, 1), ProviderAvailabilityState::Healthy);
    }

    fn default_provider_params(name: &str) -> ProviderUpsertParams {
        ProviderUpsertParams {
            proxy_mode: None,
            proxy_preset_uuid: None,
            upstream_http_protocol: None,
            upstream_request_compression: None,
            custom_headers: None,
            provider_id: None,
            cli_key: "codex".to_string(),
            name: name.to_string(),
            base_urls: vec!["https://api.example.com/v1".to_string()],
            base_url_mode: ProviderBaseUrlMode::Order,
            auth_mode: Some(ProviderAuthMode::ApiKey),
            api_key: Some("sk-test".to_string()),
            enabled: true,
            cost_multiplier: 1.0,
            priority: Some(100),
            claude_models: None,
            availability_test_model: None,
            availability_probe_enabled: false,
            availability_probe_interval_minutes: 10,
            limit_5h_usd: None,
            limit_daily_usd: None,
            daily_reset_mode: Some(DailyResetMode::Fixed),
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
        }
    }

    #[test]
    fn timelines_align_natural_buckets_and_retention_keeps_cutoff() {
        let temp = tempfile::tempdir().expect("tempdir");
        let db_path = temp.path().join("provider-availability-facts.sqlite3");
        let db = crate::db::init_for_tests(&db_path).expect("init db");
        let provider =
            upsert(&db, default_provider_params("timeline-provider")).expect("insert provider");
        let now_ms: i64 = 10 * 60 * 60 * 1_000 + 17 * 60 * 1_000;
        let tui_bucket_ms = 30 * 60 * 1_000;
        let tray_bucket_ms = 20 * 60 * 1_000;
        let desktop_bucket_ms = 10 * 60 * 1_000;
        let current_bucket_start = now_ms.div_euclid(tui_bucket_ms) * tui_bucket_ms;
        let tray_current_bucket_start = now_ms.div_euclid(tray_bucket_ms) * tray_bucket_ms;
        let desktop_current_bucket_start = now_ms.div_euclid(desktop_bucket_ms) * desktop_bucket_ms;
        let cutoff = now_ms - AVAILABILITY_RETENTION_MS;
        let conn = db.open_connection().expect("open db");
        for (trace, observed_at_ms, success) in [
            ("success-1", current_bucket_start + 1, 1_i64),
            ("success-2", current_bucket_start + 2, 1),
            ("success-3", current_bucket_start + 3, 1),
            ("failure-1", current_bucket_start + 4, 0),
            (
                "desktop-current-success",
                desktop_current_bucket_start + 1,
                1,
            ),
            ("expired", cutoff - 1, 0),
            ("at-cutoff", cutoff, 1),
        ] {
            conn.execute(
                "INSERT INTO provider_availability_observations(trace_id, cli_key, provider_id, observed_at_ms, success) VALUES (?1, 'codex', ?2, ?3, ?4)",
                params![trace, provider.id, observed_at_ms, success],
            )
            .expect("insert observation");
        }
        drop(conn);

        let timeline = timelines(&db, &[provider.id], 6, 12, now_ms)
            .expect("load timeline")
            .pop()
            .expect("provider timeline");
        let desktop_timeline = timelines(&db, &[provider.id], 6, 36, now_ms)
            .expect("load desktop timeline")
            .pop()
            .expect("desktop provider timeline");
        let tray_timeline = timelines(&db, &[provider.id], 6, 18, now_ms)
            .expect("load tray timeline")
            .pop()
            .expect("tray provider timeline");
        let current = timeline.buckets.last().expect("current bucket");
        assert_eq!(timeline.bucket_minutes, 30);
        assert_eq!(tray_timeline.bucket_minutes, 20);
        assert_eq!(desktop_timeline.bucket_minutes, 10);
        assert_eq!(current.start_at_ms, current_bucket_start);
        assert_eq!(
            tray_timeline
                .buckets
                .last()
                .expect("tray current bucket")
                .start_at_ms,
            tray_current_bucket_start
        );
        assert_eq!(
            desktop_timeline
                .buckets
                .last()
                .expect("desktop current bucket")
                .start_at_ms,
            desktop_current_bucket_start
        );
        assert_eq!((current.success_count, current.failure_count), (4, 1));
        assert_eq!(current.state, ProviderAvailabilityState::Degraded);
        assert_eq!(
            desktop_timeline.buckets.last().map(|bucket| (
                bucket.success_count,
                bucket.failure_count,
                bucket.state
            )),
            Some((1, 0, ProviderAvailabilityState::Healthy))
        );
        assert_eq!(
            tray_timeline.buckets.last().map(|bucket| (
                bucket.success_count,
                bucket.failure_count,
                bucket.state
            )),
            Some((4, 1, ProviderAvailabilityState::Degraded))
        );
        assert_eq!(
            desktop_timeline
                .buckets
                .iter()
                .find(|bucket| bucket.start_at_ms == current_bucket_start)
                .map(|bucket| (bucket.success_count, bucket.failure_count, bucket.state)),
            Some((3, 1, ProviderAvailabilityState::Degraded))
        );

        let rolled_now_ms = 10 * 60 * 60 * 1_000 + 31 * 60 * 1_000;
        for (bucket_count, expected_current_start) in [
            (12, 10 * 60 * 60 * 1_000 + 30 * 60 * 1_000),
            (18, 10 * 60 * 60 * 1_000 + 20 * 60 * 1_000),
            (36, 10 * 60 * 60 * 1_000 + 30 * 60 * 1_000),
        ] {
            let rolled_timeline = timelines(&db, &[provider.id], 6, bucket_count, rolled_now_ms)
                .expect("load rolled timeline")
                .pop()
                .expect("rolled provider timeline");
            let rolled_historical = rolled_timeline
                .buckets
                .iter()
                .find(|bucket| bucket.start_at_ms == current_bucket_start)
                .expect("previous current period becomes historical");
            assert_eq!(
                rolled_historical.state,
                ProviderAvailabilityState::Degraded,
                "historical state must use the success ratio for {bucket_count} buckets"
            );
            let rolled_current = rolled_timeline.buckets.last().expect("new current bucket");
            assert_eq!(rolled_current.start_at_ms, expected_current_start);
            assert_eq!(
                rolled_current.state,
                ProviderAvailabilityState::NoData,
                "new current state must stay empty for {bucket_count} buckets"
            );
        }

        assert_eq!(purge_expired_observations(&db, now_ms).expect("purge"), 1);
        let remaining: i64 = db
            .open_connection()
            .expect("open db")
            .query_row(
                "SELECT COUNT(1) FROM provider_availability_observations WHERE trace_id = 'at-cutoff'",
                [],
                |row| row.get(0),
            )
            .expect("count cutoff row");
        assert_eq!(remaining, 1);
    }

    #[test]
    fn current_status_cell_uses_degraded_when_last_observation_succeeds_below_ninety_percent() {
        let temp = tempfile::tempdir().expect("tempdir");
        let db_path = temp
            .path()
            .join("provider-availability-last-success.sqlite3");
        let db = crate::db::init_for_tests(&db_path).expect("init db");
        let provider =
            upsert(&db, default_provider_params("last-success")).expect("insert provider");
        let now_ms: i64 = 10 * 60 * 60 * 1_000 + 17 * 60 * 1_000;
        let current_period_start = 10 * 60 * 60 * 1_000 + 10 * 60 * 1_000;
        let conn = db.open_connection().expect("open db");
        for (trace, observed_at_ms, success) in [
            ("failure-1", current_period_start + 1, 0_i64),
            ("failure-2", current_period_start + 2, 0),
            ("failure-3", current_period_start + 3, 0),
            ("success-last", current_period_start + 4, 1),
        ] {
            conn.execute(
                "INSERT INTO provider_availability_observations(trace_id, cli_key, provider_id, observed_at_ms, success) VALUES (?1, 'codex', ?2, ?3, ?4)",
                params![trace, provider.id, observed_at_ms, success],
            )
            .expect("insert observation");
        }
        drop(conn);

        for bucket_count in [12, 18, 36] {
            let timeline = timelines(&db, &[provider.id], 6, bucket_count, now_ms)
                .expect("load timeline")
                .pop()
                .expect("provider timeline");
            assert_eq!(
                timeline.buckets.last().expect("current status cell").state,
                ProviderAvailabilityState::Degraded,
                "the last successful observation must produce degraded below 90% for {bucket_count} buckets"
            );
        }
    }

    #[test]
    fn current_status_cell_prefers_failure_for_equal_timestamp_ties() {
        let temp = tempfile::tempdir().expect("tempdir");
        let db_path = temp.path().join("provider-availability-rowid.sqlite3");
        let db = crate::db::init_for_tests(&db_path).expect("init db");
        let success_last =
            upsert(&db, default_provider_params("success-last")).expect("insert provider");
        let failure_last =
            upsert(&db, default_provider_params("failure-last")).expect("insert provider");
        let now_ms: i64 = 10 * 60 * 60 * 1_000 + 17 * 60 * 1_000;
        let observed_at_ms = 10 * 60 * 60 * 1_000 + 10 * 60 * 1_000 + 1;
        let conn = db.open_connection().expect("open db");
        for (trace, provider_id, success) in [
            ("success-last-failure", success_last.id, 0_i64),
            ("success-last-success", success_last.id, 1),
            ("failure-last-success", failure_last.id, 1),
            ("failure-last-failure", failure_last.id, 0),
        ] {
            conn.execute(
                "INSERT INTO provider_availability_observations(trace_id, cli_key, provider_id, observed_at_ms, success) VALUES (?1, 'codex', ?2, ?3, ?4)",
                params![trace, provider_id, observed_at_ms, success],
            )
            .expect("insert tied observation");
        }
        drop(conn);

        for bucket_count in [12, 18, 36] {
            let timelines = timelines(
                &db,
                &[success_last.id, failure_last.id],
                6,
                bucket_count,
                now_ms,
            )
            .expect("load timelines");
            let state_for = |provider_id| {
                timelines
                    .iter()
                    .find(|timeline| timeline.provider_id == provider_id)
                    .and_then(|timeline| timeline.buckets.last())
                    .map(|bucket| bucket.state)
                    .expect("current status")
            };
            assert_eq!(
                state_for(success_last.id),
                ProviderAvailabilityState::Unhealthy,
                "failure must win equal timestamps for {bucket_count} buckets"
            );
            assert_eq!(
                state_for(failure_last.id),
                ProviderAvailabilityState::Unhealthy,
                "failure must win equal timestamps for {bucket_count} buckets"
            );
        }
    }

    #[test]
    fn availability_probe_validates_claude_codex_and_gemini_sse_answers() {
        let cases = [
            (
                crate::gateway::ProbeProtocol::Anthropic,
                "event: message_start\ndata: {\"message\":{\"type\":\"message\",\"role\":\"assistant\"}}\n\nevent: content_block_start\ndata: {\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\nevent: content_block_delta\ndata: {\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"OK\"}}\n\nevent: content_block_stop\ndata: {\"index\":0}\n\nevent: message_delta\ndata: {\"delta\":{\"stop_reason\":\"end_turn\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
            ),
            (
                crate::gateway::ProbeProtocol::Responses,
                "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"object\":\"response\",\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"OK\"}]}]}}\n\n",
            ),
            (
                crate::gateway::ProbeProtocol::Gemini,
                "data: {\"candidates\":[{\"index\":0,\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"OK\"}]},\"finishReason\":\"STOP\"}]}\n\n",
            ),
        ];
        for (protocol, body) in cases {
            assert_eq!(
                validate_probe_sse(body.as_bytes(), protocol),
                Ok("OK".to_string())
            );
        }
    }

    #[test]
    fn availability_probe_accepts_non_stream_json_and_rejects_reasoning_only() {
        for (protocol, response) in [
            (
                crate::gateway::ProbeProtocol::Anthropic,
                serde_json::json!({"type":"message","role":"assistant","stop_reason":"end_turn","content":[{"type":"text","text":"OK"}]}),
            ),
            (
                crate::gateway::ProbeProtocol::Responses,
                serde_json::json!({"object":"response","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}]}),
            ),
            (
                crate::gateway::ProbeProtocol::Gemini,
                serde_json::json!({"candidates":[{"finishReason":"STOP","content":{"role":"model","parts":[{"text":"OK"}]}}]}),
            ),
        ] {
            assert_eq!(
                crate::gateway::validate_probe_json(protocol, &response),
                Ok(())
            );
            assert_eq!(probe_json_answer(&response, protocol), "OK");
        }
        let response = serde_json::json!({
            "object":"response", "status":"completed",
            "output":[{"type":"reasoning","summary":[{"text":"thinking"}]}]
        });
        assert_eq!(
            crate::gateway::validate_probe_json(
                crate::gateway::ProbeProtocol::Responses,
                &response
            ),
            Err("PROBE_NO_TEXT")
        );
        assert!(probe_failure(&AppError::from("PROBE_NO_TEXT"))
            .to_string()
            .contains("仅推理内容不算回答"));
    }

    #[test]
    fn availability_probe_http_errors_are_sanitized_and_never_successful() {
        assert_eq!(probe_http_failure(401), "PROBE_AUTH");
        assert_eq!(probe_http_failure(403), "PROBE_AUTH");
        assert_eq!(probe_http_failure(429), "PROBE_MODEL_QUOTA");
        assert_eq!(probe_http_failure(502), "PROBE_HTTP");
        assert_eq!(
            probe_failure(&AppError::from(probe_http_failure(401))).to_string(),
            "PROBE_AUTH: 认证失败，请检查凭据或重新登录"
        );
    }

    #[tokio::test]
    async fn availability_probe_response_limit_drains_to_natural_eof() {
        use std::pin::Pin;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::task::{Context, Poll};

        struct TestChunks(Arc<AtomicUsize>);

        impl futures_core::Stream for TestChunks {
            type Item = Result<Vec<u8>, std::io::Error>;

            fn poll_next(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Option<Self::Item>> {
                if self.0.load(Ordering::SeqCst) == 3 {
                    return Poll::Ready(None);
                }
                self.0.fetch_add(1, Ordering::SeqCst);
                Poll::Ready(Some(Ok(vec![b'x'; 4])))
            }
        }

        let yielded = Arc::new(AtomicUsize::new(0));
        let stream = TestChunks(Arc::clone(&yielded));
        let response = Response::new(Body::from_stream(stream));
        let body = read_probe_response_body_with_limit(response, 8)
            .await
            .expect("collect body");
        assert_eq!(body.bytes.len(), 8);
        assert!(body.truncated);
        assert_eq!(yielded.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn availability_probe_timeout_override_ceil_clamps_to_remaining_budget() {
        assert_eq!(probe_timeout_override_secs(Duration::from_nanos(1)), 1);
        assert_eq!(probe_timeout_override_secs(Duration::from_secs(1)), 1);
        assert_eq!(probe_timeout_override_secs(Duration::from_millis(1_001)), 2);
        assert_eq!(probe_timeout_override_secs(Duration::from_secs(90)), 60);
    }

    async fn spawn_probe_mock_upstream(
        request_count: usize,
    ) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("bind mock upstream");
        let addr = listener.local_addr().expect("mock upstream addr");
        let task = tokio::spawn(async move {
            let mut requests = Vec::new();
            for _ in 0..request_count {
                let (mut socket, _) = listener.accept().await.expect("accept gateway request");
                let mut bytes = Vec::new();
                let mut chunk = [0_u8; 4096];
                loop {
                    let read = socket.read(&mut chunk).await.expect("read request");
                    assert_ne!(read, 0, "request ended before headers");
                    bytes.extend_from_slice(&chunk[..read]);
                    let Some(header_end) =
                        bytes.windows(4).position(|window| window == b"\r\n\r\n")
                    else {
                        continue;
                    };
                    let headers =
                        String::from_utf8_lossy(&bytes[..header_end]).to_ascii_lowercase();
                    let expected_len = headers
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length:"))
                        .and_then(|value| value.trim().parse::<usize>().ok())
                        .unwrap_or_default();
                    let body_len = bytes.len().saturating_sub(header_end + 4);
                    let chunked = headers.lines().any(|line| {
                        line.strip_prefix("transfer-encoding:")
                            .is_some_and(|value| value.contains("chunked"))
                    });
                    if body_len >= expected_len
                        && (!chunked || bytes.windows(5).any(|window| window == b"0\r\n\r\n"))
                    {
                        break;
                    }
                }
                let request = String::from_utf8_lossy(&bytes).to_string();
                let (status, content_type, response_body) = if request.contains("auth-failure-400")
                {
                    (
                        400,
                        "application/json",
                        r#"{"error":{"code":"invalid_api_key","message":"sk-sensitive-token"}}"#,
                    )
                } else if request.contains("auth-failure") {
                    let status = if request.contains("auth-failure-403") {
                        403
                    } else {
                        401
                    };
                    (
                        status,
                        "application/json",
                        r#"{"answer":"OK","error":"sk-sensitive-token"}"#,
                    )
                } else if request.starts_with("POST /v1/messages ") {
                    (
                        200,
                        "text/event-stream",
                        "event: message_start\ndata: {\"message\":{\"type\":\"message\",\"role\":\"assistant\"}}\n\nevent: content_block_start\ndata: {\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\nevent: content_block_delta\ndata: {\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"OK\"}}\n\nevent: content_block_stop\ndata: {\"index\":0}\n\nevent: message_delta\ndata: {\"delta\":{\"stop_reason\":\"end_turn\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
                    )
                } else if request.starts_with("POST /v1/responses ") {
                    (
                        200,
                        "text/event-stream",
                        "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"object\":\"response\",\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"OK\"}]}]}}\n\n",
                    )
                } else {
                    (
                        200,
                        "text/event-stream",
                        "data: {\"candidates\":[{\"index\":0,\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"OK\"}]},\"finishReason\":\"STOP\"}]}\n\n",
                    )
                };
                let response = format!(
                    "HTTP/1.1 {status} Test\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                    response_body.len(),
                    response_body
                );
                socket
                    .write_all(response.as_bytes())
                    .await
                    .expect("write SSE");
                let _ = socket.shutdown().await;
                requests.push(request);
            }
            requests
        });
        (format!("http://{addr}"), task)
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test(flavor = "current_thread")]
    async fn availability_probe_uses_production_gateway_router_for_all_sse_protocols() {
        use tower::ServiceExt;
        let _env_lock = crate::test_support::test_env_lock();
        let temp = tempfile::tempdir().unwrap();
        let _home =
            crate::test_support::ScopedTestEnvVar::set("AIO_CODING_HUB_TEST_HOME", temp.path());
        let app = tauri::test::mock_app();
        let app_handle = app.handle().clone();
        let db = crate::db::init(&app_handle).expect("initialize gateway test db");
        let (router, log_writer, _) = crate::gateway::request_telemetry_test_router(&app_handle)
            .expect("build production gateway router");
        let (base_url, upstream_task) = spawn_probe_mock_upstream(5).await;
        for cli_key in ["claude", "codex", "gemini"] {
            let mut params = default_provider_params(&format!("gateway probe {cli_key}"));
            params.cli_key = cli_key.into();
            params.base_urls = vec![base_url.clone()];
            let saved = upsert(&db, params).expect("insert probe provider");
            let provider = LoadedProvider {
                id: saved.id,
                cli_key: cli_key.into(),
                name: saved.name,
                base_urls: vec![base_url.clone()],
                availability_test_model: None,
            };
            let model = match cli_key {
                "claude" => "claude-sonnet-4-6",
                "gemini" => "gemini-2.0-flash",
                _ => crate::settings::DEFAULT_CODEX_PROVIDER_TEST_MODEL,
            };
            let router = router.clone();
            let budget = ProbeBudget::new();
            budget.set_preassigned_trace_id(crate::gateway::util::new_trace_id());
            let provider_id = provider.id;
            let result = execute_probe_request_with_dispatch(
                &provider,
                model,
                PROBE_PROMPT,
                GrokApiBackend::Responses,
                &budget,
                move |cli, _, mut request, context| {
                    assert_eq!(
                        context.source,
                        crate::gateway::GatewayInternalSource::AvailabilityProbe
                    );
                    assert_eq!(context.pinned_provider_id, provider_id);
                    assert!(context.bypass_circuit_gates);
                    assert!(context.provider_health_neutral);
                    assert!(context.preassigned_trace_id.is_some());
                    assert!(context
                        .timeout_override_secs
                        .is_some_and(|seconds| (1..=60).contains(&seconds)));
                    request.extensions_mut().insert(context);
                    *request.uri_mut() = format!("/{cli}{}", request.uri())
                        .parse()
                        .expect("gateway test uri");
                    async move {
                        router
                            .oneshot(request)
                            .await
                            .map_err(|_| "gateway route failed".to_string())
                    }
                },
            )
            .await
            .expect("probe response");
            assert_eq!(result, (200, Some("OK".to_string())));
        }
        for status in [401, 403] {
            let model = if status == 403 {
                "auth-failure-403"
            } else {
                "auth-failure"
            };
            let mut params = default_provider_params(&format!("gateway probe HTTP {status}"));
            params.base_urls = vec![base_url.clone()];
            let saved = upsert(&db, params).expect("insert auth failure provider");
            let provider = LoadedProvider {
                id: saved.id,
                cli_key: "codex".into(),
                name: saved.name,
                base_urls: vec![base_url.clone()],
                availability_test_model: None,
            };
            let router = router.clone();
            let budget = ProbeBudget::new();
            let error = execute_probe_request_with_dispatch(
                &provider,
                model,
                PROBE_PROMPT,
                GrokApiBackend::Responses,
                &budget,
                move |cli, _, mut request, context| {
                    request.extensions_mut().insert(context);
                    *request.uri_mut() = format!("/{cli}{}", request.uri())
                        .parse()
                        .expect("auth failure uri");
                    async move {
                        router
                            .oneshot(request)
                            .await
                            .map_err(|_| "gateway route failed".to_string())
                    }
                },
            )
            .await
            .expect_err("HTTP authentication errors must fail");
            assert_eq!(error, ("PROBE_AUTH".into(), Some(status)));
        }
        let mut disabled_params = default_provider_params("gateway probe disabled");
        disabled_params.base_urls = vec![base_url.clone()];
        disabled_params.enabled = false;
        let disabled = upsert(&db, disabled_params).expect("insert disabled provider");
        let disabled_provider = LoadedProvider {
            id: disabled.id,
            cli_key: "codex".into(),
            name: disabled.name,
            base_urls: vec![base_url.clone()],
            availability_test_model: None,
        };
        let router_for_disabled = router.clone();
        let disabled_budget = ProbeBudget::new();
        let disabled_result = execute_probe_request_with_dispatch(
            &disabled_provider,
            crate::settings::DEFAULT_CODEX_PROVIDER_TEST_MODEL,
            PROBE_PROMPT,
            GrokApiBackend::Responses,
            &disabled_budget,
            move |cli, _, mut request, context| {
                request.extensions_mut().insert(context);
                *request.uri_mut() = format!("/{cli}{}", request.uri())
                    .parse()
                    .expect("disabled provider uri");
                async move {
                    router_for_disabled
                        .oneshot(request)
                        .await
                        .map_err(|_| "gateway route failed".to_string())
                }
            },
        )
        .await
        .expect_err("gateway must reject a disabled provider");
        assert_eq!(disabled_result.0, "PROBE_PROVIDER_DISABLED");
        let requests = upstream_task.await.expect("mock upstream task");
        assert_eq!(requests.len(), 5);
        assert!(requests[2].starts_with("POST /v1beta/models/"));
        assert!(requests[2].contains(":streamGenerateContent?alt=sse"));
        assert!(!requests[2].contains("\"stream\":true"));
        for request in [&requests[0], &requests[1], &requests[3], &requests[4]] {
            assert!(request.contains("\"stream\":true"));
        }
        assert!(requests[0].contains("_account__session_"));
        assert!(requests[1].contains("\"prompt_cache_key\":\""));
        assert!(requests[3].contains("\"prompt_cache_key\":\""));
        assert!(requests[4].contains("\"prompt_cache_key\":\""));
        let extract_header = |raw: &str, name: &str| {
            raw.split("\r\n\r\n")
                .next()
                .unwrap_or(raw)
                .lines()
                .find_map(|line| {
                    let (key, value) = line.split_once(':')?;
                    key.trim()
                        .eq_ignore_ascii_case(name)
                        .then(|| value.trim().to_string())
                })
                .expect("expected probe session header")
        };
        let codex_sessions: HashSet<String> = [&requests[1], &requests[3], &requests[4]]
            .into_iter()
            .map(|req| extract_header(req, "session_id"))
            .collect();
        assert_eq!(codex_sessions.len(), 3);
        let all_x_sessions: HashSet<String> = requests
            .iter()
            .map(|req| extract_header(req, "x-session-id"))
            .collect();
        assert_eq!(all_x_sessions.len(), 5);
        drop(log_writer);
    }

    #[test]
    fn availability_probe_redacts_http_400_authentication_failure() {
        use tower::ServiceExt;

        let _env_lock = crate::test_support::test_env_lock();
        let temp = tempfile::tempdir().unwrap();
        let _home =
            crate::test_support::ScopedTestEnvVar::set("AIO_CODING_HUB_TEST_HOME", temp.path());
        crate::test_support::clear_settings_cache();
        tauri::async_runtime::block_on(async {
            let app = tauri::test::mock_app();
            let db = crate::db::init(app.handle()).expect("initialize gateway test db");
            let (router, log_writer, _) =
                crate::gateway::request_telemetry_test_router(app.handle())
                    .expect("build production gateway router");
            let (base_url, upstream_task) = spawn_probe_mock_upstream(1).await;
            let mut params = default_provider_params("HTTP 400 authentication failure");
            params.base_urls = vec![base_url];
            params.availability_test_model = Some("auth-failure-400".into());
            let provider = upsert(&db, params).expect("insert probe provider");
            let budget = ProbeBudget::new();
            let trace_id = crate::gateway::util::new_trace_id();
            budget.set_preassigned_trace_id(trace_id.clone());

            let result = execute_probe_with_dispatch(
                app.handle(),
                db.clone(),
                provider.id,
                budget,
                ProbeOverrides::default(),
                |cli, _, mut request, context| async move {
                    *request.uri_mut() = format!("/{cli}{}", request.uri()).parse().unwrap();
                    request.extensions_mut().insert(context);
                    let mut response = router.oneshot(request).await.unwrap();
                    // Assert the gateway marker and exercise body classification without it.
                    assert!(response
                        .extensions_mut()
                        .remove::<ProbeAuthFailure>()
                        .is_some());
                    Ok(response)
                },
            )
            .await
            .expect("availability result");
            assert!(!result.ok);
            assert_eq!(result.status, Some(400));
            assert_eq!(
                result.error.as_deref(),
                Some("PROBE_AUTH: 认证失败，请检查凭据或重新登录")
            );
            assert_eq!(result.response_preview, None);

            upstream_task.await.expect("mock upstream task");
            tokio::time::timeout(Duration::from_secs(2), log_writer)
                .await
                .expect("drain request logs")
                .expect("request log writer");
            let log = crate::request_logs::get_by_trace_id(&db, &trace_id)
                .expect("read probe log")
                .expect("persisted probe log");
            assert!(log.attempts_json.contains("status=400"));
            assert!(!log.attempts_json.contains("upstream_body="));
            assert!(!log.attempts_json.contains("sk-sensitive-token"));
        });
    }

    #[test]
    fn availability_probe_uses_grok_chat_completions_with_default_model() {
        let _env_lock = crate::test_support::test_env_lock();
        let temp = tempfile::tempdir().unwrap();
        let _home =
            crate::test_support::ScopedTestEnvVar::set("AIO_CODING_HUB_TEST_HOME", temp.path());
        crate::test_support::clear_settings_cache();
        tauri::async_runtime::block_on(async {
            let app = tauri::test::mock_app();
            let db = crate::db::init(app.handle()).expect("initialize test db");
            let mut params = default_provider_params("Grok Chat Completions");
            params.cli_key = "grok".into();
            let provider = upsert(&db, params).expect("insert Grok provider");
            crate::settings::update(app.handle(), |settings| {
                settings.grok_proxy_preferences = Some(crate::settings::GrokProxyPreferences {
                    api_backend: GrokApiBackend::ChatCompletions,
                    ..Default::default()
                });
                Ok(())
            })
            .expect("select Grok Chat Completions");

            for (content_type, body) in [
                (
                    "text/event-stream",
                    concat!(
                        r#"data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":"OK"},"finish_reason":null}]}"#,
                        "\n\n",
                        r#"data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}"#,
                        "\n\ndata: [DONE]\n\n",
                    ),
                ),
                (
                    "application/json",
                    r#"{"object":"chat.completion","choices":[{"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}]}"#,
                ),
            ] {
                let result = execute_probe_with_dispatch(
                    app.handle(),
                    db.clone(),
                    provider.id,
                    ProbeBudget::new(),
                    ProbeOverrides::default(),
                    |cli, path, request, _| async move {
                        assert_eq!(cli, "grok");
                        assert_eq!(path, "/v1/chat/completions");
                        assert_eq!(request.uri().path(), path);
                        let bytes = axum::body::to_bytes(request.into_body(), 4096)
                            .await
                            .unwrap();
                        let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                        assert_eq!(json["model"], DEFAULT_GROK_MODEL);
                        assert_eq!(json["stream"], true);
                        Ok(Response::builder()
                            .header(header::CONTENT_TYPE, content_type)
                            .body(Body::from(body))
                            .unwrap())
                    },
                )
                .await
                .expect("availability result");
                assert!(result.ok, "{:?}", result.error);
                assert_eq!(result.tested_model.as_deref(), Some(DEFAULT_GROK_MODEL));
                assert_eq!(result.response_preview.as_deref(), Some("OK"));
            }
        });
    }

    #[tokio::test]
    async fn availability_probe_reports_gateway_not_running_without_direct_fallback() {
        use tauri::Manager;
        let temp = tempfile::tempdir().expect("tempdir");
        let db = crate::db::init_for_tests(&temp.path().join("gateway-not-running.sqlite3"))
            .expect("init db");
        let provider =
            upsert(&db, default_provider_params("gateway stopped")).expect("insert provider");
        let app = tauri::test::mock_app();
        app.manage(crate::app::gateway_state::GatewayState::default());
        let result = test_provider_availability(app.handle(), db, provider.id)
            .await
            .expect("availability result");
        assert!(!result.ok);
        assert_eq!(
            result.error.as_deref(),
            Some("GW_NOT_RUNNING: 本地网关未运行，无法执行测试")
        );
    }
}
