use crate::support;

use support::{json_bool, json_i64};

fn settings_command_update_json(preferred_port: u16) -> serde_json::Value {
    serde_json::json!({
        "preferredPort": preferred_port,
        "autoStart": false,
        "logRetentionDays": 7,
        "failoverMaxAttemptsPerProvider": 5,
        "failoverMaxProvidersToTry": 5
    })
}

fn command_settings(value: &serde_json::Value) -> &serde_json::Value {
    &value["settings"]
}

#[test]
fn settings_read_defaults() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let settings =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");

    // Verify key default values.
    assert_eq!(json_i64(&settings, "preferred_port"), 37123);
    assert!(!json_bool(&settings, "auto_start"));
    assert!(json_bool(&settings, "tray_enabled"));
    assert_eq!(settings["home_usage_period"], serde_json::json!("last15"));
    assert_eq!(json_i64(&settings, "log_retention_days"), 7);
    assert_eq!(json_i64(&settings, "request_log_retention_days"), 7);
    assert_eq!(json_i64(&settings, "failover_max_attempts_per_provider"), 5);
    assert_eq!(json_i64(&settings, "failover_max_providers_to_try"), 5);
    assert_eq!(json_i64(&settings, "circuit_breaker_failure_threshold"), 5);
    assert_eq!(
        json_i64(&settings, "circuit_breaker_open_duration_minutes"),
        30
    );
    assert_eq!(
        settings["update_releases_url"],
        serde_json::json!("https://github.com/KNaiFen/aio-coding-hub/releases")
    );
}

#[test]
fn settings_normalizes_legacy_wsl_auto_and_ignores_removed_fields() {
    let app = support::TestApp::new();
    let handle = app.handle();
    let path = aio_coding_hub_lib::test_support::app_data_dir(&handle)
        .expect("app data dir")
        .join("settings.json");
    std::fs::write(
        &path,
        r#"{"gateway_listen_mode":"wsl_auto","wsl_auto_config":true,"codex_home_mode":"obsolete"}"#,
    )
    .unwrap();

    let settings = aio_coding_hub_lib::test_support::settings_get_json(&handle).unwrap();
    assert_eq!(settings["gateway_listen_mode"], "localhost");
    let persisted: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(persisted["gateway_listen_mode"], "localhost");
    assert!(persisted.get("wsl_auto_config").is_none());
    assert!(persisted.get("codex_home_mode").is_none());

    let mut update = settings_command_update_json(37123);
    update["gatewayListenMode"] = serde_json::json!("invalid");
    let error = aio_coding_hub_lib::test_support::settings_set_via_command_json(&handle, update)
        .expect_err("unknown listen mode must be rejected");
    assert!(error.to_string().contains("unknown variant"));
}

#[test]
fn settings_migrates_legacy_permanent_request_log_retention() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut settings =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");
    settings["schema_version"] = serde_json::json!(59);
    settings["request_log_retention_days"] = serde_json::json!(0);

    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    std::fs::write(
        app_data_dir.join("settings.json"),
        serde_json::to_vec_pretty(&settings).expect("serialize legacy settings"),
    )
    .expect("write legacy settings");
    aio_coding_hub_lib::test_support::clear_settings_cache();

    let migrated =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read migrated");

    assert_eq!(json_i64(&migrated, "schema_version"), 64);
    assert_eq!(json_i64(&migrated, "request_log_retention_days"), 7);

    aio_coding_hub_lib::test_support::clear_settings_cache();
    let persisted =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read persisted");
    assert_eq!(json_i64(&persisted, "request_log_retention_days"), 7);
}

#[test]
fn settings_rejects_zero_request_log_retention_on_write() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut settings =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");
    settings["request_log_retention_days"] = serde_json::json!(0);

    let error = aio_coding_hub_lib::test_support::settings_set_json(&handle, settings)
        .expect_err("zero request-log retention must be rejected");
    assert!(error
        .to_string()
        .contains("request_log_retention_days must be >= 1"));
}

#[test]
fn settings_migrates_legacy_update_releases_url_to_fork() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut settings =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");
    settings["schema_version"] = serde_json::json!(35);
    settings["update_releases_url"] =
        serde_json::json!("https://github.com/dyndynjyxa/aio-coding-hub/releases");

    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    std::fs::write(
        app_data_dir.join("settings.json"),
        serde_json::to_vec_pretty(&settings).expect("serialize legacy settings"),
    )
    .expect("write legacy settings");

    aio_coding_hub_lib::test_support::clear_settings_cache();

    let migrated =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read migrated");

    assert!(
        json_i64(&migrated, "schema_version") >= 36,
        "legacy settings should migrate at least through the release URL fork migration"
    );
    assert_eq!(
        migrated["update_releases_url"],
        serde_json::json!("https://github.com/KNaiFen/aio-coding-hub/releases")
    );
}

