//! Usage: Config export/import for machine migration.

mod export;
mod import;
mod provider_local_state;
mod rollback;

#[cfg(test)]
mod tests;

use crate::domain::proxy_presets::{self, AppSelfProxyMode, ProviderProxyMode};
use crate::gateway::http_client;
use crate::resident;
use crate::shared::error::{db_err, AppResult};
use crate::{db, settings};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub const CONFIG_BUNDLE_SCHEMA_VERSION: u32 = 6;
pub const CONFIG_BUNDLE_SCHEMA_VERSION_V1: u32 = 1;
pub const CONFIG_BUNDLE_SCHEMA_VERSION_V2: u32 = 2;
pub const CONFIG_BUNDLE_SCHEMA_VERSION_V3: u32 = 3;
pub const CONFIG_BUNDLE_SCHEMA_VERSION_V4: u32 = 4;
pub const CONFIG_BUNDLE_SCHEMA_VERSION_V5: u32 = 5;
pub(crate) const CONFIG_BUNDLE_ACCOUNT_USAGE_SNAPSHOT_MIN_VERSION: u32 = 3;
pub(crate) const CONFIG_BUNDLE_PROVIDER_UUID_MIN_VERSION: u32 = 4;
pub(crate) const CONFIG_BUNDLE_SORT_MODE_UUID_MIN_VERSION: u32 = 5;
pub(crate) const CONFIG_BUNDLE_PROXY_PRESETS_MIN_VERSION: u32 = 6;
/// Shared encoded budget for config export serialization and import file reads.
pub(crate) const CONFIG_BUNDLE_ENCODED_MAX_BYTES: usize = 64 * 1024 * 1024;
const LOCAL_SETTINGS_KEYS: [&str; 2] = ["image_gen_storage_dir", "image_gen_storage_roots"];
const LEGACY_PROXY_SETTINGS_KEYS: [&str; 4] = [
    "upstream_proxy_enabled",
    "upstream_proxy_url",
    "upstream_proxy_username",
    "upstream_proxy_password",
];

fn default_empty_json_object() -> String {
    "{}".to_string()
}

fn default_oauth_refresh_lead_seconds() -> i64 {
    3600
}

#[derive(Serialize, Deserialize, specta::Type)]
pub struct ConfigBundle {
    pub schema_version: u32,
    pub exported_at: String,
    pub app_version: String,
    pub settings: String,
    pub providers: Vec<ProviderExport>,
    pub sort_modes: Vec<SortModeExport>,
    pub sort_mode_active: HashMap<String, String>,
    #[serde(default)]
    pub proxy_presets: Vec<proxy_presets::ProxyPresetExport>,
    #[serde(default)]
    pub proxy_routing_defaults: Option<proxy_presets::ProxyRoutingDefaultsExport>,
}

