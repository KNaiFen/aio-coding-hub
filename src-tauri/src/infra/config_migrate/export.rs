//! Config export: read proxy configuration tables into a ConfigBundle.

use crate::shared::error::{db_err, AppResult};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;

use super::{
    normalize_oauth_refresh_lead_seconds, ProviderAccountUsageCredentialsExport, ProviderExport,
    SortModeExport, SortModeProviderExport,
};

pub(super) fn query_exported_at(conn: &Connection) -> AppResult<String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
        row.get(0)
    })
    .map_err(|e| db_err!("failed to query export timestamp: {e}"))
}

pub(super) fn load_provider_cli_key_by_id(conn: &Connection) -> AppResult<HashMap<i64, String>> {
    let mut stmt = conn
        .prepare_cached("SELECT id, cli_key FROM providers")
        .map_err(|e| db_err!("failed to prepare provider cli_key query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| db_err!("failed to query provider cli_keys: {e}"))?;

    let mut map = HashMap::new();
    for row in rows {
        let (id, cli_key) = row.map_err(|e| db_err!("failed to read provider cli_key row: {e}"))?;
        map.insert(id, cli_key);
    }
    Ok(map)
}

pub(super) fn export_providers(
    conn: &Connection,
    provider_cli_key_by_id: &HashMap<i64, String>,
) -> AppResult<Vec<ProviderExport>> {
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT
  id,
  provider_uuid,
  cli_key,
  name,
  base_url,
  base_urls_json,
  base_url_mode,
  api_key_plaintext,
  auth_mode,
  oauth_provider_type,
  oauth_min_remaining_percent,
  oauth_use_credits,
  oauth_access_token,
  oauth_refresh_token,
  oauth_id_token,
  oauth_expires_at,
  oauth_token_uri,
  oauth_client_id,
  oauth_client_secret,
  oauth_email,
  oauth_refresh_lead_s,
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
  (SELECT source.provider_uuid FROM providers source WHERE source.id = providers.source_provider_id)
    AS source_provider_uuid,
  bridge_type,
  custom_headers_json,
  proxy_mode,
  proxy_preset_uuid,
  upstream_http_protocol,
  upstream_request_compression,
  model_routing_policy_json
FROM providers
ORDER BY cli_key ASC, sort_order ASC, id ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare providers export query: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            let base_url: String = row.get("base_url")?;
            let base_urls_json: String = row.get("base_urls_json")?;
            let mut base_urls =
                serde_json::from_str::<Vec<String>>(&base_urls_json).unwrap_or_default();
            base_urls.retain(|value| !value.trim().is_empty());
            if base_urls.is_empty() && !base_url.trim().is_empty() {
                base_urls.push(base_url);
            }

            Ok(ProviderExport {
                proxy_mode: Some(crate::domain::proxy_presets::ProviderProxyMode::from_db(
                    &row.get::<_, String>("proxy_mode")?,
                )?),
                proxy_preset_uuid: row.get("proxy_preset_uuid")?,
                upstream_http_protocol: crate::providers::ProviderHttpProtocol::from_db(
                    &row.get::<_, String>("upstream_http_protocol")?,
                )?,
                upstream_request_compression:
                    crate::providers::ProviderRequestCompression::from_db(
                        &row.get::<_, String>("upstream_request_compression")?,
                    )?,
                oauth_min_remaining_percent: row.get("oauth_min_remaining_percent")?,
                oauth_use_credits: row.get("oauth_use_credits")?,
                id: row.get("id")?,
                provider_uuid: Some(row.get("provider_uuid")?),
                cli_key: row.get("cli_key")?,
                name: row.get("name")?,
                base_urls,
                base_url_mode: row.get("base_url_mode")?,
                api_key_plaintext: row.get("api_key_plaintext")?,
                auth_mode: row
                    .get::<_, Option<String>>("auth_mode")?
                    .unwrap_or_else(|| "api_key".to_string()),
                oauth_provider_type: row.get("oauth_provider_type")?,
                oauth_access_token: row.get("oauth_access_token")?,
                oauth_refresh_token: row.get("oauth_refresh_token")?,
                oauth_id_token: row.get("oauth_id_token")?,
                oauth_token_expiry: row.get("oauth_expires_at")?,
                oauth_scopes: None,
                oauth_token_uri: row.get("oauth_token_uri")?,
                oauth_client_id: row.get("oauth_client_id")?,
                oauth_client_secret: row.get("oauth_client_secret")?,
                oauth_email: row.get("oauth_email")?,
                oauth_refresh_lead_seconds: normalize_oauth_refresh_lead_seconds(
                    row.get::<_, i64>("oauth_refresh_lead_s")?,
                ),
                oauth_last_refreshed_at: row.get("oauth_last_refreshed_at")?,
                oauth_last_error: row.get("oauth_last_error")?,
                claude_models_json: row.get("claude_models_json")?,
                supported_models_json: row.get("supported_models_json")?,
                model_mapping_json: row.get("model_mapping_json")?,
                enabled: row.get::<_, i64>("enabled")? != 0,
                priority: row.get("priority")?,
                cost_multiplier: row.get("cost_multiplier")?,
                limit_5h_usd: row.get("limit_5h_usd")?,
                limit_daily_usd: row.get("limit_daily_usd")?,
                limit_weekly_usd: row.get("limit_weekly_usd")?,
                limit_monthly_usd: row.get("limit_monthly_usd")?,
                limit_total_usd: row.get("limit_total_usd")?,
                daily_reset_mode: row.get("daily_reset_mode")?,
                daily_reset_time: row.get("daily_reset_time")?,
                tags_json: row.get("tags_json")?,
                note: row.get("note")?,
                source_provider_id: row.get("source_provider_id")?,
                source_provider_cli_key: row
                    .get::<_, Option<i64>>("source_provider_id")?
                    .and_then(|source_id| provider_cli_key_by_id.get(&source_id).cloned()),
                source_provider_uuid: row.get("source_provider_uuid")?,
                bridge_type: row.get("bridge_type")?,
                custom_headers:
                    crate::shared::provider_headers::parse_provider_custom_headers_json(
                        &row.get::<_, String>("custom_headers_json")?,
                    )?,
                model_routing_policy_override:
                    crate::providers::model_routing_policy_override_from_json(
                        row.get("model_routing_policy_json")?,
                    ),
                account_usage_config: None,
                account_usage_credentials: None,
            })
        })
        .map_err(|e| db_err!("failed to query providers for export: {e}"))?;

    let mut providers = Vec::new();
    for row in rows {
        providers.push(row.map_err(|e| db_err!("failed to read provider export row: {e}"))?);
    }
    for provider in &mut providers {
        let provider_id = provider
            .id
            .ok_or_else(|| "DB_INVALID_DATA: exported provider ID is missing".to_string())?;
        provider.account_usage_config = export_account_usage_config(conn, provider_id)?;
        let credentials = crate::domain::provider_account_usage::load_account_usage_credentials(
            conn,
            provider_id,
        )?;
        if credentials.new_api_user_id.is_some() || credentials.new_api_access_token.is_some() {
            provider.account_usage_credentials = Some(ProviderAccountUsageCredentialsExport {
                newapi_user_id: credentials.new_api_user_id,
                newapi_access_token_plaintext: credentials.new_api_access_token,
            });
        }
    }
    Ok(providers)
}

