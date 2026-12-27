//! Authenticated local observation with an optional independent LAN listener.

mod activity;
mod descriptor;
pub(crate) mod lan;
mod snapshot;

use crate::iq_test_runtime::ObserverManualRun;
use crate::shared::error::AppResult;
use aio_observer_protocol::{
    CliScope, ObserverApiError, ObserverApiErrorResponse, ObserverHealthV1,
    ObserverProviderAvailabilityTestResult, ObserverProviderIqTestResult, ObserverSnapshotV1,
    OBSERVER_HISTORY_LIMIT_MAX, OBSERVER_PROTOCOL_VERSION, OBSERVER_PROVIDER_PROBE_TIMEOUT_MS,
};
use axum::extract::rejection::{PathRejection, QueryRejection};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tauri::Manager;
use tokio::sync::{oneshot, Mutex, OwnedSemaphorePermit, Semaphore};

const OBSERVER_MAX_CONCURRENT_REQUESTS: usize = 2;
const OBSERVER_MAX_CONCURRENT_PROBES: usize = 2;
const OBSERVER_MAX_CONCURRENT_IQ_TRIGGERS: usize = 2;
const OBSERVER_PROBE_TIMEOUT: Duration = Duration::from_millis(OBSERVER_PROVIDER_PROBE_TIMEOUT_MS);
const ACTIVE_CACHE_TTL: Duration = Duration::from_millis(400);
const IDLE_CACHE_TTL: Duration = Duration::from_millis(1500);
const OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES: usize = 64;
const DB_QUERY_PERMIT_TIMEOUT: Duration = Duration::from_millis(1600);
const DB_RETRY_INTERVAL: Duration = Duration::from_secs(5);
const STOP_TIMEOUT: Duration = Duration::from_secs(1);

pub(crate) type ObserverRuntimeState = ObserverRuntimeStateFor<tauri::Wry>;

pub(crate) struct ObserverRuntimeStateFor<R: tauri::Runtime> {
    runtime: Mutex<Option<ObserverRuntime<R>>>,
    starting: AtomicBool,
    stopping: AtomicBool,
}

impl<R: tauri::Runtime> Default for ObserverRuntimeStateFor<R> {
    fn default() -> Self {
        Self {
            runtime: Mutex::new(None),
            starting: AtomicBool::new(false),
            stopping: AtomicBool::new(false),
        }
    }
}

