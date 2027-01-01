use super::queries::{get_source_provider_for_gateway, pool_order_set};
use super::types::CX2CC_BRIDGE_TYPE;
use super::*;
use crate::sort_modes::create_mode;
use rusqlite::{params, OptionalExtension};

// -- ClaudeModels::map_model --

#[test]
fn claude_models_no_config_keeps_original() {
    let models = ClaudeModels::default();
    assert_eq!(
        models.map_model("claude-sonnet-4", false),
        "claude-sonnet-4"
    );
}

#[test]
fn claude_models_type_slot_prevents_thinking_reasoning_override() {
    let models = ClaudeModels {
        main_model: Some("glm-main".to_string()),
        reasoning_model: Some("glm-thinking".to_string()),
        haiku_model: Some("claude-haiku-4-5-20251001".to_string()),
        sonnet_model: Some("glm-sonnet".to_string()),
        opus_model: Some("glm-opus".to_string()),
    }
    .normalized();

    assert_eq!(
        models.map_model("claude-haiku-4-5-20251001", true),
        "claude-haiku-4-5-20251001"
    );
    assert_eq!(models.map_model("claude-sonnet-4", true), "glm-sonnet");
    assert_eq!(models.map_model("claude-opus-4", true), "glm-opus");
}

#[test]
fn claude_models_thinking_uses_reasoning_for_unknown_model() {
    let models = ClaudeModels {
        main_model: Some("glm-main".to_string()),
        reasoning_model: Some("glm-thinking".to_string()),
        haiku_model: Some("glm-haiku".to_string()),
        sonnet_model: Some("glm-sonnet".to_string()),
        opus_model: Some("glm-opus".to_string()),
    }
    .normalized();

    assert_eq!(models.map_model("some-unknown-model", true), "glm-thinking");
}

#[test]
fn claude_models_type_slot_selected_by_substring() {
    let models = ClaudeModels {
        main_model: Some("glm-main".to_string()),
        haiku_model: Some("glm-haiku".to_string()),
        sonnet_model: Some("glm-sonnet".to_string()),
        opus_model: Some("glm-opus".to_string()),
        ..Default::default()
    }
    .normalized();

    assert_eq!(models.map_model("claude-haiku-4", false), "glm-haiku");
    assert_eq!(models.map_model("claude-sonnet-4", false), "glm-sonnet");
    assert_eq!(models.map_model("claude-opus-4", false), "glm-opus");
}

#[test]
fn claude_models_falls_back_to_main_model() {
    let models = ClaudeModels {
        main_model: Some("glm-main".to_string()),
        ..Default::default()
    }
    .normalized();

    assert_eq!(models.map_model("some-unknown-model", false), "glm-main");
}

// -- ClaudeModels::has_any --

#[test]
fn claude_models_has_any_false_for_default() {
    assert!(!ClaudeModels::default().has_any());
}

#[test]
fn claude_models_has_any_true_with_main_model() {
    let models = ClaudeModels {
        main_model: Some("test".to_string()),
        ..Default::default()
    };
    assert!(models.has_any());
}

// -- normalize_model_slot --

#[test]
fn normalize_model_slot_trims_whitespace() {
    assert_eq!(
        normalize_model_slot(Some("  model-name  ".to_string())),
        Some("model-name".to_string())
    );
}

#[test]
fn normalize_model_slot_returns_none_for_empty() {
    assert!(normalize_model_slot(Some("".to_string())).is_none());
}

#[test]
fn normalize_model_slot_returns_none_for_whitespace_only() {
    assert!(normalize_model_slot(Some("   ".to_string())).is_none());
}

#[test]
fn normalize_model_slot_returns_none_for_none() {
    assert!(normalize_model_slot(None).is_none());
}

#[test]
fn normalize_model_slot_truncates_long_names() {
    let long_name = "a".repeat(MAX_MODEL_NAME_LEN + 50);
    let result = normalize_model_slot(Some(long_name));
    assert_eq!(result.as_ref().map(|s| s.len()), Some(MAX_MODEL_NAME_LEN));
}

#[test]
fn normalize_model_slot_truncates_multibyte_without_panic() {
    let long_name = "模".repeat(MAX_MODEL_NAME_LEN + 1);
    let result = normalize_model_slot(Some(long_name)).expect("normalized model");
    assert_eq!(result.chars().count(), MAX_MODEL_NAME_LEN);
}

#[test]
fn get_source_provider_for_gateway_allows_cross_cli_codex_bridge_sources() {
    let temp = tempfile::tempdir().expect("tempdir");
    let db_path = temp.path().join("providers.sqlite3");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut claude_params = default_provider_params("Claude source");
    claude_params.base_urls = vec!["https://api.anthropic.com/v1".to_string()];
    let claude_source = upsert(&db, claude_params).expect("insert claude source");

    let mut codex_params = default_provider_params("Codex source");
    codex_params.cli_key = "codex".to_string();
    codex_params.base_urls = vec!["https://codex.example.com/v1".to_string()];
    let codex_source = upsert(&db, codex_params).expect("insert codex source");

    let (chat_source, chat_cli_key) =
        get_source_provider_for_gateway(&db, claude_source.id, CODEX_TO_OPENAI_CHAT_BRIDGE_TYPE)
            .expect("chat bridge source");
    assert_eq!(chat_source.id, claude_source.id);
    assert_eq!(chat_cli_key, "claude");

    let (anthropic_source, anthropic_cli_key) = get_source_provider_for_gateway(
        &db,
        codex_source.id,
        CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE,
    )
    .expect("anthropic bridge source");
    assert_eq!(anthropic_source.id, codex_source.id);
    assert_eq!(anthropic_cli_key, "codex");
}

#[test]
fn get_source_provider_for_gateway_rejects_disabled_source_for_codex_bridge() {
    let temp = tempfile::tempdir().expect("tempdir");
    let db_path = temp.path().join("providers-disabled-source.sqlite3");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut source_params = default_provider_params("Disabled Codex source");
    source_params.cli_key = "codex".to_string();
    source_params.enabled = false;
    let source = upsert(&db, source_params).expect("insert codex source");

    let err =
        get_source_provider_for_gateway(&db, source.id, CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE)
            .expect_err("codex responses bridge should reject disabled source");

    assert!(err.to_string().contains("source provider not found"));
}

#[test]
fn get_source_provider_for_gateway_keeps_cx2cc_codex_source_requirement() {
    let temp = tempfile::tempdir().expect("tempdir");
    let db_path = temp.path().join("providers.sqlite3");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut claude_params = default_provider_params("Claude source");
    claude_params.base_urls = vec!["https://api.anthropic.com/v1".to_string()];
    let claude_source = upsert(&db, claude_params).expect("insert claude source");

    let err = get_source_provider_for_gateway(&db, claude_source.id, CX2CC_BRIDGE_TYPE)
        .expect_err("cx2cc should still reject non-codex source");
    assert!(err.to_string().contains("source provider not found"));
}

#[test]
fn get_source_provider_for_gateway_keeps_cx2cc_source_enabled_requirement() {
    let temp = tempfile::tempdir().expect("tempdir");
    let db_path = temp.path().join("providers-cx2cc-disabled-source.sqlite3");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut source_params = default_provider_params("Disabled Codex source");
    source_params.cli_key = "codex".to_string();
    source_params.enabled = false;
    let source = upsert(&db, source_params).expect("insert codex source");

    let err = get_source_provider_for_gateway(&db, source.id, CX2CC_BRIDGE_TYPE)
        .expect_err("cx2cc should still reject disabled source");
    assert!(err.to_string().contains("source provider not found"));
}

// -- ModelMapping JSON compatibility --

