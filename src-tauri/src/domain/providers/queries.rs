//! Database CRUD operations for providers.

use super::types::*;
use super::validation::*;
use crate::db;
use crate::domain::provider_oauth_limits as oauth_limits;
use crate::domain::proxy_presets::{self, ProviderProxyMode};
use crate::shared::error::db_err;
use crate::shared::provider_headers::{
    normalize_provider_custom_headers, parse_provider_custom_headers_json,
    serialize_provider_custom_headers_json,
};
use crate::shared::sqlite::enabled_to_int;
use crate::shared::time::now_unix_seconds;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, TransactionBehavior};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;

const PROVIDER_USAGE_PROJECTION_BATCH_SIZE: usize = 100;
const PROVIDER_USAGE_PROJECTION_BATCH_PAUSE: Duration = Duration::from_millis(10);
const MAX_OBSERVER_PROVIDER_ROWS: usize = 512;

fn mark_provider_discovery_stale(
    conn: &Connection,
    provider_id: i64,
    now: i64,
) -> crate::shared::error::AppResult<()> {
    conn.execute(
        "UPDATE provider_model_catalogs SET stale = 1 WHERE provider_id = ?1",
        params![provider_id],
    )
    .map_err(|e| db_err!("failed to mark provider model catalog stale: {e}"))?;
    conn.execute(
        "UPDATE provider_models SET stale = 1, updated_at = ?1 WHERE provider_id = ?2 AND source = 'discovered'",
        params![now, provider_id],
    )
    .map_err(|e| db_err!("failed to mark discovered provider models stale: {e}"))?;
    Ok(())
}

pub(super) fn retry_policy_override_from_json(
    raw: Option<String>,
) -> Option<crate::settings::UpstreamRetryPolicy> {
    let raw = raw?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut policy = match serde_json::from_str::<crate::settings::UpstreamRetryPolicy>(trimmed) {
        Ok(policy) => policy,
        Err(err) => {
            tracing::warn!(
                error = %err,
                "invalid provider upstream retry policy override JSON; disabling provider override instead of inheriting global policy"
            );
            return Some(crate::settings::UpstreamRetryPolicy {
                enabled: false,
                ..Default::default()
            });
        }
    };
    crate::settings::sanitize_upstream_retry_policy(&mut policy);
    Some(policy)
}

pub(super) fn retry_policy_override_to_json(
    policy: Option<crate::settings::UpstreamRetryPolicy>,
) -> crate::shared::error::AppResult<Option<String>> {
    let Some(mut policy) = policy else {
        return Ok(None);
    };
    crate::settings::normalize_upstream_retry_policy_for_write(&mut policy)?;
    serde_json::to_string(&policy)
        .map(Some)
        .map_err(|e| format!("SYSTEM_ERROR: failed to serialize retry policy override: {e}").into())
}

pub(crate) fn model_routing_policy_override_from_json(
    raw: Option<String>,
) -> Option<crate::settings::ModelRoutingPolicy> {
    let raw = raw?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut policy = match serde_json::from_str::<crate::settings::ModelRoutingPolicy>(trimmed) {
        Ok(policy) => policy,
        Err(error) => {
            tracing::warn!(
                error = %error,
                "invalid provider model routing policy JSON; disabling provider override instead of inheriting global policy"
            );
            return Some(crate::settings::ModelRoutingPolicy::default());
        }
    };
    crate::settings::sanitize_model_routing_policy(&mut policy);
    Some(policy)
}

pub(crate) fn model_routing_policy_override_to_json(
    policy: Option<crate::settings::ModelRoutingPolicy>,
) -> crate::shared::error::AppResult<Option<String>> {
    let Some(mut policy) = policy else {
        return Ok(None);
    };
    crate::settings::normalize_model_routing_policy_for_write(&mut policy)?;
    serde_json::to_string(&policy).map(Some).map_err(|error| {
        format!("SYSTEM_ERROR: failed to serialize model routing policy override: {error}").into()
    })
}

fn cross_provider_model_routing_policy_from_json(
    raw: Option<String>,
) -> Option<crate::settings::CrossProviderModelRoutingPolicy> {
    let raw = raw?;
    let mut policy =
        serde_json::from_str::<crate::settings::CrossProviderModelRoutingPolicy>(raw.trim())
            .ok()?;
    crate::settings::sanitize_cross_provider_model_routing_policy(&mut policy);
    Some(policy)
}

fn decode_provider_row(
    row: &rusqlite::Row<'_>,
    cli_key: &str,
) -> Result<DecodedProviderRow, rusqlite::Error> {
    let base_url_fallback: String = row.get("base_url")?;
    let base_urls_json: String = row.get("base_urls_json")?;
    let base_url_mode_raw: String = row.get("base_url_mode")?;
    let claude_models_json: String = row.get("claude_models_json")?;
    let model_mapping_json: String = row.get("model_mapping_json")?;
    let daily_reset_mode_raw: String = row.get("daily_reset_mode")?;
    let daily_reset_time_raw: String = row.get("daily_reset_time")?;

    Ok(DecodedProviderRow {
        proxy_mode: ProviderProxyMode::from_db(&row.get::<_, String>("proxy_mode")?)?,
        proxy_preset_uuid: row.get("proxy_preset_uuid")?,
        upstream_http_protocol: ProviderHttpProtocol::from_db(
            &row.get::<_, String>("upstream_http_protocol")?,
        )?,
        upstream_request_compression: ProviderRequestCompression::from_db(
            &row.get::<_, String>("upstream_request_compression")?,
        )?,
        oauth_min_remaining_percent: row.get("oauth_min_remaining_percent")?,
        oauth_use_credits: row.get("oauth_use_credits")?,
        custom_headers: parse_provider_custom_headers_json(
            &row.get::<_, String>("custom_headers_json")?,
        )?,
        id: row.get("id")?,
        name: row.get("name")?,
        base_urls: base_urls_from_row(&base_url_fallback, &base_urls_json),
        base_url_mode: ProviderBaseUrlMode::parse(&base_url_mode_raw)
            .unwrap_or(ProviderBaseUrlMode::Order),
        claude_models: if cli_key == "claude" {
            claude_models_from_json(&claude_models_json)
        } else {
            ClaudeModels::default()
        },
        model_mapping: if cli_key == "codex" {
            model_mapping_from_json(&model_mapping_json)
        } else {
            ModelMapping::default()
        },
        availability_test_model: normalize_model_slot(
            row.get::<_, Option<String>>("availability_test_model")?,
        ),
        availability_probe_enabled: row.get::<_, i64>("availability_probe_enabled")? != 0,
        availability_probe_interval_minutes: row
            .get::<_, i64>("availability_probe_interval_minutes")?
            .try_into()
            .unwrap_or(DEFAULT_AVAILABILITY_PROBE_INTERVAL_MINUTES),
        limit_5h_usd: row.get("limit_5h_usd")?,
        limit_daily_usd: row.get("limit_daily_usd")?,
        daily_reset_mode: DailyResetMode::parse(&daily_reset_mode_raw)
            .unwrap_or(DailyResetMode::Fixed),
        daily_reset_time: normalize_reset_time_hms_lossy(&daily_reset_time_raw),
        limit_weekly_usd: row.get("limit_weekly_usd")?,
        limit_monthly_usd: row.get("limit_monthly_usd")?,
        limit_total_usd: row.get("limit_total_usd")?,
        auth_mode: row
            .get::<_, Option<String>>("auth_mode")?
            .unwrap_or_else(|| "api_key".to_string()),
        oauth_provider_type: row.get("oauth_provider_type")?,
        source_provider_id: row.get("source_provider_id")?,
        bridge_type: row.get("bridge_type").unwrap_or(None),
        upstream_retry_policy_override: retry_policy_override_from_json(
            row.get::<_, Option<String>>("upstream_retry_policy_json")
                .unwrap_or(None),
        ),
        model_routing_policy_override: model_routing_policy_override_from_json(
            row.get::<_, Option<String>>("model_routing_policy_json")
                .unwrap_or(None),
        ),
    })
}

fn row_to_summary(row: &rusqlite::Row<'_>) -> Result<ProviderSummary, rusqlite::Error> {
    let cli_key: String = row.get("cli_key")?;
    let tags_json: String = row.get("tags_json")?;
    let decoded = decode_provider_row(row, &cli_key)?;

    Ok(ProviderSummary {
        proxy_mode: decoded.proxy_mode,
        proxy_preset_uuid: decoded.proxy_preset_uuid,
        upstream_http_protocol: decoded.upstream_http_protocol,
        upstream_request_compression: decoded.upstream_request_compression,
        oauth_min_remaining_percent: decoded.oauth_min_remaining_percent,
        oauth_use_credits: decoded.oauth_use_credits,
        custom_headers: decoded.custom_headers,
        id: decoded.id,
        provider_uuid: row.get("provider_uuid")?,
        cli_key,
        name: decoded.name,
        base_urls: decoded.base_urls,
        base_url_mode: decoded.base_url_mode,
        claude_models: decoded.claude_models,
        model_mapping: decoded.model_mapping,
        availability_test_model: decoded.availability_test_model,
        availability_probe_enabled: decoded.availability_probe_enabled,
        availability_probe_interval_minutes: decoded.availability_probe_interval_minutes,
        enabled: row.get::<_, i64>("enabled")? != 0,
        priority: row.get("priority")?,
        cost_multiplier: row.get("cost_multiplier")?,
        limit_5h_usd: decoded.limit_5h_usd,
        limit_daily_usd: decoded.limit_daily_usd,
        daily_reset_mode: decoded.daily_reset_mode,
        daily_reset_time: decoded.daily_reset_time,
        limit_weekly_usd: decoded.limit_weekly_usd,
        limit_monthly_usd: decoded.limit_monthly_usd,
        limit_total_usd: decoded.limit_total_usd,
        tags: tags_from_json(&tags_json),
        note: row.get("note")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        auth_mode: decoded.auth_mode,
        oauth_provider_type: decoded.oauth_provider_type,
        oauth_email: row.get("oauth_email")?,
        oauth_expires_at: row.get("oauth_expires_at")?,
        oauth_last_error: row.get("oauth_last_error")?,
        source_provider_id: decoded.source_provider_id,
        bridge_type: decoded.bridge_type,
        stream_idle_timeout_seconds: parse_positive_optional_u32(
            row.get("stream_idle_timeout_seconds").unwrap_or(None),
        ),
        extension_values: Vec::new(),
        upstream_retry_policy_override: decoded.upstream_retry_policy_override,
        model_routing_policy_override: decoded.model_routing_policy_override,
        api_key_configured: row
            .get::<_, Option<i64>>("api_key_configured")
            .unwrap_or(None)
            .unwrap_or(0)
            != 0,
        newapi_account_user_id: None,
        newapi_account_access_token_configured: false,
    })
}

fn map_extension_value(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderExtensionValues> {
    let values_json: String = row.get("values_json")?;
    let values = serde_json::from_str::<serde_json::Value>(&values_json)
        .unwrap_or_else(|_| serde_json::Value::Object(serde_json::Map::new()));
    Ok(ProviderExtensionValues {
        plugin_id: row.get("plugin_id")?,
        namespace: row.get("namespace")?,
        values,
        updated_at: row.get("updated_at")?,
    })
}

fn list_extension_values(
    conn: &Connection,
    provider_id: i64,
) -> crate::shared::error::AppResult<Vec<ProviderExtensionValues>> {
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT
  plugin_id,
  namespace,
  values_json,
  updated_at
FROM provider_extension_values
WHERE provider_id = ?1
ORDER BY plugin_id ASC, namespace ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare provider extension values query: {e}"))?;

    let rows = stmt
        .query_map(params![provider_id], map_extension_value)
        .map_err(|e| db_err!("failed to list provider extension values: {e}"))?;

    let mut values = Vec::new();
    for row in rows {
        values.push(row.map_err(|e| db_err!("failed to read provider extension value: {e}"))?);
    }
    Ok(values)
}

fn list_extension_values_for_providers(
    conn: &Connection,
    provider_ids: impl Iterator<Item = i64>,
) -> crate::shared::error::AppResult<HashMap<i64, Vec<ProviderExtensionValues>>> {
    let ids = provider_ids.collect::<Vec<_>>();
    let mut values = HashMap::<_, Vec<_>>::new();
    if ids.is_empty() {
        return Ok(values);
    }
    let ids =
        serde_json::to_string(&ids).map_err(|e| db_err!("failed to encode provider ids: {e}"))?;
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT provider_id, plugin_id, namespace, values_json, updated_at
FROM provider_extension_values
WHERE provider_id IN (SELECT value FROM json_each(?1))
ORDER BY provider_id, plugin_id, namespace
"#,
        )
        .map_err(|e| db_err!("failed to prepare batch extension values query: {e}"))?;
    let rows = stmt
        .query_map([ids], |row| {
            Ok((row.get::<_, i64>("provider_id")?, map_extension_value(row)?))
        })
        .map_err(|e| db_err!("failed to list batch extension values: {e}"))?;
    for row in rows {
        let (provider_id, value) =
            row.map_err(|e| db_err!("failed to read provider extension value: {e}"))?;
        values.entry(provider_id).or_default().push(value);
    }
    Ok(values)
}

fn fill_summary_extension_values(
    conn: &Connection,
    summary: &mut ProviderSummary,
) -> crate::shared::error::AppResult<()> {
    summary.extension_values = list_extension_values(conn, summary.id)?;
    Ok(())
}

fn fill_summary_account_usage_credentials(
    conn: &Connection,
    summary: &mut ProviderSummary,
) -> crate::shared::error::AppResult<()> {
    let credentials =
        crate::domain::provider_account_usage::load_account_usage_credentials(conn, summary.id)?;
    summary.newapi_account_user_id = credentials.new_api_user_id;
    summary.newapi_account_access_token_configured = credentials.new_api_access_token.is_some();
    Ok(())
}

fn fill_gateway_extension_values(
    conn: &Connection,
    provider: &mut ProviderForGateway,
) -> crate::shared::error::AppResult<()> {
    provider.extension_values = list_extension_values(conn, provider.id)?;
    Ok(())
}

