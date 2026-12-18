use super::{ensure_current_oauth_flow, extract_oauth_email};
use crate::app_state::{ensure_db_ready, DbInitState};
use crate::{blocking, providers};
use serde::Deserialize;

const OAUTH_DEVICE_RESPONSE_BODY_LIMIT: usize = 256 * 1024;
const OAUTH_DEVICE_INTERVAL_MAX_SECS: u64 = 60;
const OAUTH_DEVICE_EXPIRES_IN_MAX_SECS: u64 = 24 * 60 * 60;
const OAUTH_TOKEN_EXPIRES_IN_MAX_SECS: i64 = 365 * 24 * 60 * 60;

const CODEX_DEVICE_AUTH_USERCODE_URL: &str =
    "https://auth.openai.com/api/accounts/deviceauth/usercode";
const CODEX_DEVICE_AUTH_TOKEN_URL: &str = "https://auth.openai.com/api/accounts/deviceauth/token";
const CODEX_DEVICE_VERIFICATION_URL: &str = "https://auth.openai.com/codex/device";
const CODEX_DEVICE_REDIRECT_URI: &str = "https://auth.openai.com/deviceauth/callback";
const CODEX_DEVICE_CODE_DEFAULT_EXPIRES_IN: u64 = 900;
const CODEX_DEVICE_POLLING_SAFETY_MARGIN_SECS: u64 = 3;

/// RFC 8628 device-code grant (used by xAI Grok OAuth).
const OAUTH_DEVICE_CODE_GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:device_code";
const GROK_DEVICE_CODE_DEFAULT_EXPIRES_IN: u64 = 900;
const GROK_DEVICE_CODE_DEFAULT_INTERVAL_SECS: u64 = 5;

#[derive(Debug, Clone, Deserialize)]
struct CodexDeviceCodeResponse {
    device_auth_id: String,
    user_code: String,
    #[serde(default)]
    interval: Option<serde_json::Value>,
    #[serde(default)]
    expires_in: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
struct CodexDevicePollSuccess {
    authorization_code: String,
    code_verifier: String,
}

#[derive(Debug, Clone, Deserialize)]
struct CodexDeviceTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    #[serde(default)]
    id_token: Option<String>,
    #[serde(default)]
    expires_in: Option<i64>,
}

