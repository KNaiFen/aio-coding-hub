use super::*;
use rusqlite::params;
use std::collections::HashMap;
use std::ffi::OsString;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::MutexGuard;
use tauri::Manager;

static TEST_ENV_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
struct EnvRestore {
    saved: Vec<(&'static str, Option<OsString>)>,
}

impl EnvRestore {
    fn save_once(&mut self, key: &'static str) {
        if self.saved.iter().any(|(saved_key, _)| *saved_key == key) {
            return;
        }
        self.saved.push((key, std::env::var_os(key)));
    }

    fn set_var(&mut self, key: &'static str, value: impl Into<OsString>) {
        self.save_once(key);
        std::env::set_var(key, value.into());
    }
}

impl Drop for EnvRestore {
    fn drop(&mut self) {
        for (key, value) in self.saved.drain(..).rev() {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
    }
}

struct ConfigMigrateTestApp {
    _env: EnvRestore,
    _lock: MutexGuard<'static, ()>,
    home: tempfile::TempDir,
    app: tauri::App<tauri::test::MockRuntime>,
    db: crate::db::Db,
}

impl ConfigMigrateTestApp {
    fn new() -> Self {
        let lock = crate::test_support::test_env_lock();
        let home = tempfile::tempdir().expect("tempdir");
        let seq = TEST_ENV_SEQ.fetch_add(1, Ordering::Relaxed);
        let mut env = EnvRestore::default();
        let home_os = home.path().as_os_str().to_os_string();
        env.set_var("AIO_CODING_HUB_HOME_DIR", home_os.clone());
        env.set_var(
            "AIO_CODING_HUB_DOTDIR_NAME",
            format!(".aio-coding-hub-config-migrate-test-{seq}"),
        );
        crate::test_support::clear_settings_cache();

        let app = tauri::test::mock_app();
        app.manage(crate::resident::ResidentState::default());
        let db = crate::db::init(app.handle()).expect("init db");

        Self {
            _lock: lock,
            _env: env,
            home,
            app,
            db,
        }
    }

    fn handle(&self) -> tauri::AppHandle<tauri::test::MockRuntime> {
        self.app.handle().clone()
    }
}

fn confirmed_custom_account_usage_values() -> serde_json::Value {
    let script = "({ request: () => ({}), parse: () => ({ status: 'available' }) })".to_string();
    let custom = crate::domain::provider_account_usage::custom_config_from_draft(
        crate::domain::provider_account_usage::ProviderAccountUsageCustomScriptDraft {
            custom_script: script.clone(),
            custom_allowed_origins: vec!["https://private-usage.example.test".to_string()],
            custom_timeout_seconds: 5,
        },
    )
    .expect("valid confirmed custom account usage fixture");
    let fingerprint =
        crate::domain::provider_account_usage::custom_account_usage_permission_fingerprint(&custom);
    serde_json::json!({
        "adapterKind": "custom",
        "newApiQueryMode": "account",
        "timedRefreshEnabled": false,
        "refreshIntervalSeconds": 120,
        "customScript": script,
        "customAllowedOrigins": ["https://private-usage.example.test"],
        "customTimeoutSeconds": 5,
        "customEnabled": true,
        "customPermissionFingerprint": fingerprint.clone(),
        "customPermissionBaseOrigin": "https://api.example.test",
        "customPermissionProof": fingerprint,
        "customPermissionBaseOriginProof": "https://api.example.test"
    })
}

fn assert_portable_custom_account_usage_is_disabled(values: &serde_json::Value) {
    assert_eq!(values["adapterKind"], "disabled");
    assert_eq!(values["newApiQueryMode"], "account");
    assert_eq!(values["timedRefreshEnabled"], false);
    assert_eq!(values["refreshIntervalSeconds"], 120);
    for local_field in [
        "customScript",
        "customAllowedOrigins",
        "customTimeoutSeconds",
        "customEnabled",
        "customPermissionFingerprint",
        "customPermissionBaseOrigin",
        "customPermissionProof",
        "customPermissionBaseOriginProof",
    ] {
        assert!(
            values.get(local_field).is_none(),
            "portable account usage must omit {local_field}"
        );
    }
}

fn make_test_bundle(schema_version: u32) -> ConfigBundle {
    ConfigBundle {
        schema_version,
        exported_at: "2026-03-29T00:00:00.000Z".to_string(),
        app_version: "0.0.0-test".to_string(),
        settings: serde_json::to_string(&settings::AppSettings::default()).expect("settings"),
        providers: Vec::new(),
        sort_modes: Vec::new(),
        sort_mode_active: HashMap::new(),
        proxy_presets: Vec::new(),
        proxy_routing_defaults: None,
    }
}

#[test]
fn v6_proxy_bundle_round_trip_and_failed_commit_keep_the_active_snapshot() {
    use crate::domain::proxy_presets::{
        ProxyPresetUpsertInput, ProxyRoutingDefaultsInput, SensitiveStringUpdate,
    };
    let test = ConfigMigrateTestApp::new();
    let app = test.handle();
    let db = &test.db;
    http_client::sync_proxy_runtime_on_startup(db, &settings::AppSettings::default()).unwrap();
    let saved = proxy_presets::upsert_preset(
        db,
        ProxyPresetUpsertInput {
            preset_uuid: None,
            name: "Fixture".to_string(),
            proxy_url: "http://localhost:8765".to_string(),
            username: "fixture-user".to_string(),
            password: Some(SensitiveStringUpdate::Replace("synthetic-auth".to_string())),
            bypass_rules: vec!["*.local".to_string()],
        },
    )
    .unwrap();
    let uuid = &saved.presets[0].preset_uuid;
    proxy_presets::set_routing_defaults(
        db,
        ProxyRoutingDefaultsInput {
            default_upstream_proxy_uuid: Some(uuid.clone()),
            app_self_proxy_mode: AppSelfProxyMode::Preset,
            app_self_proxy_preset_uuid: Some(uuid.clone()),
        },
    )
    .unwrap();
    let provider = seed_direct_codex_provider(&test, "proxied");
    db.open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET proxy_mode='preset', proxy_preset_uuid=?1 WHERE id=?2",
            params![uuid, provider.id],
        )
        .unwrap();
    let original = http_client::resolve_app_self_proxy().fingerprint().unwrap();
    let bundle = config_export(&app, db).unwrap();
    assert_eq!(bundle.schema_version, 6);
    let settings: serde_json::Value = serde_json::from_str(&bundle.settings).unwrap();
    for key in LEGACY_PROXY_SETTINGS_KEYS {
        assert!(settings.get(key).is_none());
    }
    assert_eq!(bundle.providers[0].proxy_preset_uuid.as_ref(), Some(uuid));
    assert!(bundle.proxy_presets[0].password == "synthetic-auth");
    let json = serde_json::to_string(&bundle).unwrap();
    let mut replacement: ConfigBundle = serde_json::from_str(&json).unwrap();
    replacement.proxy_presets[0].bypass_rules.clear();
    set_config_import_db_commit_test_hook(Box::new(|| {
        Some("DB_ERROR: synthetic commit failure".to_string())
    }));
    let failed = config_import(&app, db, replacement);
    clear_config_import_db_commit_test_hook();
    assert!(failed.is_err());
    assert!(http_client::resolve_app_self_proxy().fingerprint().unwrap() == original);

