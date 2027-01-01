//! Config import: write a ConfigBundle into DB tables.

use crate::shared::error::{db_err, AppResult};
use rusqlite::{params, Connection};
use std::collections::HashMap;

use super::{
    bool_to_int, normalize_oauth_refresh_lead_seconds, ConfigImportResult, ProviderExport,
    SortModeExport, CONFIG_BUNDLE_ACCOUNT_USAGE_SNAPSHOT_MIN_VERSION,
    CONFIG_BUNDLE_PROVIDER_UUID_MIN_VERSION, CONFIG_BUNDLE_SORT_MODE_UUID_MIN_VERSION,
};

pub(super) struct ImportedConfig {
    pub(super) result: ConfigImportResult,
    pub(super) provider_id_by_uuid: HashMap<String, i64>,
}

struct PendingProviderSourceLink {
    provider_id: i64,
    source_provider_id_exported: Option<i64>,
    source_provider_cli_key: Option<String>,
    source_provider_uuid: Option<String>,
}

pub(super) fn import_into_transaction(
    tx: &Connection,
    now: i64,
    providers: Vec<ProviderExport>,
    sort_modes: Vec<SortModeExport>,
    sort_mode_active: HashMap<String, String>,
    schema_version: u32,
) -> AppResult<ImportedConfig> {
    let imports_account_usage_snapshot =
        schema_version >= CONFIG_BUNDLE_ACCOUNT_USAGE_SNAPSHOT_MIN_VERSION;
    let use_provider_uuid_links = schema_version >= CONFIG_BUNDLE_PROVIDER_UUID_MIN_VERSION;
    let use_sort_mode_uuid_links = schema_version >= CONFIG_BUNDLE_SORT_MODE_UUID_MIN_VERSION;
    let mut provider_id_by_cli_and_name: HashMap<(String, String), i64> = HashMap::new();
    let mut provider_id_by_source_id: HashMap<i64, i64> = HashMap::new();
    let mut provider_id_by_uuid: HashMap<String, i64> = HashMap::new();
    let mut first_provider_id_by_cli_key: HashMap<String, i64> = HashMap::new();
    let mut provider_sort_order_by_cli_key: HashMap<String, i64> = HashMap::new();
    let mut pending_provider_source_links = Vec::new();
    let mut providers_imported = 0_u32;

    for provider in providers {
        let ProviderExport {
            proxy_mode,
            proxy_preset_uuid,
            upstream_http_protocol,
            upstream_request_compression,
            oauth_min_remaining_percent,
            oauth_use_credits,
            id,
            provider_uuid,
            cli_key,
            name,
            base_urls,
            base_url_mode,
            api_key_plaintext,
            auth_mode,
            oauth_provider_type,
            oauth_access_token,
            oauth_refresh_token,
            oauth_id_token,
            oauth_token_expiry,
            oauth_scopes: _,
            oauth_token_uri,
            oauth_client_id,
            oauth_client_secret,
            oauth_email,
            oauth_refresh_lead_seconds,
            oauth_last_refreshed_at,
            oauth_last_error,
            claude_models_json,
            supported_models_json,
            model_mapping_json,
            enabled,
            priority,
            cost_multiplier,
            limit_5h_usd,
            limit_daily_usd,
            limit_weekly_usd,
            limit_monthly_usd,
            limit_total_usd,
            daily_reset_mode,
            daily_reset_time,
            tags_json,
            note,
            source_provider_id,
            source_provider_cli_key,
            source_provider_uuid,
            bridge_type,
            custom_headers,
            model_routing_policy_override,
            account_usage_config,
            account_usage_credentials,
        } = provider;
        let provider_uuid = provider_uuid.ok_or_else(|| {
            crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "provider_uuid is missing after config import preflight",
            )
        })?;

        let sort_order = provider_sort_order_by_cli_key
            .entry(cli_key.clone())
            .or_insert(0);
        let base_urls_json = serde_json::to_string(&base_urls)
            .map_err(|e| format!("SYSTEM_ERROR: failed to serialize base_urls: {e}"))?;
        let base_url_primary = base_urls.first().cloned().unwrap_or_default();
        let model_routing_policy_json =
            crate::providers::model_routing_policy_override_to_json(model_routing_policy_override)?;

        let custom_headers_json =
            crate::shared::provider_headers::serialize_provider_custom_headers_json(
                &custom_headers,
            )?;
        let oauth_cost_start_at = (auth_mode == "oauth"
            && bridge_type.is_none()
            && source_provider_id.is_none()
            && source_provider_uuid.is_none())
        .then(crate::shared::time::now_unix_millis);
        tx.execute(
            r#"
INSERT INTO providers(
  provider_uuid,
  cli_key,
  name,
  base_url,
  base_urls_json,
  base_url_mode,
  auth_mode,
  claude_models_json,
  supported_models_json,
  model_mapping_json,
  api_key_plaintext,
  enabled,
  priority,
  sort_order,
  cost_multiplier,
  limit_5h_usd,
  limit_daily_usd,
  daily_reset_mode,
  daily_reset_time,
  limit_weekly_usd,
  limit_monthly_usd,
  limit_total_usd,
  tags_json,
  note,
  oauth_provider_type,
  oauth_access_token,
  oauth_refresh_token,
  oauth_id_token,
  oauth_token_uri,
  oauth_client_id,
  oauth_client_secret,
  oauth_expires_at,
  oauth_email,
  oauth_refresh_lead_s,
  oauth_last_refreshed_at,
  oauth_last_error,
  source_provider_id,
  bridge_type,
  model_routing_policy_json,
  created_at,
  updated_at,
  custom_headers_json,
  oauth_min_remaining_percent,
  oauth_use_credits,
  oauth_cost_start_at,
  proxy_mode,
  proxy_preset_uuid,
  upstream_http_protocol,
  upstream_request_compression
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, NULL, ?37, ?38, ?39, ?39, ?40, ?41, ?42, ?43, ?44, ?45, ?46, ?47)
"#,
            params![
                provider_uuid,
                cli_key,
                name,
                base_url_primary,
                base_urls_json,
                base_url_mode,
                auth_mode,
                claude_models_json,
                supported_models_json,
                model_mapping_json,
                api_key_plaintext,
                bool_to_int(enabled),
                priority,
                *sort_order,
                cost_multiplier,
                limit_5h_usd,
                limit_daily_usd,
                daily_reset_mode,
                daily_reset_time,
                limit_weekly_usd,
                limit_monthly_usd,
                limit_total_usd,
                tags_json,
                note,
                oauth_provider_type,
                oauth_access_token,
                oauth_refresh_token,
                oauth_id_token,
                oauth_token_uri,
                oauth_client_id,
                oauth_client_secret,
                oauth_token_expiry,
                oauth_email,
                normalize_oauth_refresh_lead_seconds(oauth_refresh_lead_seconds),
                oauth_last_refreshed_at,
                oauth_last_error,
                bridge_type,
                model_routing_policy_json,
                now,
                custom_headers_json,
                oauth_min_remaining_percent,
                oauth_use_credits,
                oauth_cost_start_at,
                proxy_mode.unwrap_or_default().as_str(),
                proxy_preset_uuid,
                upstream_http_protocol.as_str(),
                upstream_request_compression.as_str(),
            ],
        )
        .map_err(|e| db_err!("failed to insert provider: {e}"))?;

        let provider_id = tx.last_insert_rowid();
        if imports_account_usage_snapshot {
            if let Some(account_usage_config) = account_usage_config {
                let extension_values = vec![crate::providers::ProviderExtensionValuesInput {
                    plugin_id:
                        crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID.to_string(),
                    namespace:
                        crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE.to_string(),
                    values: crate::domain::provider_account_usage::
                        sanitize_account_usage_extension_value_for_portable(&account_usage_config),
                }];
                crate::domain::provider_account_usage::ensure_account_usage_extension_owner_with_tx(
                    tx,
                    Some(&extension_values),
                )?;
                crate::providers::replace_extension_values(
                    tx,
                    provider_id,
                    Some(&extension_values),
                )?;
            }
            if let Some(credentials) = account_usage_credentials {
                crate::domain::provider_account_usage::restore_account_usage_credentials(
                    tx,
                    provider_id,
                    credentials.newapi_user_id.as_deref(),
                    credentials.newapi_access_token_plaintext.as_deref(),
                )?;
            }
        }
        let inserted_cli_key: String = tx
            .query_row(
                "SELECT cli_key FROM providers WHERE id = ?1",
                params![provider_id],
                |row| row.get(0),
            )
            .map_err(|e| db_err!("failed to read inserted provider cli_key: {e}"))?;
        let inserted_name: String = tx
            .query_row(
                "SELECT name FROM providers WHERE id = ?1",
                params![provider_id],
                |row| row.get(0),
            )
            .map_err(|e| db_err!("failed to read inserted provider name: {e}"))?;

        provider_id_by_cli_and_name.insert((inserted_cli_key.clone(), inserted_name), provider_id);
        first_provider_id_by_cli_key
            .entry(inserted_cli_key)
            .or_insert(provider_id);
        // Map old exported ID → new imported ID so source links can be remapped
        if let Some(exported_id) = id {
            provider_id_by_source_id.insert(exported_id, provider_id);
        }
        provider_id_by_uuid.insert(provider_uuid, provider_id);
        pending_provider_source_links.push(PendingProviderSourceLink {
            provider_id,
            source_provider_id_exported: source_provider_id,
            source_provider_cli_key,
            source_provider_uuid,
        });
        *sort_order += 1;
        providers_imported += 1;
    }

    for link in pending_provider_source_links {
        let source_provider_id = if use_provider_uuid_links {
            link.source_provider_uuid
                .as_ref()
                .and_then(|provider_uuid| provider_id_by_uuid.get(provider_uuid).copied())
        } else if let Some(exported_id) = link.source_provider_id_exported {
            provider_id_by_source_id.get(&exported_id).copied()
        } else {
            None
        };

        let source_provider_id = if use_provider_uuid_links {
            source_provider_id
        } else {
            source_provider_id.or_else(|| {
                link.source_provider_cli_key
                    .as_ref()
                    .and_then(|cli_key| first_provider_id_by_cli_key.get(cli_key).copied())
            })
        };

        let Some(source_id) = source_provider_id else {
            continue;
        };

        tx.execute(
            "UPDATE providers SET source_provider_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![source_id, now, link.provider_id],
        )
        .map_err(|e| db_err!("failed to update provider source_provider_id: {e}"))?;
    }

    let (sort_modes_imported, sort_mode_id_by_name, sort_mode_id_by_uuid) = import_sort_modes(
        tx,
        now,
        sort_modes,
        &provider_id_by_cli_and_name,
        &provider_id_by_uuid,
        use_sort_mode_uuid_links,
    )?;
    import_sort_mode_active(
        tx,
        now,
        sort_mode_active,
        &sort_mode_id_by_name,
        &sort_mode_id_by_uuid,
        use_sort_mode_uuid_links,
    )?;
    Ok(ImportedConfig {
        result: ConfigImportResult {
            providers_imported,
            sort_modes_imported,
        },
        provider_id_by_uuid,
    })
}