struct ObserverRuntime<R: tauri::Runtime> {
    http_state: ObserverHttpState<R>,
    lan: lan::LanRuntime,
    activity: Arc<activity::ObserverActivity<R>>,
    shutdown: Option<oneshot::Sender<()>>,
    task: tokio::task::JoinHandle<()>,
    descriptor_path: PathBuf,
    pid: u32,
    token: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct CacheKey {
    scope: CliScope,
    history_limit: u16,
    include_providers: bool,
    bucket_count: Option<u16>,
}

struct CachedSnapshot {
    created_at: Instant,
    snapshot: ObserverSnapshotV1,
}

pub(crate) type IqTrigger = Arc<
    dyn Fn(
            i64,
            OwnedSemaphorePermit,
        ) -> Pin<Box<dyn Future<Output = AppResult<ObserverManualRun>> + Send>>
        + Send
        + Sync,
>;

struct ObserverHttpState<R: tauri::Runtime> {
    activity: Arc<activity::ObserverActivity<R>>,
    app: tauri::AppHandle<R>,
    db: Arc<Mutex<ObserverDbState>>,
    token: Arc<RwLock<String>>,
    accepting: Arc<AtomicBool>,
    limiter: Arc<Semaphore>,
    probe_limiter: Arc<Semaphore>,
    iq_trigger_limiter: Arc<Semaphore>,
    iq_trigger: Option<IqTrigger>,
    db_query_limiter: Arc<Semaphore>,
    cache: Arc<Mutex<HashMap<CacheKey, CachedSnapshot>>>,
    iq_cache_epoch: Arc<AtomicU64>,
}

impl<R: tauri::Runtime> Clone for ObserverHttpState<R> {
    fn clone(&self) -> Self {
        Self {
            activity: self.activity.clone(),
            app: self.app.clone(),
            db: self.db.clone(),
            token: self.token.clone(),
            accepting: self.accepting.clone(),
            limiter: self.limiter.clone(),
            probe_limiter: self.probe_limiter.clone(),
            iq_trigger_limiter: self.iq_trigger_limiter.clone(),
            iq_trigger: self.iq_trigger.clone(),
            db_query_limiter: self.db_query_limiter.clone(),
            cache: self.cache.clone(),
            iq_cache_epoch: self.iq_cache_epoch.clone(),
        }
    }
}

#[derive(Default)]
struct ObserverDbState {
    db: Option<crate::db::Db>,
    retry_after: Option<Instant>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SnapshotQuery {
    cli: Option<String>,
    history_limit: Option<u16>,
    #[serde(default)]
    include_providers: bool,
    bucket_count: Option<u16>,
}

pub(crate) async fn start_best_effort<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    iq_trigger: Option<IqTrigger>,
) {
    let already_starting = match app.try_state::<ObserverRuntimeStateFor<R>>() {
        Some(state) => state.starting.swap(true, Ordering::AcqRel),
        None => {
            tracing::warn!("local observer runtime state is unavailable");
            return;
        }
    };
    if already_starting {
        return;
    }
    let result = start(app.clone(), iq_trigger).await;
    if let Some(state) = app.try_state::<ObserverRuntimeStateFor<R>>() {
        state.starting.store(false, Ordering::Release);
    }
    if let Err(err) = result {
        tracing::warn!(error = %err.code(), "local observer service is unavailable");
    }
}

async fn start<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    iq_trigger: Option<IqTrigger>,
) -> AppResult<()> {
    let state = app
        .try_state::<ObserverRuntimeStateFor<R>>()
        .ok_or_else(|| "observer runtime state is unavailable".to_string())?;
    if state.stopping.load(Ordering::Acquire) || state.runtime.lock().await.is_some() {
        return Ok(());
    }

    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|err| format!("failed to bind observer loopback listener: {err}"))?;
    let port = listener
        .local_addr()
        .map_err(|err| format!("failed to read observer listener address: {err}"))?
        .port();
    let started_at_ms = crate::shared::time::now_unix_millis();
    let descriptor = descriptor::new_descriptor(port, env!("CARGO_PKG_VERSION"), started_at_ms);
    let descriptor_path = descriptor::path(&app)?;
    let descriptor_to_write = descriptor.clone();
    let write_path = descriptor_path.clone();
    crate::blocking::run("observer_descriptor_write", move || {
        descriptor::write(&write_path, &descriptor_to_write)
    })
    .await?;

    let activity = Arc::new(activity::ObserverActivity::new(&app));
    let http_state = ObserverHttpState {
        activity: activity.clone(),
        app: app.clone(),
        db: Arc::new(Mutex::new(ObserverDbState::default())),
        token: Arc::new(RwLock::new(descriptor.token.clone())),
        accepting: Arc::new(AtomicBool::new(true)),
        limiter: Arc::new(Semaphore::new(OBSERVER_MAX_CONCURRENT_REQUESTS)),
        probe_limiter: Arc::new(Semaphore::new(OBSERVER_MAX_CONCURRENT_PROBES)),
        iq_trigger_limiter: Arc::new(Semaphore::new(OBSERVER_MAX_CONCURRENT_IQ_TRIGGERS)),
        iq_trigger,
        db_query_limiter: Arc::new(Semaphore::new(1)),
        cache: Arc::new(Mutex::new(HashMap::new())),
        iq_cache_epoch: Arc::new(AtomicU64::new(0)),
    };
    let router = observer_router(http_state.clone());
    let (shutdown_tx, shutdown_rx) = oneshot::channel();

    let mut runtime = state.runtime.lock().await;
    if state.stopping.load(Ordering::Acquire) {
        activity.close();
        drop(runtime);
        let _ = crate::blocking::run(
            "observer_descriptor_remove_cancelled_start",
            move || -> crate::shared::error::AppResult<()> {
                descriptor::remove_if_owned(&descriptor_path, descriptor.pid, &descriptor.token);
                Ok(())
            },
        )
        .await;
        return Ok(());
    }
    if runtime.is_some() {
        activity.close();
        return Ok(());
    }

    let close_activity = CloseActivity(activity.clone());
    let task = tokio::spawn(async move {
        let _close_activity = close_activity;
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if server.await.is_err() {
            tracing::warn!("local observer server stopped unexpectedly");
        }
    });
    tracing::info!(port, "local observer service started");
    let lan = lan::start(&http_state).await;
    *runtime = Some(ObserverRuntime {
        http_state,
        lan,
        activity,
        shutdown: Some(shutdown_tx),
        task,
        descriptor_path,
        pid: descriptor.pid,
        token: descriptor.token,
    });
    Ok(())
}

struct CloseActivity<R: tauri::Runtime>(Arc<activity::ObserverActivity<R>>);

impl<R: tauri::Runtime> Drop for CloseActivity<R> {
    fn drop(&mut self) {
        self.0.close();
    }
}

fn observer_router<R: tauri::Runtime>(state: ObserverHttpState<R>) -> Router {
    Router::new()
        .route("/api/observer/v1/health", get(health::<R>))
        .route("/api/observer/v1/snapshot", get(snapshot_handler::<R>))
        .route(
            "/api/observer/v1/providers/:provider_id/test-availability",
            post(provider_test_availability_handler::<R>),
        )
        .route(
            "/api/observer/v1/providers/:provider_id/test-iq",
            post(provider_test_iq_handler::<R>),
        )
        .with_state(state)
}

