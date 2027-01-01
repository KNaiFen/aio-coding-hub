//! Gateway target validation, shared HTTP pools, and proxy diagnostics.

use crate::gateway::listen;
use crate::settings::{self, AppSettings, GatewayListenMode};
use if_addrs::get_if_addrs;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{Client, ClientBuilder, StatusCode, Url};
use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::error::Error as StdError;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};

mod proxy_runtime;
pub(crate) use proxy_runtime::{
    apply_updater_proxy, build_proxy_snapshot, gateway_pool_client, gateway_replay_client,
    get_gateway_client_for_route, lock_proxy_writes, proxy_migration_warning,
    publish_proxy_snapshot, resolve_app_self_proxy, resolve_provider_override,
    resolve_provider_proxy, runtime_proxy_config, sync_proxy_runtime_on_startup, with_proxy_route,
    ProxyRouteFingerprint, ResolvedProxyRoute,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ProxyPolicySnapshot {
    pub(crate) mode: &'static str,
    pub(crate) label: Option<String>,
}

impl ProxyPolicySnapshot {
    pub(crate) const DIRECT: Self = Self {
        mode: "direct",
        label: None,
    };
}

/// Current gateway self-loop context.
static GATEWAY_SELF_CONTEXT: OnceLock<RwLock<GatewaySelfCheckContext>> = OnceLock::new();

/// Short-lived DNS results used only by the gateway self-loop guard.
static GATEWAY_TARGET_RESOLUTION_CACHE: OnceLock<
    RwLock<BTreeMap<String, GatewayTargetResolutionCacheEntry>>,
> = OnceLock::new();

/// Default connection timeout for upstream requests.
const UPSTREAM_CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const PROXY_TEST_TIMEOUT: Duration = Duration::from_secs(8);
const PROXY_TEST_URL: &str = "https://ifconfig.me/";
const PROXY_EXIT_IP_URL: &str = "https://ifconfig.me/ip";
const PROXY_EXIT_IP_RESPONSE_BODY_LIMIT: usize = 4 * 1024;
const GATEWAY_TARGET_RESOLUTION_TIMEOUT: Duration = Duration::from_millis(750);
const GATEWAY_TARGET_POSITIVE_CACHE_TTL: Duration = Duration::from_secs(30);
const GATEWAY_TARGET_NEGATIVE_CACHE_TTL: Duration = Duration::from_secs(5);
const GATEWAY_TARGET_RESOLUTION_CACHE_LIMIT: usize = 128;

#[cfg(test)]
static TEST_PROXY_TEST_URL_OVERRIDE: OnceLock<RwLock<Option<String>>> = OnceLock::new();
#[cfg(test)]
static TEST_PROXY_EXIT_IP_URL_OVERRIDE: OnceLock<RwLock<Option<String>>> = OnceLock::new();

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct GatewaySelfCheckContext {
    gateway_port: u16,
    hosts: BTreeSet<String>,
}

#[derive(Clone)]
struct GatewayTargetResolutionCacheEntry {
    context: GatewaySelfCheckContext,
    checked_at: Instant,
    resolves_to_gateway: bool,
}

#[derive(Clone, Default)]
struct Ipv4FirstResolver;

impl Resolve for Ipv4FirstResolver {
    fn resolve(&self, name: Name) -> Resolving {
        resolve_ipv4_first(name.as_str().to_string())
    }
}

impl reqwest_updater::dns::Resolve for Ipv4FirstResolver {
    fn resolve(&self, name: reqwest_updater::dns::Name) -> reqwest_updater::dns::Resolving {
        resolve_ipv4_first(name.as_str().to_string())
    }
}

fn resolve_ipv4_first(host: String) -> Resolving {
    Box::pin(async move {
        let mut addrs: Vec<SocketAddr> =
            tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
        sort_socket_addrs_ipv4_first(&mut addrs);
        let addrs: Addrs = Box::new(addrs.into_iter());
        Ok(addrs)
    })
}

fn sort_socket_addrs_ipv4_first(addrs: &mut [SocketAddr]) {
    addrs.sort_by_key(|addr| if addr.is_ipv4() { 0 } else { 1 });
}

pub(crate) fn runtime_self_check_context(
    port: u16,
    bind_host: &str,
    base_host: &str,
) -> GatewaySelfCheckContext {
    build_self_check_context(port, &[bind_host.to_string(), base_host.to_string()])
}

#[cfg(test)]
pub(crate) fn sync_runtime_context(port: u16, bind_host: &str, base_host: &str) {
    set_gateway_self_context(runtime_self_check_context(port, bind_host, base_host));
}

pub(crate) fn rebind_proxy_runtime(
    db: &crate::db::Db,
    port: u16,
    bind_host: &str,
    base_host: &str,
) -> crate::shared::error::AppResult<()> {
    let _write = lock_proxy_writes();
    let context = runtime_self_check_context(port, bind_host, base_host);
    let conn = db.open_connection()?;
    let config = crate::domain::proxy_presets::load_proxy_config(&conn)?;
    let snapshot = proxy_runtime::build_proxy_snapshot_for_context(
        config,
        proxy_migration_warning(),
        &context,
    )?;
    set_gateway_self_context(context);
    publish_proxy_snapshot(snapshot);
    Ok(())
}

pub(crate) fn self_check_context_from_settings(
    settings: &AppSettings,
) -> crate::shared::error::AppResult<GatewaySelfCheckContext> {
    let preferred_port = settings
        .preferred_port
        .max(settings::DEFAULT_GATEWAY_PORT)
        .max(1024);

    let (bind_host, fixed_port) = match settings.gateway_listen_mode {
        GatewayListenMode::Localhost => ("127.0.0.1".to_string(), None),
        GatewayListenMode::Lan => ("0.0.0.0".to_string(), None),
        GatewayListenMode::Custom => {
            let parsed =
                listen::parse_custom_listen_address(&settings.gateway_custom_listen_address)?;
            (parsed.host, parsed.port)
        }
    };

    let port = fixed_port.unwrap_or(preferred_port);
    let base_host = match settings.gateway_listen_mode {
        GatewayListenMode::Lan => "127.0.0.1".to_string(),
        GatewayListenMode::Custom if listen::is_wildcard_host(&bind_host) => {
            "127.0.0.1".to_string()
        }
        _ => bind_host.clone(),
    };

    Ok(build_self_check_context(port, &[bind_host, base_host]))
}

pub(crate) fn validate_proxy_with_context(
    proxy_url: Option<&str>,
    context: &GatewaySelfCheckContext,
) -> Result<(), String> {
    let effective_url = proxy_url.filter(|s| !s.trim().is_empty());

    if let Some(url) = effective_url {
        if proxy_points_to_gateway_with_context(url, context) {
            return Err("Proxy URL points to the gateway itself (self-loop detected)".to_string());
        }
        validate_proxy_url(url)?;
    }

    Ok(())
}

pub(crate) async fn test_proxy_with_context(
    proxy_url: Option<&str>,
    context: &GatewaySelfCheckContext,
) -> Result<(), String> {
    let effective_url = proxy_url
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Proxy URL cannot be empty".to_string())?;

    validate_proxy_with_context(Some(effective_url), context)?;

    let client = build_client(Some(effective_url))?;
    let test_url = proxy_test_url();
    let response = client
        .get(&test_url)
        .timeout(PROXY_TEST_TIMEOUT)
        .send()
        .await;
    let response = match response {
        Ok(response) => response,
        Err(err) => {
            return Err(format_proxy_request_error(
                "Proxy connectivity test failed",
                effective_url,
                &test_url,
                &err,
            )
            .await)
        }
    };

    if response.status() == StatusCode::PROXY_AUTHENTICATION_REQUIRED {
        return Err(format!(
            "Proxy authentication failed for '{}': HTTP 407",
            mask_url(effective_url)
        ));
    }

    tracing::info!(
        status = %response.status(),
        proxy = %mask_url(effective_url),
        "proxy connectivity test completed"
    );

    Ok(())
}

pub(crate) async fn detect_proxy_exit_ip_with_context(
    proxy_url: Option<&str>,
    context: &GatewaySelfCheckContext,
) -> Result<String, String> {
    let effective_url = proxy_url
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Proxy URL cannot be empty".to_string())?;

    validate_proxy_with_context(Some(effective_url), context)?;

    let client = build_client(Some(effective_url))?;
    let detect_url = proxy_exit_ip_url();
    let response = client
        .get(&detect_url)
        .timeout(PROXY_TEST_TIMEOUT)
        .send()
        .await;
    let response = match response {
        Ok(response) => response,
        Err(err) => {
            return Err(format_proxy_request_error(
                "Proxy exit IP detection failed",
                effective_url,
                &detect_url,
                &err,
            )
            .await)
        }
    };

    if response.status() == StatusCode::PROXY_AUTHENTICATION_REQUIRED {
        return Err(format!(
            "Proxy authentication failed for '{}': HTTP 407",
            mask_url(effective_url)
        ));
    }

    if !response.status().is_success() {
        return Err(format!(
            "Proxy exit IP detection failed for '{}': HTTP {}",
            mask_url(effective_url),
            response.status()
        ));
    }

    let body = read_limited_probe_body(response, PROXY_EXIT_IP_RESPONSE_BODY_LIMIT)
        .await
        .map_err(|err| {
            format!(
                "Proxy exit IP detection failed for '{}': failed to read probe response: {}",
                mask_url(effective_url),
                err
            )
        })?;

    parse_exit_ip_response(&body.text).ok_or_else(|| {
        format!(
            "Proxy exit IP detection failed for '{}': probe response is not a valid IP address ({})",
            mask_url(effective_url),
            summarize_probe_body(&body)
        )
    })
}

struct LimitedProbeBody {
    text: String,
    truncated: bool,
    limit: usize,
}

fn append_limited_probe_body_chunk(bytes: &mut Vec<u8>, chunk: &[u8], limit: usize) -> bool {
    let remaining = limit.saturating_sub(bytes.len());
    if remaining == 0 {
        return !chunk.is_empty();
    }

    let keep = chunk.len().min(remaining);
    bytes.extend_from_slice(&chunk[..keep]);
    keep < chunk.len()
}

async fn read_limited_probe_body(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<LimitedProbeBody, String> {
    let content_length = response.content_length();
    let mut truncated = content_length.is_some_and(|len| len > limit as u64);
    let capacity = content_length
        .and_then(|len| usize::try_from(len).ok())
        .unwrap_or_default()
        .min(limit);
    let mut bytes = Vec::with_capacity(capacity);

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| format_error_chain(&err))?
    {
        if append_limited_probe_body_chunk(&mut bytes, chunk.as_ref(), limit) {
            truncated = true;
            break;
        }
        if bytes.len() >= limit && content_length != Some(limit as u64) {
            truncated = true;
            break;
        }
    }

    Ok(LimitedProbeBody {
        text: String::from_utf8_lossy(&bytes).to_string(),
        truncated,
        limit,
    })
}

fn format_error_chain(err: &(dyn StdError + 'static)) -> String {
    let mut parts = vec![err.to_string()];
    let mut current = err.source();

    while let Some(source) = current {
        parts.push(source.to_string());
        current = source.source();
    }

    parts.join(" | caused by: ")
}

fn proxy_uses_socks5_local_dns(proxy_url: &str) -> bool {
    Url::parse(proxy_url)
        .ok()
        .is_some_and(|parsed| parsed.scheme() == "socks5")
}

fn proxy_test_url() -> String {
    #[cfg(test)]
    if let Some(lock) = TEST_PROXY_TEST_URL_OVERRIDE.get() {
        if let Ok(url) = lock.read() {
            if let Some(override_url) = url.clone() {
                return override_url;
            }
        }
    }

    PROXY_TEST_URL.to_string()
}

fn proxy_exit_ip_url() -> String {
    #[cfg(test)]
    if let Some(lock) = TEST_PROXY_EXIT_IP_URL_OVERRIDE.get() {
        if let Ok(url) = lock.read() {
            if let Some(override_url) = url.clone() {
                return override_url;
            }
        }
    }

    PROXY_EXIT_IP_URL.to_string()
}

#[cfg(test)]
fn set_proxy_test_url_for_tests(url: Option<&str>) {
    let lock = TEST_PROXY_TEST_URL_OVERRIDE.get_or_init(|| RwLock::new(None));
    let mut current = lock.write().expect("proxy test url override lock");
    *current = url.map(str::to_string);
}

#[cfg(test)]
fn set_proxy_exit_ip_url_for_tests(url: Option<&str>) {
    let lock = TEST_PROXY_EXIT_IP_URL_OVERRIDE.get_or_init(|| RwLock::new(None));
    let mut current = lock.write().expect("proxy exit ip url override lock");
    *current = url.map(str::to_string);
}

fn proxy_test_url_has_hostname(test_url: &str) -> bool {
    Url::parse(test_url)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_string))
        .and_then(|host| normalize_host_token(&host))
        .is_some_and(|host| host.parse::<IpAddr>().is_err())
}

