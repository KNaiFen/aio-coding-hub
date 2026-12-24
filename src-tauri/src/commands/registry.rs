//! Usage: Single-source Tauri command registry.
//!
//! Runtime invoke registration and Specta export both derive from this module.
//! Commands that cannot be exported through Specta must stay in one explicit
//! runtime-only exception list.

use super::*;
use tauri::Manager;

#[cfg(test)]
const HANDWRITTEN_RUNTIME_ONLY_COMMANDS: &[&str] = &["desktop_updater_download_and_install"];
#[cfg(test)]
const HANDWRITTEN_RUNTIME_ONLY_REASON: &str =
    "Requires a Tauri Channel callback, so this desktop updater path stays as the single handwritten desktop IPC exception.";

macro_rules! generated_command_registry {
    ($callback:ident) => {{
        $callback! {
            // ── settings ──
            settings_get => crate::commands::settings::settings_get,
            observer_lan_status => crate::commands::observer::observer_lan_status,
            observer_lan_configure => crate::commands::observer::observer_lan_configure,
            observer_lan_token_reveal => crate::commands::observer::observer_lan_token_reveal,
            observer_lan_token_rotate => crate::commands::observer::observer_lan_token_rotate,
            settings_set => crate::commands::settings::settings_set,
            settings_gateway_rectifier_set => crate::commands::settings::settings_gateway_rectifier_set,
            settings_circuit_breaker_notice_set => crate::commands::settings::settings_circuit_breaker_notice_set,
            settings_session_reuse_set => crate::commands::settings::settings_session_reuse_set,
            settings_codex_session_id_completion_set => crate::commands::settings::settings_codex_session_id_completion_set,
            config_export => crate::commands::config_migrate::config_export,
            config_import => crate::commands::config_migrate::config_import,
            // ── app ──
            app_about_get => crate::commands::app::app_about_get,
            app_data_dir_get => crate::commands::data_management::app_data_dir_get,
            app_exit => crate::commands::app::app_exit,
            app_restart => crate::commands::app::app_restart,
            app_heartbeat_pong => crate::commands::app::app_heartbeat_pong,
            app_startup_status_get => crate::commands::app::app_startup_status_get,
            app_startup_retry => crate::commands::app::app_startup_retry,
            app_frontend_error_report => crate::commands::app::app_frontend_error_report,
            app_memory_diagnostics_get => crate::commands::diagnostics::app_memory_diagnostics_get,
            desktop_clipboard_write_text => crate::commands::desktop::desktop_clipboard_write_text,
            desktop_dialog_open => crate::commands::desktop::desktop_dialog_open,
            desktop_dialog_save => crate::commands::desktop::desktop_dialog_save,
            desktop_notification_is_permission_granted => crate::commands::desktop::desktop_notification_is_permission_granted,
            desktop_notification_notify => crate::commands::desktop::desktop_notification_notify,
            desktop_notification_play_sound => crate::commands::desktop::desktop_notification_play_sound,
            desktop_notification_request_permission => crate::commands::desktop::desktop_notification_request_permission,
            desktop_opener_open_path => crate::commands::desktop::desktop_opener_open_path,
            desktop_opener_open_url => crate::commands::desktop::desktop_opener_open_url,
            desktop_opener_reveal_item_in_dir => crate::commands::desktop::desktop_opener_reveal_item_in_dir,
            desktop_updater_check => crate::commands::desktop::desktop_updater_check,
            desktop_window_set_theme => crate::commands::desktop::desktop_window_set_theme,
            tray_provider_mini_snapshot_get => crate::commands::tray_provider_mini::tray_provider_mini_snapshot_get,
            tray_provider_mini_window_hover_set => crate::commands::tray_provider_mini::tray_provider_mini_window_hover_set,
            // ── notice ──
            notice_send => crate::commands::notice::notice_send,
            // ── gateway ──
            gateway_start => crate::commands::gateway::gateway_start,
            gateway_stop => crate::commands::gateway::gateway_stop,
            gateway_status => crate::commands::gateway::gateway_status,
            gateway_bearer_token_reveal => crate::commands::gateway::gateway_bearer_token_reveal,
            gateway_bearer_token_rotate => crate::commands::gateway::gateway_bearer_token_rotate,
            gateway_bearer_token_acknowledge => crate::commands::gateway::gateway_bearer_token_acknowledge,
            gateway_check_port_available => crate::commands::gateway::gateway_check_port_available,
            gateway_sessions_list => crate::commands::gateway::gateway_sessions_list,
            gateway_circuit_status => crate::commands::gateway::gateway_circuit_status,
            gateway_circuit_reset_provider => crate::commands::gateway::gateway_circuit_reset_provider,
            gateway_circuit_reset_cli => crate::commands::gateway::gateway_circuit_reset_cli,
            // ── proxy presets ──
            proxy_config_get => crate::commands::proxy_presets::proxy_config_get,
            proxy_preset_upsert => crate::commands::proxy_presets::proxy_preset_upsert,
            proxy_preset_duplicate => crate::commands::proxy_presets::proxy_preset_duplicate,
            proxy_preset_delete => crate::commands::proxy_presets::proxy_preset_delete,
            proxy_routing_defaults_set => crate::commands::proxy_presets::proxy_routing_defaults_set,
            proxy_preset_test_connection => crate::commands::proxy_presets::proxy_preset_test_connection,
            proxy_preset_detect_exit_ip => crate::commands::proxy_presets::proxy_preset_detect_exit_ip,
            // ── providers ──
            providers_list => crate::commands::providers::providers_list,
            providers_preferred_overview_get => crate::commands::providers::providers_preferred_overview_get,
            provider_upsert => crate::commands::providers::provider_upsert,
            provider_duplicate => crate::commands::providers::provider_duplicate,
            provider_set_enabled => crate::commands::providers::provider_set_enabled,
            provider_delete => crate::commands::providers::provider_delete,
            providers_reorder => crate::commands::providers::providers_reorder,
            default_route_providers_list => crate::commands::providers::default_route_providers_list,
            default_route_providers_set_order => crate::commands::providers::default_route_providers_set_order,
            default_route_provider_set_session_reuse_priority => crate::commands::providers::default_route_provider_set_session_reuse_priority,
            provider_models_get => crate::commands::providers::provider_models_get,
            provider_models_refresh => crate::commands::providers::provider_models_refresh,
            provider_model_manual_upsert => crate::commands::providers::provider_model_manual_upsert,
            provider_model_manual_delete => crate::commands::providers::provider_model_manual_delete,
            provider_model_capabilities_update => crate::commands::providers::provider_model_capabilities_update,
            provider_copy_api_key_to_clipboard => crate::commands::providers::provider_copy_api_key_to_clipboard,
            base_url_ping_ms => crate::commands::providers::base_url_ping_ms,
            provider_test_availability => crate::commands::provider_availability::provider_test_availability,
            provider_availability_timelines_get => crate::commands::provider_availability::provider_availability_timelines_get,
            // ── IQ tests ──
            iq_test_cases_list => crate::commands::iq_test::iq_test_cases_list,
            iq_test_case_upsert => crate::commands::iq_test::iq_test_case_upsert,
            iq_test_case_delete => crate::commands::iq_test::iq_test_case_delete,
            iq_test_case_set_reference => crate::commands::iq_test::iq_test_case_set_reference,
            iq_global_settings_get => crate::commands::iq_test::iq_global_settings_get,
            iq_global_settings_set => crate::commands::iq_test::iq_global_settings_set,
            provider_iq_config_get => crate::commands::iq_test::provider_iq_config_get,
            provider_iq_config_set => crate::commands::iq_test::provider_iq_config_set,
            provider_iq_run_now => crate::commands::iq_test::provider_iq_run_now,
            iq_active_runs_snapshot => crate::commands::iq_test::iq_active_runs_snapshot,
            provider_iq_timelines_get => crate::commands::iq_test::provider_iq_timelines_get,
            provider_iq_runs_list => crate::commands::iq_test::provider_iq_runs_list,
            iq_runs_list_all => crate::commands::iq_test::iq_runs_list_all,
            provider_iq_run_detail_get => crate::commands::iq_test::provider_iq_run_detail_get,
            provider_iq_artifacts_list => crate::commands::iq_test::provider_iq_artifacts_list,
            iq_artifacts_list_all => crate::commands::iq_test::iq_artifacts_list_all,
            provider_iq_quarantine_clear => crate::commands::iq_test::provider_iq_quarantine_clear,
            provider_iq_artifact_preview_url_get => crate::commands::iq_test::provider_iq_artifact_preview_url_get,
            iq_test_capture_submit => crate::commands::iq_test::iq_test_capture_submit,
            provider_iq_run_retest => crate::commands::iq_test::provider_iq_run_retest,
            provider_iq_run_set_protected => crate::commands::iq_test::provider_iq_run_set_protected,
            provider_iq_artifact_set_protected => crate::commands::iq_test::provider_iq_artifact_set_protected,
            provider_iq_usage_summary_get => crate::commands::iq_test::provider_iq_usage_summary_get,
            iq_fingerprint_bank_status_get => crate::commands::iq_test::iq_fingerprint_bank_status_get,
            iq_fingerprint_bank_sync => crate::commands::iq_test::iq_fingerprint_bank_sync,
            provider_iq_fingerprint_run => crate::commands::iq_test::provider_iq_fingerprint_run,
            provider_iq_fingerprint_runs_list => crate::commands::iq_test::provider_iq_fingerprint_runs_list,
            provider_iq_fingerprint_run_set_protected => crate::commands::iq_test::provider_iq_fingerprint_run_set_protected,
            provider_oauth_start_flow => crate::commands::providers::provider_oauth_start_flow,
            provider_oauth_start_device_flow => crate::commands::providers::provider_oauth_start_device_flow,
            provider_oauth_poll_device_flow => crate::commands::providers::provider_oauth_poll_device_flow,
            provider_oauth_cancel_device_flow => crate::commands::providers::provider_oauth_cancel_device_flow,
            provider_oauth_refresh => crate::commands::providers::provider_oauth_refresh,
            provider_oauth_disconnect => crate::commands::providers::provider_oauth_disconnect,
            provider_oauth_status => crate::commands::providers::provider_oauth_status,
            provider_oauth_fetch_limits => crate::commands::providers::provider_oauth_fetch_limits,
            provider_oauth_get_cached_limits => crate::commands::providers::provider_oauth_get_cached_limits,
            provider_account_usage_fetch => crate::commands::providers::provider_account_usage_fetch,
            provider_account_usage_test_custom_script => crate::commands::providers::provider_account_usage_test_custom_script,
            provider_oauth_reset_codex_quota => crate::commands::providers::provider_oauth_reset_codex_quota,
            provider_share_copy_to_clipboard => crate::commands::providers::provider_share_copy_to_clipboard,
            provider_share_save_to_file => crate::commands::providers::provider_share_save_to_file,
            provider_share_import_preview_from_file => crate::commands::providers::provider_share_import_preview_from_file,
            provider_share_import_preview_from_content => crate::commands::providers::provider_share_import_preview_from_content,
            provider_share_import_confirm => crate::commands::providers::provider_share_import_confirm,
            provider_share_import_preview_discard => crate::commands::providers::provider_share_import_preview_discard,
            // ── sort_modes ──
            sort_modes_list => crate::commands::sort_modes::sort_modes_list,
            sort_mode_create => crate::commands::sort_modes::sort_mode_create,
            sort_mode_rename => crate::commands::sort_modes::sort_mode_rename,
            sort_mode_delete => crate::commands::sort_modes::sort_mode_delete,
            sort_mode_active_list => crate::commands::sort_modes::sort_mode_active_list,
            sort_mode_active_set => crate::commands::sort_modes::sort_mode_active_set,
            sort_mode_providers_list => crate::commands::sort_modes::sort_mode_providers_list,
            sort_mode_providers_set_order => crate::commands::sort_modes::sort_mode_providers_set_order,
            sort_mode_provider_set_enabled => crate::commands::sort_modes::sort_mode_provider_set_enabled,
            sort_mode_provider_set_session_reuse_priority => crate::commands::sort_modes::sort_mode_provider_set_session_reuse_priority,
            provider_model_routing_policy_get => crate::commands::sort_modes::provider_model_routing_policy_get,
            provider_model_routing_policy_save => crate::commands::sort_modes::provider_model_routing_policy_save,
            routing_provider_candidates_list => crate::commands::sort_modes::routing_provider_candidates_list,
            // ── model_prices ──
            model_prices_list => crate::commands::model_prices::model_prices_list,
            model_prices_sync_basellm => crate::commands::model_prices::model_prices_sync_basellm,
            model_price_aliases_get => crate::commands::model_prices::model_price_aliases_get,
            model_price_aliases_set => crate::commands::model_prices::model_price_aliases_set,
            model_price_rules_get => crate::commands::model_prices::model_price_rules_get,
            model_price_rules_set => crate::commands::model_prices::model_price_rules_set,
            model_price_reference_get => crate::commands::model_prices::model_price_reference_get,
            // ── request_logs ──
            request_logs_list_all => crate::commands::request_logs::request_logs_list_all,
            request_logs_page_all => crate::commands::request_logs::request_logs_page_all,
            request_logs_snapshot_page_all => crate::commands::request_logs::request_logs_snapshot_page_all,
            request_logs_list_after_id_all => crate::commands::request_logs::request_logs_list_after_id_all,
            request_log_get => crate::commands::request_logs::request_log_get,
            request_log_get_by_trace_id => crate::commands::request_logs::request_log_get_by_trace_id,
            request_attempt_logs_by_trace_id => crate::commands::request_logs::request_attempt_logs_by_trace_id,
            active_request_logs_snapshot => crate::commands::request_logs::active_request_logs_snapshot,
            // ── data_management ──
            db_disk_usage_get => crate::commands::data_management::db_disk_usage_get,
            db_compact => crate::commands::data_management::db_compact,
            request_logs_clear_all => crate::commands::data_management::request_logs_clear_all,
            app_data_reset => crate::commands::data_management::app_data_reset,
            // ── usage ──
            usage_summary => crate::commands::usage::usage_summary,
            usage_summary_v2 => crate::commands::usage::usage_summary_v2,
            usage_availability_timeline_v1 => crate::commands::usage::usage_availability_timeline_v1,
            usage_leaderboard_v2 => crate::commands::usage::usage_leaderboard_v2,
            usage_leaderboard_csv_export => crate::commands::usage::usage_leaderboard_csv_export,
            usage_hourly_series => crate::commands::usage::usage_hourly_series,
            usage_day_detail_v1 => crate::commands::usage::usage_day_detail_v1,
            usage_provider_cache_rate_trend_v1 => crate::commands::usage::usage_provider_cache_rate_trend_v1,
            usage_provider_metric_trend_v1 => crate::commands::usage::usage_provider_metric_trend_v1,
            // ── provider_limit_usage ──
            provider_limit_usage_v1 => crate::commands::provider_limit_usage::provider_limit_usage_v1,
            provider_limit_reset => crate::commands::provider_limit_usage::provider_limit_reset,
        }
    }};
}

