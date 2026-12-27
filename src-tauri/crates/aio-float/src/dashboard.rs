use crate::{config::Config, lock_state, on_main_thread, popover, AppState};
use aio_observer_protocol::{
    CliScope, ObserverProviderAvailabilityTestResult, ObserverSnapshotV1,
    OBSERVER_HISTORY_LIMIT_MAX,
};
use aio_tui::client::{ObserverClient, OfflineReason};
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Emitter;
use tokio::sync::Notify;

const ACTIVE_INTERVAL: Duration = Duration::from_millis(500);
const IDLE_INTERVAL: Duration = Duration::from_secs(2);

pub struct Dashboard {
    pub client: Option<ObserverClient>,
    pub generation: u64,
    request: u64,
    pub visible: bool,
    pub connected: bool,
    snapshot: Option<ObserverSnapshotV1>,
    pub error: Option<String>,
    pub probe_states: HashMap<i64, ProviderActionState>,
    wake: Arc<Notify>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FloatStatePayload {
    snapshot: Option<ObserverSnapshotV1>,
    config: Config,
    connected: bool,
    has_token: bool,
    error: Option<String>,
    probe_states: HashMap<i64, ProviderActionState>,
    generation: u64,
    macos: bool,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderActionState {
    probe_pending: bool,
    probe_ok: Option<bool>,
    probe_latency_ms: Option<i64>,
    probe_status: Option<u16>,
    probe_error: Option<String>,
    probe_at_ms: Option<i64>,
    iq_pending: bool,
    iq_error: Option<String>,
    iq_message: Option<String>,
}

impl Dashboard {
    pub fn new(client: Option<ObserverClient>, error: Option<String>) -> Self {
        Self {
            client,
            generation: 0,
            request: 0,
            visible: false,
            connected: false,
            snapshot: None,
            error,
            probe_states: HashMap::new(),
            wake: Arc::new(Notify::new()),
        }
    }

    pub fn invalidate(&mut self) {
        self.request = self.request.wrapping_add(1);
        self.wake.notify_one();
    }

    pub fn set_visible(&mut self, visible: bool) {
        if self.visible != visible {
            self.visible = visible;
            self.invalidate();
        }
    }

    pub fn reconnect(&mut self, client: ObserverClient) {
        self.generation = self.generation.wrapping_add(1);
        self.connected = false;
        self.snapshot = None;
        self.probe_states.clear();
        self.client = Some(client);
        self.error = None;
        self.invalidate();
    }

    fn accept(
        &mut self,
        generation: u64,
        request: u64,
        result: Result<ObserverSnapshotV1, OfflineReason>,
    ) -> Option<(Duration, bool)> {
        if self.generation != generation || self.request != request {
            return None;
        }
        match result {
            Ok(snapshot) => {
                let interval = if snapshot_active(&snapshot) {
                    ACTIVE_INTERVAL
                } else {
                    IDLE_INTERVAL
                };
                self.snapshot = Some(snapshot);
                self.connected = true;
                self.error = None;
                Some((interval, false))
            }
            Err(reason) => {
                let disconnected = self.connected;
                if disconnected {
                    self.generation = self.generation.wrapping_add(1);
                    self.probe_states.clear();
                }
                self.connected = false;
                self.error = Some(connection_error(reason));
                Some((IDLE_INTERVAL, disconnected))
            }
        }
    }
}

fn snapshot_active(snapshot: &ObserverSnapshotV1) -> bool {
    snapshot.active_inference_count > 0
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
            })
}

pub fn connection_error(reason: OfflineReason) -> String {
    if reason == OfflineReason::Unauthorized {
        "认证失败，请更新访问令牌".into()
    } else {
        reason.label().into()
    }
}

fn payload(state: &AppState) -> FloatStatePayload {
    FloatStatePayload {
        snapshot: state.dashboard.snapshot.clone(),
        config: state.config.clone(),
        connected: state.dashboard.connected,
        has_token: state.dashboard.client.is_some(),
        error: state.dashboard.error.clone(),
        probe_states: state.dashboard.probe_states.clone(),
        generation: state.dashboard.generation,
        macos: cfg!(target_os = "macos"),
    }
}

#[tauri::command]
pub fn float_state(app: tauri::AppHandle) -> Result<FloatStatePayload, String> {
    let state = lock_state(&app)?;
    Ok(payload(&state))
}

