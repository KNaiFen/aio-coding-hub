//! Usage: Startup settings loading and initial window-state application.

use super::resident;
use crate::{blocking, settings};
use tauri::Manager;

pub(crate) async fn read(
    app_handle: &tauri::AppHandle,
) -> Result<crate::settings::AppSettings, String> {
    let settings = match blocking::run("startup_read_settings", {
        let app_handle = app_handle.clone();
        move || settings::read(&app_handle)
    })
    .await
    {
        Ok(cfg) => cfg,
        Err(err) => {
            tracing::error!(
                "startup settings read failed; skipping settings-dependent startup tasks: {}",
                err
            );
            resident::show_main_window(app_handle);
            return Err(format!("设置读取失败：{err}"));
        }
    };

    Ok(settings)
}

pub(crate) fn apply_window_state(
    app_handle: &tauri::AppHandle,
    settings: &crate::settings::AppSettings,
) {
    app_handle
        .state::<resident::ResidentState>()
        .set_tray_enabled(settings.tray_enabled);

    if settings.start_minimized {
        resident::hide_main_window_on_startup(app_handle);
    } else {
        resident::show_main_window(app_handle);
    }
}