/// Standard OAuth2 device authorization response (RFC 8628 / xAI Grok).
#[derive(Debug, Clone, Deserialize)]
struct StandardDeviceCodeResponse {
    device_code: String,
    user_code: String,
    #[serde(default)]
    verification_uri: Option<String>,
    #[serde(default)]
    verification_uri_complete: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
    #[serde(default)]
    interval: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
struct StandardDeviceTokenResponse {
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    access_token: Option<String>,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    id_token: Option<String>,
    #[serde(default)]
    expires_in: Option<i64>,
    #[serde(default)]
    token_type: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthDeviceCodeStartResult {
    pub provider_id: i64,
    pub provider_type: String,
    pub flow_id: String,
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderOAuthDeviceCodePollInput {
    pub flow_id: String,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthDeviceCodePollResult {
    pub completed: bool,
    pub slow_down: bool,
    pub provider_id: i64,
    pub provider_type: String,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthDeviceCodeCancelResult {
    pub cancelled: bool,
}

fn parse_codex_device_interval(value: Option<&serde_json::Value>) -> u64 {
    let parsed = match value {
        Some(serde_json::Value::Number(number)) => number.as_u64(),
        Some(serde_json::Value::String(text)) => text.trim().parse::<u64>().ok(),
        _ => None,
    };
    bounded_device_interval(parsed.unwrap_or(5))
}

fn bounded_device_interval(interval: u64) -> u64 {
    interval
        .clamp(1, OAUTH_DEVICE_INTERVAL_MAX_SECS)
        .saturating_add(CODEX_DEVICE_POLLING_SAFETY_MARGIN_SECS)
}

fn supports_device_code_login(cli_key: &str) -> bool {
    matches!(cli_key, "codex" | "grok")
}

fn validate_device_expires_in(seconds: u64, context: &str) -> Result<u64, String> {
    if !(1..=OAUTH_DEVICE_EXPIRES_IN_MAX_SECS).contains(&seconds) {
        return Err(format!("{context} returned invalid expires_in"));
    }
    Ok(seconds)
}

fn compute_expires_at_from_secs(expires_in: Option<i64>) -> Result<i64, String> {
    let seconds =
        expires_in.ok_or_else(|| "OAuth token response missing expires_in".to_string())?;
    if !(1..=OAUTH_TOKEN_EXPIRES_IN_MAX_SECS).contains(&seconds) {
        return Err("OAuth token response returned invalid expires_in".to_string());
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "SYSTEM_ERROR: system clock is before Unix epoch".to_string())?
        .as_secs();
    let now = i64::try_from(now).map_err(|_| "SYSTEM_ERROR: system clock overflow".to_string())?;
    now.checked_add(seconds)
        .ok_or_else(|| "OAuth token expiry overflow".to_string())
}

fn unix_now() -> Result<i64, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "SYSTEM_ERROR: system clock is before Unix epoch".to_string())?
        .as_secs();
    i64::try_from(now).map_err(|_| "SYSTEM_ERROR: system clock overflow".to_string())
}

fn device_flow_deadline(expires_in: u64) -> Result<i64, String> {
    let seconds =
        i64::try_from(expires_in).map_err(|_| "OAuth device flow expiry overflow".to_string())?;
    unix_now()?
        .checked_add(seconds)
        .ok_or_else(|| "OAuth device flow expiry overflow".to_string())
}

fn current_device_flow(
    flow_id: &str,
) -> Result<crate::gateway::oauth::DeviceOAuthFlowBinding, String> {
    crate::gateway::oauth::current_device_flow(flow_id, unix_now()?).map_err(Into::into)
}

async fn read_device_json_value(
    response: reqwest::Response,
    context: &str,
) -> Result<(reqwest::StatusCode, Option<serde_json::Value>), String> {
    let status = response.status();
    let content_type_is_json = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(';')
                .next()
                .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/json"))
        });
    let body = crate::shared::http_body::read_text_with_limit(
        response,
        OAUTH_DEVICE_RESPONSE_BODY_LIMIT,
        context,
    )
    .await
    .map_err(|error| {
        if error.contains("body exceeds") {
            format!("{context} body exceeds {OAUTH_DEVICE_RESPONSE_BODY_LIMIT} bytes")
        } else {
            format!("{context} body read failed")
        }
    })?;
    if body.trim().is_empty() {
        return Ok((status, None));
    }
    if !content_type_is_json {
        return Err(format!("{context} returned a non-JSON response"));
    }
    let payload = serde_json::from_str::<serde_json::Value>(&body)
        .map_err(|_| format!("{context} returned invalid JSON"))?;
    if !payload.is_object() {
        return Err(format!("{context} JSON must be an object"));
    }
    Ok((status, Some(payload)))
}

async fn codex_exchange_device_code_for_tokens(
    client: &reqwest::Client,
    client_id: &str,
    authorization_code: &str,
    code_verifier: &str,
) -> Result<CodexDeviceTokenResponse, String> {
    let response = client
        .post("https://auth.openai.com/oauth/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", authorization_code),
            ("redirect_uri", CODEX_DEVICE_REDIRECT_URI),
            ("client_id", client_id),
            ("code_verifier", code_verifier),
        ])
        .send()
        .await
        .map_err(|_| "device token exchange request failed".to_string())?;

    let (status, payload) = read_device_json_value(response, "device token exchange").await?;
    if !status.is_success() {
        return Err(format!("device token exchange failed: {status}"));
    }
    let payload = serde_json::from_value::<CodexDeviceTokenResponse>(
        payload.ok_or_else(|| "device token exchange returned an empty response".to_string())?,
    )
    .map_err(|_| "device token exchange returned invalid fields".to_string())?;
    if payload.access_token.trim().is_empty() {
        return Err("device token exchange missing access_token".to_string());
    }
    Ok(payload)
}