pub fn emit_state(app: &tauri::AppHandle) -> Result<(), String> {
    let (value, popover_visible) = {
        let state = lock_state(app)?;
        (payload(&state), state.popover.is_visible())
    };
    for label in ["main", "settings"] {
        app.emit_to(label, "float-state", &value)
            .map_err(|_| "无法刷新悬浮窗状态")?;
    }
    if popover_visible {
        app.emit_to("popover", "float-state", &value)
            .map_err(|_| "无法刷新悬浮窗状态")?;
    }
    Ok(())
}

pub fn start_polling(app: tauri::AppHandle) -> Result<(), String> {
    let wake = lock_state(&app)?.dashboard.wake.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = poll(&app, &wake).await {
            crate::report_error(&app, error);
        }
    });
    Ok(())
}

async fn poll(app: &tauri::AppHandle, wake: &Notify) -> Result<(), String> {
    loop {
        let next = {
            let mut state = lock_state(app)?;
            let dashboard = &state.dashboard;
            let client = dashboard.client.clone().filter(|_| dashboard.visible);
            client.map(|client| {
                state.dashboard.request = state.dashboard.request.wrapping_add(1);
                (
                    client,
                    state.dashboard.generation,
                    state.dashboard.request,
                    CliScope::parse(&state.config.scope).expect("validated CLI scope"),
                    state.config.bucket_count,
                )
            })
        };
        let Some((client, generation, request, scope, buckets)) = next else {
            wake.notified().await;
            continue;
        };
        let result = tokio::select! {
            biased;
            () = wake.notified() => continue,
            result = client.snapshot_with_providers_and_buckets(
                scope, OBSERVER_HISTORY_LIMIT_MAX, buckets,
            ) => result,
        };
        let accepted = lock_state(app)?
            .dashboard
            .accept(generation, request, result);
        if let Some((interval, disconnected)) = accepted {
            if disconnected {
                if let Err(error) = on_main_thread(app, popover::hide_now).await {
                    crate::report_error(app, error);
                }
            }
            emit_state(app)?;
            tokio::select! {
                () = wake.notified() => {},
                () = tokio::time::sleep(interval) => {},
            }
        }
    }
}

#[derive(Clone, Copy)]
enum Action {
    Probe,
    Iq,
}

fn start_action(
    app: &tauri::AppHandle,
    provider_id: i64,
    generation: u64,
    action: Action,
) -> Result<Option<ObserverClient>, String> {
    let mut state = lock_state(app)?;
    let dashboard = &mut state.dashboard;
    if generation != dashboard.generation {
        return Err("连接已更新，请重试".into());
    }
    if provider_id <= 0 {
        return Err("供应商参数无效".into());
    }
    let client = dashboard
        .client
        .clone()
        .filter(|_| dashboard.connected)
        .ok_or("尚未连接 AIO")?;
    let entry = dashboard.probe_states.entry(provider_id).or_default();
    match action {
        Action::Probe if entry.probe_pending => return Ok(None),
        Action::Iq if entry.iq_pending => return Ok(None),
        Action::Probe => {
            entry.probe_pending = true;
            entry.probe_ok = None;
            entry.probe_latency_ms = None;
            entry.probe_status = None;
            entry.probe_error = None;
            entry.probe_at_ms = None;
        }
        Action::Iq => {
            entry.iq_pending = true;
            entry.iq_error = None;
            entry.iq_message = None;
        }
    }
    Ok(Some(client))
}

fn complete_action(
    app: &tauri::AppHandle,
    provider_id: i64,
    generation: u64,
    update: impl FnOnce(&mut ProviderActionState),
) -> Result<(), String> {
    {
        let mut state = lock_state(app)?;
        let dashboard = &mut state.dashboard;
        if generation != dashboard.generation {
            return Ok(());
        }
        let entry = dashboard
            .probe_states
            .get_mut(&provider_id)
            .expect("action was started");
        update(entry);
        dashboard.invalidate();
    }
    emit_state(app)
}

fn finish_probe(
    entry: &mut ProviderActionState,
    result: Result<ObserverProviderAvailabilityTestResult, OfflineReason>,
) {
    entry.probe_pending = false;
    entry.probe_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|time| i64::try_from(time.as_millis()).ok());
    match result {
        Ok(result) => {
            entry.probe_ok = Some(result.ok);
            entry.probe_latency_ms = Some(result.latency_ms);
            entry.probe_status = result.status;
            entry.probe_error = (!result.ok).then(|| "供应商可达性探测失败".into());
        }
        Err(reason) => {
            entry.probe_ok = Some(false);
            entry.probe_error = Some(connection_error(reason));
        }
    }
}

