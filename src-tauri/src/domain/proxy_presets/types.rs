use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, Eq, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AppSelfProxyMode {
    #[default]
    Direct,
    FollowDefault,
    Preset,
}

impl AppSelfProxyMode {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Direct => "direct",
            Self::FollowDefault => "follow_default",
            Self::Preset => "preset",
        }
    }

    pub(crate) fn from_db(value: &str) -> rusqlite::Result<Self> {
        match value {
            "direct" => Ok(Self::Direct),
            "follow_default" => Ok(Self::FollowDefault),
            "preset" => Ok(Self::Preset),
            _ => Err(rusqlite::Error::InvalidQuery),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Eq, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ProviderProxyMode {
    #[default]
    FollowDefault,
    Direct,
    Preset,
}

impl ProviderProxyMode {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::FollowDefault => "follow_default",
            Self::Direct => "direct",
            Self::Preset => "preset",
        }
    }

    pub(crate) fn from_db(value: &str) -> rusqlite::Result<Self> {
        match value {
            "follow_default" => Ok(Self::FollowDefault),
            "direct" => Ok(Self::Direct),
            "preset" => Ok(Self::Preset),
            _ => Err(rusqlite::Error::InvalidQuery),
        }
    }
}

#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case", tag = "mode", content = "value")]
pub(crate) enum SensitiveStringUpdate {
    Preserve,
    Clear,
    Replace(String),
}

impl SensitiveStringUpdate {
    pub(crate) fn apply(update: Option<Self>, previous: String) -> String {
        match update {
            None | Some(Self::Preserve) => previous,
            Some(Self::Clear) => String::new(),
            Some(Self::Replace(value)) => value,
        }
    }
}

#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyPresetUpsertInput {
    pub(crate) preset_uuid: Option<String>,
    pub(crate) name: String,
    pub(crate) proxy_url: String,
    pub(crate) username: String,
    pub(crate) password: Option<SensitiveStringUpdate>,
    pub(crate) bypass_rules: Vec<String>,
}

#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyPresetDiagnosticInput {
    pub(crate) preset_uuid: Option<String>,
    pub(crate) proxy_url: Option<String>,
    pub(crate) username: Option<String>,
    pub(crate) password: Option<SensitiveStringUpdate>,
}

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyRoutingDefaultsInput {
    pub(crate) default_upstream_proxy_uuid: Option<String>,
    pub(crate) app_self_proxy_mode: AppSelfProxyMode,
    pub(crate) app_self_proxy_preset_uuid: Option<String>,
}

#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderProxyOverrideInput {
    pub(crate) proxy_mode: ProviderProxyMode,
    pub(crate) proxy_preset_uuid: Option<String>,
}

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyPresetView {
    pub(crate) preset_uuid: String,
    pub(crate) name: String,
    pub(crate) proxy_url: String,
    pub(crate) username: String,
    pub(crate) password_configured: bool,
    pub(crate) bypass_rules: Vec<String>,
    pub(crate) created_at: i64,
    pub(crate) updated_at: i64,
    pub(crate) blocked_self_loop: Option<String>,
}

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyConfigView {
    pub(crate) presets: Vec<ProxyPresetView>,
    pub(crate) routing_defaults: ProxyRoutingDefaultsInput,
    pub(crate) migration_warning: Option<String>,
    pub(crate) default_bypass_rules: Vec<String>,
}

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyPresetProviderReference {
    pub(crate) provider_id: i64,
    pub(crate) cli_key: String,
    pub(crate) name: String,
    pub(crate) enabled: bool,
}

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyPresetReferences {
    pub(crate) is_default_upstream: bool,
    pub(crate) is_app_self: bool,
    pub(crate) providers: Vec<ProxyPresetProviderReference>,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProxyPresetDeleteResult {
    pub(crate) deleted: bool,
    pub(crate) config: Option<ProxyConfigView>,
    pub(crate) blocked_references: Option<ProxyPresetReferences>,
}

#[derive(Clone, Serialize, Deserialize, specta::Type)]
pub struct ProxyPresetExport {
    pub(crate) preset_uuid: String,
    pub(crate) name: String,
    pub(crate) proxy_url: String,
    pub(crate) username: String,
    pub(crate) password: String,
    pub(crate) bypass_rules: Vec<String>,
    pub(crate) created_at: i64,
    pub(crate) updated_at: i64,
}

#[derive(Clone, Default, Serialize, Deserialize, specta::Type)]
pub struct ProxyRoutingDefaultsExport {
    pub(crate) default_upstream_proxy_uuid: Option<String>,
    pub(crate) app_self_proxy_mode: AppSelfProxyMode,
    pub(crate) app_self_proxy_preset_uuid: Option<String>,
}

impl From<ProxyRoutingDefaultsInput> for ProxyRoutingDefaultsExport {
    fn from(value: ProxyRoutingDefaultsInput) -> Self {
        Self {
            default_upstream_proxy_uuid: value.default_upstream_proxy_uuid,
            app_self_proxy_mode: value.app_self_proxy_mode,
            app_self_proxy_preset_uuid: value.app_self_proxy_preset_uuid,
        }
    }
}

impl From<&ProxyRoutingDefaultsExport> for ProxyRoutingDefaultsInput {
    fn from(value: &ProxyRoutingDefaultsExport) -> Self {
        Self {
            default_upstream_proxy_uuid: value.default_upstream_proxy_uuid.clone(),
            app_self_proxy_mode: value.app_self_proxy_mode,
            app_self_proxy_preset_uuid: value.app_self_proxy_preset_uuid.clone(),
        }
    }
}