    config_import(&app, db, serde_json::from_str(&json).unwrap()).unwrap();
    let exported = config_export(&app, db).unwrap();
    assert_eq!(&exported.proxy_presets[0].preset_uuid, uuid);
    assert_eq!(exported.proxy_presets[0].bypass_rules, ["*.local"]);
    assert!(exported.proxy_presets[0].password == "synthetic-auth");
    assert_eq!(
        exported.providers[0].proxy_mode,
        Some(ProviderProxyMode::Preset)
    );
    assert_eq!(exported.providers[0].proxy_preset_uuid.as_ref(), Some(uuid));
    assert!(http_client::resolve_app_self_proxy().fingerprint().unwrap() == original);
    http_client::set_test_default_proxy(None).unwrap();
}

#[test]
fn older_bundles_only_migrate_the_legacy_settings_proxy() {
    let test = ConfigMigrateTestApp::new();
    let app = test.handle();
    for version in 1..=5 {
        let mut bundle = make_test_bundle(version);
        bundle.settings = serde_json::json!({
            "upstream_proxy_enabled": true,
            "upstream_proxy_url": "http://fixture-user:encoded%25secret@localhost:8765",
        })
        .to_string();
        bundle.proxy_presets.push(proxy_presets::ProxyPresetExport {
            preset_uuid: "ignored".to_string(),
            name: String::new(),
            proxy_url: String::new(),
            username: String::new(),
            password: String::new(),
            bypass_rules: vec!["*".to_string()],
            created_at: 0,
            updated_at: 0,
        });
        config_import(&app, &test.db, bundle).unwrap();
        let exported = config_export(&app, &test.db).unwrap();
        assert_eq!(exported.proxy_presets.len(), 1);
        assert!(exported.proxy_presets[0].bypass_rules.is_empty());
        assert_eq!(exported.proxy_presets[0].username, "fixture-user");
        assert!(exported.proxy_presets[0].password == "encoded%secret");
        let routing = exported.proxy_routing_defaults.unwrap();
        assert_eq!(routing.app_self_proxy_mode, AppSelfProxyMode::Preset);
        assert_eq!(
            routing.default_upstream_proxy_uuid,
            routing.app_self_proxy_preset_uuid
        );
    }
    http_client::set_test_default_proxy(None).unwrap();
}

fn seed_direct_codex_provider(
    test_app: &ConfigMigrateTestApp,
    name: &str,
) -> crate::providers::ProviderSummary {
    crate::providers::upsert(
        &test_app.db,
        crate::providers::ProviderUpsertParams {
            proxy_mode: None,
            proxy_preset_uuid: None,
            upstream_http_protocol: None,
            upstream_request_compression: None,
            custom_headers: None,
            provider_id: None,
            cli_key: "codex".to_string(),
            name: name.to_string(),
            base_urls: vec!["https://example.invalid/v1".to_string()],
            base_url_mode: crate::providers::ProviderBaseUrlMode::Order,
            auth_mode: Some(crate::providers::ProviderAuthMode::ApiKey),
            api_key: Some("test-key".to_string()),
            enabled: true,
            cost_multiplier: 1.0,
            priority: Some(100),
            claude_models: None,
            model_mapping: None,
            availability_test_model: None,
            availability_probe_enabled: false,
            availability_probe_interval_minutes: 10,
            limit_5h_usd: None,
            limit_daily_usd: None,
            daily_reset_mode: Some(crate::providers::DailyResetMode::Fixed),
            daily_reset_time: Some("00:00:00".to_string()),
            limit_weekly_usd: None,
            limit_monthly_usd: None,
            limit_total_usd: None,
            tags: None,
            note: None,
            source_provider_id: None,
            bridge_type: None,
            stream_idle_timeout_seconds: None,
            extension_values: None,
            account_usage_credentials_patch: None,
            account_usage_credentials_copy_from_provider_id: None,
            upstream_retry_policy_override: None,
            upstream_retry_policy_override_specified: false,
            model_routing_policy_override: None,
            model_routing_policy_override_specified: false,
            oauth_min_remaining_percent: None,
            oauth_min_remaining_percent_specified: false,
            oauth_use_credits: None,
        },
    )
    .expect("seed direct Codex provider")
}

#[test]
fn config_bundle_custom_headers_round_trip_default_and_reject_before_replacement() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider = seed_direct_codex_provider(&test_app, "bundle headers");
    let headers = vec![crate::providers::ProviderCustomHeader {
        name: "x-tenant".into(),
        value: "synthetic-bundle-marker".into(),
    }];
    test_app
        .db
        .open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET custom_headers_json = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&headers).unwrap(), provider.id],
        )
        .unwrap();

    let original = config_export(&app, &test_app.db).unwrap();
    assert_eq!(original.schema_version, CONFIG_BUNDLE_SCHEMA_VERSION);
    assert_eq!(original.providers[0].custom_headers, headers);
    let encoded = serde_json::to_value(&original).unwrap();
    for (name, bridge_type) in [("authorization", None), ("x-tenant", Some("cx2cc"))] {
        let mut invalid = encoded.clone();
        invalid["providers"][0]["name"] = serde_json::json!("must not replace the original");
        invalid["providers"][0]["custom_headers"][0]["name"] = serde_json::json!(name);
        invalid["providers"][0]["bridge_type"] = serde_json::json!(bridge_type);
        let error = config_import(&app, &test_app.db, serde_json::from_value(invalid).unwrap())
            .unwrap_err();
        assert_eq!(error.code(), "SEC_INVALID_INPUT");
        assert!(!error.to_string().contains("synthetic-bundle-marker"));
        let persisted =
            crate::providers::get_by_id(&test_app.db.open_connection().unwrap(), provider.id)
                .unwrap();
        assert_eq!(persisted.name, "bundle headers");
        assert_eq!(persisted.custom_headers, headers);
    }

    let mut old = encoded.clone();
    old["schema_version"] = serde_json::json!(4);
    old["providers"][0]
        .as_object_mut()
        .unwrap()
        .remove("custom_headers");
    config_import(&app, &test_app.db, serde_json::from_value(old).unwrap()).unwrap();
    assert!(config_export(&app, &test_app.db).unwrap().providers[0]
        .custom_headers
        .is_empty());

    config_import(&app, &test_app.db, serde_json::from_value(encoded).unwrap()).unwrap();
    assert_eq!(
        config_export(&app, &test_app.db).unwrap().providers[0].custom_headers,
        headers
    );
}

#[test]
fn oauth_policy_bundle_v5_round_trips_and_legacy_defaults_are_validated() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider = seed_direct_codex_provider(&test_app, "bundle quota policy");
    let db = &test_app.db;
    db.open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET auth_mode = 'oauth', oauth_provider_type = 'codex_oauth',
         oauth_min_remaining_percent = 12.5, oauth_use_credits = 1, oauth_cost_start_at = 1
         WHERE id = ?1",
            [provider.id],
        )
        .unwrap();
    crate::domain::provider_oauth_limits::save_exhausted_snapshot(db, provider.id, None).unwrap();
    let encoded = serde_json::to_value(config_export(&app, db).unwrap()).unwrap();
    assert_eq!(encoded["schema_version"], CONFIG_BUNDLE_SCHEMA_VERSION);
    assert_eq!(encoded["providers"][0]["oauth_min_remaining_percent"], 12.5);
    assert_eq!(encoded["providers"][0]["oauth_use_credits"], true);
    assert!(encoded["providers"][0].get("oauth_cost_start_at").is_none());
    for (field, value) in [
        ("oauth_min_remaining_percent", serde_json::json!(100.1)),
        ("auth_mode", serde_json::json!("api_key")),
        ("oauth_provider_type", serde_json::json!("claude_oauth")),
        ("bridge_type", serde_json::json!("cx2cc")),
    ] {
        let mut invalid = encoded.clone();
        invalid["providers"][0][field] = value;
        let error = config_import(&app, db, serde_json::from_value(invalid).unwrap()).unwrap_err();
        assert_eq!(error.code(), "SEC_INVALID_INPUT");
    }
    config_import(&app, db, serde_json::from_value(encoded.clone()).unwrap()).unwrap();
    let imported = config_export(&app, db).unwrap();
    let imported = &imported.providers[0];
    assert_eq!(imported.oauth_min_remaining_percent, Some(12.5));
    assert!(imported.oauth_use_credits);
    let imported_id = imported.id.unwrap();
    let boundary: i64 = db
        .open_connection()
        .unwrap()
        .query_row(
            "SELECT oauth_cost_start_at FROM providers WHERE id = ?1",
            [imported_id],
            |row| row.get(0),
        )
        .unwrap();
    assert!(boundary > 1);
    assert!(
        crate::domain::provider_oauth_limits::get_cached_limits(db, imported_id)
            .unwrap()
            .is_none()
    );
    for version in 1..=4 {
        let mut legacy = encoded.clone();
        legacy["schema_version"] = serde_json::json!(version);
        let provider = legacy["providers"][0].as_object_mut().unwrap();
        provider.remove("oauth_min_remaining_percent");
        provider.remove("oauth_use_credits");
        let bundle: ConfigBundle = serde_json::from_value(legacy).unwrap();
        assert_eq!(bundle.providers[0].oauth_min_remaining_percent, None);
        assert!(!bundle.providers[0].oauth_use_credits);
        assert!(super::prepare_config_import(bundle).is_ok());
    }
}

#[test]
fn config_import_defaults_missing_rectifiers_and_round_trips_explicit_false() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let fields = [
        "enable_thinking_effort_conflict_rectifier",
        "enable_gemini_function_id_rectifier",
        "enable_response_input_rectifier",
    ];
    let mut legacy = config_export(&app, &test_app.db).expect("export settings");
    let mut old: serde_json::Value = serde_json::from_str(&legacy.settings).expect("settings JSON");
    for field in fields {
        assert_eq!(
            old.as_object_mut().unwrap().remove(field),
            Some(serde_json::json!(true))
        );
    }
    legacy.settings = old.to_string();
    config_import(&app, &test_app.db, legacy).expect("import older bundle");
    let canonical = settings::read(&app).expect("read migrated settings");
    assert!(canonical.enable_thinking_effort_conflict_rectifier);
    assert!(canonical.enable_gemini_function_id_rectifier);
    assert!(canonical.enable_response_input_rectifier);

    let mut bundle = config_export(&app, &test_app.db).expect("export migrated settings");
    for field in fields {
        old[field] = serde_json::json!(false);
    }
    bundle.settings = old.to_string();
    config_import(&app, &test_app.db, bundle).expect("import explicit false");
    let exported = config_export(&app, &test_app.db).expect("export explicit false");
    let exported_settings: serde_json::Value =
        serde_json::from_str(&exported.settings).expect("exported settings JSON");
    for field in fields {
        assert_eq!(exported_settings[field], false);
    }
}

