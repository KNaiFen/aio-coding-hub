use super::{ensure_current_oauth_flow, extract_oauth_email};
use crate::app_state::{ensure_db_ready, DbInitState};
use crate::{blocking, providers};

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthStartFlowResult {
    pub success: bool,
    pub provider_id: i64,
    pub provider_type: String,
    pub expires_at: Option<i64>,
}

fn build_oauth_authorize_url(
    endpoints: &crate::gateway::oauth::provider_trait::OAuthEndpoints,
    redirect_uri: &str,
    oauth_state: &str,
    code_challenge: &str,
    extra_params: &[(&'static str, &'static str)],
) -> String {
    let scopes = endpoints.scopes.join(" ");
    let mut authorize_url = format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256",
        endpoints.auth_url,
        crate::gateway::util::encode_url_component(&endpoints.client_id),
        crate::gateway::util::encode_url_component(redirect_uri),
        crate::gateway::util::encode_url_component(&scopes),
        crate::gateway::util::encode_url_component(oauth_state),
        crate::gateway::util::encode_url_component(code_challenge),
    );

    for (key, value) in extra_params {
        authorize_url.push('&');
        authorize_url.push_str(&crate::gateway::util::encode_url_component(key));
        authorize_url.push('=');
        authorize_url.push_str(&crate::gateway::util::encode_url_component(value));
    }

    authorize_url
}

