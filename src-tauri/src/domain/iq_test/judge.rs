use super::evaluator::judge_config_string;
use super::types::{
    InlinePngImage, IqClientSimulationMode, IqJudgeMode, IqTransportRequest, IqVerdict,
};
use crate::db;
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;

const VISUAL_SUMMARY_BYTES: usize = 4 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct JudgeResult {
    pub verdict: IqVerdict,
    pub score: Option<u8>,
    pub reason: String,
    pub mode: IqJudgeMode,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct JudgeTarget {
    pub provider_id: i64,
    pub model: String,
}

pub(crate) struct JudgeInput<'a> {
    pub target: &'a JudgeTarget,
    pub question: &'a str,
    pub response: &'a str,
    pub eval_config_json: &'a str,
    pub timeout_secs: u16,
    pub visual_case: bool,
    pub images: Vec<InlinePngImage>,
    pub runtime_errors: &'a [String],
    pub preassigned_trace_id: Option<String>,
}

struct JudgeRequest<'a> {
    target: &'a JudgeTarget,
    question: &'a str,
    response: &'a str,
    criteria: Option<String>,
    images: Vec<InlinePngImage>,
    timeout_secs: u16,
    visual: bool,
    runtime_errors: &'a [String],
    preassigned_trace_id: Option<String>,
}

#[derive(Deserialize)]
struct JudgeJson {
    verdict: Option<String>,
    score: Option<i64>,
    #[serde(default)]
    reason: String,
}

pub(crate) fn resolve_judge_target(
    conn: &Connection,
    provider_override_uuid: Option<&str>,
    model_override: Option<&str>,
    global_provider_uuid: Option<&str>,
    global_model: Option<&str>,
) -> AppResult<JudgeTarget> {
    let provider_override_uuid = provider_override_uuid.filter(|value| !value.trim().is_empty());
    let model_override = model_override.filter(|value| !value.trim().is_empty());
    let global_provider_uuid = global_provider_uuid.filter(|value| !value.trim().is_empty());
    let global_model = global_model.filter(|value| !value.trim().is_empty());
    let provider_uuid = provider_override_uuid
        .or(global_provider_uuid)
        .ok_or_else(|| AppError::new("IQ_JUDGE_ERROR", "未配置可信裁判供应商"))?;
    let row: Option<(i64, String, bool, Option<String>)> = conn.query_row(
        "SELECT p.id, COALESCE(source.cli_key, p.cli_key), p.enabled, COALESCE(NULLIF(TRIM(p.availability_test_model), ''), source.availability_test_model) FROM providers p LEFT JOIN providers source ON source.id = p.source_provider_id AND p.bridge_type IS NOT NULL WHERE p.provider_uuid = ?1",
        [provider_uuid],
        |row| Ok((row.get(0)?, row.get(1)?, row.get::<_, i64>(2)? != 0, row.get(3)?)),
    ).optional().map_err(|error| AppError::new("DB_ERROR", format!("failed to resolve judge provider: {error}")))?;
    let Some((provider_id, cli_key, enabled, provider_model)) = row else {
        return Err(AppError::new("IQ_JUDGE_ERROR", "可信裁判供应商不存在"));
    };
    if !enabled {
        return Err(AppError::new("IQ_JUDGE_ERROR", "可信裁判供应商已停用"));
    }
    let inherited_model = if Some(provider_uuid) == global_provider_uuid {
        global_model
    } else {
        None
    };
    let model = model_override
        .or(inherited_model)
        .or(provider_model.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| super::default_test_model(&cli_key).to_owned());
    Ok(JudgeTarget { provider_id, model })
}

pub(crate) fn parse_judge_json(raw: &str) -> AppResult<(IqVerdict, Option<u8>, String)> {
    let text = raw.trim();
    let text = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```JSON"))
        .unwrap_or(text);
    let text = text.strip_suffix("```").unwrap_or(text).trim();
    let value: Value = serde_json::from_str(text)
        .map_err(|_| AppError::new("IQ_JUDGE_ERROR", "裁判回复不是合法 JSON"))?;
    let parsed: JudgeJson = serde_json::from_value(value)
        .map_err(|_| AppError::new("IQ_JUDGE_ERROR", "裁判 JSON 字段格式无效"))?;
    let score = parsed
        .score
        .map(|value| {
            u8::try_from(value)
                .ok()
                .filter(|score| *score <= 100)
                .ok_or_else(|| AppError::new("IQ_JUDGE_ERROR", "裁判分数不在 0 到 100 范围内"))
        })
        .transpose()?;
    let verdict = match parsed.verdict.as_deref() {
        Some("pass") => IqVerdict::Pass,
        Some("degraded") => IqVerdict::Degraded,
        Some("fail") => IqVerdict::Fail,
        Some(_) => return Err(AppError::new("IQ_JUDGE_ERROR", "裁判 verdict 值无效")),
        None => match score {
            Some(value) if value >= 75 => IqVerdict::Pass,
            Some(value) if value >= 45 => IqVerdict::Degraded,
            Some(_) => IqVerdict::Fail,
            None => {
                return Err(AppError::new(
                    "IQ_JUDGE_ERROR",
                    "裁判回复缺少 verdict 和 score",
                ))
            }
        },
    };
    let reason = parsed.reason.chars().take(200).collect();
    Ok((verdict, score, reason))
}