#[test]
fn model_mapping_from_json_reads_legacy_flat_exact_mapping() {
    let mapping =
        model_mapping_from_json(r#"{" gpt-5.5 ":" deepseek-chat ","":"ignored","gpt-5.4":""}"#);

    assert_eq!(mapping.default_model, None);
    assert_eq!(mapping.exact.len(), 1);
    assert_eq!(
        mapping.exact.get("gpt-5.5"),
        Some(&"deepseek-chat".to_string())
    );
}

#[test]
fn model_mapping_from_json_reads_structured_mapping() {
    let mapping = model_mapping_from_json(
        r#"{"default_model":" deepseek-reasoner ","exact":{" gpt-5.5 ":" deepseek-chat "}}"#,
    );

    assert_eq!(mapping.default_model.as_deref(), Some("deepseek-reasoner"));
    assert_eq!(
        mapping.exact.get("gpt-5.5"),
        Some(&"deepseek-chat".to_string())
    );
}

// -- DailyResetMode::parse --

#[test]
fn daily_reset_mode_parse_fixed() {
    let mode = DailyResetMode::parse("fixed").unwrap();
    assert_eq!(mode.as_str(), "fixed");
}

#[test]
fn daily_reset_mode_parse_rolling() {
    let mode = DailyResetMode::parse("rolling").unwrap();
    assert_eq!(mode.as_str(), "rolling");
}

#[test]
fn daily_reset_mode_parse_invalid() {
    assert!(DailyResetMode::parse("invalid").is_none());
}

#[test]
fn daily_reset_mode_parse_trims_whitespace() {
    assert!(DailyResetMode::parse(" fixed ").is_some());
}

// -- ProviderBaseUrlMode::parse --

#[test]
fn base_url_mode_parse_order() {
    let mode = ProviderBaseUrlMode::parse("order").unwrap();
    assert_eq!(mode.as_str(), "order");
}

#[test]
fn base_url_mode_parse_ping() {
    let mode = ProviderBaseUrlMode::parse("ping").unwrap();
    assert_eq!(mode.as_str(), "ping");
}

#[test]
fn base_url_mode_parse_invalid() {
    assert!(ProviderBaseUrlMode::parse("random").is_none());
}

// -- parse_reset_time_hms --

#[test]
fn parse_reset_time_valid_hm() {
    assert_eq!(parse_reset_time_hms("08:30"), Some((8, 30, 0)));
}

#[test]
fn parse_reset_time_valid_hms() {
    assert_eq!(parse_reset_time_hms("23:59:59"), Some((23, 59, 59)));
}

#[test]
fn parse_reset_time_single_digit_hour() {
    assert_eq!(parse_reset_time_hms("8:30"), Some((8, 30, 0)));
}

#[test]
fn parse_reset_time_midnight() {
    assert_eq!(parse_reset_time_hms("00:00"), Some((0, 0, 0)));
}

#[test]
fn parse_reset_time_rejects_invalid_hour() {
    assert!(parse_reset_time_hms("25:00").is_none());
}

#[test]
fn parse_reset_time_rejects_invalid_minute() {
    assert!(parse_reset_time_hms("12:60").is_none());
}

#[test]
fn parse_reset_time_rejects_empty() {
    assert!(parse_reset_time_hms("").is_none());
}

#[test]
fn parse_reset_time_rejects_no_colon() {
    assert!(parse_reset_time_hms("1234").is_none());
}

#[test]
fn parse_reset_time_rejects_three_digit_hour() {
    assert!(parse_reset_time_hms("123:00").is_none());
}

// -- normalize_reset_time_hms_lossy --

#[test]
fn normalize_reset_time_lossy_valid_input() {
    assert_eq!(normalize_reset_time_hms_lossy("8:30"), "08:30:00");
}

#[test]
fn normalize_reset_time_lossy_invalid_falls_back() {
    assert_eq!(normalize_reset_time_hms_lossy("invalid"), "00:00:00");
}

// -- normalize_reset_time_hms_strict --

#[test]
fn normalize_reset_time_strict_valid_input() {
    assert_eq!(
        normalize_reset_time_hms_strict("daily_reset_time", "8:30").unwrap(),
        "08:30:00"
    );
}

#[test]
fn normalize_reset_time_strict_rejects_invalid() {
    assert!(normalize_reset_time_hms_strict("daily_reset_time", "invalid").is_err());
}

// -- validate_limit_usd --

#[test]
fn validate_limit_usd_none_passes() {
    assert_eq!(validate_limit_usd("test", None).unwrap(), None);
}

#[test]
fn validate_limit_usd_zero_passes() {
    assert_eq!(validate_limit_usd("test", Some(0.0)).unwrap(), Some(0.0));
}

#[test]
fn validate_limit_usd_positive_passes() {
    assert_eq!(
        validate_limit_usd("test", Some(100.0)).unwrap(),
        Some(100.0)
    );
}

#[test]
fn validate_limit_usd_rejects_negative() {
    assert!(validate_limit_usd("test", Some(-1.0)).is_err());
}

#[test]
fn validate_limit_usd_rejects_infinity() {
    assert!(validate_limit_usd("test", Some(f64::INFINITY)).is_err());
}

#[test]
fn validate_limit_usd_rejects_nan() {
    assert!(validate_limit_usd("test", Some(f64::NAN)).is_err());
}

#[test]
fn validate_limit_usd_rejects_over_max() {
    assert!(validate_limit_usd("test", Some(MAX_LIMIT_USD + 1.0)).is_err());
}

#[test]
fn validate_limit_usd_accepts_max() {
    assert_eq!(
        validate_limit_usd("test", Some(MAX_LIMIT_USD)).unwrap(),
        Some(MAX_LIMIT_USD)
    );
}

// -- normalize_base_urls --

#[test]
fn normalize_base_urls_valid_single() {
    let result = normalize_base_urls(vec!["https://api.example.com".to_string()]).unwrap();
    assert_eq!(result, vec!["https://api.example.com"]);
}

#[test]
fn normalize_base_urls_deduplicates() {
    let result = normalize_base_urls(vec![
        "https://api.example.com".to_string(),
        "https://api.example.com".to_string(),
    ])
    .unwrap();
    assert_eq!(result.len(), 1);
}

#[test]
fn normalize_base_urls_trims_whitespace() {
    let result = normalize_base_urls(vec!["  https://api.example.com  ".to_string()]).unwrap();
    assert_eq!(result, vec!["https://api.example.com"]);
}

#[test]
fn normalize_base_urls_skips_empty_entries() {
    let result = normalize_base_urls(vec![
        "".to_string(),
        "https://api.example.com".to_string(),
        "  ".to_string(),
    ])
    .unwrap();
    assert_eq!(result, vec!["https://api.example.com"]);
}

#[test]
fn normalize_base_urls_rejects_all_empty() {
    assert!(normalize_base_urls(vec!["".to_string(), "  ".to_string()]).is_err());
}

#[test]
fn normalize_base_urls_rejects_invalid_url() {
    assert!(normalize_base_urls(vec!["not a url".to_string()]).is_err());
}

#[test]
fn normalize_base_urls_rejects_too_many_urls() {
    let urls: Vec<String> = (0..=MAX_PROVIDER_BASE_URLS)
        .map(|idx| format!("https://api-{idx}.example.com"))
        .collect();
    let err = normalize_base_urls(urls).expect_err("too many urls");
    assert!(err.to_string().contains("base_urls must contain at most"));
}

#[test]
fn normalize_base_urls_rejects_overlong_url() {
    let url = format!(
        "https://example.com/{}",
        "a".repeat(MAX_PROVIDER_BASE_URL_CHARS)
    );
    let err = normalize_base_urls(vec![url]).expect_err("overlong url");
    assert!(err.to_string().contains("base_url must be at most"));
}

// -- base_urls_from_row --

#[test]
fn base_urls_from_row_parses_json_array() {
    let result = base_urls_from_row(
        "https://fallback.com",
        r#"["https://a.com","https://b.com"]"#,
    );
    assert_eq!(result, vec!["https://a.com", "https://b.com"]);
}

#[test]
fn base_urls_from_row_falls_back_to_base_url() {
    let result = base_urls_from_row("https://fallback.com", "[]");
    assert_eq!(result, vec!["https://fallback.com"]);
}

#[test]
fn base_urls_from_row_handles_invalid_json() {
    let result = base_urls_from_row("https://fallback.com", "not json");
    assert_eq!(result, vec!["https://fallback.com"]);
}

#[test]
fn base_urls_from_row_deduplicates() {
    let result = base_urls_from_row("", r#"["https://a.com","https://a.com","https://b.com"]"#);
    assert_eq!(result, vec!["https://a.com", "https://b.com"]);
}

#[test]
fn base_urls_from_row_returns_empty_vec_when_all_empty() {
    let result = base_urls_from_row("", "[]");
    assert!(result.is_empty());
}

// -- claude_models_from_json --

#[test]
fn claude_models_from_json_valid() {
    let models = claude_models_from_json(r#"{"main_model":"test-model"}"#);
    assert_eq!(models.main_model, Some("test-model".to_string()));
}

#[test]
fn claude_models_from_json_invalid_returns_default() {
    let models = claude_models_from_json("not json");
    assert!(!models.has_any());
}

#[test]
fn claude_models_from_json_empty_object() {
    let models = claude_models_from_json("{}");
    assert!(!models.has_any());
}

fn default_provider_params(name: &str) -> ProviderUpsertParams {
    ProviderUpsertParams {
        proxy_mode: None,
        proxy_preset_uuid: None,
        upstream_http_protocol: None,
        upstream_request_compression: None,
        custom_headers: None,
        provider_id: None,
        cli_key: "claude".to_string(),
        name: name.to_string(),
        base_urls: vec!["https://api.example.com".to_string()],
        base_url_mode: ProviderBaseUrlMode::Order,
        auth_mode: Some(ProviderAuthMode::ApiKey),
        api_key: Some("sk-test".to_string()),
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
        daily_reset_mode: Some(DailyResetMode::Fixed),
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
    }
}

#[test]
fn oauth_policy_upsert_preserves_clears_and_validates_against_final_transport() {
    use crate::domain::provider_oauth_limits as quota;
    let dir = tempfile::tempdir().unwrap();
    let db = crate::db::init_for_tests(&dir.path().join("oauth-policy.db")).unwrap();
    let mut input = default_provider_params("quota policy");
    input.cli_key = "codex".into();
    input.auth_mode = Some(ProviderAuthMode::Oauth);
    input.oauth_min_remaining_percent = Some(25.0);
    input.oauth_use_credits = Some(true);
    let provider = upsert(&db, input.clone()).unwrap();
    assert_eq!(provider.oauth_min_remaining_percent, Some(25.0));
    assert!(provider.oauth_use_credits);

    input.provider_id = Some(provider.id);
    input.auth_mode = None;
    input.base_urls.clear();
    input.oauth_min_remaining_percent = None;
    input.oauth_use_credits = None;
    let preserved = upsert(&db, input.clone()).unwrap();
    assert_eq!(preserved.oauth_min_remaining_percent, Some(25.0));
    assert!(preserved.oauth_use_credits);
    input.oauth_min_remaining_percent_specified = true;
    input.oauth_use_credits = Some(false);
    let cleared = upsert(&db, input.clone()).unwrap();
    assert_eq!(cleared.oauth_min_remaining_percent, None);
    assert!(!cleared.oauth_use_credits);

    for invalid in [f64::INFINITY, f64::NAN, -1.0, 100.1] {
        input.oauth_min_remaining_percent = Some(invalid);
        assert_eq!(
            upsert(&db, input.clone()).unwrap_err().code(),
            "SEC_INVALID_INPUT"
        );
    }
    input.oauth_min_remaining_percent = Some(10.0);
    input.oauth_use_credits = Some(true);
    upsert(&db, input.clone()).unwrap();
    quota::save_exhausted_snapshot(&db, provider.id, None).unwrap();
    input.auth_mode = Some(ProviderAuthMode::ApiKey);
    input.base_urls = vec!["https://example.invalid".into()];
    assert_eq!(
        upsert(&db, input.clone()).unwrap_err().code(),
        "SEC_INVALID_INPUT"
    );
    input.oauth_min_remaining_percent = None;
    input.oauth_use_credits = None;
    let api = upsert(&db, input).unwrap();
    assert_eq!(api.oauth_min_remaining_percent, None);
    assert!(!api.oauth_use_credits);
    assert!(quota::get_cached_limits(&db, api.id).unwrap().is_none());

    let mut claude = default_provider_params("Claude credits rejected");
    claude.auth_mode = Some(ProviderAuthMode::Oauth);
    claude.oauth_use_credits = Some(true);
    assert_eq!(upsert(&db, claude).unwrap_err().code(), "SEC_INVALID_INPUT");
    let mut bridge = default_provider_params("bridge policy rejected");
    bridge.bridge_type = Some(CX2CC_BRIDGE_TYPE.into());
    bridge.source_provider_id = Some(api.id);
    bridge.oauth_min_remaining_percent = Some(10.0);
    assert_eq!(upsert(&db, bridge).unwrap_err().code(), "SEC_INVALID_INPUT");
}

#[test]
fn oauth_relogin_and_disconnect_clear_snapshot_but_token_refresh_preserves_version() {
    use crate::domain::provider_oauth_limits as quota;
    let dir = tempfile::tempdir().unwrap();
    let db = crate::db::init_for_tests(&dir.path().join("oauth-lifecycle.db")).unwrap();
    let id = create_oauth_provider_for_cas_test(&db, "OAuth account");
    let login = |token| {
        update_oauth_tokens(
            &db,
            id,
            "oauth",
            "codex_oauth",
            token,
            None,
            None,
            "https://example.invalid/token",
            "client-id",
            None,
            None,
            None,
        )
        .unwrap()
    };
    login("first-token");
    quota::save_exhausted_snapshot(&db, id, None).unwrap();
    let version = || {
        let conn = db.open_connection().unwrap();
        quota::capture_version(&conn, id).unwrap().unwrap()
    };
    let first = version();
    let details = get_oauth_details(&db, id).unwrap();
    assert!(update_oauth_tokens_if_last_refreshed_matches(
        &db,
        id,
        "oauth",
        "codex_oauth",
        "refreshed-token",
        None,
        None,
        "https://example.invalid/token",
        "client-id",
        None,
        None,
        None,
        details.oauth_last_refreshed_at,
    )
    .unwrap());
    assert_eq!(version(), first);
    assert!(
        quota::get_cached_limits(&db, id)
            .unwrap()
            .unwrap()
            .usage_limit_reached
    );
    login("different-account");
    assert!(!version().same_account(first));
    assert!(quota::get_cached_limits(&db, id).unwrap().is_none());
    assert!(
        !quota::save_failure(&db, first, quota::QuotaFailure::SubscriptionExhausted, None).unwrap()
    );
    let second = version();
    clear_oauth(&db, id).unwrap();
    assert!(!quota::save_failure(
        &db,
        second,
        quota::QuotaFailure::SubscriptionExhausted,
        None
    )
    .unwrap());
    assert!(quota::get_cached_limits(&db, id).unwrap().is_none());
    login("another-account");
    assert!(!version().same_account(second));
}

#[test]
fn deleting_bridge_usage_advances_surviving_source_revision_in_same_transaction() {
    use crate::domain::provider_oauth_limits as quota;
    let dir = tempfile::tempdir().unwrap();
    let db = crate::db::init_for_tests(&dir.path().join("oauth-usage-delete.db")).unwrap();
    let source = create_oauth_provider_for_cas_test(&db, "quota source");
    let mut bridge_params = default_provider_params("bridge to delete");
    bridge_params.bridge_type = Some(CX2CC_BRIDGE_TYPE.into());
    bridge_params.source_provider_id = Some(source);
    let bridge = upsert(&db, bridge_params).unwrap();
    seed_usage_request_log(&db, "oauth-bridge-delete", bridge.id);
    quota::save_exhausted_snapshot(&db, source, None).unwrap();
    let capture = || {
        let conn = db.open_connection().unwrap();
        quota::capture_version(&conn, source).unwrap()
    };
    {
        let conn = db.open_connection().unwrap();
        conn.execute(
            "UPDATE usage_ledger SET oauth_cost_source_provider_id = ?1 WHERE trace_id = 'oauth-bridge-delete'",
            [source],
        )
        .unwrap();
        conn.execute(
            "UPDATE providers SET oauth_cost_start_at = 1 WHERE id = ?1",
            [source],
        )
        .unwrap();
        conn.execute_batch(&format!(
            "CREATE TRIGGER abort_oauth_sampling_reset BEFORE UPDATE OF oauth_cost_start_at ON providers
         WHEN OLD.id = {source} BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END;"
        ))
        .unwrap();
    }
    let before = capture().unwrap();
    let rollback_err = delete(&db, bridge.id, true).unwrap_err();
    assert!(
        rollback_err.to_string().contains("synthetic rollback"),
        "unexpected error: {rollback_err}"
    );
    assert!(request_log_exists(&db, "oauth-bridge-delete"));
    assert!(usage_ledger_exists(&db, "oauth-bridge-delete"));
    assert_eq!(capture(), Some(before));
    {
        let conn = db.open_connection().unwrap();
        conn.execute_batch("DROP TRIGGER abort_oauth_sampling_reset")
            .unwrap();
    }
    assert_eq!(delete(&db, bridge.id, true).unwrap(), vec![source]);
    assert!(!usage_ledger_exists(&db, "oauth-bridge-delete"));
    let after = capture().unwrap();
    assert_ne!(before, after);
    assert!(before.same_account(after));
    let start: i64 = {
        let conn = db.open_connection().unwrap();
        conn.query_row(
            "SELECT oauth_cost_start_at FROM providers WHERE id = ?1",
            [source],
            |row| row.get(0),
        )
        .unwrap()
    };
    assert!(start > 1);
    assert!(!quota::save_observation(
        &db,
        before,
        quota::ProviderOAuthLimitsResult::default(),
        start
    )
    .unwrap());
}

#[test]
fn custom_headers_upsert_preserves_replaces_clears_and_rejects_bridges() {
    let dir = tempfile::tempdir().unwrap();
    let db = crate::db::init_for_tests(&dir.path().join("custom-headers.db")).unwrap();
    let create = default_provider_params("header fixture");
    let created = upsert(&db, create).unwrap();
    assert!(created.custom_headers.is_empty());

    let mut update = default_provider_params("header fixture");
    update.provider_id = Some(created.id);
    for value in ["first", "replacement"] {
        update.custom_headers = Some(vec![ProviderCustomHeader {
            name: "X-Tenant".into(),
            value: value.into(),
        }]);
        let saved = upsert(&db, update.clone()).unwrap();
        assert_eq!(saved.custom_headers[0].name, "x-tenant");
        assert_eq!(saved.custom_headers[0].value, value);

        update.custom_headers = None;
        assert_eq!(
            upsert(&db, update.clone()).unwrap().custom_headers,
            saved.custom_headers
        );
    }

    let mut bridge = update.clone();
    bridge.bridge_type = Some(CX2CC_BRIDGE_TYPE.into());
    bridge.base_urls.clear();
    let failure = upsert(&db, bridge.clone()).unwrap_err();
    assert_eq!(failure.code(), "SEC_INVALID_INPUT");
    bridge.provider_id = None;
    bridge.custom_headers = Some(vec![ProviderCustomHeader {
        name: "x-tenant".into(),
        value: "synthetic".into(),
    }]);
    assert_eq!(upsert(&db, bridge).unwrap_err().code(), "SEC_INVALID_INPUT");

    update.custom_headers = Some(Vec::new());
    assert!(upsert(&db, update).unwrap().custom_headers.is_empty());
}

#[test]
fn daily_limit_anchor_only_ends_when_saved_schedule_changes() {
    use crate::provider_limit_usage::{read_resets, reset_at, ProviderLimitPeriod};
    let dir = tempfile::tempdir().unwrap();
    let db =
        crate::db::init_for_tests_with_pool_size(&dir.path().join("daily-anchor.db"), 2).unwrap();
    let provider = upsert(&db, default_provider_params("daily-anchor")).unwrap();
    let mut conn = db.open_connection().unwrap();
    reset_at(&mut conn, provider.id, ProviderLimitPeriod::Daily, 1000).unwrap();
    conn.execute(
        "UPDATE provider_limit_resets SET request_log_id_cutoff=17 WHERE provider_id=?1",
        [provider.id],
    )
    .unwrap();
    for amount in [Some(10.0), Some(20.0), None] {
        let mut params = default_provider_params("daily-anchor");
        params.provider_id = Some(provider.id);
        params.limit_daily_usd = amount;
        upsert(&db, params).unwrap();
        let marker = read_resets(&conn, Some(provider.id)).unwrap()[&provider.id][1];
        assert_eq!(marker.reset_at, Some(1000));
        assert_eq!(marker.cutoff, 17);
    }
    for (mode, time) in [
        (DailyResetMode::Rolling, "00:00:00"),
        (DailyResetMode::Rolling, "12:30:00"),
        (DailyResetMode::Fixed, "12:30:00"),
    ] {
        reset_at(&mut conn, provider.id, ProviderLimitPeriod::Daily, 2000).unwrap();
        conn.execute(
            "UPDATE provider_limit_resets SET request_log_id_cutoff=17 WHERE provider_id=?1",
            [provider.id],
        )
        .unwrap();
        let mut params = default_provider_params("daily-anchor");
        params.provider_id = Some(provider.id);
        params.daily_reset_mode = Some(mode);
        params.daily_reset_time = Some(time.to_string());
        upsert(&db, params).unwrap();
        assert_eq!(
            read_resets(&conn, Some(provider.id)).unwrap()[&provider.id][1].reset_at,
            None
        );
        assert_eq!(
            read_resets(&conn, Some(provider.id)).unwrap()[&provider.id][1].cutoff,
            17
        );
    }
    let copy = upsert(&db, default_provider_params("daily-anchor-copy")).unwrap();
    assert!(!read_resets(&conn, Some(copy.id))
        .unwrap()
        .contains_key(&copy.id));
}

#[derive(Debug, Default, PartialEq, Eq)]
struct ProviderPersistenceSnapshot {
    provider: Option<(String, String, i64)>,
    pool_order: Vec<(String, i64)>,
    default_route_order: Vec<(String, i64, i64)>,
    sort_mode_order: Vec<(i64, String, i64, i64, i64)>,
}

fn provider_persistence_snapshot(
    db: &crate::db::Db,
    provider_id: i64,
) -> ProviderPersistenceSnapshot {
    let conn = db.open_connection().expect("open db");
    let provider = conn
        .query_row(
            "SELECT cli_key, name, enabled FROM providers WHERE id = ?1",
            params![provider_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .expect("read provider persistence state");

    let pool_order = {
        let mut statement = conn
            .prepare(
                r#"
SELECT cli_key, sort_order
FROM provider_pool_order
WHERE provider_id = ?1
ORDER BY cli_key ASC
"#,
            )
            .expect("prepare provider pool order query");
        statement
            .query_map(params![provider_id], |row| Ok((row.get(0)?, row.get(1)?)))
            .expect("query provider pool order")
            .collect::<Result<Vec<_>, _>>()
            .expect("read provider pool order")
    };

    let default_route_order = {
        let mut statement = conn
            .prepare(
                r#"
SELECT cli_key, sort_order, session_reuse_priority
FROM default_route_providers
WHERE provider_id = ?1
ORDER BY cli_key ASC
"#,
            )
            .expect("prepare default route order query");
        statement
            .query_map(params![provider_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .expect("query default route order")
            .collect::<Result<Vec<_>, _>>()
            .expect("read default route order")
    };

    let sort_mode_order = {
        let mut statement = conn
            .prepare(
                r#"
SELECT mode_id, cli_key, sort_order, enabled, session_reuse_priority
FROM sort_mode_providers
WHERE provider_id = ?1
ORDER BY mode_id ASC, cli_key ASC
"#,
            )
            .expect("prepare sort mode provider query");
        statement
            .query_map(params![provider_id], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            })
            .expect("query sort mode provider state")
            .collect::<Result<Vec<_>, _>>()
            .expect("read sort mode provider state")
    };

    ProviderPersistenceSnapshot {
        provider,
        pool_order,
        default_route_order,
        sort_mode_order,
    }
}

fn seed_sort_mode_provider_order(
    db: &crate::db::Db,
    mode_id: i64,
    cli_key: &str,
    providers: &[(i64, bool, i64)],
) {
    let conn = db.open_connection().expect("open db");
    for (sort_order, (provider_id, enabled, session_reuse_priority)) in providers.iter().enumerate()
    {
        conn.execute(
            r#"
INSERT INTO sort_mode_providers(
  mode_id, cli_key, provider_id, sort_order, enabled,
  session_reuse_priority, created_at, updated_at
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 1)
"#,
            params![
                mode_id,
                cli_key,
                provider_id,
                sort_order as i64,
                if *enabled { 1 } else { 0 },
                session_reuse_priority
            ],
        )
        .expect("seed sort mode provider order");
    }
}

fn confirmed_custom_account_usage_params(name: &str, base_url: &str) -> ProviderUpsertParams {
    let mut params = default_provider_params(name);
    params.base_urls = vec![base_url.to_string()];
    params.extension_values = Some(vec![ProviderExtensionValuesInput {
        plugin_id: crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID.to_string(),
        namespace: crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE.to_string(),
        values: serde_json::json!({
            "adapterKind": "custom",
            "customScript": "({ request: () => ({}), parse: () => ({ status: 'available' }) })",
            "customAllowedOrigins": [],
            "customTimeoutSeconds": 5,
            "customEnabled": true
        }),
    }]);
    let permission =
        crate::domain::provider_account_usage::custom_account_usage_permission_request(
            params.extension_values.as_deref(),
            base_url,
        )
        .expect("valid permission request")
        .expect("enabled custom config requires acknowledgement");
    crate::domain::provider_account_usage::add_custom_account_usage_permission_proof(
        &mut params.extension_values,
        &permission.fingerprint,
        &permission.base_origin,
    )
    .expect("add backend permission proof");
    params
}

fn account_usage_values(provider: &ProviderSummary) -> &serde_json::Value {
    &provider
        .extension_values
        .iter()
        .find(|value| {
            value.plugin_id == crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID
                && value.namespace == crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE
        })
        .expect("provider account usage values")
        .values
}

fn assert_invalid_custom_account_usage_upsert(enabled: bool, provider_name: &str) {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join(format!("{provider_name}.db"));
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let mut params = default_provider_params(provider_name);
    params.extension_values = Some(vec![ProviderExtensionValuesInput {
        plugin_id: crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID.to_string(),
        namespace: crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE.to_string(),
        values: serde_json::json!({
            "adapterKind": "custom",
            "customAllowedOrigins": [],
            "customTimeoutSeconds": 5,
            "customEnabled": enabled
        }),
    }]);

    let error = upsert(&db, params).expect_err("invalid custom config must fail provider upsert");
    assert_eq!(error.code(), "SEC_INVALID_INPUT");
}

#[test]
fn provider_uuid_is_generated_preserved_on_edit_and_unique_per_copy() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("provider_uuid_lifecycle.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let original = upsert(&db, default_provider_params("UUID Original")).expect("create");
    assert!(crate::shared::uuid::is_canonical_uuid_v4(
        &original.provider_uuid
    ));
    let mut edit = default_provider_params("UUID Original");
    edit.provider_id = Some(original.id);
    edit.note = Some("edited".to_string());
    let edited = upsert(&db, edit).expect("edit");
    assert_eq!(edited.provider_uuid, original.provider_uuid);

    let copy = upsert(&db, default_provider_params("UUID Copy")).expect("copy");
    assert!(crate::shared::uuid::is_canonical_uuid_v4(
        &copy.provider_uuid
    ));
    assert_ne!(copy.provider_uuid, original.provider_uuid);
}

#[test]
fn account_usage_contexts_distinguish_reused_provider_id_by_uuid() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("account_usage_provider_id_reuse.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let original = upsert(&db, default_provider_params("Original Provider")).expect("create");
    let before = {
        let conn = db.open_connection().expect("open db");
        get_account_usage_fetch_context(&conn, original.id).expect("load initial fetch context")
    };
    assert_eq!(before.provider_uuid, original.provider_uuid);

    delete(&db, original.id, false).expect("delete original provider");
    {
        let conn = db.open_connection().expect("open db");
        conn.execute(
            "DELETE FROM sqlite_sequence WHERE name = 'providers'",
            params![],
        )
        .expect("reset provider sequence for ID-reuse regression");
    }

    let replacement =
        upsert(&db, default_provider_params("Replacement Provider")).expect("create replacement");
    assert_eq!(replacement.id, original.id, "test must reuse provider ID");
    let after = {
        let conn = db.open_connection().expect("open db");
        get_account_usage_credential_context(&conn, replacement.id)
            .expect("load replacement credential context")
    };

    assert_eq!(after.provider_uuid, replacement.provider_uuid);
    assert_ne!(before.provider_uuid, after.provider_uuid);
    assert_eq!(before.base_urls, after.base_urls);
    assert_eq!(before.auth_mode, after.auth_mode);
    assert_eq!(before.source_provider_id, after.source_provider_id);
    assert_eq!(before.extension_values, after.extension_values);
}

#[test]
fn delete_cascades_all_route_references_and_preserves_similar_provider_state() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("provider_delete_route_cascade.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let target = upsert(&db, default_provider_params("Cascade Twin")).expect("target provider");
    let mut retained_params = default_provider_params("Cascade Twin Retained");
    retained_params.enabled = false;
    let retained = upsert(&db, retained_params).expect("retained provider");
    assert_eq!(target.cli_key, retained.cli_key);
    assert_eq!(target.base_urls, retained.base_urls);

    pool_order_set(&db, "claude", vec![target.id, retained.id]).expect("set pool order");
    default_route_set_order(&db, "claude", vec![retained.id, target.id])
        .expect("set default route");
    default_route_set_session_reuse_priority(&db, "claude", target.id, 111)
        .expect("set target default route priority");
    default_route_set_session_reuse_priority(&db, "claude", retained.id, 222)
        .expect("set retained default route priority");

    let primary_mode = create_mode(&db, "Cascade primary").expect("create primary mode");
    seed_sort_mode_provider_order(
        &db,
        primary_mode.id,
        "claude",
        &[(target.id, true, 311), (retained.id, false, 322)],
    );

    let secondary_mode = create_mode(&db, "Cascade secondary").expect("create secondary mode");
    seed_sort_mode_provider_order(
        &db,
        secondary_mode.id,
        "claude",
        &[(retained.id, true, 411), (target.id, false, 422)],
    );

    let retained_before = provider_persistence_snapshot(&db, retained.id);
    assert_eq!(retained_before.pool_order, vec![("claude".to_string(), 1)]);
    assert_eq!(
        retained_before.default_route_order,
        vec![("claude".to_string(), 0, 222)]
    );
    assert_eq!(
        retained_before.sort_mode_order,
        vec![
            (primary_mode.id, "claude".to_string(), 1, 0, 322),
            (secondary_mode.id, "claude".to_string(), 0, 1, 411),
        ]
    );

    delete(&db, target.id, false).expect("delete target provider");
    drop(db);

    let db = crate::db::init_for_tests(&db_path).expect("reopen db");
    assert_eq!(
        provider_persistence_snapshot(&db, target.id),
        ProviderPersistenceSnapshot::default(),
        "the provider row and every persisted route reference must cascade"
    );
    assert_eq!(
        provider_persistence_snapshot(&db, retained.id),
        retained_before,
        "deleting by stable provider ID must not reorder, toggle, or reprioritize a similar provider"
    );

    let conn = db.open_connection().expect("open db for foreign key check");
    let mut statement = conn
        .prepare("PRAGMA foreign_key_check")
        .expect("prepare foreign key check");
    let violations = statement
        .query_map([], |row| row.get::<_, String>(0))
        .expect("run foreign key check")
        .collect::<Result<Vec<_>, _>>()
        .expect("read foreign key violations");
    assert!(
        violations.is_empty(),
        "foreign_key_check reported violations: {violations:?}"
    );
}

#[test]
fn upsert_repairs_account_usage_owner_and_preserves_legacy_extensions() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_account_usage_extension.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("account-usage-extension-owner");
    params.extension_values = Some(vec![ProviderExtensionValuesInput {
        plugin_id: crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID.to_string(),
        namespace: crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE.to_string(),
        values: serde_json::json!({ "adapterKind": "sub2api" }),
    }]);

    let saved = upsert(&db, params.clone()).expect("save provider with account usage config");

    assert_eq!(saved.extension_values.len(), 1);
    assert_eq!(
        saved.extension_values[0].plugin_id,
        crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID
    );
    assert_eq!(
        saved.extension_values[0].namespace,
        crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE
    );
    assert_eq!(saved.extension_values[0].values["adapterKind"], "sub2api");

    let conn = db.open_connection().expect("open db");
    conn.execute(
        "UPDATE plugins SET current_version = ' ' WHERE plugin_id = 'core.provider-account-usage'",
        [],
    )
    .expect("seed an old owner with a blank version");
    conn.execute_batch(
        "INSERT INTO plugins (plugin_id, name, current_version, install_source, status,
                              manifest_json, created_at, updated_at)
         VALUES ('legacy.extension', 'Legacy', '1.0.0', 'local', 'disabled', '{}', 1, 1);",
    )
    .expect("seed legacy owner");
    conn.execute(
        "INSERT INTO provider_extension_values
            (provider_id, plugin_id, namespace, values_json, updated_at)
         VALUES (?1, 'legacy.extension', 'settings', '{}', 5)",
        params![saved.id],
    )
    .expect("seed legacy values");

    drop(conn);

    params.provider_id = Some(saved.id);
    let updated = upsert(&db, params).expect("update account usage");
    assert_eq!(updated.extension_values.len(), 2);
    let legacy = updated
        .extension_values
        .iter()
        .find(|row| row.plugin_id == "legacy.extension");
    assert_eq!(legacy.expect("legacy row survives unchanged").updated_at, 5);
    let conn = db.open_connection().expect("open db");
    let owner: (String, String) = conn
        .query_row(
            "SELECT current_version, status FROM plugins
             WHERE plugin_id = 'core.provider-account-usage'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("query account usage owner");
    assert_eq!(owner, ("1.0.0".to_string(), "uninstalled".to_string()));
    drop(conn);

    let share = super::share::export_provider_share_v2(&db, saved.id).expect("export share");
    let bytes = super::share::serialize_provider_share_v2(&share).expect("serialize share");
    let share_json: serde_json::Value = serde_json::from_slice(&bytes).expect("read share");
    let extensions = share_json["provider"]["extensions"]
        .as_array()
        .expect("extensions");
    assert_eq!(extensions.len(), 1);
    assert_eq!(extensions[0]["plugin_id"], "core.provider-account-usage");
    assert_eq!(extensions[0]["plugin_version"], "1.0.0");
}

#[test]
fn provider_upsert_rejects_enabled_invalid_custom_account_usage_as_invalid_input() {
    assert_invalid_custom_account_usage_upsert(true, "enabled-invalid-custom-account-usage");
}

#[test]
fn provider_upsert_rejects_disabled_invalid_custom_account_usage_as_invalid_input() {
    assert_invalid_custom_account_usage_upsert(false, "disabled-invalid-custom-account-usage");
}

#[test]
fn custom_account_usage_config_round_trips_only_in_local_provider_values() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_custom_account_usage.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let script = "({ request: () => ({}), parse: () => ({ status: 'available' }) })";

    let mut params = default_provider_params("custom-account-usage");
    params.extension_values = Some(vec![ProviderExtensionValuesInput {
        plugin_id: crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID.to_string(),
        namespace: crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE.to_string(),
        values: serde_json::json!({
            "adapterKind": "custom",
            "customScript": script,
            "customAllowedOrigins": ["https://usage.example.test:443/"],
            "customTimeoutSeconds": 5,
            "customEnabled": true
        }),
    }]);

    let permission =
        crate::domain::provider_account_usage::custom_account_usage_permission_request(
            params.extension_values.as_deref(),
            "https://api.example.com",
        )
        .expect("valid permission request")
        .expect("enabled custom config requires acknowledgement");
    crate::domain::provider_account_usage::add_custom_account_usage_permission_proof(
        &mut params.extension_values,
        &permission.fingerprint,
        &permission.base_origin,
    )
    .expect("add backend permission proof");

    let saved = upsert(&db, params).expect("save custom account usage config");
    let values = &saved.extension_values[0].values;
    assert_eq!(values["customScript"], script);
    assert_eq!(
        values["customAllowedOrigins"],
        serde_json::json!(["https://usage.example.test"])
    );
    assert_eq!(values["customEnabled"], true);
    assert_eq!(
        values["customPermissionFingerprint"],
        permission.fingerprint
    );
    assert_eq!(
        values["customPermissionBaseOrigin"],
        "https://api.example.com"
    );
    assert!(values.get("customPermissionProof").is_none());
    let configured = crate::domain::provider_account_usage::config_from_extension_values(
        &saved.extension_values,
    );
    let crate::domain::provider_account_usage::ProviderAccountUsageConfigState::Configured(
        configured,
    ) = configured
    else {
        panic!("custom account usage config must be configured");
    };
    assert_eq!(
        configured.adapter_kind,
        crate::domain::provider_account_usage::ProviderAccountUsageAdapterKind::Custom
    );
    assert!(configured.custom.expect("custom config").enabled);
}

#[test]
fn upsert_without_extension_values_persistently_revokes_changed_base_origin_permission() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir
        .path()
        .join("providers_custom_account_usage_origin_aba.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let provider_name = "custom-account-usage-origin-aba";
    let origin_one_url = "https://origin-one.example.test/v1";

    let saved = upsert(
        &db,
        confirmed_custom_account_usage_params(provider_name, origin_one_url),
    )
    .expect("save confirmed custom account usage config");
    let saved_values = account_usage_values(&saved);
    assert_eq!(saved_values["customEnabled"], true);
    assert_eq!(
        saved_values["customPermissionBaseOrigin"],
        "https://origin-one.example.test"
    );

    let mut change_origin = default_provider_params(provider_name);
    change_origin.provider_id = Some(saved.id);
    change_origin.base_urls = vec!["https://origin-two.example.test/v1".to_string()];
    change_origin.api_key = None;
    let changed = upsert(&db, change_origin).expect("change Base Origin without extensions");
    let changed_values = account_usage_values(&changed);
    assert_eq!(changed_values["customEnabled"], false);
    assert!(changed_values.get("customPermissionBaseOrigin").is_none());

    let mut restore_origin = default_provider_params(provider_name);
    restore_origin.provider_id = Some(saved.id);
    restore_origin.base_urls = vec![origin_one_url.to_string()];
    restore_origin.api_key = None;
    let restored = upsert(&db, restore_origin).expect("restore original Base Origin");
    let restored_values = account_usage_values(&restored);
    assert_eq!(restored_values["customEnabled"], false);
    assert!(restored_values.get("customPermissionBaseOrigin").is_none());
}

#[test]
fn upsert_without_extension_values_keeps_permission_for_same_origin_and_key_rotation() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir
        .path()
        .join("providers_custom_account_usage_same_origin.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let provider_name = "custom-account-usage-same-origin";

    let saved = upsert(
        &db,
        confirmed_custom_account_usage_params(provider_name, "https://same-origin.example.test/v1"),
    )
    .expect("save confirmed custom account usage config");
    let saved_values = account_usage_values(&saved);
    let fingerprint = saved_values["customPermissionFingerprint"].clone();

    let mut change_path = default_provider_params(provider_name);
    change_path.provider_id = Some(saved.id);
    change_path.base_urls = vec!["https://same-origin.example.test/v2".to_string()];
    change_path.api_key = None;
    let path_changed = upsert(&db, change_path).expect("change same-Origin path");
    let path_changed_values = account_usage_values(&path_changed);
    assert_eq!(path_changed_values["customEnabled"], true);
    assert_eq!(
        path_changed_values["customPermissionBaseOrigin"],
        "https://same-origin.example.test"
    );
    assert_eq!(
        path_changed_values["customPermissionFingerprint"],
        fingerprint
    );

    let mut rotate_key = default_provider_params(provider_name);
    rotate_key.provider_id = Some(saved.id);
    rotate_key.base_urls = vec!["https://same-origin.example.test/v2".to_string()];
    rotate_key.api_key = Some("sk-rotated-test".to_string());
    let key_rotated = upsert(&db, rotate_key).expect("rotate API key without extensions");
    let key_rotated_values = account_usage_values(&key_rotated);
    assert_eq!(key_rotated_values["customEnabled"], true);
    assert_eq!(
        key_rotated_values["customPermissionBaseOrigin"],
        "https://same-origin.example.test"
    );
    assert_eq!(
        key_rotated_values["customPermissionFingerprint"],
        fingerprint
    );
    assert_eq!(
        get_api_key_plaintext(&db, saved.id).expect("read rotated API key"),
        "sk-rotated-test"
    );
}

#[test]
fn provider_summary_hides_account_token_and_local_copy_keeps_private_credentials() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_account_usage_credentials.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut source_params = default_provider_params("account-source");
    source_params.extension_values = Some(vec![ProviderExtensionValuesInput {
        plugin_id: crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID.to_string(),
        namespace: crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE.to_string(),
        values: serde_json::json!({
            "adapterKind": "newapi",
            "newApiQueryMode": "account",
            "newApiUserId": "999",
            "newApiAccessToken": "SYNTHETIC_EXTENSION_SECRET"
        }),
    }]);
    source_params.account_usage_credentials_patch = Some(
        crate::domain::provider_account_usage::ProviderAccountUsageCredentialsPatch {
            new_api_user_id: Some("00042".to_string()),
            new_api_access_token: Some("SYNTHETIC_ACCOUNT_SECRET".to_string()),
            clear_new_api_access_token: false,
        },
    );
    let source = upsert(&db, source_params).expect("save source");
    assert_eq!(source.newapi_account_user_id.as_deref(), Some("42"));
    assert!(source.newapi_account_access_token_configured);
    let extension_json = source.extension_values[0].values.to_string();
    assert!(!extension_json.contains("UserId"));
    assert!(!extension_json.contains("AccessToken"));
    assert!(!extension_json.contains("SYNTHETIC"));

    let mut copy_params = default_provider_params("account-copy");
    copy_params.extension_values = Some(
        source
            .extension_values
            .iter()
            .map(|value| ProviderExtensionValuesInput {
                plugin_id: value.plugin_id.clone(),
                namespace: value.namespace.clone(),
                values: value.values.clone(),
            })
            .collect(),
    );
    copy_params.account_usage_credentials_copy_from_provider_id = Some(source.id);
    let copy = upsert(&db, copy_params).expect("save local copy");
    assert_eq!(copy.newapi_account_user_id.as_deref(), Some("42"));
    assert!(copy.newapi_account_access_token_configured);

    let conn = db.open_connection().expect("open db");
    let source_credentials =
        crate::domain::provider_account_usage::load_account_usage_credentials(&conn, source.id)
            .expect("source credentials");
    let copy_credentials =
        crate::domain::provider_account_usage::load_account_usage_credentials(&conn, copy.id)
            .expect("copy credentials");
    assert_eq!(
        source_credentials.new_api_access_token,
        copy_credentials.new_api_access_token
    );
    assert_eq!(
        copy_credentials.new_api_access_token.as_deref(),
        Some("SYNTHETIC_ACCOUNT_SECRET")
    );
}

#[test]
fn upsert_accepts_unicode_note_at_character_limit() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_note_limit.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("unicode-note-limit");
    params.note = Some("注".repeat(MAX_PROVIDER_NOTE_CHARS));

    let saved = upsert(&db, params).expect("save provider");
    assert_eq!(saved.note.chars().count(), MAX_PROVIDER_NOTE_CHARS);
}

#[test]
fn upsert_rejects_unicode_note_over_character_limit() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_note_over_limit.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("unicode-note-over-limit");
    params.note = Some("注".repeat(MAX_PROVIDER_NOTE_CHARS + 1));

    let err = upsert(&db, params).expect_err("note over limit");
    assert!(err.to_string().contains("note must be at most"));
}

#[test]
fn upsert_oauth_provider_drops_submitted_base_urls() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_oauth_base_urls.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("oauth-drops-base-urls");
    params.auth_mode = Some(ProviderAuthMode::Oauth);
    params.api_key = None;
    params.base_urls = vec!["ftp://malicious.invalid".to_string()];

    let saved = upsert(&db, params).expect("save oauth provider");
    assert!(saved.base_urls.is_empty());
}

