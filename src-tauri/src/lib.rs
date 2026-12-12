mod app;
mod commands;
mod domain;
mod gateway;
mod infra;
mod shared;
pub mod test_support;

pub(crate) use app::{app_state, gateway_control, gateway_runtime_access, notice, resident};
pub(crate) use domain::{
    claude_plugins, cli_sessions, codex_managed_profiles, cost, cost_stats, mcp, prompts,
    provider_limit_usage, provider_models, providers, skills, sort_modes, usage, usage_stats,
    workspace_switch, workspaces,
};
pub(crate) use gateway::session_manager;
pub(crate) use infra::{
    app_paths, base_url_probe, claude_hooks, claude_settings, cli_manager, cli_proxy, cli_update,
    codex_config, codex_model_catalog, codex_paths, codex_provider_sync, data_management, db,
    env_conflicts, gemini_config, grok_config, mcp_sync, model_price_aliases, model_price_rules,
    model_prices, model_prices_sync, prompt_sync, provider_circuit_breakers, request_attempt_logs,
    request_logs, settings, usage_ledger, usage_provider_daily_rollup, wsl,
};
pub(crate) use shared::{blocking, circuit_breaker};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Must run before Tauri initialises WebKitGTK to prevent EGL display
    // creation failure on Wayland (AppImage bundled-lib conflict, issue #93).
    crate::app::linux_webkit_compat::apply();

    let app = commands::registry::register_runtime_commands(
        crate::app::plugin_registry::create_builder(),
    )
    .on_window_event(resident::on_window_event)
    .setup(crate::app::bootstrap::setup)
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

    app.run(crate::app::lifecycle::handle_run_event);
}

pub fn run_account_usage_script_worker() {
    crate::domain::provider_account_usage_script::run_account_usage_script_worker();
}

/// 导出前端使用的 TypeScript IPC 绑定。
pub fn export_typescript_bindings(output_path: &str) -> Result<(), String> {
    commands::registry::export_typescript_bindings(output_path)
}

#[cfg(test)]
mod tests {
    #[test]
    #[ignore = "binding export helper invoked by CI"]
    fn export_typescript_bindings_for_ci() {
        crate::export_typescript_bindings(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/generated/bindings.ts"
        ))
        .expect("export typescript bindings");
    }
}