#[test]
fn settings_update_and_re_read() {
    let app = support::TestApp::new();
    let handle = app.handle();

    // Read defaults first to get the full structure.
    let defaults =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");

    // Modify a few fields.
    let mut update = defaults;
    update["preferred_port"] = serde_json::json!(38000);
    update["log_retention_days"] = serde_json::json!(7);
    update["failover_max_attempts_per_provider"] = serde_json::json!(3);

    let updated =
        aio_coding_hub_lib::test_support::settings_set_json(&handle, update).expect("update");

    assert_eq!(json_i64(&updated, "preferred_port"), 38000);
    assert_eq!(json_i64(&updated, "log_retention_days"), 7);
    assert_eq!(json_i64(&updated, "failover_max_attempts_per_provider"), 3);

    // Re-read to verify persistence.
    let re_read =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("re-read settings");

    assert_eq!(json_i64(&re_read, "preferred_port"), 38000);
    assert_eq!(json_i64(&re_read, "log_retention_days"), 7);
    assert_eq!(json_i64(&re_read, "failover_max_attempts_per_provider"), 3);
    // Fields not modified should retain their defaults.
    assert!(!json_bool(&re_read, "auto_start"));
    assert!(json_bool(&re_read, "tray_enabled"));
}

#[test]
fn settings_update_preserves_unmodified_fields() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let defaults =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");

    // Update only the port.
    let mut update = defaults.clone();
    update["preferred_port"] = serde_json::json!(39000);

    let updated =
        aio_coding_hub_lib::test_support::settings_set_json(&handle, update).expect("update port");

    assert_eq!(json_i64(&updated, "preferred_port"), 39000);
    // All other fields should match defaults.
    assert_eq!(
        json_i64(&updated, "circuit_breaker_failure_threshold"),
        json_i64(&defaults, "circuit_breaker_failure_threshold")
    );
    assert_eq!(
        json_i64(&updated, "circuit_breaker_open_duration_minutes"),
        json_i64(&defaults, "circuit_breaker_open_duration_minutes")
    );
    assert_eq!(
        json_bool(&updated, "auto_start"),
        json_bool(&defaults, "auto_start")
    );
}

#[test]
fn settings_cache_does_not_leak_across_distinct_app_paths() {
    {
        let app = support::TestApp::new();
        let handle = app.handle();

        let mut update =
            aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");
        update["preferred_port"] = serde_json::json!(39001);

        let persisted =
            aio_coding_hub_lib::test_support::settings_set_json(&handle, update).expect("update");
        assert_eq!(json_i64(&persisted, "preferred_port"), 39001);
    }

    {
        let app = support::TestApp::new();
        let handle = app.handle();

        let settings =
            aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");
        assert_eq!(
            json_i64(&settings, "preferred_port"),
            37123,
            "settings cache should be scoped by settings.json path"
        );
    }
}

#[test]
fn settings_set_blocks_when_settings_json_is_corrupted() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    std::fs::create_dir_all(&app_data_dir).expect("create app data dir");
    let settings_path = app_data_dir.join("settings.json");
    std::fs::write(&settings_path, "{invalid json").expect("write corrupted settings");

    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(
        &handle,
        settings_command_update_json(38000),
    )
    .expect_err("settings_set should fail on corrupted settings.json");

    let err_text = err.to_string();
    assert!(
        err_text.contains("SETTINGS_RECOVERY_REQUIRED"),
        "unexpected error: {err_text}"
    );
    assert!(
        err_text.contains("invalid settings.json"),
        "unexpected error: {err_text}"
    );

    let content = std::fs::read_to_string(&settings_path).expect("read corrupted settings");
    assert_eq!(content, "{invalid json");
}

#[test]
fn settings_set_reports_recovery_and_preserves_snapshot_when_atomic_backup_fails() {
    let app = support::TestApp::new();
    let handle = app.handle();
    let before =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");
    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    let settings_path = app_data_dir.join("settings.json");
    let before_bytes = std::fs::read(&settings_path).expect("read persisted settings");
    let backup_path = app_data_dir.join("settings.json.bak");
    std::fs::create_dir_all(&backup_path).expect("create backup directory failure fixture");

    let mut update = settings_command_update_json(38001);
    update["autoStart"] = serde_json::json!(true);
    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(&handle, update)
        .expect_err("atomic settings backup failure must surface");
    let err_text = err.to_string();
    assert!(
        err_text.contains("SETTINGS_RECOVERY_REQUIRED"),
        "persistence failure must be recoverable: {err_text}"
    );
    assert!(
        err_text.contains("failed to create settings backup"),
        "unexpected persistence error: {err_text}"
    );
    assert_eq!(
        std::fs::read(&settings_path).expect("read unchanged settings"),
        before_bytes,
        "failed persistence must preserve the last durable settings bytes"
    );
    assert!(
        !settings_path.with_file_name("settings.json.tmp").exists(),
        "failed persistence must clean its temporary file"
    );
    assert!(
        backup_path.is_dir(),
        "failure fixture must remain a directory"
    );
    let after = aio_coding_hub_lib::test_support::settings_get_json(&handle)
        .expect("read settings after failure");
    assert_eq!(
        after, before,
        "failed persistence must not change canonical settings"
    );

    std::fs::remove_dir_all(&backup_path).expect("remove backup failure fixture");
}

