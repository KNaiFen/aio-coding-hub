use crate::app::provider_oauth::reset::reset_codex_quota;
use crate::app_state::DbInitState;
use crate::shared::ipc_confirm::RiskyIpcConfirm;

pub(crate) use crate::app::provider_oauth::reset::ProviderOAuthResetCodexQuotaResult;

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_reset_codex_quota(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    confirm: Option<RiskyIpcConfirm>,
) -> Result<ProviderOAuthResetCodexQuotaResult, String> {
    reset_codex_quota(app, db_state.inner(), provider_id, confirm).await
}