pub(crate) fn register_runtime_commands(
    builder: tauri::Builder<tauri::Wry>,
) -> tauri::Builder<tauri::Wry> {
    macro_rules! build_runtime_handler {
        ($($name:ident => $path:path),+ $(,)?) => {
            let runtime_handler: Box<
                dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync,
            > = Box::new(tauri::generate_handler![
                $($name,)*
                desktop_updater_download_and_install,
            ]);
            builder.invoke_handler(move |invoke: tauri::ipc::Invoke<tauri::Wry>| {
                let allowed = {
                    let app = invoke.message.webview_ref().app_handle();
                    crate::app::maintenance::invoke_allowed_during_maintenance(
                        app,
                        invoke.message.command(),
                    )
                };
                if !allowed {
                    invoke.resolver.reject(
                        "APP_MAINTENANCE_REQUIRED: 应用正在维护中，只能重试数据清理或退出",
                    );
                    return true;
                }
                runtime_handler(invoke)
            })
        };
    }

    generated_command_registry!(build_runtime_handler)
}

pub(crate) fn export_typescript_bindings(output_path: &str) -> Result<(), String> {
    macro_rules! collect_exported_commands {
        ($($name:ident => $path:path),+ $(,)?) => {
            tauri_specta::Builder::<tauri::Wry>::new().commands(
                tauri_specta::collect_commands![$($name,)*]
            )
        };
    }

    // Gateway and IQ-test event payload types are registered on the
    // export builder only; runtime emit paths are untouched (no tauri_specta
    // Event mechanism, event names stay guarded by constants + contract tests).
    let builder = generated_command_registry!(collect_exported_commands)
        .typ::<crate::gateway::events::GatewayRequestEvent>()
        .typ::<crate::gateway::events::GatewayRequestStartEvent>()
        .typ::<crate::gateway::events::GatewayRequestSignalEvent>()
        .typ::<crate::gateway::events::GatewayAttemptEvent>()
        .typ::<crate::gateway::events::GatewayLogEvent>()
        .typ::<crate::gateway::events::GatewayCircuitEvent>()
        .typ::<crate::domain::iq_test::types::IqVisualCaptureRequestEvent>()
        .typ::<crate::domain::iq_test::types::IqTestUpdatedEvent>()
        .typ::<crate::domain::iq_test::types::IqRunProgressEvent>();

    builder
        .export(
            specta_typescript::Typescript::default()
                .header(
                    "/* eslint-disable */\n// @ts-nocheck\n// NOTE: Generated IPC contract for settings, config migration, desktop, app and data management, gateway, IQ-test, request-log, provider, sort-mode, provider-limit, usage, model-price, and notice command families.",
                )
                .bigint(specta_typescript::BigIntExportBehavior::Number),
            output_path,
        )
        .map_err(|error| format!("failed to export specta TypeScript bindings: {error}"))?;

    let source = std::fs::read_to_string(output_path)
        .map_err(|error| format!("failed to read generated TypeScript bindings: {error}"))?;
    // "protected" is legal as an IPC key but reserved as a JS parameter.
    let normalized = source
        .replace("error: e  as any", "error: e as any")
        .replace("protected: boolean", "isProtected: boolean")
        .replace(", protected }", ", protected: isProtected }");
    if normalized != source {
        std::fs::write(output_path, normalized).map_err(|error| {
            format!("failed to normalize generated TypeScript bindings: {error}")
        })?;
    }

    Ok(())
}