pub(crate) async fn stop_best_effort<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(state) = app.try_state::<ObserverRuntimeStateFor<R>>() else {
        return;
    };
    state.stopping.store(true, Ordering::Release);
    let runtime = state.runtime.lock().await.take();
    let Some(mut runtime) = runtime else {
        return;
    };
    runtime.lan.stop().await;
    runtime.activity.close();
    if let Some(shutdown) = runtime.shutdown.take() {
        let _ = shutdown.send(());
    }
    if tokio::time::timeout(STOP_TIMEOUT, &mut runtime.task)
        .await
        .is_err()
    {
        runtime.task.abort();
    }
    let path = runtime.descriptor_path;
    let pid = runtime.pid;
    let token = runtime.token;
    let _ = crate::blocking::run(
        "observer_descriptor_remove",
        move || -> crate::shared::error::AppResult<()> {
            descriptor::remove_if_owned(&path, pid, &token);
            Ok(())
        },
    )
    .await;
}

async fn health<R: tauri::Runtime>(
    State(state): State<ObserverHttpState<R>>,
    headers: HeaderMap,
) -> Response {
    if !state_authorized(&headers, &state) {
        return api_error(StatusCode::UNAUTHORIZED, "OBS_UNAUTHORIZED", "unauthorized");
    }
    secured(
        Json(ObserverHealthV1 {
            protocol_version: OBSERVER_PROTOCOL_VERSION,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            pid: std::process::id(),
        })
        .into_response(),
    )
}

async fn snapshot_handler<R: tauri::Runtime>(
    State(state): State<ObserverHttpState<R>>,
    headers: HeaderMap,
    query: Result<Query<SnapshotQuery>, QueryRejection>,
) -> Response {
    if !state_authorized(&headers, &state) {
        return api_error(StatusCode::UNAUTHORIZED, "OBS_UNAUTHORIZED", "unauthorized");
    }
    let Query(query) = match query {
        Ok(query) => query,
        Err(_) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "OBS_INVALID_INPUT",
                "invalid query",
            )
        }
    };
    let scope = match query.cli.as_deref().and_then(CliScope::parse) {
        Some(scope) => scope,
        None => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "OBS_INVALID_INPUT",
                "invalid cli scope",
            )
        }
    };
    let history_limit = query.history_limit.unwrap_or(OBSERVER_HISTORY_LIMIT_MAX);
    if history_limit > OBSERVER_HISTORY_LIMIT_MAX {
        return api_error(
            StatusCode::BAD_REQUEST,
            "OBS_INVALID_INPUT",
            "invalid history limit",
        );
    }
    if !matches!(query.bucket_count, None | Some(12 | 36)) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "OBS_INVALID_INPUT",
            "invalid bucket count",
        );
    }
    state.activity.touch_snapshot().await;
    let _permit = match state.limiter.clone().try_acquire_owned() {
        Ok(permit) => permit,
        Err(_) => {
            return api_error(
                StatusCode::TOO_MANY_REQUESTS,
                "OBS_BUSY",
                "observer is busy",
            )
        }
    };

    let key = CacheKey {
        scope,
        history_limit,
        include_providers: query.include_providers,
        bucket_count: query.bucket_count.filter(|_| query.include_providers),
    };
    if let Some(snapshot) = cached_snapshot(&state, key).await {
        return secured(Json(snapshot).into_response());
    }
    let db = read_only_db(&state).await;
    let permit_started = Instant::now();
    let db_query_permit = if db.is_some() {
        match wait_for_db_query_permit(state.db_query_limiter.clone()).await {
            Some(permit) => Some(permit),
            None => {
                tracing::warn!(
                    cli = scope.as_str(),
                    include_providers = query.include_providers,
                    permit_wait_ms = permit_started.elapsed().as_millis(),
                    error = "OBS_BUSY",
                    "observer DB permit unavailable"
                );
                return api_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "OBS_BUSY",
                    "observer is busy",
                );
            }
        }
    } else {
        None
    };
    if permit_started.elapsed() >= DB_QUERY_PERMIT_TIMEOUT * 3 / 4 {
        tracing::warn!(
            cli = scope.as_str(),
            include_providers = query.include_providers,
            permit_wait_ms = permit_started.elapsed().as_millis(),
            "observer DB permit slow"
        );
    }
    if let Some(snapshot) = cached_snapshot(&state, key).await {
        return secured(Json(snapshot).into_response());
    }
    let iq_epoch = state.iq_cache_epoch.load(Ordering::Acquire);
    let snapshot = snapshot::build_snapshot(
        &state.app,
        db.as_ref(),
        db_query_permit,
        scope,
        usize::from(history_limit),
        query.include_providers,
        key.bucket_count,
    )
    .await;
    let mut cache = state.cache.lock().await;
    if key.bucket_count.is_none() || iq_epoch == state.iq_cache_epoch.load(Ordering::Acquire) {
        insert_cached_snapshot(&mut cache, key, snapshot.clone(), Instant::now());
    }
    secured(Json(snapshot).into_response())
}