#[test]
fn invalid_retry_policy_override_json_disables_override_instead_of_inheriting() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_invalid_retry_override.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let saved =
        upsert(&db, default_provider_params("invalid-retry-override")).expect("save provider");
    default_route_set_order(&db, "claude", vec![saved.id]).expect("set default route");
    {
        let conn = db.open_connection().expect("open db");
        conn.execute(
            "UPDATE providers SET upstream_retry_policy_json = ?1 WHERE id = ?2",
            rusqlite::params!["not json", saved.id],
        )
        .expect("seed invalid retry override");
    }

    let conn = db.open_connection().expect("open db");
    let summary = get_by_id(&conn, saved.id).expect("read provider");
    let override_policy = summary
        .upstream_retry_policy_override
        .expect("invalid override should remain explicit");
    assert!(!override_policy.enabled);
    drop(conn);

    let gateway_provider =
        list_enabled_for_gateway_using_active_mode(&db, "claude").expect("list gateway providers");
    let override_policy = gateway_provider.providers[0]
        .upstream_retry_policy_override
        .as_ref()
        .expect("gateway provider should keep explicit disabled override");
    assert!(!override_policy.enabled);
}

#[test]
fn incomplete_retry_rule_override_disables_rule_instead_of_broadening_to_status_only() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_incomplete_retry_override.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let saved =
        upsert(&db, default_provider_params("incomplete-retry-override")).expect("save provider");
    let incomplete = r#"{"enabled":true,"http_rules":[{"enabled":true,"status_code":503,"description":"missing body_contains"}],"transport_errors":[],"max_retries":1,"backoff_ms":100,"counts_toward_circuit_breaker":false}"#;
    db.open_connection()
        .expect("open db")
        .execute(
            "UPDATE providers SET upstream_retry_policy_json = ?1 WHERE id = ?2",
            rusqlite::params![incomplete, saved.id],
        )
        .expect("seed incomplete retry override");

    let conn = db.open_connection().expect("open db for read");
    let loaded = get_by_id(&conn, saved.id).expect("read provider");
    let policy = loaded
        .upstream_retry_policy_override
        .expect("incomplete override remains explicit");
    assert!(policy.enabled);
    assert_eq!(policy.http_rules.len(), 1);
    assert!(!policy.http_rules[0].enabled);
    assert!(policy.http_rules[0].body_contains.is_empty());
}

