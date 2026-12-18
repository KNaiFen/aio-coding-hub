use super::validation::proxy_address;
use super::{
    effective_proxy_url, normalize_preset, validate_binding, AppSelfProxyMode, ProxyConfigView,
    ProxyPresetDeleteResult, ProxyPresetDiagnosticInput, ProxyPresetExport,
    ProxyPresetProviderReference, ProxyPresetReferences, ProxyPresetUpsertInput,
    ProxyRoutingDefaultsExport, ProxyRoutingDefaultsInput, SensitiveStringUpdate,
    MAX_PROXY_PRESETS, MAX_PROXY_PRESET_NAME_LEN,
};
use crate::db::Db;
use crate::gateway::http_client;
use crate::shared::error::{db_err, AppResult};
use crate::shared::{time::now_unix_seconds, uuid::new_uuid_v4};
use reqwest::Url;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};

pub(crate) struct StoredProxyConfig {
    pub(crate) presets: Vec<ProxyPresetExport>,
    pub(crate) routing: ProxyRoutingDefaultsExport,
    pub(crate) legacy_migrated: bool,
}

const PRESET_COLUMN_LIST: &str =
    "preset_uuid, name, proxy_url, username, password, bypass_rules_json, created_at, updated_at";

fn preset_from_row(row: &Row<'_>) -> rusqlite::Result<ProxyPresetExport> {
    let rules: String = row.get(5)?;
    let bypass_rules = serde_json::from_str(&rules).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(error))
    })?;
    Ok(ProxyPresetExport {
        preset_uuid: row.get(0)?,
        name: row.get(1)?,
        proxy_url: row.get(2)?,
        username: row.get(3)?,
        password: row.get(4)?,
        bypass_rules,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

fn load_preset(conn: &Connection, uuid: &str) -> AppResult<ProxyPresetExport> {
    conn.query_row(
        &format!("SELECT {PRESET_COLUMN_LIST} FROM proxy_presets WHERE preset_uuid = ?1"),
        [uuid],
        preset_from_row,
    )
    .optional()
    .map_err(|_| db_err!("failed to read proxy preset"))?
    .ok_or_else(|| "DB_NOT_FOUND: proxy preset not found".into())
}

pub(crate) fn load_proxy_config(conn: &Connection) -> AppResult<StoredProxyConfig> {
    let (routing, legacy_migrated) = conn
        .query_row(
            "SELECT default_upstream_proxy_uuid, app_self_proxy_mode, app_self_proxy_preset_uuid,
                    legacy_migrated FROM proxy_routing_defaults WHERE id = 1",
            [],
            |row| {
                Ok((
                    ProxyRoutingDefaultsExport {
                        default_upstream_proxy_uuid: row.get(0)?,
                        app_self_proxy_mode: AppSelfProxyMode::from_db(&row.get::<_, String>(1)?)?,
                        app_self_proxy_preset_uuid: row.get(2)?,
                    },
                    row.get(3)?,
                ))
            },
        )
        .map_err(|_| db_err!("failed to read proxy routing defaults"))?;
    let mut query = conn
        .prepare(&format!(
            "SELECT {PRESET_COLUMN_LIST} FROM proxy_presets ORDER BY name_key"
        ))
        .map_err(|_| db_err!("failed to prepare proxy preset query"))?;
    let presets = query
        .query_map([], preset_from_row)
        .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
        .map_err(|_| db_err!("failed to list proxy presets"))?;
    Ok(StoredProxyConfig {
        presets,
        routing,
        legacy_migrated,
    })
}

pub(crate) fn preset_exists(conn: &Connection, uuid: &str) -> AppResult<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM proxy_presets WHERE preset_uuid = ?1)",
        [uuid],
        |row| row.get(0),
    )
    .map_err(|error| db_err!("failed to check proxy preset reference: {error}"))
}

fn name_exists(conn: &Connection, name: &str, current_uuid: &str) -> AppResult<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM proxy_presets WHERE name_key = ?1 AND preset_uuid <> ?2)",
        params![name.trim().to_lowercase(), current_uuid],
        |row| row.get(0),
    )
    .map_err(|_| db_err!("failed to check proxy preset name"))
}