pub(crate) fn replace_extension_values(
    conn: &Connection,
    provider_id: i64,
    values: Option<&[ProviderExtensionValuesInput]>,
) -> crate::shared::error::AppResult<bool> {
    let existing_account_usage_values = conn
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
        .map_err(|error| db_err!("failed to read provider account usage values: {error}"))?
        .map(|raw| {
            serde_json::from_str::<serde_json::Value>(&raw).map_err(|_| {
                crate::shared::error::AppError::from(
                    "DB_INVALID_DATA: provider account usage values are invalid".to_string(),
                )
            })
        })
        .transpose()?;
    let current_base_url = conn
        .query_row(
            "SELECT base_url FROM providers WHERE id = ?1",
            params![provider_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| db_err!("failed to read provider base URL: {error}"))?
        .ok_or_else(|| crate::shared::error::AppError::from("DB_NOT_FOUND: provider not found"))?;

    let Some(values) = values else {
        let Some(existing_values) = existing_account_usage_values.as_ref() else {
            return Ok(false);
        };
        let normalized_values = crate::domain::provider_account_usage::
            sanitize_account_usage_extension_value_for_persistence(
                existing_values,
                Some(existing_values),
                Some(&current_base_url),
            );
        if normalized_values == *existing_values {
            return Ok(false);
        }

        let values_json = serde_json::to_string(&normalized_values)
            .map_err(|error| format!("SYSTEM_ERROR: {error}"))?;
        let changed = conn
            .execute(
                r#"
UPDATE provider_extension_values
SET values_json = ?1, updated_at = ?2
WHERE provider_id = ?3 AND plugin_id = ?4 AND namespace = ?5
"#,
                params![
                    values_json,
                    now_unix_seconds(),
                    provider_id,
                    crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID,
                    crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE,
                ],
            )
            .map_err(|error| {
                db_err!("failed to sanitize provider account usage values: {error}")
            })?;
        return Ok(changed > 0);
    };

    conn.execute(
        "DELETE FROM provider_extension_values
         WHERE provider_id = ?1 AND plugin_id = ?2 AND namespace = ?3",
        params![
            provider_id,
            crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID,
            crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE,
        ],
    )
    .map_err(|e| db_err!("failed to clear provider account usage values: {e}"))?;

    let now = now_unix_seconds();
    for value in values {
        let plugin_id = value.plugin_id.trim();
        if plugin_id.is_empty() {
            return Err("SEC_INVALID_INPUT: extension_values.plugin_id is required"
                .to_string()
                .into());
        }

        let namespace = value.namespace.trim();
        if namespace.is_empty() {
            return Err("SEC_INVALID_INPUT: extension_values.namespace is required"
                .to_string()
                .into());
        }

        let normalized_values = if plugin_id
            == crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID
            && namespace == crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE
        {
            crate::domain::provider_account_usage::validate_account_usage_extension_value(
                &value.values,
            )
            .map_err(|message| crate::shared::error::AppError::new("SEC_INVALID_INPUT", message))?;
            crate::domain::provider_account_usage::
                sanitize_account_usage_extension_value_for_persistence(
                    &value.values,
                    existing_account_usage_values.as_ref(),
                    Some(&current_base_url),
                )
        } else {
            value.values.clone()
        };
        let values_json =
            serde_json::to_string(&normalized_values).map_err(|e| format!("SYSTEM_ERROR: {e}"))?;

        conn.execute(
            r#"
INSERT INTO provider_extension_values(
  provider_id,
  plugin_id,
  namespace,
  values_json,
  updated_at
) VALUES (?1, ?2, ?3, ?4, ?5)
ON CONFLICT(provider_id, plugin_id, namespace) DO UPDATE SET
  values_json = excluded.values_json,
  updated_at = excluded.updated_at
"#,
            params![provider_id, plugin_id, namespace, values_json, now],
        )
        .map_err(|e| db_err!("failed to save provider extension values: {e}"))?;
    }

    Ok(true)
}

pub(crate) fn get_by_id(
    conn: &Connection,
    provider_id: i64,
) -> crate::shared::error::AppResult<ProviderSummary> {
    let mut summary = conn
        .query_row(
            r#"
SELECT
  id,
  provider_uuid,
  cli_key,
  name,
  base_url,
  base_urls_json,
  base_url_mode,
  claude_models_json,
  model_mapping_json,
  availability_test_model,
  availability_probe_enabled,
  availability_probe_interval_minutes,
  tags_json,
  note,
  enabled,
  priority,
  cost_multiplier,
  limit_5h_usd,
  limit_daily_usd,
  daily_reset_mode,
  daily_reset_time,
  limit_weekly_usd,
  limit_monthly_usd,
  limit_total_usd,
  created_at,
  updated_at,
  auth_mode,
  oauth_provider_type,
  oauth_min_remaining_percent,
  oauth_use_credits,
  oauth_email,
  oauth_expires_at,
  oauth_last_error,
  source_provider_id,
  bridge_type,
  stream_idle_timeout_seconds,
  custom_headers_json,
  proxy_mode,
  proxy_preset_uuid,
  upstream_http_protocol,
  upstream_request_compression,
  upstream_retry_policy_json,
  model_routing_policy_json,
  CASE WHEN COALESCE(api_key_plaintext, '') = '' THEN 0 ELSE 1 END AS api_key_configured
FROM providers
WHERE id = ?1
"#,
            params![provider_id],
            row_to_summary,
        )
        .optional()
        .map_err(|e| db_err!("failed to query provider: {e}"))?
        .ok_or_else(|| crate::shared::error::AppError::from("DB_NOT_FOUND: provider not found"))?;
    fill_summary_extension_values(conn, &mut summary)?;
    fill_summary_account_usage_credentials(conn, &mut summary)?;
    Ok(summary)
}

pub(crate) fn get_account_usage_fetch_context(
    conn: &Connection,
    provider_id: i64,
) -> crate::shared::error::AppResult<ProviderAccountUsageFetchContext> {
    let row = conn
        .query_row(
            r#"
SELECT
  p.provider_uuid,
  p.base_url,
  p.base_urls_json,
  p.auth_mode,
  p.source_provider_id,
  e.values_json,
  e.updated_at
FROM providers p
LEFT JOIN provider_extension_values e
  ON e.provider_id = p.id
 AND e.plugin_id = ?2
 AND e.namespace = ?3
WHERE p.id = ?1
"#,
            params![
                provider_id,
                crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID,
                crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE,
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<i64>>(6)?,
                ))
            },
        )
        .optional()
        .map_err(|error| db_err!("failed to query provider account usage context: {error}"))?
        .ok_or_else(|| crate::shared::error::AppError::from("DB_NOT_FOUND: provider not found"))?;
    let (
        provider_uuid,
        base_url,
        base_urls_json,
        auth_mode,
        source_provider_id,
        values_json,
        updated_at,
    ) = row;
    Ok(ProviderAccountUsageFetchContext {
        provider_uuid,
        base_urls: base_urls_from_row(&base_url, &base_urls_json),
        auth_mode: auth_mode.unwrap_or_else(|| "api_key".to_string()),
        source_provider_id,
        extension_values: account_usage_extension_values_from_row(values_json, updated_at)?,
    })
}

pub(crate) fn get_account_usage_credential_context(
    conn: &Connection,
    provider_id: i64,
) -> crate::shared::error::AppResult<ProviderAccountUsageCredentialContext> {
    let row = conn
        .query_row(
            r#"
SELECT
  p.provider_uuid,
  p.base_url,
  p.base_urls_json,
  p.auth_mode,
  p.source_provider_id,
  p.api_key_plaintext,
  e.values_json,
  e.updated_at
FROM providers p
LEFT JOIN provider_extension_values e
  ON e.provider_id = p.id
 AND e.plugin_id = ?2
 AND e.namespace = ?3
WHERE p.id = ?1
"#,
            params![
                provider_id,
                crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID,
                crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE,
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<i64>>(7)?,
                ))
            },
        )
        .optional()
        .map_err(|error| {
            db_err!("failed to query provider account usage credential context: {error}")
        })?
        .ok_or_else(|| crate::shared::error::AppError::from("DB_NOT_FOUND: provider not found"))?;
    let (
        provider_uuid,
        base_url,
        base_urls_json,
        auth_mode,
        source_provider_id,
        api_key_plaintext,
        values_json,
        updated_at,
    ) = row;
    Ok(ProviderAccountUsageCredentialContext {
        provider_uuid,
        base_urls: base_urls_from_row(&base_url, &base_urls_json),
        auth_mode: auth_mode.unwrap_or_else(|| "api_key".to_string()),
        source_provider_id,
        extension_values: account_usage_extension_values_from_row(values_json, updated_at)?,
        api_key_plaintext: api_key_plaintext.unwrap_or_default(),
    })
}

fn account_usage_extension_values_from_row(
    values_json: Option<String>,
    updated_at: Option<i64>,
) -> crate::shared::error::AppResult<Vec<ProviderExtensionValues>> {
    let Some(values_json) = values_json else {
        return Ok(Vec::new());
    };
    let values = serde_json::from_str(&values_json).map_err(|_| {
        crate::shared::error::AppError::from(
            "DB_INVALID_DATA: provider account usage values are invalid".to_string(),
        )
    })?;
    Ok(vec![ProviderExtensionValues {
        plugin_id: crate::domain::provider_account_usage::ACCOUNT_USAGE_PLUGIN_ID.to_string(),
        namespace: crate::domain::provider_account_usage::ACCOUNT_USAGE_NAMESPACE.to_string(),
        values,
        updated_at: updated_at.ok_or_else(|| {
            crate::shared::error::AppError::from(
                "DB_INVALID_DATA: provider account usage updated_at is missing".to_string(),
            )
        })?,
    }])
}

/// Returns the raw API key for any provider (not limited to Claude).
pub fn get_api_key_plaintext(
    db: &db::Db,
    provider_id: i64,
) -> crate::shared::error::AppResult<String> {
    let conn = db.open_connection()?;
    let key: Option<String> = conn
        .query_row(
            "SELECT api_key_plaintext FROM providers WHERE id = ?1",
            rusqlite::params![provider_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| db_err!("failed to query provider api_key: {e}"))?;

    key.ok_or_else(|| "DB_NOT_FOUND: provider not found".to_string().into())
}

pub fn names_by_id(
    db: &db::Db,
    provider_ids: &[i64],
) -> crate::shared::error::AppResult<HashMap<i64, String>> {
    let ids: Vec<i64> = provider_ids
        .iter()
        .copied()
        .filter(|id| *id > 0)
        .collect::<HashSet<i64>>()
        .into_iter()
        .collect();

    if ids.is_empty() {
        return Ok(HashMap::new());
    }

    let conn = db.open_connection()?;

    let placeholders = crate::db::sql_placeholders(ids.len());
    let sql = format!("SELECT id, name FROM providers WHERE id IN ({placeholders})");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| db_err!("failed to prepare query: {e}"))?;

    let mut rows = stmt
        .query(params_from_iter(ids.iter()))
        .map_err(|e| db_err!("failed to query provider names: {e}"))?;

    let mut out: HashMap<i64, String> = HashMap::new();
    while let Some(row) = rows
        .next()
        .map_err(|e| db_err!("failed to read provider row: {e}"))?
    {
        let id: i64 = row
            .get(0)
            .map_err(|e| db_err!("invalid provider id: {e}"))?;
        let name: String = row
            .get(1)
            .map_err(|e| db_err!("invalid provider name: {e}"))?;
        out.insert(id, name);
    }

    Ok(out)
}

pub(crate) fn cli_key_by_id(
    db: &db::Db,
    provider_id: i64,
) -> crate::shared::error::AppResult<Option<String>> {
    if provider_id <= 0 {
        return Err(format!("SEC_INVALID_INPUT: invalid provider_id={provider_id}").into());
    }

    let conn = db.open_connection()?;
    let cli_key = conn
        .query_row(
            "SELECT cli_key FROM providers WHERE id = ?1",
            params![provider_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| db_err!("failed to query provider cli_key: {e}"))?;
    Ok(cli_key)
}

pub fn list_by_cli(
    db: &db::Db,
    cli_key: &str,
) -> crate::shared::error::AppResult<Vec<ProviderSummary>> {
    validate_cli_key(cli_key)?;
    let conn = db.open_connection()?;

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
  claude_models_json,
  model_mapping_json,
  availability_test_model,
  availability_probe_enabled,
  availability_probe_interval_minutes,
  tags_json,
  note,
  enabled,
  priority,
  cost_multiplier,
  limit_5h_usd,
  limit_daily_usd,
  daily_reset_mode,
  daily_reset_time,
  limit_weekly_usd,
  limit_monthly_usd,
  limit_total_usd,
  created_at,
  updated_at,
  auth_mode,
  oauth_provider_type,
  oauth_min_remaining_percent,
  oauth_use_credits,
  oauth_email,
  oauth_expires_at,
  oauth_last_error,
  source_provider_id,
  bridge_type,
  stream_idle_timeout_seconds,
  custom_headers_json,
  proxy_mode,
  proxy_preset_uuid,
  upstream_http_protocol,
  upstream_request_compression,
  upstream_retry_policy_json,
  model_routing_policy_json,
  CASE WHEN COALESCE(api_key_plaintext, '') = '' THEN 0 ELSE 1 END AS api_key_configured,
  credentials.newapi_user_id,
  credentials.newapi_access_token_plaintext
FROM providers
LEFT JOIN (
  SELECT provider_id, newapi_user_id, newapi_access_token_plaintext
  FROM provider_account_usage_credentials
) credentials ON credentials.provider_id = providers.id
WHERE cli_key = ?1
ORDER BY
  COALESCE(
    (SELECT po.sort_order
     FROM provider_pool_order po
     WHERE po.cli_key = providers.cli_key
       AND po.provider_id = providers.id),
    9223372036854775807
  ) ASC,
  sort_order ASC,
  id DESC
"#,
        )
        .map_err(|e| db_err!("failed to prepare query: {e}"))?;

    let rows = stmt
        .query_map(params![cli_key], |row| {
            Ok((
                row_to_summary(row)?,
                row.get::<_, Option<String>>("newapi_user_id")?,
                row.get::<_, Option<String>>("newapi_access_token_plaintext")?,
            ))
        })
        .map_err(|e| db_err!("failed to list providers: {e}"))?;

    let mut items = Vec::new();
    for row in rows {
        let (mut item, user_id, token) =
            row.map_err(|e| db_err!("failed to read provider row: {e}"))?;
        let credentials = crate::domain::provider_account_usage::parse_account_usage_credentials(
            user_id.as_deref(),
            token.as_deref(),
        )?;
        item.newapi_account_user_id = credentials.new_api_user_id;
        item.newapi_account_access_token_configured = credentials.new_api_access_token.is_some();
        items.push(item);
    }
    let mut extensions =
        list_extension_values_for_providers(&conn, items.iter().map(|item| item.id))?;
    for item in &mut items {
        item.extension_values = extensions.remove(&item.id).unwrap_or_default();
    }

    Ok(items)
}

