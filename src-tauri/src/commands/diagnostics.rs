//! Usage: Read-only diagnostics for memory and data-size investigations.

use crate::shared::time::now_unix_seconds;
use crate::{app_paths, blocking, db};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, specta::Type)]
pub(crate) struct AppMemoryDiagnosticsDbStats {
    db_bytes: u64,
    wal_bytes: u64,
    shm_bytes: u64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub(crate) struct AppMemoryDiagnosticsSnapshot {
    generated_at_unix: i64,
    app_data_dir: String,
    db: AppMemoryDiagnosticsDbStats,
}

fn file_size(path: &Path) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn db_stats(path: &Path) -> AppMemoryDiagnosticsDbStats {
    let wal_path = PathBuf::from(format!("{}-wal", path.to_string_lossy()));
    let shm_path = PathBuf::from(format!("{}-shm", path.to_string_lossy()));
    AppMemoryDiagnosticsDbStats {
        db_bytes: file_size(path),
        wal_bytes: file_size(&wal_path),
        shm_bytes: file_size(&shm_path),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn app_memory_diagnostics_get(
    app: tauri::AppHandle,
) -> Result<AppMemoryDiagnosticsSnapshot, String> {
    blocking::run("app_memory_diagnostics_get", move || {
        let app_data_dir = app_paths::app_data_dir(&app)?;
        let db_path = db::db_path(&app)?;
        Ok::<AppMemoryDiagnosticsSnapshot, crate::shared::error::AppError>(
            AppMemoryDiagnosticsSnapshot {
                generated_at_unix: now_unix_seconds(),
                app_data_dir: app_data_dir.to_string_lossy().to_string(),
                db: db_stats(&db_path),
            },
        )
    })
    .await
    .map_err(Into::into)
}