#[test]
fn provider_retry_policy_override_writes_canonical_rules_and_rejects_invalid_disabled_rules() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_retry_rule_write.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("retry-rule-write");
    params.upstream_retry_policy_override = Some(crate::settings::UpstreamRetryPolicy {
        enabled: true,
        http_rules: vec![crate::settings::UpstreamHttpRetryRule {
            enabled: true,
            status_code: 599,
            body_contains: vec![" Quota ".to_string(), "quota".to_string()],
            description: " Temporary quota ".to_string(),
        }],
        transport_errors: Vec::new(),
        stream_internal_errors: Default::default(),
        max_retries: 2,
        backoff_ms: 250,
        counts_toward_circuit_breaker: true,
    });
    params.upstream_retry_policy_override_specified = true;
    let saved = upsert(&db, params).expect("save retry rule override");
    let policy = saved
        .upstream_retry_policy_override
        .expect("saved retry policy override");
    assert_eq!(policy.http_rules[0].body_contains, vec!["quota"]);
    assert_eq!(policy.http_rules[0].description, "Temporary quota");

    let raw: String = db
        .open_connection()
        .expect("open db")
        .query_row(
            "SELECT upstream_retry_policy_json FROM providers WHERE id = ?1",
            [saved.id],
            |row| row.get(0),
        )
        .expect("read retry policy JSON");
    assert!(raw.contains("\"http_rules\""));
    assert!(!raw.contains("status_codes"));

    let mut invalid = default_provider_params("invalid-disabled-retry-rule");
    invalid.upstream_retry_policy_override = Some(crate::settings::UpstreamRetryPolicy {
        enabled: false,
        http_rules: vec![crate::settings::UpstreamHttpRetryRule {
            enabled: false,
            status_code: 399,
            body_contains: Vec::new(),
            description: String::new(),
        }],
        ..Default::default()
    });
    invalid.upstream_retry_policy_override_specified = true;
    let error = upsert(&db, invalid).expect_err("invalid disabled rule must fail");
    assert!(error.to_string().contains("SEC_INVALID_INPUT"));
}