pub(crate) async fn start_device_flow(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    provider_id: i64,
    proxy_override: Option<super::ProviderProxyOverrideInput>,
) -> Result<ProviderOAuthDeviceCodeStartResult, String> {
    let db = ensure_db_ready(app, db_state).await?;
    let provider_cli_key =
        blocking::run("provider_oauth_start_device_flow_load_provider_cli_key", {
            let db = db.clone();
            move || {
                providers::cli_key_by_id(&db, provider_id)?.ok_or_else(|| {
                    crate::shared::error::AppError::from(
                        "DB_NOT_FOUND: provider not found".to_string(),
                    )
                })
            }
        })
        .await
        .map_err(Into::<String>::into)?;

    if !supports_device_code_login(&provider_cli_key) {
        return Err(format!(
            "SEC_INVALID_INPUT: device code login is only supported for codex/grok providers (provider_id={provider_id}, cli_key={provider_cli_key})"
        ));
    }

    let adapter = crate::gateway::oauth::registry::global_registry()
        .get_by_cli_key(&provider_cli_key)
        .ok_or_else(|| format!("no OAuth adapter for cli_key={provider_cli_key}"))?;
    let endpoints = adapter.endpoints();
    let route = super::provider_proxy_route(&db, provider_id, proxy_override).await?;
    let client = crate::gateway::oauth::build_default_oauth_http_client(&route)?;
    let flow_id = crate::gateway::oauth::begin_flow_lifecycle().flow_id;

    if provider_cli_key == "grok" {
        return start_grok_device_flow(provider_id, adapter, endpoints, &client, flow_id, route)
            .await;
    }

    // Codex proprietary device-auth API
    let response = client
        .post(CODEX_DEVICE_AUTH_USERCODE_URL)
        .header("Content-Type", "application/json")
        .json(&serde_json::json!({ "client_id": endpoints.client_id }))
        .send()
        .await
        .map_err(|_| "device code request failed".to_string())?;

    let (status, payload) = read_device_json_value(response, "device code response").await?;
    if !status.is_success() {
        return Err(format!("device code request failed: {status}"));
    }
    let payload = serde_json::from_value::<CodexDeviceCodeResponse>(
        payload.ok_or_else(|| "device code response was empty".to_string())?,
    )
    .map_err(|_| "device code response returned invalid fields".to_string())?;
    if payload.device_auth_id.trim().is_empty() || payload.user_code.trim().is_empty() {
        return Err("device code response missing required fields".to_string());
    }

    let expires_in = validate_device_expires_in(
        payload
            .expires_in
            .unwrap_or(CODEX_DEVICE_CODE_DEFAULT_EXPIRES_IN),
        "device code response",
    )
    .inspect_err(|_| {
        crate::gateway::oauth::cancel_flow(&flow_id);
    })?;
    let interval = parse_codex_device_interval(payload.interval.as_ref());

    let result = ProviderOAuthDeviceCodeStartResult {
        provider_id,
        provider_type: adapter.provider_type().to_string(),
        flow_id,
        device_code: payload.device_auth_id,
        user_code: payload.user_code,
        verification_uri: CODEX_DEVICE_VERIFICATION_URL.to_string(),
        expires_in,
        interval,
    };
    crate::gateway::oauth::bind_device_flow(
        &result.flow_id,
        crate::gateway::oauth::DeviceOAuthFlowBinding {
            proxy_route: route,
            provider_id,
            cli_key: provider_cli_key,
            provider_type: result.provider_type.clone(),
            device_code: result.device_code.clone(),
            user_code: result.user_code.clone(),
            deadline_unix: device_flow_deadline(result.expires_in)?,
        },
    )
    .map_err(String::from)?;
    Ok(result)
}

