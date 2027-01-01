//! Usage: Public test helpers for integration tests.

use std::path::PathBuf;

pub use crate::gateway::request_telemetry_test_router;

#[cfg(test)]
use crate::shared::mutex_ext::MutexExt;
#[cfg(test)]
use std::{
    ffi::OsString,
    sync::{Mutex, MutexGuard, OnceLock},
};

pub fn clear_settings_cache() {
    crate::settings::clear_cache();
}

pub fn set_settings_finalize_restore_failpoint_for_tests(enabled: bool) {
    crate::settings::set_settings_finalize_restore_failpoint_for_tests(enabled);
}

pub fn set_settings_finalize_failpoint_for_tests(enabled: bool) {
    crate::settings::set_settings_finalize_failpoint_for_tests(enabled);
}

#[cfg(test)]
pub fn test_env_lock() -> MutexGuard<'static, ()> {
    static TEST_ENV_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    TEST_ENV_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock_or_recover()
}

#[cfg(test)]
#[must_use = "keep the guard alive for the full environment override scope"]
pub(crate) struct ScopedTestEnvVar {
    key: &'static str,
    previous: Option<OsString>,
}

#[cfg(test)]
impl ScopedTestEnvVar {
    pub(crate) fn set(key: &'static str, value: impl Into<OsString>) -> Self {
        let guard = Self {
            key,
            previous: std::env::var_os(key),
        };
        std::env::set_var(key, value.into());
        guard
    }

    pub(crate) fn remove(key: &'static str) -> Self {
        let guard = Self {
            key,
            previous: std::env::var_os(key),
        };
        std::env::remove_var(key);
        guard
    }
}

#[cfg(test)]
impl Drop for ScopedTestEnvVar {
    fn drop(&mut self) {
        match self.previous.take() {
            Some(value) => std::env::set_var(self.key, value),
            None => std::env::remove_var(self.key),
        }
    }
}

fn serialize_json(
    value: impl serde::Serialize,
) -> crate::shared::error::AppResult<serde_json::Value> {
    Ok(serde_json::to_value(value)
        .map_err(|e| format!("SYSTEM_ERROR: failed to serialize json: {e}"))?)
}

#[derive(Debug, Clone)]
pub struct ProviderUpsertJsonInput {
    pub provider_id: Option<i64>,
    pub cli_key: String,
    pub name: String,
    pub base_urls: Vec<String>,
    pub base_url_mode: String,
    pub api_key: Option<String>,
    pub enabled: bool,
    pub cost_multiplier: f64,
    pub priority: Option<i64>,
    pub claude_models: Option<serde_json::Value>,
    pub limit_5h_usd: Option<f64>,
    pub limit_daily_usd: Option<f64>,
    pub daily_reset_mode: Option<String>,
    pub daily_reset_time: Option<String>,
    pub limit_weekly_usd: Option<f64>,
    pub limit_monthly_usd: Option<f64>,
    pub limit_total_usd: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct ProviderUpsertBridgeJsonInput {
    pub base: ProviderUpsertJsonInput,
    pub source_provider_id: Option<i64>,
    pub bridge_type: Option<String>,
}

fn parse_provider_base_url_mode(
    input: &str,
) -> crate::shared::error::AppResult<crate::providers::ProviderBaseUrlMode> {
    match input.trim() {
        "order" => Ok(crate::providers::ProviderBaseUrlMode::Order),
        "ping" => Ok(crate::providers::ProviderBaseUrlMode::Ping),
        _ => Err("SEC_INVALID_INPUT: base_url_mode must be 'order' or 'ping'"
            .to_string()
            .into()),
    }
}

fn parse_daily_reset_mode(
    input: Option<String>,
) -> crate::shared::error::AppResult<Option<crate::providers::DailyResetMode>> {
    match input
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        None => Ok(None),
        Some("fixed") => Ok(Some(crate::providers::DailyResetMode::Fixed)),
        Some("rolling") => Ok(Some(crate::providers::DailyResetMode::Rolling)),
        Some(_) => Err(
            "SEC_INVALID_INPUT: daily_reset_mode must be 'fixed' or 'rolling'"
                .to_string()
                .into(),
        ),
    }
}

pub fn app_data_dir<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<PathBuf> {
    crate::infra::app_paths::app_data_dir(app)
}

pub fn db_path<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<PathBuf> {
    crate::infra::db::db_path(app)
}

pub fn init_db<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<()> {
    crate::infra::db::init(app).map(|_| ())
}

pub fn app_data_reset_register<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<bool> {
    let data_dir = crate::infra::app_paths::app_data_dir(app)?;
    crate::app::maintenance::write_reset_marker_at(&data_dir)
}