async fn provider_test_iq_handler<R: tauri::Runtime>(
    State(state): State<ObserverHttpState<R>>,
    headers: HeaderMap,
    provider_id: Result<Path<i64>, PathRejection>,
) -> Response {
    if !state_authorized(&headers, &state) {
        return api_error(StatusCode::UNAUTHORIZED, "OBS_UNAUTHORIZED", "unauthorized");
    }
    let Ok(Path(provider_id)) = provider_id else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "OBS_INVALID_INPUT",
            "invalid provider id",
        );
    };
    if provider_id <= 0 {
        return api_error(
            StatusCode::BAD_REQUEST,
            "OBS_INVALID_INPUT",
            "invalid provider id",
        );
    }
    let Some(trigger) = &state.iq_trigger else {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "OBS_UNAVAILABLE",
            "IQ test is unavailable",
        );
    };
    let Ok(permit) = state.iq_trigger_limiter.clone().try_acquire_owned() else {
        return api_error(
            StatusCode::TOO_MANY_REQUESTS,
            "OBS_IQ_BUSY",
            "IQ test is busy",
        );
    };
    let (status, accepted, message) = match trigger(provider_id, permit).await {
        Ok(ObserverManualRun::Accepted) => {
            let mut cache = state.cache.lock().await;
            state.iq_cache_epoch.fetch_add(1, Ordering::AcqRel);
            cache.retain(|key, _| key.bucket_count.is_none());
            (StatusCode::ACCEPTED, true, None)
        }
        Ok(ObserverManualRun::AlreadyRunning) => (
            StatusCode::OK,
            false,
            Some("该供应商正在进行降智测试".into()),
        ),
        Err(error) => {
            let (status, code, message) = match error.code() {
                "DB_NOT_FOUND" => (
                    StatusCode::NOT_FOUND,
                    "OBS_PROVIDER_NOT_FOUND",
                    "provider not found",
                ),
                "IQ_PROVIDER_DISABLED" => (
                    StatusCode::BAD_REQUEST,
                    "OBS_IQ_PROVIDER_DISABLED",
                    "provider disabled",
                ),
                "IQ_NO_CASES" => (
                    StatusCode::BAD_REQUEST,
                    "OBS_IQ_NO_CASES",
                    "provider has no enabled IQ cases",
                ),
                _ => (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "OBS_UNAVAILABLE",
                    "IQ test is unavailable",
                ),
            };
            return api_error(status, code, message);
        }
    };
    secured(
        (
            status,
            Json(ObserverProviderIqTestResult {
                accepted,
                already_running: !accepted,
                provider_id,
                message,
            }),
        )
            .into_response(),
    )
}

async fn provider_test_availability_handler<R: tauri::Runtime>(
    State(state): State<ObserverHttpState<R>>,
    headers: HeaderMap,
    provider_id: Result<Path<i64>, PathRejection>,
) -> Response {
    if !state_authorized(&headers, &state) {
        return api_error(StatusCode::UNAUTHORIZED, "OBS_UNAUTHORIZED", "unauthorized");
    }
    let provider_id = match provider_id {
        Ok(Path(provider_id)) if provider_id > 0 => provider_id,
        _ => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "OBS_INVALID_INPUT",
                "invalid provider id",
            )
        }
    };
    let _permit = match state.probe_limiter.clone().try_acquire_owned() {
        Ok(permit) => permit,
        Err(_) => {
            return api_error(
                StatusCode::TOO_MANY_REQUESTS,
                "OBS_PROBE_BUSY",
                "provider probe is busy",
            )
        }
    };
    match tokio::time::timeout(OBSERVER_PROBE_TIMEOUT, async {
        let _activity_work = state.activity.work().await;
        run_provider_test(&state, provider_id).await
    })
    .await
    {
        Ok(response) => response,
        Err(_) => api_error(
            StatusCode::GATEWAY_TIMEOUT,
            "OBS_PROBE_TIMEOUT",
            "provider probe timed out",
        ),
    }
}