#[derive(Serialize, Deserialize, specta::Type)]
pub struct ProviderExport {
    #[serde(default)]
    pub proxy_mode: Option<ProviderProxyMode>,
    #[serde(default)]
    pub proxy_preset_uuid: Option<String>,
    #[serde(default)]
    pub upstream_http_protocol: crate::providers::ProviderHttpProtocol,
    #[serde(default)]
    pub upstream_request_compression: crate::providers::ProviderRequestCompression,
    #[serde(default)]
    pub oauth_min_remaining_percent: Option<f64>,
    #[serde(default)]
    pub oauth_use_credits: bool,
    #[serde(default)]
    pub custom_headers: Vec<crate::providers::ProviderCustomHeader>,
    pub id: Option<i64>,
    #[serde(default)]
    pub provider_uuid: Option<String>,
    pub cli_key: String,
    pub name: String,
    pub base_urls: Vec<String>,
    pub base_url_mode: String,
    pub api_key_plaintext: String,
    pub auth_mode: String,
    pub oauth_provider_type: Option<String>,
    pub oauth_access_token: Option<String>,
    pub oauth_refresh_token: Option<String>,
    #[serde(default)]
    pub oauth_id_token: Option<String>,
    pub oauth_token_expiry: Option<i64>,
    pub oauth_scopes: Option<String>,
    pub oauth_token_uri: Option<String>,
    pub oauth_client_id: Option<String>,
    pub oauth_client_secret: Option<String>,
    pub oauth_email: Option<String>,
    #[serde(default = "default_oauth_refresh_lead_seconds")]
    pub oauth_refresh_lead_seconds: i64,
    #[serde(default)]
    pub oauth_last_refreshed_at: Option<i64>,
    #[serde(default)]
    pub oauth_last_error: Option<String>,
    pub claude_models_json: String,
    #[serde(default = "default_empty_json_object")]
    pub supported_models_json: String,
    #[serde(default = "default_empty_json_object")]
    pub model_mapping_json: String,
    pub enabled: bool,
    pub priority: i64,
    pub cost_multiplier: f64,
    pub limit_5h_usd: Option<f64>,
    pub limit_daily_usd: Option<f64>,
    pub limit_weekly_usd: Option<f64>,
    pub limit_monthly_usd: Option<f64>,
    pub limit_total_usd: Option<f64>,
    pub daily_reset_mode: String,
    pub daily_reset_time: String,
    pub tags_json: String,
    pub note: String,
    pub source_provider_id: Option<i64>,
    pub source_provider_cli_key: Option<String>,
    #[serde(default)]
    pub source_provider_uuid: Option<String>,
    pub bridge_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_routing_policy_override: Option<settings::ModelRoutingPolicy>,
    #[serde(default)]
    pub account_usage_config: Option<serde_json::Value>,
    #[serde(default)]
    pub account_usage_credentials: Option<ProviderAccountUsageCredentialsExport>,
}

#[derive(Serialize, Deserialize, specta::Type)]
pub struct ProviderAccountUsageCredentialsExport {
    pub newapi_user_id: Option<String>,
    pub newapi_access_token_plaintext: Option<String>,
}

#[derive(Serialize, Deserialize, specta::Type)]
pub struct SortModeExport {
    #[serde(default)]
    pub mode_uuid: Option<String>,
    pub name: String,
    pub is_default: bool,
    pub providers: Vec<SortModeProviderExport>,
}

#[derive(Serialize, Deserialize, specta::Type)]
pub struct SortModeProviderExport {
    pub cli_key: String,
    #[serde(default)]
    pub provider_uuid: Option<String>,
    pub provider_cli_key: String,
    pub sort_order: i64,
    pub enabled: bool,
    #[serde(default)]
    pub session_reuse_priority: i64,
    #[serde(
        default,
        deserialize_with = "deserialize_optional_cross_policy_fail_open",
        skip_serializing_if = "Option::is_none"
    )]
    pub cross_provider_model_routing_policy: Option<settings::CrossProviderModelRoutingPolicy>,
}

fn deserialize_optional_cross_policy_fail_open<'de, D>(
    deserializer: D,
) -> Result<Option<settings::CrossProviderModelRoutingPolicy>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let Some(value) = Option::<serde_json::Value>::deserialize(deserializer)? else {
        return Ok(None);
    };
    let Some(object) = value.as_object() else {
        return Ok(None);
    };
    let enabled = object
        .get("enabled")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let rules = object
        .get("rules")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|rule| serde_json::from_value(rule.clone()).ok())
        .collect();
    Ok(Some(settings::CrossProviderModelRoutingPolicy {
        enabled,
        rules,
    }))
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct ConfigImportResult {
    pub providers_imported: u32,
    pub sort_modes_imported: u32,
}

// --- Shared helpers used by multiple submodules ---

fn bool_to_int(value: bool) -> i64 {
    if value {
        1
    } else {
        0
    }
}

fn normalize_oauth_refresh_lead_seconds(value: i64) -> i64 {
    if value > 0 {
        value
    } else {
        default_oauth_refresh_lead_seconds()
    }
}