fn judge_system_prompt(criteria: Option<String>) -> String {
    format!(
        "你是独立的模型能力裁判。只根据题目与候选答案判断，不猜测隐含事实。必须仅输出 JSON 对象，形状为 {{\"verdict\":\"pass|degraded|fail\",\"score\":0 到 100 的整数,\"reason\":\"不超过 200 字的中文理由\"}}。判定标准：pass=正确且符合约束；degraded=部分正确或明显遗漏；fail=核心错误、未答或违背关键约束。{}",
        criteria.map(|value| format!("本题专项标准：{value}")).unwrap_or_default()
    )
}

fn should_fallback_visual(error: &AppError) -> bool {
    let message = error.to_string().to_ascii_lowercase();
    message.contains("http 400")
        || message.contains("image input unsupported")
        || message.contains("does not support image")
}

fn user_prompt(question: &str, response: &str, visual: bool, runtime_errors: &[String]) -> String {
    let evidence = if runtime_errors.is_empty() {
        String::new()
    } else {
        format!(
            "\n\n候选页面运行期 JavaScript 错误（仅作为诊断证据）：\n{}",
            runtime_errors
                .iter()
                .map(|error| format!("- {error}"))
                .collect::<Vec<_>>()
                .join("\n")
        )
    };
    if visual {
        format!("题目要求：\n{question}\n\n请先观察随附画面，再结合下方自包含源码摘要进行评分。\n源码摘要：\n{response}{evidence}")
    } else {
        format!("题目要求：\n{question}\n\n候选回答或源码：\n{response}{evidence}")
    }
}

async fn request_judge(
    app: &tauri::AppHandle,
    db: db::Db,
    input: JudgeRequest<'_>,
) -> AppResult<(IqVerdict, Option<u8>, String)> {
    let JudgeRequest {
        target,
        question,
        response,
        criteria,
        images,
        timeout_secs,
        visual,
        runtime_errors,
        preassigned_trace_id,
    } = input;
    let request = IqTransportRequest {
        provider_id: target.provider_id,
        source: crate::gateway::GatewayInternalSource::IqJudge,
        preassigned_trace_id: Some(
            preassigned_trace_id.unwrap_or_else(crate::shared::uuid::new_uuid_v4),
        ),
        model: target.model.clone(),
        prompt: user_prompt(question, response, visual, runtime_errors),
        system_prompt: Some(judge_system_prompt(criteria)),
        max_tokens: 1024,
        timeout_secs: timeout_secs.clamp(15, 300),
        temperature: Some(0.0),
        images,
        reasoning_effort: None,
        client_simulation_mode: IqClientSimulationMode::Standard,
    };
    let answer = super::transport::send(app, db, &request)
        .await
        .map_err(|error| AppError::new("IQ_JUDGE_ERROR", error.message))?;
    parse_judge_json(&answer.text)
}