async fn run_provider_test<R: tauri::Runtime>(
    state: &ObserverHttpState<R>,
    provider_id: i64,
) -> Response {
    let Some(db_state) = state.app.try_state::<crate::app_state::DbInitState>() else {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "OBS_UNAVAILABLE",
            "provider probe is unavailable",
        );
    };
    let db = match crate::app_state::ensure_db_ready(state.app.clone(), db_state.inner()).await {
        Ok(db) => db,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "OBS_UNAVAILABLE",
                "provider probe is unavailable",
            )
        }
    };
    let Some(runtime) = state.app.try_state::<
        crate::app::provider_availability_probe_runtime::ProviderAvailabilityProbeRuntimeState,
    >() else {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "OBS_UNAVAILABLE",
            "provider probe is unavailable",
        );
    };
    let result = match runtime
        .probe_manual(state.app.clone(), db, provider_id)
        .await
    {
        Ok(result) => result,
        Err(error) if error.code() == "DB_NOT_FOUND" => {
            return api_error(
                StatusCode::NOT_FOUND,
                "OBS_PROVIDER_NOT_FOUND",
                "provider not found",
            )
        }
        Err(_) => {
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "OBS_PROBE_FAILED",
                "provider probe failed",
            )
        }
    };
    let error = (!result.ok)
        .then(|| bounded_observer_text(result.error.as_deref().unwrap_or("PROBE_FAILED"), 128));
    secured(
        Json(ObserverProviderAvailabilityTestResult {
            ok: result.ok,
            provider_id: result.provider_id,
            provider_name: bounded_observer_text(&result.provider_name, 128),
            base_url: observer_probe_base_url(&result.base_url),
            status: result.status,
            latency_ms: result.latency_ms,
            error,
            response_preview: result
                .response_preview
                .as_deref()
                .map(|value| bounded_observer_text(value, 500)),
            requested_model: result
                .requested_model
                .as_deref()
                .map(|value| bounded_observer_text(value, 256)),
            tested_model: result
                .tested_model
                .as_deref()
                .map(|value| bounded_observer_text(value, 256)),
        })
        .into_response(),
    )
}

fn observer_probe_base_url(value: &str) -> String {
    let Ok(mut url) = reqwest::Url::parse(value) else {
        return String::new();
    };
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_query(None);
    url.set_fragment(None);
    bounded_observer_text(url.as_str(), 2_048)
}

fn bounded_observer_text(value: &str, max_chars: usize) -> String {
    value
        .chars()
        .filter(|character| {
            !character.is_control()
                && !matches!(
                    *character,
                    '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
                )
        })
        .take(max_chars)
        .collect()
}

async fn wait_for_db_query_permit(limiter: Arc<Semaphore>) -> Option<OwnedSemaphorePermit> {
    tokio::time::timeout(DB_QUERY_PERMIT_TIMEOUT, limiter.acquire_owned())
        .await
        .ok()?
        .ok()
}

async fn read_only_db<R: tauri::Runtime>(state: &ObserverHttpState<R>) -> Option<crate::db::Db> {
    {
        let db_state = state.db.lock().await;
        if let Some(db) = db_state.db.as_ref() {
            return Some(db.clone());
        }
        if db_state
            .retry_after
            .is_some_and(|retry_after| Instant::now() < retry_after)
        {
            return None;
        }
    }

    let app = state.app.clone();
    match crate::blocking::run("observer_read_only_db_open", move || {
        crate::db::open_read_only(&app)
    })
    .await
    {
        Ok(db) => {
            let mut db_state = state.db.lock().await;
            let db = db_state.db.get_or_insert(db).clone();
            db_state.retry_after = None;
            Some(db)
        }
        Err(err) => {
            let mut db_state = state.db.lock().await;
            db_state.retry_after = Some(Instant::now() + DB_RETRY_INTERVAL);
            tracing::warn!(error = %err.code(), "observer read-only database is unavailable");
            None
        }
    }
}

async fn cached_snapshot<R: tauri::Runtime>(
    state: &ObserverHttpState<R>,
    key: CacheKey,
) -> Option<ObserverSnapshotV1> {
    let mut cache = state.cache.lock().await;
    get_cached_snapshot(&mut cache, key, Instant::now())
}

fn snapshot_cache_ttl(snapshot: &ObserverSnapshotV1) -> Duration {
    let active = snapshot.active_inference_count > 0
        || snapshot
            .active_requests
            .value
            .as_ref()
            .is_some_and(|items| !items.is_empty())
        || snapshot
            .providers
            .as_ref()
            .and_then(|section| section.value.as_ref())
            .is_some_and(|providers| {
                providers.items.iter().any(|provider| {
                    provider
                        .iq
                        .as_ref()
                        .is_some_and(|iq| iq.active_run.is_some())
                })
            });
    if active {
        ACTIVE_CACHE_TTL
    } else {
        IDLE_CACHE_TTL
    }
}

fn prune_expired_snapshots(cache: &mut HashMap<CacheKey, CachedSnapshot>, now: Instant) {
    cache.retain(|_, cached| {
        now.checked_duration_since(cached.created_at)
            .is_some_and(|age| age < snapshot_cache_ttl(&cached.snapshot))
    });
}

fn get_cached_snapshot(
    cache: &mut HashMap<CacheKey, CachedSnapshot>,
    key: CacheKey,
    now: Instant,
) -> Option<ObserverSnapshotV1> {
    prune_expired_snapshots(cache, now);
    cache.get(&key).map(|cached| cached.snapshot.clone())
}