fn validate_bundle_schema_version(schema_version: u32) -> AppResult<()> {
    if !matches!(
        schema_version,
        CONFIG_BUNDLE_SCHEMA_VERSION_V1
            | CONFIG_BUNDLE_SCHEMA_VERSION_V2
            | CONFIG_BUNDLE_SCHEMA_VERSION_V3
            | CONFIG_BUNDLE_SCHEMA_VERSION_V4
            | CONFIG_BUNDLE_SCHEMA_VERSION_V5
            | CONFIG_BUNDLE_SCHEMA_VERSION
    ) {
        return Err(format!(
            "SEC_INVALID_INPUT: unsupported config bundle schema_version={}, expected one of [{}, {}, {}, {}, {}, {}]",
            schema_version,
            CONFIG_BUNDLE_SCHEMA_VERSION_V1,
            CONFIG_BUNDLE_SCHEMA_VERSION_V2,
            CONFIG_BUNDLE_SCHEMA_VERSION_V3,
            CONFIG_BUNDLE_SCHEMA_VERSION_V4,
            CONFIG_BUNDLE_SCHEMA_VERSION_V5,
            CONFIG_BUNDLE_SCHEMA_VERSION
        )
        .into());
    }
    Ok(())
}

fn prepare_provider_identities(
    schema_version: u32,
    providers: &mut [ProviderExport],
) -> AppResult<()> {
    if schema_version < CONFIG_BUNDLE_PROVIDER_UUID_MIN_VERSION {
        for provider in providers {
            provider.provider_uuid = Some(crate::shared::uuid::new_uuid_v4());
            provider.source_provider_uuid = None;
        }
        return Ok(());
    }

    let mut provider_uuids = HashSet::with_capacity(providers.len());
    for provider in providers.iter() {
        let provider_uuid = provider.provider_uuid.as_deref().ok_or_else(|| {
            crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v4 provider is missing provider_uuid",
            )
        })?;
        if !crate::shared::uuid::is_canonical_uuid_v4(provider_uuid) {
            return Err(crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v4 provider_uuid must be a canonical UUIDv4",
            ));
        }
        if !provider_uuids.insert(provider_uuid.to_string()) {
            return Err(crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v4 contains duplicate provider_uuid values",
            ));
        }
    }

    for provider in providers.iter() {
        let provider_uuid = provider.provider_uuid.as_deref().expect("validated UUID");
        let source_provider_uuid = provider.source_provider_uuid.as_deref();
        if provider.source_provider_id.is_some() && source_provider_uuid.is_none() {
            return Err(crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v4 bridge provider is missing source_provider_uuid",
            ));
        }
        let Some(source_provider_uuid) = source_provider_uuid else {
            continue;
        };
        if !crate::shared::uuid::is_canonical_uuid_v4(source_provider_uuid)
            || !provider_uuids.contains(source_provider_uuid)
            || source_provider_uuid == provider_uuid
        {
            return Err(crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v4 contains an invalid source_provider_uuid reference",
            ));
        }
        if provider.bridge_type.is_none() {
            return Err(crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v4 source_provider_uuid requires bridge_type",
            ));
        }
    }
    Ok(())
}