#[test]
fn config_export_import_round_trips_sort_mode_session_reuse_priority() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let preferred = seed_direct_codex_provider(&test_app, "Priority Preferred");
    let fallback = seed_direct_codex_provider(&test_app, "Priority Fallback");
    let mode = crate::sort_modes::create_mode(&test_app.db, "Priority Route")
        .expect("create priority route");
    crate::sort_modes::set_mode_providers_order(
        &test_app.db,
        mode.id,
        "codex",
        vec![preferred.id, fallback.id],
    )
    .expect("set priority route members");
    crate::sort_modes::set_mode_provider_session_reuse_priority(
        &test_app.db,
        mode.id,
        "codex",
        preferred.id,
        75,
    )
    .expect("set preferred reuse priority");
    crate::sort_modes::set_active(&test_app.db, "codex", Some(mode.id))
        .expect("activate priority route");
    let mut routing = crate::sort_modes::provider_model_routing_policy_get(
        &test_app.db,
        preferred.id,
        &preferred.provider_uuid,
        Some(mode.id),
        Some(&mode.mode_uuid),
    )
    .expect("get routing view");
    routing.cross_policy = Some(settings::CrossProviderModelRoutingPolicy {
        enabled: true,
        rules: vec![settings::CrossProviderModelRoutingRule {
            source_model: "gpt-source".to_string(),
            source_reasoning_effort: Some("high".to_string()),
            target_provider_uuid: fallback.provider_uuid.clone(),
            target_model: Some("gpt-target".to_string()),
            target_reasoning_effort: Some("medium".to_string()),
        }],
    });
    crate::sort_modes::provider_model_routing_policy_save(
        &test_app.db,
        crate::sort_modes::ProviderModelRoutingPolicySaveInput {
            provider_id: preferred.id,
            provider_uuid: preferred.provider_uuid.clone(),
            mode_id: Some(mode.id),
            mode_uuid: Some(mode.mode_uuid.clone()),
            provider_override_enabled: routing.provider_override_enabled,
            ordinary_policy: routing.ordinary_policy,
            expected_ordinary_policy_revision: routing.ordinary_policy_revision,
            cross_policy: routing.cross_policy,
            expected_cross_policy_revision: routing.cross_policy_revision,
        },
    )
    .expect("save cross policy");

    let bundle = config_export(&app, &test_app.db).expect("export priority route");
    assert_eq!(bundle.schema_version, CONFIG_BUNDLE_SCHEMA_VERSION);
    let exported = bundle
        .sort_modes
        .iter()
        .find(|candidate| candidate.name == "Priority Route")
        .expect("exported priority route");
    assert_eq!(exported.mode_uuid.as_deref(), Some(mode.mode_uuid.as_str()));
    assert_eq!(
        bundle.sort_mode_active.get("codex").map(String::as_str),
        Some(mode.mode_uuid.as_str())
    );
    assert_eq!(
        exported.providers[0].provider_uuid.as_deref(),
        Some(preferred.provider_uuid.as_str())
    );
    assert_eq!(
        exported.providers[0]
            .cross_provider_model_routing_policy
            .as_ref()
            .and_then(|policy| policy.rules.first())
            .map(|rule| rule.target_provider_uuid.as_str()),
        Some(fallback.provider_uuid.as_str())
    );
    assert_eq!(
        exported
            .providers
            .iter()
            .map(|provider| {
                (
                    provider.provider_cli_key.as_str(),
                    provider.session_reuse_priority,
                )
            })
            .collect::<Vec<_>>(),
        vec![("Priority Preferred", 75), ("Priority Fallback", 0)]
    );

    config_import(&app, &test_app.db, bundle).expect("import priority route");
    let conn = test_app.db.open_connection().expect("open restored db");
    let mut stmt = conn
        .prepare(
            r#"
SELECT p.name, mp.session_reuse_priority, identity.mode_uuid,
       mp.cross_provider_model_routing_policy_json
FROM sort_mode_providers mp
JOIN providers p ON p.id = mp.provider_id
JOIN sort_modes sm ON sm.id = mp.mode_id
JOIN sort_mode_identities identity ON identity.mode_id = sm.id
WHERE sm.name = ?1
ORDER BY mp.sort_order ASC
"#,
        )
        .expect("prepare restored priority query");
    let restored: Vec<(String, i64, String, Option<String>)> = stmt
        .query_map(params!["Priority Route"], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .expect("query restored priority rows")
        .collect::<Result<_, _>>()
        .expect("read restored priority rows");
    assert_eq!(restored.len(), 2);
    assert_eq!(restored[0].0, "Priority Preferred");
    assert_eq!(restored[0].1, 75);
    assert_eq!(restored[0].2, mode.mode_uuid);
    assert_eq!(restored[1].0, "Priority Fallback");
    assert_eq!(restored[1].1, 0);
    assert_eq!(restored[1].2, mode.mode_uuid);
    assert!(restored[1].3.is_none());
    let restored_policy: settings::CrossProviderModelRoutingPolicy =
        serde_json::from_str(restored[0].3.as_deref().expect("restored cross policy"))
            .expect("parse restored cross policy");
    assert_eq!(
        restored_policy.rules[0].target_provider_uuid,
        fallback.provider_uuid
    );

    let legacy: SortModeProviderExport = serde_json::from_value(serde_json::json!({
        "cli_key": "codex",
        "provider_cli_key": "Priority Preferred",
        "sort_order": 0,
        "enabled": true
    }))
    .expect("deserialize legacy sort mode provider export");
    assert_eq!(legacy.session_reuse_priority, 0);
    assert!(legacy.provider_uuid.is_none());
    assert!(legacy.cross_provider_model_routing_policy.is_none());
}

fn configure_provider_model_capabilities(
    test_app: &ConfigMigrateTestApp,
    provider: &crate::providers::ProviderSummary,
    model_uuid: &str,
) {
    crate::provider_models::update_capabilities(
        &test_app.db,
        provider.id,
        &provider.provider_uuid,
        model_uuid,
        &crate::provider_models::ProviderModelCapabilitiesInput {
            supported_reasoning_efforts: vec![
                crate::provider_models::ProviderModelReasoningEffort::Low,
                crate::provider_models::ProviderModelReasoningEffort::High,
            ],
            default_reasoning_effort: Some(
                crate::provider_models::ProviderModelReasoningEffort::High,
            ),
            context_window: Some(262_144),
        },
    )
    .expect("configure provider model capabilities");
}

#[test]
fn config_v3_round_trips_private_account_usage_snapshot_while_v2_ignores_it() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider = crate::providers::upsert(
        &test_app.db,
        crate::providers::ProviderUpsertParams {
            proxy_mode: None,
            proxy_preset_uuid: None,
            upstream_http_protocol: None,
            upstream_request_compression: None,
            custom_headers: None,
            provider_id: None,
            cli_key: "codex".to_string(),
            name: "account-backup".to_string(),
            base_urls: vec!["https://example.invalid/v1".to_string()],
            base_url_mode: crate::providers::ProviderBaseUrlMode::Order,
            auth_mode: Some(crate::providers::ProviderAuthMode::ApiKey),
            api_key: Some("SYNTHETIC_MODEL_KEY".to_string()),
            enabled: true,
            cost_multiplier: 1.0,
            priority: Some(100),
            claude_models: None,
            model_mapping: None,
            availability_test_model: None,
            availability_probe_enabled: false,
            availability_probe_interval_minutes: 10,
            limit_5h_usd: None,
            limit_daily_usd: None,
            daily_reset_mode: Some(crate::providers::DailyResetMode::Fixed),
            daily_reset_time: Some("00:00:00".to_string()),
            limit_weekly_usd: None,
            limit_monthly_usd: None,
            limit_total_usd: None,
            tags: None,
            note: None,
            source_provider_id: None,
            bridge_type: None,
            stream_idle_timeout_seconds: None,
            extension_values: Some(vec![crate::providers::ProviderExtensionValuesInput {
                plugin_id: crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID
                    .to_string(),
                namespace: crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE
                    .to_string(),
                values: serde_json::json!({
                    "adapterKind": "newapi",
                    "newApiQueryMode": "account",
                    "newApiUserId": "999",
                    "systemAccessToken": "SYNTHETIC_EXTENSION_SECRET",
                    "timedRefreshEnabled": false,
                    "refreshIntervalSeconds": 120
                }),
            }]),
            account_usage_credentials_patch: Some(
                crate::domain::provider_account_usage::ProviderAccountUsageCredentialsPatch {
                    new_api_user_id: Some("00042".to_string()),
                    new_api_access_token: Some("SYNTHETIC_ACCOUNT_SECRET".to_string()),
                    clear_new_api_access_token: false,
                },
            ),
            account_usage_credentials_copy_from_provider_id: None,
            upstream_retry_policy_override: None,
            upstream_retry_policy_override_specified: false,
            model_routing_policy_override: None,
            model_routing_policy_override_specified: false,
            oauth_min_remaining_percent: None,
            oauth_min_remaining_percent_specified: false,
            oauth_use_credits: None,
        },
    )
    .expect("seed account provider");

    let mut v2_bundle = config_export(&app, &test_app.db).expect("export v2 probe");
    v2_bundle.schema_version = CONFIG_BUNDLE_SCHEMA_VERSION_V2;
    let prepared_v2 = prepare_config_import(v2_bundle).expect("prepare v2 probe");
    assert!(prepared_v2.providers[0].account_usage_config.is_none());
    assert!(prepared_v2.providers[0].account_usage_credentials.is_none());

    let mut bundle = config_export(&app, &test_app.db).expect("export account snapshot");
    assert_eq!(bundle.schema_version, CONFIG_BUNDLE_SCHEMA_VERSION);
    let exported_provider = bundle
        .providers
        .iter()
        .find(|candidate| candidate.id == Some(provider.id))
        .expect("exported account provider");
    assert_eq!(
        exported_provider
            .account_usage_config
            .as_ref()
            .and_then(|value| value.get("newApiQueryMode"))
            .and_then(serde_json::Value::as_str),
        Some("account")
    );
    let config_json = exported_provider
        .account_usage_config
        .as_ref()
        .expect("account config")
        .to_string();
    assert!(!config_json.contains("UserId"));
    assert!(!config_json.contains("AccessToken"));
    assert!(!config_json.contains("SYNTHETIC"));
    let credentials = exported_provider
        .account_usage_credentials
        .as_ref()
        .expect("account credentials snapshot");
    assert_eq!(credentials.newapi_user_id.as_deref(), Some("42"));
    assert_eq!(
        credentials.newapi_access_token_plaintext.as_deref(),
        Some("SYNTHETIC_ACCOUNT_SECRET")
    );

    bundle.schema_version = CONFIG_BUNDLE_SCHEMA_VERSION_V3;
    let target_db = crate::db::init_for_tests(&test_app.home.path().join("fresh-target.sqlite"))
        .expect("initialize empty import target");
    let result = config_import(&app, &target_db, bundle).expect("import v3 into fresh database");
    assert_eq!(result.providers_imported, 1);
    let v5_bundle = config_export(&app, &target_db).expect("export from target");
    let result =
        config_import(&app, &target_db, v5_bundle).expect("overwrite target with v5 export");
    assert_eq!(result.providers_imported, 1);
    let restored = crate::providers::list_by_cli(&target_db, "codex")
        .expect("list restored providers")
        .into_iter()
        .find(|candidate| candidate.name == "account-backup")
        .expect("restored account provider");
    assert_eq!(restored.newapi_account_user_id.as_deref(), Some("42"));
    assert!(restored.newapi_account_access_token_configured);
    let config = crate::domain::provider_account_usage::config_from_extension_values(
        &restored.extension_values,
    );
    assert_eq!(
        config,
        crate::domain::provider_account_usage::ProviderAccountUsageConfigState::Configured(
            crate::domain::provider_account_usage::ProviderAccountUsageConfig {
                adapter_kind:
                    crate::domain::provider_account_usage::ProviderAccountUsageAdapterKind::Newapi,
                new_api_query_mode: crate::domain::provider_account_usage::NewapiQueryMode::Account,
                timed_refresh_enabled: false,
                refresh_interval_seconds: 120,
                custom: None,
            }
        )
    );
    let conn = target_db.open_connection().expect("open restored db");
    let restored_credentials =
        crate::domain::provider_account_usage::load_account_usage_credentials(&conn, restored.id)
            .expect("restored private credentials");
    assert_eq!(
        restored_credentials.new_api_access_token.as_deref(),
        Some("SYNTHETIC_ACCOUNT_SECRET")
    );
    drop(conn);

    let mut invalid_bundle = config_export(&app, &target_db).expect("export invalid probe");
    let invalid_credentials = invalid_bundle
        .providers
        .iter_mut()
        .find(|candidate| candidate.name == "account-backup")
        .and_then(|candidate| candidate.account_usage_credentials.as_mut())
        .expect("invalid account credentials snapshot");
    invalid_credentials.newapi_user_id = Some("9223372036854775808".to_string());
    let error = config_import(&app, &target_db, invalid_bundle)
        .expect_err("out-of-range account User ID must roll back");
    assert!(error.to_string().contains("SEC_INVALID_INPUT"));
    assert!(!error.to_string().contains("SYNTHETIC_ACCOUNT_SECRET"));

    let preserved = crate::providers::list_by_cli(&target_db, "codex")
        .expect("list preserved providers")
        .into_iter()
        .find(|candidate| candidate.name == "account-backup")
        .expect("preserved account provider");
    assert_eq!(preserved.newapi_account_user_id.as_deref(), Some("42"));
    assert!(preserved.newapi_account_access_token_configured);
    let conn = target_db.open_connection().expect("open preserved db");
    let preserved_credentials =
        crate::domain::provider_account_usage::load_account_usage_credentials(&conn, preserved.id)
            .expect("preserved private credentials");
    assert_eq!(
        preserved_credentials.new_api_access_token.as_deref(),
        Some("SYNTHETIC_ACCOUNT_SECRET")
    );
    let custom_config = confirmed_custom_account_usage_values();
    conn.execute(
        r#"
UPDATE provider_extension_values
SET values_json = ?1
WHERE provider_id = ?2 AND plugin_id = ?3 AND namespace = ?4
"#,
        params![
            custom_config.to_string(),
            preserved.id,
            crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID,
            crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE,
        ],
    )
    .expect("replace account usage with custom config");
    drop(conn);

    let exported_custom = config_export(&app, &target_db).expect("export custom config");
    let exported_provider = exported_custom
        .providers
        .iter()
        .find(|candidate| candidate.name == "account-backup")
        .expect("exported custom provider");
    assert_portable_custom_account_usage_is_disabled(
        exported_provider
            .account_usage_config
            .as_ref()
            .expect("portable disabled account usage config"),
    );
    let serialized = serde_json::to_string(&exported_custom).expect("serialize custom export");
    for local_value in [
        "customScript",
        "private-usage.example.test",
        "customPermissionFingerprint",
        "customPermissionBaseOrigin",
        "customPermissionProof",
        "customPermissionBaseOriginProof",
    ] {
        assert!(!serialized.contains(local_value));
    }

    let mut crafted_import = exported_custom;
    crafted_import
        .providers
        .iter_mut()
        .find(|candidate| candidate.name == "account-backup")
        .expect("crafted custom provider")
        .account_usage_config = Some(custom_config.clone());
    let prepared = prepare_config_import(crafted_import).expect("prepare crafted custom import");
    let prepared_config = prepared
        .providers
        .iter()
        .find(|candidate| candidate.name == "account-backup")
        .expect("prepared custom provider")
        .account_usage_config
        .as_ref()
        .expect("prepared portable disabled account usage config");
    assert_portable_custom_account_usage_is_disabled(prepared_config);

    let mut crafted_import = config_export(&app, &target_db).expect("export import probe");
    crafted_import
        .providers
        .iter_mut()
        .find(|candidate| candidate.name == "account-backup")
        .expect("crafted import provider")
        .account_usage_config = Some(custom_config);
    config_import(&app, &target_db, crafted_import).expect("import crafted custom config");
    let imported = crate::providers::list_by_cli(&target_db, "codex")
        .expect("list imported providers")
        .into_iter()
        .find(|candidate| candidate.name == "account-backup")
        .expect("imported custom provider");
    let imported_values = imported
        .extension_values
        .iter()
        .find(|extension| {
            extension.plugin_id == crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID
                && extension.namespace
                    == crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE
        })
        .expect("imported disabled account usage extension");
    assert_portable_custom_account_usage_is_disabled(&imported_values.values);
}