fn to_socks5h_url(proxy_url: &str) -> Option<String> {
    let mut parsed = Url::parse(proxy_url).ok()?;
    if parsed.scheme() != "socks5" {
        return None;
    }
    parsed.set_scheme("socks5h").ok()?;
    Some(parsed.to_string())
}

async fn probe_socks5h_fallback(proxy_url: &str, test_url: &str) -> bool {
    let Some(fallback_proxy_url) = to_socks5h_url(proxy_url) else {
        return false;
    };

    let Ok(client) = build_client(Some(&fallback_proxy_url)) else {
        return false;
    };

    client
        .get(test_url)
        .timeout(PROXY_TEST_TIMEOUT)
        .send()
        .await
        .is_ok()
}

fn is_socks5_handshake_eof(err: &reqwest::Error) -> bool {
    format_error_chain(err).contains("SOCKS error: io error during SOCKS handshake")
}

fn build_socks5_local_dns_hint(test_url: &str) -> String {
    format!(
        "Local-DNS SOCKS5 handshake failed for hostname test target '{}'. This proxy works with proxy-side DNS on the current reqwest stack. Switch the proxy scheme to socks5h://.",
        test_url
    )
}

fn default_proxy_request_error(operation: &str, proxy_url: &str, err: &reqwest::Error) -> String {
    let reason = if format_error_chain(err)
        .to_ascii_lowercase()
        .contains("proxy authentication required")
    {
        "HTTP 407: proxy authentication required"
    } else if err.is_timeout() {
        "request timed out"
    } else if err.is_connect() {
        "connection failed"
    } else {
        "request failed"
    };
    format!("{} for '{}': {}", operation, mask_url(proxy_url), reason)
}

