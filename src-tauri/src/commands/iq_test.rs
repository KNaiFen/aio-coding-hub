//! Usage: IPC commands for IQ-test configuration, history, previews and runs.

use crate::app::app_state::{ensure_db_ready, DbInitState};
use crate::app::iq_test_runtime::{emit_update, IqRunRequest, IqTestRuntimeState};
use crate::blocking;
use crate::domain::iq_test::fingerprint::{
    bank, runner, IqFingerprintBankStatus, ProviderIqFingerprintRunDetail,
    ProviderIqFingerprintRunInput,
};
use crate::domain::iq_test::types::*;
use crate::domain::iq_test::{self, store};
use tauri::Manager;

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_test_cases_list(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
) -> Result<Vec<IqTestCase>, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("iq_test_cases_list", move || {
        let conn = db.open_connection()?;
        store::list_cases(&conn)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_test_case_upsert(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: IqTestCaseUpsertInput,
) -> Result<IqTestCase, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let runtime = app.state::<IqTestRuntimeState>();
    let _writes = runtime.lock_writes().await;
    let case = blocking::run("iq_test_case_upsert", move || {
        let mut conn = db.open_connection()?;
        store::upsert_case(&mut conn, &input)
    })
    .await
    .map_err(String::from)?;
    runtime.config_changed(None).await;
    Ok(case)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_test_case_delete(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    case_uuid: String,
) -> Result<bool, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let runtime = app.state::<IqTestRuntimeState>();
    let _writes = runtime.lock_writes().await;
    let deleted = blocking::run("iq_test_case_delete", move || {
        let mut conn = db.open_connection()?;
        store::delete_case(&mut conn, &case_uuid)
    })
    .await
    .map_err(String::from)?;
    if deleted {
        runtime.config_changed(None).await;
    }
    Ok(deleted)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_test_case_set_reference(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    case_uuid: String,
    reference_artifact_html: Option<String>,
    reference_score: Option<u8>,
    reference_role: Option<String>,
) -> Result<IqTestCase, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let runtime = app.state::<IqTestRuntimeState>();
    let _writes = runtime.lock_writes().await;
    let case = blocking::run("iq_test_case_set_reference", move || {
        let mut conn = db.open_connection()?;
        store::set_case_reference(
            &mut conn,
            &case_uuid,
            reference_artifact_html.as_deref(),
            reference_score,
            reference_role.as_deref(),
        )
    })
    .await
    .map_err(String::from)?;
    runtime.config_changed(None).await;
    Ok(case)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_global_settings_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
) -> Result<IqGlobalSettings, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("iq_global_settings_get", move || {
        let conn = db.open_connection()?;
        store::get_global_settings(&conn)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_global_settings_set(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: IqGlobalSettingsInput,
) -> Result<IqGlobalSettings, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let runtime = app.state::<IqTestRuntimeState>();
    let _writes = runtime.lock_writes().await;
    let settings = blocking::run("iq_global_settings_set", move || {
        let conn = db.open_connection()?;
        store::set_global_settings(&conn, &input)
    })
    .await
    .map_err(String::from)?;
    runtime.config_changed(None).await;
    Ok(settings)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_config_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
) -> Result<ProviderIqConfig, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_config_get", move || {
        let conn = db.open_connection()?;
        store::get_provider_config(&conn, provider_id)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_config_set(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: ProviderIqConfigInput,
) -> Result<ProviderIqConfig, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let provider_id = input.provider_id;
    let runtime = app.state::<IqTestRuntimeState>().inner().clone();
    let _writes = runtime.lock_writes().await;
    let (config, quarantine_cleared) = blocking::run("provider_iq_config_set", move || {
        let mut conn = db.open_connection()?;
        store::set_provider_config(&mut conn, &input)
    })
    .await
    .map_err(String::from)?;
    if quarantine_cleared || !config.enabled || !config.quarantine_enabled {
        crate::app::gateway_runtime_access::app_gateway_clear_iq_quarantine(&app, provider_id);
    }
    if quarantine_cleared {
        emit_update(
            &app,
            IqTestUpdatedEvent {
                provider_id,
                run_id: None,
                overall_verdict: None,
                is_quarantined: false,
            },
        );
    }
    runtime.config_changed(Some(provider_id)).await;
    Ok(config)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_run_now(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    case_uuids: Option<Vec<String>>,
    model_override: Option<String>,
    reasoning_effort_override: Option<String>,
) -> Result<ProviderIqRunDetail, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let runtime = app.state::<IqTestRuntimeState>().inner().clone();
    let preview = app
        .state::<crate::app::iq_preview_server::IqPreviewServer>()
        .inner()
        .clone();
    runtime
        .run_now(
            app,
            db,
            preview,
            IqRunRequest {
                provider_id,
                case_uuids,
                model_override,
                reasoning_effort_override,
                trigger: IqTriggerSource::Manual,
                conditions: None,
            },
        )
        .await
        .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_timelines_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_ids: Vec<i64>,
    bucket_count: u16,
) -> Result<Vec<ProviderIqTimeline>, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let hours = crate::settings::read(&app)
        .map_err(String::from)?
        .provider_availability_hours;
    blocking::run("provider_iq_timelines_get", move || {
        let conn = db.open_connection()?;
        iq_test::timeline::timelines(&conn, &provider_ids, hours, bucket_count)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) fn iq_active_runs_snapshot(
    runtime: tauri::State<'_, IqTestRuntimeState>,
) -> Vec<ActiveIqRunSnapshot> {
    runtime.active_runs_snapshot()
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_runs_list(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    limit: Option<u32>,
    verdict_filter: Option<String>,
) -> Result<Vec<ProviderIqRunSummary>, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_runs_list", move || {
        let conn = db.open_connection()?;
        store::list_runs(
            &conn,
            provider_id,
            limit.unwrap_or(50),
            verdict_filter.as_deref(),
        )
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_runs_list_all(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    cli_key: Option<String>,
    provider_id: Option<i64>,
    verdict_filter: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<GlobalIqRunSummary>, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("iq_runs_list_all", move || {
        let conn = db.open_connection()?;
        store::list_all_runs(
            &conn,
            cli_key.as_deref(),
            provider_id,
            verdict_filter.as_deref(),
            limit.unwrap_or(50),
        )
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_artifacts_list_all(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    cli_key: Option<String>,
    provider_id: Option<i64>,
    limit: Option<u32>,
) -> Result<Vec<GlobalIqArtifactView>, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("iq_artifacts_list_all", move || {
        let conn = db.open_connection()?;
        store::list_all_artifacts(&conn, cli_key.as_deref(), provider_id, limit.unwrap_or(50))
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_run_detail_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    run_id: i64,
) -> Result<ProviderIqRunDetail, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_run_detail_get", move || {
        let conn = db.open_connection()?;
        store::get_run_detail(&conn, run_id)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_artifacts_list(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    limit: Option<u32>,
) -> Result<Vec<ProviderIqArtifactView>, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_artifacts_list", move || {
        let conn = db.open_connection()?;
        store::list_artifacts(&conn, provider_id, limit.unwrap_or(50))
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_quarantine_clear(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
) -> Result<bool, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let runtime = app.state::<IqTestRuntimeState>().inner().clone();
    let _writes = runtime.lock_writes().await;
    let cleared = blocking::run("provider_iq_quarantine_clear", move || {
        let conn = db.open_connection()?;
        store::clear_quarantine(&conn, provider_id)
    })
    .await
    .map_err(String::from)?;
    crate::app::gateway_runtime_access::app_gateway_clear_iq_quarantine(&app, provider_id);
    runtime.config_changed(Some(provider_id)).await;
    if cleared {
        emit_update(
            &app,
            IqTestUpdatedEvent {
                provider_id,
                run_id: None,
                overall_verdict: None,
                is_quarantined: false,
            },
        );
    }
    Ok(cleared)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_artifact_preview_url_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    artifact_id: i64,
) -> Result<String, String> {
    if artifact_id <= 0 {
        return Err("SEC_INVALID_INPUT: 画作 ID 无效".to_string());
    }
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let artifact = blocking::run("provider_iq_artifact_preview_load", move || {
        let conn = db.open_connection()?;
        conn.query_row(
            "SELECT content_text FROM provider_iq_artifacts WHERE id = ?1",
            [artifact_id],
            |row| row.get::<_, String>(0),
        )
        .map_err(|error| {
            crate::shared::error::db_err!("failed to load IQ artifact preview: {error}")
        })
    })
    .await
    .map_err(String::from)?;
    let preview = app.state::<crate::iq_preview_server::IqPreviewServer>();
    preview.start().await.map_err(String::from)?;
    preview.register_preview(&artifact).map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) fn iq_test_capture_submit(
    window: tauri::WebviewWindow,
    runtime: tauri::State<'_, IqTestRuntimeState>,
    job_id: String,
    result: IqVisualCaptureResult,
) -> bool {
    window.label() == "main" && runtime.submit_capture(job_id, result)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_run_retest(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    run_id: i64,
) -> Result<ProviderIqRunDetail, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let runtime = app.state::<IqTestRuntimeState>().inner().clone();
    let preview = app
        .state::<crate::app::iq_preview_server::IqPreviewServer>()
        .inner()
        .clone();
    runtime
        .retest_run(app, db, preview, run_id)
        .await
        .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_run_set_protected(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    run_id: i64,
    protected: bool,
) -> Result<bool, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_run_set_protected", move || {
        let conn = db.open_connection()?;
        store::set_run_protected(&conn, run_id, protected)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_artifact_set_protected(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    artifact_id: i64,
    protected: bool,
) -> Result<bool, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_artifact_set_protected", move || {
        let conn = db.open_connection()?;
        store::set_artifact_protected(&conn, artifact_id, protected)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_usage_summary_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
) -> Result<ProviderIqUsageSummary, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_usage_summary_get", move || {
        let conn = db.open_connection()?;
        store::get_provider_usage_summary(&conn, provider_id)
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_fingerprint_bank_status_get(
    app: tauri::AppHandle,
) -> Result<IqFingerprintBankStatus, String> {
    bank::bank_status(&app).await.map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn iq_fingerprint_bank_sync(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    force: Option<bool>,
) -> Result<IqFingerprintBankStatus, String> {
    let _db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    bank::sync(&app, force.unwrap_or_default())
        .await
        .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_fingerprint_run(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    input: ProviderIqFingerprintRunInput,
) -> Result<ProviderIqFingerprintRunDetail, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    runner::run(app, db, input).await.map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_fingerprint_runs_list(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    limit: Option<u32>,
) -> Result<Vec<ProviderIqFingerprintRunDetail>, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_fingerprint_runs_list", move || {
        let conn = db.open_connection()?;
        store::list_fingerprint_runs(&conn, provider_id, limit.unwrap_or(50))
    })
    .await
    .map_err(String::from)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_iq_fingerprint_run_set_protected(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    run_id: i64,
    protected: bool,
) -> Result<bool, String> {
    let db = ensure_db_ready(app, db_state.inner())
        .await
        .map_err(String::from)?;
    blocking::run("provider_iq_fingerprint_run_set_protected", move || {
        let conn = db.open_connection()?;
        store::set_fingerprint_run_protected(&conn, run_id, protected)
    })
    .await
    .map_err(String::from)
}
