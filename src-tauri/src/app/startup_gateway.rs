//! Usage: Gateway startup for bootstrap.

use super::gateway_control::app_start_gateway;
use crate::blocking;

pub(crate) async fn start(
    app_handle: &tauri::AppHandle,
    db: crate::db::Db,
    settings: &crate::settings::AppSettings,
) -> Result<(), String> {
    let preferred_port = settings.preferred_port;

    let _gateway_lifecycle = crate::app::gateway_lifecycle_lock::lock().await;
    let status = match blocking::run("startup_gateway_autostart", {
        let app_handle = app_handle.clone();
        move || app_start_gateway(&app_handle, db, Some(preferred_port))
    })
    .await
    {
        Ok(status) => status,
        Err(err) => {
            tracing::error!("gateway auto-start failed: {}", err);
            return Err(format!("网关启动失败：{err}"));
        }
    };

    crate::app::heartbeat_watchdog::gated_emit(
        app_handle,
        crate::gateway::events::GATEWAY_STATUS_EVENT_NAME,
        status,
    );

    Ok(())
}