fn prepare_sort_mode_identities(
    schema_version: u32,
    providers: &[ProviderExport],
    sort_modes: &mut [SortModeExport],
    sort_mode_active: &HashMap<String, String>,
) -> AppResult<()> {
    let uses_uuid_links = schema_version >= CONFIG_BUNDLE_SORT_MODE_UUID_MIN_VERSION;
    if !uses_uuid_links {
        for mode in sort_modes.iter_mut() {
            mode.mode_uuid = Some(crate::shared::uuid::new_uuid_v4());
            for member in &mut mode.providers {
                member.provider_uuid = None;
                member.cross_provider_model_routing_policy = None;
            }
        }
    }

    let providers_by_uuid: HashMap<&str, &str> = providers
        .iter()
        .filter_map(|provider| {
            provider
                .provider_uuid
                .as_deref()
                .map(|provider_uuid| (provider_uuid, provider.cli_key.as_str()))
        })
        .collect();
    let mut mode_uuids = HashSet::with_capacity(sort_modes.len());
    let mut mode_names = HashSet::with_capacity(sort_modes.len());
    for mode in sort_modes.iter_mut() {
        let mode_uuid = mode.mode_uuid.as_deref().ok_or_else(|| {
            crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v5 sort mode is missing mode_uuid",
            )
        })?;
        let mode_name = mode.name.trim();
        if !crate::shared::uuid::is_canonical_uuid_v4(mode_uuid)
            || !mode_uuids.insert(mode_uuid.to_string())
            || mode_name.is_empty()
            || mode_name.chars().nth(32).is_some()
            || mode_name.eq_ignore_ascii_case("default")
            || mode_name == "默认"
            || !mode_names.insert(mode_name.to_string())
        {
            return Err(crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle v5 contains an invalid or duplicate sort mode identity",
            ));
        }
        mode.name = mode_name.to_string();

        let mut members = HashSet::with_capacity(mode.providers.len());
        for member in &mut mode.providers {
            crate::shared::cli_key::validate_cli_key(&member.cli_key)?;
            if !(0..=crate::providers::MAX_SESSION_REUSE_PRIORITY)
                .contains(&member.session_reuse_priority)
            {
                return Err(format!(
                    "SEC_INVALID_INPUT: session_reuse_priority must be between 0 and {}",
                    crate::providers::MAX_SESSION_REUSE_PRIORITY
                )
                .into());
            }
            if uses_uuid_links {
                let provider_uuid = member.provider_uuid.as_deref().ok_or_else(|| {
                    crate::shared::error::AppError::new(
                        "SEC_INVALID_INPUT",
                        "config bundle v5 sort mode member is missing provider_uuid",
                    )
                })?;
                if !crate::shared::uuid::is_canonical_uuid_v4(provider_uuid)
                    || providers_by_uuid.get(provider_uuid).copied()
                        != Some(member.cli_key.as_str())
                    || !members.insert((member.cli_key.clone(), provider_uuid.to_string()))
                {
                    return Err(crate::shared::error::AppError::new(
                        "SEC_INVALID_INPUT",
                        "config bundle v5 contains an invalid sort mode provider reference",
                    ));
                }
            }
            if let Some(policy) = member.cross_provider_model_routing_policy.as_mut() {
                settings::sanitize_cross_provider_model_routing_policy(policy);
            }
        }
    }
    for (cli_key, mode_reference) in sort_mode_active {
        crate::shared::cli_key::validate_cli_key(cli_key)?;
        let exists = if uses_uuid_links {
            mode_uuids.contains(mode_reference)
        } else {
            mode_names.contains(mode_reference)
        };
        if !exists {
            return Err(crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "config bundle active sort mode reference is invalid",
            ));
        }
    }
    Ok(())
}

// --- Public entry points ---

pub fn config_export<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &db::Db,
) -> AppResult<ConfigBundle> {
    let app_settings = settings::read(app)?;
    let mut bundle_settings = serde_json::to_value(&app_settings)
        .map_err(|e| format!("SYSTEM_ERROR: failed to serialize settings: {e}"))?;
    let settings_fields = bundle_settings
        .as_object_mut()
        .expect("AppSettings serializes as a JSON object");
    for key in LOCAL_SETTINGS_KEYS
        .into_iter()
        .chain(LEGACY_PROXY_SETTINGS_KEYS)
    {
        settings_fields.remove(key);
    }

    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|error| db_err!("failed to start config export: {error}"))?;
    let provider_cli_key_by_id = export::load_provider_cli_key_by_id(&tx)?;
    let proxies = proxy_presets::load_proxy_config(&tx)?;

    let result = ConfigBundle {
        schema_version: CONFIG_BUNDLE_SCHEMA_VERSION,
        exported_at: export::query_exported_at(&tx)?,
        app_version: app.package_info().version.to_string(),
        settings: bundle_settings.to_string(),
        providers: export::export_providers(&tx, &provider_cli_key_by_id)?,
        sort_modes: export::export_sort_modes(&tx)?,
        sort_mode_active: export::export_sort_mode_active(&tx)?,
        proxy_presets: proxies.presets,
        proxy_routing_defaults: Some(proxies.routing),
    };
    tx.commit()
        .map_err(|error| db_err!("failed to finish config export: {error}"))?;
    Ok(result)
}