#[test]
fn settings_set_aggregates_finalize_and_restore_failures_and_keeps_backup_bytes() {
    let app = support::TestApp::new();
    let handle = app.handle();
    let _ = aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("seed settings");
    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    let settings_path = app_data_dir.join("settings.json");
    let before_bytes = std::fs::read(&settings_path).expect("read durable settings");
    let backup_path = app_data_dir.join("settings.json.bak");
    let tmp_path = app_data_dir.join("settings.json.tmp");

    aio_coding_hub_lib::test_support::set_settings_finalize_restore_failpoint_for_tests(true);
    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(
        &handle,
        settings_command_update_json(38002),
    )
    .expect_err("finalize and restore failpoint must surface recovery");
    let err_text = err.to_string();
    assert!(
        err_text.contains("SETTINGS_RECOVERY_REQUIRED"),
        "error classification missing: {err_text}"
    );
    assert!(
        err_text.contains("failed to finalize settings")
            && err_text.contains("failed to restore canonical settings"),
        "both finalize and restore failures must be aggregated: {err_text}"
    );
    assert!(
        settings_path.is_dir(),
        "canonical blocker must remain observable"
    );
    assert_eq!(
        std::fs::read(&backup_path).expect("durable backup bytes"),
        before_bytes,
        "at least the previous durable settings bytes must remain in backup"
    );
    assert!(!tmp_path.exists(), "writer-owned temp must be cleaned");
    assert!(
        !settings_path.is_file(),
        "canonical must not be claimed usable"
    );

    std::fs::remove_dir_all(&settings_path).expect("remove injected canonical blocker");
    std::fs::remove_file(&backup_path).expect("remove retained backup fixture");
}

#[test]
fn settings_set_finalize_failure_restores_canonical_and_cleans_writer_temp() {
    let app = support::TestApp::new();
    let handle = app.handle();
    let _ = aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("seed settings");
    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    let settings_path = app_data_dir.join("settings.json");
    let before_bytes = std::fs::read(&settings_path).expect("read durable settings");
    let backup_path = app_data_dir.join("settings.json.bak");
    let tmp_path = app_data_dir.join("settings.json.tmp");

    aio_coding_hub_lib::test_support::set_settings_finalize_failpoint_for_tests(true);
    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(
        &handle,
        settings_command_update_json(38003),
    )
    .expect_err("finalize failpoint must surface the original finalize error");
    let err_text = err.to_string();
    assert!(
        err_text.contains("failed to finalize settings"),
        "unexpected error: {err_text}"
    );
    assert!(
        !err_text.contains("failed to restore canonical settings"),
        "restore succeeded and must not be reported as failed: {err_text}"
    );
    assert!(
        err_text.starts_with("SETTINGS_PERSISTENCE_FAILED:"),
        "finalize-only restore-success must use the ordinary structured persistence code: {err_text}"
    );
    assert_eq!(
        std::fs::read(&settings_path).expect("restored canonical bytes"),
        before_bytes
    );
    assert!(!backup_path.exists(), "restored backup must be consumed");
    assert!(
        !tmp_path.exists(),
        "writer-owned temp must be cleaned after restore"
    );
}

#[test]
fn settings_read_rejects_oversized_settings_json() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    std::fs::create_dir_all(&app_data_dir).expect("create app data dir");
    let settings_path = app_data_dir.join("settings.json");
    std::fs::write(&settings_path, vec![b'x'; 1024 * 1024 + 1]).expect("write oversized settings");

    let err =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect_err("read should fail");
    let err_text = err.to_string();
    assert!(
        err_text.contains("too large"),
        "unexpected error: {err_text}"
    );
}

#[test]
fn settings_write_rejects_oversized_serialized_settings_json() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut settings =
        aio_coding_hub_lib::test_support::settings_get_json(&handle).expect("read defaults");
    settings["gateway_custom_listen_address"] = serde_json::json!("x".repeat(1024 * 1024 + 1));

    let err = aio_coding_hub_lib::test_support::settings_set_json(&handle, settings)
        .expect_err("oversized serialized settings should fail");
    let err_text = err.to_string();
    assert!(
        err_text.contains("settings.json too large"),
        "unexpected error: {err_text}"
    );
}

