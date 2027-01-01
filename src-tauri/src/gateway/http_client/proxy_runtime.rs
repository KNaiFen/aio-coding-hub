use super::{
    current_self_context, gateway_client_builder, safe_proxy_label,
    self_check_context_from_settings, set_gateway_self_context,
    validate_preset_endpoint_in_context, GatewaySelfCheckContext, Ipv4FirstResolver,
    ProxyPolicySnapshot,
};
use crate::db::Db;
use crate::domain::providers::ProviderHttpProtocol;
use crate::domain::proxy_presets::{
    self, AppSelfProxyMode, ProviderProxyMode, ProviderProxyOverrideInput, ProxyBypassMatcher,
    ProxyConfigView, ProxyPresetView, ProxyRoutingDefaultsExport, StoredProxyConfig,
    DEFAULT_PROXY_BYPASS_RULES,
};
use crate::settings::AppSettings;
use crate::shared::error::AppResult;
use reqwest::{Client, ClientBuilder, Url};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, OnceLock, RwLock};

static SNAPSHOT: OnceLock<RwLock<Arc<ProxyRuntimeSnapshot>>> = OnceLock::new();
static WRITE_LOCK: Mutex<()> = Mutex::new(());
static DIRECT: LazyLock<GatewayClientPool> =
    LazyLock::new(|| build_endpoint_pool(None).expect("build gateway direct clients"));

#[derive(Clone)]
struct GatewayClientPool {
    default: Client,
    no_redirect: Client,
    http1_no_redirect: Client,
}

impl GatewayClientPool {
    fn no_redirect_for(&self, http_protocol: ProviderHttpProtocol) -> &Client {
        match http_protocol {
            ProviderHttpProtocol::Auto => &self.no_redirect,
            ProviderHttpProtocol::Http1Only => &self.http1_no_redirect,
        }
    }
}

pub(crate) struct ProxyRuntimeSnapshot {
    presets: HashMap<String, Arc<PresetRuntimeEntry>>,
    preset_order: Vec<String>,
    routing: ProxyRoutingDefaultsExport,
    migration_warning: Option<String>,
    self_context: GatewaySelfCheckContext,
}

pub(crate) struct PresetRuntimeEntry {
    view: ProxyPresetView,
    proxy: ProxyEndpoint,
    clients: GatewayClientPool,
}

#[derive(Clone)]
struct ProxyEndpoint {
    effective_url: Url,
    masked_url: String,
    bypass: ProxyBypassMatcher,
    uses_socks5_local_dns: bool,
    fingerprint: [u8; 32],
}

enum ProxyRouteSpec<'a> {
    FollowDefault,
    Direct,
    Preset(&'a str),
}

#[derive(Clone)]
pub(crate) enum ResolvedProxyRoute {
    Direct,
    Preset(Arc<PresetRuntimeEntry>),
    Blocked(String),
}

impl PartialEq for ResolvedProxyRoute {
    fn eq(&self, other: &Self) -> bool {
        self.fingerprint() == other.fingerprint()
    }
}

impl Eq for ResolvedProxyRoute {}

impl std::fmt::Debug for ResolvedProxyRoute {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Direct => "Direct",
            Self::Preset(_) => "Preset",
            Self::Blocked(_) => "Blocked",
        })
    }
}

#[derive(Clone, Eq, Hash, PartialEq)]
pub(crate) enum ProxyRouteFingerprint {
    Direct,
    Preset(String, [u8; 32]),
}

impl ResolvedProxyRoute {
    pub(crate) fn fingerprint(&self) -> Result<ProxyRouteFingerprint, String> {
        match self {
            Self::Direct => Ok(ProxyRouteFingerprint::Direct),
            Self::Preset(entry) => Ok(ProxyRouteFingerprint::Preset(
                entry.view.preset_uuid.clone(),
                entry.proxy.fingerprint,
            )),
            Self::Blocked(reason) => Err(reason.clone()),
        }
    }
}

impl ProxyRuntimeSnapshot {
    pub(crate) fn config_view(&self) -> ProxyConfigView {
        ProxyConfigView {
            presets: self
                .preset_order
                .iter()
                .map(|uuid| self.presets[uuid].view.clone())
                .collect(),
            routing_defaults: (&self.routing).into(),
            migration_warning: self.migration_warning.clone(),
            default_bypass_rules: DEFAULT_PROXY_BYPASS_RULES
                .iter()
                .map(|rule| (*rule).to_string())
                .collect(),
        }
    }

