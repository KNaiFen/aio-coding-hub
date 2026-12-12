//! Usage: Control-side gateway runtime actions for app shell orchestration.

use crate::shared::error::AppResult;
use crate::{db, gateway, settings};

pub(crate) fn app_gateway_circuit_reset_provider(
    app: &tauri::AppHandle,
    db: &db::Db,
    provider_id: i64,
) -> AppResult<()> {
    super::gateway_state::with_app_running_gateway(app, |running| {
        gateway::control_service::GatewayControlService::circuit_reset_provider(
            running,
            db,
            provider_id,
        )
    })
}

pub(crate) fn app_gateway_circuit_reset_cli(
    app: &tauri::AppHandle,
    db: &db::Db,
    cli_key: &str,
) -> AppResult<usize> {
    super::gateway_state::with_app_running_gateway(app, |running| {
        gateway::control_service::GatewayControlService::circuit_reset_cli(running, db, cli_key)
    })
}

pub(crate) fn app_start_gateway(
    app: &tauri::AppHandle,
    db: db::Db,
    preferred_port: Option<u16>,
) -> AppResult<gateway::GatewayStatus> {
    app_start_gateway_with_wsl_host(app, db, preferred_port, None)
}

pub(crate) fn app_start_gateway_with_wsl_host(
    app: &tauri::AppHandle,
    db: db::Db,
    preferred_port: Option<u16>,
    resolved_wsl_host: Option<String>,
) -> AppResult<gateway::GatewayStatus> {
    super::gateway_state::with_app_running_gateway_slot_mut(app, |running| {
        let mut cfg = settings::read(app)?;
        if let Some(host) = resolved_wsl_host.filter(|_| {
            cfg.gateway_listen_mode == settings::GatewayListenMode::WslAuto
                && cfg.wsl_host_address_mode == settings::WslHostAddressMode::Auto
        }) {
            cfg.wsl_host_address_mode = settings::WslHostAddressMode::Custom;
            cfg.wsl_custom_host_address = host;
        }
        let requested_port = preferred_port
            .filter(|port| *port > 0)
            .unwrap_or(cfg.preferred_port.max(settings::DEFAULT_GATEWAY_PORT));
        let start_result = gateway::control_service::GatewayControlService::start(
            running,
            app,
            db,
            &cfg,
            preferred_port,
        )?;

        if start_result.effective_preferred_port != requested_port
            && requested_port == cfg.preferred_port
        {
            let _ = crate::app::autostart::repair_preferred_port_if_current(
                app,
                cfg.preferred_port,
                start_result.effective_preferred_port,
            );
        }

        Ok(start_result.status)
    })
}

pub(crate) fn app_start_gateway_with_config(
    app: &tauri::AppHandle,
    db: db::Db,
    cfg: &settings::AppSettings,
    preferred_port: Option<u16>,
) -> AppResult<gateway::control_service::GatewayStartResult> {
    super::gateway_state::with_app_running_gateway_slot_mut(app, |running| {
        gateway::control_service::GatewayControlService::start(
            running,
            app,
            db,
            cfg,
            preferred_port,
        )
    })
}

pub(crate) fn app_ensure_gateway_running(
    app: &tauri::AppHandle,
    db: db::Db,
    preferred_port: Option<u16>,
) -> AppResult<gateway::GatewayStatus> {
    let status = super::gateway_runtime_access::app_gateway_status(app);
    if status.running {
        Ok(status)
    } else {
        app_start_gateway(app, db, preferred_port)
    }
}

pub(crate) fn app_gateway_clear_cli_route_runtime_state<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli_key: &str,
) -> crate::gateway::runtime::GatewayRouteRuntimeClearResult {
    super::gateway_state::with_app_running_gateway(app, |running| {
        running
            .map(|runtime| runtime.clear_cli_route_runtime_state(cli_key))
            .unwrap_or_default()
    })
}

pub(crate) fn app_gateway_set_provider_enabled<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    provider_id: i64,
    enabled: bool,
) {
    super::gateway_state::with_app_running_gateway(app, |running| {
        if let Some(runtime) = running {
            runtime.set_provider_enabled(provider_id, enabled);
        }
    });
}

pub(crate) fn app_gateway_clear_all_session_bindings<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> usize {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        running
            .map(|runtime| runtime.clear_all_session_bindings())
            .unwrap_or_default()
    })
    .unwrap_or_default()
}

pub(crate) fn app_gateway_clear_cli_session_bindings<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli_key: &str,
) -> usize {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        running
            .map(|runtime| runtime.clear_cli_session_bindings(cli_key))
            .unwrap_or_default()
    })
    .unwrap_or_default()
}

pub(crate) fn try_app_gateway_update_circuit_config<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    failure_threshold: u32,
    open_duration_secs: i64,
) -> bool {
    super::gateway_state::try_with_app_running_gateway(app, |running| {
        if let Some(runtime) = running {
            runtime.update_circuit_config(failure_threshold, open_duration_secs);
        }
    })
    .is_some()
}

pub(crate) fn app_take_running_gateway<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Option<crate::gateway::runtime::GatewayRuntimeHandles> {
    super::gateway_state::take_app_running_gateway(app)
}
