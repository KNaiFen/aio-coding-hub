//! Usage: Provider availability test Tauri command.

use crate::app_state::{ensure_db_ready, DbInitState};
use crate::domain::provider_availability;
use crate::{blocking, settings};
use tauri::Manager;

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_test_availability(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_id: i64,
    model: Option<String>,
    prompt: Option<String>,
) -> Result<provider_availability::ProviderAvailabilityResult, String> {
    let trace_id = crate::gateway::util::new_trace_id();
    let started_at_ms = crate::shared::time::now_unix_millis();
    crate::app::heartbeat_watchdog::gated_emit(
        &app,
        crate::domain::iq_test::types::IQ_TEST_PROGRESS_EVENT_NAME,
        crate::domain::iq_test::types::IqRunProgressEvent {
            provider_id,
            kind: "quick_probe".into(),
            phase: "running_case".into(),
            step_index: 1,
            step_total: 1,
            step_label: "连通性探测".into(),
            started_at_ms,
            active_trace_id: Some(trace_id.clone()),
            completed_tokens: 0,
            done: false,
            trigger_source: Some(crate::domain::iq_test::types::IqTriggerSource::Manual),
        },
    );
    let result = async {
        let overrides = provider_availability::ProbeOverrides::parse(model, prompt)?;
        let db = ensure_db_ready(app.clone(), db_state.inner()).await?;
        if let Some(overrides) = overrides {
            return provider_availability::test_provider_availability_isolated_with_trace_id(
                &app,
                db,
                provider_id,
                overrides,
                Some(trace_id.clone()),
            )
            .await
            .map_err(Into::into);
        }
        let Some(runtime) = app.try_state::<
            crate::app::provider_availability_probe_runtime::ProviderAvailabilityProbeRuntimeState,
        >() else {
            return Err("SYSTEM_ERROR: provider availability runtime is unavailable".to_string());
        };
        runtime
            .probe_manual_with_trace_id(app.clone(), db, provider_id, trace_id.clone())
            .await
            .map_err(Into::into)
    }
    .await;
    let phase = if result.as_ref().is_ok_and(|result| result.ok) {
        "done"
    } else {
        "error"
    };
    crate::app::heartbeat_watchdog::gated_emit(
        &app,
        crate::domain::iq_test::types::IQ_TEST_PROGRESS_EVENT_NAME,
        crate::domain::iq_test::types::IqRunProgressEvent {
            provider_id,
            kind: "quick_probe".into(),
            phase: phase.into(),
            step_index: 1,
            step_total: 1,
            step_label: "连通性探测".into(),
            started_at_ms,
            active_trace_id: None,
            completed_tokens: 0,
            done: true,
            trigger_source: Some(crate::domain::iq_test::types::IqTriggerSource::Manual),
        },
    );
    result
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn provider_availability_timelines_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
    provider_ids: Vec<i64>,
    bucket_count: u16,
) -> Result<Vec<provider_availability::ProviderAvailabilityTimeline>, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner()).await?;
    let hours = settings::read(&app)
        .map_err(String::from)?
        .provider_availability_hours;
    blocking::run("provider_availability_timelines_get", move || {
        provider_availability::timelines(
            &db,
            &provider_ids,
            hours,
            bucket_count,
            crate::shared::time::now_unix_millis(),
        )
    })
    .await
    .map_err(Into::into)
}
