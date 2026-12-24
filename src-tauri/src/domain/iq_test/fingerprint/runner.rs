// Derived from ikaleio/lm-detector lmfpd Rust SDK v0.4.0 (MIT, Copyright (c) 2026 xqy2006).
// Local modifications: three manual IQ transport samples and local SQLite persistence.

use super::types::Output;
use super::{
    analysis, bank, challenge, ProviderIqFingerprintDecision, ProviderIqFingerprintRunDetail,
    ProviderIqFingerprintRunInput, ProviderIqFingerprintSample,
};
use crate::db;
use crate::domain::iq_test::types::{IqTransportRequest, IqTriggerSource};
use crate::domain::iq_test::{self, store, transport};
use crate::shared::error::{AppError, AppResult};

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
        None,
        completed_tokens,
        started_at_ms,
    );
    result
}

fn emit_progress(
    app: &tauri::AppHandle,
    provider_id: i64,
    phase: &str,
    step_index: u16,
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
            step_label: match phase {
                "preparing" => "检查模型指纹参考库".into(),
                "done" => "模型指纹检测完成".into(),
                "error" => "模型指纹检测失败".into(),
                _ => format!("采样 {step_index}/3 · 模型指纹"),
            },
            started_at_ms,
            active_trace_id,
            completed_tokens,
            done: matches!(phase, "done" | "error"),
            trigger_source: Some(IqTriggerSource::Manual),
        },
    );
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
    if input.provider_id <= 0
        || model_override
            .is_some_and(|model| model.len() > 256 || model.chars().any(char::is_control))
    {
        return Err(AppError::new("SEC_INVALID_INPUT", "模型指纹检测参数无效"));
    }
    let config_db = db.clone();
    let provider_id = input.provider_id;
    let (config, cli_key, default_model) =
        crate::blocking::run("iq_fingerprint_config_load", move || {
            let conn = config_db.open_connection()?;
            let (cli_key, default_model) = store::load_provider_target(&conn, provider_id)?;
            Ok::<_, AppError>((
                store::get_provider_config(&conn, provider_id)?,
                cli_key,
                default_model,
            ))
        })
        .await?;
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
    let mut samples = Vec::with_capacity(3);
    for (index, (challenge, output)) in challenges.into_iter().zip(&mut outputs).enumerate() {
        let trace_id = crate::shared::uuid::new_uuid_v4();
        emit_progress(
            app,
            provider_id,
            "sampling_fingerprint",
            index as u16 + 1,
            Some(trace_id.clone()),
            *completed_tokens,
            started_at_ms,
        );
        let response = transport::send(
            app,
            db.clone(),
            &IqTransportRequest {
                provider_id,
                source: crate::gateway::GatewayInternalSource::IqFingerprint,
                preassigned_trace_id: Some(trace_id),
                model: model.clone(),
                prompt: challenge.prompt,
                system_prompt: None,
                max_tokens: 16384,
                timeout_secs: 120,
                temperature: None,
                images: Vec::new(),
                reasoning_effort: config.reasoning_effort.clone(),
                client_simulation_mode: config.client_simulation_mode,
            },
        )
        .await;
        match response {
            Ok(response) => {
                *completed_tokens = completed_tokens.saturating_add(
                    response
                        .usage
                        .as_ref()
                        .map_or(0, |usage| usage.total_tokens),
                );
                let numbers = super::features::parse_numbers(&response.text);
                let accepted = numbers.len() as u64
                    >= super::features::minimum_numbers(challenge.expected_count);
                samples.push(ProviderIqFingerprintSample {
                    challenge_id: challenge.id,
                    expected_count: challenge.expected_count,
                    parsed_count: numbers.len(),
                    out_of_range_count: super::features::raw_out_of_range_count(&response.text),
                    accepted,
                    response_model: response.response_model,
                    finish_reason: response.finish_reason,
                    usage: response.usage,
                    error: None,
                });
                output.numbers = numbers;
            }
            Err(error) => {
                samples.push(ProviderIqFingerprintSample {
                    challenge_id: challenge.id,
                    expected_count: challenge.expected_count,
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
            index as u16 + 1,
            None,
            *completed_tokens,
            started_at_ms,
        );
    }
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
