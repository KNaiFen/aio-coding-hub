//! Usage: OAuth credential resolution helpers for `failover_loop`.

use crate::app::provider_availability_probe_runtime::ProviderAvailabilityProbeRuntimeState;
use crate::gateway::oauth::provider_trait::OAuthTokenSet;
use crate::providers::{EffectiveCredential, ProviderOAuthDetails};

pub(super) fn resolve_oauth_adapter_for_provider(
    cli_key: &str,
    provider_id: i64,
    oauth_provider_type: Option<&str>,
) -> crate::shared::error::AppResult<
    &'static dyn crate::gateway::oauth::provider_trait::OAuthProvider,
> {
    crate::gateway::oauth::registry::resolve_oauth_adapter(
        cli_key,
        provider_id,
        oauth_provider_type,
    )
    .map_err(Into::into)
}

/// Resolve the effective API credential for a provider.
/// For `api_key` mode, returns the plaintext key.
/// For `oauth` mode, checks token freshness and refreshes inline if needed.
pub(super) async fn resolve_effective_credential<R: tauri::Runtime>(
    state: &crate::gateway::runtime::GatewayAppState<R>,
    cli_key: &str,
    provider: &crate::providers::ProviderForGateway,
    internal_context: Option<&crate::gateway::InternalGatewayRequestContext>,
) -> crate::shared::error::AppResult<EffectiveCredential> {
    let route = crate::gateway::http_client::resolve_provider_proxy(
        provider.proxy_mode,
        provider.proxy_preset_uuid.as_deref(),
    );
    let client = state.provider_client(&route, false)?;
    let transport = provider.transport_context();
    if let Some(budget) = internal_context.and_then(|ctx| ctx.probe_budget.clone()) {
        return crate::providers::resolve_effective_transport_credential_for_probe(
            &state.db, &client, cli_key, &transport, budget,
        )
        .await;
    }
    let probe_runtime = ProviderAvailabilityProbeRuntimeState::from_app(&state.app);
    crate::providers::resolve_effective_transport_credential_with_probe_runtime(
        &state.db,
        &client,
        cli_key,
        &transport,
        probe_runtime,
    )
    .await
}

/// After a 401 response, attempt to refresh OAuth token and return the new credential.
pub(super) async fn refresh_oauth_credential_after_401<R: tauri::Runtime>(
    state: &crate::gateway::runtime::GatewayAppState<R>,
    cli_key: &str,
    provider: &crate::providers::ProviderForGateway,
    route: &crate::gateway::http_client::ResolvedProxyRoute,
) -> crate::shared::error::AppResult<EffectiveCredential> {
    if provider.auth_mode != "oauth" {
        return Err("SEC_INVALID_INPUT: provider is not oauth mode"
            .to_string()
            .into());
    }

    let details =
        crate::providers::get_oauth_details_for_credential(&state.db, provider.id, None).await?;
    if details.cli_key != cli_key {
        return Err(format!(
            "SEC_INVALID_STATE: oauth details cli_key mismatch for provider_id={} (expected={cli_key}, actual={})",
            provider.id, details.cli_key
        )
        .into());
    }
    let oauth_adapter = resolve_oauth_adapter_for_provider(
        cli_key,
        provider.id,
        Some(details.oauth_provider_type.as_str()),
    )?;

    let (refresh_token, token_uri) = match (&details.oauth_refresh_token, &details.oauth_token_uri)
    {
        (Some(rt), Some(tu)) if !rt.trim().is_empty() && !tu.trim().is_empty() => (rt, tu),
        _ => {
            tracing::warn!(
                provider_id = provider.id,
                has_refresh_token = details
                    .oauth_refresh_token
                    .as_ref()
                    .map(|t| !t.trim().is_empty())
                    .unwrap_or(false),
                has_token_uri = details
                    .oauth_token_uri
                    .as_ref()
                    .map(|t| !t.trim().is_empty())
                    .unwrap_or(false),
                "oauth 401 refresh aborted: missing refresh_token or token_uri"
            );
            return Err(
                "OAUTH_REFRESH_FAILED: no refresh_token or token_uri available"
                    .to_string()
                    .into(),
            );
        }
    };

    let client = state.provider_client(route, false)?;
    let refreshed = crate::gateway::oauth::refresh::refresh_provider_token_with_retry(
        &client,
        token_uri,
        details.oauth_client_id.as_deref().unwrap_or(""),
        details.oauth_client_secret.as_deref(),
        refresh_token,
    )
    .await
    .map_err(|e| format!("OAUTH_REFRESH_FAILED: {e}"))?;

    if refreshed.access_token.trim().is_empty() {
        return Err("OAUTH_REFRESH_FAILED: refreshed access_token is empty"
            .to_string()
            .into());
    }

    let probe_mutation_guard =
        crate::app::provider_service::begin_provider_availability_probe_mutation(
            &state.app,
            provider.id,
        )
        .await;
    let db = state.db.clone();
    crate::blocking::run("provider_oauth_401_write", move || {
        let _probe_mutation_guard = probe_mutation_guard;
        Ok::<_, crate::shared::error::AppError>(persist_401_refresh(
            &db,
            details,
            oauth_adapter.provider_type(),
            refreshed,
        ))
    })
    .await
}