#[test]
fn legacy_provider_retry_statuses_load_as_rules_without_inheriting_global_policy() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_legacy_retry_override.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let saved =
        upsert(&db, default_provider_params("legacy-retry-override")).expect("save provider");
    let legacy = r#"{"enabled":false,"status_codes":[429,503],"transport_errors":["timeout"],"max_retries":2,"backoff_ms":50,"counts_toward_circuit_breaker":true}"#;
    db.open_connection()
        .expect("open db")
        .execute(
            "UPDATE providers SET upstream_retry_policy_json = ?1 WHERE id = ?2",
            rusqlite::params![legacy, saved.id],
        )
        .expect("seed legacy override");

    let conn = db.open_connection().expect("open db for read");
    let loaded = get_by_id(&conn, saved.id).expect("read provider");
    let policy = loaded
        .upstream_retry_policy_override
        .expect("legacy override remains explicit");
    assert!(!policy.enabled);
    assert_eq!(
        policy
            .http_rules
            .iter()
            .map(|rule| rule.status_code)
            .collect::<Vec<_>>(),
        vec![429, 503]
    );
    assert_eq!(policy.max_retries, 2);
}

#[test]
fn upsert_accepts_grok_api_key_provider() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_grok_api_key.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("grok-api-key");
    params.cli_key = "grok".to_string();

    let saved = upsert(&db, params).expect("save Grok API key provider");

    assert_eq!(saved.cli_key, "grok");
    assert_eq!(saved.auth_mode, ProviderAuthMode::ApiKey.as_str());
    assert_eq!(saved.base_urls, vec!["https://api.example.com"]);
}

