//! Usage: Gateway lifecycle orchestration and shell-side follow-up actions.

use crate::gateway::events::GATEWAY_STATUS_EVENT_NAME;
use crate::gateway_control::app_start_gateway;
use crate::gateway_runtime_access::app_gateway_status;
use crate::shared::error::AppResult;
use crate::{blocking, db, gateway};

fn emit_gateway_status<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    status: &gateway::GatewayStatus,
) {
    crate::app::heartbeat_watchdog::gated_emit(app, GATEWAY_STATUS_EVENT_NAME, status.clone());
}

pub(crate) async fn start(
    app: tauri::AppHandle,
    db: db::Db,
    preferred_port: Option<u16>,
) -> AppResult<gateway::GatewayStatus> {
    let _gateway_lifecycle = crate::app::gateway_lifecycle_lock::lock().await;
    let status = blocking::run("gateway_start", {
        let app = app.clone();
        let db = db.clone();
        move || app_start_gateway(&app, db, preferred_port)
    })
    .await?;

    emit_gateway_status(&app, &status);

    Ok(status)
}

pub(crate) async fn stop(app: tauri::AppHandle) -> AppResult<gateway::GatewayStatus> {
    let _gateway_lifecycle = crate::app::gateway_lifecycle_lock::lock().await;
    crate::app::cleanup::stop_gateway_best_effort_unlocked(&app).await;

    let status = app_gateway_status(&app);
    emit_gateway_status(&app, &status);

    Ok(status)
}
