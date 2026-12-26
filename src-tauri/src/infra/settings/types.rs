//! Usage: Settings struct, field types, enums, and Default implementations.

use super::defaults::*;
use serde::{Deserialize, Serialize};

fn default_codex_provider_test_model() -> String {
    DEFAULT_CODEX_PROVIDER_TEST_MODEL.to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type, Default)]
#[serde(rename_all = "snake_case")]
pub enum GatewayListenMode {
    #[default]
    Localhost,
    Lan,
    Custom,
}

impl<'de> Deserialize<'de> for GatewayListenMode {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let mode = String::deserialize(deserializer)?;
        match mode.as_str() {
            "localhost" | "wsl_auto" => Ok(Self::Localhost),
            "lan" => Ok(Self::Lan),
            "custom" => Ok(Self::Custom),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["localhost", "lan", "custom"],
            )),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
pub enum HomeUsagePeriod {
    #[serde(rename = "last7")]
    #[specta(rename = "last7")]
    Last7,
    #[serde(rename = "last15")]
    #[specta(rename = "last15")]
    #[default]
    Last15,
    #[serde(rename = "last30")]
    #[specta(rename = "last30")]
    Last30,
    #[serde(rename = "month")]
    #[specta(rename = "month")]
    Month,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum UpstreamTransportRetryKind {
    Connect,
    Timeout,
    Read,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(default)]
pub struct UpstreamHttpRetryRule {
    pub enabled: bool,
    pub status_code: u16,
    pub body_contains: Vec<String>,
    pub description: String,
}

impl UpstreamHttpRetryRule {
    pub fn status_only(status_code: u16) -> Self {
        Self {
            enabled: true,
            status_code,
            body_contains: Vec::new(),
            description: String::new(),
        }
    }
}

impl Default for UpstreamHttpRetryRule {
    fn default() -> Self {
        // Invalid sentinels let load repair distinguish missing required
        // fields from an explicit code-only rule (`body_contains: []`).
        Self {
            enabled: true,
            status_code: 0,
            body_contains: vec![String::new()],
            description: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(default)]
pub struct UpstreamStreamInternalErrorPolicy {
    pub enabled: bool,
    pub retry_keywords: Vec<String>,
    pub non_retry_keywords: Vec<String>,
}

impl Default for UpstreamStreamInternalErrorPolicy {
    fn default() -> Self {
        Self {
            enabled: true,
            retry_keywords: vec![DEFAULT_CAPACITY_RETRY_KEYWORD.to_string()],
            non_retry_keywords: [
                "invalid_request",
                "content_policy",
                "policy",
                "safety",
                "high-risk cyber",
                "not allowed",
                "violat",
            ]
            .into_iter()
            .map(str::to_string)
            .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(default)]
pub struct UpstreamRetryPolicy {
    pub enabled: bool,
    pub http_rules: Vec<UpstreamHttpRetryRule>,
    pub transport_errors: Vec<UpstreamTransportRetryKind>,
    pub stream_internal_errors: UpstreamStreamInternalErrorPolicy,
    pub max_retries: u32,
    pub backoff_ms: u32,
    pub counts_toward_circuit_breaker: bool,
}

impl Default for UpstreamRetryPolicy {
    fn default() -> Self {
        Self {
            enabled: true,
            http_rules: vec![
                UpstreamHttpRetryRule::status_only(502),
                UpstreamHttpRetryRule::status_only(503),
                UpstreamHttpRetryRule::status_only(504),
                UpstreamHttpRetryRule {
                    enabled: true,
                    status_code: 400,
                    body_contains: vec![DEFAULT_CAPACITY_RETRY_KEYWORD.to_string()],
                    description: "Codex model capacity".to_string(),
                },
            ],
            transport_errors: vec![
                UpstreamTransportRetryKind::Connect,
                UpstreamTransportRetryKind::Timeout,
                UpstreamTransportRetryKind::Read,
            ],
            stream_internal_errors: UpstreamStreamInternalErrorPolicy::default(),
            max_retries: 1,
            backoff_ms: 100,
            counts_toward_circuit_breaker: false,
        }
    }
}

#[derive(Deserialize)]
#[serde(default)]
struct UpstreamRetryPolicyWire {
    enabled: bool,
    http_rules: WireField<Vec<UpstreamHttpRetryRule>>,
    status_codes: WireField<Vec<u16>>,
    transport_errors: Vec<UpstreamTransportRetryKind>,
    stream_internal_errors: UpstreamStreamInternalErrorPolicy,
    max_retries: u32,
    backoff_ms: u32,
    counts_toward_circuit_breaker: bool,
}

enum WireField<T> {
    Missing,
    Null,
    Value(T),
}

impl<T> Default for WireField<T> {
    fn default() -> Self {
        Self::Missing
    }
}

impl<'de, T> Deserialize<'de> for WireField<T>
where
    T: Deserialize<'de>,
{
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        Ok(match Option::<T>::deserialize(deserializer)? {
            Some(value) => Self::Value(value),
            None => Self::Null,
        })
    }
}

impl Default for UpstreamRetryPolicyWire {
    fn default() -> Self {
        let defaults = UpstreamRetryPolicy::default();
        Self {
            enabled: defaults.enabled,
            http_rules: WireField::Missing,
            status_codes: WireField::Missing,
            transport_errors: defaults.transport_errors,
            stream_internal_errors: defaults.stream_internal_errors,
            max_retries: defaults.max_retries,
            backoff_ms: defaults.backoff_ms,
            counts_toward_circuit_breaker: defaults.counts_toward_circuit_breaker,
        }
    }
}

impl<'de> Deserialize<'de> for UpstreamRetryPolicy {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let wire = UpstreamRetryPolicyWire::deserialize(deserializer)?;
        let http_rules = match wire.http_rules {
            WireField::Value(http_rules) => http_rules,
            WireField::Null => vec![UpstreamHttpRetryRule::default()],
            WireField::Missing => match wire.status_codes {
                WireField::Value(status_codes) => status_codes
                    .into_iter()
                    .map(UpstreamHttpRetryRule::status_only)
                    .collect(),
                WireField::Null => vec![UpstreamHttpRetryRule::default()],
                WireField::Missing => UpstreamRetryPolicy::default().http_rules,
            },
        };

        Ok(Self {
            enabled: wire.enabled,
            http_rules,
            transport_errors: wire.transport_errors,
            stream_internal_errors: wire.stream_internal_errors,
            max_retries: wire.max_retries,
            backoff_ms: wire.backoff_ms,
            counts_toward_circuit_breaker: wire.counts_toward_circuit_breaker,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
#[serde(default)]
pub struct ModelRoutingRule {
    pub source_model: String,
    /// An absent effort preserves the legacy model-only rule semantics.
    pub source_reasoning_effort: Option<String>,
    pub target_model: Option<String>,
    pub reasoning_effort: Option<String>,
    #[serde(flatten, default)]
    #[specta(skip)]
    pub unrecognized_fields: std::collections::BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
#[serde(default)]
pub struct ModelRoutingPolicy {
    pub enabled: bool,
    pub rules: Vec<ModelRoutingRule>,
}

/// A named sort-mode member owns cross-provider rules independently of the
/// provider's ordinary whole-policy override.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
#[serde(default)]
pub struct CrossProviderModelRoutingRule {
    pub source_model: String,
    pub source_reasoning_effort: Option<String>,
    pub target_provider_uuid: String,
    pub target_model: Option<String>,
    pub target_reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
#[serde(default)]
pub struct CrossProviderModelRoutingPolicy {
    pub enabled: bool,
    pub rules: Vec<CrossProviderModelRoutingRule>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
#[serde(rename_all = "snake_case")]
pub enum UpstreamErrorResponseMatchMode {
    #[default]
    Any,
    All,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
#[serde(rename_all = "snake_case", tag = "mode")]
pub enum UpstreamErrorStatusBehavior {
    #[default]
    Passthrough,
    Override {
        status_code: u16,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, Default)]
#[serde(rename_all = "snake_case", tag = "mode")]
pub enum UpstreamErrorMessageBehavior {
    #[default]
    Passthrough,
    Override {
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct UpstreamErrorResponseRule {
    pub id: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub priority: u32,
    pub status_codes: Vec<u16>,
    pub keywords: Vec<String>,
    pub match_mode: UpstreamErrorResponseMatchMode,
    pub cli_keys: Vec<String>,
    pub provider_ids: Vec<i64>,
    pub status_behavior: UpstreamErrorStatusBehavior,
    pub message_behavior: UpstreamErrorMessageBehavior,
}

fn deserialize_upstream_error_response_rules_lossy<'de, D>(
    deserializer: D,
) -> Result<Vec<UpstreamErrorResponseRule>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    let Some(entries) = value.as_array() else {
        return Ok(Vec::new());
    };

    Ok(entries
        .iter()
        .filter_map(|entry| serde_json::from_value(entry.clone()).ok())
        .collect())
}

pub(crate) const DEFAULT_GROK_MODEL: &str = "grok-4.5";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum GrokApiBackend {
    #[default]
    Responses,
    ChatCompletions,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct GrokProxyPreferences {
    pub model_id: String,
    pub api_backend: GrokApiBackend,
    #[serde(default)]
    pub context_window: Option<u64>,
    #[serde(default)]
    pub telemetry: Option<bool>,
    #[serde(default)]
    pub supports_backend_search: Option<bool>,
}

impl Default for GrokProxyPreferences {
    fn default() -> Self {
        Self {
            model_id: DEFAULT_GROK_MODEL.to_string(),
            api_backend: GrokApiBackend::Responses,
            context_window: None,
            telemetry: None,
            supports_backend_search: None,
        }
    }
}

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(default)]
pub struct AppSettings {
    pub schema_version: u32,
    pub preferred_port: u16,
    #[serde(default = "default_show_home_heatmap")]
    pub show_home_heatmap: bool,
    #[serde(default = "default_show_home_usage")]
    pub show_home_usage: bool,
    #[serde(default)]
    pub home_usage_period: HomeUsagePeriod,
    // Gateway listen mode: localhost / lan / custom.
    pub gateway_listen_mode: GatewayListenMode,
    // Custom listen address input (host or host:port).
    pub gateway_custom_listen_address: String,
    #[serde(default = "default_cli_priority_order")]
    pub cli_priority_order: Vec<String>,
    // manages config.toml only and leaves auth.json untouched.
    // Forward Codex model discovery requests to upstream providers.
    pub forward_codex_model_catalog: bool,
    #[serde(default = "default_codex_provider_test_model")]
    pub codex_provider_test_model: String,
    pub grok_proxy_preferences: Option<GrokProxyPreferences>,
    // Legacy machine-local Image Gen paths, retained for settings compatibility.
    pub image_gen_storage_dir: Option<String>,
    #[serde(default)]
    pub image_gen_storage_roots: Vec<String>,
    pub auto_start: bool,
    // Start with window hidden when auto-starting (silent startup).
    pub start_minimized: bool,
    pub tray_enabled: bool,
    pub log_retention_days: u32,
    // Request-detail DB retention in days. Usage ledger aggregates are independent.
    pub request_log_retention_days: u32,
    pub provider_cooldown_seconds: u32,
    #[serde(default = "default_provider_availability_hours")]
    pub provider_availability_hours: u32,
    pub provider_base_url_ping_cache_ttl_seconds: u32,
    pub upstream_first_byte_timeout_seconds: u32,
    pub upstream_stream_idle_timeout_seconds: u32,
    pub stream_internal_error_guard_ms: u32,
    pub upstream_request_timeout_non_streaming_seconds: u32,
    pub update_releases_url: String,
    pub failover_max_attempts_per_provider: u32,
    pub failover_max_providers_to_try: u32,
    #[serde(default)]
    pub upstream_retry_policy: UpstreamRetryPolicy,
    #[serde(default)]
    pub model_routing_policy: ModelRoutingPolicy,
    #[serde(
        default,
        deserialize_with = "deserialize_upstream_error_response_rules_lossy"
    )]
    pub upstream_error_response_rules: Vec<UpstreamErrorResponseRule>,
    pub circuit_breaker_failure_threshold: u32,
    pub circuit_breaker_open_duration_minutes: u32,
    // Circuit breaker notice toggle (default disabled).
    pub enable_circuit_breaker_notice: bool,
    // CCH-aligned gateway feature toggles.
    pub verbose_provider_error: bool,
    pub intercept_anthropic_warmup_requests: bool,
    pub enable_thinking_signature_rectifier: bool,
    pub enable_thinking_budget_rectifier: bool,
    pub enable_thinking_effort_conflict_rectifier: bool,
    pub enable_gemini_function_id_rectifier: bool,
    pub enable_response_input_rectifier: bool,
    // Billing header rectifier: strip Claude billing blocks for third-party API-key providers.
    pub enable_billing_header_rectifier: bool,
    // Session routing reuse (default enabled). Disabling this bypasses all in-memory bindings.
    #[serde(default = "default_enable_session_reuse")]
    pub enable_session_reuse: bool,
    // Codex Session ID completion (default enabled).
    pub enable_codex_session_id_completion: bool,
    // Rewrite selected native Codex Responses overload errors for client retry (default disabled).
    pub enable_codex_responses_overload_error_rewrite: bool,
    // Retry/rewrite premature Codex Responses max_output_tokens truncations (default disabled).
    pub enable_codex_responses_max_output_tokens_retry_rewrite: bool,
    // Claude metadata.user_id injection (default enabled).
    pub enable_claude_metadata_user_id_injection: bool,
    // Cache anomaly monitor (default disabled).
    pub enable_cache_anomaly_monitor: bool,
    // Debug log mode: emit detailed request/response data to gateway:log events (default disabled).
    pub enable_debug_log: bool,
    // Task complete notification (default enabled).
    pub enable_task_complete_notify: bool,
    // Notification sound toggle - play custom sound when notifications fire (default enabled).
    pub enable_notification_sound: bool,
    // Response fixer (default enabled).
    pub enable_response_fixer: bool,
    pub response_fixer_fix_encoding: bool,
    pub response_fixer_fix_sse_format: bool,
    pub response_fixer_fix_truncated_json: bool,
    pub response_fixer_max_json_depth: u32,
    pub response_fixer_max_fix_size: u32,
    // CX2CC bridge settings.
    pub cx2cc_fallback_model_opus: String,
    pub cx2cc_fallback_model_sonnet: String,
    pub cx2cc_fallback_model_haiku: String,
    pub cx2cc_fallback_model_main: String,
    pub cx2cc_model_reasoning_effort: String,
    pub cx2cc_service_tier: String,
    pub cx2cc_disable_response_storage: bool,
    pub cx2cc_enable_reasoning_to_thinking: bool,
    pub cx2cc_drop_stop_sequences: bool,
    pub cx2cc_clean_schema: bool,
    pub cx2cc_filter_batch_tool: bool,
    // Upstream proxy settings for gateway outbound requests.
    // Kept for settings.json and older configuration bundles.
    pub upstream_proxy_enabled: bool,
    pub upstream_proxy_url: String,
    pub upstream_proxy_username: String,
    pub upstream_proxy_password: String,
}

impl std::fmt::Debug for AppSettings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppSettings")
            .field("schema_version", &self.schema_version)
            .finish_non_exhaustive()
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            preferred_port: DEFAULT_GATEWAY_PORT,
            show_home_heatmap: DEFAULT_SHOW_HOME_HEATMAP,
            show_home_usage: DEFAULT_SHOW_HOME_USAGE,
            home_usage_period: HomeUsagePeriod::default(),
            gateway_listen_mode: GatewayListenMode::Localhost,
            gateway_custom_listen_address: String::new(),
            cli_priority_order: default_cli_priority_order(),
            forward_codex_model_catalog: DEFAULT_FORWARD_CODEX_MODEL_CATALOG,
            codex_provider_test_model: DEFAULT_CODEX_PROVIDER_TEST_MODEL.to_string(),
            grok_proxy_preferences: None,
            image_gen_storage_dir: None,
            image_gen_storage_roots: Vec::new(),
            auto_start: false,
            start_minimized: false,
            tray_enabled: true,
            log_retention_days: DEFAULT_LOG_RETENTION_DAYS,
            request_log_retention_days: DEFAULT_REQUEST_LOG_RETENTION_DAYS,
            provider_cooldown_seconds: DEFAULT_PROVIDER_COOLDOWN_SECONDS,
            provider_availability_hours: DEFAULT_PROVIDER_AVAILABILITY_HOURS,
            provider_base_url_ping_cache_ttl_seconds:
                DEFAULT_PROVIDER_BASE_URL_PING_CACHE_TTL_SECONDS,
            upstream_first_byte_timeout_seconds: DEFAULT_UPSTREAM_FIRST_BYTE_TIMEOUT_SECONDS,
            upstream_stream_idle_timeout_seconds: DEFAULT_UPSTREAM_STREAM_IDLE_TIMEOUT_SECONDS,
            stream_internal_error_guard_ms: DEFAULT_STREAM_INTERNAL_ERROR_GUARD_MS,
            upstream_request_timeout_non_streaming_seconds:
                DEFAULT_UPSTREAM_REQUEST_TIMEOUT_NON_STREAMING_SECONDS,
            update_releases_url: DEFAULT_UPDATE_RELEASES_URL.to_string(),
            failover_max_attempts_per_provider: DEFAULT_FAILOVER_MAX_ATTEMPTS_PER_PROVIDER,
            failover_max_providers_to_try: DEFAULT_FAILOVER_MAX_PROVIDERS_TO_TRY,
            upstream_retry_policy: UpstreamRetryPolicy::default(),
            model_routing_policy: ModelRoutingPolicy::default(),
            upstream_error_response_rules: Vec::new(),
            circuit_breaker_failure_threshold: DEFAULT_CIRCUIT_BREAKER_FAILURE_THRESHOLD,
            circuit_breaker_open_duration_minutes: DEFAULT_CIRCUIT_BREAKER_OPEN_DURATION_MINUTES,
            enable_circuit_breaker_notice: DEFAULT_ENABLE_CIRCUIT_BREAKER_NOTICE,
            verbose_provider_error: DEFAULT_VERBOSE_PROVIDER_ERROR,
            intercept_anthropic_warmup_requests: DEFAULT_INTERCEPT_ANTHROPIC_WARMUP_REQUESTS,
            enable_thinking_signature_rectifier: DEFAULT_ENABLE_THINKING_SIGNATURE_RECTIFIER,
            enable_thinking_budget_rectifier: DEFAULT_ENABLE_THINKING_BUDGET_RECTIFIER,
            enable_thinking_effort_conflict_rectifier:
                DEFAULT_ENABLE_THINKING_EFFORT_CONFLICT_RECTIFIER,
            enable_gemini_function_id_rectifier: DEFAULT_ENABLE_GEMINI_FUNCTION_ID_RECTIFIER,
            enable_response_input_rectifier: DEFAULT_ENABLE_RESPONSE_INPUT_RECTIFIER,
            enable_billing_header_rectifier: DEFAULT_ENABLE_BILLING_HEADER_RECTIFIER,
            enable_session_reuse: DEFAULT_ENABLE_SESSION_REUSE,
            enable_codex_session_id_completion: DEFAULT_ENABLE_CODEX_SESSION_ID_COMPLETION,
            enable_codex_responses_overload_error_rewrite:
                DEFAULT_ENABLE_CODEX_RESPONSES_OVERLOAD_ERROR_REWRITE,
            enable_codex_responses_max_output_tokens_retry_rewrite:
                DEFAULT_ENABLE_CODEX_RESPONSES_MAX_OUTPUT_TOKENS_RETRY_REWRITE,
            enable_claude_metadata_user_id_injection:
                DEFAULT_ENABLE_CLAUDE_METADATA_USER_ID_INJECTION,
            enable_cache_anomaly_monitor: DEFAULT_ENABLE_CACHE_ANOMALY_MONITOR,
            enable_debug_log: DEFAULT_ENABLE_DEBUG_LOG,
            enable_task_complete_notify: DEFAULT_ENABLE_TASK_COMPLETE_NOTIFY,
            enable_notification_sound: DEFAULT_ENABLE_NOTIFICATION_SOUND,
            enable_response_fixer: DEFAULT_ENABLE_RESPONSE_FIXER,
            response_fixer_fix_encoding: DEFAULT_RESPONSE_FIXER_FIX_ENCODING,
            response_fixer_fix_sse_format: DEFAULT_RESPONSE_FIXER_FIX_SSE_FORMAT,
            response_fixer_fix_truncated_json: DEFAULT_RESPONSE_FIXER_FIX_TRUNCATED_JSON,
            response_fixer_max_json_depth: DEFAULT_RESPONSE_FIXER_MAX_JSON_DEPTH,
            response_fixer_max_fix_size: DEFAULT_RESPONSE_FIXER_MAX_FIX_SIZE,
            cx2cc_fallback_model_opus: DEFAULT_CX2CC_FALLBACK_MODEL.to_string(),
            cx2cc_fallback_model_sonnet: DEFAULT_CX2CC_FALLBACK_MODEL.to_string(),
            cx2cc_fallback_model_haiku: DEFAULT_CX2CC_FALLBACK_MODEL.to_string(),
            cx2cc_fallback_model_main: DEFAULT_CX2CC_FALLBACK_MODEL.to_string(),
            cx2cc_model_reasoning_effort: String::new(),
            cx2cc_service_tier: String::new(),
            cx2cc_disable_response_storage: true,
            cx2cc_enable_reasoning_to_thinking: true,
            cx2cc_drop_stop_sequences: true,
            cx2cc_clean_schema: true,
            cx2cc_filter_batch_tool: true,
            upstream_proxy_enabled: false,
            upstream_proxy_url: String::new(),
            upstream_proxy_username: String::new(),
            upstream_proxy_password: String::new(),
        }
    }
}

fn default_show_home_heatmap() -> bool {
    DEFAULT_SHOW_HOME_HEATMAP
}

fn default_show_home_usage() -> bool {
    DEFAULT_SHOW_HOME_USAGE
}

fn default_enable_session_reuse() -> bool {
    DEFAULT_ENABLE_SESSION_REUSE
}

fn default_provider_availability_hours() -> u32 {
    DEFAULT_PROVIDER_AVAILABILITY_HOURS
}

pub(super) fn default_cli_priority_order() -> Vec<String> {
    crate::shared::cli_key::SUPPORTED_CLI_KEYS
        .iter()
        .map(|cli_key| (*cli_key).to_string())
        .collect()
}