#[test]
fn upsert_accepts_grok_oauth_provider() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_grok_oauth.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("grok-oauth");
    params.cli_key = "grok".to_string();
    params.auth_mode = Some(ProviderAuthMode::Oauth);
    params.api_key = None;
    // OAuth providers discard base_urls (empty list) to avoid stale transport values.
    params.base_urls = vec!["https://should-be-cleared.example".to_string()];

    let saved = upsert(&db, params).expect("save Grok OAuth provider");

    assert_eq!(saved.cli_key, "grok");
    assert_eq!(saved.auth_mode, ProviderAuthMode::Oauth.as_str());
    assert!(saved.base_urls.is_empty());
}

#[test]
fn upsert_rejects_grok_cx2cc_provider() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_grok_cx2cc.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("grok-cx2cc");
    params.cli_key = "grok".to_string();
    params.bridge_type = Some(CX2CC_BRIDGE_TYPE.to_string());

    let error = upsert(&db, params).expect_err("Grok CX2CC must be rejected");

    assert!(error
        .to_string()
        .contains("cx2cc bridge is only supported for claude"));
}

#[test]
fn upsert_rejects_grok_claude_model_fields() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_grok_claude_models.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let mut params = default_provider_params("grok-claude-models");
    params.cli_key = "grok".to_string();
    params.claude_models = Some(ClaudeModels {
        main_model: Some("not-applicable".to_string()),
        ..ClaudeModels::default()
    });

    let error = upsert(&db, params).expect_err("Grok Claude model fields must be rejected");

    assert!(error
        .to_string()
        .contains("claude_models is only supported for cli_key=claude"));
}

#[test]
fn reorder_rejects_invalid_duplicate_and_oversized_provider_ids() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_reorder_bounds.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let saved = upsert(&db, default_provider_params("reorder-bound-p1")).expect("save provider");

    let invalid = reorder(&db, "claude", vec![saved.id, 0]).expect_err("invalid provider id");
    assert!(invalid.to_string().contains("invalid provider_id=0"));

    let duplicate =
        reorder(&db, "claude", vec![saved.id, saved.id]).expect_err("duplicate provider id");
    assert!(duplicate.to_string().contains("duplicate provider_id"));

    let oversized_ids: Vec<i64> = (1..=(MAX_PROVIDER_ORDER_IDS as i64 + 1)).collect();
    let oversized = reorder(&db, "claude", oversized_ids).expect_err("too many provider ids");
    assert!(oversized
        .to_string()
        .contains("ordered_provider_ids must contain at most"));
}

#[test]
fn pool_order_is_independent_from_default_route_order() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_pool_order.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let (p1_id, p2_id, p3_id) = {
        let p1 = upsert(&db, default_provider_params("pool-p1")).expect("save p1");
        let p2 = upsert(&db, default_provider_params("pool-p2")).expect("save p2");
        let p3 = upsert(&db, default_provider_params("pool-p3")).expect("save p3");
        (p1.id, p2.id, p3.id)
    };

    default_route_set_order(&db, "claude", vec![p1_id, p2_id]).expect("set default route");
    pool_order_set(&db, "claude", vec![p3_id, p1_id]).expect("set pool order");

    let pool_ids: Vec<i64> = list_by_cli(&db, "claude")
        .expect("list providers")
        .into_iter()
        .map(|p| p.id)
        .collect();
    assert_eq!(pool_ids, vec![p3_id, p1_id, p2_id]);

    let default_ids: Vec<i64> = default_route_list(&db, "claude")
        .expect("list default route")
        .into_iter()
        .map(|row| row.provider_id)
        .collect();
    assert_eq!(default_ids, vec![p1_id, p2_id]);
}

#[test]
fn default_route_reorder_preserves_session_reuse_priorities() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_default_route_reuse_priority.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let p1 = upsert(&db, default_provider_params("route-priority-p1")).expect("save p1");
    let p2 = upsert(&db, default_provider_params("route-priority-p2")).expect("save p2");
    default_route_set_order(&db, "claude", vec![p1.id, p2.id]).expect("set default route");
    default_route_set_session_reuse_priority(&db, "claude", p1.id, 100)
        .expect("set first priority");

    let reordered =
        default_route_set_order(&db, "claude", vec![p2.id, p1.id]).expect("reorder route");
    assert_eq!(
        reordered
            .iter()
            .map(|row| (row.provider_id, row.session_reuse_priority))
            .collect::<Vec<_>>(),
        vec![(p2.id, 0), (p1.id, 100)]
    );

    let selection =
        list_enabled_for_gateway_using_active_mode(&db, "claude").expect("list gateway route");
    assert_eq!(
        selection
            .providers
            .iter()
            .map(|provider| (provider.id, provider.session_reuse_priority))
            .collect::<Vec<_>>(),
        vec![(p2.id, 0), (p1.id, 100)]
    );
}

#[test]
fn default_route_gateway_uses_membership_and_global_enabled() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_default_route_gateway.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let (p1_id, p2_id, p3_enabled) = {
        let p1 = upsert(&db, default_provider_params("default-p1")).expect("save p1");
        let mut p2_params = default_provider_params("default-p2");
        p2_params.enabled = false;
        let p2 = upsert(&db, p2_params).expect("save p2");
        let p3 = upsert(&db, default_provider_params("default-p3")).expect("save p3");
        (p1.id, p2.id, p3.enabled)
    };

    default_route_set_order(&db, "claude", vec![p2_id, p1_id]).expect("set default route");

    let selection =
        list_enabled_for_gateway_using_active_mode(&db, "claude").expect("list gateway providers");
    assert_eq!(selection.sort_mode_id, None);
    assert_eq!(selection.sort_mode_uuid, None);
    assert_eq!(
        selection
            .providers
            .into_iter()
            .map(|provider| provider.id)
            .collect::<Vec<_>>(),
        vec![p1_id]
    );

    // p3 remains globally enabled but is not a Default member, so it is not routed.
    assert!(p3_enabled);
}

#[test]
fn observer_provider_identities_follow_active_route_order() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_observer_route.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let first = upsert(&db, default_provider_params("observer-first")).expect("save first");
    let second = upsert(&db, default_provider_params("observer-second")).expect("save second");

    default_route_set_order(&db, "claude", vec![first.id, second.id]).expect("set default route");
    let default = list_enabled_gateway_provider_identities_using_active_mode(&db, "claude")
        .expect("list default observer route");
    assert_eq!(
        default
            .iter()
            .map(|provider| (provider.id, provider.name.as_str()))
            .collect::<Vec<_>>(),
        vec![(first.id, "observer-first"), (second.id, "observer-second")]
    );

    let mode = crate::sort_modes::create_mode(&db, "Observer Mode").expect("create mode");
    crate::sort_modes::set_mode_providers_order(&db, mode.id, "claude", vec![second.id, first.id])
        .expect("set mode order");
    crate::sort_modes::set_mode_provider_enabled(&db, mode.id, "claude", first.id, false)
        .expect("disable first in mode");
    crate::sort_modes::set_active(&db, "claude", Some(mode.id)).expect("activate mode");

    let active = list_enabled_gateway_provider_identities_using_active_mode(&db, "claude")
        .expect("list active observer route");
    assert_eq!(
        active
            .iter()
            .map(|provider| (provider.id, provider.name.as_str()))
            .collect::<Vec<_>>(),
        vec![(second.id, "observer-second")]
    );
    assert!(!active[0].oauth_candidate);

    set_enabled(&db, second.id, false).expect("globally disable active mode provider");
    let disabled = list_enabled_gateway_provider_identities_using_active_mode(&db, "claude")
        .expect("list active observer route after global disable");
    assert!(disabled.is_empty());

    let selection =
        list_enabled_for_gateway_using_active_mode(&db, "claude").expect("list gateway route");
    assert!(selection.providers.is_empty());
}