#[cfg(test)]
fn generated_command_names() -> &'static [&'static str] {
    macro_rules! collect_names {
        ($($name:ident => $path:path),+ $(,)?) => {
            &[$(stringify!($name),)*]
        };
    }

    generated_command_registry!(collect_names)
}

#[cfg(test)]
mod tests {
    use super::{
        generated_command_names, HANDWRITTEN_RUNTIME_ONLY_COMMANDS, HANDWRITTEN_RUNTIME_ONLY_REASON,
    };

    #[test]
    fn keeps_updater_install_as_the_only_runtime_only_command() {
        assert_eq!(
            HANDWRITTEN_RUNTIME_ONLY_COMMANDS,
            &["desktop_updater_download_and_install"]
        );
        assert!(
            HANDWRITTEN_RUNTIME_ONLY_REASON.contains("Channel callback"),
            "handwritten updater exception reason should stay explicit"
        );
        assert!(
            !generated_command_names().contains(&HANDWRITTEN_RUNTIME_ONLY_COMMANDS[0]),
            "runtime-only command must stay outside Specta-generated bindings"
        );
    }

    #[test]
    fn includes_request_logs_page_all_in_generated_command_registry() {
        assert!(
            generated_command_names().contains(&"request_logs_page_all"),
            "request_logs_page_all should stay in the shared generated command registry"
        );
    }

