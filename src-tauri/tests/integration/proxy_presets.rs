use crate::support::TestApp;
use aio_coding_hub_lib::test_support;
use serde_json::json;

#[test]
fn preset_crud_protects_all_references_including_disabled_providers() {
    let app = TestApp::new();
    let app = app.handle();
    test_support::initialize_proxy_runtime_json(&app).unwrap();
    let preset = json!({
        "name": "dEfAuLt",
        "proxyUrl": "http://localhost:8765",
        "username": "unit-user",
        "password": {"mode": "replace", "value": "unit-secret"},
        "bypassRules": [" localhost ", "LOCALHOST."]
    });
    let config = test_support::proxy_preset_upsert_json(&app, preset.clone()).unwrap();
    let uuid = config["presets"][0]["presetUuid"].as_str().unwrap();
    let mut duplicate_name = preset;
    duplicate_name["name"] = json!(" DEFAULT ");
    assert!(test_support::proxy_preset_upsert_json(&app, duplicate_name).is_err());
    assert_eq!(config["presets"][0]["bypassRules"], json!(["localhost"]));
    assert_eq!(config["presets"][0]["passwordConfigured"], true);
    assert!(!config.to_string().contains("unit-secret"));

    let copied = test_support::proxy_preset_duplicate_json(&app, uuid).unwrap();
    assert_eq!(copied["presets"][1]["name"], "dEfAuLt (副本)");
    assert_eq!(
        copied["presets"][1]["bypassRules"],
        config["presets"][0]["bypassRules"]
    );
    assert_eq!(copied["presets"][1]["passwordConfigured"], true);
    let copy_uuid = copied["presets"][1]["presetUuid"].as_str().unwrap();
    assert_ne!(copy_uuid, uuid);

    test_support::proxy_routing_defaults_set_json(
        &app,
        json!({
            "defaultUpstreamProxyUuid": uuid, "appSelfProxyMode": "preset",
            "appSelfProxyPresetUuid": uuid,
        }),
    )
    .unwrap();
    let conn = rusqlite::Connection::open(test_support::db_path(&app).unwrap()).unwrap();
    conn.pragma_update(None, "foreign_keys", true).unwrap();
    for (provider_uuid, cli_key, name, enabled) in [
        ("093ba1bd-6803-4b00-8bbe-ad21d143fe35", "codex", "Z", true),
        ("78bb1ed6-5d0d-42ea-bd99-6171d7310675", "claude", "A", false),
    ] {
        conn.execute(
            "INSERT INTO providers (provider_uuid, cli_key, name, base_url, api_key_plaintext,
             created_at, updated_at, proxy_mode, proxy_preset_uuid, enabled)
             VALUES (?1, ?2, ?3, 'http://unit.invalid', '', 1, 1, 'preset', ?4, ?5)",
            rusqlite::params![provider_uuid, cli_key, name, uuid, enabled],
        )
        .unwrap();
    }
    let blocked = test_support::proxy_preset_delete_json(&app, uuid).unwrap();
    assert_eq!(blocked["deleted"], false);
    assert!(blocked["config"].is_null());
    let refs = &blocked["blockedReferences"];
    assert_eq!(refs["isDefaultUpstream"], true);
    assert_eq!(refs["isAppSelf"], true);
    assert_eq!(refs["providers"].as_array().unwrap().len(), 2);
    assert_eq!(refs["providers"][0]["cliKey"], "claude");
    assert_eq!(refs["providers"][0]["enabled"], false);
    assert_eq!(refs["providers"][1]["cliKey"], "codex");
    assert_eq!(
        test_support::proxy_preset_delete_json(&app, copy_uuid).unwrap()["deleted"],
        true
    );
    assert!(conn
        .execute("DELETE FROM proxy_presets WHERE preset_uuid=?1", [uuid])
        .is_err());
}

#[test]
fn legacy_inline_proxy_is_migrated_once_and_invalid_enabled_proxy_is_diagnosed() {
    for (enabled, url, presets, warning) in [
        (
            true,
            "http://fixture-user:unit%25secret@localhost:8765",
            1,
            false,
        ),
        (
            false,
            "http://fixture-user:unit%25secret@localhost:8765",
            1,
            false,
        ),
        (
            true,
            "ftp://fixture-user:unit%25secret@localhost:8765",
            0,
            true,
        ),
        (true, "http://[::ffff:127.0.0.1]:37123", 0, true),
    ] {
        let app = TestApp::new();
        let app = app.handle();
        let mut settings = test_support::settings_get_json(&app).unwrap();
        settings["upstream_proxy_enabled"] = json!(enabled);
        settings["upstream_proxy_url"] = json!(url);
        test_support::settings_set_json(&app, settings).unwrap();
        let config = test_support::initialize_proxy_runtime_json(&app).unwrap();
        assert_eq!(config["presets"].as_array().unwrap().len(), presets);
        assert_eq!(config["migrationWarning"].is_string(), warning);
        assert!(!config.to_string().contains("unit%25secret"));
        if presets == 1 {
            let preset = &config["presets"][0];
            assert!(!preset["proxyUrl"].as_str().unwrap().contains('@'));
            assert_eq!(preset["username"], "fixture-user");
            assert_eq!(preset["passwordConfigured"], true);
            assert_eq!(preset["bypassRules"], json!([]));
        }
        assert_eq!(
            config["routingDefaults"]["appSelfProxyMode"],
            if enabled && presets == 1 {
                "preset"
            } else {
                "direct"
            }
        );
        let after = test_support::initialize_proxy_runtime_json(&app).unwrap();
        assert_eq!(after, config);
    }
}