fn config_import_lock() -> &'static std::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| std::sync::Mutex::new(()))
}

#[cfg(test)]
static CONFIG_IMPORT_LOCK_ATTEMPTS: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

#[cfg(test)]
pub(crate) fn reset_config_import_lock_attempts_for_test() {
    CONFIG_IMPORT_LOCK_ATTEMPTS.store(0, std::sync::atomic::Ordering::SeqCst);
}

#[cfg(test)]
pub(crate) fn config_import_lock_attempts_for_test() -> usize {
    CONFIG_IMPORT_LOCK_ATTEMPTS.load(std::sync::atomic::Ordering::SeqCst)
}

/// Preflight validates portable data before acquiring either write lock.
pub(crate) fn prepare_config_import(bundle: ConfigBundle) -> AppResult<PreparedConfigImport> {
    let bundle_schema_version = bundle.schema_version;
    validate_bundle_schema_version(bundle_schema_version)?;
    let imports_account_usage_snapshot =
        bundle_schema_version >= CONFIG_BUNDLE_ACCOUNT_USAGE_SNAPSHOT_MIN_VERSION;

    let ConfigBundle {
        schema_version: _,
        exported_at: _,
        app_version: _,
        settings,
        mut providers,
        mut sort_modes,
        sort_mode_active,
        mut proxy_presets,
        proxy_routing_defaults,
    } = bundle;

    let imports_proxy_presets = bundle_schema_version >= CONFIG_BUNDLE_PROXY_PRESETS_MIN_VERSION;
    let proxy_routing_defaults = if imports_proxy_presets {
        Some(proxy_routing_defaults.unwrap_or_default())
    } else {
        proxy_presets.clear();
        None
    };
    if proxy_presets.len() > proxy_presets::MAX_PROXY_PRESETS {
        return Err("SEC_INVALID_INPUT: too many proxy presets in config bundle".into());
    }
    let mut proxy_names = HashSet::new();
    let mut proxy_uuids = HashSet::new();
    for preset in &mut proxy_presets {
        proxy_presets::normalize_preset(preset)?;
        if !proxy_names.insert(preset.name.to_lowercase())
            || !proxy_uuids.insert(preset.preset_uuid.clone())
        {
            return Err(
                "SEC_INVALID_INPUT: duplicate proxy preset name or UUID in config bundle".into(),
            );
        }
        let url = reqwest::Url::parse(&preset.proxy_url).expect("normalized proxy endpoint");
        http_client::validate_preset_endpoint(&url)?;
    }
    let proxy_exists = |uuid: &str| Ok(proxy_uuids.contains(uuid));
    if let Some(routing) = &proxy_routing_defaults {
        if let Some(uuid) = routing.default_upstream_proxy_uuid.as_deref() {
            proxy_presets::validate_binding(true, Some(uuid), proxy_exists)?;
        }
        proxy_presets::validate_binding(
            routing.app_self_proxy_mode == AppSelfProxyMode::Preset,
            routing.app_self_proxy_preset_uuid.as_deref(),
            proxy_exists,
        )?;
    }
    prepare_provider_identities(bundle_schema_version, &mut providers)?;
    for provider in &mut providers {
        let is_bridge = provider.source_provider_id.is_some()
            || provider.source_provider_uuid.is_some()
            || provider.bridge_type.is_some();
        if imports_proxy_presets {
            let mode = provider.proxy_mode.unwrap_or_default();
            if is_bridge
                && (mode != ProviderProxyMode::FollowDefault
                    || provider.proxy_preset_uuid.is_some())
            {
                return Err(
                    "SEC_INVALID_INPUT: bridge providers cannot configure their own proxy".into(),
                );
            }
            proxy_presets::validate_binding(
                mode == ProviderProxyMode::Preset,
                provider.proxy_preset_uuid.as_deref(),
                proxy_exists,
            )?;
        } else {
            provider.proxy_mode = None;
            provider.proxy_preset_uuid = None;
        }
        if is_bridge
            && (provider.upstream_http_protocol != crate::providers::ProviderHttpProtocol::Auto
                || provider.upstream_request_compression
                    != crate::providers::ProviderRequestCompression::None)
        {
            return Err(
                "SEC_INVALID_INPUT: bridge providers cannot configure upstream HTTP protocol or request compression"
                    .into(),
            );
        }
        crate::domain::provider_oauth_limits::validate_policy(
            provider.auth_mode == "oauth" && !is_bridge,
            crate::domain::provider_oauth_limits::policy_allows_credits(
                &provider.cli_key,
                provider.oauth_provider_type.as_deref(),
            ),
            provider.oauth_min_remaining_percent,
            provider.oauth_use_credits,
        )?;
        provider.custom_headers =
            crate::shared::provider_headers::normalize_provider_custom_headers(
                std::mem::take(&mut provider.custom_headers),
                is_bridge,
            )?;
    }
    prepare_sort_mode_identities(
        bundle_schema_version,
        &providers,
        &mut sort_modes,
        &sort_mode_active,
    )?;

    if !imports_account_usage_snapshot {
        for provider in &mut providers {
            provider.account_usage_config = None;
            provider.account_usage_credentials = None;
        }
    } else {
        for provider in &mut providers {
            if let Some(config) = provider.account_usage_config.as_mut() {
                *config = crate::domain::provider_account_usage::
                    sanitize_account_usage_extension_value_for_portable(config);
            }
        }
    }

    let mut settings_fields: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(&settings)
            .map_err(|_| "SEC_INVALID_INPUT: invalid settings bundle".to_string())?;
    for key in LOCAL_SETTINGS_KEYS {
        settings_fields.remove(key);
    }
    if imports_proxy_presets {
        for key in LEGACY_PROXY_SETTINGS_KEYS {
            settings_fields.remove(key);
        }
    }
    let mut settings_to_write: settings::AppSettings =
        serde_json::from_value(serde_json::Value::Object(settings_fields))
            .map_err(|_| "SEC_INVALID_INPUT: invalid settings bundle".to_string())?;
    settings_to_write.schema_version = settings::SCHEMA_VERSION;

    Ok(PreparedConfigImport {
        bundle_schema_version,
        settings_to_write,
        providers,
        sort_modes,
        sort_mode_active,
        proxy_presets,
        proxy_routing_defaults,
    })
}