fn persist_401_refresh(
    db: &crate::db::Db,
    details: ProviderOAuthDetails,
    provider_type: &str,
    refreshed: OAuthTokenSet,
) -> EffectiveCredential {
    let provider_id = details.id;
    let new_token = refreshed.access_token.trim().to_owned();
    let new_id_token = refreshed.id_token.or(details.oauth_id_token);
    match crate::providers::update_oauth_tokens_if_last_refreshed_matches(
        db,
        provider_id,
        "oauth",
        provider_type,
        &new_token,
        refreshed
            .refresh_token
            .as_deref()
            .or(details.oauth_refresh_token.as_deref()),
        new_id_token.as_deref(),
        details.oauth_token_uri.as_deref().unwrap_or(""),
        details.oauth_client_id.as_deref().unwrap_or(""),
        details.oauth_client_secret.as_deref(),
        refreshed.expires_at.or(details.oauth_expires_at),
        details.oauth_email.as_deref(),
        details.oauth_last_refreshed_at,
    ) {
        Ok(true) => {}
        Ok(false) => {
            tracing::info!(
                provider_id,
                "oauth 401 refresh: CAS conflict, skipped stale token write"
            );
        }
        Err(err) => {
            tracing::warn!(
                provider_id,
                "oauth 401 refresh: token persisted failed (will retry next request): {err}"
            );
        }
    }

    // A lost CAS leaves the winner in SQLite. The retry uses the token
    // returned by its own exchange and the account identity from the same exchange.
    EffectiveCredential::from_oauth(&details.cli_key, new_token, new_id_token.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};

    fn token_for(account_id: &str) -> String {
        let claims = serde_json::json!({
            "https://api.openai.com/auth": { "chatgpt_account_id": account_id }
        });
        format!(
            "header.{}.signature",
            URL_SAFE_NO_PAD.encode(claims.to_string())
        )
    }

    #[test]
    fn refresh_pairs_bearer_with_retained_id_or_access_claim_on_cas_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::db::init_for_tests(&dir.path().join("oauth-401.db")).unwrap();
        let id_token = token_for("retained-id");
        {
            let conn = db.open_connection().unwrap();
            conn.execute(
                "INSERT INTO providers (
                   id, provider_uuid, cli_key, name, base_url, api_key_plaintext, created_at, updated_at,
                   auth_mode, oauth_provider_type, oauth_access_token, oauth_id_token
                 ) VALUES (1, '00000000-0000-4000-8000-000000000001', 'codex', 'refresh', '', '', 1, 1,
                   'oauth', 'codex_oauth', 'seed', ?1)",
                [&id_token],
            )
            .unwrap();
        }
        let details = crate::providers::get_oauth_details(&db, 1).unwrap();
        let winner = token_for("winner-access");
        let retry = persist_401_refresh(
            &db,
            details.clone(),
            "codex_oauth",
            OAuthTokenSet {
                access_token: winner.clone(),
                refresh_token: None,
                expires_at: None,
                id_token: None,
            },
        );
        assert_eq!(retry.access_token, winner);
        assert_eq!(retry.account_id.as_deref(), Some("retained-id"));

        let loser = token_for("retry-access");
        let retry = persist_401_refresh(
            &db,
            ProviderOAuthDetails {
                oauth_id_token: None,
                ..details
            },
            "codex_oauth",
            OAuthTokenSet {
                access_token: loser.clone(),
                refresh_token: None,
                expires_at: None,
                id_token: None,
            },
        );
        assert_eq!(retry.access_token, loser);
        assert_eq!(retry.account_id.as_deref(), Some("retry-access"));

        let persisted = crate::providers::get_oauth_details(&db, 1).unwrap();
        assert_eq!(persisted.oauth_access_token, winner);
        assert_eq!(persisted.oauth_id_token.as_deref(), Some(id_token.as_str()));
    }
}