#[tauri::command]
pub fn float_probe_provider(
    app: tauri::AppHandle,
    provider_id: i64,
    generation: u64,
) -> Result<(), String> {
    let Some(client) = start_action(&app, provider_id, generation, Action::Probe)? else {
        return Ok(());
    };
    if let Err(error) = emit_state(&app) {
        crate::report_error(&app, error);
    }
    tauri::async_runtime::spawn(async move {
        let result = client.test_provider_availability(provider_id).await;
        if let Err(error) = complete_action(&app, provider_id, generation, |entry| {
            finish_probe(entry, result);
        }) {
            crate::report_error(&app, error);
        }
    });
    Ok(())
}

#[tauri::command]
pub fn float_test_iq_provider(
    app: tauri::AppHandle,
    provider_id: i64,
    generation: u64,
) -> Result<(), String> {
    let Some(client) = start_action(&app, provider_id, generation, Action::Iq)? else {
        return Ok(());
    };
    if let Err(error) = emit_state(&app) {
        crate::report_error(&app, error);
    }
    tauri::async_runtime::spawn(async move {
        let result = client.test_provider_iq(provider_id).await;
        if let Err(error) = complete_action(&app, provider_id, generation, |entry| {
            entry.iq_pending = false;
            match result {
                Ok(result) => {
                    entry.iq_message =
                        Some(result.message.unwrap_or_else(|| "已受理降智测试".into()));
                }
                Err(error) => entry.iq_error = Some(error.label().into()),
            }
        }) {
            crate::report_error(&app, error);
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(active: usize) -> ObserverSnapshotV1 {
        serde_json::from_value(serde_json::json!({
            "protocolVersion": 1, "appVersion": "test", "generatedAtMs": 1, "scope": "codex",
            "gateway": { "running": true }, "activeInferenceCount": active,
            "preferredProvider": {"available": false}, "lastRequest": {"available": false},
            "dominantProvider": {"available": false}, "today": {"available": false},
            "activeRequests": {"available": true, "value": []},
            "recentRequests": {"available": true, "value": []}
        }))
        .unwrap()
    }

    #[test]
    fn stale_polls_cannot_replace_state_and_offline_retains_the_last_snapshot() {
        let mut dashboard = Dashboard::new(None, None);
        let generation = dashboard.generation;
        let request = dashboard.request;
        assert_eq!(
            dashboard.accept(generation, request, Ok(snapshot(1))),
            Some((ACTIVE_INTERVAL, false))
        );
        dashboard.invalidate();
        assert!(dashboard
            .accept(generation, request, Ok(snapshot(0)))
            .is_none());
        dashboard
            .probe_states
            .insert(2, ProviderActionState::default());
        assert_eq!(
            dashboard.accept(generation, dashboard.request, Err(OfflineReason::Timeout)),
            Some((IDLE_INTERVAL, true))
        );
        assert_eq!(dashboard.snapshot.unwrap().active_inference_count, 1);
        assert!(!dashboard.connected);
        assert!(dashboard.probe_states.is_empty());
        assert_ne!(dashboard.generation, generation);
    }

    #[test]
    fn active_iq_polls_at_500_ms_without_active_inference() {
        let mut value = serde_json::to_value(snapshot(0)).unwrap();
        let mut dashboard = Dashboard::new(None, None);
        assert_eq!(
            dashboard.accept(0, 0, Ok(snapshot(0))),
            Some((IDLE_INTERVAL, false))
        );
        value["providers"] = serde_json::json!({"available": true, "value": {"truncated": false, "items": [{
            "providerId": 1, "cliKey": "codex", "providerName": "p", "providerEnabled": true,
            "routeEnabled": true, "authKind": "api_key", "preferred": true, "eligibility": "ready",
            "spendWindows": [], "iq": {"hours": 3, "bucketMinutes": 5, "activeIntervalMinutes": 60,
            "isQuarantined": false, "activeRun": {"phase": "queued", "stepIndex": 0, "stepTotal": 1,
            "startedAtMs": 1}, "buckets": []}
        }]}});
        assert_eq!(
            dashboard.accept(0, 0, Ok(serde_json::from_value(value).unwrap())),
            Some((ACTIVE_INTERVAL, false))
        );
    }
}