fn insert_cached_snapshot(
    cache: &mut HashMap<CacheKey, CachedSnapshot>,
    key: CacheKey,
    snapshot: ObserverSnapshotV1,
    created_at: Instant,
) {
    prune_expired_snapshots(cache, created_at);
    if !cache.contains_key(&key) && cache.len() >= OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES {
        if let Some(oldest_key) = cache
            .iter()
            .min_by_key(|(_, cached)| cached.created_at)
            .map(|(key, _)| *key)
        {
            cache.remove(&oldest_key);
        }
    }
    cache.insert(
        key,
        CachedSnapshot {
            created_at,
            snapshot,
        },
    );
}

fn state_authorized<R: tauri::Runtime>(headers: &HeaderMap, state: &ObserverHttpState<R>) -> bool {
    state.accepting.load(Ordering::Acquire)
        && authorized(
            headers,
            &state
                .token
                .read()
                .unwrap_or_else(|error| error.into_inner()),
        )
}

fn authorized(headers: &HeaderMap, expected: &str) -> bool {
    let Some(value) = headers.get(header::AUTHORIZATION) else {
        return false;
    };
    let Ok(value) = value.to_str() else {
        return false;
    };
    let Some(candidate) = value.strip_prefix("Bearer ") else {
        return false;
    };
    constant_time_eq(candidate.as_bytes(), expected.as_bytes())
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0_u8, |difference, (left, right)| {
            difference | (*left ^ *right)
        })
        == 0
}

fn api_error(status: StatusCode, code: &str, message: &str) -> Response {
    secured(
        (
            status,
            Json(ObserverApiErrorResponse {
                error: ObserverApiError {
                    code: code.to_string(),
                    message: message.to_string(),
                },
            }),
        )
            .into_response(),
    )
}