fn export_account_usage_config(
    conn: &Connection,
    provider_id: i64,
) -> AppResult<Option<serde_json::Value>> {
    let values_json = conn
        .query_row(
            r#"
SELECT values_json
FROM provider_extension_values
WHERE provider_id = ?1 AND plugin_id = ?2 AND namespace = ?3
"#,
            params![
                provider_id,
                crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID,
                crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE,
            ],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| db_err!("failed to query account usage config export: {error}"))?;
    let Some(values_json) = values_json else {
        return Ok(None);
    };
    let values = serde_json::from_str::<serde_json::Value>(&values_json)
        .map_err(|_| "DB_INVALID_DATA: provider account usage config is invalid".to_string())?;
    Ok(Some(
        crate::domain::provider_account_usage::sanitize_account_usage_extension_value_for_portable(
            &values,
        ),
    ))
}

pub(super) fn export_sort_modes(conn: &Connection) -> AppResult<Vec<SortModeExport>> {
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT mode.id, identity.mode_uuid, mode.name
FROM sort_modes mode
JOIN sort_mode_identities identity ON identity.mode_id = mode.id
ORDER BY mode.id ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare sort_modes export query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| db_err!("failed to query sort_modes for export: {e}"))?;

    let mut modes = Vec::new();
    for row in rows {
        let (mode_id, mode_uuid, name) =
            row.map_err(|e| db_err!("failed to read sort_mode row: {e}"))?;
        modes.push(SortModeExport {
            mode_uuid: Some(mode_uuid),
            name,
            is_default: false,
            providers: export_sort_mode_providers(conn, mode_id)?,
        });
    }
    Ok(modes)
}

fn export_sort_mode_providers(
    conn: &Connection,
    mode_id: i64,
) -> AppResult<Vec<SortModeProviderExport>> {
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT
  mp.cli_key,
  p.provider_uuid,
  p.name,
  mp.sort_order,
  mp.enabled,
  mp.session_reuse_priority,
  mp.cross_provider_model_routing_policy_json
FROM sort_mode_providers mp
JOIN providers p ON p.id = mp.provider_id
WHERE mp.mode_id = ?1
ORDER BY mp.sort_order ASC, p.id ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare sort_mode_providers export query: {e}"))?;
    let rows = stmt
        .query_map(params![mode_id], |row| {
            Ok(SortModeProviderExport {
                cli_key: row.get(0)?,
                provider_uuid: Some(row.get(1)?),
                // Historical field name in bundle schema; stores provider name.
                provider_cli_key: row.get(2)?,
                sort_order: row.get(3)?,
                enabled: row.get::<_, i64>(4)? != 0,
                session_reuse_priority: row.get(5)?,
                cross_provider_model_routing_policy: row
                    .get::<_, Option<String>>(6)?
                    .and_then(|raw| serde_json::from_str(&raw).ok()),
            })
        })
        .map_err(|e| db_err!("failed to query sort_mode_providers for export: {e}"))?;

    let mut items = Vec::new();
    for row in rows {
        items.push(row.map_err(|e| db_err!("failed to read sort_mode_provider row: {e}"))?);
    }
    Ok(items)
}

pub(super) fn export_sort_mode_active(conn: &Connection) -> AppResult<HashMap<String, String>> {
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT a.cli_key, identity.mode_uuid
FROM sort_mode_active a
JOIN sort_mode_identities identity ON identity.mode_id = a.mode_id
ORDER BY a.cli_key ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare sort_mode_active export query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| db_err!("failed to query sort_mode_active for export: {e}"))?;

    let mut items = HashMap::new();
    for row in rows {
        let (cli_key, mode_uuid) =
            row.map_err(|e| db_err!("failed to read sort_mode_active row: {e}"))?;
        items.insert(cli_key, mode_uuid);
    }
    Ok(items)
}