/// Map a database row to `ProviderForGateway`. Both gateway query functions share
/// the same column set, so this single mapper eliminates duplication.
fn map_gateway_provider_row(
    row: &rusqlite::Row<'_>,
    cli_key: &str,
    session_reuse_priority: i64,
) -> Result<ProviderForGateway, rusqlite::Error> {
    let decoded = decode_provider_row(row, cli_key)?;
    let cross_provider_model_routing_policy = decoded
        .model_routing_policy_override
        .as_ref()
        .and_then(|_| {
            cross_provider_model_routing_policy_from_json(
                row.get::<_, Option<String>>("cross_provider_model_routing_policy_json")
                    .unwrap_or(None),
            )
        });

    Ok(ProviderForGateway {
        proxy_mode: decoded.proxy_mode,
        proxy_preset_uuid: decoded.proxy_preset_uuid,
        upstream_http_protocol: decoded.upstream_http_protocol,
        upstream_request_compression: decoded.upstream_request_compression,
        oauth_min_remaining_percent: decoded.oauth_min_remaining_percent,
        oauth_use_credits: decoded.oauth_use_credits,
        custom_headers: decoded.custom_headers,
        id: decoded.id,
        provider_uuid: row.get("provider_uuid")?,
        session_reuse_priority,
        name: decoded.name,
        base_urls: decoded.base_urls,
        base_url_mode: decoded.base_url_mode,
        api_key_plaintext: row.get("api_key_plaintext")?,
        claude_models: decoded.claude_models,
        model_mapping: decoded.model_mapping,
        limit_5h_usd: decoded.limit_5h_usd,
        limit_daily_usd: decoded.limit_daily_usd,
        daily_reset_mode: decoded.daily_reset_mode,
        daily_reset_time: decoded.daily_reset_time,
        limit_weekly_usd: decoded.limit_weekly_usd,
        limit_monthly_usd: decoded.limit_monthly_usd,
        limit_total_usd: decoded.limit_total_usd,
        auth_mode: decoded.auth_mode,
        oauth_provider_type: decoded.oauth_provider_type,
        source_provider_id: decoded.source_provider_id,
        bridge_type: decoded.bridge_type,
        stream_idle_timeout_seconds: parse_positive_optional_u32(
            row.get("stream_idle_timeout_seconds").unwrap_or(None),
        ),
        extension_values: Vec::new(),
        upstream_retry_policy_override: decoded.upstream_retry_policy_override,
        model_routing_policy_override: decoded.model_routing_policy_override,
        cross_provider_model_routing_policy,
    })
}

fn list_enabled_for_gateway_in_sort_mode(
    conn: &Connection,
    cli_key: &str,
    mode_id: i64,
) -> crate::shared::error::AppResult<Vec<ProviderForGateway>> {
    let cli_key_owned = cli_key.to_string();
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT
  mp.session_reuse_priority,
  p.id,
  p.provider_uuid,
  p.name,
  p.base_url,
  p.base_urls_json,
  p.base_url_mode,
  p.api_key_plaintext,
  p.claude_models_json,
  p.model_mapping_json,
  p.availability_test_model,
  p.availability_probe_enabled,
  p.availability_probe_interval_minutes,
  p.limit_5h_usd,
  p.limit_daily_usd,
  p.daily_reset_mode,
  p.daily_reset_time,
  p.limit_weekly_usd,
  p.limit_monthly_usd,
  p.limit_total_usd,
  p.auth_mode,
  p.oauth_provider_type,
  p.oauth_min_remaining_percent,
  p.oauth_use_credits,
  p.source_provider_id,
  p.bridge_type,
  p.stream_idle_timeout_seconds,
  p.custom_headers_json,
  p.proxy_mode,
  p.proxy_preset_uuid,
  p.upstream_http_protocol,
  p.upstream_request_compression,
  p.upstream_retry_policy_json,
  p.model_routing_policy_json,
  mp.cross_provider_model_routing_policy_json
FROM sort_mode_providers mp
JOIN providers p ON p.id = mp.provider_id
WHERE mp.mode_id = ?1
  AND mp.cli_key = ?2
  AND p.cli_key = ?2
  AND mp.enabled = 1
  AND p.enabled = 1
ORDER BY mp.sort_order ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare gateway sort_mode query: {e}"))?;

    let rows = stmt
        .query_map(params![mode_id, cli_key], |row| {
            map_gateway_provider_row(row, &cli_key_owned, row.get("session_reuse_priority")?)
        })
        .map_err(|e| db_err!("failed to list gateway sort_mode providers: {e}"))?;

    let mut items = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| db_err!("failed to read gateway provider row: {e}"))?;
    let mut extensions =
        list_extension_values_for_providers(conn, items.iter().map(|item| item.id))?;
    for item in &mut items {
        item.extension_values = extensions.remove(&item.id).unwrap_or_default();
    }
    Ok(items)
}

fn list_enabled_for_gateway_default(
    conn: &Connection,
    cli_key: &str,
) -> crate::shared::error::AppResult<Vec<ProviderForGateway>> {
    let cli_key_owned = cli_key.to_string();
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT
  drp.session_reuse_priority,
  p.id,
  p.provider_uuid,
  p.name,
  p.base_url,
  p.base_urls_json,
  p.base_url_mode,
  p.api_key_plaintext,
  p.claude_models_json,
  p.model_mapping_json,
  p.availability_test_model,
  p.availability_probe_enabled,
  p.availability_probe_interval_minutes,
  p.limit_5h_usd,
  p.limit_daily_usd,
  p.daily_reset_mode,
  p.daily_reset_time,
  p.limit_weekly_usd,
  p.limit_monthly_usd,
  p.limit_total_usd,
  p.auth_mode,
  p.oauth_provider_type,
  p.oauth_min_remaining_percent,
  p.oauth_use_credits,
  p.source_provider_id,
  p.bridge_type,
  p.stream_idle_timeout_seconds,
  p.custom_headers_json,
  p.proxy_mode,
  p.proxy_preset_uuid,
  p.upstream_http_protocol,
  p.upstream_request_compression,
  p.upstream_retry_policy_json,
  p.model_routing_policy_json
FROM default_route_providers drp
JOIN providers p ON p.id = drp.provider_id
WHERE drp.cli_key = ?1
  AND p.cli_key = ?1
  AND p.enabled = 1
ORDER BY drp.sort_order ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare gateway provider query: {e}"))?;

    let rows = stmt
        .query_map(params![cli_key], |row| {
            map_gateway_provider_row(row, &cli_key_owned, row.get("session_reuse_priority")?)
        })
        .map_err(|e| db_err!("failed to list gateway providers: {e}"))?;

    let mut items = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| db_err!("failed to read gateway provider row: {e}"))?;
    let mut extensions =
        list_extension_values_for_providers(conn, items.iter().map(|item| item.id))?;
    for item in &mut items {
        item.extension_values = extensions.remove(&item.id).unwrap_or_default();
    }
    Ok(items)
}

pub(crate) fn get_enabled_for_gateway(
    db: &db::Db,
    cli_key: &str,
    provider_id: i64,
) -> crate::shared::error::AppResult<Option<ProviderForGateway>> {
    validate_cli_key(cli_key)?;
    let conn = db.open_connection()?;
    let cli_key_owned = cli_key.to_string();
    let provider = conn
        .query_row(
            r#"
SELECT
  0 AS session_reuse_priority,
  p.id, p.provider_uuid, p.name, p.base_url, p.base_urls_json, p.base_url_mode,
  p.api_key_plaintext, p.claude_models_json, p.model_mapping_json,
  p.availability_test_model, p.availability_probe_enabled,
  p.availability_probe_interval_minutes, p.limit_5h_usd, p.limit_daily_usd,
  p.daily_reset_mode, p.daily_reset_time, p.limit_weekly_usd, p.limit_monthly_usd,
  p.limit_total_usd, p.auth_mode, p.oauth_provider_type,
  p.oauth_min_remaining_percent, p.oauth_use_credits, p.source_provider_id,
  p.bridge_type, p.stream_idle_timeout_seconds, p.custom_headers_json,
  p.proxy_mode, p.proxy_preset_uuid, p.upstream_http_protocol,
  p.upstream_request_compression, p.upstream_retry_policy_json,
  p.model_routing_policy_json, NULL AS cross_provider_model_routing_policy_json
FROM providers p
WHERE p.id = ?1 AND p.cli_key = ?2 AND p.enabled = 1
"#,
            params![provider_id, cli_key],
            |row| map_gateway_provider_row(row, &cli_key_owned, row.get("session_reuse_priority")?),
        )
        .optional()
        .map_err(|error| db_err!("failed to load enabled gateway provider: {error}"))?;
    let Some(mut provider) = provider else {
        return Ok(None);
    };
    let mut extensions = list_extension_values_for_providers(&conn, [provider.id].into_iter())?;
    provider.extension_values = extensions.remove(&provider.id).unwrap_or_default();
    Ok(Some(provider))
}