pub fn app_data_reset_apply_pending<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<bool> {
    let data_dir = crate::infra::app_paths::app_data_dir(app)?;
    let db_path = crate::infra::db::db_path(app)?;
    crate::app::maintenance::consume_reset_marker_at(&data_dir, &db_path)
}

pub fn app_data_reset_marker_path<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<PathBuf> {
    Ok(crate::app::maintenance::marker_path_for_data_dir(
        &crate::infra::app_paths::app_data_dir(app)?,
    ))
}

pub fn providers_list_by_cli_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli_key: &str,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let providers = crate::providers::list_by_cli(&db, cli_key)?;
    serialize_json(providers)
}

#[allow(clippy::too_many_arguments)]
pub fn provider_upsert_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    input: ProviderUpsertJsonInput,
) -> crate::shared::error::AppResult<serde_json::Value> {
    provider_upsert_bridge_json(
        app,
        ProviderUpsertBridgeJsonInput {
            base: input,
            source_provider_id: None,
            bridge_type: None,
        },
    )
}

#[allow(clippy::too_many_arguments)]
pub fn provider_upsert_bridge_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    input: ProviderUpsertBridgeJsonInput,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let ProviderUpsertBridgeJsonInput {
        base,
        source_provider_id,
        bridge_type,
    } = input;
    let ProviderUpsertJsonInput {
        provider_id,
        cli_key,
        name,
        base_urls,
        base_url_mode,
        api_key,
        enabled,
        cost_multiplier,
        priority,
        claude_models,
        limit_5h_usd,
        limit_daily_usd,
        daily_reset_mode,
        daily_reset_time,
        limit_weekly_usd,
        limit_monthly_usd,
        limit_total_usd,
    } = base;
    let claude_models = match claude_models {
        None => None,
        Some(value) => Some(
            serde_json::from_value::<crate::providers::ClaudeModels>(value)
                .map_err(|e| format!("SEC_INVALID_INPUT: invalid claude_models json: {e}"))?,
        ),
    };

    let provider = crate::providers::upsert(
        &db,
        crate::providers::ProviderUpsertParams {
            proxy_mode: None,
            proxy_preset_uuid: None,
            upstream_http_protocol: None,
            upstream_request_compression: None,
            custom_headers: None,
            provider_id,
            cli_key,
            name,
            base_urls,
            base_url_mode: parse_provider_base_url_mode(&base_url_mode)?,
            auth_mode: None,
            api_key,
            enabled,
            cost_multiplier,
            priority,
            claude_models,
            availability_test_model: None,
            availability_probe_enabled: false,
            availability_probe_interval_minutes: 10,
            limit_5h_usd,
            limit_daily_usd,
            daily_reset_mode: parse_daily_reset_mode(daily_reset_mode)?,
            daily_reset_time,
            limit_weekly_usd,
            limit_monthly_usd,
            limit_total_usd,
            tags: None,
            note: None,
            source_provider_id,
            bridge_type,
            stream_idle_timeout_seconds: None,
            extension_values: None,
            account_usage_credentials_patch: None,
            account_usage_credentials_copy_from_provider_id: None,
            model_mapping: None,
            upstream_retry_policy_override: None,
            upstream_retry_policy_override_specified: false,
            model_routing_policy_override: None,
            model_routing_policy_override_specified: false,
            oauth_min_remaining_percent: None,
            oauth_min_remaining_percent_specified: false,
            oauth_use_credits: None,
        },
    )?;
    serialize_json(provider)
}

pub fn provider_set_enabled_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    provider_id: i64,
    enabled: bool,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let provider = crate::providers::set_enabled(&db, provider_id, enabled)?;
    serialize_json(provider)
}

pub fn provider_delete<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    provider_id: i64,
) -> crate::shared::error::AppResult<bool> {
    let db = crate::infra::db::init(app)?;
    crate::providers::delete(&db, provider_id, false)?;
    Ok(true)
}

pub fn providers_reorder_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli_key: &str,
    ordered_provider_ids: Vec<i64>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let providers = crate::providers::reorder(&db, cli_key, ordered_provider_ids)?;
    serialize_json(providers)
}

pub fn gateway_check_port_available_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    port: u16,
) -> crate::shared::error::AppResult<bool> {
    tauri::async_runtime::block_on(crate::app::gateway_service::check_port_available(
        app.clone(),
        port,
    ))
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/// Read application settings and return as JSON Value.
///
/// Use the real settings entrypoint so migrations, sanitization, and the in-memory
/// cache behave the same way as production code.
pub fn settings_get_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let settings = crate::settings::read(app)?;
    serialize_json(settings)
}