async fn start_grok_device_flow(
    provider_id: i64,
    adapter: &dyn crate::gateway::oauth::provider_trait::OAuthProvider,
    endpoints: &crate::gateway::oauth::provider_trait::OAuthEndpoints,
    client: &reqwest::Client,
    flow_id: String,
    proxy_route: super::ResolvedProxyRoute,
) -> Result<ProviderOAuthDeviceCodeStartResult, String> {
    use crate::gateway::oauth::adapters::grok::{
        grok_client_version, GROK_CLIENT_SURFACE_UI, GROK_DEVICE_AUTHORIZATION_URL,
        GROK_OAUTH_REFERRER,
    };

    let scope = endpoints.scopes.join(" ");
    let client_version = grok_client_version();
    // Match grok-build device-code request: referrer + x-grok-client-* headers.
    let response = client
        .post(GROK_DEVICE_AUTHORIZATION_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("Accept", "application/json")
        .header("x-grok-client-version", client_version.as_str())
        .header("x-grok-client-surface", GROK_CLIENT_SURFACE_UI)
        .form(&[
            ("client_id", endpoints.client_id.as_str()),
            ("scope", scope.as_str()),
            ("referrer", GROK_OAUTH_REFERRER),
        ])
        .send()
        .await
        .map_err(|_| "grok device code request failed".to_string())?;

    let (status, payload) = read_device_json_value(response, "grok device code response").await?;
    if !status.is_success() {
        return Err(format!("grok device code request failed: {status}"));
    }
    let payload = serde_json::from_value::<StandardDeviceCodeResponse>(
        payload.ok_or_else(|| "grok device code response was empty".to_string())?,
    )
    .map_err(|_| "grok device code response returned invalid fields".to_string())?;
    if payload.device_code.trim().is_empty() || payload.user_code.trim().is_empty() {
        return Err("grok device code response missing required fields".to_string());
    }

    let verification_uri = payload
        .verification_uri
        .as_deref()
        .or(payload.verification_uri_complete.as_deref())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .ok_or_else(|| "grok device code response missing verification_uri".to_string())?
        .to_string();

    let expires_in = validate_device_expires_in(
        payload
            .expires_in
            .unwrap_or(GROK_DEVICE_CODE_DEFAULT_EXPIRES_IN),
        "grok device code response",
    )
    .inspect_err(|_| {
        crate::gateway::oauth::cancel_flow(&flow_id);
    })?;
    let interval = bounded_device_interval(
        payload
            .interval
            .unwrap_or(GROK_DEVICE_CODE_DEFAULT_INTERVAL_SECS),
    );

    let result = ProviderOAuthDeviceCodeStartResult {
        provider_id,
        provider_type: adapter.provider_type().to_string(),
        flow_id,
        device_code: payload.device_code,
        user_code: payload.user_code,
        verification_uri,
        expires_in,
        interval,
    };
    crate::gateway::oauth::bind_device_flow(
        &result.flow_id,
        crate::gateway::oauth::DeviceOAuthFlowBinding {
            proxy_route,
            provider_id,
            cli_key: "grok".to_string(),
            provider_type: result.provider_type.clone(),
            device_code: result.device_code.clone(),
            user_code: result.user_code.clone(),
            deadline_unix: device_flow_deadline(result.expires_in)?,
        },
    )
    .map_err(String::from)?;
    Ok(result)
}

pub(crate) async fn poll_device_flow(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    input: ProviderOAuthDeviceCodePollInput,
) -> Result<ProviderOAuthDeviceCodePollResult, String> {
    let flow_id = input.flow_id.trim();
    if flow_id.is_empty() {
        return Err("SEC_INVALID_INPUT: invalid flow_id".to_string());
    }
    let binding = current_device_flow(flow_id)?;
    let provider_id = binding.provider_id;
    let db = ensure_db_ready(app.clone(), db_state).await?;
    let provider_cli_key =
        blocking::run("provider_oauth_poll_device_flow_load_provider_cli_key", {
            let db = db.clone();
            move || {
                providers::cli_key_by_id(&db, provider_id)?.ok_or_else(|| {
                    crate::shared::error::AppError::from(
                        "DB_NOT_FOUND: provider not found".to_string(),
                    )
                })
            }
        })
        .await
        .map_err(Into::<String>::into)?;

    if provider_cli_key != binding.cli_key {
        crate::gateway::oauth::cancel_flow(flow_id);
        return Err("OAuth device flow provider ownership changed".to_string());
    }

    let adapter = crate::gateway::oauth::registry::global_registry()
        .get_by_cli_key(&binding.cli_key)
        .ok_or_else(|| format!("no OAuth adapter for cli_key={}", binding.cli_key))?;
    if adapter.provider_type() != binding.provider_type {
        crate::gateway::oauth::cancel_flow(flow_id);
        return Err("OAuth device flow provider type changed".to_string());
    }
    let endpoints = adapter.endpoints();
    let client = crate::gateway::oauth::build_default_oauth_http_client(&binding.proxy_route)?;

    let oauth_token_set = if binding.cli_key == "grok" {
        match poll_grok_device_token(
            &client,
            endpoints.token_url,
            &endpoints.client_id,
            &binding.device_code,
            flow_id,
        )
        .await?
        {
            DeviceTokenPollOutcome::Pending => {
                current_device_flow(flow_id)?;
                return Ok(ProviderOAuthDeviceCodePollResult {
                    completed: false,
                    slow_down: false,
                    provider_id,
                    provider_type: adapter.provider_type().to_string(),
                    expires_at: None,
                });
            }
            DeviceTokenPollOutcome::SlowDown => {
                current_device_flow(flow_id)?;
                return Ok(ProviderOAuthDeviceCodePollResult {
                    completed: false,
                    slow_down: true,
                    provider_id,
                    provider_type: adapter.provider_type().to_string(),
                    expires_at: None,
                });
            }
            DeviceTokenPollOutcome::Complete(token_set) => token_set,
        }
    } else {
        let poll_response = client
            .post(CODEX_DEVICE_AUTH_TOKEN_URL)
            .header("Content-Type", "application/json")
            .json(&serde_json::json!({
                "device_auth_id": binding.device_code,
                "user_code": binding.user_code,
            }))
            .send()
            .await
            .map_err(|_| "device code poll failed".to_string())?;

        current_device_flow(flow_id)?;

        let (status, payload) =
            read_device_json_value(poll_response, "device code poll response").await?;
        current_device_flow(flow_id)?;
        if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::NOT_FOUND {
            return Ok(ProviderOAuthDeviceCodePollResult {
                completed: false,
                slow_down: false,
                provider_id,
                provider_type: adapter.provider_type().to_string(),
                expires_at: None,
            });
        }
        if status == reqwest::StatusCode::GONE {
            crate::gateway::oauth::cancel_flow(flow_id);
            return Err("Device code 已过期，请重新开始登录。".to_string());
        }
        if !status.is_success() {
            crate::gateway::oauth::cancel_flow(flow_id);
            return Err(format!("device code poll failed: {status}"));
        }

        let success = serde_json::from_value::<CodexDevicePollSuccess>(
            payload.ok_or_else(|| "device code poll response was empty".to_string())?,
        )
        .map_err(|_| "device code poll response returned invalid fields".to_string())?;
        if success.authorization_code.trim().is_empty() || success.code_verifier.trim().is_empty() {
            return Err("device code poll response missing required fields".to_string());
        }

        current_device_flow(flow_id)?;

        let token_set = codex_exchange_device_code_for_tokens(
            &client,
            &endpoints.client_id,
            &success.authorization_code,
            &success.code_verifier,
        )
        .await?;

        crate::gateway::oauth::provider_trait::OAuthTokenSet {
            access_token: token_set.access_token,
            refresh_token: token_set.refresh_token,
            expires_at: Some(compute_expires_at_from_secs(token_set.expires_in)?),
            id_token: token_set.id_token,
        }
    };

    let (effective_token, id_token) =
        adapter.resolve_effective_token(&oauth_token_set, oauth_token_set.id_token.as_deref());
    let token_expires_at = oauth_token_set.expires_at;
    let provider_type = adapter.provider_type();
    let email = extract_oauth_email(&binding.cli_key, id_token.as_deref());
    current_device_flow(flow_id)?;
    let flow_id = flow_id.to_string();
    let bound_cli_key = binding.cli_key.clone();
    let completion_binding = binding.clone();

    let probe_mutation_guard =
        crate::app::provider_service::begin_provider_availability_probe_mutation(&app, provider_id)
            .await;
    blocking::run("provider_oauth_poll_device_flow_save", move || {
        let _probe_mutation_guard = probe_mutation_guard;
        crate::gateway::oauth::complete_current_device_flow(
            &flow_id,
            &completion_binding,
            unix_now()?,
            || {
                let current_cli_key =
                    providers::cli_key_by_id(&db, provider_id)?.ok_or_else(|| {
                        crate::shared::error::AppError::from(
                            "DB_NOT_FOUND: provider not found".to_string(),
                        )
                    })?;
                if current_cli_key != bound_cli_key {
                    return Err("OAuth device flow provider ownership changed"
                        .to_string()
                        .into());
                }
                crate::providers::update_oauth_tokens(
                    &db,
                    provider_id,
                    "oauth",
                    provider_type,
                    &effective_token,
                    oauth_token_set.refresh_token.as_deref(),
                    id_token.as_deref(),
                    endpoints.token_url,
                    &endpoints.client_id,
                    endpoints.client_secret.as_deref(),
                    token_expires_at,
                    email.as_deref(),
                )
            },
        )
    })
    .await
    .map_err(Into::<String>::into)?;

    crate::domain::provider_oauth_limits::emit_updated(&app, vec![provider_id]);
    crate::gateway::events::emit_gateway_log(
        &app,
        "info",
        "OAUTH_DEVICE_LOGIN_OK",
        format!("OAuth 设备码登录成功：provider_id={provider_id} type={provider_type}"),
    );

    Ok(ProviderOAuthDeviceCodePollResult {
        completed: true,
        slow_down: false,
        provider_id,
        provider_type: provider_type.to_string(),
        expires_at: token_expires_at,
    })
}

/// Poll xAI token endpoint for RFC 8628 device authorization.
#[derive(Debug)]
enum DeviceTokenPollOutcome {
    Pending,
    SlowDown,
    Complete(crate::gateway::oauth::provider_trait::OAuthTokenSet),
}

async fn poll_grok_device_token(
    client: &reqwest::Client,
    token_url: &str,
    client_id: &str,
    device_code: &str,
    flow_id: &str,
) -> Result<DeviceTokenPollOutcome, String> {
    use crate::gateway::oauth::adapters::grok::{grok_client_version, GROK_CLIENT_SURFACE_UI};

    let client_version = grok_client_version();
    // Match grok-build device-token poll identity headers.
    let response = client
        .post(token_url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("Accept", "application/json")
        .header("x-grok-client-version", client_version.as_str())
        .header("x-grok-client-surface", GROK_CLIENT_SURFACE_UI)
        .form(&[
            ("grant_type", OAUTH_DEVICE_CODE_GRANT_TYPE),
            ("device_code", device_code),
            ("client_id", client_id),
        ])
        .send()
        .await
        .map_err(|_| "grok device token poll failed".to_string())?;

    ensure_current_oauth_flow(flow_id)?;

    let (status, payload) =
        read_device_json_value(response, "grok device token poll response").await?;
    let payload = serde_json::from_value::<StandardDeviceTokenResponse>(
        payload.ok_or_else(|| "grok device token poll response was empty".to_string())?,
    )
    .map_err(|_| "grok device token poll response returned invalid fields".to_string())?;

    if let Some(error) = payload
        .error
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty())
    {
        match error {
            "authorization_pending" => return Ok(DeviceTokenPollOutcome::Pending),
            "slow_down" => return Ok(DeviceTokenPollOutcome::SlowDown),
            "expired_token" => {
                crate::gateway::oauth::cancel_flow(flow_id);
                return Err("Device code 已过期，请重新开始登录。".to_string());
            }
            "access_denied" => {
                crate::gateway::oauth::cancel_flow(flow_id);
                return Err("设备码授权被拒绝。".to_string());
            }
            _ => {
                crate::gateway::oauth::cancel_flow(flow_id);
                return Err("grok device token request was rejected".to_string());
            }
        }
    }

    if !status.is_success() {
        crate::gateway::oauth::cancel_flow(flow_id);
        return Err(format!(
            "grok device token poll failed: {status} (no access_token)"
        ));
    }

    let access_token = payload
        .access_token
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .ok_or_else(|| {
            crate::gateway::oauth::cancel_flow(flow_id);
            "grok device token response missing access_token".to_string()
        })?
        .to_string();
    if !payload
        .token_type
        .as_deref()
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("bearer"))
    {
        crate::gateway::oauth::cancel_flow(flow_id);
        return Err("grok device token response has invalid token_type".to_string());
    }

    let expires_at = compute_expires_at_from_secs(payload.expires_in).inspect_err(|_| {
        crate::gateway::oauth::cancel_flow(flow_id);
    })?;
    Ok(DeviceTokenPollOutcome::Complete(
        crate::gateway::oauth::provider_trait::OAuthTokenSet {
            access_token,
            refresh_token: payload.refresh_token,
            expires_at: Some(expires_at),
            id_token: payload.id_token,
        },
    ))
}

