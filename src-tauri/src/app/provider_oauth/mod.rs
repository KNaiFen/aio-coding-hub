//! Provider OAuth flows, credentials, limits, and shared identity helpers.

pub(crate) mod credentials;
pub(crate) mod device_code;
pub(crate) mod limits;
pub(crate) mod login;
pub(crate) mod reset;

use crate::blocking;
use crate::domain::proxy_presets::ProviderProxyOverrideInput;
use crate::gateway::http_client::{self, ResolvedProxyRoute};
use base64::Engine as _;
use serde::{de::DeserializeOwned, Deserialize};

async fn provider_proxy_route(
    db: &crate::db::Db,
    provider_id: i64,
    proxy_override: Option<ProviderProxyOverrideInput>,
) -> Result<ResolvedProxyRoute, String> {
    if let Some(proxy_override) = proxy_override {
        return Ok(http_client::resolve_provider_override(proxy_override));
    }
    let db = db.clone();
    blocking::run("provider_oauth_proxy_route", move || {
        crate::providers::resolve_provider_proxy_route(&db, provider_id)
    })
    .await
    .map_err(Into::into)
}

#[derive(Debug, Clone, Default, Deserialize)]
struct CodexIdTokenClaims {
    #[serde(default)]
    chatgpt_account_id: Option<String>,
    #[serde(default)]
    email: Option<String>,
    #[serde(default, rename = "https://api.openai.com/auth")]
    openai_auth: Option<CodexOpenAiAuthClaim>,
}