    fn resolve(&self, spec: ProxyRouteSpec<'_>) -> ResolvedProxyRoute {
        let uuid = match spec {
            ProxyRouteSpec::Direct => return ResolvedProxyRoute::Direct,
            ProxyRouteSpec::Preset(uuid) => uuid,
            ProxyRouteSpec::FollowDefault => {
                match self.routing.default_upstream_proxy_uuid.as_deref() {
                    Some(uuid) => uuid,
                    None => return ResolvedProxyRoute::Direct,
                }
            }
        };
        match self.presets.get(uuid) {
            Some(entry) => match &entry.view.blocked_self_loop {
                None => ResolvedProxyRoute::Preset(Arc::clone(entry)),
                Some(reason) => ResolvedProxyRoute::Blocked(reason.clone()),
            },
            None => ResolvedProxyRoute::Blocked("Proxy preset is no longer available".to_string()),
        }
    }
}

fn snapshot() -> Option<Arc<ProxyRuntimeSnapshot>> {
    SNAPSHOT
        .get()
        .map(|lock| Arc::clone(&lock.read().expect("proxy snapshot lock")))
}

pub(crate) fn lock_proxy_writes() -> MutexGuard<'static, ()> {
    WRITE_LOCK.lock().expect("proxy configuration write lock")
}

pub(crate) fn publish_proxy_snapshot(candidate: Arc<ProxyRuntimeSnapshot>) {
    if let Some(lock) = SNAPSHOT.get() {
        *lock.write().expect("proxy snapshot lock") = candidate;
    } else {
        let _ = SNAPSHOT.set(RwLock::new(candidate));
    }
}

pub(crate) fn build_proxy_snapshot(
    config: StoredProxyConfig,
    warning: Option<String>,
) -> AppResult<Arc<ProxyRuntimeSnapshot>> {
    build_proxy_snapshot_for_context(config, warning, &current_self_context())
}

pub(super) fn build_proxy_snapshot_for_context(
    config: StoredProxyConfig,
    migration_warning: Option<String>,
    context: &GatewaySelfCheckContext,
) -> AppResult<Arc<ProxyRuntimeSnapshot>> {
    let previous = snapshot();
    let mut presets = HashMap::with_capacity(config.presets.len());
    let mut preset_order = Vec::with_capacity(config.presets.len());
    for preset in config.presets {
        let address = Url::parse(&preset.proxy_url)
            .map_err(|_| "DB_ERROR: stored proxy address is invalid")?;
        let effective_url =
            proxy_presets::effective_proxy_url(&address, &preset.username, &preset.password)?;
        let existing = previous
            .as_ref()
            .and_then(|snapshot| snapshot.presets.get(&preset.preset_uuid));
        let same_transport = existing.is_some_and(|entry| {
            effective_url == entry.proxy.effective_url
                && preset.bypass_rules == entry.view.bypass_rules
        });
        let label = safe_proxy_label(address.as_str()).expect("validated proxy address has a host");
        let blocked_self_loop = if same_transport
            && previous
                .as_ref()
                .is_some_and(|s| &s.self_context == context)
        {
            existing.and_then(|entry| entry.view.blocked_self_loop.clone())
        } else {
            validate_preset_endpoint_in_context(&address, context)
                .err()
                .map(|error| format!("Proxy preset ({label}) is blocked: {error}"))
        };
        let view = ProxyPresetView {
            preset_uuid: preset.preset_uuid.clone(),
            name: preset.name,
            proxy_url: preset.proxy_url,
            username: preset.username,
            password_configured: !preset.password.is_empty(),
            bypass_rules: preset.bypass_rules,
            created_at: preset.created_at,
            updated_at: preset.updated_at,
            blocked_self_loop,
        };
        let (proxy, clients) = if let Some(entry) = existing.filter(|_| same_transport) {
            (entry.proxy.clone(), entry.clients.clone())
        } else {
            let (_, bypass) = ProxyBypassMatcher::compile(&view.bypass_rules)?;
            let mut fingerprint = Sha256::new();
            fingerprint.update(effective_url.as_str().as_bytes());
            for rule in &view.bypass_rules {
                fingerprint.update([0]);
                fingerprint.update(rule.as_bytes());
            }
            let proxy = ProxyEndpoint {
                effective_url,
                masked_url: label,
                bypass,
                uses_socks5_local_dns: address.scheme() == "socks5",
                fingerprint: fingerprint.finalize().into(),
            };
            let clients = build_endpoint_pool(Some(&proxy))?;
            (proxy, clients)
        };
        preset_order.push(preset.preset_uuid.clone());
        presets.insert(
            preset.preset_uuid,
            Arc::new(PresetRuntimeEntry {
                view,
                proxy,
                clients,
            }),
        );
    }
    Ok(Arc::new(ProxyRuntimeSnapshot {
        presets,
        preset_order,
        routing: config.routing,
        migration_warning,
        self_context: context.clone(),
    }))
}