pub(crate) fn cancel_device_flow(
    flow_id: String,
) -> Result<ProviderOAuthDeviceCodeCancelResult, String> {
    if flow_id.trim().is_empty() {
        return Ok(ProviderOAuthDeviceCodeCancelResult { cancelled: false });
    }

    Ok(ProviderOAuthDeviceCodeCancelResult {
        cancelled: crate::gateway::oauth::cancel_flow(flow_id.trim()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn spawn_json_response(
        status: &str,
        body: String,
    ) -> (String, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("bind server");
        let addr = listener.local_addr().expect("server addr");
        let status = status.to_string();
        let task = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept request");
            let mut request = vec![0_u8; 4096];
            let _ = stream.read(&mut request).await;
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("write response");
        });
        (format!("http://{addr}/token"), task)
    }

    async fn poll_grok_fixture(
        status: &str,
        body: serde_json::Value,
    ) -> (String, Result<DeviceTokenPollOutcome, String>) {
        let lifecycle = crate::gateway::oauth::begin_flow_lifecycle();
        let flow_id = lifecycle.flow_id;
        let (url, server) = spawn_json_response(status, body.to_string()).await;
        let client = reqwest::Client::builder()
            .no_proxy()
            .build()
            .expect("client");
        let result = poll_grok_device_token(&client, &url, "client", "device", &flow_id).await;
        server.await.expect("server task");
        (flow_id, result)
    }

    #[test]
    fn device_interval_is_clamped_and_overflow_safe() {
        assert_eq!(bounded_device_interval(0), 4);
        assert_eq!(bounded_device_interval(5), 8);
        assert_eq!(bounded_device_interval(u64::MAX), 63);
        assert_eq!(
            parse_codex_device_interval(Some(&serde_json::json!(u64::MAX))),
            63
        );
        assert!(validate_device_expires_in(0, "fixture").is_err());
        assert_eq!(
            validate_device_expires_in(OAUTH_DEVICE_EXPIRES_IN_MAX_SECS, "fixture")
                .expect("max device expiry"),
            OAUTH_DEVICE_EXPIRES_IN_MAX_SECS
        );
        assert!(validate_device_expires_in(u64::MAX, "fixture").is_err());
        assert!(compute_expires_at_from_secs(None).is_err());
        assert!(compute_expires_at_from_secs(Some(0)).is_err());
        assert!(compute_expires_at_from_secs(Some(-1)).is_err());
        assert!(compute_expires_at_from_secs(Some(i64::MAX)).is_err());
        assert!(compute_expires_at_from_secs(Some(3600)).is_ok());
    }

    #[tokio::test]
    async fn device_response_body_is_bounded_without_leaking_remote_content() {
        let secret = "SYNTHETIC_SECRET";
        let body = format!(
            "{{\"payload\":\"{}{}\"}}",
            "x".repeat(OAUTH_DEVICE_RESPONSE_BODY_LIMIT),
            secret
        );
        let (url, server) = spawn_json_response("200 OK", body).await;
        let response = reqwest::Client::builder()
            .no_proxy()
            .build()
            .expect("client")
            .get(url)
            .send()
            .await
            .expect("response");
        let error = read_device_json_value(response, "device fixture")
            .await
            .expect_err("oversized body must fail");
        server.await.expect("server task");
        assert!(error.contains("body exceeds"));
        assert!(!error.contains(secret));
    }

    #[tokio::test]
    async fn grok_device_poll_handles_pending_expired_denied_and_success_ownership() {
        let _guard = crate::gateway::oauth::oauth_flow_test_lock().await;
        let (pending_flow, pending) = poll_grok_fixture(
            "400 Bad Request",
            serde_json::json!({"error":"authorization_pending"}),
        )
        .await;
        assert!(matches!(
            pending.expect("pending result"),
            DeviceTokenPollOutcome::Pending
        ));
        assert!(crate::gateway::oauth::is_current_flow(&pending_flow));

        let (slow_flow, slow) =
            poll_grok_fixture("400 Bad Request", serde_json::json!({"error":"slow_down"})).await;
        assert!(matches!(
            slow.expect("slow_down result"),
            DeviceTokenPollOutcome::SlowDown
        ));
        assert!(crate::gateway::oauth::is_current_flow(&slow_flow));
        crate::gateway::oauth::cancel_flow(&slow_flow);

        let (expired_flow, expired) = poll_grok_fixture(
            "400 Bad Request",
            serde_json::json!({"error":"expired_token", "error_description":"SYNTHETIC_SECRET"}),
        )
        .await;
        let error = expired.expect_err("expired must fail");
        assert!(error.contains("已过期"));
        assert!(!error.contains("SYNTHETIC_SECRET"));
        assert!(!crate::gateway::oauth::is_current_flow(&expired_flow));

        let (denied_flow, denied) = poll_grok_fixture(
            "400 Bad Request",
            serde_json::json!({"error":"access_denied"}),
        )
        .await;
        assert!(denied.expect_err("denied must fail").contains("被拒绝"));
        assert!(!crate::gateway::oauth::is_current_flow(&denied_flow));

        let (success_flow, success) = poll_grok_fixture(
            "200 OK",
            serde_json::json!({
                "access_token":"SYNTHETIC_ACCESS_TOKEN",
                "refresh_token":"SYNTHETIC_REFRESH_TOKEN",
                "token_type":"Bearer",
                "expires_in":3600
            }),
        )
        .await;
        let DeviceTokenPollOutcome::Complete(token) = success.expect("success result") else {
            panic!("expected completed token response");
        };
        assert_eq!(token.access_token, "SYNTHETIC_ACCESS_TOKEN");
        assert_eq!(
            token.refresh_token.as_deref(),
            Some("SYNTHETIC_REFRESH_TOKEN")
        );
        assert!(token.expires_at.is_some());
        assert!(crate::gateway::oauth::is_current_flow(&success_flow));
        crate::gateway::oauth::cancel_flow(&success_flow);
    }

    #[tokio::test]
    async fn grok_device_poll_rejects_invalid_token_type_and_cancels_flow() {
        let _guard = crate::gateway::oauth::oauth_flow_test_lock().await;
        let (flow_id, result) = poll_grok_fixture(
            "200 OK",
            serde_json::json!({"access_token":"SYNTHETIC_SECRET", "token_type":"MAC"}),
        )
        .await;
        let error = result.expect_err("invalid token type must fail");
        assert!(error.contains("invalid token_type"));
        assert!(!error.contains("SYNTHETIC_SECRET"));
        assert!(!crate::gateway::oauth::is_current_flow(&flow_id));
    }

    #[tokio::test]
    async fn grok_device_poll_rejects_invalid_token_expiry_and_cancels_flow() {
        let _guard = crate::gateway::oauth::oauth_flow_test_lock().await;
        for expires_in in [0_i64, -1, OAUTH_TOKEN_EXPIRES_IN_MAX_SECS + 1] {
            let (flow_id, result) = poll_grok_fixture(
                "200 OK",
                serde_json::json!({
                    "access_token":"SYNTHETIC_SECRET",
                    "token_type":"Bearer",
                    "expires_in": expires_in
                }),
            )
            .await;
            let error = result.expect_err("invalid token expiry must fail");
            assert!(error.contains("invalid expires_in"));
            assert!(!error.contains("SYNTHETIC_SECRET"));
            assert!(!crate::gateway::oauth::is_current_flow(&flow_id));
        }

        let (flow_id, result) = poll_grok_fixture(
            "200 OK",
            serde_json::json!({"access_token":"SYNTHETIC_SECRET", "token_type":"Bearer"}),
        )
        .await;
        assert!(result
            .expect_err("missing token expiry must fail")
            .contains("missing expires_in"));
        assert!(!crate::gateway::oauth::is_current_flow(&flow_id));
    }
}