#[test]
fn config_import_cas_loser_preserves_winner_without_autostart_side_effect() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous settings");
    let mut imported = previous.clone();
    imported.auto_start = !previous.auto_start;
    imported.log_retention_days = previous.log_retention_days.saturating_add(1);
    let mut bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    bundle.settings = serde_json::to_string(&imported).expect("import settings");

    let winner_retention = imported.log_retention_days.saturating_add(1);
    let hook_app = app.clone();
    set_before_config_import_settings_cas_test_hook(Box::new(move || {
        settings::update(&hook_app, |winner| {
            winner.log_retention_days = winner_retention;
            Ok(())
        })
        .expect("commit concurrent winner");
    }));
    crate::app::autostart::reset_auto_start_sync_test_calls();

    let error = match config_import(&app, &test_app.db, bundle) {
        Ok(_) => panic!("concurrent update must reject import"),
        Err(error) => error,
    };
    assert!(error.to_string().contains("SETTINGS_CONCURRENT_UPDATE"));
    let canonical = settings::read(&app).expect("canonical winner");
    assert_eq!(canonical.log_retention_days, winner_retention);
    assert_eq!(canonical.auto_start, previous.auto_start);
    assert_eq!(crate::app::autostart::auto_start_sync_test_calls(), 0);
}

#[test]
fn config_import_serializes_second_import_until_first_finishes() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Barrier};

    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous");

    let mut first_settings = previous.clone();
    first_settings.auto_start = true;
    first_settings.log_retention_days = previous.log_retention_days.saturating_add(1);
    let mut first_bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    first_bundle.settings = serde_json::to_string(&first_settings).expect("first settings");

    let mut second_settings = previous.clone();
    second_settings.auto_start = false;
    second_settings.log_retention_days = previous.log_retention_days.saturating_add(2);
    let mut second_bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    second_bundle.settings = serde_json::to_string(&second_settings).expect("second settings");

    let barrier = Arc::new(Barrier::new(2));
    let first_at_lock = Arc::new(AtomicBool::new(false));
    let first_at_lock_hook = first_at_lock.clone();
    let barrier_for_hook = barrier.clone();
    set_after_config_import_lock_acquired_test_hook(Box::new(move || {
        first_at_lock_hook.store(true, Ordering::SeqCst);
        barrier_for_hook.wait();
        barrier_for_hook.wait();
    }));
    reset_config_import_lock_attempts_for_test();

    let app_a = app.clone();
    let db_a = test_app.db.clone();
    let first = std::thread::spawn(move || config_import(&app_a, &db_a, first_bundle));

    // Deterministic wait until the first import owns CONFIG_IMPORT_LOCK.
    while !first_at_lock.load(Ordering::SeqCst) {
        std::thread::yield_now();
    }
    barrier.wait();

    let app_b = app.clone();
    let db_b = test_app.db.clone();
    let second = std::thread::spawn(move || config_import(&app_b, &db_b, second_bundle));

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while config_import_lock_attempts_for_test() < 2 {
        assert!(
            std::time::Instant::now() < deadline,
            "second import must actually attempt CONFIG_IMPORT_LOCK"
        );
        std::thread::yield_now();
    }
    // While first is still paused after lock acquisition, the second thread is waiting.
    assert!(
        !second.is_finished(),
        "second import must wait for first import lifecycle"
    );

    // Release first import to finish CAS/commit/finish.
    barrier.wait();
    first.join().expect("join first").expect("first import");
    second.join().expect("join second").expect("second import");

    let canonical = settings::read(&app).expect("canonical");
    assert_eq!(
        canonical.log_retention_days,
        second_settings.log_retention_days
    );
    assert_eq!(canonical.auto_start, second_settings.auto_start);
}

#[test]
fn config_import_true_then_settings_false_converges_to_settings_winner() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous");

    let mut imported = previous.clone();
    imported.auto_start = true;
    imported.log_retention_days = previous.log_retention_days.saturating_add(5);
    let mut bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    bundle.settings = serde_json::to_string(&imported).expect("import settings");
    config_import(&app, &test_app.db, bundle).expect("import true");

    let after_import = settings::read(&app).expect("after import");
    assert!(after_import.auto_start);

    // Ordinary settings writer flips auto_start false after import succeeded.
    settings::update(&app, |latest| {
        latest.auto_start = false;
        latest.log_retention_days = after_import.log_retention_days.saturating_add(1);
        Ok(())
    })
    .expect("settings false");
    let _ = crate::app::autostart::converge_auto_start_to_canonical(&app);

    let winner = settings::read(&app).expect("winner");
    assert!(!winner.auto_start);
    assert_eq!(
        winner.log_retention_days,
        after_import.log_retention_days.saturating_add(1)
    );
}