fn secured(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, max-age=0"),
    );
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use aio_observer_protocol::{ObserverGatewayStatus, ObserverSection, ObserverTodayUsage};
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;

    fn snapshot(scope: CliScope, active: bool) -> ObserverSnapshotV1 {
        ObserverSnapshotV1 {
            protocol_version: OBSERVER_PROTOCOL_VERSION,
            app_version: "0.60.48".to_string(),
            generated_at_ms: 1,
            scope,
            gateway: ObserverGatewayStatus {
                running: true,
                port: Some(37123),
            },
            preferred_provider: ObserverSection::empty(),
            last_request: ObserverSection::empty(),
            dominant_provider: ObserverSection::empty(),
            active_inference_count: if active { 1 } else { 0 },
            today: ObserverSection::<ObserverTodayUsage>::empty(),
            active_requests: ObserverSection::empty(),
            recent_requests: ObserverSection::empty(),
            providers: None,
        }
    }

    fn cache_key(index: usize) -> CacheKey {
        CacheKey {
            scope: CliScope::VALUES[index % CliScope::VALUES.len()],
            history_limit: (index / 10) as u16,
            include_providers: index.is_multiple_of(2),
            bucket_count: None,
        }
    }

    fn authenticated_request(method: &str, path: &str) -> Request<Body> {
        Request::builder()
            .method(method)
            .uri(path)
            .header(header::AUTHORIZATION, "Bearer synthetic-observer-token")
            .body(Body::empty())
            .unwrap()
    }

    pub(super) fn handler_state(
        app: &tauri::AppHandle<tauri::test::MockRuntime>,
    ) -> ObserverHttpState<tauri::test::MockRuntime> {
        ObserverHttpState {
            activity: Arc::new(activity::ObserverActivity::new(app)),
            app: app.clone(),
            db: Arc::new(Mutex::new(ObserverDbState {
                db: None,
                retry_after: Some(Instant::now() + Duration::from_secs(3600)),
            })),
            token: Arc::new(RwLock::new("synthetic-observer-token".into())),
            accepting: Arc::new(AtomicBool::new(true)),
            limiter: Arc::new(Semaphore::new(OBSERVER_MAX_CONCURRENT_REQUESTS)),
            probe_limiter: Arc::new(Semaphore::new(OBSERVER_MAX_CONCURRENT_PROBES)),
            iq_trigger_limiter: Arc::new(Semaphore::new(OBSERVER_MAX_CONCURRENT_IQ_TRIGGERS)),
            iq_trigger: None,
            db_query_limiter: Arc::new(Semaphore::new(1)),
            cache: Arc::new(Mutex::new(HashMap::new())),
            iq_cache_epoch: Arc::new(AtomicU64::new(0)),
        }
    }

    #[tokio::test]
    async fn snapshot_bucket_count_validates_and_only_partitions_provider_cache() {
        let app = tauri::test::mock_app();
        app.manage(crate::app::gateway_state::GatewayState::default());
        let state = handler_state(app.handle());
        let router = observer_router(state.clone());
        for (query, status) in [
            ("&include_providers=true", StatusCode::OK),
            ("&include_providers=true&bucket_count=12", StatusCode::OK),
            ("&include_providers=true&bucket_count=36", StatusCode::OK),
            (
                "&include_providers=true&bucket_count=18",
                StatusCode::BAD_REQUEST,
            ),
            ("&bucket_count=36", StatusCode::OK),
            ("", StatusCode::OK),
        ] {
            let response = router
                .clone()
                .oneshot(authenticated_request(
                    "GET",
                    &format!("/api/observer/v1/snapshot?cli=codex{query}"),
                ))
                .await
                .unwrap();
            assert_eq!(response.status(), status);
        }
        let keys = state.cache.lock().await;
        let counts = keys
            .keys()
            .filter(|key| key.include_providers)
            .map(|key| key.bucket_count)
            .collect::<std::collections::HashSet<_>>();
        assert_eq!(
            counts,
            std::collections::HashSet::from([None, Some(12), Some(36)])
        );
        assert_eq!(keys.keys().filter(|key| !key.include_providers).count(), 1);
    }

    #[tokio::test]
    async fn test_iq_admission_statuses_cache_and_permit_lifetime() {
        let app = tauri::test::mock_app();
        let mut state = handler_state(app.handle());
        let held = Arc::new(Mutex::new(None));
        let job = held.clone();
        state.iq_trigger = Some(Arc::new(move |provider_id, permit| {
            let job = job.clone();
            Box::pin(async move {
                use crate::shared::error::AppError;
                match provider_id {
                    1 => {
                        *job.lock().await = Some(permit);
                        Ok(ObserverManualRun::Accepted)
                    }
                    2 => Ok(ObserverManualRun::AlreadyRunning),
                    3 => Err(AppError::new("IQ_PROVIDER_DISABLED", "private details")),
                    4 => Err(AppError::new("IQ_NO_CASES", "private details")),
                    5 => Err(AppError::new("DB_NOT_FOUND", "private details")),
                    _ => Err(AppError::new("DB_ERROR", "private details")),
                }
            })
        }));
        let ordinary = cache_key(0);
        let iq = CacheKey {
            bucket_count: Some(36),
            ..ordinary
        };
        {
            let mut cache = state.cache.lock().await;
            for key in [ordinary, iq] {
                insert_cached_snapshot(
                    &mut cache,
                    key,
                    snapshot(CliScope::Codex, false),
                    Instant::now(),
                );
            }
        }
        let router = observer_router(state.clone());
        for (id, status, code) in [
            (1, StatusCode::ACCEPTED, None),
            (2, StatusCode::OK, None),
            (3, StatusCode::BAD_REQUEST, Some("OBS_IQ_PROVIDER_DISABLED")),
            (4, StatusCode::BAD_REQUEST, Some("OBS_IQ_NO_CASES")),
            (5, StatusCode::NOT_FOUND, Some("OBS_PROVIDER_NOT_FOUND")),
            (6, StatusCode::SERVICE_UNAVAILABLE, Some("OBS_UNAVAILABLE")),
        ] {
            let response = router
                .clone()
                .oneshot(authenticated_request(
                    "POST",
                    &format!("/api/observer/v1/providers/{id}/test-iq"),
                ))
                .await
                .unwrap();
            assert_eq!(response.status(), status);
            let bytes = axum::body::to_bytes(response.into_body(), 4096)
                .await
                .unwrap();
            if let Some(code) = code {
                let error: ObserverApiErrorResponse = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(error.error.code, code);
                assert!(!error.error.message.contains("private details"));
            } else {
                let result: ObserverProviderIqTestResult = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(result.provider_id, id);
                assert_eq!(result.accepted, id == 1);
                assert_eq!(result.already_running, id == 2);
            }
        }
        assert!(state.cache.lock().await.contains_key(&ordinary));
        assert!(!state.cache.lock().await.contains_key(&iq));
        assert_eq!(state.iq_trigger_limiter.available_permits(), 1);
        let other = state
            .iq_trigger_limiter
            .clone()
            .try_acquire_owned()
            .unwrap();
        let response = router
            .oneshot(authenticated_request(
                "POST",
                "/api/observer/v1/providers/2/test-iq",
            ))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let error: ObserverApiErrorResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(error.error.code, "OBS_IQ_BUSY");
        drop(other);
        drop(held.lock().await.take());
        assert_eq!(state.iq_trigger_limiter.available_permits(), 2);
    }

    #[test]
    fn bearer_comparison_requires_exact_bytes() {
        assert!(constant_time_eq(b"same", b"same"));
        assert!(!constant_time_eq(b"same", b"diff"));
        assert!(!constant_time_eq(b"short", b"longer"));
    }

    #[test]
    fn authorization_rejects_missing_and_wrong_schemes() {
        let mut headers = HeaderMap::new();
        assert!(!authorized(&headers, "token"));
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Basic token"),
        );
        assert!(!authorized(&headers, "token"));
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer token"),
        );
        assert!(authorized(&headers, "token"));
    }

    #[test]
    fn provider_probe_output_strips_url_credentials_and_bounds_text() {
        assert_eq!(
            observer_probe_base_url(
                "https://user:secret@example.com/v1/responses?api_key=hidden#fragment"
            ),
            "https://example.com/v1/responses"
        );
        assert_eq!(observer_probe_base_url("not a url"), "");

        let unsafe_text = format!("ok\nsecret\u{202e}{}", "x".repeat(600));
        let bounded = bounded_observer_text(&unsafe_text, 10);
        assert_eq!(bounded.chars().count(), 10);
        assert!(!bounded.chars().any(char::is_control));
        assert!(!bounded.contains('\u{202e}'));
    }

    #[test]
    fn provider_probe_timeout_matches_the_protocol_contract() {
        assert_eq!(
            OBSERVER_PROBE_TIMEOUT,
            Duration::from_millis(aio_observer_protocol::OBSERVER_PROVIDER_PROBE_TIMEOUT_MS)
        );
    }

    #[test]
    fn snapshot_cache_uses_active_and_idle_ttls() {
        assert_eq!(
            snapshot_cache_ttl(&snapshot(CliScope::Codex, true)),
            ACTIVE_CACHE_TTL
        );
        assert_eq!(
            snapshot_cache_ttl(&snapshot(CliScope::Codex, false)),
            IDLE_CACHE_TTL
        );
        let mut active_iq = snapshot(CliScope::Codex, false);
        let provider = serde_json::from_value(serde_json::json!({
            "providerId": 7, "cliKey": "codex", "providerName": "p",
            "providerEnabled": true, "routeEnabled": true, "authKind": "api_key",
            "preferred": true, "eligibility": "ready", "spendWindows": [],
            "iq": {"hours": 3, "bucketMinutes": 5, "activeIntervalMinutes": 60,
                "isQuarantined": false, "activeRun": {
                    "phase": "queued", "stepIndex": 0, "stepTotal": 1, "startedAtMs": 1
                }, "buckets": []}
        }))
        .unwrap();
        active_iq.providers = Some(ObserverSection::ready(
            aio_observer_protocol::ObserverProviderCollection {
                items: vec![provider],
                truncated: false,
            },
        ));
        assert_eq!(snapshot_cache_ttl(&active_iq), Duration::from_millis(400));
    }

    #[test]
    fn snapshot_cache_removes_expired_entries_on_access() {
        let now = Instant::now();
        let mut cache = HashMap::new();
        let idle_key = cache_key(0);
        let active_key = cache_key(1);
        cache.insert(
            idle_key,
            CachedSnapshot {
                created_at: now.checked_sub(IDLE_CACHE_TTL).expect("idle time"),
                snapshot: snapshot(CliScope::Codex, false),
            },
        );
        cache.insert(
            active_key,
            CachedSnapshot {
                created_at: now.checked_sub(ACTIVE_CACHE_TTL).expect("active time"),
                snapshot: snapshot(CliScope::Codex, true),
            },
        );

        assert!(get_cached_snapshot(&mut cache, idle_key, now).is_none());
        assert!(cache.is_empty());
    }

    #[test]
    fn snapshot_cache_caps_entries_and_preserves_replacements() {
        let start = Instant::now();
        let mut cache = HashMap::new();
        for index in 0..OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES {
            insert_cached_snapshot(
                &mut cache,
                cache_key(index),
                snapshot(CliScope::Codex, false),
                start
                    .checked_add(Duration::from_millis(index as u64))
                    .expect("cache time"),
            );
        }
        let replacement_time = start
            .checked_add(Duration::from_millis(
                OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES as u64,
            ))
            .expect("replacement time");
        insert_cached_snapshot(
            &mut cache,
            cache_key(0),
            snapshot(CliScope::Codex, true),
            replacement_time,
        );
        assert_eq!(cache.len(), OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES);
        assert!(get_cached_snapshot(&mut cache, cache_key(1), replacement_time).is_some());

        insert_cached_snapshot(
            &mut cache,
            cache_key(OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES),
            snapshot(CliScope::Grok, false),
            replacement_time,
        );
        assert_eq!(cache.len(), OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES);
        assert!(get_cached_snapshot(&mut cache, cache_key(1), replacement_time).is_none());
        assert!(get_cached_snapshot(
            &mut cache,
            cache_key(OBSERVER_SNAPSHOT_CACHE_MAX_ENTRIES),
            replacement_time,
        )
        .is_some());
    }

    #[tokio::test]
    async fn db_query_permit_waits_for_the_active_reader() {
        let limiter = Arc::new(Semaphore::new(1));
        let held = limiter.clone().acquire_owned().await.expect("first permit");
        let release = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(10)).await;
            drop(held);
        });

        assert!(wait_for_db_query_permit(limiter).await.is_some());
        release.await.expect("release task");
    }
}
