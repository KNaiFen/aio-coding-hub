//! Named outbound proxy presets and persisted route configuration.

mod bypass;
mod migration;
mod store;
mod types;
mod validation;

pub(crate) use bypass::ProxyBypassMatcher;
pub(crate) use migration::{legacy_proxy_config, migrate_legacy_proxy};
pub(crate) use store::{
    clear_proxy_config, delete_preset, diagnostic_proxy_url, duplicate_preset, load_proxy_config,
    preset_exists, set_routing_defaults, upsert_preset, write_preset, write_routing_defaults,
    StoredProxyConfig,
};
pub use types::ProviderProxyMode;
pub(crate) use types::{
    AppSelfProxyMode, ProviderProxyOverrideInput, ProxyConfigView, ProxyPresetDeleteResult,
    ProxyPresetDiagnosticInput, ProxyPresetExport, ProxyPresetProviderReference,
    ProxyPresetReferences, ProxyPresetUpsertInput, ProxyPresetView, ProxyRoutingDefaultsExport,
    ProxyRoutingDefaultsInput, SensitiveStringUpdate,
};
pub(crate) use validation::{effective_proxy_url, normalize_preset, validate_binding};

pub(crate) const MAX_PROXY_PRESETS: usize = 64;
pub(crate) const MAX_PROXY_PRESET_NAME_LEN: usize = 100;
pub(crate) const MAX_PROXY_URL_LEN: usize = 2048;
pub(crate) const MAX_PROXY_USERNAME_LEN: usize = 256;
pub(crate) const MAX_PROXY_PASSWORD_LEN: usize = 4096;
pub(crate) const MAX_BYPASS_RULES_PER_PRESET: usize = 200;
pub(crate) const MAX_BYPASS_RULE_LEN: usize = 256;

pub(crate) const DEFAULT_PROXY_BYPASS_RULES: &[&str] = &[
    "localhost",
    "127.0.0.1",
    "::1",
    "*.local",
    "10.0.0.0/8",
    "172.16.0.0/12",
    "192.168.0.0/16",
];