#[test]
fn config_import_post_cas_barrier_waits_for_real_settings_writer_and_converges_os() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Barrier};

    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous settings");

    let mut imported = previous.clone();
    imported.auto_start = true;
    imported.log_retention_days = previous.log_retention_days.saturating_add(5);
    let mut bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    bundle.settings = serde_json::to_string(&imported).expect("import settings");

    let cas_reached = Arc::new(AtomicBool::new(false));
    let release_import = Arc::new(Barrier::new(2));
    let cas_reached_for_hook = cas_reached.clone();
    let release_for_hook = release_import.clone();
    crate::app::autostart::set_after_whole_settings_cas_test_hook(Box::new(move || {
        cas_reached_for_hook.store(true, Ordering::SeqCst);
        release_for_hook.wait();
    }));
    crate::app::autostart::reset_auto_start_lock_attempts_for_test();
    crate::app::autostart::reset_auto_start_sync_test_calls();

    let app_for_import = app.clone();
    let db_for_import = test_app.db.clone();
    let import_thread =
        std::thread::spawn(move || config_import(&app_for_import, &db_for_import, bundle));

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while !cas_reached.load(Ordering::SeqCst) {
        assert!(
            std::time::Instant::now() < deadline,
            "import must reach the post-CAS barrier"
        );
        std::thread::yield_now();
    }

    let after_cas = settings::read(&app).expect("post-CAS canonical settings");
    assert!(
        after_cas.auto_start,
        "import must be durably committed at the barrier"
    );

    let settings_update =
        serde_json::from_value::<crate::commands::settings::SettingsUpdate>(serde_json::json!({
            "preferredPort": previous.preferred_port,
            "autoStart": false,
            "logRetentionDays": previous.log_retention_days.saturating_add(7),
            "failoverMaxAttemptsPerProvider": previous.failover_max_attempts_per_provider,
            "failoverMaxProvidersToTry": previous.failover_max_providers_to_try
        }))
        .expect("real settings update payload");
    let app_for_settings = app.clone();
    let settings_thread = std::thread::spawn(move || {
        tauri::async_runtime::block_on(crate::app::settings_service::settings_set_impl_for_test(
            app_for_settings,
            settings_update,
        ))
    });

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while crate::app::autostart::auto_start_lock_attempts_for_test() < 2 {
        assert!(
            std::time::Instant::now() < deadline,
            "real settings writer must actually attempt the autostart lock"
        );
        std::thread::yield_now();
    }
    assert!(
        !settings_thread.is_finished(),
        "settings writer must still wait at post-CAS barrier"
    );

    release_import.wait();
    import_thread
        .join()
        .expect("join import")
        .expect("post-CAS import succeeds");
    settings_thread
        .join()
        .expect("join settings writer")
        .expect("real settings writer succeeds");

    let canonical = settings::read(&app).expect("canonical winner");
    assert!(!canonical.auto_start);
    assert_eq!(
        canonical.log_retention_days,
        previous.log_retention_days.saturating_add(7)
    );
    assert_eq!(
        crate::app::autostart::auto_start_sync_test_targets()
            .last()
            .copied(),
        Some(false)
    );
}

#[test]
fn config_import_tail_preserves_concurrent_tray_winner_and_resident_state() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous settings");
    assert!(previous.tray_enabled);

    let mut imported = previous.clone();
    imported.tray_enabled = false;
    imported.log_retention_days = previous.log_retention_days.saturating_add(4);
    let mut bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    bundle.settings = serde_json::to_string(&imported).expect("import settings");

    let winner_handle = app.clone();
    crate::app::autostart::set_after_whole_settings_cas_test_hook(Box::new(move || {
        settings::update(&winner_handle, |latest| {
            latest.tray_enabled = true;
            Ok(())
        })
        .expect("B tray winner");
        winner_handle
            .state::<crate::resident::ResidentState>()
            .set_tray_enabled(true);
    }));

    config_import(&app, &test_app.db, bundle).expect("import with tray winner");

    let canonical = settings::read(&app).expect("canonical tray winner");
    assert!(canonical.tray_enabled);
    assert!(
        app.state::<crate::resident::ResidentState>().tray_enabled(),
        "import tail must not hide the resident state using stale imported tray value"
    );
}

#[test]
fn whole_import_rollback_restores_owned_fields_without_overwriting_private_winner() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous settings");
    let mut imported = previous.clone();
    imported.auto_start = true;
    imported.log_retention_days = previous.log_retention_days.saturating_add(5);
    imported.image_gen_storage_dir = Some("A-import-root".to_string());

    let winner_handle = app.clone();
    crate::app::autostart::set_after_whole_settings_cas_test_hook(Box::new(move || {
        settings::update(&winner_handle, |latest| {
            latest.image_gen_storage_dir = Some("B-private-root".to_string());
            Ok(())
        })
        .expect("B private writer");
    }));
    let mut sync_calls = 0usize;
    crate::app::autostart::set_auto_start_sync_failure_hook(Box::new(move |_| {
        sync_calls += 1;
        (sync_calls == 1).then(|| "forced import OS failure".to_string())
    }));

    let (returned, token) = match crate::app::autostart::commit_whole_settings_with_auto_start(
        &app, &previous, &imported,
    ) {
        crate::app::autostart::WholeSettingsCommitResult::Committed { settings, token } => {
            (settings, token)
        }
        other => panic!("import correction should commit with effective auto_start: {other:?}"),
    };
    crate::app::autostart::reset_auto_start_sync_test_calls();

    assert_eq!(
        returned.image_gen_storage_dir.as_deref(),
        Some("A-import-root"),
        "correction token must not absorb B's private field"
    );
    assert_eq!(
        settings::read(&app)
            .expect("canonical after correction")
            .image_gen_storage_dir
            .as_deref(),
        Some("B-private-root")
    );

    let rollback = crate::app::autostart::rollback_whole_settings_with_auto_start_token(
        &app, &previous, &returned, token,
    );
    assert!(
        matches!(
            &rollback,
            crate::app::autostart::OwnedRollbackResult::Restored
                | crate::app::autostart::OwnedRollbackResult::ConcurrentWinner(_)
        ),
        "owner-aware rollback should complete: {rollback:?}"
    );
    let canonical = settings::read(&app).expect("canonical after rollback");
    assert_eq!(canonical.log_retention_days, previous.log_retention_days);
    assert_eq!(
        canonical.image_gen_storage_dir.as_deref(),
        Some("B-private-root")
    );
}

#[test]
fn config_import_failure_field_rollback_preserves_ordinary_and_rectifier_winners() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider = seed_direct_codex_provider(&test_app, "Before Failed Import");
    let previous = settings::read(&app).expect("previous settings");
    let mut imported = previous.clone();
    imported.preferred_port = previous.preferred_port.saturating_add(1);
    imported.tray_enabled = !previous.tray_enabled;
    imported.auto_start = !previous.auto_start;
    imported.log_retention_days = previous.log_retention_days.saturating_add(5);
    let mut bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    bundle.settings = serde_json::to_string(&imported).expect("import settings");

    let b_retention = previous.log_retention_days.saturating_add(31);
    let b_update =
        serde_json::from_value::<crate::commands::settings::SettingsUpdate>(serde_json::json!({
            "preferredPort": imported.preferred_port,
            "autoStart": previous.auto_start,
            "logRetentionDays": b_retention,
            "failoverMaxAttemptsPerProvider": previous.failover_max_attempts_per_provider,
            "failoverMaxProvidersToTry": previous.failover_max_providers_to_try
        }))
        .expect("B ordinary settings update");
    let b_handle = app.clone();
    let mut b_started = false;
    let mut b_update = Some(b_update);
    set_config_import_db_commit_test_hook(Box::new(move || {
        if b_started {
            return None;
        }
        b_started = true;
        let b_handle = b_handle.clone();
        let b_update = b_update.take().expect("B update only runs once");
        std::thread::spawn(move || {
            let specialized = serde_json::from_value(serde_json::json!({
                "verboseProviderError": true,
                "interceptAnthropicWarmupRequests": true,
                "enableThinkingSignatureRectifier": true,
                "enableThinkingBudgetRectifier": true,
                "enableThinkingEffortConflictRectifier": false,
                "enableGeminiFunctionIdRectifier": false,
                "enableResponseInputRectifier": false,
                "enableBillingHeaderRectifier": false,
                "enableClaudeMetadataUserIdInjection": true,
                "enableResponseFixer": true,
                "responseFixerFixEncoding": true,
                "responseFixerFixSseFormat": true,
                "responseFixerFixTruncatedJson": true,
                "responseFixerMaxJsonDepth": 9,
                "responseFixerMaxFixSize": 12345
            }))
            .expect("B rectifier settings");
            crate::app::settings_service::settings_gateway_rectifier_set_sync(
                &b_handle,
                specialized,
            )
            .expect("B specialized production settings writer");
            tauri::async_runtime::block_on(
                crate::app::settings_service::settings_set_impl_for_test(
                    b_handle.clone(),
                    b_update,
                ),
            )
            .expect("B ordinary production settings writer");
        })
        .join()
        .expect("join B production writer");
        Some("forced database commit failure after B winner".to_string())
    }));

    let error = config_import(&app, &test_app.db, bundle)
        .expect_err("import must fail after B commits settings");
    clear_config_import_db_commit_test_hook();
    assert!(
        error
            .to_string()
            .contains("forced database commit failure after B winner"),
        "unexpected import failure: {error}"
    );

    let canonical = settings::read(&app).expect("canonical after field-aware rollback");
    assert!(!canonical.enable_thinking_effort_conflict_rectifier);
    assert!(!canonical.enable_gemini_function_id_rectifier);
    assert!(!canonical.enable_response_input_rectifier);
    assert_eq!(
        canonical.preferred_port, previous.preferred_port,
        "A-owned preferred_port must be restored"
    );
    assert_eq!(
        canonical.tray_enabled, previous.tray_enabled,
        "A-owned tray_enabled must be restored"
    );
    assert_eq!(
        canonical.log_retention_days, b_retention,
        "B ordinary winner must survive rollback"
    );
    assert_eq!(
        canonical.auto_start, previous.auto_start,
        "B auto_start winner must survive rollback"
    );
    let restored = crate::providers::list_by_cli(&test_app.db, "codex")
        .expect("read providers after rollback");
    assert_eq!(restored.len(), 1);
    assert_eq!(restored[0].provider_uuid, provider.provider_uuid);
}

