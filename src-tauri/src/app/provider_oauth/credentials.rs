use crate::app_state::{ensure_db_ready, DbInitState};
use crate::blocking;

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthRefreshResult {
    pub success: bool,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthDisconnectResult {
    pub success: bool,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub(crate) struct ProviderOAuthStatusResult {
    pub connected: bool,
    pub provider_type: Option<String>,
    pub email: Option<String>,
    pub expires_at: Option<i64>,
    pub has_refresh_token: Option<bool>,
}

pub(crate) async fn refresh(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    provider_id: i64,
    proxy_override: Option<super::ProviderProxyOverrideInput>,
) -> Result<ProviderOAuthRefreshResult, String> {
    let db = ensure_db_ready(app.clone(), db_state).await?;

    let details = blocking::run("provider_oauth_refresh_load", {
        let db = db.clone();
        move || crate::providers::get_oauth_details(&db, provider_id)
    })
    .await
    .map_err(Into::<String>::into)?;

    let token_uri = details
        .oauth_token_uri
        .as_deref()
        .ok_or("provider missing token_uri")?
        .to_string();
    let client_id = details
        .oauth_client_id
        .as_deref()
        .ok_or("provider missing client_id")?
        .to_string();
    let refresh_token = details
        .oauth_refresh_token
        .as_deref()
        .ok_or("provider missing refresh_token")?
        .to_string();

    let route = super::provider_proxy_route(&db, provider_id, proxy_override).await?;
    let client = crate::gateway::oauth::build_default_oauth_http_client(&route)?;
    let token_set = crate::gateway::oauth::refresh::refresh_provider_token_with_retry(
        &client,
        &token_uri,
        &client_id,
        details.oauth_client_secret.as_deref(),
        &refresh_token,
    )
    .await
    .map_err(|e| format!("token refresh failed: {e}"))?;

    // Resolve effective token via validated adapter.
    let adapter = crate::gateway::oauth::registry::resolve_oauth_adapter_for_details(&details)?;
    let (effective_token, id_token) =
        adapter.resolve_effective_token(&token_set, details.oauth_id_token.as_deref());

    let new_refresh_token = token_set
        .refresh_token
        .as_deref()
        .or(Some(refresh_token.as_str()))
        .map(str::to_string);
    let oauth_provider_type = if details.oauth_provider_type.trim().is_empty() {
        adapter.provider_type().to_string()
    } else {
        details.oauth_provider_type.clone()
    };
    let oauth_client_secret = details.oauth_client_secret.clone();
    let oauth_email = details.oauth_email.clone();
    let expires_at = token_set.expires_at;
    let expected_last_refreshed_at = details.oauth_last_refreshed_at;

    let probe_mutation_guard =
        crate::app::provider_service::begin_provider_availability_probe_mutation(&app, provider_id)
            .await;
    let persisted = blocking::run("provider_oauth_refresh_save", move || {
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
    })
    .await
    .map_err(Into::<String>::into)?;
    if !persisted {
        return Err(format!(
            "OAUTH_REFRESH_CONFLICT: provider_id={provider_id} tokens updated concurrently; retry refresh"
        ));
    }

    Ok(ProviderOAuthRefreshResult {
        success: true,
        expires_at: token_set.expires_at,
    })
}

pub(crate) async fn disconnect(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    provider_id: i64,
) -> Result<ProviderOAuthDisconnectResult, String> {
    let db = ensure_db_ready(app.clone(), db_state).await?;
    let probe_mutation_guard =
        crate::app::provider_service::begin_provider_availability_probe_mutation(&app, provider_id)
            .await;
    blocking::run("provider_oauth_disconnect", move || {
        let _probe_mutation_guard = probe_mutation_guard;
        crate::providers::clear_oauth(&db, provider_id)
    })
    .await
    .map_err(Into::<String>::into)?;
    crate::domain::provider_oauth_limits::emit_updated(&app, vec![provider_id]);
    Ok(ProviderOAuthDisconnectResult { success: true })
}

pub(crate) async fn status(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    provider_id: i64,
) -> Result<ProviderOAuthStatusResult, String> {
    let db = ensure_db_ready(app, db_state).await?;
    let result = blocking::run("provider_oauth_status", move || {
        crate::providers::get_oauth_details(&db, provider_id)
    })
    .await;

    match result {
        Ok(details) => Ok(ProviderOAuthStatusResult {
            connected: true,
            provider_type: Some(details.oauth_provider_type),
            email: details.oauth_email,
            expires_at: details.oauth_expires_at,
            has_refresh_token: Some(details.oauth_refresh_token.is_some()),
        }),
        Err(e) => {
            let err_str = e.to_string();
            // DB_NOT_FOUND = provider exists but has no OAuth tokens → expected disconnected state.
            // Any other error (DB_ERROR, INTERNAL_ERROR) is a real failure that must surface.
            if err_str.starts_with("DB_NOT_FOUND") {
                Ok(ProviderOAuthStatusResult {
                    connected: false,
                    provider_type: None,
                    email: None,
                    expires_at: None,
                    has_refresh_token: None,
                })
            } else {
                tracing::warn!(
                    provider_id,
                    "provider_oauth_status unexpected error: {err_str}"
                );
                Err(format!("provider_oauth_status failed: {err_str}"))
            }
        }
    }
}
