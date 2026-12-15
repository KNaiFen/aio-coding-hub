//! Usage: Preserve machine-local provider model state across config v4 imports.

use super::ProviderExport;
use crate::shared::error::{db_err, AppResult};
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};

#[derive(Debug)]
struct CatalogRow {
    provider_uuid: String,
    protocol: String,
    last_attempt_at: Option<i64>,
    last_success_at: Option<i64>,
    last_error_code: Option<String>,
}

#[derive(Debug)]
struct ModelRow {
    provider_uuid: String,
    model_uuid: String,
    remote_model_id: String,
    source: String,
    last_seen_at: Option<i64>,
    created_at: i64,
    updated_at: i64,
    capabilities_configured: bool,
    supported_reasoning_efforts_json: String,
    default_reasoning_effort: Option<String>,
    context_window: Option<i64>,
}

#[derive(Debug, Default)]
pub(super) struct LocalProviderState {
    catalogs: Vec<CatalogRow>,
    models: Vec<ModelRow>,
}

impl LocalProviderState {
    pub(super) fn capture(conn: &Connection) -> AppResult<Self> {
        Ok(Self {
            catalogs: capture_catalogs(conn)?,
            models: capture_models(conn)?,
        })
    }

    pub(super) fn restore(
        &self,
        conn: &Connection,
        eligible_provider_uuids: &HashSet<String>,
        provider_id_by_uuid: &HashMap<String, i64>,
    ) -> AppResult<()> {
        for catalog in &self.catalogs {
            let Some(provider_id) = retained_provider_id(
                &catalog.provider_uuid,
                eligible_provider_uuids,
                provider_id_by_uuid,
            ) else {
                continue;
            };
            conn.execute(
                r#"
INSERT INTO provider_model_catalogs(
  provider_id, protocol, stale, last_attempt_at, last_success_at, last_error_code
) VALUES (?1, ?2, 1, ?3, ?4, ?5)
"#,
                params![
                    provider_id,
                    catalog.protocol,
                    catalog.last_attempt_at,
                    catalog.last_success_at,
                    catalog.last_error_code
                ],
            )
            .map_err(|error| db_err!("failed to restore provider model catalog: {error}"))?;
        }

        for model in &self.models {
            let Some(provider_id) = retained_provider_id(
                &model.provider_uuid,
                eligible_provider_uuids,
                provider_id_by_uuid,
            ) else {
                continue;
            };
            let stale = i64::from(model.source == "discovered");
            conn.execute(
                r#"
INSERT INTO provider_models(
  model_uuid, provider_id, remote_model_id, source, stale, last_seen_at, created_at, updated_at,
  capabilities_configured, supported_reasoning_efforts_json, default_reasoning_effort,
  context_window
) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
"#,
                params![
                    model.model_uuid,
                    provider_id,
                    model.remote_model_id,
                    model.source,
                    stale,
                    model.last_seen_at,
                    model.created_at,
                    model.updated_at,
                    i64::from(model.capabilities_configured),
                    model.supported_reasoning_efforts_json,
                    model.default_reasoning_effort,
                    model.context_window
                ],
            )
            .map_err(|error| db_err!("failed to restore provider model: {error}"))?;
        }
        Ok(())
    }
}

pub(super) fn eligible_provider_uuids(providers: &[ProviderExport]) -> HashSet<String> {
    providers
        .iter()
        .filter(|provider| {
            provider.cli_key == "codex"
                && provider.source_provider_id.is_none()
                && provider.source_provider_uuid.is_none()
                && provider.bridge_type.is_none()
        })
        .filter_map(|provider| provider.provider_uuid.clone())
        .collect()
}

fn retained_provider_id(
    provider_uuid: &str,
    eligible_provider_uuids: &HashSet<String>,
    provider_id_by_uuid: &HashMap<String, i64>,
) -> Option<i64> {
    eligible_provider_uuids
        .contains(provider_uuid)
        .then(|| provider_id_by_uuid.get(provider_uuid).copied())
        .flatten()
}

fn capture_catalogs(conn: &Connection) -> AppResult<Vec<CatalogRow>> {
    let mut statement = conn
        .prepare_cached(
            r#"
SELECT provider.provider_uuid, catalog.protocol, catalog.last_attempt_at,
       catalog.last_success_at, catalog.last_error_code
FROM provider_model_catalogs catalog
JOIN providers provider ON provider.id = catalog.provider_id
ORDER BY provider.provider_uuid ASC
"#,
        )
        .map_err(|error| db_err!("failed to prepare local catalog capture: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(CatalogRow {
                provider_uuid: row.get(0)?,
                protocol: row.get(1)?,
                last_attempt_at: row.get(2)?,
                last_success_at: row.get(3)?,
                last_error_code: row.get(4)?,
            })
        })
        .map_err(|error| db_err!("failed to capture local catalogs: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to read local catalog state: {error}"))
}

fn capture_models(conn: &Connection) -> AppResult<Vec<ModelRow>> {
    let mut statement = conn
        .prepare_cached(
            r#"
SELECT provider.provider_uuid, model.model_uuid, model.remote_model_id, model.source,
       model.last_seen_at, model.created_at, model.updated_at,
       model.capabilities_configured, model.supported_reasoning_efforts_json,
       model.default_reasoning_effort, model.context_window
FROM provider_models model
JOIN providers provider ON provider.id = model.provider_id
ORDER BY provider.provider_uuid ASC, model.model_uuid ASC
"#,
        )
        .map_err(|error| db_err!("failed to prepare local model capture: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(ModelRow {
                provider_uuid: row.get(0)?,
                model_uuid: row.get(1)?,
                remote_model_id: row.get(2)?,
                source: row.get(3)?,
                last_seen_at: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
                capabilities_configured: row.get::<_, i64>(7)? != 0,
                supported_reasoning_efforts_json: row.get(8)?,
                default_reasoning_effort: row.get(9)?,
                context_window: row.get(10)?,
            })
        })
        .map_err(|error| db_err!("failed to capture local models: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to read local model state: {error}"))
}