pub(crate) fn write_preset(conn: &Connection, preset: &ProxyPresetExport) -> AppResult<()> {
    if name_exists(conn, &preset.name, &preset.preset_uuid)? {
        return Err("SEC_INVALID_INPUT: a proxy preset with this name already exists".into());
    }
    if !preset_exists(conn, &preset.preset_uuid)? {
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM proxy_presets", [], |row| row.get(0))
            .map_err(|_| db_err!("failed to count proxy presets"))?;
        if count >= MAX_PROXY_PRESETS as i64 {
            return Err("SEC_INVALID_INPUT: too many proxy presets".into());
        }
    }
    let bypass_json = serde_json::to_string(&preset.bypass_rules)
        .map_err(|_| "INTERNAL_ERROR: failed to encode proxy bypass rules")?;
    conn.execute(
        "INSERT INTO proxy_presets (
             preset_uuid, name, name_key, proxy_url, username, password, bypass_rules_json,
             created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(preset_uuid) DO UPDATE SET
             name = excluded.name, name_key = excluded.name_key, proxy_url = excluded.proxy_url,
             username = excluded.username, password = excluded.password,
             bypass_rules_json = excluded.bypass_rules_json, updated_at = excluded.updated_at",
        params![
            preset.preset_uuid,
            preset.name,
            preset.name.to_lowercase(),
            preset.proxy_url,
            preset.username,
            preset.password,
            bypass_json,
            preset.created_at,
            preset.updated_at
        ],
    )
    .map_err(|_| db_err!("failed to write proxy preset"))?;
    Ok(())
}

pub(crate) fn write_routing_defaults(
    conn: &Connection,
    routing: &ProxyRoutingDefaultsExport,
    legacy_migrated: bool,
) -> AppResult<()> {
    if let Some(uuid) = routing.default_upstream_proxy_uuid.as_deref() {
        validate_binding(true, Some(uuid), |uuid| preset_exists(conn, uuid))?;
    }
    validate_binding(
        routing.app_self_proxy_mode == AppSelfProxyMode::Preset,
        routing.app_self_proxy_preset_uuid.as_deref(),
        |uuid| preset_exists(conn, uuid),
    )?;
    conn.execute(
        "UPDATE proxy_routing_defaults SET default_upstream_proxy_uuid = ?1,
             app_self_proxy_mode = ?2, app_self_proxy_preset_uuid = ?3,
             legacy_migrated = ?4, updated_at = ?5 WHERE id = 1",
        params![
            routing.default_upstream_proxy_uuid,
            routing.app_self_proxy_mode.as_str(),
            routing.app_self_proxy_preset_uuid,
            legacy_migrated,
            now_unix_seconds()
        ],
    )
    .map_err(|_| db_err!("failed to write proxy routing defaults"))?;
    Ok(())
}

pub(crate) fn clear_proxy_config(conn: &Connection) -> AppResult<()> {
    write_routing_defaults(conn, &ProxyRoutingDefaultsExport::default(), true)?;
    conn.execute("DELETE FROM proxy_presets", [])
        .map_err(|_| db_err!("failed to clear proxy presets"))?;
    Ok(())
}

fn commit_change(tx: Transaction<'_>) -> AppResult<ProxyConfigView> {
    let candidate = http_client::build_proxy_snapshot(
        load_proxy_config(&tx)?,
        http_client::proxy_migration_warning(),
    )?;
    tx.commit()
        .map_err(|_| db_err!("failed to commit proxy configuration"))?;
    let view = candidate.config_view();
    http_client::publish_proxy_snapshot(candidate);
    Ok(view)
}

pub(crate) fn upsert_preset(db: &Db, input: ProxyPresetUpsertInput) -> AppResult<ProxyConfigView> {
    let _write = http_client::lock_proxy_writes();
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| db_err!("failed to start proxy preset transaction"))?;
    let now = now_unix_seconds();
    let (preset_uuid, created_at, password) = if let Some(uuid) = input.preset_uuid {
        let previous = load_preset(&tx, &uuid)?;
        (uuid, previous.created_at, previous.password)
    } else {
        (new_uuid_v4(), now, String::new())
    };
    let mut preset = ProxyPresetExport {
        preset_uuid,
        name: input.name,
        proxy_url: input.proxy_url,
        username: input.username,
        password: SensitiveStringUpdate::apply(input.password, password),
        bypass_rules: input.bypass_rules,
        created_at,
        updated_at: now,
    };
    normalize_preset(&mut preset)?;
    http_client::validate_preset_endpoint(&proxy_address(&preset.proxy_url)?)?;
    write_preset(&tx, &preset)?;
    commit_change(tx)
}

