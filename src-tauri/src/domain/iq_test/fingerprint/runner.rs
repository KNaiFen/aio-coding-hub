// Derived from ikaleio/lm-detector lmfpd Rust SDK v0.4.0 (MIT, Copyright (c) 2026 xqy2006).
// Local modifications: concurrent manual IQ transport samples and local SQLite persistence.

use super::types::Output;
use super::{
    analysis, bank, challenge, ProviderIqFingerprintDecision, ProviderIqFingerprintRunDetail,
    ProviderIqFingerprintRunInput, ProviderIqFingerprintSample,
};
use crate::db;
use crate::domain::iq_test::types::{
    is_valid_reasoning_effort, IqTransportRequest, IqTriggerSource,
};
use crate::domain::iq_test::{self, store, transport};
use crate::shared::error::{AppError, AppResult};
use std::sync::Arc;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

pub(crate) async fn run(
    app: tauri::AppHandle,
    db: db::Db,
    input: ProviderIqFingerprintRunInput,
) -> AppResult<ProviderIqFingerprintRunDetail> {
    let started_at_ms = crate::shared::time::now_unix_millis();
    emit_progress(
        &app,
        input.provider_id,
        "preparing",
        0,
        "检查模型指纹参考库".into(),
        None,
        0,
        started_at_ms,
    );
    let provider_id = input.provider_id;
    let mut completed_tokens = 0;
    let result = run_inner(&app, db, input, started_at_ms, &mut completed_tokens).await;
    emit_progress(
        &app,
        provider_id,
        if result.is_ok() { "done" } else { "error" },
        3,
        if result.is_ok() {
            "模型指纹检测完成".into()
        } else {
            "模型指纹检测失败".into()
        },
        None,
        completed_tokens,
        started_at_ms,
    );
    result
}

#[allow(clippy::too_many_arguments)]
fn emit_progress(
    app: &tauri::AppHandle,
    provider_id: i64,
    phase: &str,
    step_index: u16,
    step_label: String,
    active_trace_id: Option<String>,
    completed_tokens: u64,
    started_at_ms: i64,
) {
    crate::app::heartbeat_watchdog::gated_emit(
        app,
        crate::domain::iq_test::types::IQ_TEST_PROGRESS_EVENT_NAME,
        crate::domain::iq_test::types::IqRunProgressEvent {
            provider_id,
            kind: "fingerprint".into(),
            phase: phase.into(),
            step_index,
            step_total: 3,
            step_label,
            started_at_ms,
            active_trace_id,
            completed_tokens,
            done: matches!(phase, "done" | "error"),
            trigger_source: Some(IqTriggerSource::Manual),
        },
    );
}

fn resolve_reasoning_effort(
    override_value: Option<&str>,
    config_value: Option<&str>,
) -> AppResult<Option<String>> {
    let trimmed_override = override_value
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if trimmed_override.is_some_and(|effort| !is_valid_reasoning_effort(effort)) {
        return Err(AppError::new("SEC_INVALID_INPUT", "模型指纹检测参数无效"));
    }
    Ok(trimmed_override
        .map(str::to_owned)
        .or_else(|| config_value.map(str::to_owned)))
}