pub(crate) fn list_enabled_for_gateway_using_active_mode(
    db: &db::Db,
    cli_key: &str,
) -> crate::shared::error::AppResult<GatewayProvidersSelection> {
    validate_cli_key(cli_key)?;
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start gateway selection transaction: {e}"))?;

    let active_mode_id: Option<i64> = tx
        .query_row(
            "SELECT mode_id FROM sort_mode_active WHERE cli_key = ?1",
            params![cli_key],
            |row| row.get::<_, Option<i64>>(0),
        )
        .optional()
        .map_err(|e| db_err!("failed to query sort_mode_active: {e}"))?
        .flatten();

    let selection = if let Some(mode_id) = active_mode_id {
        let providers = list_enabled_for_gateway_in_sort_mode(&tx, cli_key, mode_id)?;
        let sort_mode_uuid = tx
            .query_row(
                "SELECT mode_uuid FROM sort_mode_identities WHERE mode_id = ?1",
                params![mode_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| db_err!("failed to query active sort-mode identity: {e}"))?
            .ok_or_else(|| {
                crate::shared::error::AppError::from(
                    "DB_NOT_FOUND: active sort mode identity not found",
                )
            })?;
        GatewayProvidersSelection {
            sort_mode_id: Some(mode_id),
            sort_mode_uuid: Some(sort_mode_uuid),
            providers,
        }
    } else {
        GatewayProvidersSelection {
            sort_mode_id: None,
            sort_mode_uuid: None,
            providers: list_enabled_for_gateway_default(&tx, cli_key)?,
        }
    };
    tx.commit()
        .map_err(|e| db_err!("failed to commit gateway selection transaction: {e}"))?;
    Ok(selection)
}

pub(crate) fn list_enabled_for_gateway_in_mode_selection(
    db: &db::Db,
    cli_key: &str,
    sort_mode_id: Option<i64>,
) -> crate::shared::error::AppResult<GatewayProvidersSelection> {
    validate_cli_key(cli_key)?;
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start gateway mode selection transaction: {e}"))?;

    let Some(mode_id) = sort_mode_id else {
        let selection = GatewayProvidersSelection {
            sort_mode_id: None,
            sort_mode_uuid: None,
            providers: list_enabled_for_gateway_default(&tx, cli_key)?,
        };
        tx.commit()
            .map_err(|e| db_err!("failed to commit gateway mode selection transaction: {e}"))?;
        return Ok(selection);
    };
    let sort_mode_uuid = tx
        .query_row(
            "SELECT mode_uuid FROM sort_mode_identities WHERE mode_id = ?1",
            params![mode_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| db_err!("failed to query sort-mode identity: {e}"))?
        .ok_or_else(|| {
            crate::shared::error::AppError::from("DB_NOT_FOUND: sort mode identity not found")
        })?;
    let selection = GatewayProvidersSelection {
        sort_mode_id: Some(mode_id),
        sort_mode_uuid: Some(sort_mode_uuid),
        providers: list_enabled_for_gateway_in_sort_mode(&tx, cli_key, mode_id)?,
    };
    tx.commit()
        .map_err(|e| db_err!("failed to commit gateway mode selection transaction: {e}"))?;
    Ok(selection)
}

pub(crate) fn list_enabled_gateway_provider_identities_using_active_mode(
    db: &db::Db,
    cli_key: &str,
) -> crate::shared::error::AppResult<Vec<GatewayProviderIdentity>> {
    validate_cli_key(cli_key)?;
    let conn = db.open_connection()?;
    let active_mode_id: Option<i64> = conn
        .query_row(
            "SELECT mode_id FROM sort_mode_active WHERE cli_key = ?1",
            params![cli_key],
            |row| row.get::<_, Option<i64>>(0),
        )
        .optional()
        .map_err(|e| db_err!("failed to query sort_mode_active: {e}"))?
        .flatten();

    let (sql, mode_id) = if let Some(mode_id) = active_mode_id {
        (
            r#"
SELECT p.id, p.name, (p.auth_mode = 'oauth' OR p.source_provider_id IS NOT NULL)
FROM sort_mode_providers mp
JOIN providers p ON p.id = mp.provider_id
WHERE mp.mode_id = ?1
  AND mp.cli_key = ?2
  AND p.cli_key = ?2
  AND mp.enabled = 1
  AND p.enabled = 1
ORDER BY mp.sort_order ASC
"#,
            Some(mode_id),
        )
    } else {
        (
            r#"
SELECT p.id, p.name, (p.auth_mode = 'oauth' OR p.source_provider_id IS NOT NULL)
FROM default_route_providers drp
JOIN providers p ON p.id = drp.provider_id
WHERE drp.cli_key = ?2
  AND p.cli_key = ?2
  AND p.enabled = 1
ORDER BY drp.sort_order ASC
"#,
            None,
        )
    };
    let mut statement = conn
        .prepare_cached(sql)
        .map_err(|e| db_err!("failed to prepare observer provider query: {e}"))?;
    let rows = statement
        .query_map(params![mode_id, cli_key], |row| {
            Ok(GatewayProviderIdentity {
                id: row.get(0)?,
                name: row.get(1)?,
                oauth_candidate: row.get(2)?,
            })
        })
        .map_err(|e| db_err!("failed to list observer providers: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| db_err!("failed to read observer provider row: {e}"))
}

pub(crate) fn list_observer_rows(
    db: &db::Db,
    cli_key: Option<&str>,
    limit: usize,
) -> crate::shared::error::AppResult<(Vec<ProviderObserverRow>, bool)> {
    if let Some(cli_key) = cli_key {
        validate_cli_key(cli_key)?;
    }
    if limit == 0 || limit > MAX_OBSERVER_PROVIDER_ROWS {
        return Err("SEC_INVALID_INPUT: invalid observer provider limit".into());
    }
    let fetch_limit = i64::try_from(limit.saturating_add(1))
        .map_err(|_| crate::shared::error::AppError::from("SEC_INVALID_INPUT: invalid limit"))?;
    let conn = db.open_connection()?;
    let mut statement = conn
        .prepare_cached(
            r#"
WITH observed AS (
  SELECT
    p.id,
    p.cli_key,
    p.name,
    p.enabled,
    COALESCE(p.auth_mode, 'api_key') AS auth_mode,
    CASE
      WHEN active.mode_id IS NULL THEN default_route.sort_order
      ELSE mode_route.sort_order
    END AS route_rank,
    CASE
      WHEN active.mode_id IS NULL THEN default_route.provider_id IS NOT NULL
      ELSE COALESCE(mode_route.enabled, 0) = 1
    END AS route_enabled,
    pool.sort_order AS pool_order,
    p.sort_order AS provider_order,
    (
      SELECT values_json
      FROM provider_extension_values account_usage
      WHERE account_usage.provider_id = p.id
        AND account_usage.plugin_id = 'core.provider-account-usage'
        AND account_usage.namespace = 'accountUsage'
      LIMIT 1
    ) AS account_usage_values_json,
    (
      SELECT updated_at
      FROM provider_extension_values account_usage
      WHERE account_usage.provider_id = p.id
        AND account_usage.plugin_id = 'core.provider-account-usage'
        AND account_usage.namespace = 'accountUsage'
      LIMIT 1
    ) AS account_usage_updated_at
  FROM providers p
  LEFT JOIN sort_mode_active active
    ON active.cli_key = p.cli_key
  LEFT JOIN sort_mode_providers mode_route
    ON active.mode_id IS NOT NULL
   AND mode_route.mode_id = active.mode_id
   AND mode_route.cli_key = p.cli_key
   AND mode_route.provider_id = p.id
  LEFT JOIN default_route_providers default_route
    ON active.mode_id IS NULL
   AND default_route.cli_key = p.cli_key
   AND default_route.provider_id = p.id
  LEFT JOIN provider_pool_order pool
    ON pool.cli_key = p.cli_key
   AND pool.provider_id = p.id
  WHERE (?1 IS NULL OR p.cli_key = ?1)
)
SELECT
  id,
  cli_key,
  name,
  enabled,
  auth_mode,
  route_rank,
  route_enabled,
  account_usage_values_json,
  account_usage_updated_at
FROM observed
ORDER BY
  CASE cli_key
    WHEN 'codex' THEN 0
    WHEN 'claude' THEN 1
    WHEN 'grok' THEN 2
    WHEN 'gemini' THEN 3
    ELSE 4
  END ASC,
  CASE
    WHEN enabled = 1
      AND route_rank IS NOT NULL
      AND route_enabled = 1 THEN 0
    ELSE 1
  END ASC,
  COALESCE(route_rank, 9223372036854775807) ASC,
  COALESCE(pool_order, 9223372036854775807) ASC,
  provider_order ASC,
  id DESC
LIMIT ?2
"#,
        )
        .map_err(|e| db_err!("failed to prepare observer provider status query: {e}"))?;
    let rows = statement
        .query_map(params![cli_key, fetch_limit], |row| {
            Ok(ProviderObserverRow {
                id: row.get(0)?,
                cli_key: row.get(1)?,
                name: row.get(2)?,
                enabled: row.get::<_, i64>(3)? != 0,
                auth_mode: row.get(4)?,
                route_rank: row.get(5)?,
                route_enabled: row.get::<_, i64>(6)? != 0,
                account_usage_values: row
                    .get::<_, Option<String>>(7)?
                    .and_then(|value| serde_json::from_str(&value).ok()),
                account_usage_updated_at: row.get(8)?,
            })
        })
        .map_err(|e| db_err!("failed to list observer provider statuses: {e}"))?;
    let mut items = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| db_err!("failed to read observer provider status row: {e}"))?;
    let truncated = items.len() > limit;
    items.truncate(limit);
    Ok((items, truncated))
}

pub(crate) fn active_sort_mode_id_for_gateway(
    db: &db::Db,
    cli_key: &str,
) -> crate::shared::error::AppResult<Option<i64>> {
    validate_cli_key(cli_key)?;
    let conn = db.open_connection()?;

    conn.query_row(
        "SELECT mode_id FROM sort_mode_active WHERE cli_key = ?1",
        params![cli_key],
        |row| row.get::<_, Option<i64>>(0),
    )
    .optional()
    .map_err(|e| db_err!("failed to query sort_mode_active: {e}"))
    .map(Option::flatten)
}

#[allow(dead_code)] // Used by provider-selection tests and the stage-5 failover scheduler.
pub(crate) fn list_enabled_for_gateway_in_mode(
    db: &db::Db,
    cli_key: &str,
    sort_mode_id: Option<i64>,
) -> crate::shared::error::AppResult<Vec<ProviderForGateway>> {
    validate_cli_key(cli_key)?;
    let conn = db.open_connection()?;

    match sort_mode_id {
        Some(mode_id) => Ok(list_enabled_for_gateway_in_sort_mode(
            &conn, cli_key, mode_id,
        )?),
        None => Ok(list_enabled_for_gateway_default(&conn, cli_key)?),
    }
}

/// Resolve a source provider by ID for CX2CC chaining.
fn source_cli_key_for_bridge_type(bridge_type: &str) -> Option<&'static str> {
    match bridge_type {
        CX2CC_BRIDGE_TYPE => Some("codex"),
        _ => None,
    }
}

pub(crate) fn get_source_provider_for_gateway(
    db: &db::Db,
    source_provider_id: i64,
    bridge_type: &str,
) -> crate::shared::error::AppResult<(ProviderForGateway, String)> {
    let conn = db.open_connection()?;
    let cli_key_owned = conn
        .query_row(
            "SELECT cli_key FROM providers WHERE id = ?1",
            params![source_provider_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| db_err!("failed to query source provider cli_key: {e}"))?
        .ok_or_else(|| {
            crate::shared::error::AppError::from("DB_NOT_FOUND: source provider not found")
        })?;
    if let Some(expected_cli_key) = source_cli_key_for_bridge_type(bridge_type) {
        if cli_key_owned != expected_cli_key {
            return Err(crate::shared::error::AppError::from(
                "DB_NOT_FOUND: source provider not found",
            ));
        }
    } else if !is_codex_bridge_type(bridge_type) {
        return Err(crate::shared::error::AppError::from(format!(
            "SEC_INVALID_INPUT: unsupported bridge_type: {bridge_type}"
        )));
    }

    let sql = r#"
SELECT
  id,
  provider_uuid,
  name,
  base_url,
  base_urls_json,
  base_url_mode,
  api_key_plaintext,
  claude_models_json,
  model_mapping_json,
  availability_test_model,
  availability_probe_enabled,
  availability_probe_interval_minutes,
  limit_5h_usd,
  limit_daily_usd,
  daily_reset_mode,
  daily_reset_time,
  limit_weekly_usd,
  limit_monthly_usd,
  limit_total_usd,
  auth_mode,
  oauth_provider_type,
  oauth_min_remaining_percent,
  oauth_use_credits,
  source_provider_id,
  bridge_type,
  stream_idle_timeout_seconds,
  custom_headers_json,
  proxy_mode,
  proxy_preset_uuid,
  upstream_http_protocol,
  upstream_request_compression,
  upstream_retry_policy_json,
  model_routing_policy_json
FROM providers
WHERE id = ?1
  AND enabled = 1
  AND source_provider_id IS NULL
  AND bridge_type IS NULL
"#;

    let mut provider = conn
        .query_row(sql, params![source_provider_id], |row| {
            map_gateway_provider_row(row, &cli_key_owned, 0)
        })
        .optional()
        .map_err(|e| db_err!("failed to query source provider: {e}"))?
        .ok_or_else(|| {
            crate::shared::error::AppError::from("DB_NOT_FOUND: source provider not found")
        })?;
    fill_gateway_extension_values(&conn, &mut provider)?;
    Ok((provider, cli_key_owned))
}

#[derive(Default)]
pub(crate) struct EffectiveCredential {
    pub(crate) access_token: String,
    pub(crate) account_id: Option<String>,
}

impl EffectiveCredential {
    pub(crate) fn from_oauth(cli_key: &str, access_token: String, id_token: Option<&str>) -> Self {
        let account_id = if cli_key == "codex" {
            crate::gateway::probe_codex_account_id(id_token)
                .or_else(|| crate::gateway::probe_codex_account_id(Some(&access_token)))
        } else {
            None
        };
        Self {
            access_token,
            account_id,
        }
    }
}

pub(crate) async fn resolve_effective_transport_credential_for_probe(
    db: &db::Db,
    client: &reqwest::Client,
    cli_key: &str,
    transport: &ProviderTransportContext,
    budget: std::sync::Arc<crate::domain::provider_availability::ProbeBudget>,
) -> crate::shared::error::AppResult<EffectiveCredential> {
    resolve_effective_transport_credential_inner(db, client, cli_key, transport, None, Some(budget))
        .await
}

pub(crate) async fn resolve_effective_transport_credential_with_probe_runtime(
    db: &db::Db,
    client: &reqwest::Client,
    cli_key: &str,
    transport: &ProviderTransportContext,
    probe_runtime: Option<
        crate::app::provider_availability_probe_runtime::ProviderAvailabilityProbeRuntimeState,
    >,
) -> crate::shared::error::AppResult<EffectiveCredential> {
    resolve_effective_transport_credential_inner(
        db,
        client,
        cli_key,
        transport,
        probe_runtime.as_ref(),
        None,
    )
    .await
}

fn oauth_credential_gate(provider_id: i64) -> Arc<tokio::sync::RwLock<()>> {
    static GATES: OnceLock<Mutex<HashMap<i64, Weak<tokio::sync::RwLock<()>>>>> = OnceLock::new();
    let mut gates = GATES
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .expect("OAuth credential gates");
    gates.retain(|_, gate| gate.strong_count() > 0);
    if let Some(gate) = gates.get(&provider_id).and_then(Weak::upgrade) {
        return gate;
    }
    let gate = Arc::new(tokio::sync::RwLock::new(()));
    gates.insert(provider_id, Arc::downgrade(&gate));
    gate
}

pub(crate) async fn get_oauth_details_for_credential(
    db: &db::Db,
    provider_id: i64,
    budget: Option<Arc<crate::domain::provider_availability::ProbeBudget>>,
) -> crate::shared::error::AppResult<ProviderOAuthDetails> {
    #[cfg(test)]
    if let Some(budget) = &budget {
        budget.oauth_read_waiting.notify_one();
    }
    let credential_read = oauth_credential_gate(provider_id).read_owned().await;
    crate::blocking::run("provider_oauth_credential_read", {
        let db = db.clone();
        move || {
            let _credential_read = credential_read;
            if let Some(budget) = &budget {
                budget.checkpoint("oauth_read")?;
            }
            let details = get_oauth_details(&db, provider_id)?;
            #[cfg(test)]
            if let Some(budget) = &budget {
                budget.oauth_read_completed.notify_one();
            }
            if let Some(budget) = &budget {
                budget.check()?;
            }
            Ok::<_, crate::shared::error::AppError>(details)
        }
    })
    .await
}

async fn resolve_effective_transport_credential_inner(
    db: &db::Db,
    client: &reqwest::Client,
    cli_key: &str,
    transport: &ProviderTransportContext,
    probe_runtime: Option<
        &crate::app::provider_availability_probe_runtime::ProviderAvailabilityProbeRuntimeState,
    >,
    budget: Option<std::sync::Arc<crate::domain::provider_availability::ProbeBudget>>,
) -> crate::shared::error::AppResult<EffectiveCredential> {
    if transport.auth_mode != "oauth" {
        let api_key = transport.api_key_plaintext.trim();
        if api_key.is_empty() {
            return Err("SEC_INVALID_INPUT: provider api_key is empty"
                .to_string()
                .into());
        }
        return Ok(EffectiveCredential {
            access_token: api_key.to_string(),
            account_id: None,
        });
    }

    let details =
        get_oauth_details_for_credential(db, transport.provider_id, budget.clone()).await?;
    if details.cli_key != cli_key {
        return Err(format!(
            "SEC_INVALID_STATE: oauth details cli_key mismatch for provider_id={} (expected={cli_key}, actual={})",
            transport.provider_id, details.cli_key
        )
        .into());
    }

    let oauth_adapter = crate::gateway::oauth::registry::resolve_oauth_adapter(
        cli_key,
        transport.provider_id,
        Some(details.oauth_provider_type.as_str()),
    )
    .map_err(crate::shared::error::AppError::from)?;

    let raw_token = details.oauth_access_token.trim().to_string();
    if raw_token.is_empty() {
        return Err("SEC_INVALID_INPUT: oauth access_token is empty"
            .to_string()
            .into());
    }

    let credential =
        EffectiveCredential::from_oauth(cli_key, raw_token, details.oauth_id_token.as_deref());
    let now_unix = crate::shared::time::now_unix_seconds();
    if crate::gateway::oauth::refresh::should_refresh_now(
        details.oauth_expires_at,
        details.oauth_refresh_lead_s,
    ) {
        if let (Some(ref refresh_token), Some(ref token_uri)) =
            (&details.oauth_refresh_token, &details.oauth_token_uri)
        {
            if !refresh_token.trim().is_empty() && !token_uri.trim().is_empty() {
                match crate::gateway::oauth::refresh::refresh_provider_token_with_retry(
                    client,
                    token_uri,
                    details.oauth_client_id.as_deref().unwrap_or(""),
                    details.oauth_client_secret.as_deref(),
                    refresh_token,
                )
                .await
                {
                    Ok(refreshed) => {
                        let new_token = refreshed.access_token.trim().to_string();
                        if !new_token.is_empty() {
                            let new_id_token = refreshed
                                .id_token
                                .or_else(|| details.oauth_id_token.clone());
                            let credential = EffectiveCredential::from_oauth(
                                cli_key,
                                new_token.clone(),
                                new_id_token.as_deref(),
                            );
                            let probe_mutation_guard = match probe_runtime {
                                Some(runtime) => {
                                    runtime.begin_mutation(transport.provider_id).await
                                }
                                None => None,
                            };
                            // Readers wait asynchronously for accepted CAS commits,
                            // without occupying blocking slots or probe admission.
                            let credential_write = oauth_credential_gate(transport.provider_id)
                                .write_owned()
                                .await;
                            let persisted =
                                crate::blocking::run("provider_oauth_credential_write", {
                                    let db = db.clone();
                                    let provider_id = transport.provider_id;
                                    let details = details.clone();
                                    let new_token = new_token.clone();
                                    let oauth_provider_type =
                                        oauth_adapter.provider_type().to_string();
                                    let budget = budget.clone();
                                    move || {
                                        let _probe_mutation_guard = probe_mutation_guard;
                                        let _credential_write = credential_write;
                                        if let Some(budget) = &budget {
                                            budget.check()?;
                                        }
                                        update_oauth_tokens_if_last_refreshed_matches_inner(
                                            &db,
                                            provider_id,
                                            "oauth",
                                            &oauth_provider_type,
                                            &new_token,
                                            refreshed
                                                .refresh_token
                                                .as_deref()
                                                .or(details.oauth_refresh_token.as_deref()),
                                            new_id_token.as_deref(),
                                            details.oauth_token_uri.as_deref().unwrap_or(""),
                                            details.oauth_client_id.as_deref().unwrap_or(""),
                                            details.oauth_client_secret.as_deref(),
                                            refreshed.expires_at.or(details.oauth_expires_at),
                                            details.oauth_email.as_deref(),
                                            details.oauth_last_refreshed_at,
                                            budget.as_deref(),
                                        )
                                    }
                                })
                                .await;
                            if let Some(budget) = &budget {
                                budget.check()?;
                            }
                            match persisted {
                                Ok(true) => {}
                                Ok(false) => {
                                    tracing::info!(
                                        cli_key = %cli_key,
                                        provider_id = transport.provider_id,
                                        "OAuth inline refresh CAS conflict: skipped stale token write"
                                    );
                                }
                                Err(persist_err) => {
                                    tracing::warn!(
                                        cli_key = %cli_key,
                                        provider_id = transport.provider_id,
                                        "OAuth token refresh persisted failed: {}",
                                        persist_err
                                    );
                                }
                            }
                            tracing::info!(
                                cli_key = %cli_key,
                                provider_id = transport.provider_id,
                                "OAuth token refreshed inline successfully"
                            );
                            return Ok(credential);
                        }
                    }
                    Err(err) => {
                        let still_valid = details
                            .oauth_expires_at
                            .map(|exp| exp > now_unix)
                            .unwrap_or(false);
                        if still_valid {
                            tracing::warn!(
                                provider_id = transport.provider_id,
                                cli_key = %cli_key,
                                "oauth inline refresh failed; fallback to existing token: {}",
                                err
                            );
                            return Ok(credential);
                        }
                        return Err(format!("OAUTH_REFRESH_FAILED: {err}").into());
                    }
                }
            }
        }
    }

    Ok(credential)
}

pub(super) fn next_sort_order(
    conn: &Connection,
    cli_key: &str,
) -> crate::shared::error::AppResult<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM providers WHERE cli_key = ?1",
        params![cli_key],
        |row| row.get::<_, i64>(0),
    )
    .map_err(|e| db_err!("failed to query next sort_order: {e}"))
}

pub fn upsert(
    db: &db::Db,
    input: ProviderUpsertParams,
) -> crate::shared::error::AppResult<ProviderSummary> {
    let ProviderUpsertParams {
        proxy_mode,
        proxy_preset_uuid,
        upstream_http_protocol,
        upstream_request_compression,
        oauth_min_remaining_percent,
        oauth_min_remaining_percent_specified,
        oauth_use_credits,
        custom_headers,
        provider_id,
        cli_key,
        name,
        base_urls,
        base_url_mode,
        auth_mode,
        api_key,
        enabled,
        cost_multiplier,
        priority,
        claude_models,
        model_mapping,
        availability_test_model,
        availability_probe_enabled,
        availability_probe_interval_minutes,
        limit_5h_usd,
        limit_daily_usd,
        daily_reset_mode,
        daily_reset_time,
        limit_weekly_usd,
        limit_monthly_usd,
        limit_total_usd,
        tags,
        note,
        source_provider_id,
        bridge_type,
        stream_idle_timeout_seconds,
        extension_values,
        account_usage_credentials_patch,
        account_usage_credentials_copy_from_provider_id,
        upstream_retry_policy_override,
        upstream_retry_policy_override_specified,
        model_routing_policy_override,
        model_routing_policy_override_specified,
    } = input;
    let cli_key = cli_key.trim();
    validate_cli_key(cli_key)?;

    let name = name.trim();
    if name.is_empty() {
        return Err("SEC_INVALID_INPUT: provider name is required"
            .to_string()
            .into());
    }

    let requested_auth_mode = auth_mode.unwrap_or(ProviderAuthMode::ApiKey);
    let is_oauth = requested_auth_mode == ProviderAuthMode::Oauth;

    if !(MIN_AVAILABILITY_PROBE_INTERVAL_MINUTES..=MAX_AVAILABILITY_PROBE_INTERVAL_MINUTES)
        .contains(&availability_probe_interval_minutes)
    {
        return Err(format!(
            "SEC_INVALID_INPUT: availability_probe_interval_minutes must be within [{MIN_AVAILABILITY_PROBE_INTERVAL_MINUTES}, {MAX_AVAILABILITY_PROBE_INTERVAL_MINUTES}]"
        )
        .into());
    }

    if cli_key == "grok" && claude_models.as_ref().is_some_and(ClaudeModels::has_any) {
        return Err(
            "SEC_INVALID_INPUT: claude_models is only supported for cli_key=claude"
                .to_string()
                .into(),
        );
    }

    if let Some(ref bt) = bridge_type {
        if !is_supported_bridge_type(bt) {
            return Err(format!("SEC_INVALID_INPUT: unsupported bridge_type: {bt}").into());
        }
    }

    if source_provider_id.is_some() && bridge_type.is_none() {
        return Err(
            "SEC_INVALID_INPUT: bridge_type is required when source_provider_id is set"
                .to_string()
                .into(),
        );
    }

    let is_cx2cc = is_cx2cc_bridge(bridge_type.as_deref());
    let is_codex_bridge = bridge_type.as_deref().is_some_and(is_codex_bridge_type);
    let is_bridge_provider = is_cx2cc || is_codex_bridge;
    let has_bridge_identity = source_provider_id.is_some() || bridge_type.is_some();
    let custom_headers_json = custom_headers
        .map(|headers| {
            let headers = normalize_provider_custom_headers(headers, has_bridge_identity)?;
            serialize_provider_custom_headers_json(&headers)
        })
        .transpose()?;

    // Validate source_provider_id constraints for bridge providers.
    if let Some(source_id) = source_provider_id {
        if let Some(pid) = provider_id {
            if pid == source_id {
                return Err(
                    "SEC_INVALID_INPUT: source_provider_id cannot reference itself"
                        .to_string()
                        .into(),
                );
            }
        }
        let source_conn = db.open_connection()?;
        let source_row: Option<(String, i64, Option<i64>, Option<String>)> = source_conn
            .query_row(
                "SELECT cli_key, enabled, source_provider_id, bridge_type FROM providers WHERE id = ?1",
                params![source_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()
            .map_err(|e| db_err!("failed to validate source provider: {e}"))?;

        match source_row {
            None => {
                return Err(
                    "SEC_INVALID_INPUT: source_provider_id references a non-existent provider"
                        .to_string()
                        .into(),
                );
            }
            Some((ref src_cli, enabled, nested_source, nested_bridge_type)) => {
                let Some(ref bridge_type) = bridge_type else {
                    return Err(
                        "SEC_INVALID_INPUT: bridge_type is required when source_provider_id is set"
                            .to_string()
                            .into(),
                    );
                };
                if let Some(expected_source_cli) = source_cli_key_for_bridge_type(bridge_type) {
                    if src_cli != expected_source_cli {
                        return Err(format!(
                            "SEC_INVALID_INPUT: source provider must belong to {expected_source_cli} CLI for bridge_type={bridge_type}"
                        )
                        .into());
                    }
                } else if !is_codex_bridge_type(bridge_type) {
                    return Err(format!(
                        "SEC_INVALID_INPUT: unsupported bridge_type: {bridge_type}"
                    )
                    .into());
                }
                if enabled == 0 {
                    return Err("SEC_INVALID_INPUT: source provider must be enabled"
                        .to_string()
                        .into());
                }
                if nested_source.is_some() || nested_bridge_type.is_some() {
                    return Err(
                        "SEC_INVALID_INPUT: source provider cannot itself be a bridge provider"
                            .to_string()
                            .into(),
                    );
                }
            }
        }
    }

    if is_cx2cc && cli_key != "claude" {
        return Err(
            "SEC_INVALID_INPUT: cx2cc bridge is only supported for claude"
                .to_string()
                .into(),
        );
    }
    if is_codex_bridge && cli_key != "codex" {
        return Err(
            "SEC_INVALID_INPUT: codex bridge is only supported for codex"
                .to_string()
                .into(),
        );
    }
    if is_codex_bridge && source_provider_id.is_none() {
        return Err(
            "SEC_INVALID_INPUT: codex bridge requires source_provider_id"
                .to_string()
                .into(),
        );
    }

    let encode_base_urls = |is_oauth: bool| -> crate::shared::error::AppResult<_> {
        let base_urls = if is_oauth || is_bridge_provider {
            Vec::new()
        } else {
            normalize_base_urls(base_urls)?
        };
        let primary = base_urls.first().cloned().unwrap_or_default();
        let json = serde_json::to_string(&base_urls).map_err(|e| format!("SYSTEM_ERROR: {e}"))?;
        Ok((primary, json))
    };
    let stream_idle_timeout_seconds_specified = stream_idle_timeout_seconds.is_some();
    let stream_idle_timeout_seconds =
        normalize_stream_idle_timeout_seconds(stream_idle_timeout_seconds)?;
    let upstream_retry_policy_override_json =
        retry_policy_override_to_json(upstream_retry_policy_override)?;
    let model_routing_policy_override_json =
        model_routing_policy_override_to_json(model_routing_policy_override)?;

    let api_key = api_key.as_deref().map(str::trim).filter(|v| !v.is_empty());

    if provider_id.is_some() && account_usage_credentials_copy_from_provider_id.is_some() {
        return Err(
            "SEC_INVALID_INPUT: account credential copy is only supported when creating a provider"
                .to_string()
                .into(),
        );
    }
    if account_usage_credentials_patch.is_some()
        && account_usage_credentials_copy_from_provider_id.is_some()
    {
        return Err(
            "SEC_INVALID_INPUT: account credentials cannot be patched and copied together"
                .to_string()
                .into(),
        );
    }

    if !cost_multiplier.is_finite() || !(0.0..=1000.0).contains(&cost_multiplier) {
        return Err(
            "SEC_INVALID_INPUT: cost_multiplier must be within [0, 1000]"
                .to_string()
                .into(),
        );
    }

    if let Some(priority) = priority {
        if !(0..=1000).contains(&priority) {
            return Err("SEC_INVALID_INPUT: priority must be within [0, 1000]"
                .to_string()
                .into());
        }
    }

    let mut conn = db.open_connection()?;
    let now = now_unix_seconds();

    match provider_id {
        None => {
            let direct_oauth = is_oauth && !has_bridge_identity;
            let oauth_use_credits = oauth_use_credits.unwrap_or(false);
            oauth_limits::validate_policy(
                direct_oauth,
                oauth_limits::policy_allows_credits(cli_key, None),
                oauth_min_remaining_percent,
                oauth_use_credits,
            )?;
            let (base_url_primary, base_urls_json) = encode_base_urls(is_oauth)?;
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|e| db_err!("failed to start transaction: {e}"))?;
            let proxy_mode = proxy_mode.unwrap_or_default();
            validate_provider_proxy(
                &tx,
                proxy_mode,
                proxy_preset_uuid.as_deref(),
                has_bridge_identity,
            )?;
            let upstream_http_protocol = upstream_http_protocol.unwrap_or_default();
            let upstream_request_compression = upstream_request_compression.unwrap_or_default();
            validate_provider_transport(
                upstream_http_protocol,
                upstream_request_compression,
                has_bridge_identity,
            )?;
            let priority = priority.unwrap_or(DEFAULT_PRIORITY);
            let api_key = if is_bridge_provider {
                ""
            } else if is_oauth {
                api_key.unwrap_or("")
            } else {
                api_key.ok_or_else(|| "SEC_INVALID_INPUT: api_key is required".to_string())?
            };
            let sort_order = next_sort_order(&tx, cli_key)?;

            let claude_models = if cli_key == "claude" {
                let models = claude_models.unwrap_or_default();
                validate_claude_models(&models)?;
                models.normalized()
            } else {
                ClaudeModels::default()
            };
            let model_mapping = if cli_key == "codex" {
                model_mapping.unwrap_or_default().normalized()
            } else {
                ModelMapping::default()
            };
            let availability_test_model = if cli_key == "codex" {
                normalize_model_slot(availability_test_model)
            } else {
                None
            };
            let claude_models_json =
                serde_json::to_string(&claude_models).map_err(|e| format!("SYSTEM_ERROR: {e}"))?;
            let model_mapping_json =
                serde_json::to_string(&model_mapping).map_err(|e| format!("SYSTEM_ERROR: {e}"))?;

            let limit_5h_usd = validate_limit_usd("limit_5h_usd", limit_5h_usd)?;
            let limit_daily_usd = validate_limit_usd("limit_daily_usd", limit_daily_usd)?;
            let limit_weekly_usd = validate_limit_usd("limit_weekly_usd", limit_weekly_usd)?;
            let limit_monthly_usd = validate_limit_usd("limit_monthly_usd", limit_monthly_usd)?;
            let limit_total_usd = validate_limit_usd("limit_total_usd", limit_total_usd)?;

            let daily_reset_mode = daily_reset_mode.unwrap_or(DailyResetMode::Fixed);
            let daily_reset_time_raw = daily_reset_time.as_deref().unwrap_or("00:00:00");
            let daily_reset_time =
                normalize_reset_time_hms_strict("daily_reset_time", daily_reset_time_raw)?;

            let tags_normalized = normalize_tags(tags.unwrap_or_default());
            let tags_json_value = serde_json::to_string(&tags_normalized)
                .map_err(|e| format!("SYSTEM_ERROR: {e}"))?;
            let note_value = normalize_note(note.as_deref())?;
            let provider_uuid = crate::shared::uuid::new_uuid_v4();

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
  availability_test_model,
  supported_models_json,
  model_mapping_json,
  api_key_plaintext,
  sort_order,
  enabled,
  priority,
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
  source_provider_id,
  bridge_type,
  stream_idle_timeout_seconds,
  custom_headers_json,
  upstream_retry_policy_json,
  model_routing_policy_json,
  availability_probe_enabled,
  availability_probe_interval_minutes,
  created_at,
  updated_at,
  oauth_min_remaining_percent,
  oauth_use_credits,
  oauth_cost_start_at,
  proxy_mode,
  proxy_preset_uuid,
  upstream_http_protocol,
  upstream_request_compression
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, '{}', ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37, ?38, ?39, ?40, ?41)
"#,
                params![
                    provider_uuid,
                    cli_key,
                    name,
                    base_url_primary,
                    base_urls_json,
                    base_url_mode.as_str(),
                    requested_auth_mode.as_str(),
                    claude_models_json,
                    availability_test_model,
                    model_mapping_json,
                    api_key,
                    sort_order,
                    enabled_to_int(enabled),
                    priority,
                    cost_multiplier,
                    limit_5h_usd,
                    limit_daily_usd,
                    daily_reset_mode.as_str(),
                    daily_reset_time,
                    limit_weekly_usd,
                    limit_monthly_usd,
                    limit_total_usd,
                    tags_json_value,
                    note_value,
                    source_provider_id,
                    bridge_type,
                    stream_idle_timeout_seconds,
                    custom_headers_json.as_deref().unwrap_or("[]"),
                    upstream_retry_policy_override_json,
                    model_routing_policy_override_json,
                    enabled_to_int(availability_probe_enabled),
                    i64::from(availability_probe_interval_minutes),
                    now,
                    now,
                    oauth_min_remaining_percent,
                    oauth_use_credits,
                    direct_oauth.then(crate::shared::time::now_unix_millis),
                    proxy_mode.as_str(),
                    proxy_preset_uuid,
                    upstream_http_protocol.as_str(),
                    upstream_request_compression.as_str(),
                ],
            )
            .map_err(|e| match e {
                rusqlite::Error::SqliteFailure(err, _)
                    if err.code == rusqlite::ErrorCode::ConstraintViolation =>
                {
                    crate::shared::error::AppError::new("DB_CONSTRAINT", format!(
                        "provider already exists for cli_key={cli_key}, name={name}"
                    ))
                }
                other => db_err!("failed to insert provider: {other}"),
            })?;

            let id = tx.last_insert_rowid();
            crate::domain::provider_account_usage::ensure_account_usage_extension_owner_with_tx(
                &tx,
                extension_values.as_deref(),
            )?;
            replace_extension_values(&tx, id, extension_values.as_deref())?;
            if let Some(source_provider_id) = account_usage_credentials_copy_from_provider_id {
                crate::domain::provider_account_usage::copy_account_usage_credentials(
                    &tx,
                    source_provider_id,
                    id,
                )?;
            } else {
                crate::domain::provider_account_usage::apply_account_usage_credentials_patch(
                    &tx,
                    id,
                    account_usage_credentials_patch.as_ref(),
                )?;
            }
            tx.commit().map_err(|e| db_err!("failed to commit: {e}"))?;
            Ok(get_by_id(&conn, id)?)
        }
        Some(id) => {
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|e| db_err!("failed to start transaction: {e}"))?;

            type ExistingProviderRow = (
                String,
                String,
                i64,
                String,
                String,
                String,
                String,
                String,
                String,
                Option<String>,
                Option<i64>,
                Option<String>,
                Option<String>,
                String,
                String,
                String,
                Option<i64>,
                Option<String>,
                String,
                Option<String>,
                Option<f64>,
                bool,
                ProviderProxyMode,
                Option<String>,
                ProviderHttpProtocol,
                ProviderRequestCompression,
            );
            let existing: Option<ExistingProviderRow> = tx
                .query_row(
                    "SELECT cli_key, api_key_plaintext, priority, claude_models_json, auth_mode, daily_reset_mode, daily_reset_time, tags_json, note, availability_test_model, stream_idle_timeout_seconds, upstream_retry_policy_json, model_routing_policy_json, model_mapping_json, base_urls_json, base_url_mode, source_provider_id, bridge_type, custom_headers_json, oauth_provider_type, oauth_min_remaining_percent, oauth_use_credits, proxy_mode, proxy_preset_uuid, upstream_http_protocol, upstream_request_compression FROM providers WHERE id = ?1",
                    params![id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?, row.get(9)?, row.get(10)?, row.get(11)?, row.get(12)?, row.get(13)?, row.get(14)?, row.get(15)?, row.get(16)?, row.get(17)?, row.get(18)?, row.get(19)?, row.get(20)?, row.get(21)?, ProviderProxyMode::from_db(&row.get::<_, String>(22)?)?, row.get(23)?, ProviderHttpProtocol::from_db(&row.get::<_, String>(24)?)?, ProviderRequestCompression::from_db(&row.get::<_, String>(25)?)?)),
                )
                .optional()
                .map_err(|e| db_err!("failed to query provider: {e}"))?;

            let Some((
                existing_cli_key,
                existing_api_key,
                existing_priority,
                existing_claude_models_json,
                existing_auth_mode_raw,
                existing_daily_reset_mode_raw,
                existing_daily_reset_time_raw,
                existing_tags_json,
                existing_note,
                existing_availability_test_model,
                existing_stream_idle_timeout_seconds,
                existing_upstream_retry_policy_json,
                existing_model_routing_policy_json,
                existing_model_mapping_json,
                existing_base_urls_json,
                existing_base_url_mode,
                existing_source_provider_id,
                existing_bridge_type,
                existing_custom_headers_json,
                existing_oauth_adapter,
                existing_oauth_threshold,
                existing_oauth_use_credits,
                existing_proxy_mode,
                existing_proxy_uuid,
                existing_upstream_http_protocol,
                existing_upstream_request_compression,
            )) = existing
            else {
                return Err("DB_NOT_FOUND: provider not found".to_string().into());
            };

            if existing_cli_key != cli_key {
                return Err("SEC_INVALID_INPUT: cli_key mismatch".to_string().into());
            }

            // Resolve auth_mode: use requested if provided, else keep existing.
            let next_auth_mode = auth_mode
                .map(ProviderAuthMode::as_str)
                .unwrap_or(existing_auth_mode_raw.as_str());
            let next_is_oauth = next_auth_mode == ProviderAuthMode::Oauth.as_str();
            let next_direct_oauth = next_is_oauth && !has_bridge_identity;
            let existing_direct_oauth = existing_auth_mode_raw == "oauth"
                && existing_source_provider_id.is_none()
                && existing_bridge_type.is_none();
            let supports_credits =
                oauth_limits::policy_allows_credits(cli_key, existing_oauth_adapter.as_deref());
            oauth_limits::validate_policy(
                next_direct_oauth,
                supports_credits,
                oauth_min_remaining_percent,
                oauth_use_credits == Some(true),
            )?;
            let next_threshold = if !next_direct_oauth {
                None
            } else if oauth_min_remaining_percent_specified || oauth_min_remaining_percent.is_some()
            {
                oauth_min_remaining_percent
            } else {
                existing_oauth_threshold
            };
            let next_use_credits = next_direct_oauth
                && supports_credits
                && oauth_use_credits.unwrap_or(existing_oauth_use_credits);
            let (base_url_primary, base_urls_json) = encode_base_urls(next_is_oauth)?;

            let next_api_key = if next_is_oauth || is_bridge_provider {
                ""
            } else {
                api_key.unwrap_or(existing_api_key.as_str())
            };
            if !next_is_oauth && !is_bridge_provider && next_api_key.trim().is_empty() {
                return Err("SEC_INVALID_INPUT: api_key is required".to_string().into());
            }
            let next_priority = priority.unwrap_or(existing_priority);

            let existing_claude_models = if cli_key == "claude" {
                claude_models_from_json(&existing_claude_models_json)
            } else {
                ClaudeModels::default()
            };

            let next_claude_models = match claude_models {
                Some(v) if cli_key == "claude" => {
                    validate_claude_models(&v)?;
                    Some(v.normalized())
                }
                _ => None,
            };

            let final_claude_models = next_claude_models
                .as_ref()
                .unwrap_or(&existing_claude_models);
            let next_claude_models_json = if cli_key == "claude" {
                serde_json::to_string(final_claude_models)
                    .map_err(|e| format!("SYSTEM_ERROR: {e}"))?
            } else {
                "{}".to_string()
            };
            let existing_model_mapping = if cli_key == "codex" {
                model_mapping_from_json(&existing_model_mapping_json)
            } else {
                ModelMapping::default()
            };
            let next_model_mapping = match model_mapping {
                Some(v) if cli_key == "codex" => Some(v.normalized()),
                _ => None,
            };
            let final_model_mapping = next_model_mapping
                .as_ref()
                .unwrap_or(&existing_model_mapping);
            let next_model_mapping_json = if cli_key == "codex" {
                serde_json::to_string(final_model_mapping)
                    .map_err(|e| format!("SYSTEM_ERROR: {e}"))?
            } else {
                "{}".to_string()
            };
            let next_availability_test_model = if cli_key == "codex" {
                match availability_test_model {
                    Some(value) => normalize_model_slot(Some(value)),
                    None => normalize_model_slot(existing_availability_test_model),
                }
            } else {
                None
            };

            let next_limit_5h_usd = validate_limit_usd("limit_5h_usd", limit_5h_usd)?;
            let next_limit_daily_usd = validate_limit_usd("limit_daily_usd", limit_daily_usd)?;
            let next_limit_weekly_usd = validate_limit_usd("limit_weekly_usd", limit_weekly_usd)?;
            let next_limit_monthly_usd =
                validate_limit_usd("limit_monthly_usd", limit_monthly_usd)?;
            let next_limit_total_usd = validate_limit_usd("limit_total_usd", limit_total_usd)?;

            let existing_daily_reset_mode = DailyResetMode::parse(&existing_daily_reset_mode_raw)
                .unwrap_or(DailyResetMode::Fixed);
            let existing_daily_reset_time =
                normalize_reset_time_hms_lossy(&existing_daily_reset_time_raw);

            let next_daily_reset_mode = daily_reset_mode.unwrap_or(existing_daily_reset_mode);

            let next_daily_reset_time = match daily_reset_time.as_deref() {
                None => existing_daily_reset_time.clone(),
                Some(v) => normalize_reset_time_hms_strict("daily_reset_time", v)?,
            };

            if next_daily_reset_mode != existing_daily_reset_mode
                || next_daily_reset_time != existing_daily_reset_time
            {
                tx.execute(
                    "UPDATE provider_limit_resets SET reset_at = NULL WHERE provider_id = ?1 AND period = 'daily'",
                    params![id],
                )
                .map_err(|e| db_err!("failed to clear daily limit anchor: {e}"))?;
            }

            let next_tags = match tags {
                Some(t) => normalize_tags(t),
                None => tags_from_json(&existing_tags_json),
            };
            let next_tags_json =
                serde_json::to_string(&next_tags).map_err(|e| format!("SYSTEM_ERROR: {e}"))?;

            let next_note = match note {
                Some(v) => normalize_note(Some(&v))?,
                None => existing_note,
            };
            let next_stream_idle_timeout_seconds = if stream_idle_timeout_seconds_specified {
                stream_idle_timeout_seconds
            } else {
                parse_positive_optional_u32(existing_stream_idle_timeout_seconds)
            };
            let next_upstream_retry_policy_override_json =
                if upstream_retry_policy_override_specified {
                    upstream_retry_policy_override_json
                } else {
                    existing_upstream_retry_policy_json
                };
            let next_model_routing_policy_override_json = if model_routing_policy_override_specified
            {
                model_routing_policy_override_json
            } else {
                existing_model_routing_policy_json
            };
            let next_custom_headers_json = custom_headers_json
                .as_deref()
                .unwrap_or(&existing_custom_headers_json);
            if has_bridge_identity && next_custom_headers_json != "[]" {
                return Err(
                    "SEC_INVALID_INPUT: bridge providers cannot have custom headers".into(),
                );
            }
            let (next_proxy_mode, next_proxy_uuid) =
                match (proxy_mode, proxy_preset_uuid.as_deref()) {
                    (None, None) => (existing_proxy_mode, existing_proxy_uuid.as_deref()),
                    (None, Some(_)) => {
                        return Err(
                            "SEC_INVALID_INPUT: proxy preset requires an explicit proxy mode"
                                .into(),
                        )
                    }
                    (Some(mode), uuid) => (mode, uuid),
                };
            validate_provider_proxy(&tx, next_proxy_mode, next_proxy_uuid, has_bridge_identity)?;
            let next_upstream_http_protocol =
                upstream_http_protocol.unwrap_or(existing_upstream_http_protocol);
            let next_upstream_request_compression =
                upstream_request_compression.unwrap_or(existing_upstream_request_compression);
            validate_provider_transport(
                next_upstream_http_protocol,
                next_upstream_request_compression,
                has_bridge_identity,
            )?;
            let connection_changed = existing_base_urls_json != base_urls_json
                || existing_base_url_mode != base_url_mode.as_str()
                || existing_auth_mode_raw != next_auth_mode
                || existing_api_key != next_api_key
                || existing_source_provider_id != source_provider_id
                || existing_bridge_type != bridge_type
                || existing_custom_headers_json != next_custom_headers_json
                || existing_proxy_mode != next_proxy_mode
                || existing_proxy_uuid.as_deref() != next_proxy_uuid
                || existing_upstream_http_protocol != next_upstream_http_protocol
                || existing_upstream_request_compression != next_upstream_request_compression;

            tx.execute(
                r#"
UPDATE providers
SET
  name = ?1,
  base_url = ?2,
  base_urls_json = ?3,
  base_url_mode = ?4,
  auth_mode = ?5,
  claude_models_json = ?6,
  availability_test_model = ?7,
  supported_models_json = '{}',
  model_mapping_json = ?8,
  api_key_plaintext = ?9,
  enabled = ?10,
  cost_multiplier = ?11,
  priority = ?12,
  limit_5h_usd = ?13,
  limit_daily_usd = ?14,
  daily_reset_mode = ?15,
  daily_reset_time = ?16,
  limit_weekly_usd = ?17,
  limit_monthly_usd = ?18,
  limit_total_usd = ?19,
  tags_json = ?20,
  note = ?21,
  source_provider_id = ?22,
  bridge_type = ?23,
  stream_idle_timeout_seconds = ?24,
  upstream_retry_policy_json = ?25,
  model_routing_policy_json = ?26,
  availability_probe_enabled = ?27,
  availability_probe_interval_minutes = ?28,
  updated_at = ?29,
  custom_headers_json = ?31,
  oauth_min_remaining_percent = ?32,
  oauth_use_credits = ?33,
  proxy_mode = ?34,
  proxy_preset_uuid = ?35,
  upstream_http_protocol = ?36,
  upstream_request_compression = ?37
WHERE id = ?30
"#,
                params![
                    name,
                    base_url_primary,
                    base_urls_json,
                    base_url_mode.as_str(),
                    next_auth_mode,
                    next_claude_models_json,
                    next_availability_test_model,
                    next_model_mapping_json,
                    next_api_key,
                    enabled_to_int(enabled),
                    cost_multiplier,
                    next_priority,
                    next_limit_5h_usd,
                    next_limit_daily_usd,
                    next_daily_reset_mode.as_str(),
                    next_daily_reset_time,
                    next_limit_weekly_usd,
                    next_limit_monthly_usd,
                    next_limit_total_usd,
                    next_tags_json,
                    next_note,
                    source_provider_id,
                    bridge_type,
                    next_stream_idle_timeout_seconds,
                    next_upstream_retry_policy_override_json,
                    next_model_routing_policy_override_json,
                    enabled_to_int(availability_probe_enabled),
                    i64::from(availability_probe_interval_minutes),
                    now,
                    id,
                    next_custom_headers_json,
                    next_threshold,
                    next_use_credits,
                    next_proxy_mode.as_str(),
                    next_proxy_uuid,
                    next_upstream_http_protocol.as_str(),
                    next_upstream_request_compression.as_str(),
                ],
            )
            .map_err(|e| match e {
                rusqlite::Error::SqliteFailure(err, _)
                    if err.code == rusqlite::ErrorCode::ConstraintViolation =>
                {
                    crate::shared::error::AppError::new(
                        "DB_CONSTRAINT",
                        format!("provider name already exists for cli_key={cli_key}, name={name}"),
                    )
                }
                other => db_err!("failed to update provider: {other}"),
            })?;

            if connection_changed {
                mark_provider_discovery_stale(&tx, id, now)?;
            }
            if existing_direct_oauth != next_direct_oauth {
                oauth_limits::invalidate_account(&tx, id)?;
            }

            crate::domain::provider_account_usage::ensure_account_usage_extension_owner_with_tx(
                &tx,
                extension_values.as_deref(),
            )?;
            replace_extension_values(&tx, id, extension_values.as_deref())?;
            crate::domain::provider_account_usage::apply_account_usage_credentials_patch(
                &tx,
                id,
                account_usage_credentials_patch.as_ref(),
            )?;
            tx.commit().map_err(|e| db_err!("failed to commit: {e}"))?;

            get_by_id(&conn, id)
        }
    }
}