async fn format_proxy_request_error(
    operation: &str,
    proxy_url: &str,
    test_url: &str,
    err: &reqwest::Error,
) -> String {
    if proxy_uses_socks5_local_dns(proxy_url)
        && proxy_test_url_has_hostname(test_url)
        && is_socks5_handshake_eof(err)
        && probe_socks5h_fallback(proxy_url, test_url).await
    {
        return format!(
            "{} {}",
            default_proxy_request_error(operation, proxy_url, err),
            build_socks5_local_dns_hint(test_url)
        );
    }

    default_proxy_request_error(operation, proxy_url, err)
}

fn parse_exit_ip_response(body: &str) -> Option<String> {
    let candidate = body.trim();
    if candidate.parse::<IpAddr>().is_ok() {
        Some(candidate.to_string())
    } else {
        None
    }
}

fn summarize_probe_body(body: &LimitedProbeBody) -> String {
    if body.truncated {
        format!("truncated after {} bytes", body.limit)
    } else {
        format!("{} bytes read", body.text.len())
    }
}

/// Validate proxy URL format without building a client.
fn validate_proxy_url(url: &str) -> Result<(), String> {
    let parsed =
        Url::parse(url).map_err(|e| format!("Invalid proxy URL '{}': {}", mask_url(url), e))?;

    let scheme = parsed.scheme();
    if !["http", "https", "socks5", "socks5h"].contains(&scheme) {
        return Err(format!(
            "Invalid proxy scheme '{}' in URL '{}'. Supported: http, https, socks5, socks5h",
            scheme,
            mask_url(url)
        ));
    }

    Ok(())
}

fn set_gateway_self_context(context: GatewaySelfCheckContext) {
    if let Some(lock) = GATEWAY_SELF_CONTEXT.get() {
        let mut current = lock.write().unwrap_or_else(|poisoned| {
            tracing::warn!("[HttpClient] Recovered poisoned self-context lock");
            poisoned.into_inner()
        });
        *current = context;
    } else {
        let _ = GATEWAY_SELF_CONTEXT.set(RwLock::new(context));
    }

    clear_gateway_target_resolution_cache();
}

pub(crate) fn current_self_context() -> GatewaySelfCheckContext {
    GATEWAY_SELF_CONTEXT
        .get()
        .and_then(|lock| lock.read().ok())
        .map(|ctx| ctx.clone())
        .unwrap_or_else(default_self_check_context)
}

