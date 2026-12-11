//! Usage: Platform-specific native window chrome tweaks.

pub(crate) fn apply_main_window_chrome(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Err(err) = apply_windows_frameless_chrome(window) {
        tracing::warn!(error = %err, "failed to apply Windows frameless window chrome");
    }

    #[cfg(not(windows))]
    let _ = window;
}

#[cfg(windows)]
fn apply_windows_frameless_chrome(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.set_decorations(false)?;
    window.set_shadow(true)?;
    Ok(())
}