pub(crate) async fn judge(
    app: &tauri::AppHandle,
    db: db::Db,
    input: JudgeInput<'_>,
) -> JudgeResult {
    let JudgeInput {
        target,
        question,
        response,
        eval_config_json,
        timeout_secs,
        visual_case,
        images,
        runtime_errors,
        preassigned_trace_id,
    } = input;
    let criteria = match judge_config_string(eval_config_json, "judge_criteria") {
        Ok(criteria) => criteria,
        Err(_) => {
            return judge_error(if visual_case {
                IqJudgeMode::SourceFallback
            } else {
                IqJudgeMode::Source
            })
        }
    };
    let source = if visual_case {
        truncate_utf8(response, 24 * 1024)
    } else {
        response.to_owned()
    };
    if visual_case && !images.is_empty() {
        let visual_source = truncate_utf8(&source, VISUAL_SUMMARY_BYTES);
        match request_judge(
            app,
            db.clone(),
            JudgeRequest {
                target,
                question,
                response: &visual_source,
                criteria: criteria.clone(),
                images,
                timeout_secs,
                visual: true,
                runtime_errors,
                preassigned_trace_id,
            },
        )
        .await
        {
            Ok((verdict, score, reason)) => {
                return JudgeResult {
                    verdict,
                    score,
                    reason,
                    mode: IqJudgeMode::Visual,
                }
            }
            Err(error) if should_fallback_visual(&error) => {
                match request_judge(
                    app,
                    db,
                    JudgeRequest {
                        target,
                        question,
                        response: &source,
                        criteria,
                        images: Vec::new(),
                        timeout_secs,
                        visual: false,
                        runtime_errors,
                        preassigned_trace_id: None,
                    },
                )
                .await
                {
                    Ok((verdict, score, reason)) => {
                        return JudgeResult {
                            verdict,
                            score,
                            reason,
                            mode: IqJudgeMode::SourceFallback,
                        }
                    }
                    Err(_) => return judge_error(IqJudgeMode::SourceFallback),
                }
            }
            Err(_) => return judge_error(IqJudgeMode::Visual),
        }
    }
    match request_judge(
        app,
        db,
        JudgeRequest {
            target,
            question,
            response: &source,
            criteria,
            images: Vec::new(),
            timeout_secs,
            visual: false,
            runtime_errors,
            preassigned_trace_id,
        },
    )
    .await
    {
        Ok((verdict, score, reason)) => JudgeResult {
            verdict,
            score,
            reason,
            mode: if visual_case {
                IqJudgeMode::SourceFallback
            } else {
                IqJudgeMode::Source
            },
        },
        Err(_) => judge_error(if visual_case {
            IqJudgeMode::SourceFallback
        } else {
            IqJudgeMode::Source
        }),
    }
}

fn truncate_utf8(value: &str, max_bytes: usize) -> String {
    if value.len() <= max_bytes {
        return value.to_owned();
    }
    let mut end = max_bytes;
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].to_owned()
}

fn judge_error(mode: IqJudgeMode) -> JudgeResult {
    JudgeResult {
        verdict: IqVerdict::JudgeError,
        score: None,
        reason: "可信裁判请求失败或回复无法解析".into(),
        mode,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fenced_json_and_uses_score_fallback() {
        assert_eq!(
            parse_judge_json("```json\n{\"score\":80,\"reason\":\"符合要求\"}\n```").unwrap(),
            (IqVerdict::Pass, Some(80), "符合要求".into())
        );
        assert_eq!(
            parse_judge_json("{\"verdict\":\"fail\",\"score\":90}")
                .unwrap()
                .0,
            IqVerdict::Fail
        );
    }

    #[test]
    fn rejects_invalid_json_and_out_of_range_score() {
        assert!(parse_judge_json("not json").is_err());
        assert!(parse_judge_json("{\"score\":101}").is_err());
    }

    #[test]
    fn visual_http_400_uses_source_fallback_but_network_errors_do_not() {
        assert!(should_fallback_visual(&AppError::new(
            "IQ_JUDGE_ERROR",
            "upstream returned HTTP 400"
        )));
        assert!(!should_fallback_visual(&AppError::new(
            "IQ_JUDGE_ERROR",
            "upstream request timed out"
        )));
    }

    #[test]
    fn judge_provider_resolution_rejects_disabled_and_uses_override_first() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE providers(id INTEGER PRIMARY KEY, provider_uuid TEXT, cli_key TEXT, enabled INTEGER, availability_test_model TEXT, source_provider_id INTEGER, bridge_type TEXT); INSERT INTO providers VALUES (1, 'disabled', 'claude', 0, 'model-a', NULL, NULL); INSERT INTO providers VALUES (2, 'enabled', 'gemini', 1, 'model-b', NULL, NULL);").unwrap();
        assert!(
            resolve_judge_target(&conn, Some("disabled"), None, Some("enabled"), None).is_err()
        );
        assert_eq!(
            resolve_judge_target(&conn, None, None, Some("enabled"), None).unwrap(),
            JudgeTarget {
                provider_id: 2,
                model: "model-b".into(),
            }
        );
        assert_eq!(
            resolve_judge_target(
                &conn,
                Some("enabled"),
                Some(""),
                Some("disabled"),
                Some("gpt-global")
            )
            .unwrap(),
            JudgeTarget {
                provider_id: 2,
                model: "model-b".into(),
            }
        );
    }

    #[test]
    fn visual_code_summary_is_bounded_in_utf8_bytes() {
        let summary = truncate_utf8(&"语".repeat(3000), VISUAL_SUMMARY_BYTES);
        assert_eq!(summary.len(), 4095);
    }
}