pub fn set_enabled(
    db: &db::Db,
    provider_id: i64,
    enabled: bool,
) -> crate::shared::error::AppResult<ProviderSummary> {
    let conn = db.open_connection()?;
    let now = now_unix_seconds();
    let changed = conn
        .execute(
            "UPDATE providers SET enabled = ?1, updated_at = ?2 WHERE id = ?3",
            params![enabled_to_int(enabled), now, provider_id],
        )
        .map_err(|e| db_err!("failed to update provider: {e}"))?;

    if changed == 0 {
        return Err("DB_NOT_FOUND: provider not found".to_string().into());
    }

    get_by_id(&conn, provider_id)
}

fn preserve_provider_usage_before_delete(
    db: &db::Db,
    provider_id: i64,
) -> crate::shared::error::AppResult<()> {
    // The high-water is fixed. Later inserts and terminal updates are already
    // covered by the request-log writer's transactional dual-write.
    let mut cursor = 0_i64;
    let mut scanned_rows = 0_u64;
    let mut projected_rows = 0_u64;
    loop {
        let mut conn = db.open_connection()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| db_err!("failed to start provider usage projection transaction: {e}"))?;
        let batch = crate::usage_ledger::project_provider_usage_batch(
            &tx,
            provider_id,
            cursor,
            PROVIDER_USAGE_PROJECTION_BATCH_SIZE,
        )
        .map_err(|e| db_err!("failed to preserve provider usage ledger batch: {e}"))?;
        tx.commit()
            .map_err(|e| db_err!("failed to commit provider usage projection batch: {e}"))?;
        scanned_rows = scanned_rows.saturating_add(batch.scanned_rows as u64);
        projected_rows = projected_rows.saturating_add(batch.projected_rows as u64);
        if batch.done {
            tracing::debug!(
                provider_id,
                scanned_rows,
                projected_rows,
                "provider usage projection finished before provider deletion"
            );
            return Ok(());
        }
        if batch.last_request_log_id <= cursor {
            return Err(db_err!(
                "provider usage projection cursor did not advance for provider_id={provider_id}"
            ));
        }
        cursor = batch.last_request_log_id;
        std::thread::sleep(PROVIDER_USAGE_PROJECTION_BATCH_PAUSE);
    }
}

