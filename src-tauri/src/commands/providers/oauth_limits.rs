use crate::app::provider_oauth::limits::{fetch_limits, get_cached_limits};
use crate::app_state::DbInitState;

pub(crate) use crate::app::provider_oauth::limits::ProviderOAuthLimitsResult;

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_fetch_limits(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
) -> Result<ProviderOAuthLimitsResult, String> {
    fetch_limits(app, db_state.inner(), provider_id).await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_get_cached_limits(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
) -> Result<Option<ProviderOAuthLimitsResult>, String> {
    get_cached_limits(app, db_state.inner(), provider_id).await
}