fn seed_usage_request_log(db: &crate::db::Db, trace_id: &str, provider_id: i64) {
    let conn = db.open_connection().expect("open db connection");
    conn.execute(
        r#"
INSERT INTO request_logs (
  trace_id, cli_key, method, path, duration_ms, attempts_json, created_at,
  input_tokens, output_tokens, total_tokens, excluded_from_stats, final_provider_id
) VALUES (?1, 'claude', 'POST', '/v1/messages', 12, '[]', 100, 10, 5, 15, 0, ?2)
"#,
        rusqlite::params![trace_id, provider_id],
    )
    .expect("insert request log");
    conn.execute(
        r#"
INSERT INTO usage_ledger (
  request_log_id, trace_id, cli_key, created_at, created_at_ms,
  final_provider_id, provider_name_snapshot, usage_present,
  input_tokens, output_tokens, total_tokens
)
SELECT
  id, trace_id, cli_key, created_at, created_at_ms,
  final_provider_id,
  (SELECT name FROM providers WHERE id = request_logs.final_provider_id),
  1, input_tokens, output_tokens, total_tokens
FROM request_logs
WHERE trace_id = ?1
"#,
        rusqlite::params![trace_id],
    )
    .expect("insert usage ledger row");
}

fn request_log_exists(db: &crate::db::Db, trace_id: &str) -> bool {
    let conn = db.open_connection().expect("open db connection");
    conn.query_row(
        "SELECT 1 FROM request_logs WHERE trace_id = ?1",
        rusqlite::params![trace_id],
        |row| row.get::<_, i64>(0),
    )
    .optional()
    .expect("read request log")
    .is_some()
}

fn usage_ledger_exists(db: &crate::db::Db, trace_id: &str) -> bool {
    let conn = db.open_connection().expect("open db connection");
    conn.query_row(
        "SELECT 1 FROM usage_ledger WHERE trace_id = ?1",
        rusqlite::params![trace_id],
        |row| row.get::<_, i64>(0),
    )
    .optional()
    .expect("read usage ledger")
    .is_some()
}

fn usage_ledger_provider_name(db: &crate::db::Db, trace_id: &str) -> Option<String> {
    let conn = db.open_connection().expect("open db connection");
    conn.query_row(
        "SELECT provider_name_snapshot FROM usage_ledger WHERE trace_id = ?1",
        rusqlite::params![trace_id],
        |row| row.get::<_, Option<String>>(0),
    )
    .expect("read provider name snapshot")
}

fn seed_provider_daily_rollup(db: &crate::db::Db, provider_id: i64, provider_name: &str) {
    let conn = db.open_connection().expect("open db connection");
    conn.execute(
        r#"
INSERT INTO usage_provider_daily_rollup_days(
  local_day, day_start_ts, day_end_ts, status, source_row_count, updated_at
) VALUES (
  date(100, 'unixepoch', 'localtime'),
  CAST(strftime(
    '%s', date(100, 'unixepoch', 'localtime'), 'utc'
  ) AS INTEGER),
  CAST(strftime(
    '%s', date(100, 'unixepoch', 'localtime', '+1 day'), 'utc'
  ) AS INTEGER),
  'complete',
  1,
  1
)
ON CONFLICT(local_day) DO UPDATE SET
  day_start_ts = excluded.day_start_ts,
  day_end_ts = excluded.day_end_ts,
  status = 'complete',
  source_row_count = 1,
  updated_at = 1
"#,
        [],
    )
    .expect("insert daily rollup day");
    conn.execute(
        r#"
INSERT INTO usage_provider_daily_rollups(
  local_day, cli_key, final_provider_id, provider_name_all_snapshot,
  provider_name_success_snapshot, created_at_min, created_at_max,
  requests_total, requests_success, success_duration_ms_sum,
  success_ttfb_ms_sum, success_ttfb_ms_count, success_generation_ms_sum,
  success_output_tokens_for_rate_sum, success_output_rate_count,
  cache_denom_tokens, cache_read_input_tokens
) VALUES (
  date(100, 'unixepoch', 'localtime'), 'claude', ?1, ?2, ?2, 100, 100,
  1, 1, 12, 0, 0, 0, 0, 0, 15, 0
)
"#,
        rusqlite::params![provider_id, provider_name],
    )
    .expect("insert provider daily rollup");
    conn.execute(
        r#"
UPDATE usage_provider_daily_rollup_days
SET source_row_count = COALESCE((
  SELECT SUM(requests_total)
  FROM usage_provider_daily_rollups rollup
  WHERE rollup.local_day = usage_provider_daily_rollup_days.local_day
), 0)
WHERE local_day = date(100, 'unixepoch', 'localtime')
"#,
        [],
    )
    .expect("synchronize daily rollup fixture coverage");
}

fn provider_daily_rollup_exists(db: &crate::db::Db, provider_id: i64) -> bool {
    let conn = db.open_connection().expect("open db connection");
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM usage_provider_daily_rollups WHERE final_provider_id = ?1)",
        [provider_id],
        |row| row.get(0),
    )
    .expect("inspect provider daily rollup")
}

#[test]
fn delete_keeps_request_logs_and_usage_ledger_by_default() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_delete_keep_logs.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let saved = upsert(&db, default_provider_params("delete-keep-logs")).expect("save provider");
    seed_usage_request_log(&db, "trace-delete-keep", saved.id);
    seed_provider_daily_rollup(&db, saved.id, "delete-keep-logs");

    delete(&db, saved.id, false).expect("delete provider");

    assert!(request_log_exists(&db, "trace-delete-keep"));
    assert!(usage_ledger_exists(&db, "trace-delete-keep"));
    assert!(provider_daily_rollup_exists(&db, saved.id));
    assert_eq!(
        usage_ledger_provider_name(&db, "trace-delete-keep").as_deref(),
        Some("delete-keep-logs")
    );
}

#[test]
fn delete_projects_unbackfilled_usage_before_preserving_provider_history() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_delete_project_usage.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let saved =
        upsert(&db, default_provider_params("delete-project-usage")).expect("save provider");
    seed_usage_request_log(&db, "trace-delete-project", saved.id);
    {
        let conn = db.open_connection().expect("open db connection");
        let attempts_json = serde_json::json!([{
            "provider_id": saved.id,
            "provider_name": "delete-project-usage",
            "outcome": "success",
        }])
        .to_string();
        conn.execute(
            r#"
UPDATE request_logs
SET final_provider_id = NULL, attempts_json = ?1
WHERE trace_id = 'trace-delete-project'
"#,
            [attempts_json],
        )
        .expect("make request log use legacy attempt provider fallback");
        conn.execute(
            "DELETE FROM usage_ledger WHERE trace_id = 'trace-delete-project'",
            [],
        )
        .expect("remove preprojected usage");
        conn.execute(
            r#"
UPDATE usage_ledger_backfill_state
SET
  status = 'incomplete',
  target_request_log_id = (SELECT MAX(id) FROM request_logs),
  last_request_log_id = 0,
  completed_at = NULL
WHERE id = 1
"#,
            [],
        )
        .expect("mark usage ledger backfill incomplete");
    }

    delete(&db, saved.id, false).expect("delete provider");
    let backfill = crate::usage_ledger::run_backfill(&db).expect("finish usage ledger backfill");
    assert!(backfill.completed);

    assert!(request_log_exists(&db, "trace-delete-project"));
    assert!(usage_ledger_exists(&db, "trace-delete-project"));
    assert_eq!(
        usage_ledger_provider_name(&db, "trace-delete-project").as_deref(),
        Some("delete-project-usage")
    );
}

#[test]
fn delete_preserves_unbackfilled_usage_across_bounded_projection_batches() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_delete_project_usage_batches.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let saved =
        upsert(&db, default_provider_params("delete-project-batches")).expect("save provider");
    let mut conn = db.open_connection().expect("open db connection");
    let tx = conn
        .transaction()
        .expect("start request fixture transaction");
    for index in 0_i64..101 {
        tx.execute(
            r#"
INSERT INTO request_logs(
  trace_id,
  cli_key,
  method,
  path,
  attempts_json,
  created_at,
  created_at_ms,
  final_provider_id
) VALUES (?1, 'claude', 'POST', '/v1/messages', '[]', ?2, ?3, ?4)
"#,
            rusqlite::params![
                format!("trace-delete-batch-{index}"),
                index + 1,
                (index + 1) * 1000,
                saved.id
            ],
        )
        .expect("insert provider usage fixture");
    }
    tx.execute(
        r#"
UPDATE usage_ledger_backfill_state
SET
  status = 'incomplete',
  target_request_log_id = (SELECT MAX(id) FROM request_logs),
  last_request_log_id = 0,
  completed_at = NULL
WHERE id = 1
"#,
        [],
    )
    .expect("mark batched provider usage incomplete");
    tx.commit().expect("commit request fixture transaction");
    drop(conn);

    delete(&db, saved.id, false).expect("delete provider after bounded projection");

    let conn = db.open_connection().expect("open db connection");
    let preserved: i64 = conn
        .query_row(
            "SELECT COUNT(1) FROM usage_ledger WHERE final_provider_id = ?1",
            [saved.id],
            |row| row.get(0),
        )
        .expect("count preserved provider usage");
    assert_eq!(preserved, 101);
}

#[test]
fn delete_removes_provider_request_logs_and_usage_ledger_when_requested() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_delete_clear_logs.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let saved = upsert(&db, default_provider_params("delete-clear-logs")).expect("save provider");
    let other =
        upsert(&db, default_provider_params("delete-clear-other")).expect("save other provider");
    seed_usage_request_log(&db, "trace-delete-clear", saved.id);
    seed_usage_request_log(&db, "trace-delete-other", other.id);
    seed_provider_daily_rollup(&db, saved.id, "delete-clear-logs");
    seed_provider_daily_rollup(&db, other.id, "delete-clear-other");
    {
        let conn = db.open_connection().expect("open db connection");
        let attempts_json = serde_json::json!([{
            "provider_id": saved.id,
            "provider_name": "delete-clear-logs",
            "outcome": "success",
        }])
        .to_string();
        conn.execute(
            r#"
UPDATE request_logs
SET final_provider_id = NULL, attempts_json = ?1
WHERE trace_id = 'trace-delete-clear'
"#,
            [attempts_json],
        )
        .expect("make request log use ledger provider identity");
    }

    delete(&db, saved.id, true).expect("delete provider");

    assert!(!request_log_exists(&db, "trace-delete-clear"));
    assert!(!usage_ledger_exists(&db, "trace-delete-clear"));
    assert!(!provider_daily_rollup_exists(&db, saved.id));
    assert!(request_log_exists(&db, "trace-delete-other"));
    assert!(usage_ledger_exists(&db, "trace-delete-other"));
    assert!(provider_daily_rollup_exists(&db, other.id));
}

