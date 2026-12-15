//! Restore settings and autostart if a config import fails after settings were committed.

use crate::app::autostart::{AutoStartCommitToken, OwnedRollbackResult};
use crate::settings::AppSettings;
use crate::shared::error::AppError;

pub(super) fn rollback_after_failed_import<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    previous: &AppSettings,
    committed: &AppSettings,
    token: AutoStartCommitToken,
    error: AppError,
) -> AppError {
    match crate::app::autostart::rollback_whole_settings_with_auto_start_token(
        app, previous, committed, token,
    ) {
        OwnedRollbackResult::Restored => error,
        OwnedRollbackResult::ConcurrentWinner(_) => {
            tracing::warn!(
                "config import rollback: settings changed concurrently; preserving the newer snapshot"
            );
            error
        }
        OwnedRollbackResult::Failed(rollback_error) => {
            tracing::warn!(error = %rollback_error, "config import rollback: failed to restore settings");
            format!(
                "{error}; CONFIG_IMPORT_RECOVERY_REQUIRED: settings/autostart could not be restored: {rollback_error}"
            )
            .into()
        }
    }
}