type ImportedSortModes = (u32, HashMap<String, i64>, HashMap<String, i64>);

fn import_sort_modes(
    tx: &Connection,
    now: i64,
    sort_modes: Vec<SortModeExport>,
    provider_id_by_cli_and_name: &HashMap<(String, String), i64>,
    provider_id_by_uuid: &HashMap<String, i64>,
    use_sort_mode_uuid_links: bool,
) -> AppResult<ImportedSortModes> {
    let mut imported = 0_u32;
    let mut sort_mode_id_by_name = HashMap::new();
    let mut sort_mode_id_by_uuid = HashMap::new();

    for sort_mode in sort_modes {
        let mode_uuid = sort_mode.mode_uuid.ok_or_else(|| {
            crate::shared::error::AppError::new(
                "SEC_INVALID_INPUT",
                "mode_uuid is missing after config import preflight",
            )
        })?;
        tx.execute(
            r#"
INSERT INTO sort_modes(name, created_at, updated_at)
VALUES (?1, ?2, ?2)
"#,
            params![sort_mode.name, now],
        )
        .map_err(|e| db_err!("failed to insert sort_mode: {e}"))?;
        let mode_id = tx.last_insert_rowid();
        let mode_name: String = tx
            .query_row(
                "SELECT name FROM sort_modes WHERE id = ?1",
                params![mode_id],
                |row| row.get(0),
            )
            .map_err(|e| db_err!("failed to read inserted sort_mode name: {e}"))?;
        sort_mode_id_by_name.insert(mode_name, mode_id);
        tx.execute(
            "INSERT INTO sort_mode_identities(mode_id, mode_uuid) VALUES (?1, ?2)",
            params![mode_id, mode_uuid],
        )
        .map_err(|e| db_err!("failed to insert sort_mode identity: {e}"))?;
        sort_mode_id_by_uuid.insert(mode_uuid, mode_id);

        for provider in sort_mode.providers {
            if !(0..=crate::providers::MAX_SESSION_REUSE_PRIORITY)
                .contains(&provider.session_reuse_priority)
            {
                return Err(format!(
                    "SEC_INVALID_INPUT: session_reuse_priority must be between 0 and {}",
                    crate::providers::MAX_SESSION_REUSE_PRIORITY
                )
                .into());
            }
            let provider_id = if use_sort_mode_uuid_links {
                provider
                    .provider_uuid
                    .as_ref()
                    .and_then(|provider_uuid| provider_id_by_uuid.get(provider_uuid))
                    .copied()
            } else {
                provider_id_by_cli_and_name
                    .get(&(provider.cli_key.clone(), provider.provider_cli_key.clone()))
                    .copied()
            }
            .ok_or_else(|| {
                crate::shared::error::AppError::from(format!(
                    "DB_NOT_FOUND: provider not found for sort mode: cli_key={}, provider={}",
                    provider.cli_key, provider.provider_cli_key
                ))
            })?;
            let cross_policy_json = provider
                .cross_provider_model_routing_policy
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|e| format!("SYSTEM_ERROR: failed to serialize cross policy: {e}"))?;

            tx.execute(
                r#"
INSERT INTO sort_mode_providers(
  mode_id,
  cli_key,
  provider_id,
  sort_order,
  enabled,
  session_reuse_priority,
  cross_provider_model_routing_policy_json,
  created_at,
  updated_at
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
"#,
                params![
                    mode_id,
                    provider.cli_key,
                    provider_id,
                    provider.sort_order,
                    bool_to_int(provider.enabled),
                    provider.session_reuse_priority,
                    cross_policy_json,
                    now,
                ],
            )
            .map_err(|e| db_err!("failed to insert sort_mode_provider: {e}"))?;
        }

        imported += 1;
    }

    Ok((imported, sort_mode_id_by_name, sort_mode_id_by_uuid))
}