fn create_oauth_provider_for_cas_test(db: &crate::db::Db, name: &str) -> i64 {
    upsert(
        db,
        ProviderUpsertParams {
            proxy_mode: None,
            proxy_preset_uuid: None,
            upstream_http_protocol: None,
            upstream_request_compression: None,
            custom_headers: None,
            provider_id: None,
            cli_key: "codex".to_string(),
            name: name.to_string(),
            base_urls: vec![],
            base_url_mode: ProviderBaseUrlMode::Order,
            auth_mode: Some(ProviderAuthMode::Oauth),
            api_key: None,
            enabled: true,
            cost_multiplier: 1.0,
            priority: Some(100),
            claude_models: None,
            availability_test_model: None,
            availability_probe_enabled: false,
            availability_probe_interval_minutes: 10,
            limit_5h_usd: None,
            limit_daily_usd: None,
            daily_reset_mode: Some(DailyResetMode::Fixed),
            daily_reset_time: Some("00:00:00".to_string()),
            limit_weekly_usd: None,
            limit_monthly_usd: None,
            limit_total_usd: None,
            tags: None,
            note: None,
            source_provider_id: None,
            bridge_type: None,
            stream_idle_timeout_seconds: None,
            model_mapping: None,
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
    .expect("create oauth provider")
    .id
}

#[test]
fn oauth_disconnect_marks_discovery_stale_but_automatic_refresh_does_not() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_oauth_disconnect_stale.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");
    let provider_id = create_oauth_provider_for_cas_test(&db, "oauth-disconnect-stale");

    update_oauth_tokens(
        &db,
        provider_id,
        "oauth",
        "codex_oauth",
        "seed_access",
        Some("seed_refresh"),
        Some("seed_id"),
        "https://auth.openai.com/oauth/token",
        "client_seed",
        None,
        Some(2_000_000_000),
        Some("seed@example.com"),
    )
    .expect("seed oauth tokens");
    let expected_last_refreshed_at = get_oauth_details(&db, provider_id)
        .expect("get seeded oauth details")
        .oauth_last_refreshed_at;

    let conn = db.open_connection().expect("open db for model state");
    conn.execute(
        r#"
INSERT INTO provider_model_catalogs(
  provider_id, protocol, stale, last_attempt_at, last_success_at, last_error_code
) VALUES (?1, 'openai_compatible', 0, 1, 1, NULL)
"#,
        params![provider_id],
    )
    .expect("seed fresh model catalog");
    conn.execute(
        r#"
INSERT INTO provider_models(
  model_uuid, provider_id, remote_model_id, source, stale, last_seen_at, created_at, updated_at
) VALUES (?1, ?2, 'discovered-model', 'discovered', 0, 1, 1, 1)
"#,
        params![crate::shared::uuid::new_uuid_v4(), provider_id],
    )
    .expect("seed discovered model");
    conn.execute(
        r#"
INSERT INTO provider_models(
  model_uuid, provider_id, remote_model_id, source, stale, last_seen_at, created_at, updated_at
) VALUES (?1, ?2, 'manual-model', 'manual', 0, NULL, 1, 1)
"#,
        params![crate::shared::uuid::new_uuid_v4(), provider_id],
    )
    .expect("seed manual model");
    drop(conn);

    let auto_refreshed = update_oauth_tokens_if_last_refreshed_matches(
        &db,
        provider_id,
        "oauth",
        "codex_oauth",
        "refreshed_access",
        Some("refreshed_refresh"),
        Some("refreshed_id"),
        "https://auth.openai.com/oauth/token",
        "client_refreshed",
        None,
        Some(2_000_000_100),
        Some("refreshed@example.com"),
        expected_last_refreshed_at,
    )
    .expect("automatic oauth token refresh");
    assert!(auto_refreshed);

    let conn = db.open_connection().expect("read pre-disconnect state");
    let before_disconnect: (i64, i64, i64) = conn
        .query_row(
            r#"
SELECT
  (SELECT stale FROM provider_model_catalogs WHERE provider_id = ?1),
  (SELECT stale FROM provider_models WHERE provider_id = ?1 AND source = 'discovered'),
  (SELECT stale FROM provider_models WHERE provider_id = ?1 AND source = 'manual')
"#,
            params![provider_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("read fresh discovery state");
    assert_eq!(before_disconnect, (0, 0, 0));
    drop(conn);

    clear_oauth(&db, provider_id).expect("disconnect oauth");

    let conn = db.open_connection().expect("read post-disconnect state");
    let after_disconnect: (String, i64, i64, i64, i64) = conn
        .query_row(
            r#"
SELECT
  provider.auth_mode,
  provider.oauth_access_token IS NULL,
  catalog.stale,
  (SELECT stale FROM provider_models WHERE provider_id = ?1 AND source = 'discovered'),
  (SELECT stale FROM provider_models WHERE provider_id = ?1 AND source = 'manual')
FROM providers provider
JOIN provider_model_catalogs catalog ON catalog.provider_id = provider.id
WHERE provider.id = ?1
"#,
            params![provider_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .expect("read stale discovery state");
    assert_eq!(after_disconnect, ("api_key".to_string(), 1, 1, 1, 0));
}

#[test]
fn update_oauth_tokens_cas_rejects_stale_writer() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_oauth_cas_stale.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let provider_id = create_oauth_provider_for_cas_test(&db, "oauth-cas-stale");
    update_oauth_tokens(
        &db,
        provider_id,
        "oauth",
        "codex_oauth",
        "seed_access",
        Some("seed_refresh"),
        Some("seed_id"),
        "https://auth.openai.com/oauth/token",
        "client_seed",
        None,
        Some(2_000_000_000),
        Some("seed@example.com"),
    )
    .expect("seed oauth tokens");

    let details = get_oauth_details(&db, provider_id).expect("get oauth details");
    let expected_last_refreshed_at = details.oauth_last_refreshed_at;
    assert!(expected_last_refreshed_at.is_some());

    let first = update_oauth_tokens_if_last_refreshed_matches(
        &db,
        provider_id,
        "oauth",
        "codex_oauth",
        "access_first",
        Some("refresh_first"),
        Some("id_first"),
        "https://auth.openai.com/oauth/token",
        "client_first",
        None,
        Some(2_000_000_100),
        Some("first@example.com"),
        expected_last_refreshed_at,
    )
    .expect("first cas update");
    assert!(first);

    let second = update_oauth_tokens_if_last_refreshed_matches(
        &db,
        provider_id,
        "oauth",
        "codex_oauth",
        "access_second",
        Some("refresh_second"),
        Some("id_second"),
        "https://auth.openai.com/oauth/token",
        "client_second",
        None,
        Some(2_000_000_200),
        Some("second@example.com"),
        expected_last_refreshed_at,
    )
    .expect("second cas update");
    assert!(!second);

    let after = get_oauth_details(&db, provider_id).expect("get oauth details after cas");
    assert_eq!(after.oauth_access_token, "access_first");
    assert_eq!(after.oauth_refresh_token.as_deref(), Some("refresh_first"));
}

#[test]
fn update_oauth_tokens_cas_allows_initial_null_then_blocks_repeat_null() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("providers_oauth_cas_null.db");
    let db = crate::db::init_for_tests(&db_path).expect("init db");

    let provider_id = create_oauth_provider_for_cas_test(&db, "oauth-cas-null");
    let details = get_oauth_details(&db, provider_id).expect("get oauth details");
    assert_eq!(details.oauth_last_refreshed_at, None);

    let first = update_oauth_tokens_if_last_refreshed_matches(
        &db,
        provider_id,
        "oauth",
        "codex_oauth",
        "null_first_access",
        Some("null_first_refresh"),
        Some("null_first_id"),
        "https://auth.openai.com/oauth/token",
        "null_first_client",
        None,
        Some(2_000_000_300),
        Some("nullfirst@example.com"),
        None,
    )
    .expect("first cas from null");
    assert!(first);

    let second = update_oauth_tokens_if_last_refreshed_matches(
        &db,
        provider_id,
        "oauth",
        "codex_oauth",
        "null_second_access",
        Some("null_second_refresh"),
        Some("null_second_id"),
        "https://auth.openai.com/oauth/token",
        "null_second_client",
        None,
        Some(2_000_000_400),
        Some("nullsecond@example.com"),
        None,
    )
    .expect("second cas from null");
    assert!(!second);

    let after = get_oauth_details(&db, provider_id).expect("get oauth details after null cas");
    assert_eq!(after.oauth_access_token, "null_first_access");
    assert!(after.oauth_last_refreshed_at.is_some());
}

#[test]
fn upsert_persists_preserves_and_validates_upstream_transport_settings() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db =
        crate::db::init_for_tests(&dir.path().join("providers-transport.db")).expect("init db");

    let mut create = default_provider_params("Ailzd");
    create.cli_key = "codex".to_string();
    create.upstream_http_protocol = Some(ProviderHttpProtocol::Http1Only);
    create.upstream_request_compression = Some(ProviderRequestCompression::Zstd);
    let saved = upsert(&db, create).expect("create provider with transport settings");
    assert_eq!(
        saved.upstream_http_protocol,
        ProviderHttpProtocol::Http1Only
    );
    assert_eq!(
        saved.upstream_request_compression,
        ProviderRequestCompression::Zstd
    );

    // Partial update omitting both transport fields preserves existing values.
    let mut partial = default_provider_params("Ailzd");
    partial.provider_id = Some(saved.id);
    partial.cli_key = "codex".to_string();
    partial.note = Some("updated note".to_string());
    let preserved = upsert(&db, partial).expect("partial update preserves transport settings");
    assert_eq!(
        preserved.upstream_http_protocol,
        ProviderHttpProtocol::Http1Only
    );
    assert_eq!(
        preserved.upstream_request_compression,
        ProviderRequestCompression::Zstd
    );

    // Explicit update changes both fields cleanly.
    let mut explicit = default_provider_params("Ailzd");
    explicit.provider_id = Some(saved.id);
    explicit.cli_key = "codex".to_string();
    explicit.upstream_http_protocol = Some(ProviderHttpProtocol::Auto);
    explicit.upstream_request_compression = Some(ProviderRequestCompression::Gzip);
    let updated = upsert(&db, explicit).expect("explicit transport update");
    assert_eq!(updated.upstream_http_protocol, ProviderHttpProtocol::Auto);
    assert_eq!(
        updated.upstream_request_compression,
        ProviderRequestCompression::Gzip
    );

    // Bridge providers cannot configure custom HTTP protocol or compression.
    let mut bridge = default_provider_params("CX2CC Bridge");
    bridge.cli_key = "claude".to_string();
    bridge.bridge_type = Some(CX2CC_BRIDGE_TYPE.to_string());
    bridge.source_provider_id = Some(saved.id);
    bridge.upstream_http_protocol = Some(ProviderHttpProtocol::Http1Only);
    let err = upsert(&db, bridge).expect_err("bridge provider must reject http1_only");
    assert!(err.to_string().contains("SEC_INVALID_INPUT"));

    let mut bridge_compress = default_provider_params("CX2CC Bridge Compress");
    bridge_compress.cli_key = "claude".to_string();
    bridge_compress.bridge_type = Some(CX2CC_BRIDGE_TYPE.to_string());
    bridge_compress.source_provider_id = Some(saved.id);
    bridge_compress.upstream_request_compression = Some(ProviderRequestCompression::Zstd);
    let err = upsert(&db, bridge_compress).expect_err("bridge provider must reject compression");
    assert!(err.to_string().contains("SEC_INVALID_INPUT"));
}