pub(crate) struct PreparedConfigImport {
    bundle_schema_version: u32,
    settings_to_write: settings::AppSettings,
    providers: Vec<ProviderExport>,
    sort_modes: Vec<SortModeExport>,
    sort_mode_active: HashMap<String, String>,
    proxy_presets: Vec<proxy_presets::ProxyPresetExport>,
    proxy_routing_defaults: Option<proxy_presets::ProxyRoutingDefaultsExport>,
}

pub fn config_import<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &db::Db,
    bundle: ConfigBundle,
) -> AppResult<ConfigImportResult> {
    // Pure bundle preflight stays outside the process lock.
    let prepared = prepare_config_import(bundle)?;

    #[cfg(test)]
    CONFIG_IMPORT_LOCK_ATTEMPTS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let _import_guard = config_import_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    #[cfg(test)]
    run_after_config_import_lock_acquired_test_hook();

    let _proxy_write = http_client::lock_proxy_writes();
    let PreparedConfigImport {
        bundle_schema_version,
        mut settings_to_write,
        providers,
        sort_modes,
        sort_mode_active,
        mut proxy_presets,
        proxy_routing_defaults,
    } = prepared;

    let previous_settings = settings::read(app)?;
    let (routing, migration_warning) = if let Some(routing) = proxy_routing_defaults {
        for preset in &proxy_presets {
            let url = reqwest::Url::parse(&preset.proxy_url).expect("normalized proxy endpoint");
            http_client::validate_preset_endpoint(&url)?;
        }
        (routing, None)
    } else {
        let (preset, routing, warning) = proxy_presets::legacy_proxy_config(
            &settings_to_write,
            &http_client::current_self_context(),
        );
        proxy_presets.extend(preset);
        (routing, warning)
    };
    settings_to_write.upstream_proxy_enabled = previous_settings.upstream_proxy_enabled;
    settings_to_write
        .upstream_proxy_url
        .clone_from(&previous_settings.upstream_proxy_url);
    settings_to_write
        .upstream_proxy_username
        .clone_from(&previous_settings.upstream_proxy_username);
    settings_to_write
        .upstream_proxy_password
        .clone_from(&previous_settings.upstream_proxy_password);
    settings_to_write
        .image_gen_storage_dir
        .clone_from(&previous_settings.image_gen_storage_dir);
    settings_to_write
        .image_gen_storage_roots
        .clone_from(&previous_settings.image_gen_storage_roots);
    let mut conn = db.open_connection()?;
    let now = crate::shared::time::now_unix_seconds();
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start transaction: {e}"))?;

    let local_provider_state = (bundle_schema_version >= CONFIG_BUNDLE_PROVIDER_UUID_MIN_VERSION)
        .then(|| provider_local_state::LocalProviderState::capture(&tx))
        .transpose()?;
    let eligible_provider_uuids = provider_local_state::eligible_provider_uuids(&providers);

    import::clear_existing_config_data(&tx)?;
    proxy_presets::clear_proxy_config(&tx)?;
    for preset in &proxy_presets {
        proxy_presets::write_preset(&tx, preset)?;
    }

    let imported = import::import_into_transaction(
        &tx,
        now,
        providers,
        sort_modes,
        sort_mode_active,
        bundle_schema_version,
    )?;
    if let Some(local_provider_state) = local_provider_state {
        local_provider_state.restore(
            &tx,
            &eligible_provider_uuids,
            &imported.provider_id_by_uuid,
        )?;
    }
    let result = imported.result;
    proxy_presets::write_routing_defaults(&tx, &routing, true)?;
    let candidate = http_client::build_proxy_snapshot(
        proxy_presets::load_proxy_config(&tx)?,
        migration_warning,
    )?;

    #[cfg(test)]
    run_before_config_import_settings_cas_test_hook();
    let settings_commit = crate::app::autostart::commit_whole_settings_with_auto_start(
        app,
        &previous_settings,
        &settings_to_write,
    );
    use crate::app::autostart::WholeSettingsCommitResult;
    let auto_start_token = match settings_commit {
        WholeSettingsCommitResult::Committed { settings, token } => {
            settings_to_write = settings;
            token
        }
        WholeSettingsCommitResult::ConcurrentUpdate => {
            return Err("SETTINGS_CONCURRENT_UPDATE: settings changed during config import".into());
        }
        WholeSettingsCommitResult::Failed(error) => return Err(error.into()),
        WholeSettingsCommitResult::CommitNeedsRollback {
            committed,
            token,
            error,
        } => {
            drop(tx);
            return Err(rollback::rollback_after_failed_import(
                app,
                &previous_settings,
                &committed,
                token,
                error.into(),
            ));
        }
    };

    #[cfg(test)]
    let ready_to_commit =
        take_config_import_db_commit_error().map_or(Ok(()), |error| Err(error.into()));
    #[cfg(not(test))]
    let ready_to_commit = Ok(());
    if let Err(error) = ready_to_commit.and_then(|()| {
        tx.commit()
            .map_err(|error| db_err!("failed to commit transaction: {error}"))
    }) {
        return Err(rollback::rollback_after_failed_import(
            app,
            &previous_settings,
            &settings_to_write,
            auto_start_token,
            error,
        ));
    }

    http_client::publish_proxy_snapshot(candidate);
    drop(_proxy_write);
    resident::sync_tray_enabled_from_canonical(app).map_err(|error| {
        format!(
            "CONFIG_IMPORT_RECOVERY_REQUIRED: config import committed but tray runtime convergence failed: {error}"
        )
    })?;

    Ok(result)
}