fn import_sort_mode_active(
    tx: &Connection,
    now: i64,
    sort_mode_active: HashMap<String, String>,
    sort_mode_id_by_name: &HashMap<String, i64>,
    sort_mode_id_by_uuid: &HashMap<String, i64>,
    use_sort_mode_uuid_links: bool,
) -> AppResult<()> {
    for (cli_key, mode_reference) in sort_mode_active {
        let mode_id = if use_sort_mode_uuid_links {
            sort_mode_id_by_uuid.get(&mode_reference)
        } else {
            sort_mode_id_by_name.get(&mode_reference)
        }
        .copied()
        .ok_or_else(|| {
            crate::shared::error::AppError::from(format!(
                "DB_NOT_FOUND: active sort mode not found: {mode_reference}"
            ))
        })?;
        tx.execute(
            r#"
INSERT INTO sort_mode_active(cli_key, mode_id, updated_at)
VALUES (?1, ?2, ?3)
ON CONFLICT(cli_key) DO UPDATE SET
  mode_id = excluded.mode_id,
  updated_at = excluded.updated_at
"#,
            params![cli_key, mode_id, now],
        )
        .map_err(|e| db_err!("failed to insert sort_mode_active: {e}"))?;
    }
    Ok(())
}

#[allow(clippy::type_complexity)]
pub(super) fn clear_existing_config_data(conn: &Connection) -> AppResult<()> {
    let statements = [
        "DELETE FROM sort_mode_providers",
        "DELETE FROM sort_mode_active",
        "DELETE FROM sort_modes",
        "DELETE FROM provider_circuit_breakers",
        "DELETE FROM providers",
    ];
    for statement in statements {
        conn.execute(statement, [])
            .map_err(|e| db_err!("failed to clear table with '{statement}': {e}"))?;
    }
    Ok(())
}