#[test]
fn gateway_check_port_available_fails_when_settings_json_is_corrupted() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let app_data_dir =
        aio_coding_hub_lib::test_support::app_data_dir(&handle).expect("app data dir");
    std::fs::create_dir_all(&app_data_dir).expect("create app data dir");
    let settings_path = app_data_dir.join("settings.json");
    std::fs::write(&settings_path, "{invalid json").expect("write corrupted settings");

    let err = aio_coding_hub_lib::test_support::gateway_check_port_available_json(&handle, 37123)
        .expect_err("gateway_check_port_available should fail");

    let err_text = err.to_string();
    assert!(
        err_text.contains("invalid settings.json"),
        "unexpected error: {err_text}"
    );
}

#[test]
fn legacy_proxy_fields_survive_settings_save_without_changing_proxy_routes() {
    let app = support::TestApp::new();
    let handle = app.handle();
    let mut persisted = aio_coding_hub_lib::test_support::settings_get_json(&handle).unwrap();
    persisted["upstream_proxy_enabled"] = serde_json::json!(true);
    persisted["upstream_proxy_url"] = serde_json::json!("http://127.0.0.1:7890");
    persisted["upstream_proxy_username"] = serde_json::json!("fixture-user");
    persisted["upstream_proxy_password"] = serde_json::json!("synthetic-secret");
    aio_coding_hub_lib::test_support::settings_set_json(&handle, persisted).unwrap();
    let initial = aio_coding_hub_lib::test_support::initialize_proxy_runtime_json(&handle).unwrap();
    assert_eq!(initial["presets"][0]["bypassRules"], serde_json::json!([]));
    assert_eq!(initial["presets"][0]["passwordConfigured"], true);
    assert!(!initial.to_string().contains("synthetic-secret"));

    let mut update = settings_command_update_json(38000);
    update["upstreamProxyEnabled"] = serde_json::json!(false);
    update["upstreamProxyUrl"] = serde_json::json!("ftp://invalid");
    let result =
        aio_coding_hub_lib::test_support::settings_set_via_command_json(&handle, update).unwrap();
    let view = command_settings(&result);
    for key in [
        "upstream_proxy_enabled",
        "upstream_proxy_url",
        "upstream_proxy_username",
        "upstream_proxy_password_configured",
    ] {
        assert!(view.get(key).is_none());
    }
    let disk = aio_coding_hub_lib::test_support::settings_get_json(&handle).unwrap();
    assert_eq!(disk["upstream_proxy_enabled"], true);
    assert_eq!(disk["upstream_proxy_url"], "http://127.0.0.1:7890");
    assert!(disk["upstream_proxy_password"].as_str() == Some("synthetic-secret"));
    let after = aio_coding_hub_lib::test_support::initialize_proxy_runtime_json(&handle).unwrap();
    assert_eq!(after, initial);
}

#[test]
fn settings_set_via_command_rejects_oversized_cx2cc_fallback_model() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut update = settings_command_update_json(38000);
    update["cx2CcFallbackModelMain"] = serde_json::json!("x".repeat(129));

    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(&handle, update)
        .expect_err("oversized cx2cc fallback model should fail");
    let err_text = err.to_string();
    assert!(
        err_text.contains("cx2cc_fallback_model_main must be <="),
        "unexpected error: {err_text}"
    );
}

#[test]
fn settings_set_via_command_rejects_excessive_failover_product() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut update = settings_command_update_json(38000);
    update["failoverMaxAttemptsPerProvider"] = serde_json::json!(20);
    update["failoverMaxProvidersToTry"] = serde_json::json!(20);

    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(&handle, update)
        .expect_err("excessive failover product should fail");
    let err_text = err.to_string();
    assert!(
        err_text.contains("failover limits too high"),
        "unexpected error: {err_text}"
    );
}

#[test]
fn settings_set_via_command_rejects_invalid_custom_listen_address() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut update = settings_command_update_json(38000);
    update["gatewayListenMode"] = serde_json::json!("custom");
    update["gatewayCustomListenAddress"] = serde_json::json!("http://127.0.0.1:37123");

    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(&handle, update)
        .expect_err("invalid custom listen address should fail");
    let err_text = err.to_string();
    assert!(
        err_text.contains("custom listen address must be host or host:port"),
        "unexpected error: {err_text}"
    );
}

#[test]
fn settings_set_via_command_rejects_invalid_update_releases_url() {
    let app = support::TestApp::new();
    let handle = app.handle();

    let mut update = settings_command_update_json(38000);
    update["updateReleasesUrl"] = serde_json::json!("ftp://example.invalid/releases");

    let err = aio_coding_hub_lib::test_support::settings_set_via_command_json(&handle, update)
        .expect_err("invalid update releases url should fail");
    let err_text = err.to_string();
    assert!(
        err_text.contains("update_releases_url must use http or https"),
        "unexpected error: {err_text}"
    );
}
