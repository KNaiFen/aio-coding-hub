use crate::app::provider_oauth::{credentials, device_code, login};
use crate::app_state::DbInitState;
use crate::domain::proxy_presets::ProviderProxyOverrideInput;

pub(crate) use crate::app::provider_oauth::credentials::{
    ProviderOAuthDisconnectResult, ProviderOAuthRefreshResult, ProviderOAuthStatusResult,
};
pub(crate) use crate::app::provider_oauth::device_code::{
    ProviderOAuthDeviceCodeCancelResult, ProviderOAuthDeviceCodePollInput,
    ProviderOAuthDeviceCodePollResult, ProviderOAuthDeviceCodeStartResult,
};
pub(crate) use crate::app::provider_oauth::login::ProviderOAuthStartFlowResult;

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_start_flow(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    cli_key: String,
    provider_id: i64,
    proxy_override: Option<ProviderProxyOverrideInput>,
) -> Result<ProviderOAuthStartFlowResult, String> {
    login::start_flow(app, db_state.inner(), cli_key, provider_id, proxy_override).await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_start_device_flow(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    proxy_override: Option<ProviderProxyOverrideInput>,
) -> Result<ProviderOAuthDeviceCodeStartResult, String> {
    device_code::start_device_flow(app, db_state.inner(), provider_id, proxy_override).await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_poll_device_flow(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: ProviderOAuthDeviceCodePollInput,
) -> Result<ProviderOAuthDeviceCodePollResult, String> {
    device_code::poll_device_flow(app, db_state.inner(), input).await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_cancel_device_flow(
    flow_id: String,
) -> Result<ProviderOAuthDeviceCodeCancelResult, String> {
    device_code::cancel_device_flow(flow_id)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_refresh(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    proxy_override: Option<ProviderProxyOverrideInput>,
) -> Result<ProviderOAuthRefreshResult, String> {
    credentials::refresh(app, db_state.inner(), provider_id, proxy_override).await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_disconnect(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
) -> Result<ProviderOAuthDisconnectResult, String> {
    credentials::disconnect(app, db_state.inner(), provider_id).await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_oauth_status(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
) -> Result<ProviderOAuthStatusResult, String> {
    credentials::status(app, db_state.inner(), provider_id).await
}