#[cfg(test)]
pub(crate) fn set_test_default_proxy(
    proxy_url: Option<&str>,
) -> crate::shared::error::AppResult<()> {
    use crate::domain::proxy_presets::{legacy_proxy_config, StoredProxyConfig};
    let _write = lock_proxy_writes();
    let settings = AppSettings {
        upstream_proxy_enabled: proxy_url.is_some(),
        upstream_proxy_url: proxy_url.unwrap_or_default().to_string(),
        ..AppSettings::default()
    };
    let (preset, routing, warning) = legacy_proxy_config(&settings, &current_self_context());
    if let Some(warning) = warning {
        return Err(warning.into());
    }
    let config = StoredProxyConfig {
        presets: preset.into_iter().collect(),
        routing,
        legacy_migrated: true,
    };
    publish_proxy_snapshot(build_proxy_snapshot(config, None)?);
    Ok(())
}

fn gateway_target_resolution_cache(
) -> &'static RwLock<BTreeMap<String, GatewayTargetResolutionCacheEntry>> {
    GATEWAY_TARGET_RESOLUTION_CACHE.get_or_init(|| RwLock::new(BTreeMap::new()))
}

fn clear_gateway_target_resolution_cache() {
    if let Some(cache) = GATEWAY_TARGET_RESOLUTION_CACHE.get() {
        cache
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clear();
    }
}

fn gateway_target_resolution_cache_ttl(resolves_to_gateway: bool) -> Duration {
    if resolves_to_gateway {
        GATEWAY_TARGET_POSITIVE_CACHE_TTL
    } else {
        GATEWAY_TARGET_NEGATIVE_CACHE_TTL
    }
}

fn cached_gateway_target_resolution(host: &str, context: &GatewaySelfCheckContext) -> Option<bool> {
    let cache = gateway_target_resolution_cache()
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    cache.get(host).and_then(|entry| {
        let ttl = gateway_target_resolution_cache_ttl(entry.resolves_to_gateway);
        (entry.context.eq(context) && entry.checked_at.elapsed() <= ttl)
            .then_some(entry.resolves_to_gateway)
    })
}

fn cache_gateway_target_resolution(
    host: String,
    context: &GatewaySelfCheckContext,
    resolves_to_gateway: bool,
) {
    let mut cache = gateway_target_resolution_cache()
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    cache.retain(|_, entry| {
        entry.checked_at.elapsed() <= gateway_target_resolution_cache_ttl(entry.resolves_to_gateway)
    });
    if cache.len() >= GATEWAY_TARGET_RESOLUTION_CACHE_LIMIT && !cache.contains_key(&host) {
        if let Some(first_key) = cache.keys().next().cloned() {
            cache.remove(&first_key);
        }
    }
    cache.insert(
        host,
        GatewayTargetResolutionCacheEntry {
            context: context.clone(),
            checked_at: Instant::now(),
            resolves_to_gateway,
        },
    );
}

fn default_self_check_context() -> GatewaySelfCheckContext {
    build_self_check_context(
        settings::DEFAULT_GATEWAY_PORT,
        &["127.0.0.1".to_string(), "localhost".to_string()],
    )
}

fn build_self_check_context(port: u16, configured_hosts: &[String]) -> GatewaySelfCheckContext {
    let local_hosts = collect_local_host_tokens();
    let mut hosts = BTreeSet::new();

    for host in configured_hosts {
        extend_self_hosts(&mut hosts, host, &local_hosts);
    }

    if hosts.is_empty() {
        hosts.extend(local_hosts.loopback.iter().cloned());
    }

    GatewaySelfCheckContext {
        gateway_port: port,
        hosts,
    }
}

#[derive(Default)]
struct LocalHostTokens {
    all: BTreeSet<String>,
    loopback: BTreeSet<String>,
}

fn collect_local_host_tokens() -> LocalHostTokens {
    let mut tokens = LocalHostTokens::default();

    for host in ["localhost", "127.0.0.1", "::1"] {
        if let Some(token) = normalize_host_token(host) {
            tokens.all.insert(token.clone());
            tokens.loopback.insert(token);
        }
    }

    if let Ok(ifaces) = get_if_addrs() {
        for iface in ifaces {
            if let Some(token) = normalize_host_token(&iface.ip().to_string()) {
                let is_loopback = iface.ip().is_loopback();
                tokens.all.insert(token.clone());
                if is_loopback {
                    tokens.loopback.insert(token);
                }
            }
        }
    }

    if let Ok(value) = hostname::get() {
        if let Some(hostname) = value.to_str().and_then(normalize_host_token) {
            tokens.all.insert(hostname);
        }
    }

    for key in ["HOSTNAME", "COMPUTERNAME"] {
        if let Ok(value) = env::var(key) {
            if let Some(token) = normalize_host_token(&value) {
                tokens.all.insert(token);
            }
        }
    }

    tokens
}

fn extend_self_hosts(targets: &mut BTreeSet<String>, host: &str, local_hosts: &LocalHostTokens) {
    let Some(normalized) = normalize_host_token(host) else {
        return;
    };

    if matches!(normalized.as_str(), "0.0.0.0" | "::") {
        targets.extend(local_hosts.all.iter().cloned());
        return;
    }

    targets.extend(resolve_host_tokens(&normalized, local_hosts));
}

fn resolve_host_tokens(host: &str, local_hosts: &LocalHostTokens) -> BTreeSet<String> {
    let mut resolved = BTreeSet::new();

    if let Some(token) = normalize_host_token(host) {
        resolved.insert(token.clone());
        if local_hosts.loopback.contains(&token) {
            resolved.extend(local_hosts.loopback.iter().cloned());
        }
    }

    if let Ok(ip) = host.parse::<IpAddr>() {
        if let Some(token) = normalize_host_token(&ip.to_string()) {
            resolved.insert(token);
        }
        return resolved;
    }

    if let Ok(addrs) = (host, 0u16).to_socket_addrs() {
        for addr in addrs {
            if let Some(token) = normalize_host_token(&addr.ip().to_string()) {
                if local_hosts.all.contains(&token) {
                    resolved.insert(token);
                }
            }
        }
    }

    resolved
}