/// Update application settings from a JSON Value and return the persisted result.
///
/// Use the real write helper so tests observe the same sanitization and cache updates
/// as production code.
pub fn settings_set_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    update: serde_json::Value,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let settings: crate::settings::AppSettings = serde_json::from_value(update)
        .map_err(|e| format!("SEC_INVALID_INPUT: invalid settings json: {e}"))?;
    let persisted = crate::settings::write(app, &settings)?;
    serialize_json(persisted)
}

/// Update application settings through the real `settings_set` production path.
pub fn settings_set_via_command_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    update: serde_json::Value,
) -> crate::shared::error::AppResult<serde_json::Value> {
    use crate::commands::settings::SettingsUpdate;

    let update: SettingsUpdate = serde_json::from_value(update)
        .map_err(|e| format!("SEC_INVALID_INPUT: invalid settings command payload: {e}"))?;
    let db_state = crate::app::app_state::DbInitState::default();
    let result = tauri::async_runtime::block_on(
        crate::app::settings_service::settings_set_impl_generic(app.clone(), update, false, None),
    )
    .map_err(crate::shared::error::AppError::from)?;
    let _ = db_state;
    serialize_json(result)
}

pub fn initialize_proxy_runtime_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let settings = crate::settings::read(app)?;
    let db = crate::infra::db::init(app)?;
    crate::gateway::http_client::sync_proxy_runtime_on_startup(&db, &settings)?;
    serialize_json(crate::gateway::http_client::runtime_proxy_config()?)
}

pub fn proxy_preset_upsert_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    input: serde_json::Value,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let input = serde_json::from_value(input)
        .map_err(|_| "SEC_INVALID_INPUT: invalid proxy preset input")?;
    serialize_json(crate::domain::proxy_presets::upsert_preset(&db, input)?)
}

pub fn proxy_preset_duplicate_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    uuid: &str,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    serialize_json(crate::domain::proxy_presets::duplicate_preset(&db, uuid)?)
}

pub fn proxy_preset_delete_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    uuid: &str,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    serialize_json(crate::domain::proxy_presets::delete_preset(&db, uuid)?)
}

pub fn proxy_routing_defaults_set_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    input: serde_json::Value,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let input = serde_json::from_value(input)
        .map_err(|_| "SEC_INVALID_INPUT: invalid proxy routing input")?;
    serialize_json(crate::domain::proxy_presets::set_routing_defaults(
        &db, input,
    )?)
}

// ---------------------------------------------------------------------------
// Sort Modes
// ---------------------------------------------------------------------------

pub fn sort_modes_list_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let modes = crate::sort_modes::list_modes(&db)?;
    serialize_json(modes)
}

pub fn sort_mode_create_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    name: &str,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let mode = crate::sort_modes::create_mode(&db, name)?;
    serialize_json(mode)
}

pub fn sort_mode_rename_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    mode_id: i64,
    name: &str,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let mode = crate::sort_modes::rename_mode(&db, mode_id, name)?;
    serialize_json(mode)
}

pub fn sort_mode_delete<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    mode_id: i64,
) -> crate::shared::error::AppResult<bool> {
    let db = crate::infra::db::init(app)?;
    crate::sort_modes::delete_mode(&db, mode_id)?;
    Ok(true)
}

pub fn provider_default_route_set_order<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli_key: &str,
    ordered_provider_ids: Vec<i64>,
) -> crate::shared::error::AppResult<()> {
    let db = crate::infra::db::init(app)?;
    crate::providers::default_route_set_order(&db, cli_key, ordered_provider_ids)?;
    Ok(())
}

pub fn sort_mode_active_set_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli_key: &str,
    mode_id: Option<i64>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let row = crate::sort_modes::set_active(&db, cli_key, mode_id)?;
    serialize_json(row)
}

pub fn sort_mode_providers_set_order_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    mode_id: i64,
    cli_key: &str,
    ordered_provider_ids: Vec<i64>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let rows =
        crate::sort_modes::set_mode_providers_order(&db, mode_id, cli_key, ordered_provider_ids)?;
    serialize_json(rows)
}

// ---------------------------------------------------------------------------
// Data Management
// ---------------------------------------------------------------------------

pub fn db_disk_usage_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let usage = crate::data_management::db_disk_usage_get(app, &db)?;
    serialize_json(usage)
}

pub fn request_logs_clear_all_json<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> crate::shared::error::AppResult<serde_json::Value> {
    let db = crate::infra::db::init(app)?;
    let result = crate::data_management::request_logs_clear_all(&db)?;
    serialize_json(result)
}
