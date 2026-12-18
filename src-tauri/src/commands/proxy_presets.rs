use crate::app_state::{ensure_db_ready, DbInitState};
use crate::domain::proxy_presets::{
    self, ProxyConfigView, ProxyPresetDeleteResult, ProxyPresetDiagnosticInput,
    ProxyPresetUpsertInput, ProxyRoutingDefaultsInput,
};
use crate::gateway::http_client;
use crate::shared::blocking;

#[tauri::command]
#[specta::specta]
pub(crate) fn proxy_config_get() -> Result<ProxyConfigView, String> {
    http_client::runtime_proxy_config().map_err(Into::into)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn proxy_preset_upsert(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: ProxyPresetUpsertInput,
) -> Result<ProxyConfigView, String> {
    let db = ensure_db_ready(app, db_state.inner()).await?;
    blocking::run("proxy_preset_upsert", move || {
        proxy_presets::upsert_preset(&db, input)
    })
    .await
    .map_err(Into::into)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn proxy_preset_duplicate(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    preset_uuid: String,
) -> Result<ProxyConfigView, String> {
    let db = ensure_db_ready(app, db_state.inner()).await?;
    blocking::run("proxy_preset_duplicate", move || {
        proxy_presets::duplicate_preset(&db, &preset_uuid)
    })
    .await
    .map_err(Into::into)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn proxy_preset_delete(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    preset_uuid: String,
) -> Result<ProxyPresetDeleteResult, String> {
    let db = ensure_db_ready(app, db_state.inner()).await?;
    blocking::run("proxy_preset_delete", move || {
        proxy_presets::delete_preset(&db, &preset_uuid)
    })
    .await
    .map_err(Into::into)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn proxy_routing_defaults_set(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: ProxyRoutingDefaultsInput,
) -> Result<ProxyConfigView, String> {
    let db = ensure_db_ready(app, db_state.inner()).await?;
    blocking::run("proxy_routing_defaults_set", move || {
        proxy_presets::set_routing_defaults(&db, input)
    })
    .await
    .map_err(Into::into)
}

async fn diagnostic_url(
    app: tauri::AppHandle,
    db_state: &DbInitState,
    input: ProxyPresetDiagnosticInput,
) -> Result<reqwest::Url, String> {
    let db = ensure_db_ready(app, db_state).await?;
    blocking::run("proxy_preset_diagnostic_url", move || {
        let url = proxy_presets::diagnostic_proxy_url(&db, input)?;
        http_client::validate_preset_endpoint(&url)?;
        Ok::<_, crate::shared::error::AppError>(url)
    })
    .await
    .map_err(Into::into)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn proxy_preset_test_connection(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: ProxyPresetDiagnosticInput,
) -> Result<(), String> {
    let url = diagnostic_url(app, db_state.inner(), input).await?;
    http_client::test_proxy_with_context(Some(url.as_str()), &http_client::current_self_context())
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn proxy_preset_detect_exit_ip(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: ProxyPresetDiagnosticInput,
) -> Result<String, String> {
    let url = diagnostic_url(app, db_state.inner(), input).await?;
    http_client::detect_proxy_exit_ip_with_context(
        Some(url.as_str()),
        &http_client::current_self_context(),
    )
    .await
}