pub(crate) fn sync_proxy_runtime_on_startup(db: &Db, settings: &AppSettings) -> AppResult<()> {
    let _write = lock_proxy_writes();
    let context = self_check_context_from_settings(settings)?;
    let (migrated, warning) = proxy_presets::migrate_legacy_proxy(db, settings, &context)?;
    let warning = if migrated {
        warning
    } else {
        proxy_migration_warning()
    };
    let conn = db.open_connection()?;
    let config = proxy_presets::load_proxy_config(&conn)?;
    let candidate = build_proxy_snapshot_for_context(config, warning, &context)?;
    set_gateway_self_context(context);
    publish_proxy_snapshot(candidate);
    Ok(())
}

pub(crate) fn proxy_migration_warning() -> Option<String> {
    snapshot().and_then(|snapshot| snapshot.migration_warning.clone())
}

pub(crate) fn runtime_proxy_config() -> AppResult<ProxyConfigView> {
    snapshot()
        .map(|snapshot| snapshot.config_view())
        .ok_or_else(|| "INTERNAL_ERROR: proxy configuration is not initialized".into())
}

fn resolve(spec: ProxyRouteSpec<'_>) -> ResolvedProxyRoute {
    match snapshot() {
        Some(snapshot) => snapshot.resolve(spec),
        None => {
            tracing::warn!(
                "proxy runtime not initialized; using direct clients where no preset is required"
            );
            match spec {
                ProxyRouteSpec::Preset(_) => ResolvedProxyRoute::Blocked(
                    "Proxy configuration is not initialized".to_string(),
                ),
                _ => ResolvedProxyRoute::Direct,
            }
        }
    }
}

pub(crate) fn resolve_provider_proxy(
    mode: ProviderProxyMode,
    uuid: Option<&str>,
) -> ResolvedProxyRoute {
    let spec = match (mode, uuid) {
        (ProviderProxyMode::FollowDefault, None) => ProxyRouteSpec::FollowDefault,
        (ProviderProxyMode::Direct, None) => ProxyRouteSpec::Direct,
        (ProviderProxyMode::Preset, Some(uuid)) => ProxyRouteSpec::Preset(uuid),
        _ => return ResolvedProxyRoute::Blocked("Provider proxy route is invalid".to_string()),
    };
    resolve(spec)
}

pub(crate) fn resolve_provider_override(input: ProviderProxyOverrideInput) -> ResolvedProxyRoute {
    resolve_provider_proxy(input.proxy_mode, input.proxy_preset_uuid.as_deref())
}

pub(crate) fn resolve_app_self_proxy() -> ResolvedProxyRoute {
    let Some(snapshot) = snapshot() else {
        return resolve(ProxyRouteSpec::Direct);
    };
    let spec = match snapshot.routing.app_self_proxy_mode {
        AppSelfProxyMode::Direct => ProxyRouteSpec::Direct,
        AppSelfProxyMode::FollowDefault => ProxyRouteSpec::FollowDefault,
        AppSelfProxyMode::Preset => {
            let Some(uuid) = snapshot.routing.app_self_proxy_preset_uuid.as_deref() else {
                return ResolvedProxyRoute::Blocked(
                    "Application proxy route is invalid".to_string(),
                );
            };
            ProxyRouteSpec::Preset(uuid)
        }
    };
    snapshot.resolve(spec)
}

pub(crate) fn get_gateway_client_for_route(
    route: &ResolvedProxyRoute,
    _has_custom_headers: bool,
    target_url: &Url,
    http_protocol: ProviderHttpProtocol,
) -> Result<(Client, ProxyPolicySnapshot), String> {
    let policy = match route {
        ResolvedProxyRoute::Direct => ProxyPolicySnapshot::DIRECT,
        ResolvedProxyRoute::Preset(entry) => {
            let mode = if entry.proxy.bypass.matches(target_url) {
                "direct_bypass"
            } else {
                "explicit"
            };
            let label = format!("{} ({})", entry.view.name, entry.proxy.masked_url);
            ProxyPolicySnapshot {
                mode,
                label: Some(label),
            }
        }
        ResolvedProxyRoute::Blocked(reason) => return Err(reason.clone()),
    };
    let client = match route {
        ResolvedProxyRoute::Direct => DIRECT.no_redirect_for(http_protocol).clone(),
        ResolvedProxyRoute::Preset(entry) => {
            check_bound_preset(entry)?;
            entry.clients.no_redirect_for(http_protocol).clone()
        }
        ResolvedProxyRoute::Blocked(reason) => return Err(reason.clone()),
    };
    Ok((client, policy))
}

