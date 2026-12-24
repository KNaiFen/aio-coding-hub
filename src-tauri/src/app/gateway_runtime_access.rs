//! Usage: Read-side gateway runtime accessors for app shell and IPC layers.

use crate::shared::error::AppResult;
use crate::{db, gateway};
use axum::{body::Body, http::Request, response::Response};
#[cfg(test)]
use tauri::Manager;

#[cfg(test)]
type MockGatewayState =
    std::sync::Mutex<Option<gateway::runtime::GatewayAppState<tauri::test::MockRuntime>>>;

#[cfg(test)]
pub(super) fn install_mock_internal_gateway<'a>(
    app: &'a tauri::AppHandle<tauri::test::MockRuntime>,
    db: &db::Db,
) -> impl Drop + 'a {
    struct Reset<'a>(tauri::State<'a, MockGatewayState>);
    impl Drop for Reset<'_> {
        fn drop(&mut self) {
            self.0.lock().unwrap().take();
        }
    }

    if app.try_state::<MockGatewayState>().is_none() {
        assert!(app.manage(MockGatewayState::default()));
    }
    let slot = app.state::<MockGatewayState>();
    let (log_tx, mut log_rx) = tokio::sync::mpsc::channel(64);
    tauri::async_runtime::spawn(async move {
        while log_rx.recv().await.is_some() {}
    });
    let state = gateway::mock_gateway_app_state(app.clone(), db.clone(), log_tx);
    assert!(slot.lock().unwrap().replace(state).is_none());
    Reset(slot)
}

fn app_gateway_app_state<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Option<gateway::runtime::GatewayAppState> {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        running.and_then(gateway::runtime::GatewayRuntime::app_state_clone)
    })
    .flatten()
}

pub(crate) async fn app_dispatch_internal_gateway_request<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli_key: String,
    forwarded_path: String,
    req: Request<Body>,
    internal_ctx: gateway::InternalGatewayRequestContext,
) -> Result<Response, String> {
    #[cfg(test)]
    {
        let mock = app
            .try_state::<MockGatewayState>()
            .and_then(|slot| slot.lock().unwrap().clone());
        if let Some(state) = mock {
            return Ok(gateway::dispatch_internal_gateway_request(
                state,
                cli_key,
                forwarded_path,
                req,
                internal_ctx,
            )
            .await);
        }
    }
    let Some(state) = app_gateway_app_state(app) else {
        return Err("GW_NOT_RUNNING: 本地网关未运行，无法执行测试".into());
    };
    Ok(gateway::dispatch_internal_gateway_request(
        state,
        cli_key,
        forwarded_path,
        req,
        internal_ctx,
    )
    .await)
}

pub(crate) fn app_gateway_status<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> gateway::GatewayStatus {
    super::gateway_state::with_app_running_gateway(app, |running| {
        running.map(|runtime| runtime.status()).unwrap_or_default()
    })
}

pub(crate) fn app_gateway_active_sessions<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    now_unix: i64,
    limit: usize,
) -> Vec<crate::session_manager::ActiveSessionSnapshot> {
    super::gateway_state::with_app_running_gateway(app, |running| {
        running
            .map(|runtime| runtime.active_sessions(now_unix, limit))
            .unwrap_or_default()
    })
}

#[cfg(test)]
pub(crate) fn app_gateway_active_session_count<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    now_unix: i64,
) -> usize {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        running
            .map(|runtime| runtime.active_session_count(now_unix))
            .unwrap_or_default()
    })
    .unwrap_or_default()
}

pub(crate) fn app_gateway_active_requests_snapshot<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Vec<gateway::active_requests::ActiveRequestSnapshotItem> {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        running
            .map(|runtime| runtime.active_requests_snapshot())
            .unwrap_or_default()
    })
    .unwrap_or_default()
}

pub(crate) fn app_gateway_circuit_status(
    app: &tauri::AppHandle,
    db: &db::Db,
    cli_key: &str,
) -> AppResult<Vec<gateway::GatewayProviderCircuitStatus>> {
    super::gateway_state::with_app_running_gateway(app, |running| {
        gateway::control_service::GatewayControlService::circuit_status(running, app, db, cli_key)
    })
}

pub(crate) fn app_gateway_circuit_status_peek<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    provider_ids: &[i64],
    now_unix: i64,
) -> Vec<gateway::GatewayProviderCircuitStatus> {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        running
            .map(|runtime| runtime.circuit_status_peek(provider_ids, now_unix))
            .unwrap_or_default()
    })
    .unwrap_or_default()
}

pub(crate) fn app_gateway_set_iq_quarantined<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    provider_id: i64,
    expires_at_unix: Option<i64>,
) {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        if let Some(runtime) = running {
            runtime.set_iq_quarantined(provider_id, expires_at_unix);
        }
    });
}

pub(crate) fn app_gateway_clear_iq_quarantine<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    provider_id: i64,
) {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        if let Some(runtime) = running {
            runtime.clear_iq_quarantine(provider_id);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_requests_snapshot_returns_empty_without_running_gateway() {
        let app = tauri::test::mock_app();

        assert!(app_gateway_active_requests_snapshot(app.handle()).is_empty());
    }

    #[test]
    fn active_session_count_returns_zero_without_running_gateway() {
        let app = tauri::test::mock_app();

        assert_eq!(app_gateway_active_session_count(app.handle(), 1_000), 0);
    }
}