async fn run_inner(
    app: &tauri::AppHandle,
    db: db::Db,
    input: ProviderIqFingerprintRunInput,
    started_at_ms: i64,
    completed_tokens: &mut u64,
) -> AppResult<ProviderIqFingerprintRunDetail> {
    let model_override = input
        .model_override
        .as_deref()
        .map(str::trim)
        .filter(|model| !model.is_empty());
    let reasoning_effort_override =
        resolve_reasoning_effort(input.reasoning_effort_override.as_deref(), None)?;
    if input.provider_id <= 0
        || model_override
            .is_some_and(|model| model.len() > 256 || model.chars().any(char::is_control))
        || input
            .concurrency_override
            .is_some_and(|value| !(1..=3).contains(&value))
    {
        return Err(AppError::new("SEC_INVALID_INPUT", "模型指纹检测参数无效"));
    }
    let config_db = db.clone();
    let provider_id = input.provider_id;
    let (config, global_settings, cli_key, default_model) =
        crate::blocking::run("iq_fingerprint_config_load", move || {
            let conn = config_db.open_connection()?;
            let (cli_key, default_model) = store::load_provider_target(&conn, provider_id)?;
            Ok::<_, AppError>((
                store::get_provider_config(&conn, provider_id)?,
                store::get_global_settings(&conn)?,
                cli_key,
                default_model,
            ))
        })
        .await?;
    let concurrency = input
        .concurrency_override
        .unwrap_or(global_settings.fingerprint_concurrency)
        .clamp(1, 3);
    let model = [
        model_override,
        config.test_model.as_deref(),
        default_model.as_deref(),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|value| !value.is_empty())
    .unwrap_or_else(|| iq_test::default_test_model(&cli_key))
    .to_owned();
    let reference = bank::ensure_synced(app, false).await?;
    let challenges = challenge::generate_challenges();
    let mut outputs = challenges.each_ref().map(|challenge| Output {
        numbers: Vec::new(),
        expected_count: challenge.expected_count,
    });

    emit_progress(
        app,
        provider_id,
        "sampling_fingerprint",
        0,
        format!("并发采样中 0/3（并发 {concurrency}）"),
        None,
        *completed_tokens,
        started_at_ms,
    );

    let effective_reasoning_effort = resolve_reasoning_effort(
        reasoning_effort_override.as_deref(),
        config.reasoning_effort.as_deref(),
    )?;

    let semaphore = Arc::new(Semaphore::new(usize::from(concurrency)));
    let mut join_set = JoinSet::new();
    for (index, challenge) in challenges.into_iter().enumerate() {
        let permit_sem = Arc::clone(&semaphore);
        let task_app = app.clone();
        let task_db = db.clone();
        let task_model = model.clone();
        let reasoning_effort = effective_reasoning_effort.clone();
        let client_simulation_mode = config.client_simulation_mode;
        let trace_id = crate::shared::uuid::new_uuid_v4();
        join_set.spawn(async move {
            let _permit = permit_sem
                .acquire_owned()
                .await
                .expect("fingerprint semaphore stays open");
            let response = transport::send(
                &task_app,
                task_db,
                &IqTransportRequest {
                    provider_id,
                    source: crate::gateway::GatewayInternalSource::IqFingerprint,
                    preassigned_trace_id: Some(trace_id),
                    model: task_model,
                    prompt: challenge.prompt,
                    system_prompt: None,
                    max_tokens: 16384,
                    timeout_secs: 120,
                    temperature: None,
                    images: Vec::new(),
                    reasoning_effort,
                    client_simulation_mode,
                },
            )
            .await;
            (index, challenge.id, challenge.expected_count, response)
        });
    }

    let mut ordered_samples: [Option<ProviderIqFingerprintSample>; 3] = [None, None, None];
    let mut completed_count: u16 = 0;
    while let Some(joined) = join_set.join_next().await {
        let (index, challenge_id, expected_count, response) =
            joined.map_err(|error| AppError::new("TASK_JOIN", error.to_string()))?;
        completed_count = completed_count.saturating_add(1);
        match response {
            Ok(response) => {
                *completed_tokens = completed_tokens.saturating_add(
                    response
                        .usage
                        .as_ref()
                        .map_or(0, |usage| usage.total_tokens),
                );
                let numbers = super::features::parse_numbers(&response.text);
                let accepted =
                    numbers.len() as u64 >= super::features::minimum_numbers(expected_count);
                ordered_samples[index] = Some(ProviderIqFingerprintSample {
                    challenge_id,
                    expected_count,
                    parsed_count: numbers.len(),
                    out_of_range_count: super::features::raw_out_of_range_count(&response.text),
                    accepted,
                    response_model: response.response_model,
                    finish_reason: response.finish_reason,
                    usage: response.usage,
                    error: None,
                });
                outputs[index].numbers = numbers;
            }
            Err(error) => {
                ordered_samples[index] = Some(ProviderIqFingerprintSample {
                    challenge_id,
                    expected_count,
                    parsed_count: 0,
                    out_of_range_count: 0,
                    accepted: false,
                    response_model: None,
                    finish_reason: None,
                    usage: None,
                    error: Some(error.message),
                });
            }
        }
        emit_progress(
            app,
            provider_id,
            "sampling_fingerprint",
            completed_count,
            format!("已完成 {completed_count}/3（并发 {concurrency}）"),
            None,
            *completed_tokens,
            started_at_ms,
        );
    }

    let samples: Vec<ProviderIqFingerprintSample> = ordered_samples.into_iter().flatten().collect();
    let bank_version = reference.built_at.clone();
    let bank_sha256 = reference.detector_sha256.clone();
    let all_failed = samples.iter().all(|sample| sample.error.is_some());
    let (decision, top_k, error) = if all_failed {
        (
            ProviderIqFingerprintDecision::Error,
            Vec::new(),
            Some("三次采样请求均失败".into()),
        )
    } else {
        match crate::blocking::run("iq_fingerprint_analyze", move || {
            analysis::analyze_outputs(&outputs, &reference)
                .map_err(|error| AppError::new("IQ_FINGERPRINT_ERROR", error.to_string()))
        })
        .await
        {
            Ok(analysis) => (analysis.decision, analysis.top_k, None),
            Err(error) => (
                ProviderIqFingerprintDecision::Error,
                Vec::new(),
                Some(error.to_string()),
            ),
        }
    };
    let response_model = samples
        .iter()
        .find_map(|sample| sample.response_model.as_ref())
        .cloned();
    let detail = ProviderIqFingerprintRunDetail {
        id: 0,
        provider_id,
        created_at_ms: crate::shared::time::now_unix_millis(),
        tested_model: model,
        response_model,
        predicted_model: top_k.first().map(|candidate| candidate.model_id.clone()),
        confidence: top_k.first().and_then(|candidate| candidate.probability),
        decision,
        error,
        top_k,
        samples,
        bank_version,
        bank_sha256,
        total_tokens: *completed_tokens,
        is_protected: false,
    };
    crate::blocking::run("iq_fingerprint_run_insert", move || {
        let conn = db.open_connection()?;
        store::insert_fingerprint_run(&conn, detail)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::resolve_reasoning_effort;

    #[test]
    fn resolve_reasoning_effort_prefers_valid_override_and_rejects_invalid_values() {
        assert_eq!(
            resolve_reasoning_effort(Some("  high "), Some("medium")).unwrap(),
            Some("high".into())
        );
        assert_eq!(
            resolve_reasoning_effort(Some("   "), Some("medium")).unwrap(),
            Some("medium".into())
        );
        assert_eq!(resolve_reasoning_effort(None, None).unwrap(), None);
        assert!(resolve_reasoning_effort(Some("extreme"), Some("medium")).is_err());
    }
}