pub(crate) fn gateway_pool_client(
    route: &ResolvedProxyRoute,
    _has_custom_headers: bool,
) -> Result<Client, String> {
    let pool = match route {
        ResolvedProxyRoute::Direct => &*DIRECT,
        ResolvedProxyRoute::Preset(entry) => {
            check_bound_preset(entry)?;
            &entry.clients
        }
        ResolvedProxyRoute::Blocked(reason) => return Err(reason.clone()),
    };
    Ok(pool.default.clone())
}

pub(crate) fn gateway_replay_client(
    route: &ResolvedProxyRoute,
    http_protocol: ProviderHttpProtocol,
) -> &Client {
    match route {
        ResolvedProxyRoute::Direct => DIRECT.no_redirect_for(http_protocol),
        ResolvedProxyRoute::Preset(entry) => entry.clients.no_redirect_for(http_protocol),
        ResolvedProxyRoute::Blocked(_) => unreachable!("blocked routes cannot be sent"),
    }
}

pub(crate) fn with_proxy_route(
    builder: ClientBuilder,
    route: &ResolvedProxyRoute,
) -> Result<ClientBuilder, String> {
    match route {
        ResolvedProxyRoute::Direct => Ok(builder.no_proxy()),
        ResolvedProxyRoute::Preset(entry) => {
            check_bound_preset(entry)?;
            Ok(configure_endpoint(builder, Some(&entry.proxy)))
        }
        ResolvedProxyRoute::Blocked(reason) => Err(reason.clone()),
    }
}

fn check_bound_preset(entry: &PresetRuntimeEntry) -> Result<(), String> {
    if let Some(current) = snapshot() {
        if let Some(preset) = current
            .presets
            .get(&entry.view.preset_uuid)
            .filter(|preset| preset.proxy.effective_url == entry.proxy.effective_url)
        {
            if let Some(error) = &preset.view.blocked_self_loop {
                return Err(error.clone());
            }
            return Ok(());
        }
    }
    validate_preset_endpoint_in_context(&entry.proxy.effective_url, &current_self_context())
        .map_err(Into::into)
}

fn configure_endpoint(builder: ClientBuilder, proxy: Option<&ProxyEndpoint>) -> ClientBuilder {
    let mut builder = builder.no_proxy();
    if let Some(proxy) = proxy {
        if proxy.uses_socks5_local_dns {
            builder = builder.dns_resolver2(Ipv4FirstResolver);
        }
        let effective_url = proxy.effective_url.clone();
        let bypass = proxy.bypass.clone();
        builder = builder.proxy(reqwest::Proxy::custom(move |url| {
            (!bypass.matches(url)).then(|| effective_url.clone())
        }));
    }
    builder
}

fn build_endpoint_pool(proxy: Option<&ProxyEndpoint>) -> AppResult<GatewayClientPool> {
    let proxy_has_http_auth = proxy.is_some_and(|proxy| {
        matches!(proxy.effective_url.scheme(), "http" | "https")
            && !proxy.effective_url.username().is_empty()
    });
    let default = configure_endpoint(
        gateway_client_builder().redirect(reqwest::redirect::Policy::custom(move |attempt| {
            let previous = attempt
                .previous()
                .last()
                .expect("redirect has a previous URL");
            if proxy_has_http_auth
                && previous.scheme() == "http"
                && attempt.url().scheme() == "https"
                && previous.host_str() == attempt.url().host_str()
                && previous.port_or_known_default() == attempt.url().port_or_known_default()
            {
                // reqwest strips its forwarding auth only on a host/port change.
                return attempt.stop();
            }
            reqwest::redirect::Policy::limited(10).redirect(attempt)
        })),
        proxy,
    )
    .build()
    .map_err(|_| "INTERNAL_ERROR: failed to build gateway HTTP client")?;
    let no_redirect = configure_endpoint(
        gateway_client_builder().redirect(reqwest::redirect::Policy::none()),
        proxy,
    )
    .build()
    .map_err(|_| "INTERNAL_ERROR: failed to build gateway redirect client")?;
    let http1_no_redirect = configure_endpoint(
        gateway_client_builder()
            .http1_only()
            .redirect(reqwest::redirect::Policy::none()),
        proxy,
    )
    .build()
    .map_err(|_| "INTERNAL_ERROR: failed to build gateway HTTP/1.1 client")?;
    Ok(GatewayClientPool {
        default,
        no_redirect,
        http1_no_redirect,
    })
}