pub fn delete(
    db: &db::Db,
    provider_id: i64,
    clear_usage_stats: bool,
) -> crate::shared::error::AppResult<Vec<i64>> {
    if !clear_usage_stats {
        let conn = db.open_connection()?;
        let provider_exists = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM providers WHERE id = ?1)",
                [provider_id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|e| db_err!("failed to check provider before usage projection: {e}"))?;
        if !provider_exists {
            return Err("DB_NOT_FOUND: provider not found".to_string().into());
        }
        drop(conn);
        preserve_provider_usage_before_delete(db, provider_id)?;
    }

    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start transaction: {e}"))?;
    tx.execute(
        "DELETE FROM provider_model_catalogs WHERE provider_id = ?1",
        params![provider_id],
    )
    .map_err(|e| db_err!("failed to delete provider model catalog: {e}"))?;
    tx.execute(
        "DELETE FROM provider_models WHERE provider_id = ?1",
        params![provider_id],
    )
    .map_err(|e| db_err!("failed to delete provider models: {e}"))?;
    let mut invalidated = Vec::new();
    if clear_usage_stats {
        tx.execute(
            r#"
DELETE FROM request_logs
WHERE final_provider_id = ?1
   OR trace_id IN (
  SELECT trace_id
  FROM usage_events
  WHERE final_provider_id = ?1
)
"#,
            params![provider_id],
        )
        .map_err(|e| db_err!("failed to delete provider request logs: {e}"))?;
        let quota_sources = {
            let mut stmt = tx
                .prepare(
                    "SELECT DISTINCT oauth_cost_source_provider_id FROM usage_ledger
                 WHERE final_provider_id = ?1 AND oauth_cost_source_provider_id <> ?1",
                )
                .map_err(|e| db_err!("failed to prepare deleted OAuth usage sources: {e}"))?;
            let rows = stmt
                .query_map([provider_id], |row| row.get::<_, i64>(0))
                .map_err(|e| db_err!("failed to query deleted OAuth usage sources: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| db_err!("failed to read deleted OAuth usage sources: {e}"))?
        };
        tx.execute(
            "DELETE FROM usage_ledger WHERE final_provider_id = ?1",
            params![provider_id],
        )
        .map_err(|e| db_err!("failed to delete provider usage ledger: {e}"))?;
        tx.execute(
            "DELETE FROM usage_provider_daily_rollups WHERE final_provider_id = ?1",
            params![provider_id],
        )
        .map_err(|e| db_err!("failed to delete provider daily usage rollups: {e}"))?;
        for source_id in quota_sources {
            if oauth_limits::invalidate_sampling(&tx, source_id)? {
                invalidated.push(source_id);
            }
        }
    }

    let changed = tx
        .execute("DELETE FROM providers WHERE id = ?1", params![provider_id])
        .map_err(|e| db_err!("failed to delete provider: {e}"))?;

    if changed == 0 {
        return Err("DB_NOT_FOUND: provider not found".to_string().into());
    }

    tx.commit().map_err(|e| db_err!("failed to commit: {e}"))?;

    Ok(invalidated)
}

pub fn reorder(
    db: &db::Db,
    cli_key: &str,
    ordered_provider_ids: Vec<i64>,
) -> crate::shared::error::AppResult<Vec<ProviderSummary>> {
    pool_order_set(db, cli_key, ordered_provider_ids)
}

fn existing_provider_ids_for_cli(
    tx: &rusqlite::Transaction<'_>,
    cli_key: &str,
) -> crate::shared::error::AppResult<Vec<i64>> {
    let mut existing_ids = Vec::new();
    let mut stmt = tx
        .prepare_cached(
            r#"
SELECT
  id
FROM providers
WHERE cli_key = ?1
ORDER BY
  COALESCE(
    (SELECT po.sort_order
     FROM provider_pool_order po
     WHERE po.cli_key = providers.cli_key
       AND po.provider_id = providers.id),
    9223372036854775807
  ) ASC,
  sort_order ASC,
  id DESC
"#,
        )
        .map_err(|e| db_err!("failed to prepare existing id list: {e}"))?;
    let rows = stmt
        .query_map(params![cli_key], |row| row.get::<_, i64>(0))
        .map_err(|e| db_err!("failed to query existing id list: {e}"))?;
    for row in rows {
        existing_ids.push(row.map_err(|e| db_err!("failed to read existing id: {e}"))?);
    }
    Ok(existing_ids)
}

fn validate_ordered_provider_ids(
    cli_key: &str,
    ordered_provider_ids: &[i64],
    existing_ids: &[i64],
) -> crate::shared::error::AppResult<HashSet<i64>> {
    if ordered_provider_ids.len() > MAX_PROVIDER_ORDER_IDS {
        return Err(format!(
            "SEC_INVALID_INPUT: ordered_provider_ids must contain at most {MAX_PROVIDER_ORDER_IDS} entries"
        )
        .into());
    }

    let mut seen = HashSet::new();
    for id in ordered_provider_ids {
        if *id <= 0 {
            return Err(format!("SEC_INVALID_INPUT: invalid provider_id={id}").into());
        }
        if !seen.insert(*id) {
            return Err(format!("SEC_INVALID_INPUT: duplicate provider_id={id}").into());
        }
    }

    let existing_set: HashSet<i64> = existing_ids.iter().copied().collect();
    for id in ordered_provider_ids {
        if !existing_set.contains(id) {
            return Err(format!(
                "SEC_INVALID_INPUT: provider_id does not belong to cli_key={cli_key}: {id}"
            )
            .into());
        }
    }

    Ok(seen)
}

pub fn pool_order_set(
    db: &db::Db,
    cli_key: &str,
    ordered_provider_ids: Vec<i64>,
) -> crate::shared::error::AppResult<Vec<ProviderSummary>> {
    validate_cli_key(cli_key)?;

    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start transaction: {e}"))?;

    let existing_ids = existing_provider_ids_for_cli(&tx, cli_key)?;
    let seen = validate_ordered_provider_ids(cli_key, &ordered_provider_ids, &existing_ids)?;

    let mut final_ids = Vec::with_capacity(existing_ids.len());
    final_ids.extend(ordered_provider_ids);
    for id in existing_ids {
        if !seen.contains(&id) {
            final_ids.push(id);
        }
    }

    let now = now_unix_seconds();
    tx.execute(
        "DELETE FROM provider_pool_order WHERE cli_key = ?1",
        params![cli_key],
    )
    .map_err(|e| db_err!("failed to clear provider_pool_order: {e}"))?;
    for (idx, id) in final_ids.iter().enumerate() {
        let sort_order = idx as i64;
        tx.execute(
            r#"
INSERT INTO provider_pool_order(
  cli_key,
  provider_id,
  sort_order,
  created_at,
  updated_at
) VALUES (?1, ?2, ?3, ?4, ?5)
"#,
            params![cli_key, id, sort_order, now, now],
        )
        .map_err(|e| db_err!("failed to insert provider_pool_order for provider {id}: {e}"))?;
    }

    tx.commit()
        .map_err(|e| db_err!("failed to commit transaction: {e}"))?;
    drop(conn);

    list_by_cli(db, cli_key)
}

pub fn default_route_list(
    db: &db::Db,
    cli_key: &str,
) -> crate::shared::error::AppResult<Vec<ProviderRouteRow>> {
    validate_cli_key(cli_key)?;
    let conn = db.open_connection()?;
    let mut stmt = conn
        .prepare_cached(
            r#"
SELECT
  provider_id,
  session_reuse_priority
FROM default_route_providers
WHERE cli_key = ?1
ORDER BY sort_order ASC
"#,
        )
        .map_err(|e| db_err!("failed to prepare default_route_providers query: {e}"))?;
    let rows = stmt
        .query_map(params![cli_key], |row| {
            Ok(ProviderRouteRow {
                provider_id: row.get(0)?,
                session_reuse_priority: row.get(1)?,
            })
        })
        .map_err(|e| db_err!("failed to query default_route_providers: {e}"))?;

    let mut items = Vec::new();
    for row in rows {
        items.push(row.map_err(|e| db_err!("failed to read default_route_provider row: {e}"))?);
    }
    Ok(items)
}

pub fn default_route_set_order(
    db: &db::Db,
    cli_key: &str,
    ordered_provider_ids: Vec<i64>,
) -> crate::shared::error::AppResult<Vec<ProviderRouteRow>> {
    validate_cli_key(cli_key)?;
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start transaction: {e}"))?;

    let existing_ids = existing_provider_ids_for_cli(&tx, cli_key)?;
    validate_ordered_provider_ids(cli_key, &ordered_provider_ids, &existing_ids)?;

    let mut existing_priorities: HashMap<i64, i64> = HashMap::new();
    {
        let mut stmt = tx
            .prepare_cached(
                r#"
SELECT provider_id, session_reuse_priority
FROM default_route_providers
WHERE cli_key = ?1
"#,
            )
            .map_err(|e| db_err!("failed to prepare default_route priority query: {e}"))?;
        let rows = stmt
            .query_map(params![cli_key], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|e| db_err!("failed to list default_route priorities: {e}"))?;
        for row in rows {
            let (provider_id, priority): (i64, i64) =
                row.map_err(|e| db_err!("failed to read default_route priority: {e}"))?;
            existing_priorities.insert(provider_id, priority);
        }
    }

    let now = now_unix_seconds();
    tx.execute(
        "DELETE FROM default_route_providers WHERE cli_key = ?1",
        params![cli_key],
    )
    .map_err(|e| db_err!("failed to clear default_route_providers: {e}"))?;

    for (idx, id) in ordered_provider_ids.iter().enumerate() {
        tx.execute(
            r#"
INSERT INTO default_route_providers(
  cli_key,
  provider_id,
  sort_order,
  session_reuse_priority,
  created_at,
  updated_at
) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
"#,
            params![
                cli_key,
                id,
                idx as i64,
                existing_priorities.get(id).copied().unwrap_or_default(),
                now,
                now
            ],
        )
        .map_err(|e| db_err!("failed to insert default_route_provider for provider {id}: {e}"))?;
    }

    tx.commit()
        .map_err(|e| db_err!("failed to commit transaction: {e}"))?;
    drop(conn);

    default_route_list(db, cli_key)
}

pub fn default_route_set_session_reuse_priority(
    db: &db::Db,
    cli_key: &str,
    provider_id: i64,
    session_reuse_priority: i64,
) -> crate::shared::error::AppResult<ProviderRouteRow> {
    validate_cli_key(cli_key)?;
    if provider_id <= 0 {
        return Err(format!("SEC_INVALID_INPUT: invalid provider_id={provider_id}").into());
    }
    validate_session_reuse_priority(session_reuse_priority)?;

    let conn = db.open_connection()?;
    let changed = conn
        .execute(
            r#"
UPDATE default_route_providers
SET session_reuse_priority = ?1, updated_at = ?2
WHERE cli_key = ?3 AND provider_id = ?4
"#,
            params![
                session_reuse_priority,
                now_unix_seconds(),
                cli_key,
                provider_id
            ],
        )
        .map_err(|e| db_err!("failed to update default_route session reuse priority: {e}"))?;
    if changed == 0 {
        return Err("DB_NOT_FOUND: default_route_provider not found".into());
    }

    Ok(ProviderRouteRow {
        provider_id,
        session_reuse_priority,
    })
}

fn validate_session_reuse_priority(
    session_reuse_priority: i64,
) -> crate::shared::error::AppResult<()> {
    if !(0..=MAX_SESSION_REUSE_PRIORITY).contains(&session_reuse_priority) {
        return Err(format!(
            "SEC_INVALID_INPUT: session_reuse_priority must be between 0 and {MAX_SESSION_REUSE_PRIORITY}"
        )
        .into());
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn update_oauth_tokens(
    db: &crate::db::Db,
    provider_id: i64,
    auth_mode: &str,
    oauth_provider_type: &str,
    access_token: &str,
    refresh_token: Option<&str>,
    id_token: Option<&str>,
    token_uri: &str,
    client_id: &str,
    client_secret: Option<&str>,
    expires_at: Option<i64>,
    email: Option<&str>,
) -> crate::shared::error::AppResult<()> {
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start OAuth token update transaction: {e}"))?;
    let now = crate::shared::time::now_unix_seconds();
    let changed = tx
        .execute(
            r#"
UPDATE providers SET
  auth_mode = ?1,
  oauth_provider_type = ?2,
  oauth_access_token = ?3,
  oauth_refresh_token = ?4,
  oauth_id_token = ?5,
  oauth_token_uri = ?6,
  oauth_client_id = ?7,
  oauth_client_secret = ?8,
  oauth_expires_at = ?9,
  oauth_email = ?10,
  oauth_last_refreshed_at = MAX(?11, COALESCE(oauth_last_refreshed_at + 1, ?11)),
  oauth_last_error = NULL,
  oauth_min_remaining_percent = CASE WHEN ?1 = 'oauth' AND source_provider_id IS NULL
    AND bridge_type IS NULL THEN oauth_min_remaining_percent END,
  oauth_use_credits = CASE WHEN ?1 = 'oauth' AND cli_key = 'codex' AND ?2 = 'codex_oauth'
    AND source_provider_id IS NULL AND bridge_type IS NULL THEN oauth_use_credits ELSE 0 END,
  updated_at = ?11
WHERE id = ?12
"#,
            rusqlite::params![
                auth_mode,
                oauth_provider_type,
                access_token,
                refresh_token,
                id_token,
                token_uri,
                client_id,
                client_secret,
                expires_at,
                email,
                now,
                provider_id,
            ],
        )
        .map_err(|e| crate::shared::error::db_err!("failed to update OAuth tokens: {e}"))?;
    if changed == 0 {
        return Err("DB_NOT_FOUND: provider not found".into());
    }
    oauth_limits::invalidate_account(&tx, provider_id)?;
    mark_provider_discovery_stale(&tx, provider_id, now)?;
    tx.commit()
        .map_err(|e| db_err!("failed to commit OAuth token update: {e}"))?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn update_oauth_tokens_if_last_refreshed_matches(
    db: &crate::db::Db,
    provider_id: i64,
    auth_mode: &str,
    oauth_provider_type: &str,
    access_token: &str,
    refresh_token: Option<&str>,
    id_token: Option<&str>,
    token_uri: &str,
    client_id: &str,
    client_secret: Option<&str>,
    expires_at: Option<i64>,
    email: Option<&str>,
    expected_last_refreshed_at: Option<i64>,
) -> crate::shared::error::AppResult<bool> {
    update_oauth_tokens_if_last_refreshed_matches_inner(
        db,
        provider_id,
        auth_mode,
        oauth_provider_type,
        access_token,
        refresh_token,
        id_token,
        token_uri,
        client_id,
        client_secret,
        expires_at,
        email,
        expected_last_refreshed_at,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
fn update_oauth_tokens_if_last_refreshed_matches_inner(
    db: &crate::db::Db,
    provider_id: i64,
    auth_mode: &str,
    oauth_provider_type: &str,
    access_token: &str,
    refresh_token: Option<&str>,
    id_token: Option<&str>,
    token_uri: &str,
    client_id: &str,
    client_secret: Option<&str>,
    expires_at: Option<i64>,
    email: Option<&str>,
    expected_last_refreshed_at: Option<i64>,
    budget: Option<&crate::domain::provider_availability::ProbeBudget>,
) -> crate::shared::error::AppResult<bool> {
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| db_err!("failed to start OAuth CAS transaction: {e}"))?;
    if let Some(budget) = budget {
        budget.check()?;
    }
    let now = crate::shared::time::now_unix_seconds();
    // Ensure CAS token advances even if two updates happen in the same second.
    let refreshed_at = match expected_last_refreshed_at {
        Some(expected) if expected >= now => expected.saturating_add(1),
        _ => now,
    };

    let rows = tx
        .execute(
            r#"
UPDATE providers SET
  auth_mode = ?1,
  oauth_provider_type = ?2,
  oauth_access_token = ?3,
  oauth_refresh_token = ?4,
  oauth_id_token = ?5,
  oauth_token_uri = ?6,
  oauth_client_id = ?7,
  oauth_client_secret = ?8,
  oauth_expires_at = ?9,
  oauth_email = ?10,
  oauth_last_refreshed_at = ?11,
  oauth_last_error = NULL,
  updated_at = ?11
WHERE id = ?12
  AND auth_mode = 'oauth'
  AND (
    (?13 IS NULL AND oauth_last_refreshed_at IS NULL)
    OR oauth_last_refreshed_at = ?13
  )
"#,
            rusqlite::params![
                auth_mode,
                oauth_provider_type,
                access_token,
                refresh_token,
                id_token,
                token_uri,
                client_id,
                client_secret,
                expires_at,
                email,
                refreshed_at,
                provider_id,
                expected_last_refreshed_at,
            ],
        )
        .map_err(|e| crate::shared::error::db_err!("failed to CAS-update OAuth tokens: {e}"))?;
    if let Some(budget) = budget {
        budget.checkpoint("oauth_write")?;
        budget.accept_oauth_write()?;
    }
    tx.commit()
        .map_err(|e| db_err!("failed to commit OAuth CAS transaction: {e}"))?;
    Ok(rows == 1)
}

pub(crate) fn clear_oauth(
    db: &crate::db::Db,
    provider_id: i64,
) -> crate::shared::error::AppResult<()> {
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction()
        .map_err(|e| db_err!("failed to start OAuth clear transaction: {e}"))?;
    let now = crate::shared::time::now_unix_seconds();
    let changed = tx
        .execute(
            r#"
UPDATE providers SET
  auth_mode = 'api_key',
  oauth_provider_type = NULL,
  oauth_access_token = NULL,
  oauth_refresh_token = NULL,
  oauth_id_token = NULL,
  oauth_token_uri = NULL,
  oauth_client_id = NULL,
  oauth_client_secret = NULL,
  oauth_expires_at = NULL,
  oauth_email = NULL,
  oauth_last_refreshed_at = NULL,
  oauth_last_error = NULL,
  oauth_min_remaining_percent = NULL,
  oauth_use_credits = 0,
  updated_at = ?1
WHERE id = ?2
"#,
            rusqlite::params![now, provider_id],
        )
        .map_err(|e| crate::shared::error::db_err!("failed to clear OAuth: {e}"))?;
    if changed == 0 {
        return Err("DB_NOT_FOUND: provider not found".into());
    }
    oauth_limits::invalidate_account(&tx, provider_id)?;
    mark_provider_discovery_stale(&tx, provider_id, now)?;
    tx.commit()
        .map_err(|e| db_err!("failed to commit OAuth clear: {e}"))?;
    Ok(())
}

fn map_oauth_details_row(row: &rusqlite::Row) -> rusqlite::Result<ProviderOAuthDetails> {
    Ok(ProviderOAuthDetails {
        id: row.get(0)?,
        cli_key: row.get(1)?,
        oauth_provider_type: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
        oauth_access_token: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
        oauth_refresh_token: row.get(4)?,
        oauth_id_token: row.get(5)?,
        oauth_token_uri: row.get(6)?,
        oauth_client_id: row.get(7)?,
        oauth_client_secret: row.get(8)?,
        oauth_expires_at: row.get(9)?,
        oauth_email: row.get(10)?,
        oauth_refresh_lead_s: row.get(11)?,
        oauth_last_refreshed_at: row.get(12)?,
    })
}

pub(crate) fn get_oauth_details(
    db: &crate::db::Db,
    provider_id: i64,
) -> crate::shared::error::AppResult<ProviderOAuthDetails> {
    let conn = db.open_connection()?;
    conn.query_row(
        r#"
SELECT id, cli_key, oauth_provider_type, oauth_access_token, oauth_refresh_token,
       oauth_id_token, oauth_token_uri, oauth_client_id, oauth_client_secret,
       oauth_expires_at, oauth_email, oauth_refresh_lead_s, oauth_last_refreshed_at
FROM providers WHERE id = ?1 AND auth_mode = 'oauth'
"#,
        rusqlite::params![provider_id],
        map_oauth_details_row,
    )
    .optional()
    .map_err(|e| crate::shared::error::db_err!("failed to query OAuth details: {e}"))?
    .ok_or_else(|| {
        crate::shared::error::AppError::from("DB_NOT_FOUND: provider not found or not OAuth")
    })
}

/// Lists all OAuth providers whose tokens are approaching or past expiry.
///
/// Returns providers where `auth_mode = 'oauth'` AND the refresh token is present
/// AND `oauth_expires_at` is within `oauth_refresh_lead_s` seconds from now (or already expired).
/// Also includes providers with `oauth_expires_at IS NULL` that have refresh tokens
/// (they might need a proactive refresh to populate expiry).
pub(crate) fn list_oauth_providers_needing_refresh(
    db: &crate::db::Db,
) -> crate::shared::error::AppResult<Vec<ProviderOAuthDetails>> {
    let conn = db.open_connection()?;
    let now = crate::shared::time::now_unix_seconds();
    let mut stmt = conn
        .prepare(
            r#"
SELECT id, cli_key, oauth_provider_type, oauth_access_token, oauth_refresh_token,
       oauth_id_token, oauth_token_uri, oauth_client_id, oauth_client_secret,
       oauth_expires_at, oauth_email, oauth_refresh_lead_s, oauth_last_refreshed_at
FROM providers
WHERE auth_mode = 'oauth'
  AND oauth_refresh_token IS NOT NULL
  AND oauth_refresh_token != ''
  AND enabled = 1
  AND (
    oauth_expires_at IS NULL
    OR oauth_expires_at <= (?1 + oauth_refresh_lead_s)
  )
"#,
        )
        .map_err(|e| db_err!("prepare list_oauth_providers_needing_refresh: {e}"))?;

    let rows = stmt
        .query_map(rusqlite::params![now], map_oauth_details_row)
        .map_err(|e| db_err!("query list_oauth_providers_needing_refresh: {e}"))?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| db_err!("read oauth provider row: {e}"))?);
    }
    Ok(out)
}

/// Update the `oauth_last_error` column for a provider (e.g. when background refresh fails).
pub(crate) fn set_oauth_last_error(
    db: &crate::db::Db,
    provider_id: i64,
    error_msg: &str,
) -> crate::shared::error::AppResult<()> {
    let conn = db.open_connection()?;
    let now = crate::shared::time::now_unix_seconds();
    conn.execute(
        "UPDATE providers SET oauth_last_error = ?1, updated_at = ?2 WHERE id = ?3",
        rusqlite::params![error_msg, now, provider_id],
    )
    .map_err(|e| db_err!("failed to set oauth_last_error: {e}"))?;
    Ok(())
}

fn validate_provider_proxy(
    conn: &Connection,
    mode: ProviderProxyMode,
    uuid: Option<&str>,
    is_bridge: bool,
) -> crate::shared::error::AppResult<()> {
    if is_bridge && (mode != ProviderProxyMode::FollowDefault || uuid.is_some()) {
        return Err("SEC_INVALID_INPUT: bridge providers cannot configure their own proxy".into());
    }
    proxy_presets::validate_binding(mode == ProviderProxyMode::Preset, uuid, |uuid| {
        proxy_presets::preset_exists(conn, uuid)
    })
}

fn validate_provider_transport(
    http_protocol: ProviderHttpProtocol,
    request_compression: ProviderRequestCompression,
    is_bridge: bool,
) -> crate::shared::error::AppResult<()> {
    if is_bridge
        && (http_protocol != ProviderHttpProtocol::Auto
            || request_compression != ProviderRequestCompression::None)
    {
        return Err(
            "SEC_INVALID_INPUT: bridge providers cannot configure upstream HTTP protocol or request compression"
                .into(),
        );
    }
    Ok(())
}

pub(crate) fn resolve_provider_proxy_route_with_conn(
    conn: &Connection,
    provider_id: i64,
) -> crate::shared::error::AppResult<crate::gateway::http_client::ResolvedProxyRoute> {
    let (mode, uuid) = conn
        .query_row(
            "SELECT transport.proxy_mode, transport.proxy_preset_uuid
             FROM providers AS provider JOIN providers AS transport
             ON transport.id = coalesce(provider.source_provider_id, provider.id)
             WHERE provider.id = ?1",
            [provider_id],
            |row| {
                Ok((
                    ProviderProxyMode::from_db(&row.get::<_, String>(0)?)?,
                    row.get::<_, Option<String>>(1)?,
                ))
            },
        )
        .optional()
        .map_err(|error| db_err!("failed to read provider proxy route: {error}"))?
        .ok_or("DB_NOT_FOUND: provider transport not found")?;
    Ok(crate::gateway::http_client::resolve_provider_proxy(
        mode,
        uuid.as_deref(),
    ))
}

pub(crate) fn resolve_provider_proxy_route(
    db: &db::Db,
    provider_id: i64,
) -> crate::shared::error::AppResult<crate::gateway::http_client::ResolvedProxyRoute> {
    let conn = db.open_connection()?;
    resolve_provider_proxy_route_with_conn(&conn, provider_id)
}

#[cfg(test)]
mod model_routing_policy_tests {
    use super::model_routing_policy_override_from_json;

    #[test]
    fn historical_ordinary_policy_drops_cross_fields_without_failing_read() {
        let raw = serde_json::json!({
            "enabled": true,
            "rules": [
                {
                    "source_model": "invalid-cross-rule",
                    "target_model": "target",
                    "target_provider_uuid": "11111111-1111-4111-8111-111111111111"
                },
                {
                    "source_model": "valid-legacy-rule",
                    "target_model": "target",
                    "reasoning_effort": "low"
                }
            ]
        })
        .to_string();

        let policy = model_routing_policy_override_from_json(Some(raw))
            .expect("historical provider override remains fail-open");
        assert!(policy.enabled);
        assert_eq!(policy.rules.len(), 1);
        assert_eq!(policy.rules[0].source_model, "valid-legacy-rule");
        assert!(policy.rules[0].unrecognized_fields.is_empty());
    }
}