    #[test]
    fn includes_usage_availability_timeline_in_generated_command_registry() {
        assert!(
            generated_command_names().contains(&"usage_availability_timeline_v1"),
            "usage availability should stay in the shared generated command registry"
        );
    }

    #[test]
    fn includes_provider_metric_trend_in_generated_command_registry() {
        assert!(
            generated_command_names().contains(&"usage_provider_metric_trend_v1"),
            "provider metric trend should stay in the shared generated command registry"
        );
    }

    #[test]
    fn includes_tray_provider_mini_commands_in_generated_command_registry() {
        for command in [
            "tray_provider_mini_snapshot_get",
            "tray_provider_mini_window_hover_set",
        ] {
            assert!(
                generated_command_names().contains(&command),
                "{command} should stay in the generated command registry"
            );
        }
    }

    #[test]
    fn includes_iq_test_commands_in_generated_command_registry() {
        for command in [
            "iq_test_cases_list",
            "iq_test_case_upsert",
            "iq_test_case_delete",
            "iq_test_case_set_reference",
            "iq_global_settings_get",
            "iq_global_settings_set",
            "provider_iq_config_get",
            "provider_iq_config_set",
            "provider_iq_run_now",
            "iq_active_runs_snapshot",
            "provider_iq_timelines_get",
            "provider_iq_runs_list",
            "provider_iq_run_detail_get",
            "provider_iq_artifacts_list",
            "provider_iq_quarantine_clear",
            "provider_iq_artifact_preview_url_get",
            "iq_test_capture_submit",
            "provider_iq_run_retest",
            "provider_iq_run_set_protected",
            "provider_iq_artifact_set_protected",
            "provider_iq_usage_summary_get",
            "iq_fingerprint_bank_status_get",
            "iq_fingerprint_bank_sync",
            "provider_iq_fingerprint_run",
            "provider_iq_fingerprint_runs_list",
            "provider_iq_fingerprint_run_set_protected",
        ] {
            assert!(
                generated_command_names().contains(&command),
                "{command} missing from generated command registry"
            );
        }
    }
}