pub(crate) fn apply_updater_proxy(
    builder: reqwest_updater::ClientBuilder,
    route: &ResolvedProxyRoute,
) -> reqwest_updater::ClientBuilder {
    let mut builder = builder.no_proxy();
    let entry = match route {
        ResolvedProxyRoute::Direct => return builder,
        ResolvedProxyRoute::Preset(entry) => entry,
        ResolvedProxyRoute::Blocked(_) => {
            unreachable!("blocked updater routes are rejected before configuring the client")
        }
    };
    if entry.proxy.uses_socks5_local_dns {
        builder = builder.dns_resolver(Ipv4FirstResolver);
    }
    let proxy = entry.proxy.clone();
    builder = builder.proxy(reqwest_updater::Proxy::custom(move |target| {
        (!proxy.bypass.matches(target)).then(|| proxy.effective_url.clone())
    }));
    builder
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::proxy_presets::{ProxyPresetUpsertInput, ProxyRoutingDefaultsInput};

    #[test]
    fn rebind_blocks_the_selected_route_and_keeps_its_database_reference() {
        let _guard = crate::test_support::test_env_lock();
        let temp = tempfile::tempdir().unwrap();
        let db = crate::db::init_for_tests(&temp.path().join("proxy-rebind.db")).unwrap();
        sync_proxy_runtime_on_startup(&db, &AppSettings::default()).unwrap();
        let config = proxy_presets::upsert_preset(
            &db,
            ProxyPresetUpsertInput {
                preset_uuid: None,
                name: "Local test".to_string(),
                proxy_url: "http://[::ffff:127.0.0.1]:38192".to_string(),
                username: String::new(),
                password: None,
                bypass_rules: vec!["localhost".to_string()],
            },
        )
        .unwrap();
        let uuid = config.presets[0].preset_uuid.as_str();
        let explicit = resolve_provider_proxy(ProviderProxyMode::Preset, Some(uuid));
        assert!(matches!(
            resolve_provider_proxy(ProviderProxyMode::FollowDefault, None),
            ResolvedProxyRoute::Direct
        ));
        assert!(matches!(
            resolve_app_self_proxy(),
            ResolvedProxyRoute::Direct
        ));
        proxy_presets::set_routing_defaults(
            &db,
            ProxyRoutingDefaultsInput {
                default_upstream_proxy_uuid: Some(uuid.to_string()),
                app_self_proxy_mode: AppSelfProxyMode::FollowDefault,
                app_self_proxy_preset_uuid: None,
            },
        )
        .unwrap();
        assert!(resolve_app_self_proxy() == explicit);
        assert!(matches!(
            resolve_provider_proxy(ProviderProxyMode::Direct, None),
            ResolvedProxyRoute::Direct
        ));
        let (_, bypass) = get_gateway_client_for_route(
            &explicit,
            false,
            &Url::parse("http://localhost/").unwrap(),
            ProviderHttpProtocol::Auto,
        )
        .unwrap();
        assert_eq!(bypass.mode, "direct_bypass");

        super::super::rebind_proxy_runtime(&db, 38192, "127.0.0.1", "localhost").unwrap();
        let route = resolve_provider_proxy(ProviderProxyMode::FollowDefault, None);
        let error = gateway_pool_client(&route, false).unwrap_err();
        assert!(error.contains("self-loop"));
        assert!(gateway_pool_client(&explicit, false).is_err());
        assert!(runtime_proxy_config().unwrap().presets[0]
            .blocked_self_loop
            .is_some());
        let conn = db.open_connection().unwrap();
        let stored = proxy_presets::load_proxy_config(&conn).unwrap();
        assert_eq!(
            stored.routing.default_upstream_proxy_uuid.as_deref(),
            Some(uuid)
        );
        assert_eq!(stored.presets.len(), 1);
        drop(conn);
        super::super::rebind_proxy_runtime(&db, 37123, "127.0.0.1", "localhost").unwrap();
        assert!(resolve_app_self_proxy() == explicit);
        super::super::set_test_default_proxy(None).unwrap();
    }
}
