use super::validation::{decode_userinfo, parse_proxy_url};
use super::{
    load_proxy_config, normalize_preset, write_preset, write_routing_defaults, AppSelfProxyMode,
    ProxyPresetExport, ProxyRoutingDefaultsExport,
};
use crate::gateway::http_client::{self, GatewaySelfCheckContext};
use crate::settings::AppSettings;
use crate::shared::error::{db_err, AppResult};
use crate::shared::{time::now_unix_seconds, uuid::new_uuid_v4};
use rusqlite::TransactionBehavior;

pub(crate) fn legacy_proxy_config(
    settings: &AppSettings,
    context: &GatewaySelfCheckContext,
) -> (
    Option<ProxyPresetExport>,
    ProxyRoutingDefaultsExport,
    Option<String>,
) {
    let mut routing = ProxyRoutingDefaultsExport::default();
    let raw = settings.upstream_proxy_url.trim();
    if raw.is_empty() && !settings.upstream_proxy_enabled {
        return (None, routing, None);
    }
    let candidate = (|| -> AppResult<ProxyPresetExport> {
        let mut url = parse_proxy_url(raw)?;
        let mut username = settings.upstream_proxy_username.trim().to_string();
        let mut password = settings.upstream_proxy_password.clone();
        if !url.username().is_empty() || url.password().is_some() {
            if !username.is_empty() || !password.is_empty() {
                return Err("SEC_INVALID_INPUT: legacy proxy has conflicting credentials".into());
            }
            username = decode_userinfo(url.username())?;
            password = decode_userinfo(url.password().unwrap_or_default())?;
            url.set_password(None).expect("legacy proxy URL has a host");
            url.set_username("").expect("legacy proxy URL has a host");
        }
        let now = now_unix_seconds();
        let mut preset = ProxyPresetExport {
            preset_uuid: new_uuid_v4(),
            name: "默认代理".to_string(),
            proxy_url: url.to_string(),
            username,
            password,
            bypass_rules: Vec::new(),
            created_at: now,
            updated_at: now,
        };
        normalize_preset(&mut preset)?;
        http_client::validate_preset_endpoint_in_context(&url, context)?;
        Ok(preset)
    })();
    match candidate {
        Ok(preset) => {
            if settings.upstream_proxy_enabled {
                routing.default_upstream_proxy_uuid = Some(preset.preset_uuid.clone());
                routing.app_self_proxy_mode = AppSelfProxyMode::Preset;
                routing.app_self_proxy_preset_uuid = Some(preset.preset_uuid.clone());
            }
            (Some(preset), routing, None)
        }
        Err(error) if settings.upstream_proxy_enabled => {
            let warning = format!("旧版代理未迁移，已使用直连：{error}");
            tracing::warn!(%warning, "legacy proxy migration could not preserve the configured route");
            (None, routing, Some(warning))
        }
        Err(_) => (None, routing, None),
    }
}

pub(crate) fn migrate_legacy_proxy(
    db: &crate::db::Db,
    settings: &AppSettings,
    context: &GatewaySelfCheckContext,
) -> AppResult<(bool, Option<String>)> {
    let mut conn = db.open_connection()?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| db_err!("failed to start legacy proxy migration"))?;
    if load_proxy_config(&tx)?.legacy_migrated {
        return Ok((false, None));
    }
    let (preset, routing, warning) = legacy_proxy_config(settings, context);
    if let Some(preset) = preset {
        write_preset(&tx, &preset)?;
    }
    write_routing_defaults(&tx, &routing, true)?;
    tx.commit()
        .map_err(|_| db_err!("failed to commit legacy proxy migration"))?;
    Ok((true, warning))
}