#[test]
fn config_import_db_commit_failure_same_value_auto_start_aba_skips_whole_snapshot_restore() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous settings");
    let mut imported = previous.clone();
    imported.auto_start = !previous.auto_start;
    imported.log_retention_days = previous.log_retention_days.saturating_add(5);
    let mut bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    bundle.settings = serde_json::to_string(&imported).expect("import settings");

    let b_update =
        serde_json::from_value::<crate::commands::settings::SettingsUpdate>(serde_json::json!({
            "preferredPort": imported.preferred_port,
            "autoStart": imported.auto_start,
            "logRetentionDays": imported.log_retention_days,
            "failoverMaxAttemptsPerProvider": imported.failover_max_attempts_per_provider,
            "failoverMaxProvidersToTry": imported.failover_max_providers_to_try
        }))
        .expect("same-value B ordinary settings update");
    let b_handle = app.clone();
    let mut b_started = false;
    let mut b_update = Some(b_update);
    crate::app::autostart::reset_auto_start_sync_test_calls();
    set_config_import_db_commit_test_hook(Box::new(move || {
        if b_started {
            return None;
        }
        b_started = true;
        let b_handle = b_handle.clone();
        let b_update = b_update.take().expect("B update only runs once");
        std::thread::spawn(move || {
            tauri::async_runtime::block_on(
                crate::app::settings_service::settings_set_impl_for_test(b_handle, b_update),
            )
            .expect("same-value B ordinary production writer");
        })
        .join()
        .expect("join same-value B writer");
        Some("forced database commit failure after same-value whole ABA".to_string())
    }));

    let error = config_import(&app, &test_app.db, bundle)
        .expect_err("database commit failure must roll back after same-value whole ABA");
    clear_config_import_db_commit_test_hook();
    assert!(
        error
            .to_string()
            .contains("forced database commit failure after same-value whole ABA"),
        "unexpected import failure: {error}"
    );

    let canonical = settings::read(&app).expect("canonical after whole ABA rollback");
    assert_eq!(
        canonical.auto_start, imported.auto_start,
        "newer same-value generation must retain auto_start"
    );
    assert_eq!(
        canonical.log_retention_days, previous.log_retention_days,
        "import-owned ordinary field must still roll back"
    );
    assert_eq!(
        crate::app::autostart::auto_start_sync_test_targets()
            .last()
            .copied(),
        Some(imported.auto_start),
        "OS autostart must converge to the same-value generation winner"
    );
}

#[test]
fn config_import_db_commit_failure_same_value_auto_start_aba_keeps_field_winner() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let previous = settings::read(&app).expect("previous settings");
    let mut imported = previous.clone();
    imported.preferred_port = previous.preferred_port.saturating_add(1);
    imported.tray_enabled = !previous.tray_enabled;
    imported.auto_start = !previous.auto_start;
    imported.log_retention_days = previous.log_retention_days.saturating_add(5);
    let mut bundle = make_test_bundle(CONFIG_BUNDLE_SCHEMA_VERSION);
    bundle.settings = serde_json::to_string(&imported).expect("import settings");

    let b_retention = previous.log_retention_days.saturating_add(31);
    let b_update =
        serde_json::from_value::<crate::commands::settings::SettingsUpdate>(serde_json::json!({
            "preferredPort": imported.preferred_port,
            "autoStart": imported.auto_start,
            "logRetentionDays": b_retention,
            "failoverMaxAttemptsPerProvider": imported.failover_max_attempts_per_provider,
            "failoverMaxProvidersToTry": imported.failover_max_providers_to_try
        }))
        .expect("same-value field B ordinary settings update");
    let b_handle = app.clone();
    let mut b_started = false;
    let mut b_update = Some(b_update);
    crate::app::autostart::reset_auto_start_sync_test_calls();
    set_config_import_db_commit_test_hook(Box::new(move || {
        if b_started {
            return None;
        }
        b_started = true;
        let b_handle = b_handle.clone();
        let b_update = b_update.take().expect("B update only runs once");
        std::thread::spawn(move || {
            tauri::async_runtime::block_on(
                crate::app::settings_service::settings_set_impl_for_test(b_handle, b_update),
            )
            .expect("same-value field B ordinary production writer");
        })
        .join()
        .expect("join same-value field B writer");
        Some("forced database commit failure after same-value field ABA".to_string())
    }));

    let error = config_import(&app, &test_app.db, bundle)
        .expect_err("database commit failure must roll back after same-value field ABA");
    clear_config_import_db_commit_test_hook();
    assert!(
        error
            .to_string()
            .contains("forced database commit failure after same-value field ABA"),
        "unexpected import failure: {error}"
    );

    let canonical = settings::read(&app).expect("canonical after field ABA rollback");
    assert_eq!(canonical.preferred_port, previous.preferred_port);
    assert_eq!(canonical.tray_enabled, previous.tray_enabled);
    assert_eq!(canonical.log_retention_days, b_retention);
    assert_eq!(
        canonical.auto_start, imported.auto_start,
        "newer same-value generation must retain auto_start"
    );
    assert_eq!(
        crate::app::autostart::auto_start_sync_test_targets()
            .last()
            .copied(),
        Some(imported.auto_start),
        "OS autostart must converge to the field-aware same-value winner"
    );
}
#[test]
fn validate_bundle_schema_version_accepts_current_version() {
    assert!(super::validate_bundle_schema_version(CONFIG_BUNDLE_SCHEMA_VERSION).is_ok());
    assert!(super::validate_bundle_schema_version(CONFIG_BUNDLE_SCHEMA_VERSION_V5).is_ok());
    assert!(super::validate_bundle_schema_version(CONFIG_BUNDLE_SCHEMA_VERSION_V4).is_ok());
    assert!(super::validate_bundle_schema_version(CONFIG_BUNDLE_SCHEMA_VERSION_V3).is_ok());
    assert!(super::validate_bundle_schema_version(CONFIG_BUNDLE_SCHEMA_VERSION_V2).is_ok());
    assert!(super::validate_bundle_schema_version(CONFIG_BUNDLE_SCHEMA_VERSION_V1).is_ok());
}

#[test]
fn legacy_bundles_restore_proxy_config_and_keep_local_storage_paths() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let db = &test_app.db;
    let provider = seed_direct_codex_provider(&test_app, "Portable Provider");
    let mode = crate::sort_modes::create_mode(db, "Portable Route").expect("create sort mode");
    crate::sort_modes::set_mode_providers_order(db, mode.id, "codex", vec![provider.id])
        .expect("set sort mode members");
    crate::sort_modes::set_active(db, "codex", Some(mode.id)).expect("activate sort mode");

    let mut local = settings::read(&app).expect("local settings");
    local.image_gen_storage_dir = Some("target-local-root".to_string());
    local.image_gen_storage_roots = vec!["target-local-root".to_string()];
    settings::write(&app, &local).expect("seed local paths");
    let mut legacy = serde_json::to_value(config_export(&app, db).expect("source bundle"))
        .expect("serialize source bundle");
    let retired_fields = [
        "workspaces",
        "prompts",
        "mcp_servers",
        "skill_repos",
        "installed_skills",
        "local_skills",
        "image_gen_configs",
    ];
    for field in retired_fields {
        legacy[field] = serde_json::json!([{"legacy_payload": true}]);
    }
    let path = test_app.home.path().join("config-backup.json");
    let path_str = path.to_str().expect("UTF-8 test path");

    for version in CONFIG_BUNDLE_SCHEMA_VERSION_V1..=CONFIG_BUNDLE_SCHEMA_VERSION {
        legacy["schema_version"] = version.into();
        legacy["sort_mode_active"]["codex"] = if version < CONFIG_BUNDLE_SORT_MODE_UUID_MIN_VERSION
        {
            mode.name.as_str().into()
        } else {
            mode.mode_uuid.as_str().into()
        };
        let mut nested = serde_json::to_value(&local).expect("serialize local settings");
        let retention = local.log_retention_days + version;
        nested["log_retention_days"] = retention.into();
        nested["image_gen_storage_dir"] = "source-local-root".into();
        nested["image_gen_storage_roots"] = serde_json::json!(["source-local-root"]);
        if version == CONFIG_BUNDLE_SCHEMA_VERSION_V2 {
            nested["image_gen_storage_roots"] = serde_json::json!({"obsolete": true});
        }
        legacy["settings"] = nested.to_string().into();
        std::fs::write(&path, legacy.to_string()).expect("write legacy bundle");

        let bundle = crate::commands::config_migrate::read_config_import_bundle(path_str)
            .expect("read legacy bundle");
        let result = config_import(&app, db, bundle).expect("import legacy bundle");
        assert_eq!(result.providers_imported, 1, "schema v{version}");
        assert_eq!(result.sort_modes_imported, 1, "schema v{version}");
        let canonical = settings::read(&app).expect("settings after legacy import");
        assert_eq!(canonical.log_retention_days, retention, "schema v{version}");
        assert_eq!(canonical.image_gen_storage_dir, local.image_gen_storage_dir);
        assert_eq!(
            canonical.image_gen_storage_roots,
            local.image_gen_storage_roots
        );
    }

    crate::commands::config_migrate::config_export_to_path(&app, db, &path)
        .expect("write new bundle");
    let exported: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).expect("read export")).expect("export JSON");
    for field in retired_fields {
        assert!(
            exported.get(field).is_none(),
            "unexpected export field {field}"
        );
    }
    let exported_settings: serde_json::Value =
        serde_json::from_str(exported["settings"].as_str().expect("encoded settings"))
            .expect("export settings JSON");
    for field in LOCAL_SETTINGS_KEYS {
        assert!(
            exported_settings.get(field).is_none(),
            "exported local field {field}"
        );
    }
    let bundle = crate::commands::config_migrate::read_config_import_bundle(path_str)
        .expect("read current export");
    let result = config_import(&app, db, bundle).expect("reimport current export");
    assert_eq!(result.providers_imported, 1);
    assert_eq!(result.sort_modes_imported, 1);
    let canonical = settings::read(&app).expect("settings after reimport");
    assert_eq!(canonical.image_gen_storage_dir, local.image_gen_storage_dir);
    assert_eq!(
        canonical.image_gen_storage_roots,
        local.image_gen_storage_roots
    );
}