fn normalize_host_token(host: &str) -> Option<String> {
    let trimmed = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.');
    if trimmed.is_empty() {
        return None;
    }

    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        if let IpAddr::V6(value) = ip {
            if let Some(mapped) = value.to_ipv4_mapped() {
                return Some(mapped.to_string());
            }
        }
        return Some(ip.to_string());
    }

    Some(trimmed.to_ascii_lowercase())
}

pub(crate) fn validate_preset_endpoint(url: &Url) -> crate::shared::error::AppResult<()> {
    validate_preset_endpoint_in_context(url, &current_self_context())
}

pub(crate) fn validate_preset_endpoint_in_context(
    url: &Url,
    context: &GatewaySelfCheckContext,
) -> crate::shared::error::AppResult<()> {
    if url.port_or_known_default() != Some(context.gateway_port) {
        return Ok(());
    }
    let host = url
        .host_str()
        .and_then(normalize_host_token)
        .expect("validated proxy address has a host");
    let mut all_hosts = collect_local_host_tokens().all;
    all_hosts.extend(context.hosts.iter().cloned());
    let is_loopback = |host: &str| {
        host.parse::<IpAddr>()
            .is_ok_and(|address| address.is_loopback() || address.is_unspecified())
    };
    let self_loop = if all_hosts.contains(&host) || is_loopback(&host) {
        true
    } else if host.parse::<IpAddr>().is_ok() {
        false
    } else {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let addrs = (host.as_str(), 0u16).to_socket_addrs();
            let _ = sender.send(addrs.map(|addresses| {
                addresses
                    .filter_map(|address| normalize_host_token(&address.ip().to_string()))
                    .any(|address| all_hosts.contains(&address) || is_loopback(&address))
            }));
        });
        match receiver.recv_timeout(GATEWAY_TARGET_RESOLUTION_TIMEOUT) {
            Ok(Ok(value)) => value,
            Ok(Err(_)) | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                return Err("SEC_INVALID_INPUT: unable to check whether the proxy on the gateway port resolves to this machine".into());
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return Err("INTERNAL_ERROR: proxy address lookup stopped unexpectedly".into());
            }
        }
    };
    if self_loop {
        return Err(
            "SEC_INVALID_INPUT: proxy address points to the gateway itself (self-loop detected)"
                .into(),
        );
    }
    Ok(())
}

/// Build HTTP client with optional proxy.
fn build_client(proxy_url: Option<&str>) -> Result<Client, String> {
    let mut builder = gateway_client_builder().no_proxy();
    if let Some(proxy_url) = proxy_url {
        validate_proxy_url(proxy_url)?;
        if proxy_uses_socks5_local_dns(proxy_url) {
            builder = builder.dns_resolver2(Ipv4FirstResolver);
        }
        builder = builder.proxy(reqwest::Proxy::all(proxy_url).map_err(|_| "Invalid proxy URL")?);
    }
    builder
        .build()
        .map_err(|_| "Failed to build proxy diagnostic HTTP client".to_string())
}

fn gateway_client_builder() -> ClientBuilder {
    Client::builder()
        .no_proxy()
        .user_agent(format!(
            "aio-coding-hub-gateway/{}",
            env!("CARGO_PKG_VERSION")
        ))
        .connect_timeout(UPSTREAM_CONNECT_TIMEOUT)
        .pool_max_idle_per_host(10)
        .tcp_keepalive(Duration::from_secs(60))
}

fn safe_proxy_label(raw: &str) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    let host = url.host_str()?;
    Some(match url.port() {
        Some(port) => format!("{}://{host}:{port}", url.scheme()),
        None => format!("{}://{host}", url.scheme()),
    })
}

pub(crate) async fn validate_gateway_target(url: &Url) -> Result<(), String> {
    let context = current_self_context();
    if url_points_to_gateway_with_context(url, &context)
        || url_resolves_to_gateway_with_context(url, &context).await
    {
        return Err("Provider URL points to the gateway itself (self-loop detected)".to_string());
    }

    Ok(())
}

fn url_points_to_gateway_with_context(url: &Url, context: &GatewaySelfCheckContext) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };

    let Some(normalized) = normalize_host_token(host) else {
        return false;
    };

    url.port_or_known_default() == Some(context.gateway_port) && context.hosts.contains(&normalized)
}

async fn url_resolves_to_gateway_with_context(
    url: &Url,
    context: &GatewaySelfCheckContext,
) -> bool {
    if url.port_or_known_default() != Some(context.gateway_port) {
        return false;
    }

    let Some(host) = url.host_str() else {
        return false;
    };

    let Some(normalized) = normalize_host_token(host) else {
        return false;
    };
    if normalized.parse::<IpAddr>().is_ok() {
        return false;
    }
    if let Some(cached) = cached_gateway_target_resolution(&normalized, context) {
        return cached;
    }

    let resolves_to_gateway = match tokio::time::timeout(
        GATEWAY_TARGET_RESOLUTION_TIMEOUT,
        tokio::net::lookup_host((normalized.as_str(), 0u16)),
    )
    .await
    {
        Ok(Ok(mut addrs)) => addrs.any(|addr| {
            normalize_host_token(&addr.ip().to_string())
                .is_some_and(|resolved| context.hosts.contains(&resolved))
        }),
        Ok(Err(_)) | Err(_) => false,
    };
    cache_gateway_target_resolution(normalized, context, resolves_to_gateway);
    resolves_to_gateway
}