#[cfg(test)]
type BeforeConfigImportSettingsCasHook = Box<dyn FnOnce() + Send>;

#[cfg(test)]
fn before_config_import_settings_cas_test_hook(
) -> &'static std::sync::Mutex<Option<BeforeConfigImportSettingsCasHook>> {
    static HOOK: std::sync::OnceLock<std::sync::Mutex<Option<BeforeConfigImportSettingsCasHook>>> =
        std::sync::OnceLock::new();
    HOOK.get_or_init(|| std::sync::Mutex::new(None))
}

#[cfg(test)]
fn set_before_config_import_settings_cas_test_hook(hook: BeforeConfigImportSettingsCasHook) {
    *before_config_import_settings_cas_test_hook()
        .lock()
        .expect("config import cas hook") = Some(hook);
}

#[cfg(test)]
fn run_before_config_import_settings_cas_test_hook() {
    let hook = before_config_import_settings_cas_test_hook()
        .lock()
        .expect("config import cas hook")
        .take();
    if let Some(hook) = hook {
        hook();
    }
}

/// Observability for second-import wait: fired once the process import lock is
/// acquired (after any wait). Used by concurrent-import tests instead of
/// spawn-then-immediately-check-is_finished races.
#[cfg(test)]
type AfterConfigImportLockAcquiredHook = Box<dyn FnOnce() + Send>;