pub(crate) fn duplicate_preset(db: &Db, uuid: &str) -> AppResult<ProxyConfigView> {
    let _write = http_client::lock_proxy_writes();
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| db_err!("failed to start proxy preset transaction"))?;
    let mut preset = load_preset(&tx, uuid)?;
    http_client::validate_preset_endpoint(&proxy_address(&preset.proxy_url)?)?;
    let name = preset.name.clone();
    preset.preset_uuid = new_uuid_v4();
    for index in 1..=MAX_PROXY_PRESETS {
        let suffix = if index == 1 {
            " (副本)".to_string()
        } else {
            format!(" (副本 {index})")
        };
        let stem: String = name
            .chars()
            .take(MAX_PROXY_PRESET_NAME_LEN - suffix.chars().count())
            .collect();
        preset.name = format!("{stem}{suffix}");
        if !name_exists(&tx, &preset.name, &preset.preset_uuid)? {
            break;
        }
    }
    let now = now_unix_seconds();
    preset.created_at = now;
    preset.updated_at = now;
    write_preset(&tx, &preset)?;
    commit_change(tx)
}

pub(crate) fn delete_preset(db: &Db, uuid: &str) -> AppResult<ProxyPresetDeleteResult> {
    let _write = http_client::lock_proxy_writes();
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| db_err!("failed to start proxy preset transaction"))?;
    let routing = load_proxy_config(&tx)?.routing;
    let providers = {
        let mut query = tx
            .prepare(
                "SELECT id, cli_key, name, enabled FROM providers
             WHERE proxy_preset_uuid = ?1 ORDER BY cli_key, name, id",
            )
            .map_err(|_| db_err!("failed to prepare proxy references query"))?;
        let rows = query
            .query_map([uuid], |row| {
                Ok(ProxyPresetProviderReference {
                    provider_id: row.get(0)?,
                    cli_key: row.get(1)?,
                    name: row.get(2)?,
                    enabled: row.get(3)?,
                })
            })
            .map_err(|_| db_err!("failed to query proxy references"))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| db_err!("failed to read proxy references"))?
    };
    let references = ProxyPresetReferences {
        is_default_upstream: routing.default_upstream_proxy_uuid.as_deref() == Some(uuid),
        is_app_self: routing.app_self_proxy_preset_uuid.as_deref() == Some(uuid),
        providers,
    };
    if references.is_default_upstream || references.is_app_self || !references.providers.is_empty()
    {
        return Ok(ProxyPresetDeleteResult {
            deleted: false,
            config: None,
            blocked_references: Some(references),
        });
    }
    let removed = tx
        .execute("DELETE FROM proxy_presets WHERE preset_uuid = ?1", [uuid])
        .map_err(|_| db_err!("failed to delete proxy preset"))?;
    if removed == 0 {
        return Err("DB_NOT_FOUND: proxy preset not found".into());
    }
    Ok(ProxyPresetDeleteResult {
        deleted: true,
        config: Some(commit_change(tx)?),
        blocked_references: None,
    })
}

pub(crate) fn set_routing_defaults(
    db: &Db,
    input: ProxyRoutingDefaultsInput,
) -> AppResult<ProxyConfigView> {
    let _write = http_client::lock_proxy_writes();
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| db_err!("failed to start proxy routing transaction"))?;
    let migrated = load_proxy_config(&tx)?.legacy_migrated;
    write_routing_defaults(&tx, &input.into(), migrated)?;
    commit_change(tx)
}

pub(crate) fn diagnostic_proxy_url(db: &Db, input: ProxyPresetDiagnosticInput) -> AppResult<Url> {
    let previous = input
        .preset_uuid
        .as_deref()
        .map(|uuid| {
            let conn = db.open_connection()?;
            load_preset(&conn, uuid)
        })
        .transpose()?;
    let (previous_url, previous_username, previous_password) =
        previous.map_or_else(Default::default, |p| (p.proxy_url, p.username, p.password));
    let address = proxy_address(&input.proxy_url.unwrap_or(previous_url))?;
    let username = input.username.unwrap_or(previous_username);
    let password = SensitiveStringUpdate::apply(input.password, previous_password);
    effective_proxy_url(&address, username.trim(), &password)
}