#[test]
fn config_v5_sort_mode_preflight_rejects_invalid_identity_before_import_lock() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider = seed_direct_codex_provider(&test_app, "Mode Guard");
    let mode =
        crate::sort_modes::create_mode(&test_app.db, "Guard Route").expect("create guard route");
    crate::sort_modes::set_mode_providers_order(&test_app.db, mode.id, "codex", vec![provider.id])
        .expect("set guard member");

    let mut invalid_mode = config_export(&app, &test_app.db).expect("export invalid mode probe");
    invalid_mode.sort_modes[0].mode_uuid = Some("invalid".to_string());
    reset_config_import_lock_attempts_for_test();
    let error =
        config_import(&app, &test_app.db, invalid_mode).expect_err("invalid mode UUID must fail");
    assert_eq!(error.code(), "SEC_INVALID_INPUT");
    assert_eq!(config_import_lock_attempts_for_test(), 0);

    let mut invalid_member = config_export(&app, &test_app.db).expect("export member probe");
    invalid_member.sort_modes[0].providers[0].provider_uuid =
        Some(crate::shared::uuid::new_uuid_v4());
    reset_config_import_lock_attempts_for_test();
    let error = config_import(&app, &test_app.db, invalid_member)
        .expect_err("missing member provider UUID must fail");
    assert_eq!(error.code(), "SEC_INVALID_INPUT");
    assert_eq!(config_import_lock_attempts_for_test(), 0);
}

#[test]
fn config_v5_cross_policy_deserialization_drops_malformed_rules_fail_open() {
    let target_uuid = crate::shared::uuid::new_uuid_v4();
    let raw = serde_json::json!({
        "cli_key": "gemini",
        "provider_uuid": crate::shared::uuid::new_uuid_v4(),
        "provider_cli_key": "Gemini Source",
        "sort_order": 0,
        "enabled": true,
        "cross_provider_model_routing_policy": {
            "enabled": true,
            "rules": [
                {
                    "source_model": "gemini-pro",
                    "target_provider_uuid": target_uuid,
                    "target_reasoning_effort": 512
                },
                {
                    "source_model": "gemini-flash",
                    "source_reasoning_effort": "high",
                    "target_provider_uuid": target_uuid,
                    "target_reasoning_effort": "low"
                }
            ]
        }
    });

    let member: SortModeProviderExport =
        serde_json::from_value(raw).expect("malformed cross rule must not reject member");
    let policy = member
        .cross_provider_model_routing_policy
        .expect("valid cross rules remain");
    assert!(policy.enabled);
    assert_eq!(policy.rules.len(), 1);
    assert_eq!(policy.rules[0].source_model, "gemini-flash");
    assert_eq!(
        policy.rules[0].target_reasoning_effort.as_deref(),
        Some("low")
    );
}

#[test]
fn config_v5_import_preserves_cross_rule_with_missing_target_uuid() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let source = seed_direct_codex_provider(&test_app, "Missing Target Source");
    let target = seed_direct_codex_provider(&test_app, "Missing Target Fixture");
    let mode = crate::sort_modes::create_mode(&test_app.db, "Missing Target Route")
        .expect("create missing target route");
    crate::sort_modes::set_mode_providers_order(
        &test_app.db,
        mode.id,
        "codex",
        vec![source.id, target.id],
    )
    .expect("set missing target route members");

    let missing_target_uuid = crate::shared::uuid::new_uuid_v4();
    let mut bundle = config_export(&app, &test_app.db).expect("export v5 fixture");
    let source_member = bundle
        .sort_modes
        .iter_mut()
        .find(|candidate| candidate.name == "Missing Target Route")
        .and_then(|candidate| {
            candidate.providers.iter_mut().find(|member| {
                member.provider_uuid.as_deref() == Some(source.provider_uuid.as_str())
            })
        })
        .expect("source mode member");
    source_member.cross_provider_model_routing_policy =
        Some(settings::CrossProviderModelRoutingPolicy {
            enabled: true,
            rules: vec![settings::CrossProviderModelRoutingRule {
                source_model: "gpt-source".to_string(),
                source_reasoning_effort: None,
                target_provider_uuid: missing_target_uuid.clone(),
                target_model: Some("gpt-target".to_string()),
                target_reasoning_effort: Some("high".to_string()),
            }],
        });

    config_import(&app, &test_app.db, bundle).expect("import v5 missing target fixture");
    let conn = test_app.db.open_connection().expect("open restored db");
    let raw: String = conn
        .query_row(
            r#"
SELECT member.cross_provider_model_routing_policy_json
FROM sort_mode_providers member
JOIN sort_modes mode ON mode.id = member.mode_id
JOIN providers provider ON provider.id = member.provider_id
WHERE mode.name = 'Missing Target Route' AND provider.provider_uuid = ?1
"#,
            [source.provider_uuid],
            |row| row.get(0),
        )
        .expect("read missing target cross policy");
    let restored: settings::CrossProviderModelRoutingPolicy =
        serde_json::from_str(&raw).expect("parse missing target cross policy");
    assert_eq!(restored.rules.len(), 1);
    assert_eq!(restored.rules[0].target_provider_uuid, missing_target_uuid);
}

#[test]
fn config_v4_sort_mode_import_generates_identity_and_drops_cross_policy() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let source = seed_direct_codex_provider(&test_app, "Legacy Source");
    let target = seed_direct_codex_provider(&test_app, "Legacy Target");
    let mode =
        crate::sort_modes::create_mode(&test_app.db, "Legacy Route").expect("create legacy route");
    crate::sort_modes::set_mode_providers_order(
        &test_app.db,
        mode.id,
        "codex",
        vec![source.id, target.id],
    )
    .expect("set legacy members");
    let mut bundle = config_export(&app, &test_app.db).expect("export v5 fixture");
    let old_mode_uuid = bundle.sort_modes[0].mode_uuid.clone().expect("mode UUID");
    bundle.schema_version = CONFIG_BUNDLE_SCHEMA_VERSION_V4;
    bundle.sort_mode_active.clear();
    bundle.sort_modes[0].mode_uuid = None;
    for member in &mut bundle.sort_modes[0].providers {
        member.provider_uuid = None;
    }
    bundle.sort_modes[0].providers[0].cross_provider_model_routing_policy =
        Some(settings::CrossProviderModelRoutingPolicy {
            enabled: true,
            rules: vec![settings::CrossProviderModelRoutingRule {
                source_model: "gpt-source".to_string(),
                source_reasoning_effort: None,
                target_provider_uuid: target.provider_uuid,
                target_model: None,
                target_reasoning_effort: None,
            }],
        });

    config_import(&app, &test_app.db, bundle).expect("import v4 fixture");
    let conn = test_app.db.open_connection().expect("open restored db");
    let (new_mode_uuid, cross_policy): (String, Option<String>) = conn
        .query_row(
            r#"
SELECT identity.mode_uuid, member.cross_provider_model_routing_policy_json
FROM sort_modes mode
JOIN sort_mode_identities identity ON identity.mode_id = mode.id
JOIN sort_mode_providers member ON member.mode_id = mode.id
JOIN providers provider ON provider.id = member.provider_id
WHERE mode.name = 'Legacy Route' AND provider.name = 'Legacy Source'
"#,
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("read restored legacy route");
    assert!(crate::shared::uuid::is_canonical_uuid_v4(&new_mode_uuid));
    assert_ne!(new_mode_uuid, old_mode_uuid);
    assert!(cross_policy.is_none());
}

#[test]
fn validate_bundle_schema_version_rejects_mismatch() {
    let err = super::validate_bundle_schema_version(CONFIG_BUNDLE_SCHEMA_VERSION + 1)
        .expect_err("schema version should fail");
    assert!(err
        .to_string()
        .contains("SEC_INVALID_INPUT: unsupported config bundle schema_version"));
}

#[test]
fn config_v4_provider_uuid_preflight_rejects_invalid_duplicate_and_broken_sources() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let first = seed_direct_codex_provider(&test_app, "UUID First");
    let second = seed_direct_codex_provider(&test_app, "UUID Second");

    let mut invalid = config_export(&app, &test_app.db).expect("export invalid probe");
    invalid.providers[0].provider_uuid = Some("not-a-uuid".to_string());
    let error = prepare_config_import(invalid)
        .err()
        .expect("invalid UUID must fail");
    assert_eq!(error.code(), "SEC_INVALID_INPUT");

    let mut duplicate = config_export(&app, &test_app.db).expect("export duplicate probe");
    let repeated = duplicate.providers[0].provider_uuid.clone();
    duplicate.providers[1].provider_uuid = repeated;
    let error = prepare_config_import(duplicate)
        .err()
        .expect("duplicate UUID must fail");
    assert_eq!(error.code(), "SEC_INVALID_INPUT");

    let mut missing_source = config_export(&app, &test_app.db).expect("export source probe");
    let target = missing_source
        .providers
        .iter_mut()
        .find(|provider| provider.id == Some(first.id))
        .expect("first provider");
    target.source_provider_id = Some(second.id);
    target.source_provider_uuid = None;
    target.bridge_type = Some("cx2cc".to_string());
    let error = prepare_config_import(missing_source)
        .err()
        .expect("missing source UUID must fail");
    assert_eq!(error.code(), "SEC_INVALID_INPUT");

    let mut standalone = config_export(&app, &test_app.db).expect("export standalone probe");
    let target = standalone
        .providers
        .iter_mut()
        .find(|provider| provider.id == Some(first.id))
        .expect("first provider");
    target.bridge_type = Some("cx2cc".to_string());
    assert!(target.source_provider_id.is_none());
    assert!(target.source_provider_uuid.is_none());
    prepare_config_import(standalone).expect("standalone bridge remains importable");
}