pub(crate) async fn start_flow(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    cli_key: String,
    provider_id: i64,
    proxy_override: Option<super::ProviderProxyOverrideInput>,
) -> Result<ProviderOAuthStartFlowResult, String> {
    let db = ensure_db_ready(app.clone(), db_state).await?;
    let provider_cli_key = blocking::run("provider_oauth_start_flow_load_provider_cli_key", {
        let db = db.clone();
        move || {
            providers::cli_key_by_id(&db, provider_id)?.ok_or_else(|| {
                crate::shared::error::AppError::from("DB_NOT_FOUND: provider not found".to_string())
            })
        }
    })
    .await
    .map_err(Into::<String>::into)?;

    if provider_cli_key != cli_key {
        return Err(format!(
            "SEC_INVALID_INPUT: provider cli_key mismatch for provider_id={provider_id} (expected={provider_cli_key}, got={cli_key})"
        ));
    }

    let route = super::provider_proxy_route(&db, provider_id, proxy_override).await?;
    let client = crate::gateway::oauth::build_default_oauth_http_client(&route)?;

    // 1. Lookup OAuth provider adapter from registry
    let adapter = crate::gateway::oauth::registry::global_registry()
        .get_by_cli_key(&provider_cli_key)
        .ok_or_else(|| format!("no OAuth adapter for cli_key={provider_cli_key}"))?;

    let endpoints = adapter.endpoints();

    // 2. Generate PKCE pair
    let pkce = crate::gateway::oauth::pkce::generate_pkce_pair();

    // 3. Generate random state
    use rand::RngCore;
    let mut state_bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut state_bytes);
    let oauth_state = base64::Engine::encode(
        &base64::engine::general_purpose::URL_SAFE_NO_PAD,
        state_bytes,
    );

    // 3b. Cancel any prior pending OAuth flow so its listener is dropped (frees port).
    let flow_lifecycle = crate::gateway::oauth::begin_flow_lifecycle();
    let flow_id = flow_lifecycle.flow_id;
    let mut abort_rx = flow_lifecycle.abort_rx;

    // 4. Bind callback listener
    let listener = crate::gateway::oauth::callback_server::bind_callback_listener(
        endpoints.default_callback_port,
    )
    .await
    .map_err(|e| format!("failed to bind callback listener: {e}"))?;

    let redirect_uri =
        crate::gateway::oauth::provider_trait::make_redirect_uri(endpoints, listener.port);

    // 5. Build authorize URL
    // 对齐官方 Codex 登录 URL 形状，不再强制追加 prompt=login。
    // 这样可避免偏离上游登录流，降低浏览器端 unknown_error 风险。
    let authorize_url = build_oauth_authorize_url(
        endpoints,
        &redirect_uri,
        &oauth_state,
        &pkce.code_challenge,
        &adapter.extra_authorize_params(),
    );

    // 6. Open browser
    tauri_plugin_opener::open_url(&authorize_url, None::<&str>)
        .map_err(|e| format!("failed to open OAuth authorize URL: {e}"))?;

    // 7. Wait for callback (300s timeout), but abort if a newer flow cancels us.
    let callback = tokio::select! {
        result = listener.wait_for_callback(&oauth_state, 300) => {
            result.map_err(|e| format!("OAuth callback failed: {e}"))?
        }
        _ = abort_rx.changed() => {
            return Err("OAuth flow cancelled: a new login attempt was started".to_string());
        }
    };

    let code = callback
        .code
        .ok_or("OAuth callback missing authorization code")?;

    ensure_current_oauth_flow(&flow_id)?;

    // 8. Exchange code for tokens
    let token_set = crate::gateway::oauth::token_exchange::exchange_authorization_code(
        &client,
        &crate::gateway::oauth::token_exchange::TokenExchangeRequest {
            token_uri: endpoints.token_url.to_string(),
            client_id: endpoints.client_id.clone(),
            client_secret: endpoints.client_secret.clone(),
            code,
            redirect_uri,
            code_verifier: pkce.code_verifier,
            state: Some(oauth_state),
        },
    )
    .await
    .map_err(|e| format!("token exchange failed: {e}"))?;

    // 9. Resolve effective token
    let (effective_token, id_token) = adapter.resolve_effective_token(&token_set, None);
    let token_expires_at = token_set.expires_at;
    let provider_type = adapter.provider_type();
    let email = extract_oauth_email(&provider_cli_key, id_token.as_deref());

    // 10. Save to provider
    let app_handle = app.clone();
    let probe_mutation_guard =
        crate::app::provider_service::begin_provider_availability_probe_mutation(&app, provider_id)
            .await;
    blocking::run("provider_oauth_start_flow_save", move || {
        let _probe_mutation_guard = probe_mutation_guard;
        crate::gateway::oauth::complete_current_flow(&flow_id, || {
            crate::providers::update_oauth_tokens(
                &db,
                provider_id,
                "oauth",
                provider_type,
                &effective_token,
                token_set.refresh_token.as_deref(),
                id_token.as_deref(),
                endpoints.token_url,
                &endpoints.client_id,
                endpoints.client_secret.as_deref(),
                token_expires_at,
                email.as_deref(),
            )
        })
    })
    .await
    .map_err(Into::<String>::into)?;
    crate::domain::provider_oauth_limits::emit_updated(&app_handle, vec![provider_id]);

    crate::gateway::events::emit_gateway_log(
        &app_handle,
        "info",
        "OAUTH_LOGIN_OK",
        format!("OAuth 登录成功：provider_id={provider_id} type={provider_type}"),
    );

    Ok(ProviderOAuthStartFlowResult {
        success: true,
        provider_id,
        provider_type: provider_type.to_string(),
        expires_at: token_expires_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_oauth_authorize_url_keeps_extra_params_without_forcing_prompt_login() {
        let endpoints = crate::gateway::oauth::provider_trait::OAuthEndpoints {
            auth_url: "https://auth.openai.com/oauth/authorize",
            token_url: "https://auth.openai.com/oauth/token",
            client_id: "client_123".to_string(),
            client_secret: None,
            scopes: vec![
                "openid",
                "profile",
                "email",
                "offline_access",
                "api.connectors.read",
                "api.connectors.invoke",
            ],
            redirect_host: "localhost",
            callback_path: "/auth/callback",
            default_callback_port: 1455,
        };

        let authorize_url = build_oauth_authorize_url(
            &endpoints,
            "http://localhost:1455/auth/callback",
            "state_abc",
            "challenge_xyz",
            &[
                ("id_token_add_organizations", "true"),
                ("codex_cli_simplified_flow", "true"),
                ("originator", "codex_cli_rs"),
            ],
        );

        assert!(authorize_url.contains("response_type=code"));
        assert!(
            authorize_url.contains("redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback")
        );
        assert!(authorize_url.contains(
            "scope=openid%20profile%20email%20offline_access%20api.connectors.read%20api.connectors.invoke"
        ));
        assert!(authorize_url.contains("id_token_add_organizations=true"));
        assert!(authorize_url.contains("codex_cli_simplified_flow=true"));
        assert!(authorize_url.contains("originator=codex_cli_rs"));
        assert!(!authorize_url.contains("prompt=login"));
    }
}