fn proxy_points_to_gateway_with_context(value: &str, context: &GatewaySelfCheckContext) -> bool {
    if let Ok(parsed) = Url::parse(value) {
        return url_points_to_gateway_with_context(&parsed, context);
    }

    let with_scheme = format!("http://{value}");
    if let Ok(parsed) = Url::parse(&with_scheme) {
        return url_points_to_gateway_with_context(&parsed, context);
    }

    false
}

/// Mask sensitive information in URL (for logging).
pub fn mask_url(url: &str) -> String {
    safe_proxy_label(url).unwrap_or_else(|| "<invalid URL>".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener, TcpStream};
    use std::sync::{mpsc, MutexGuard};
    use std::thread;

    struct ProxyTestUrlGuard<'a> {
        _guard: MutexGuard<'a, ()>,
    }

    impl Drop for ProxyTestUrlGuard<'_> {
        fn drop(&mut self) {
            set_proxy_test_url_for_tests(None);
            set_proxy_exit_ip_url_for_tests(None);
        }
    }

    fn use_http_proxy_test_url() -> ProxyTestUrlGuard<'static> {
        let guard = crate::test_support::test_env_lock();
        set_proxy_test_url_for_tests(Some("http://example.com/"));
        ProxyTestUrlGuard { _guard: guard }
    }

    fn use_http_proxy_exit_ip_test_url() -> ProxyTestUrlGuard<'static> {
        let guard = crate::test_support::test_env_lock();
        set_proxy_exit_ip_url_for_tests(Some("http://ifconfig.me/ip"));
        ProxyTestUrlGuard { _guard: guard }
    }

    fn spawn_http_proxy_server_with_response(
        response: Vec<u8>,
    ) -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind proxy listener");
        let addr = listener.local_addr().expect("proxy listener addr");
        let (tx, rx) = mpsc::channel();

        thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept proxy request");
            let request = read_request_headers(&stream);
            tx.send(request).expect("send proxy request");
            stream.write_all(&response).expect("write proxy response");
        });

        (format!("http://127.0.0.1:{}", addr.port()), rx)
    }

    fn spawn_http_proxy_server() -> (String, mpsc::Receiver<String>) {
        spawn_http_proxy_server_with_response(
            b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
        )
    }

    fn spawn_http_origin_server() -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind origin listener");
        let addr = listener.local_addr().expect("origin listener addr");
        let (tx, rx) = mpsc::channel();

        thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept origin request");
            let request = read_request_headers(&stream);
            tx.send(request).expect("send origin request");
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
                .expect("write origin response");
        });

        (format!("http://127.0.0.1:{}/", addr.port()), rx)
    }

    fn read_request_headers(stream: &TcpStream) -> String {
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut stream = BufReader::new(stream);
        let mut request = String::new();
        while !request.ends_with("\r\n\r\n") {
            let size = stream
                .read_line(&mut request)
                .expect("read complete request headers");
            assert!(size != 0 && request.len() <= 16 * 1024);
        }
        request
    }

    #[test]
    fn test_mask_url() {
        assert_eq!(mask_url("http://127.0.0.1:7890"), "http://127.0.0.1:7890");
        assert_eq!(
            mask_url("http://user:pass@127.0.0.1:7890"),
            "http://127.0.0.1:7890"
        );
        assert_eq!(
            mask_url("socks5://admin:secret@proxy.example.com:1080"),
            "socks5://proxy.example.com:1080"
        );
        assert_eq!(
            mask_url("http://proxy.example.com"),
            "http://proxy.example.com"
        );
        assert_eq!(
            mask_url("https://user:pass@proxy.example.com"),
            "https://proxy.example.com"
        );
    }

    #[test]
    fn test_sort_socket_addrs_ipv4_first_prefers_ipv4_entries() {
        let mut addrs = vec![
            SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), 443),
            SocketAddr::new(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), 443),
        ];

        sort_socket_addrs_ipv4_first(&mut addrs);

        assert!(addrs[0].is_ipv4());
        assert!(addrs[1].is_ipv6());
    }

    #[test]
    fn test_build_client_direct() {
        let result = build_client(None);
        assert!(result.is_ok());
    }

    #[test]
    fn test_build_client_with_http_proxy() {
        let result = build_client(Some("http://127.0.0.1:7890"));
        assert!(result.is_ok());
    }

    #[test]
    fn test_build_client_with_https_proxy() {
        let result = build_client(Some("https://127.0.0.1:8443"));
        assert!(result.is_ok());
    }

    #[test]
    fn test_build_client_with_socks5_proxy() {
        let result = build_client(Some("socks5://127.0.0.1:1080"));
        assert!(result.is_ok());
    }

    #[test]
    fn test_build_client_with_socks5h_proxy() {
        let result = build_client(Some("socks5h://127.0.0.1:1080"));
        assert!(result.is_ok());
    }

    #[test]
    fn test_build_client_invalid_scheme() {
        let result = build_client(Some("invalid-scheme://127.0.0.1:7890"));
        assert!(result.is_err(), "Should reject invalid proxy scheme");
    }

    #[test]
    fn test_proxy_points_to_gateway_loopback_and_custom_hosts() {
        let wildcard_context =
            build_self_check_context(37123, &["0.0.0.0".to_string(), "127.0.0.1".to_string()]);
        let custom_context = build_self_check_context(
            37123,
            &["192.168.1.10".to_string(), "devbox.internal".to_string()],
        );
        let http_context =
            build_self_check_context(80, &["127.0.0.1".to_string(), "localhost".to_string()]);
        let https_context =
            build_self_check_context(443, &["127.0.0.1".to_string(), "localhost".to_string()]);

        assert!(proxy_points_to_gateway_with_context(
            "http://127.0.0.1:37123",
            &wildcard_context
        ));
        assert!(proxy_points_to_gateway_with_context(
            "socks5://localhost:37123",
            &wildcard_context
        ));
        assert!(proxy_points_to_gateway_with_context(
            "http://192.168.1.10:37123",
            &custom_context
        ));
        assert!(proxy_points_to_gateway_with_context(
            "https://devbox.internal:37123",
            &custom_context
        ));
        assert!(proxy_points_to_gateway_with_context(
            "http://localhost/v1",
            &http_context
        ));
        assert!(proxy_points_to_gateway_with_context(
            "https://localhost/v1",
            &https_context
        ));

        assert!(!proxy_points_to_gateway_with_context(
            "http://127.0.0.1:7890",
            &wildcard_context
        ));
        assert!(!proxy_points_to_gateway_with_context(
            "socks5://localhost:1080",
            &wildcard_context
        ));
    }

    #[test]
    fn test_custom_hostname_expands_to_local_interface_tokens() {
        let local_hosts = LocalHostTokens {
            all: BTreeSet::from(["127.0.0.1".to_string(), "::1".to_string()]),
            loopback: BTreeSet::from(["127.0.0.1".to_string(), "::1".to_string()]),
        };
        let mut targets = BTreeSet::new();

        extend_self_hosts(&mut targets, "localhost", &local_hosts);

        assert!(targets.contains("localhost"));
        assert!(targets.contains("127.0.0.1") || targets.contains("::1"));
    }

    #[test]
    fn test_gateway_target_detection_uses_full_url_and_runtime_hosts() {
        let loopback_context =
            build_self_check_context(37123, &["127.0.0.1".to_string(), "localhost".to_string()]);
        let custom_context = build_self_check_context(
            37123,
            &["192.168.1.10".to_string(), "devbox.internal".to_string()],
        );
        let ipv6_context = build_self_check_context(37123, &["::1".to_string()]);

        for value in [
            "http://127.0.0.1:37123/v1/messages",
            "http://LOCALHOST:37123/v1/responses?stream=true",
        ] {
            let url = Url::parse(value).unwrap();
            assert!(url_points_to_gateway_with_context(&url, &loopback_context));
        }

        for value in [
            "http://192.168.1.10:37123/v1",
            "https://DEVBOX.INTERNAL:37123/v1",
        ] {
            let url = Url::parse(value).unwrap();
            assert!(url_points_to_gateway_with_context(&url, &custom_context));
        }

        let ipv6_url = Url::parse("http://[::1]:37123/v1").unwrap();
        assert!(url_points_to_gateway_with_context(&ipv6_url, &ipv6_context));

        let different_port = Url::parse("http://localhost:37124/v1").unwrap();
        let external_host = Url::parse("https://api.example.com:37123/v1").unwrap();
        assert!(!url_points_to_gateway_with_context(
            &different_port,
            &loopback_context
        ));
        assert!(!url_points_to_gateway_with_context(
            &external_host,
            &loopback_context
        ));
    }

    #[test]
    fn test_gateway_target_detection_resolves_local_aliases() {
        let _guard = crate::test_support::test_env_lock();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("test runtime");
        runtime.block_on(async {
            clear_gateway_target_resolution_cache();
            let context = GatewaySelfCheckContext {
                gateway_port: 37123,
                hosts: BTreeSet::from(["127.0.0.1".to_string(), "::1".to_string()]),
            };
            let resolved_alias = Url::parse("http://localhost:37123/v1").unwrap();
            let different_port = Url::parse("http://localhost:37124/v1").unwrap();

            assert!(url_resolves_to_gateway_with_context(&resolved_alias, &context).await);
            assert_eq!(
                cached_gateway_target_resolution("localhost", &context),
                Some(true)
            );
            assert!(!url_resolves_to_gateway_with_context(&different_port, &context).await);
        });
    }

    #[test]
    fn proxy_label_contains_only_the_parsed_origin() {
        assert_eq!(
            safe_proxy_label("http://user:password@[::1]:7890/path?private=value#fragment"),
            Some("http://[::1]:7890".to_string())
        );
        assert_eq!(
            safe_proxy_label("https://proxy.example/path"),
            Some("https://proxy.example".to_string())
        );
        assert_eq!(safe_proxy_label("http://user:password@[broken"), None);
        assert_eq!(mask_url("http://user:password@[broken"), "<invalid URL>");
    }

    #[test]
    fn test_validate_proxy_self_loop_uses_current_context() {
        set_gateway_self_context(build_self_check_context(
            37123,
            &["127.0.0.1".to_string(), "localhost".to_string()],
        ));

        let result =
            validate_proxy_with_context(Some("http://127.0.0.1:37123"), &current_self_context());
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("self-loop"));

        let result =
            validate_proxy_with_context(Some("http://127.0.0.1:7890"), &current_self_context());
        assert!(result.is_ok());
    }

    #[test]
    fn test_parse_exit_ip_response_accepts_ipv4_and_ipv6() {
        assert_eq!(
            parse_exit_ip_response("203.0.113.42\n"),
            Some("203.0.113.42".to_string())
        );
        assert_eq!(
            parse_exit_ip_response("2001:db8::1"),
            Some("2001:db8::1".to_string())
        );
    }

    #[test]
    fn test_parse_exit_ip_response_rejects_non_ip_body() {
        assert_eq!(parse_exit_ip_response("<html>not an ip</html>"), None);
        assert_eq!(parse_exit_ip_response(""), None);
    }

    #[test]
    fn test_append_limited_probe_body_chunk_keeps_bounded_prefix() {
        let mut bytes = b"abcd".to_vec();
        let truncated = append_limited_probe_body_chunk(&mut bytes, b"efgh", 6);

        assert_eq!(bytes, b"abcdef");
        assert!(truncated);
    }

    #[test]
    fn test_summarize_probe_body_marks_truncated_payload() {
        let summary = summarize_probe_body(&LimitedProbeBody {
            text: "<html>not an ip</html>".to_string(),
            truncated: true,
            limit: 12,
        });

        assert_eq!(summary, "truncated after 12 bytes");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn test_proxy_performs_real_network_request() {
        let _guard = use_http_proxy_test_url();
        let (proxy_url, request_rx) = spawn_http_proxy_server();
        set_gateway_self_context(build_self_check_context(
            37123,
            &["127.0.0.1".to_string(), "localhost".to_string()],
        ));

        test_proxy_with_context(Some(&proxy_url), &current_self_context())
            .await
            .expect("proxy test should succeed");

        let request = request_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("proxy should receive a request");
        assert!(request.starts_with("GET http://example.com/ HTTP/1.1"));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn test_detect_proxy_exit_ip_returns_probe_ip() {
        let _guard = use_http_proxy_exit_ip_test_url();
        let (proxy_url, request_rx) = spawn_http_proxy_server_with_response(
            b"HTTP/1.1 200 OK\r\nContent-Length: 13\r\nConnection: close\r\n\r\n203.0.113.42\n"
                .to_vec(),
        );
        set_gateway_self_context(build_self_check_context(
            37123,
            &["127.0.0.1".to_string(), "localhost".to_string()],
        ));

        let exit_ip = detect_proxy_exit_ip_with_context(Some(&proxy_url), &current_self_context())
            .await
            .expect("proxy exit ip detection should succeed");

        assert_eq!(exit_ip, "203.0.113.42");

        let request = request_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("proxy should receive exit ip request");
        assert!(request.starts_with("GET http://ifconfig.me/ip HTTP/1.1"));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn test_scoped_client_uses_current_proxy_and_preserves_redirect_policy() {
        let _guard = use_http_proxy_test_url();
        let (proxy_url, request_rx) = spawn_http_proxy_server_with_response(
            b"HTTP/1.1 302 Found\r\nLocation: http://example.com/next\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                .to_vec(),
        );
        let credentialed_proxy_url =
            proxy_url.replacen("http://", "http://proxy-user:proxy-secret@", 1);
        set_gateway_self_context(build_self_check_context(
            37123,
            &["127.0.0.1".to_string(), "localhost".to_string()],
        ));
        set_test_default_proxy(Some(&credentialed_proxy_url)).expect("init credentialed proxy");

        let route =
            resolve_provider_proxy(crate::providers::ProviderProxyMode::FollowDefault, None);
        let client = with_proxy_route(
            Client::builder()
                .user_agent("aio-model-discovery-test")
                .connect_timeout(Duration::from_secs(1))
                .timeout(Duration::from_secs(2))
                .redirect(reqwest::redirect::Policy::none()),
            &route,
        )
        .unwrap()
        .build()
        .expect("build scoped client");
        let response = client
            .get("http://example.com/models")
            .send()
            .await
            .expect("scoped proxied request");
        assert_eq!(response.status(), StatusCode::FOUND);

        let request = request_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("proxy should receive scoped request");
        assert!(request.starts_with("GET http://example.com/models HTTP/1.1"));
        let (_, policy) = get_gateway_client_for_route(
            &route,
            false,
            response.url(),
            crate::providers::ProviderHttpProtocol::Auto,
        )
        .unwrap();
        let public_proxy_url = policy.label.expect("masked proxy status");
        assert!(!public_proxy_url.contains("proxy-user"));
        assert!(!public_proxy_url.contains("proxy-secret"));

        set_test_default_proxy(None).expect("restore direct client");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn explicit_proxy_and_direct_oauth_ignore_environment_proxy_settings() {
        let _guard = use_http_proxy_test_url();
        use crate::test_support::ScopedTestEnvVar;
        let _env = [
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "AIO_OAUTH_PROXY_URL",
        ]
        .map(|key| ScopedTestEnvVar::set(key, "http://127.0.0.1:1"));
        let _no_proxy = ScopedTestEnvVar::set("NO_PROXY", "*");
        let (proxy_url, proxy_request_rx) = spawn_http_proxy_server_with_response(
            b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
        );
        let (origin_url, origin_request_rx) = spawn_http_origin_server();

        let proxy_url = proxy_url.replacen("http://", "http://proxy-user:secret%25%40%3A@", 1);
        set_test_default_proxy(Some(&proxy_url)).expect("init proxy");
        let build = |route: &ResolvedProxyRoute| {
            crate::gateway::oauth::build_default_oauth_http_client(route)
                .expect("OAuth HTTP client")
        };
        let route =
            resolve_provider_proxy(crate::providers::ProviderProxyMode::FollowDefault, None);

        build(&route)
            .get("https://oauth.invalid/token")
            .send()
            .await
            .expect_err("test proxy refuses the CONNECT tunnel");
        let proxied_request = proxy_request_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("proxy should receive proxied request");
        use base64::Engine as _;
        let auth = base64::engine::general_purpose::STANDARD.encode("proxy-user:secret%@:");
        assert!(proxied_request.starts_with("CONNECT oauth.invalid:443 HTTP/1.1"));
        assert!(proxied_request.lines().any(|line| {
            line.split_once(':').is_some_and(|(name, value)| {
                name.eq_ignore_ascii_case("proxy-authorization")
                    && value.trim() == format!("Basic {auth}")
            })
        }));

        let _no_proxy = ScopedTestEnvVar::set("NO_PROXY", "");
        set_test_default_proxy(None).expect("disable proxy");
        let direct_response = build(&ResolvedProxyRoute::Direct)
            .get(&origin_url)
            .send()
            .await
            .expect("direct request after disabling proxy");
        assert_eq!(direct_response.status(), StatusCode::OK);

        let direct_request = origin_request_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("origin should receive direct request");
        assert!(direct_request.starts_with("GET / HTTP/1.1"));
    }
}