#[cfg(test)]
fn after_config_import_lock_acquired_test_hook(
) -> &'static std::sync::Mutex<Option<AfterConfigImportLockAcquiredHook>> {
    static HOOK: std::sync::OnceLock<std::sync::Mutex<Option<AfterConfigImportLockAcquiredHook>>> =
        std::sync::OnceLock::new();
    HOOK.get_or_init(|| std::sync::Mutex::new(None))
}

#[cfg(test)]
fn set_after_config_import_lock_acquired_test_hook(hook: AfterConfigImportLockAcquiredHook) {
    *after_config_import_lock_acquired_test_hook()
        .lock()
        .expect("config import lock acquired hook") = Some(hook);
}

#[cfg(test)]
fn run_after_config_import_lock_acquired_test_hook() {
    let hook = after_config_import_lock_acquired_test_hook()
        .lock()
        .expect("config import lock acquired hook")
        .take();
    if let Some(hook) = hook {
        hook();
    }
}

/// Injected database commit failure for import rollback tests.
#[cfg(test)]
type ConfigImportDbCommitHook = Box<dyn FnMut() -> Option<String> + Send>;

#[cfg(test)]
fn config_import_db_commit_test_hook() -> &'static std::sync::Mutex<Option<ConfigImportDbCommitHook>>
{
    static HOOK: std::sync::OnceLock<std::sync::Mutex<Option<ConfigImportDbCommitHook>>> =
        std::sync::OnceLock::new();
    HOOK.get_or_init(|| std::sync::Mutex::new(None))
}

#[cfg(test)]
pub(crate) fn set_config_import_db_commit_test_hook(hook: ConfigImportDbCommitHook) {
    *config_import_db_commit_test_hook()
        .lock()
        .expect("database commit hook") = Some(hook);
}

#[cfg(test)]
fn take_config_import_db_commit_error() -> Option<String> {
    let mut guard = config_import_db_commit_test_hook()
        .lock()
        .expect("database commit hook");
    if let Some(hook) = guard.as_mut() {
        return hook();
    }
    None
}

#[cfg(test)]
pub(crate) fn clear_config_import_db_commit_test_hook() {
    *config_import_db_commit_test_hook()
        .lock()
        .expect("database commit hook") = None;
}