#[test]
fn config_v4_rebinds_local_models_by_provider_uuid() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider = seed_direct_codex_provider(&test_app, "Codex Rebind");
    let catalog = crate::provider_models::manual_upsert(
        &test_app.db,
        provider.id,
        &provider.provider_uuid,
        "grok-4.5",
    )
    .expect("manual model");
    let manual_uuid = catalog.models[0].model_uuid.clone();
    configure_provider_model_capabilities(&test_app, &provider, &manual_uuid);
    let discovered_uuid = crate::shared::uuid::new_uuid_v4();
    {
        let conn = test_app.db.open_connection().expect("open db");
        conn.execute(
            r#"
INSERT INTO provider_models(
  model_uuid, provider_id, remote_model_id, source, stale, last_seen_at, created_at, updated_at
) VALUES (?1, ?2, 'gpt-5', 'discovered', 0, 10, 10, 10)
"#,
            params![discovered_uuid, provider.id],
        )
        .expect("insert discovered model");
        conn.execute(
            r#"
INSERT INTO provider_model_catalogs(
  provider_id, protocol, stale, last_attempt_at, last_success_at, last_error_code
) VALUES (?1, 'openai_compatible', 0, 10, 10, NULL)
"#,
            params![provider.id],
        )
        .expect("insert catalog");
    }

    let mut bundle = config_export(&app, &test_app.db).expect("export v4");
    bundle.schema_version = CONFIG_BUNDLE_SCHEMA_VERSION_V4;
    let exported = bundle
        .providers
        .iter()
        .find(|candidate| candidate.id == Some(provider.id))
        .expect("exported provider");
    assert_eq!(
        exported.provider_uuid.as_deref(),
        Some(provider.provider_uuid.as_str())
    );
    config_import(&app, &test_app.db, bundle).expect("import v4");

    let restored_provider = crate::providers::list_by_cli(&test_app.db, "codex")
        .expect("list providers")
        .into_iter()
        .find(|candidate| candidate.provider_uuid == provider.provider_uuid)
        .expect("restored provider");
    assert_ne!(restored_provider.id, provider.id);
    let restored_catalog = crate::provider_models::get(
        &test_app.db,
        restored_provider.id,
        &restored_provider.provider_uuid,
    )
    .expect("restored catalog");
    assert!(restored_catalog.stale);
    let restored_manual = restored_catalog
        .models
        .iter()
        .find(|model| model.model_uuid == manual_uuid)
        .expect("restored manual model");
    assert_eq!(
        restored_manual.source,
        crate::provider_models::ProviderModelSource::Manual
    );
    assert!(!restored_manual.stale);
    assert!(restored_manual.capabilities_configured);
    assert_eq!(
        restored_manual.supported_reasoning_efforts,
        vec![
            crate::provider_models::ProviderModelReasoningEffort::Low,
            crate::provider_models::ProviderModelReasoningEffort::High,
        ]
    );
    assert_eq!(
        restored_manual.default_reasoning_effort,
        Some(crate::provider_models::ProviderModelReasoningEffort::High)
    );
    assert_eq!(restored_manual.context_window, Some(262_144));
    let restored_discovered = restored_catalog
        .models
        .iter()
        .find(|model| model.model_uuid == discovered_uuid)
        .expect("restored discovered model");
    assert_eq!(
        restored_discovered.source,
        crate::provider_models::ProviderModelSource::Discovered
    );
    assert!(restored_discovered.stale);
}

#[test]
fn v57_archive_survives_model_delete_provider_delete_and_legacy_import() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider_to_delete = seed_direct_codex_provider(&test_app, "Delete provider");
    let provider_to_import = seed_direct_codex_provider(&test_app, "Import provider");
    let read_archive = |conn: &rusqlite::Connection| {
        let mut stmt = conn
            .prepare(
                "SELECT profile_uuid, profile_name, profile_name_key, model_uuid, codex_home_path,
                        content_sha256, created_at, updated_at
                 FROM codex_managed_profiles ORDER BY profile_name_key",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |row| {
                (0..8)
                    .map(|index| row.get::<_, rusqlite::types::Value>(index))
                    .collect::<rusqlite::Result<Vec<_>>>()
            })
            .unwrap();
        rows.collect::<rusqlite::Result<Vec<_>>>().unwrap()
    };

    let mut model_uuids = Vec::new();
    for (provider, name) in [
        (&provider_to_delete, "manual-delete"),
        (&provider_to_delete, "provider-delete"),
        (&provider_to_import, "legacy-import"),
    ] {
        let catalog = crate::provider_models::manual_upsert(
            &test_app.db,
            provider.id,
            &provider.provider_uuid,
            name,
        )
        .unwrap();
        let model = catalog
            .models
            .into_iter()
            .find(|model| model.remote_model_id == name)
            .unwrap();
        model_uuids.push((name, model.model_uuid));
    }

    let conn = test_app.db.open_connection().unwrap();
    conn.execute_batch(
        r#"
DROP TABLE codex_managed_profiles;
CREATE TABLE codex_managed_profiles (
  profile_uuid TEXT PRIMARY KEY,
  profile_name TEXT NOT NULL,
  profile_name_key TEXT NOT NULL UNIQUE,
  model_uuid TEXT NOT NULL,
  codex_home_path TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(model_uuid) REFERENCES provider_models(model_uuid) ON DELETE RESTRICT
);
CREATE INDEX idx_codex_managed_profiles_model_uuid ON codex_managed_profiles(model_uuid);
PRAGMA user_version = 56;
"#,
    )
    .unwrap();
    for (name, model_uuid) in &model_uuids {
        conn.execute(
            "INSERT INTO codex_managed_profiles (
                profile_uuid, profile_name, profile_name_key, model_uuid, codex_home_path,
                content_sha256, created_at, updated_at
             ) VALUES (?1, ?2, ?2, ?3, 'archived-home', 'archived-digest', 100, 200)",
            params![crate::shared::uuid::new_uuid_v4(), name, model_uuid],
        )
        .unwrap();
    }
    let archive = read_archive(&conn);
    assert_eq!(archive.len(), 3);
    assert_eq!(
        conn.query_row(
            "SELECT on_delete FROM pragma_foreign_key_list('codex_managed_profiles')",
            [],
            |row| row.get::<_, String>(0)
        )
        .unwrap(),
        "RESTRICT",
    );
    drop(conn);

    let db = crate::db::init(&app).expect("run all migrations on v56 fixture");
    let conn = db.open_connection().expect("reopen migrated database");
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
            .unwrap(),
        64
    );
    assert_eq!(
        conn.pragma_query_value(None, "foreign_keys", |row| row.get::<_, i64>(0))
            .unwrap(),
        1
    );
    assert_eq!(
        conn.query_row(
            "SELECT COUNT(*) FROM pragma_foreign_key_list('codex_managed_profiles')",
            [],
            |row| row.get::<_, i64>(0)
        )
        .unwrap(),
        0,
    );
    assert_eq!(read_archive(&conn), archive);
    drop(conn);

    let after_delete = crate::provider_models::manual_delete(
        &db,
        provider_to_delete.id,
        &provider_to_delete.provider_uuid,
        &model_uuids[0].1,
    )
    .expect("delete manual model while its profile is archived");
    assert_eq!(after_delete.models.len(), 1);
    assert_eq!(after_delete.models[0].model_uuid, model_uuids[1].1);
    assert_eq!(read_archive(&db.open_connection().unwrap()), archive);

    crate::providers::delete(&db, provider_to_delete.id, false)
        .expect("delete provider whose model still has an archived profile");
    assert_eq!(read_archive(&db.open_connection().unwrap()), archive);

    let mut legacy = config_export(&app, &db).expect("export remaining provider");
    legacy.schema_version = CONFIG_BUNDLE_SCHEMA_VERSION_V3;
    legacy.settings = serde_json::json!({
        "gateway_listen_mode": "wsl_auto",
        "wsl_auto_config": true,
        "codex_home_mode": "legacy-value"
    })
    .to_string();
    config_import(&app, &db, legacy).expect("replace provider from legacy bundle");
    assert_eq!(
        settings::read(&app).unwrap().gateway_listen_mode,
        settings::GatewayListenMode::Localhost,
    );
    let restored = crate::providers::list_by_cli(&db, "codex").unwrap();
    assert_eq!(restored.len(), 1);
    assert_eq!(restored[0].name, provider_to_import.name);
    assert_ne!(restored[0].provider_uuid, provider_to_import.provider_uuid);
    assert!(
        crate::provider_models::get(&db, restored[0].id, &restored[0].provider_uuid)
            .unwrap()
            .models
            .is_empty()
    );
    assert_eq!(read_archive(&db.open_connection().unwrap()), archive);
}

#[test]
fn config_export_and_import_round_trip_provider_transport_settings_and_reject_bridge_override() {
    let test_app = ConfigMigrateTestApp::new();
    let app = test_app.handle();
    let provider = seed_direct_codex_provider(&test_app, "Transport Relay");
    test_app
        .db
        .open_connection()
        .unwrap()
        .execute(
            "UPDATE providers SET upstream_http_protocol = 'http1_only', upstream_request_compression = 'gzip' WHERE id = ?1",
            [provider.id],
        )
        .unwrap();

    let bundle = config_export(&app, &test_app.db).expect("export bundle");
    assert_eq!(
        bundle.providers[0].upstream_http_protocol,
        crate::providers::ProviderHttpProtocol::Http1Only
    );
    assert_eq!(
        bundle.providers[0].upstream_request_compression,
        crate::providers::ProviderRequestCompression::Gzip
    );

    // Clear provider and re-import to confirm round-trip persistence.
    test_app
        .db
        .open_connection()
        .unwrap()
        .execute("DELETE FROM providers", [])
        .unwrap();
    config_import(&app, &test_app.db, bundle).expect("import bundle");
    let imported = crate::providers::list_by_cli(&test_app.db, "codex").unwrap();
    assert_eq!(imported.len(), 1);
    assert_eq!(
        imported[0].upstream_http_protocol,
        crate::providers::ProviderHttpProtocol::Http1Only
    );
    assert_eq!(
        imported[0].upstream_request_compression,
        crate::providers::ProviderRequestCompression::Gzip
    );

    let mut invalid = config_export(&app, &test_app.db).expect("export again");
    invalid.providers[0].bridge_type = Some(crate::providers::CX2CC_BRIDGE_TYPE.to_string());
    let Err(err) = prepare_config_import(invalid) else {
        panic!("bridge provider with transport override must fail preflight");
    };
    assert!(err.to_string().contains("SEC_INVALID_INPUT"));
}