#[derive(Debug, Clone, Default, Deserialize)]
struct JwtEmailClaims {
    #[serde(default)]
    email: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
struct CodexOpenAiAuthClaim {
    #[serde(default)]
    chatgpt_account_id: Option<String>,
}

fn decode_id_token_claims<T: DeserializeOwned>(id_token: &str) -> Option<T> {
    let claims = id_token.split('.').nth(1)?;
    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(claims)
        .ok()?;
    serde_json::from_slice(&decoded).ok()
}

fn extract_codex_identity(id_token: Option<&str>) -> (Option<String>, Option<String>) {
    let claims = id_token.and_then(decode_id_token_claims::<CodexIdTokenClaims>);
    let account_id = claims.as_ref().and_then(|value| {
        value.chatgpt_account_id.clone().or_else(|| {
            value
                .openai_auth
                .as_ref()
                .and_then(|auth| auth.chatgpt_account_id.clone())
        })
    });
    let email = claims.and_then(|value| value.email);
    (account_id, email)
}

fn codex_account_id(id_token: Option<&str>) -> Option<String> {
    extract_codex_identity(id_token)
        .0
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn decode_jwt_email_claim(id_token: &str) -> Option<String> {
    let claims = decode_id_token_claims::<JwtEmailClaims>(id_token)?;
    claims
        .email
        .map(|email| email.trim().to_string())
        .filter(|email| !email.is_empty())
}

fn ensure_current_oauth_flow(flow_id: &str) -> Result<(), String> {
    if crate::gateway::oauth::is_current_flow(flow_id) {
        Ok(())
    } else {
        Err("OAuth flow cancelled: login attempt is no longer current".to_string())
    }
}

/// Best-effort identity extraction across OAuth adapters.
pub(crate) fn extract_oauth_email(cli_key: &str, id_token: Option<&str>) -> Option<String> {
    if cli_key == "codex" {
        return extract_codex_identity(id_token).1;
    }
    id_token.and_then(decode_jwt_email_claim)
}

fn oauth_details_can_refresh(details: &crate::providers::ProviderOAuthDetails) -> bool {
    details
        .oauth_refresh_token
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_some()
        && details
            .oauth_token_uri
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .is_some()
        && details
            .oauth_client_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .is_some()
}

fn effective_oauth_access_token(
    details: &crate::providers::ProviderOAuthDetails,
    adapter: &'static dyn crate::gateway::oauth::provider_trait::OAuthProvider,
) -> Result<String, String> {
    let token_set = crate::gateway::oauth::provider_trait::OAuthTokenSet {
        access_token: details.oauth_access_token.clone(),
        refresh_token: details.oauth_refresh_token.clone(),
        expires_at: details.oauth_expires_at,
        id_token: details.oauth_id_token.clone(),
    };
    let (token, _) = adapter.resolve_effective_token(&token_set, details.oauth_id_token.as_deref());
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("OAuth access token is empty".to_string());
    }
    Ok(token)
}

async fn refresh_oauth_details_for_limits<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    db: &crate::db::Db,
    client: &reqwest::Client,
    details: &crate::providers::ProviderOAuthDetails,
    adapter: &'static dyn crate::gateway::oauth::provider_trait::OAuthProvider,
) -> Result<crate::providers::ProviderOAuthDetails, String> {
    let provider_id = details.id;
    let token_uri = details
        .oauth_token_uri
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or("provider missing token_uri")?
        .to_string();
    let client_id = details
        .oauth_client_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or("provider missing client_id")?
        .to_string();
    let refresh_token = details
        .oauth_refresh_token
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or("provider missing refresh_token")?
        .to_string();

    let token_set = crate::gateway::oauth::refresh::refresh_provider_token_with_retry(
        client,
        &token_uri,
        &client_id,
        details.oauth_client_secret.as_deref(),
        &refresh_token,
    )
    .await
    .map_err(|e| format!("token refresh failed: {e}"))?;

    let (effective_token, id_token) =
        adapter.resolve_effective_token(&token_set, details.oauth_id_token.as_deref());
    if effective_token.trim().is_empty() {
        return Err("token refresh failed: refreshed access_token is empty".to_string());
    }

    let oauth_provider_type = if details.oauth_provider_type.trim().is_empty() {
        adapter.provider_type().to_string()
    } else {
        details.oauth_provider_type.clone()
    };
    let oauth_client_secret = details.oauth_client_secret.clone();
    let oauth_email = details.oauth_email.clone();
    let new_refresh_token = token_set
        .refresh_token
        .as_deref()
        .or(Some(refresh_token.as_str()))
        .map(str::to_string);
    let expires_at = token_set.expires_at;
    let expected_last_refreshed_at = details.oauth_last_refreshed_at;

    let probe_mutation_guard =
        crate::app::provider_service::begin_provider_availability_probe_mutation(app, provider_id)
            .await;
    let persisted = blocking::run("provider_oauth_fetch_limits_refresh_save", {
        let db = db.clone();
        let oauth_provider_type = oauth_provider_type.clone();
        let effective_token = effective_token.clone();
        let id_token = id_token.clone();
        let token_uri = token_uri.clone();
        let client_id = client_id.clone();
        let oauth_client_secret = oauth_client_secret.clone();
        let oauth_email = oauth_email.clone();
        let new_refresh_token = new_refresh_token.clone();
        move || {
            let _probe_mutation_guard = probe_mutation_guard;
            crate::providers::update_oauth_tokens_if_last_refreshed_matches(
                &db,
                provider_id,
                "oauth",
                &oauth_provider_type,
                &effective_token,
                new_refresh_token.as_deref(),
                id_token.as_deref(),
                &token_uri,
                &client_id,
                oauth_client_secret.as_deref(),
                expires_at,
                oauth_email.as_deref(),
                expected_last_refreshed_at,
            )
        }
    })
    .await
    .map_err(Into::<String>::into)?;

    if !persisted {
        tracing::info!(
            provider_id,
            "provider_oauth_fetch_limits: refresh CAS conflict, reloading latest tokens"
        );
    }

    blocking::run("provider_oauth_fetch_limits_reload", {
        let db = db.clone();
        move || crate::providers::get_oauth_details(&db, provider_id)
    })
    .await
    .map_err(Into::<String>::into)
}
