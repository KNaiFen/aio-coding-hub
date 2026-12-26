use super::fingerprint::{
    ProviderIqFingerprintDecision, ProviderIqFingerprintRunDetail, ProviderIqFingerprintSample,
};
use super::types::*;
use crate::shared::error::{db_err, AppError, AppResult};
use crate::shared::time::{now_unix_millis, now_unix_seconds};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::Value;

const MAX_CASE_NAME_CHARS: usize = 96;
const MAX_CASE_DESCRIPTION_CHARS: usize = 500;
const MAX_CASE_PROMPT_BYTES: usize = 32 * 1024;
const MAX_CASE_CONFIG_BYTES: usize = 8 * 1024;
const MAX_REFERENCE_ARTIFACT_BYTES: usize = 128 * 1024;
const MAX_PREVIEW_FRAME_BASE64_BYTES: usize = 512 * 1024;

fn valid_hh_mm(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 5
        && bytes[2] == b':'
        && bytes[..2].iter().chain(&bytes[3..]).all(u8::is_ascii_digit)
        && value[..2].parse::<u8>().is_ok_and(|hour| hour < 24)
        && value[3..].parse::<u8>().is_ok_and(|minute| minute < 60)
}

fn minute_of_day(value: &str) -> u16 {
    let hour = value[..2].parse::<u16>().expect("validated hour");
    let minute = value[3..].parse::<u16>().expect("validated minute");
    hour * 60 + minute
}

fn in_quiet_hours(current: u16, start: u16, end: u16) -> bool {
    (start <= end && current >= start && current < end)
        || (start > end && (current >= start || current < end))
}

fn token_sql_value(value: u64) -> i64 {
    value.min(i64::MAX as u64) as i64
}

fn token_from_row(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<u64> {
    u64::try_from(row.get::<_, i64>(index)?).map_err(|_| rusqlite::Error::InvalidQuery)
}

fn usage_from_row(row: &rusqlite::Row<'_>, start: usize) -> rusqlite::Result<IqTokenUsage> {
    Ok(IqTokenUsage {
        input_tokens: token_from_row(row, start)?,
        output_tokens: token_from_row(row, start + 1)?,
        reasoning_tokens: token_from_row(row, start + 2)?,
        cache_read_tokens: token_from_row(row, start + 3)?,
        total_tokens: token_from_row(row, start + 4)?,
    })
}

fn invalid(message: &'static str) -> AppError {
    AppError::new("SEC_INVALID_INPUT", message)
}

fn has_disallowed_control(value: &str) -> bool {
    value
        .chars()
        .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
}

fn decode_case(row: &rusqlite::Row<'_>) -> rusqlite::Result<IqTestCase> {
    let case_uuid: String = row.get("case_uuid")?;
    let case_kind: String = row.get("case_kind")?;
    let eval_mode: String = row.get("eval_mode")?;
    let reference_artifact_html: Option<String> =
        row.get("reference_artifact_html").unwrap_or(None);
    let reference_score: Option<u8> = row
        .get::<_, Option<i64>>("reference_score")
        .unwrap_or(None)
        .map(u8::try_from)
        .transpose()
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
    let low_reference_artifact_html: Option<String> =
        row.get("low_reference_artifact_html").unwrap_or(None);
    let low_reference_score: Option<u8> = row
        .get::<_, Option<i64>>("low_reference_score")
        .unwrap_or(None)
        .map(u8::try_from)
        .transpose()
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
    let capture_frame_count: u8 = row
        .get::<_, i64>("capture_frame_count")
        .unwrap_or(i64::from(default_capture_frame_count()))
        .try_into()
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
    let has_default_reference = case_uuid == super::presets::BUILTIN_PELICAN_CASE_UUID;
    Ok(IqTestCase {
        case_uuid,
        name: row.get("name")?,
        description: row.get("description")?,
        case_kind: match case_kind.as_str() {
            "text" => IqCaseKind::Text,
            "visual_html" => IqCaseKind::VisualHtml,
            "fingerprint" => IqCaseKind::Fingerprint,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        prompt: row.get("prompt")?,
        eval_mode: match eval_mode.as_str() {
            "exact" => IqEvalMode::Exact,
            "keyword_regex" => IqEvalMode::KeywordRegex,
            "llm_judge" => IqEvalMode::LlmJudge,
            "hybrid" => IqEvalMode::Hybrid,
            "fingerprint" => IqEvalMode::Fingerprint,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        eval_config_json: row.get("eval_config_json")?,
        max_tokens: row
            .get::<_, i64>("max_tokens")?
            .try_into()
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        timeout_secs: row
            .get::<_, i64>("timeout_secs")?
            .try_into()
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        temperature: row.get("temperature")?,
        is_builtin: row.get::<_, i64>("is_builtin")? != 0,
        enabled: row.get::<_, i64>("enabled")? != 0,
        sort_order: row.get("sort_order")?,
        reference_artifact_html,
        reference_score,
        low_reference_artifact_html,
        low_reference_score,
        capture_frame_count,
        has_default_reference,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub(crate) fn list_cases(conn: &Connection) -> AppResult<Vec<IqTestCase>> {
    let mut statement = conn
        .prepare("SELECT * FROM iq_test_cases ORDER BY sort_order, name, case_uuid")
        .map_err(|error| db_err!("failed to prepare IQ-test case list: {error}"))?;
    let cases = statement
        .query_map([], decode_case)
        .map_err(|error| db_err!("failed to list IQ-test cases: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode IQ-test cases: {error}"))?;
    Ok(cases)
}

fn validate_case_input(input: &IqTestCaseUpsertInput) -> AppResult<()> {
    if (input.case_kind == IqCaseKind::Fingerprint) != (input.eval_mode == IqEvalMode::Fingerprint)
    {
        return Err(invalid("模型指纹题目类型与评估模式必须成对使用"));
    }
    if input
        .case_uuid
        .as_ref()
        .is_some_and(|id| id.trim().is_empty() || id.len() > 128 || has_disallowed_control(id))
    {
        return Err(invalid("题目 ID 无效"));
    }
    if input.name.trim().is_empty()
        || input.name.chars().count() > MAX_CASE_NAME_CHARS
        || has_disallowed_control(&input.name)
        || has_disallowed_control(&input.description)
    {
        return Err(invalid("题目名称不能为空且不能超过 96 个字符"));
    }
    if input.description.chars().count() > MAX_CASE_DESCRIPTION_CHARS
        || input.prompt.trim().is_empty()
        || input.prompt.len() > MAX_CASE_PROMPT_BYTES
        || has_disallowed_control(&input.prompt)
        || input.eval_config_json.len() > MAX_CASE_CONFIG_BYTES
        || !(input.max_tokens == 0 || (64..=65536).contains(&input.max_tokens))
        || !(15..=300).contains(&input.timeout_secs)
        || input
            .temperature
            .is_some_and(|value| !value.is_finite() || !(0.0..=2.0).contains(&value))
        || !matches!(input.capture_frame_count, 4 | 6 | 8)
        || input.reference_score.is_some_and(|score| score > 100)
        || input
            .reference_artifact_html
            .as_deref()
            .is_some_and(|html| html.len() > MAX_REFERENCE_ARTIFACT_BYTES)
        || input.low_reference_score.is_some_and(|score| score > 100)
        || input
            .low_reference_artifact_html
            .as_deref()
            .is_some_and(|html| html.len() > MAX_REFERENCE_ARTIFACT_BYTES)
    {
        return Err(invalid("智商测试题目参数超出允许范围"));
    }
    let config: Value = serde_json::from_str(&input.eval_config_json)
        .map_err(|_| invalid("评估配置必须是合法 JSON"))?;
    if !config.is_object() {
        return Err(invalid("评估配置必须是 JSON 对象"));
    }
    for key in ["extract_regex", "match_regex"] {
        if let Some(value) = config.get(key) {
            let pattern = value
                .as_str()
                .ok_or_else(|| invalid("评估正则表达式必须是字符串"))?;
            if pattern.len() > 256 || regex::Regex::new(pattern).is_err() {
                return Err(invalid("评估正则表达式无效或超过 256 字节"));
            }
        }
    }
    Ok(())
}

fn normalize_reference_html(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

pub(crate) fn upsert_case(
    conn: &mut Connection,
    input: &IqTestCaseUpsertInput,
) -> AppResult<IqTestCase> {
    validate_case_input(input)?;
    let now = now_unix_seconds();
    let case_uuid = input
        .case_uuid
        .clone()
        .unwrap_or_else(crate::shared::uuid::new_uuid_v4);
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| db_err!("failed to start IQ-test case update: {error}"))?;
    let existing: Option<(bool, String, Option<String>, Option<String>)> = tx
        .query_row(
            "SELECT is_builtin, case_kind, reference_artifact_html, low_reference_artifact_html FROM iq_test_cases WHERE case_uuid = ?1",
            [&case_uuid],
            |row| {
                Ok((
                    row.get::<_, i64>(0)? != 0,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2).unwrap_or(None),
                    row.get::<_, Option<String>>(3).unwrap_or(None),
                ))
            },
        )
        .optional()
        .map_err(|error| db_err!("failed to inspect IQ-test case: {error}"))?;
    let (next_ref_html, next_ref_score) = if input.reset_reference_to_default
        && case_uuid == super::presets::BUILTIN_PELICAN_CASE_UUID
    {
        (
            Some(super::presets::BUILTIN_PELICAN_REFERENCE_HTML.to_owned()),
            Some(super::presets::BUILTIN_PELICAN_REFERENCE_SCORE),
        )
    } else {
        let html = normalize_reference_html(input.reference_artifact_html.as_deref());
        let score = html.as_ref().and(input.reference_score);
        (html, score)
    };
    let (next_low_ref_html, next_low_ref_score) = if input.reset_low_reference_to_default
        && case_uuid == super::presets::BUILTIN_PELICAN_CASE_UUID
    {
        (
            Some(super::presets::BUILTIN_PELICAN_LOW_REFERENCE_HTML.to_owned()),
            Some(super::presets::BUILTIN_PELICAN_LOW_REFERENCE_SCORE),
        )
    } else {
        let html = normalize_reference_html(input.low_reference_artifact_html.as_deref());
        let score = html.as_ref().and(input.low_reference_score);
        (html, score)
    };
    if let Some((true, existing_kind, previous_ref_html, previous_low_ref_html)) = existing {
        if existing_kind == "visual_html" {
            let clear_high_cache = previous_ref_html != next_ref_html;
            let clear_low_cache = previous_low_ref_html != next_low_ref_html;
            tx.execute(
                "UPDATE iq_test_cases SET enabled = ?1, reference_artifact_html = ?2, reference_score = ?3, low_reference_artifact_html = ?4, low_reference_score = ?5, capture_frame_count = ?6, reference_preview_frames_json = CASE WHEN ?7 THEN NULL ELSE reference_preview_frames_json END, low_reference_preview_frames_json = CASE WHEN ?8 THEN NULL ELSE low_reference_preview_frames_json END, updated_at = ?9 WHERE case_uuid = ?10",
                params![
                    input.enabled,
                    next_ref_html,
                    next_ref_score.map(i64::from),
                    next_low_ref_html,
                    next_low_ref_score.map(i64::from),
                    i64::from(input.capture_frame_count),
                    clear_high_cache,
                    clear_low_cache,
                    now,
                    case_uuid
                ],
            )
            .map_err(|error| db_err!("failed to update builtin visual IQ-test case: {error}"))?;
        } else {
            tx.execute(
                "UPDATE iq_test_cases SET enabled = ?1, updated_at = ?2 WHERE case_uuid = ?3",
                params![input.enabled, now, case_uuid],
            )
            .map_err(|error| db_err!("failed to toggle builtin IQ-test case: {error}"))?;
        }
    } else {
        let (previous_ref_html, previous_low_ref_html) = existing
            .map(|(_, _, ref_html, low_ref_html)| (ref_html, low_ref_html))
            .unwrap_or((None, None));
        let clear_high_cache = previous_ref_html != next_ref_html;
        let clear_low_cache = previous_low_ref_html != next_low_ref_html;
        let created_at: i64 = tx
            .query_row(
                "SELECT created_at FROM iq_test_cases WHERE case_uuid = ?1",
                [&case_uuid],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| db_err!("failed to inspect IQ-test case creation time: {error}"))?
            .unwrap_or(now);
        let (store_ref_html, store_ref_score, store_low_ref_html, store_low_ref_score) =
            if input.case_kind == IqCaseKind::VisualHtml {
                (
                    next_ref_html,
                    next_ref_score,
                    next_low_ref_html,
                    next_low_ref_score,
                )
            } else {
                (None, None, None, None)
            };
        tx.execute(
            r#"INSERT INTO iq_test_cases(
                case_uuid, name, description, case_kind, prompt, eval_mode,
                eval_config_json, max_tokens, timeout_secs, temperature,
                is_builtin, enabled, sort_order, reference_artifact_html,
                reference_score, low_reference_artifact_html, low_reference_score,
                capture_frame_count, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
            ON CONFLICT(case_uuid) DO UPDATE SET name=excluded.name,
                description=excluded.description, case_kind=excluded.case_kind,
                prompt=excluded.prompt, eval_mode=excluded.eval_mode,
                eval_config_json=excluded.eval_config_json, max_tokens=excluded.max_tokens,
                timeout_secs=excluded.timeout_secs, temperature=excluded.temperature,
                enabled=excluded.enabled, sort_order=excluded.sort_order,
                reference_artifact_html=excluded.reference_artifact_html,
                reference_score=excluded.reference_score,
                low_reference_artifact_html=excluded.low_reference_artifact_html,
                low_reference_score=excluded.low_reference_score,
                capture_frame_count=excluded.capture_frame_count,
                reference_preview_frames_json=CASE WHEN ?20 THEN NULL ELSE iq_test_cases.reference_preview_frames_json END,
                low_reference_preview_frames_json=CASE WHEN ?21 THEN NULL ELSE iq_test_cases.low_reference_preview_frames_json END,
                updated_at=excluded.updated_at"#,
            params![
                case_uuid,
                input.name.trim(),
                input.description,
                input.case_kind.as_str(),
                input.prompt,
                input.eval_mode.as_str(),
                input.eval_config_json,
                input.max_tokens,
                input.timeout_secs,
                input.temperature,
                input.enabled,
                input.sort_order,
                store_ref_html,
                store_ref_score.map(i64::from),
                store_low_ref_html,
                store_low_ref_score.map(i64::from),
                i64::from(input.capture_frame_count),
                created_at,
                now,
                clear_high_cache,
                clear_low_cache
            ],
        )
        .map_err(|error| db_err!("failed to save IQ-test case: {error}"))?;
    }
    let case = tx
        .query_row(
            "SELECT * FROM iq_test_cases WHERE case_uuid = ?1",
            [&case_uuid],
            decode_case,
        )
        .map_err(|error| db_err!("failed to read saved IQ-test case: {error}"))?;
    tx.commit()
        .map_err(|error| db_err!("failed to commit IQ-test case update: {error}"))?;
    Ok(case)
}

pub(crate) fn set_case_reference(
    conn: &mut Connection,
    case_uuid: &str,
    reference_artifact_html: Option<&str>,
    reference_score: Option<u8>,
    reference_role: Option<&str>,
) -> AppResult<IqTestCase> {
    if case_uuid.trim().is_empty() || case_uuid.len() > 128 {
        return Err(invalid("题目 ID 无效"));
    }
    if reference_score.is_some_and(|score| score > 100) {
        return Err(invalid("参考分必须在 0 到 100 之间"));
    }
    let is_low = match reference_role
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        None | Some("high") => false,
        Some("low") => true,
        Some(_) => return Err(invalid("参考答案角色必须是 high 或 low")),
    };
    let normalized_html = normalize_reference_html(reference_artifact_html);
    if normalized_html
        .as_deref()
        .is_some_and(|html| html.len() > MAX_REFERENCE_ARTIFACT_BYTES)
    {
        return Err(invalid("参考答案不能超过 128 KiB"));
    }
    let normalized_score = normalized_html.as_ref().and(reference_score);
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| db_err!("failed to start IQ-test reference update: {error}"))?;
    let kind: Option<String> = tx
        .query_row(
            "SELECT case_kind FROM iq_test_cases WHERE case_uuid = ?1",
            [case_uuid],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| db_err!("failed to inspect IQ-test case kind: {error}"))?;
    let Some(kind) = kind else {
        return Err(invalid("题目不存在"));
    };
    if kind != "visual_html" {
        return Err(invalid("仅画图动效题支持设置视觉参考答案"));
    }
    let sql = if is_low {
        "UPDATE iq_test_cases SET low_reference_artifact_html = ?1, low_reference_score = ?2, low_reference_preview_frames_json = NULL, updated_at = ?3 WHERE case_uuid = ?4"
    } else {
        "UPDATE iq_test_cases SET reference_artifact_html = ?1, reference_score = ?2, reference_preview_frames_json = NULL, updated_at = ?3 WHERE case_uuid = ?4"
    };
    tx.execute(
        sql,
        params![
            normalized_html,
            normalized_score.map(i64::from),
            now_unix_seconds(),
            case_uuid
        ],
    )
    .map_err(|error| db_err!("failed to update IQ-test reference artifact: {error}"))?;
    let case = tx
        .query_row(
            "SELECT * FROM iq_test_cases WHERE case_uuid = ?1",
            [case_uuid],
            decode_case,
        )
        .map_err(|error| db_err!("failed to read updated IQ-test case: {error}"))?;
    tx.commit()
        .map_err(|error| db_err!("failed to commit IQ-test reference update: {error}"))?;
    Ok(case)
}

pub(crate) fn get_case_reference_preview_frames(
    conn: &Connection,
    case_uuid: &str,
    is_low: bool,
) -> AppResult<Option<String>> {
    let sql = if is_low {
        "SELECT low_reference_preview_frames_json FROM iq_test_cases WHERE case_uuid = ?1"
    } else {
        "SELECT reference_preview_frames_json FROM iq_test_cases WHERE case_uuid = ?1"
    };
    conn.query_row(sql, [case_uuid], |row| row.get(0))
        .optional()
        .map(Option::flatten)
        .map_err(|error| db_err!("failed to read reference preview cache: {error}"))
}

pub(crate) fn set_case_reference_preview_frames(
    conn: &Connection,
    case_uuid: &str,
    frames_json: Option<&str>,
    is_low: bool,
) -> AppResult<()> {
    let sql = if is_low {
        "UPDATE iq_test_cases SET low_reference_preview_frames_json = ?1 WHERE case_uuid = ?2"
    } else {
        "UPDATE iq_test_cases SET reference_preview_frames_json = ?1 WHERE case_uuid = ?2"
    };
    conn.execute(sql, params![frames_json, case_uuid])
        .map(|_| ())
        .map_err(|error| db_err!("failed to write reference preview cache: {error}"))
}

pub(crate) fn delete_case(conn: &mut Connection, case_uuid: &str) -> AppResult<bool> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| db_err!("failed to start IQ-test case deletion: {error}"))?;
    let builtin: Option<bool> = tx
        .query_row(
            "SELECT is_builtin FROM iq_test_cases WHERE case_uuid = ?1",
            [case_uuid],
            |row| row.get::<_, i64>(0).map(|value| value != 0),
        )
        .optional()
        .map_err(|error| db_err!("failed to inspect IQ-test case before delete: {error}"))?;
    if builtin == Some(true) {
        return Err(invalid("内置智商测试题不可删除"));
    }
    let deleted = tx
        .execute(
            "DELETE FROM iq_test_cases WHERE case_uuid = ?1",
            [case_uuid],
        )
        .map_err(|error| db_err!("failed to delete IQ-test case: {error}"))?;
    if deleted > 0 {
        let mut statement = tx
            .prepare("SELECT provider_id, case_uuids_json FROM provider_iq_configs")
            .map_err(|error| db_err!("failed to load IQ-test case references: {error}"))?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|error| db_err!("failed to query IQ-test case references: {error}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| db_err!("failed to decode IQ-test case references: {error}"))?;
        drop(statement);
        for (provider_id, raw) in rows {
            let mut ids: Vec<String> = serde_json::from_str(&raw)
                .map_err(|error| db_err!("invalid stored IQ-test case references: {error}"))?;
            ids.retain(|id| id != case_uuid);
            tx.execute(
                "UPDATE provider_iq_configs SET case_uuids_json = ?1 WHERE provider_id = ?2",
                params![
                    serde_json::to_string(&ids)
                        .map_err(|error| db_err!("failed to encode case references: {error}"))?,
                    provider_id
                ],
            )
            .map_err(|error| db_err!("failed to clear deleted IQ-test case reference: {error}"))?;
        }
    }
    tx.commit()
        .map_err(|error| db_err!("failed to commit IQ-test case deletion: {error}"))?;
    Ok(deleted > 0)
}

pub(crate) fn get_global_settings(conn: &Connection) -> AppResult<IqGlobalSettings> {
    conn.query_row(
        "SELECT default_judge_provider_uuid, default_judge_model, retention_days, max_artifacts_per_provider, fingerprint_auto_sync_enabled, fingerprint_last_sync_check_at, fingerprint_concurrency, updated_at FROM iq_global_settings WHERE id = 1",
        [],
        |row| Ok(IqGlobalSettings {
            default_judge_provider_uuid: row.get(0)?, default_judge_model: row.get(1)?,
            retention_days: row.get::<_, i64>(2)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
            max_artifacts_per_provider: row.get::<_, i64>(3)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
            fingerprint_auto_sync_enabled: row.get::<_, i64>(4)? != 0,
            fingerprint_last_sync_check_at: row.get(5)?,
            fingerprint_concurrency: row.get::<_, i64>(6)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
            updated_at: row.get(7)?,
        }),
    )
    .map_err(|error| db_err!("failed to read IQ-test global settings: {error}"))
}

pub(crate) fn set_global_settings(
    conn: &Connection,
    input: &IqGlobalSettingsInput,
) -> AppResult<IqGlobalSettings> {
    if !(1..=90).contains(&input.retention_days)
        || !(5..=200).contains(&input.max_artifacts_per_provider)
        || !(1..=3).contains(&input.fingerprint_concurrency)
    {
        return Err(invalid("智商测试保留策略或指纹并发数超出允许范围"));
    }
    for value in [
        &input.default_judge_provider_uuid,
        &input.default_judge_model,
    ]
    .into_iter()
    .flatten()
    {
        if value.len() > 256 || value.chars().any(char::is_control) {
            return Err(invalid("默认裁判供应商或模型无效"));
        }
    }
    conn.execute(
        r#"INSERT INTO iq_global_settings(id, default_judge_provider_uuid, default_judge_model,
            retention_days, max_artifacts_per_provider, fingerprint_auto_sync_enabled,
            fingerprint_concurrency, updated_at)
           VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT(id) DO UPDATE SET default_judge_provider_uuid=excluded.default_judge_provider_uuid,
            default_judge_model=excluded.default_judge_model, retention_days=excluded.retention_days,
            max_artifacts_per_provider=excluded.max_artifacts_per_provider,
            fingerprint_auto_sync_enabled=excluded.fingerprint_auto_sync_enabled,
            fingerprint_concurrency=excluded.fingerprint_concurrency, updated_at=excluded.updated_at"#,
        params![
            input.default_judge_provider_uuid,
            input.default_judge_model,
            input.retention_days,
            input.max_artifacts_per_provider,
            input.fingerprint_auto_sync_enabled,
            i64::from(input.fingerprint_concurrency),
            now_unix_seconds()
        ],
    )
    .map_err(|error| db_err!("failed to update IQ-test global settings: {error}"))?;
    get_global_settings(conn)
}

pub(crate) fn touch_fingerprint_sync_check_at(conn: &Connection, unix_secs: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE iq_global_settings SET fingerprint_last_sync_check_at = ?1 WHERE id = 1",
        [unix_secs],
    )
    .map(|_| ())
    .map_err(|error| db_err!("failed to update fingerprint sync check time: {error}"))
}

fn default_config(provider_id: i64) -> ProviderIqConfig {
    ProviderIqConfig {
        provider_id,
        enabled: false,
        normal_interval_minutes: 60,
        abnormal_interval_minutes: 10,
        test_model: None,
        fingerprint_expected_target: None,
        fingerprint_min_confidence: default_fingerprint_min_confidence(),
        suite_mode: IqSuiteMode::All,
        case_uuids: Vec::new(),
        round_robin_cursor: 0,
        judge_provider_uuid: None,
        judge_model: None,
        quarantine_enabled: false,
        quarantine_trigger_level: IqQuarantineTriggerLevel::FailOnly,
        quarantine_consecutive_failures: 1,
        quarantine_max_duration_minutes: 0,
        daily_max_runs: 24,
        quiet_hours_start: None,
        quiet_hours_end: None,
        reasoning_effort: None,
        client_simulation_mode: IqClientSimulationMode::Standard,
        updated_at: now_unix_seconds(),
    }
}

pub(crate) fn get_provider_config(
    conn: &Connection,
    provider_id: i64,
) -> AppResult<ProviderIqConfig> {
    if provider_id <= 0 {
        return Err(invalid("供应商 ID 无效"));
    }
    let config = conn.query_row(
        "SELECT provider_id, enabled, normal_interval_minutes, abnormal_interval_minutes, test_model, fingerprint_expected_target, fingerprint_min_confidence, suite_mode, case_uuids_json, round_robin_cursor, judge_provider_uuid, judge_model, quarantine_enabled, quarantine_trigger_level, quarantine_consecutive_failures, quarantine_max_duration_minutes, daily_max_runs, quiet_hours_start, quiet_hours_end, reasoning_effort, client_simulation_mode, updated_at FROM provider_iq_configs WHERE provider_id = ?1",
        [provider_id],
        |row| {
            let suite: String = row.get(7)?;
            let level: String = row.get(13)?;
            let simulation: String = row.get(20)?;
            Ok(ProviderIqConfig {
                provider_id: row.get(0)?, enabled: row.get::<_, i64>(1)? != 0,
                normal_interval_minutes: row.get::<_, i64>(2)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
                abnormal_interval_minutes: row.get::<_, i64>(3)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
                test_model: row.get(4)?, fingerprint_expected_target: row.get(5)?,
                fingerprint_min_confidence: row.get::<_, i64>(6)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
                suite_mode: match suite.as_str() { "all" => IqSuiteMode::All, "round_robin" => IqSuiteMode::RoundRobin, _ => return Err(rusqlite::Error::InvalidQuery) },
                case_uuids: serde_json::from_str(&row.get::<_, String>(8)?).map_err(|_| rusqlite::Error::InvalidQuery)?,
                round_robin_cursor: row.get(9)?, judge_provider_uuid: row.get(10)?, judge_model: row.get(11)?,
                quarantine_enabled: row.get::<_, i64>(12)? != 0,
                quarantine_trigger_level: match level.as_str() { "fail_only" => IqQuarantineTriggerLevel::FailOnly, "degraded_or_fail" => IqQuarantineTriggerLevel::DegradedOrFail, _ => return Err(rusqlite::Error::InvalidQuery) },
                quarantine_consecutive_failures: row.get::<_, i64>(14)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
                quarantine_max_duration_minutes: row.get::<_, i64>(15)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
                daily_max_runs: row.get::<_, i64>(16)?.try_into().map_err(|_| rusqlite::Error::InvalidQuery)?,
                quiet_hours_start: row.get(17)?, quiet_hours_end: row.get(18)?, reasoning_effort: row.get(19)?,
                client_simulation_mode: match simulation.as_str() { "standard" => IqClientSimulationMode::Standard, "match_cli" => IqClientSimulationMode::MatchCli, _ => return Err(rusqlite::Error::InvalidQuery) },
                updated_at: row.get(21)?,
            })
        },
    ).optional().map_err(|error| db_err!("failed to read provider IQ-test config: {error}"))?;
    Ok(config.unwrap_or_else(|| default_config(provider_id)))
}

pub(crate) fn load_provider_target(
    conn: &Connection,
    provider_id: i64,
) -> AppResult<(String, Option<String>)> {
    let (_, _, target_cli_key, default_model) = load_provider_target_meta(conn, provider_id)?;
    Ok((target_cli_key, default_model))
}

pub(crate) fn load_provider_target_meta(
    conn: &Connection,
    provider_id: i64,
) -> AppResult<(String, String, String, Option<String>)> {
    conn.query_row(
        "SELECT p.name, p.cli_key, COALESCE(source.cli_key, p.cli_key), COALESCE(NULLIF(TRIM(p.availability_test_model), ''), source.availability_test_model)
         FROM providers p LEFT JOIN providers source ON source.id = p.source_provider_id AND p.bridge_type IS NOT NULL
         WHERE p.id = ?1 AND p.enabled = 1",
        [provider_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    ).map_err(|error| AppError::new("IQ_TEST_ERROR", format!("测试供应商不存在或已停用：{error}")))
}

pub(crate) fn set_provider_config(
    conn: &mut Connection,
    input: &ProviderIqConfigInput,
) -> AppResult<(ProviderIqConfig, bool)> {
    if input.provider_id <= 0
        || !(5..=1440).contains(&input.normal_interval_minutes)
        || !(1..=1440).contains(&input.abnormal_interval_minutes)
        || !(1..=5).contains(&input.quarantine_consecutive_failures)
        || input.quarantine_max_duration_minutes > 10080
        || input.round_robin_cursor < 0
        || input.daily_max_runs > 288
        || !(50..=99).contains(&input.fingerprint_min_confidence)
        || input
            .fingerprint_expected_target
            .as_deref()
            .is_some_and(|value| value.trim().len() > 256 || value.chars().any(char::is_control))
        || input.quiet_hours_start.is_some() != input.quiet_hours_end.is_some()
        || input
            .quiet_hours_start
            .as_deref()
            .is_some_and(|value| !valid_hh_mm(value))
        || input
            .quiet_hours_end
            .as_deref()
            .is_some_and(|value| !valid_hh_mm(value))
        || input
            .reasoning_effort
            .as_deref()
            .is_some_and(|value| !is_valid_reasoning_effort(value))
        || (input.enabled && input.case_uuids.is_empty())
        || input.case_uuids.len() > 100
        || input
            .case_uuids
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len()
            != input.case_uuids.len()
    {
        return Err(invalid("供应商智商测试配置超出允许范围"));
    }
    let fingerprint_expected_target = input
        .fingerprint_expected_target
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    for value in [
        &input.test_model,
        &input.judge_provider_uuid,
        &input.judge_model,
    ]
    .into_iter()
    .flatten()
    {
        if value.len() > 256 || value.chars().any(char::is_control) {
            return Err(invalid("供应商模型配置无效"));
        }
    }
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| db_err!("failed to start provider IQ-test config update: {error}"))?;
    let previous_test_model: Option<String> = tx
        .query_row(
            "SELECT test_model FROM provider_iq_configs WHERE provider_id = ?1",
            [input.provider_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| db_err!("failed to read previous IQ-test model: {error}"))?
        .flatten();
    for case_uuid in &input.case_uuids {
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM iq_test_cases WHERE case_uuid = ?1 AND enabled = 1)",
                [case_uuid],
                |row| row.get(0),
            )
            .map_err(|error| db_err!("failed to validate IQ-test case selection: {error}"))?;
        if !exists {
            return Err(invalid("题组包含不存在或已停用的题目"));
        }
    }
    let case_json = serde_json::to_string(&input.case_uuids)
        .map_err(|error| db_err!("failed to encode IQ-test case selection: {error}"))?;
    tx.execute(
        r#"INSERT INTO provider_iq_configs(provider_id, enabled, normal_interval_minutes, abnormal_interval_minutes,
          test_model, fingerprint_expected_target, fingerprint_min_confidence, suite_mode, case_uuids_json, round_robin_cursor, judge_provider_uuid, judge_model,
          quarantine_enabled, quarantine_trigger_level, quarantine_consecutive_failures,
          quarantine_max_duration_minutes, daily_max_runs, quiet_hours_start, quiet_hours_end, reasoning_effort, client_simulation_mode, updated_at)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)
          ON CONFLICT(provider_id) DO UPDATE SET enabled=excluded.enabled,
          normal_interval_minutes=excluded.normal_interval_minutes, abnormal_interval_minutes=excluded.abnormal_interval_minutes,
          test_model=excluded.test_model, fingerprint_expected_target=excluded.fingerprint_expected_target,
          fingerprint_min_confidence=excluded.fingerprint_min_confidence, suite_mode=excluded.suite_mode, case_uuids_json=excluded.case_uuids_json,
          judge_provider_uuid=excluded.judge_provider_uuid,
          judge_model=excluded.judge_model, quarantine_enabled=excluded.quarantine_enabled,
          quarantine_trigger_level=excluded.quarantine_trigger_level,
          quarantine_consecutive_failures=excluded.quarantine_consecutive_failures,
          quarantine_max_duration_minutes=excluded.quarantine_max_duration_minutes, daily_max_runs=excluded.daily_max_runs,
          quiet_hours_start=excluded.quiet_hours_start, quiet_hours_end=excluded.quiet_hours_end,
          reasoning_effort=excluded.reasoning_effort, client_simulation_mode=excluded.client_simulation_mode,
          updated_at=excluded.updated_at"#,
        params![input.provider_id, input.enabled, input.normal_interval_minutes, input.abnormal_interval_minutes,
            input.test_model, fingerprint_expected_target, input.fingerprint_min_confidence, input.suite_mode.as_str(), case_json, input.round_robin_cursor, input.judge_provider_uuid,
            input.judge_model, input.quarantine_enabled, input.quarantine_trigger_level.as_str(),
            input.quarantine_consecutive_failures, input.quarantine_max_duration_minutes, input.daily_max_runs,
            input.quiet_hours_start, input.quiet_hours_end, input.reasoning_effort, input.client_simulation_mode.as_str(), now_unix_seconds()],
    ).map_err(|error| db_err!("failed to save provider IQ-test config: {error}"))?;
    let quarantine_cleared = if !input.enabled
        || !input.quarantine_enabled
        || previous_test_model.as_deref() != input.test_model.as_deref()
    {
        tx.execute(
            "DELETE FROM provider_iq_quarantine WHERE provider_id = ?1",
            [input.provider_id],
        )
        .map_err(|error| db_err!("failed to clear stale IQ-test quarantine: {error}"))?
            > 0
    } else {
        false
    };
    let config = get_provider_config(&tx, input.provider_id)?;
    tx.commit()
        .map_err(|error| db_err!("failed to commit provider IQ-test config: {error}"))?;
    Ok((config, quarantine_cleared))
}

#[derive(Clone, Copy)]
pub(crate) struct IqRunInput<'a> {
    pub provider_id: i64,
    pub trace_id: &'a str,
    pub trigger: IqTriggerSource,
    pub started_at_ms: i64,
    pub finished_at_ms: i64,
    pub tested_model: Option<&'a str>,
    pub verdict: IqVerdict,
    pub score: Option<u8>,
    pub summary: &'a str,
    pub case_results: &'a [IqCaseResult],
    pub usage: &'a IqTokenUsage,
    pub run_conditions_json: &'a str,
}

pub(crate) fn insert_run(conn: &Connection, input: &IqRunInput<'_>) -> AppResult<i64> {
    let IqRunInput {
        provider_id,
        trace_id,
        trigger,
        started_at_ms,
        finished_at_ms,
        tested_model,
        verdict,
        score,
        summary,
        case_results,
        usage,
        run_conditions_json,
    } = *input;
    if provider_id <= 0
        || trace_id.trim().is_empty()
        || trace_id.len() > 128
        || started_at_ms < 0
        || finished_at_ms < started_at_ms
        || score.is_some_and(|score| score > 100)
        || summary.len() > 4096
    {
        return Err(invalid("智商测试运行记录无效"));
    }
    let results_json = serde_json::to_string(case_results)
        .map_err(|error| db_err!("failed to encode IQ-test results: {error}"))?;
    conn.execute("INSERT INTO provider_iq_runs(provider_id, trace_id, trigger_source, started_at_ms, finished_at_ms, tested_model, overall_verdict, overall_score, summary, case_results_json, input_tokens, output_tokens, reasoning_tokens, cache_read_tokens, total_tokens, run_conditions_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        params![provider_id, trace_id, trigger.as_str(), started_at_ms, finished_at_ms, tested_model, verdict.as_str(), score, summary, results_json,
            token_sql_value(usage.input_tokens), token_sql_value(usage.output_tokens), token_sql_value(usage.reasoning_tokens),
            token_sql_value(usage.cache_read_tokens), token_sql_value(usage.total_tokens), run_conditions_json])
        .map_err(|error| db_err!("failed to insert provider IQ-test run: {error}"))?;
    Ok(conn.last_insert_rowid())
}

pub(crate) fn insert_artifact(
    conn: &Connection,
    artifact: &ProviderIqArtifactView,
) -> AppResult<i64> {
    if artifact.run_id <= 0
        || artifact.provider_id <= 0
        || artifact.content_text.len() > 256 * 1024
        || artifact
            .preview_frame_png_base64
            .as_ref()
            .is_some_and(|frame| frame.len() > MAX_PREVIEW_FRAME_BASE64_BYTES)
        || artifact
            .preview_sheet_base64
            .as_ref()
            .is_some_and(|sheet| sheet.len() > MAX_PREVIEW_FRAME_BASE64_BYTES)
        || artifact.judge_score.is_some_and(|score| score > 100)
    {
        return Err(invalid("智商测试画作记录无效"));
    }
    if artifact.runtime_errors.len() > 5
        || artifact
            .runtime_errors
            .iter()
            .any(|error| error.chars().count() > 240)
    {
        return Err(invalid("智商测试运行期报错记录无效"));
    }
    let runtime_errors_json = serde_json::to_string(&artifact.runtime_errors)
        .map_err(|error| db_err!("failed to encode IQ-test runtime errors: {error}"))?;
    conn.execute("INSERT INTO provider_iq_artifacts(run_id, provider_id, case_uuid, case_name, created_at_ms, artifact_kind, content_text, preview_frame_png_base64, preview_sheet_base64, judge_mode, judge_verdict, judge_score, judge_reason, runtime_errors_json, is_protected) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![artifact.run_id, artifact.provider_id, artifact.case_uuid, artifact.case_name, artifact.created_at_ms,
            artifact.artifact_kind.as_str(), artifact.content_text, artifact.preview_frame_png_base64, artifact.preview_sheet_base64,
            match artifact.judge_mode { IqJudgeMode::Visual => "visual", IqJudgeMode::Source => "source", IqJudgeMode::SourceFallback => "source_fallback", IqJudgeMode::None => "none" },
            artifact.judge_verdict.as_str(), artifact.judge_score, artifact.judge_reason, runtime_errors_json, artifact.is_protected])
        .map_err(|error| db_err!("failed to insert provider IQ-test artifact: {error}"))?;
    Ok(conn.last_insert_rowid())
}

pub(crate) fn list_artifacts(
    conn: &Connection,
    provider_id: i64,
    limit: u32,
) -> AppResult<Vec<ProviderIqArtifactView>> {
    if provider_id <= 0 {
        return Err(invalid("供应商 ID 无效"));
    }
    let mut statement = conn.prepare("SELECT id, run_id, provider_id, case_uuid, case_name, created_at_ms, artifact_kind, content_text, preview_frame_png_base64, judge_mode, judge_verdict, judge_score, judge_reason, runtime_errors_json, is_protected, preview_sheet_base64 FROM provider_iq_artifacts WHERE provider_id = ?1 ORDER BY created_at_ms DESC, id DESC LIMIT ?2")
        .map_err(|error| db_err!("failed to prepare IQ-test artifact list: {error}"))?;
    let rows = statement
        .query_map(params![provider_id, limit.clamp(1, 500)], decode_artifact)
        .map_err(|error| db_err!("failed to query IQ-test artifacts: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode IQ-test artifacts: {error}"))
}

fn decode_artifact(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderIqArtifactView> {
    let mode: String = row.get(9)?;
    let verdict: String = row.get(10)?;
    let artifact_kind: String = row.get(6)?;
    Ok(ProviderIqArtifactView {
        id: row.get(0)?,
        run_id: row.get(1)?,
        provider_id: row.get(2)?,
        case_uuid: row.get(3)?,
        case_name: row.get(4)?,
        created_at_ms: row.get(5)?,
        artifact_kind: match artifact_kind.as_str() {
            "html" => IqArtifactKind::Html,
            "svg" => IqArtifactKind::Svg,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        content_text: row.get(7)?,
        preview_frame_png_base64: row.get(8)?,
        preview_sheet_base64: row.get(15).unwrap_or(None),
        judge_mode: match mode.as_str() {
            "visual" => IqJudgeMode::Visual,
            "source" => IqJudgeMode::Source,
            "source_fallback" => IqJudgeMode::SourceFallback,
            "none" => IqJudgeMode::None,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        judge_verdict: parse_verdict(&verdict).ok_or(rusqlite::Error::InvalidQuery)?,
        judge_score: row
            .get::<_, Option<i64>>(11)?
            .map(u8::try_from)
            .transpose()
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        judge_reason: row.get(12)?,
        runtime_errors: serde_json::from_str(&row.get::<_, String>(13)?)
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        is_protected: row.get::<_, i64>(14)? != 0,
    })
}

fn parse_verdict(value: &str) -> Option<IqVerdict> {
    match value {
        "pass" => Some(IqVerdict::Pass),
        "degraded" => Some(IqVerdict::Degraded),
        "fail" => Some(IqVerdict::Fail),
        "truncated" => Some(IqVerdict::Truncated),
        "review" => Some(IqVerdict::Review),
        "judge_error" => Some(IqVerdict::JudgeError),
        "transport_error" => Some(IqVerdict::TransportError),
        _ => None,
    }
}

pub(crate) fn list_runs(
    conn: &Connection,
    provider_id: i64,
    limit: u32,
    verdict_filter: Option<&str>,
) -> AppResult<Vec<ProviderIqRunSummary>> {
    if provider_id <= 0 || verdict_filter.is_some_and(|verdict| parse_verdict(verdict).is_none()) {
        return Err(invalid("智商测试历史查询参数无效"));
    }
    let mut statement = conn.prepare("SELECT r.id, r.provider_id, r.trace_id, r.trigger_source, r.started_at_ms, r.finished_at_ms, r.tested_model, r.overall_verdict, r.overall_score, r.summary, EXISTS(SELECT 1 FROM provider_iq_artifacts a WHERE a.run_id = r.id), r.input_tokens, r.output_tokens, r.reasoning_tokens, r.cache_read_tokens, r.total_tokens, r.is_protected FROM provider_iq_runs r WHERE r.provider_id = ?1 AND (?2 IS NULL OR r.overall_verdict = ?2) ORDER BY r.finished_at_ms DESC, r.id DESC LIMIT ?3")
        .map_err(|error| db_err!("failed to prepare IQ-test run list: {error}"))?;
    let rows = statement
        .query_map(
            params![provider_id, verdict_filter, limit.clamp(1, 500)],
            decode_run_summary,
        )
        .map_err(|error| db_err!("failed to query IQ-test runs: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode IQ-test runs: {error}"))
}

fn validate_global_filters(cli_key: Option<&str>, provider_id: Option<i64>) -> AppResult<()> {
    if cli_key.is_some_and(|value| !matches!(value, "claude" | "codex" | "gemini" | "grok"))
        || provider_id.is_some_and(|value| value <= 0)
    {
        return Err(invalid("跨供应商智商测试查询参数无效"));
    }
    Ok(())
}

pub(crate) fn list_all_runs(
    conn: &Connection,
    cli_key: Option<&str>,
    provider_id: Option<i64>,
    verdict_filter: Option<&str>,
    limit: u32,
) -> AppResult<Vec<GlobalIqRunSummary>> {
    validate_global_filters(cli_key, provider_id)?;
    if verdict_filter.is_some_and(|verdict| parse_verdict(verdict).is_none()) {
        return Err(invalid("跨供应商智商测试判定筛选无效"));
    }
    let mut statement = conn.prepare(
        "SELECT p.name, p.cli_key, r.id, r.provider_id, r.trace_id, r.trigger_source, r.started_at_ms, r.finished_at_ms, r.tested_model, r.overall_verdict, r.overall_score, r.summary, EXISTS(SELECT 1 FROM provider_iq_artifacts a WHERE a.run_id = r.id), r.input_tokens, r.output_tokens, r.reasoning_tokens, r.cache_read_tokens, r.total_tokens, r.is_protected FROM provider_iq_runs r JOIN providers p ON p.id = r.provider_id WHERE (?1 IS NULL OR p.cli_key = ?1) AND (?2 IS NULL OR r.provider_id = ?2) AND (?3 IS NULL OR r.overall_verdict = ?3) ORDER BY r.finished_at_ms DESC, r.id DESC LIMIT ?4",
    ).map_err(|error| db_err!("failed to prepare global IQ-test run list: {error}"))?;
    let runs = statement
        .query_map(
            params![cli_key, provider_id, verdict_filter, limit.clamp(1, 200)],
            |row| {
                Ok(GlobalIqRunSummary {
                    provider_name: row.get(0)?,
                    cli_key: row.get(1)?,
                    summary: decode_run_summary_offset(row, 2)?,
                })
            },
        )
        .map_err(|error| db_err!("failed to query global IQ-test runs: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode global IQ-test runs: {error}"))?;
    Ok(runs)
}

fn decode_run_summary_offset(
    row: &rusqlite::Row<'_>,
    offset: usize,
) -> rusqlite::Result<ProviderIqRunSummary> {
    let trigger: String = row.get(offset + 3)?;
    let verdict: String = row.get(offset + 7)?;
    let usage = usage_from_row(row, offset + 11)?;
    Ok(ProviderIqRunSummary {
        id: row.get(offset)?,
        provider_id: row.get(offset + 1)?,
        trace_id: row.get(offset + 2)?,
        trigger_source: match trigger.as_str() {
            "scheduled" => IqTriggerSource::Scheduled,
            "manual" => IqTriggerSource::Manual,
            "abnormal_retry" => IqTriggerSource::AbnormalRetry,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        started_at_ms: row.get(offset + 4)?,
        finished_at_ms: row.get(offset + 5)?,
        tested_model: row.get(offset + 6)?,
        overall_verdict: parse_verdict(&verdict).ok_or(rusqlite::Error::InvalidQuery)?,
        overall_score: row
            .get::<_, Option<i64>>(offset + 8)?
            .map(u8::try_from)
            .transpose()
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        summary: row.get(offset + 9)?,
        has_visual_artifact: row.get(offset + 10)?,
        input_tokens: usage.input_tokens,
        output_tokens: usage.output_tokens,
        reasoning_tokens: usage.reasoning_tokens,
        cache_read_tokens: usage.cache_read_tokens,
        total_tokens: usage.total_tokens,
        is_protected: row.get::<_, i64>(offset + 16)? != 0,
    })
}

pub(crate) fn list_all_artifacts(
    conn: &Connection,
    cli_key: Option<&str>,
    provider_id: Option<i64>,
    limit: u32,
) -> AppResult<Vec<GlobalIqArtifactView>> {
    validate_global_filters(cli_key, provider_id)?;
    let mut statement = conn.prepare(
        "SELECT a.id, a.run_id, a.provider_id, a.case_uuid, a.case_name, a.created_at_ms, a.artifact_kind, a.content_text, a.preview_frame_png_base64, a.judge_mode, a.judge_verdict, a.judge_score, a.judge_reason, a.runtime_errors_json, a.is_protected, a.preview_sheet_base64, p.name, p.cli_key FROM provider_iq_artifacts a JOIN providers p ON p.id = a.provider_id WHERE (?1 IS NULL OR p.cli_key = ?1) AND (?2 IS NULL OR a.provider_id = ?2) ORDER BY a.created_at_ms DESC, a.id DESC LIMIT ?3",
    ).map_err(|error| db_err!("failed to prepare global IQ-test artifact list: {error}"))?;
    let artifacts = statement
        .query_map(params![cli_key, provider_id, limit.clamp(1, 200)], |row| {
            Ok(GlobalIqArtifactView {
                provider_name: row.get(16)?,
                cli_key: row.get(17)?,
                artifact: decode_artifact(row)?,
            })
        })
        .map_err(|error| db_err!("failed to query global IQ-test artifacts: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode global IQ-test artifacts: {error}"))?;
    Ok(artifacts)
}

fn decode_run_summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderIqRunSummary> {
    let trigger: String = row.get(3)?;
    let verdict: String = row.get(7)?;
    let usage = usage_from_row(row, 11)?;
    Ok(ProviderIqRunSummary {
        id: row.get(0)?,
        provider_id: row.get(1)?,
        trace_id: row.get(2)?,
        trigger_source: match trigger.as_str() {
            "scheduled" => IqTriggerSource::Scheduled,
            "manual" => IqTriggerSource::Manual,
            "abnormal_retry" => IqTriggerSource::AbnormalRetry,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        started_at_ms: row.get(4)?,
        finished_at_ms: row.get(5)?,
        tested_model: row.get(6)?,
        overall_verdict: parse_verdict(&verdict).ok_or(rusqlite::Error::InvalidQuery)?,
        overall_score: row
            .get::<_, Option<i64>>(8)?
            .map(u8::try_from)
            .transpose()
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        summary: row.get(9)?,
        has_visual_artifact: row.get(10)?,
        input_tokens: usage.input_tokens,
        output_tokens: usage.output_tokens,
        reasoning_tokens: usage.reasoning_tokens,
        cache_read_tokens: usage.cache_read_tokens,
        total_tokens: usage.total_tokens,
        is_protected: row.get::<_, i64>(16)? != 0,
    })
}

pub(crate) fn get_run_detail(conn: &Connection, run_id: i64) -> AppResult<ProviderIqRunDetail> {
    if run_id <= 0 {
        return Err(invalid("智商测试运行 ID 无效"));
    }
    let summary = conn.query_row("SELECT r.id, r.provider_id, r.trace_id, r.trigger_source, r.started_at_ms, r.finished_at_ms, r.tested_model, r.overall_verdict, r.overall_score, r.summary, EXISTS(SELECT 1 FROM provider_iq_artifacts a WHERE a.run_id = r.id), r.input_tokens, r.output_tokens, r.reasoning_tokens, r.cache_read_tokens, r.total_tokens, r.is_protected FROM provider_iq_runs r WHERE r.id = ?1", [run_id], decode_run_summary)
        .map_err(|error| db_err!("failed to read IQ-test run detail: {error}"))?;
    let (case_results, run_conditions_json): (String, Option<String>) = conn
        .query_row(
            "SELECT case_results_json, run_conditions_json FROM provider_iq_runs WHERE id = ?1",
            [run_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| db_err!("failed to read IQ-test case results: {error}"))?;
    let case_results: Vec<IqCaseResult> = serde_json::from_str(&case_results)
        .map_err(|error| db_err!("invalid stored IQ-test results: {error}"))?;
    let reasoning_effort = run_conditions_json
        .as_deref()
        .and_then(|json| serde_json::from_str::<IqRunConditions>(json).ok())
        .and_then(|conditions| conditions.reasoning_effort)
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    let mut statement = conn.prepare("SELECT id, run_id, provider_id, case_uuid, case_name, created_at_ms, artifact_kind, content_text, preview_frame_png_base64, judge_mode, judge_verdict, judge_score, judge_reason, runtime_errors_json, is_protected, preview_sheet_base64 FROM provider_iq_artifacts WHERE run_id = ?1 ORDER BY id")
        .map_err(|error| db_err!("failed to prepare IQ-test run artifacts: {error}"))?;
    let artifacts = statement
        .query_map([run_id], decode_artifact)
        .map_err(|error| db_err!("failed to query IQ-test run artifacts: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode IQ-test run artifacts: {error}"))?;
    Ok(ProviderIqRunDetail {
        summary,
        case_results,
        artifacts,
        reasoning_effort,
    })
}

pub(crate) fn set_quarantine(
    conn: &Connection,
    provider_id: i64,
    run_id: Option<i64>,
    verdict: IqVerdict,
    summary: &str,
    consecutive_count: u8,
    max_duration_minutes: u16,
) -> AppResult<()> {
    if provider_id <= 0
        || run_id.is_some_and(|run_id| run_id <= 0)
        || !(1..=5).contains(&consecutive_count)
        || max_duration_minutes > 10080
        || summary.len() > 4096
        || !matches!(verdict, IqVerdict::Degraded | IqVerdict::Fail)
    {
        return Err(invalid("只有降级或失败运行可以触发智商熔断"));
    }
    let now = now_unix_seconds();
    let expires = (max_duration_minutes > 0)
        .then(|| now.saturating_add(i64::from(max_duration_minutes) * 60));
    conn.execute("INSERT INTO provider_iq_quarantine(provider_id, quarantined_at_unix, expires_at_unix, trigger_run_id, trigger_verdict, trigger_summary, consecutive_abnormal_count, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?2) ON CONFLICT(provider_id) DO UPDATE SET expires_at_unix=excluded.expires_at_unix, trigger_run_id=excluded.trigger_run_id, trigger_verdict=excluded.trigger_verdict, trigger_summary=excluded.trigger_summary, consecutive_abnormal_count=excluded.consecutive_abnormal_count, updated_at=excluded.updated_at",
        params![provider_id, now, expires, run_id, verdict.as_str(), summary, consecutive_count])
        .map_err(|error| db_err!("failed to save IQ-test quarantine: {error}"))?;
    Ok(())
}

pub(crate) fn clear_quarantine(conn: &Connection, provider_id: i64) -> AppResult<bool> {
    if provider_id <= 0 {
        return Err(invalid("供应商 ID 无效"));
    }
    conn.execute(
        "DELETE FROM provider_iq_quarantine WHERE provider_id = ?1",
        [provider_id],
    )
    .map(|count| count > 0)
    .map_err(|error| db_err!("failed to clear IQ-test quarantine: {error}"))
}

pub(crate) fn active_quarantine(conn: &Connection, provider_id: i64) -> AppResult<bool> {
    Ok(quarantine_expiry(conn, provider_id)?.is_some())
}

pub(crate) fn quarantine_expiry(
    conn: &Connection,
    provider_id: i64,
) -> AppResult<Option<Option<i64>>> {
    conn.query_row(
        "SELECT expires_at_unix FROM provider_iq_quarantine WHERE provider_id = ?1 AND (expires_at_unix IS NULL OR expires_at_unix > ?2)",
        params![provider_id, now_unix_seconds()],
        |row| row.get(0),
    ).optional().map_err(|error| db_err!("failed to query IQ-test quarantine: {error}"))
}

pub(crate) fn load_quarantines(
    db: &crate::db::Db,
    now_unix: i64,
) -> AppResult<Vec<(i64, Option<i64>)>> {
    let conn = db.open_connection()?;
    let mut statement = conn.prepare("SELECT provider_id, expires_at_unix FROM provider_iq_quarantine WHERE expires_at_unix IS NULL OR expires_at_unix > ?1")
        .map_err(|error| db_err!("failed to prepare IQ quarantine load: {error}"))?;
    let rows = statement
        .query_map([now_unix], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|error| db_err!("failed to query IQ quarantines: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode IQ quarantine entries: {error}"))
}

pub(crate) fn expire_quarantines(conn: &Connection) -> AppResult<Vec<i64>> {
    let mut statement = conn.prepare(
        "DELETE FROM provider_iq_quarantine WHERE expires_at_unix IS NOT NULL AND expires_at_unix <= ?1 RETURNING provider_id",
    ).map_err(|error| db_err!("failed to prepare IQ-test quarantine expiry: {error}"))?;
    let rows = statement
        .query_map([now_unix_seconds()], |row| row.get(0))
        .map_err(|error| db_err!("failed to expire IQ-test quarantine records: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to read expired IQ-test quarantines: {error}"))
}

pub(crate) fn cleanup_retention(conn: &mut Connection) -> AppResult<(usize, usize, usize)> {
    let settings = get_global_settings(conn)?;
    let now_ms = now_unix_millis();
    let cutoff = now_ms.saturating_sub(i64::from(settings.retention_days) * 24 * 60 * 60 * 1000);
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| db_err!("failed to start IQ-test retention cleanup: {error}"))?;
    let runs = tx.execute("DELETE FROM provider_iq_runs WHERE finished_at_ms < ?1 AND is_protected = 0 AND NOT EXISTS (SELECT 1 FROM provider_iq_artifacts a WHERE a.run_id = provider_iq_runs.id AND a.is_protected = 1)", [cutoff])
        .map_err(|error| db_err!("failed to expire IQ-test runs: {error}"))?;
    let fingerprints = tx.execute(
        "DELETE FROM provider_iq_fingerprint_runs WHERE created_at_ms < ?1 AND is_protected = 0",
        [cutoff],
    ).map_err(|error| db_err!("failed to expire IQ fingerprint runs: {error}"))?;
    let provider_ids = {
        let mut statement = tx
            .prepare("SELECT DISTINCT provider_id FROM provider_iq_artifacts")
            .map_err(|error| db_err!("failed to list artifact providers: {error}"))?;
        let rows = statement
            .query_map([], |row| row.get::<_, i64>(0))
            .map_err(|error| db_err!("failed to query artifact providers: {error}"))?
            .collect::<Result<Vec<_>, _>>();
        rows.map_err(|error| db_err!("failed to decode artifact providers: {error}"))?
    };
    let mut artifacts = 0;
    for provider_id in provider_ids {
        artifacts += tx.execute("DELETE FROM provider_iq_artifacts WHERE provider_id = ?1 AND is_protected = 0 AND id NOT IN (SELECT id FROM provider_iq_artifacts WHERE provider_id = ?1 AND is_protected = 0 ORDER BY created_at_ms DESC, id DESC LIMIT ?2)", params![provider_id, settings.max_artifacts_per_provider])
            .map_err(|error| db_err!("failed to trim IQ-test artifacts: {error}"))?;
    }
    tx.commit()
        .map_err(|error| db_err!("failed to commit IQ-test retention cleanup: {error}"))?;
    Ok((runs, artifacts, fingerprints))
}

// The v60 samples JSON column owns observations without dedicated SQL columns.
pub(crate) fn insert_fingerprint_run(
    conn: &Connection,
    mut run: ProviderIqFingerprintRunDetail,
) -> AppResult<ProviderIqFingerprintRunDetail> {
    let samples_json =
        serde_json::to_string(&(&run.response_model, run.decision, &run.error, &run.samples))
            .map_err(|error| db_err!("failed to encode IQ fingerprint samples: {error}"))?;
    let top_k_json = serde_json::to_string(&run.top_k)
        .map_err(|error| db_err!("failed to encode IQ fingerprint candidates: {error}"))?;
    let total_tokens = token_sql_value(run.total_tokens);
    conn.execute(
        "INSERT INTO provider_iq_fingerprint_runs (
            provider_id, created_at_ms, tested_model, predicted_model, confidence,
            top_k_json, samples_json, bank_version, bank_sha256, total_tokens, is_protected
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            run.provider_id,
            run.created_at_ms,
            run.tested_model,
            run.predicted_model,
            run.confidence,
            top_k_json,
            samples_json,
            run.bank_version,
            run.bank_sha256,
            total_tokens,
            run.is_protected
        ],
    )
    .map_err(|error| db_err!("failed to insert IQ fingerprint run: {error}"))?;
    run.id = conn.last_insert_rowid();
    run.total_tokens = total_tokens as u64;
    Ok(run)
}

pub(crate) fn list_fingerprint_runs(
    conn: &Connection,
    provider_id: i64,
    limit: u32,
) -> AppResult<Vec<ProviderIqFingerprintRunDetail>> {
    if provider_id <= 0 {
        return Err(invalid("供应商 ID 无效"));
    }
    let mut statement = conn
        .prepare(
            "SELECT id, provider_id, created_at_ms, tested_model, predicted_model, confidence,
                top_k_json, samples_json, bank_version, bank_sha256, total_tokens, is_protected
         FROM provider_iq_fingerprint_runs WHERE provider_id = ?1
         ORDER BY created_at_ms DESC, id DESC LIMIT ?2",
        )
        .map_err(|error| db_err!("failed to prepare IQ fingerprint run list: {error}"))?;
    let rows = statement
        .query_map(params![provider_id, limit.clamp(1, 500)], |row| {
            let (response_model, decision, error_message, samples): (
                Option<String>,
                ProviderIqFingerprintDecision,
                Option<String>,
                Vec<ProviderIqFingerprintSample>,
            ) = serde_json::from_str(&row.get::<_, String>(7)?).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    7,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?;
            let top_k = serde_json::from_str(&row.get::<_, String>(6)?).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    6,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?;
            Ok(ProviderIqFingerprintRunDetail {
                id: row.get(0)?,
                provider_id: row.get(1)?,
                created_at_ms: row.get(2)?,
                tested_model: row.get(3)?,
                predicted_model: row.get(4)?,
                confidence: row.get(5)?,
                response_model,
                decision,
                error: error_message,
                top_k,
                samples,
                bank_version: row.get(8)?,
                bank_sha256: row.get(9)?,
                total_tokens: token_from_row(row, 10)?,
                is_protected: row.get(11)?,
            })
        })
        .map_err(|error| db_err!("failed to query IQ fingerprint runs: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| db_err!("failed to decode IQ fingerprint runs: {error}"))
}

pub(crate) fn set_fingerprint_run_protected(
    conn: &Connection,
    run_id: i64,
    protected: bool,
) -> AppResult<bool> {
    if run_id <= 0 {
        return Err(invalid("指纹检测记录 ID 无效"));
    }
    conn.execute(
        "UPDATE provider_iq_fingerprint_runs SET is_protected = ?1 WHERE id = ?2",
        params![protected, run_id],
    )
    .map(|changed| changed > 0)
    .map_err(|error| db_err!("failed to protect IQ fingerprint run: {error}"))
}

pub(crate) fn set_run_protected(
    conn: &Connection,
    run_id: i64,
    protected: bool,
) -> AppResult<bool> {
    if run_id <= 0 {
        return Err(invalid("智商测试运行 ID 无效"));
    }
    conn.execute(
        "UPDATE provider_iq_runs SET is_protected = ?1 WHERE id = ?2",
        params![protected, run_id],
    )
    .map(|changed| changed > 0)
    .map_err(|error| db_err!("failed to protect IQ-test run: {error}"))
}

pub(crate) fn set_artifact_protected(
    conn: &Connection,
    artifact_id: i64,
    protected: bool,
) -> AppResult<bool> {
    if artifact_id <= 0 {
        return Err(invalid("智商测试画作 ID 无效"));
    }
    conn.execute(
        "UPDATE provider_iq_artifacts SET is_protected = ?1 WHERE id = ?2",
        params![protected, artifact_id],
    )
    .map(|changed| changed > 0)
    .map_err(|error| db_err!("failed to protect IQ-test artifact: {error}"))
}

pub(crate) fn load_run_conditions(
    conn: &Connection,
    run_id: i64,
) -> AppResult<(i64, IqRunConditions)> {
    if run_id <= 0 {
        return Err(invalid("智商测试运行 ID 无效"));
    }
    let (provider_id, json): (i64, String) = conn
        .query_row(
            "SELECT provider_id, run_conditions_json FROM provider_iq_runs WHERE id = ?1",
            [run_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| db_err!("failed to load IQ-test run conditions: {error}"))?;
    let conditions = serde_json::from_str::<IqRunConditions>(&json)
        .map_err(|error| db_err!("invalid stored IQ-test run conditions: {error}"))?;
    if conditions.case_uuids.is_empty() {
        return Err(AppError::new(
            "IQ_TEST_ERROR",
            "此历史记录没有原始运行条件，无法按原条件复测",
        ));
    }
    Ok((provider_id, conditions))
}

pub(crate) fn get_provider_usage_summary(
    conn: &Connection,
    provider_id: i64,
) -> AppResult<ProviderIqUsageSummary> {
    if provider_id <= 0 {
        return Err(invalid("供应商 ID 无效"));
    }
    let now_ms = now_unix_millis();
    conn.query_row(
        r#"
WITH bounds AS (
    SELECT unixepoch(?2, 'unixepoch', 'localtime', 'start of day', '-6 days', 'utc') * 1000 AS first_day_ms,
           unixepoch(?2, 'unixepoch', 'localtime', 'start of day', 'utc') * 1000 AS today_ms
), runs AS (
    SELECT finished_at_ms AS time_ms, input_tokens, output_tokens, reasoning_tokens, cache_read_tokens, total_tokens, 0 AS fingerprint
    FROM provider_iq_runs CROSS JOIN bounds
    WHERE provider_id = ?1 AND finished_at_ms BETWEEN first_day_ms AND ?3
    UNION ALL
    SELECT created_at_ms, 0, 0, 0, 0, total_tokens, 1
    FROM provider_iq_fingerprint_runs CROSS JOIN bounds
    WHERE provider_id = ?1 AND created_at_ms BETWEEN first_day_ms AND ?3
)
SELECT COUNT(*) FILTER (WHERE fingerprint = 0 AND time_ms >= today_ms),
       COALESCE(SUM(input_tokens) FILTER (WHERE fingerprint = 0 AND time_ms >= today_ms), 0),
       COALESCE(SUM(output_tokens) FILTER (WHERE fingerprint = 0 AND time_ms >= today_ms), 0),
       COALESCE(SUM(reasoning_tokens) FILTER (WHERE fingerprint = 0 AND time_ms >= today_ms), 0),
       COALESCE(SUM(cache_read_tokens) FILTER (WHERE fingerprint = 0 AND time_ms >= today_ms), 0),
       COALESCE(SUM(total_tokens) FILTER (WHERE fingerprint = 0 AND time_ms >= today_ms), 0),
       COUNT(*) FILTER (WHERE fingerprint = 1 AND time_ms >= today_ms),
       COALESCE(SUM(total_tokens) FILTER (WHERE fingerprint = 1 AND time_ms >= today_ms), 0),
       COUNT(*) FILTER (WHERE fingerprint = 0),
       COALESCE(SUM(input_tokens) FILTER (WHERE fingerprint = 0), 0),
       COALESCE(SUM(output_tokens) FILTER (WHERE fingerprint = 0), 0),
       COALESCE(SUM(reasoning_tokens) FILTER (WHERE fingerprint = 0), 0),
       COALESCE(SUM(cache_read_tokens) FILTER (WHERE fingerprint = 0), 0),
       COALESCE(SUM(total_tokens) FILTER (WHERE fingerprint = 0), 0),
       COUNT(*) FILTER (WHERE fingerprint = 1),
       COALESCE(SUM(total_tokens) FILTER (WHERE fingerprint = 1), 0)
FROM runs CROSS JOIN bounds
"#,
        params![provider_id, now_ms / 1000, now_ms],
        |row| Ok(ProviderIqUsageSummary {
            today_iq_runs: token_from_row(row, 0)?,
            today_iq_usage: usage_from_row(row, 1)?,
            today_fingerprint_runs: token_from_row(row, 6)?,
            today_fingerprint_tokens: token_from_row(row, 7)?,
            last_7_days_iq_runs: token_from_row(row, 8)?,
            last_7_days_iq_usage: usage_from_row(row, 9)?,
            last_7_days_fingerprint_runs: token_from_row(row, 14)?,
            last_7_days_fingerprint_tokens: token_from_row(row, 15)?,
        }),
    ).map_err(|error| db_err!("failed to summarize IQ-test usage: {error}"))
}

pub(crate) fn automatic_schedule_allowed(
    conn: &Connection,
    config: &ProviderIqConfig,
    now_ms: i64,
) -> AppResult<bool> {
    if config.daily_max_runs > 0 {
        let runs: i64 = conn.query_row(
            "SELECT COUNT(*) FROM provider_iq_runs WHERE provider_id = ?1 AND trigger_source IN ('scheduled', 'abnormal_retry') AND date(finished_at_ms / 1000, 'unixepoch', 'localtime') = date(?2, 'unixepoch', 'localtime')",
            params![config.provider_id, now_ms / 1000], |row| row.get(0),
        ).map_err(|error| db_err!("failed to count today's scheduled IQ-test runs: {error}"))?;
        if runs >= i64::from(config.daily_max_runs) {
            return Ok(false);
        }
    }
    if let (Some(start), Some(end)) = (&config.quiet_hours_start, &config.quiet_hours_end) {
        let current: i64 = conn.query_row(
            "SELECT CAST(strftime('%H', ?1, 'unixepoch', 'localtime') AS INTEGER) * 60 + CAST(strftime('%M', ?1, 'unixepoch', 'localtime') AS INTEGER)",
            [now_ms / 1000], |row| row.get(0),
        ).map_err(|error| db_err!("failed to read local IQ-test schedule time: {error}"))?;
        let start = minute_of_day(start);
        let end = minute_of_day(end);
        let current = current as u16;
        if in_quiet_hours(current, start, end) {
            return Ok(false);
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FINGERPRINT_RETENTION_TABLE: &str =
        "CREATE TABLE provider_iq_fingerprint_runs(created_at_ms INTEGER, is_protected INTEGER)";

    #[test]
    fn builtins_cannot_be_deleted_and_custom_delete_clears_config_references() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE providers(id INTEGER PRIMARY KEY); CREATE TABLE iq_test_cases(case_uuid TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', case_kind TEXT NOT NULL, prompt TEXT NOT NULL, eval_mode TEXT NOT NULL, eval_config_json TEXT NOT NULL DEFAULT '{}', max_tokens INTEGER NOT NULL DEFAULT 1024, timeout_secs INTEGER NOT NULL DEFAULT 90, temperature REAL, is_builtin INTEGER NOT NULL, enabled INTEGER NOT NULL, sort_order INTEGER NOT NULL, reference_artifact_html TEXT, reference_score INTEGER, reference_preview_frames_json TEXT, low_reference_artifact_html TEXT, low_reference_score INTEGER, low_reference_preview_frames_json TEXT, capture_frame_count INTEGER NOT NULL DEFAULT 6, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL); CREATE TABLE provider_iq_configs(provider_id INTEGER PRIMARY KEY, case_uuids_json TEXT NOT NULL);") .unwrap();
        conn.execute("INSERT INTO iq_test_cases(case_uuid,name,case_kind,prompt,eval_mode,is_builtin,enabled,sort_order,created_at,updated_at) VALUES ('builtin','b','text','p','exact',1,1,0,1,1),('custom','c','text','p','exact',0,1,0,1,1)", []).unwrap();
        conn.execute("INSERT INTO providers VALUES (1)", [])
            .unwrap();
        conn.execute(
            "INSERT INTO provider_iq_configs VALUES (1,'[\"custom\",\"builtin\"]')",
            [],
        )
        .unwrap();
        let builtin_edit = IqTestCaseUpsertInput {
            case_uuid: Some("builtin".into()),
            name: "tampered name".into(),
            description: "".into(),
            case_kind: IqCaseKind::Text,
            prompt: "tampered prompt".into(),
            eval_mode: IqEvalMode::Exact,
            eval_config_json: "{}".into(),
            max_tokens: 128,
            timeout_secs: 30,
            temperature: None,
            enabled: false,
            sort_order: 99,
            reference_artifact_html: None,
            reference_score: None,
            low_reference_artifact_html: None,
            low_reference_score: None,
            capture_frame_count: 6,
            reset_reference_to_default: false,
            reset_low_reference_to_default: false,
        };
        let protected = upsert_case(&mut conn, &builtin_edit).unwrap();
        assert_eq!(protected.prompt, "p");
        assert!(!protected.enabled);
        assert!(delete_case(&mut conn, "builtin").is_err());
        assert!(delete_case(&mut conn, "custom").unwrap());
        let refs: String = conn
            .query_row(
                "SELECT case_uuids_json FROM provider_iq_configs",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(refs, "[\"builtin\"]");
    }

    #[test]
    fn case_input_accepts_unlimited_and_65536_tokens_only() {
        let input = IqTestCaseUpsertInput {
            case_uuid: None,
            name: "case".into(),
            description: String::new(),
            case_kind: IqCaseKind::Text,
            prompt: "prompt".into(),
            eval_mode: IqEvalMode::Exact,
            eval_config_json: "{}".into(),
            max_tokens: 0,
            timeout_secs: 15,
            temperature: None,
            enabled: true,
            sort_order: 0,
            reference_artifact_html: None,
            reference_score: None,
            low_reference_artifact_html: None,
            low_reference_score: None,
            capture_frame_count: 6,
            reset_reference_to_default: false,
            reset_low_reference_to_default: false,
        };
        assert!(validate_case_input(&input).is_ok());
        assert!(validate_case_input(&IqTestCaseUpsertInput {
            max_tokens: 65536,
            ..input.clone()
        })
        .is_ok());
        assert!(validate_case_input(&IqTestCaseUpsertInput {
            max_tokens: 63,
            ..input.clone()
        })
        .is_err());
        assert!(validate_case_input(&IqTestCaseUpsertInput {
            max_tokens: 65537,
            ..input
        })
        .is_err());
    }

    #[test]
    fn cleanup_retention_cascades_runs_and_keeps_only_newest_provider_artifacts() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE providers(id INTEGER PRIMARY KEY); CREATE TABLE iq_global_settings(id INTEGER PRIMARY KEY, default_judge_provider_uuid TEXT, default_judge_model TEXT, retention_days INTEGER NOT NULL, max_artifacts_per_provider INTEGER NOT NULL, fingerprint_auto_sync_enabled INTEGER NOT NULL DEFAULT 1, fingerprint_last_sync_check_at INTEGER, fingerprint_concurrency INTEGER NOT NULL DEFAULT 3, updated_at INTEGER NOT NULL); CREATE TABLE provider_iq_runs(id INTEGER PRIMARY KEY, provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE, finished_at_ms INTEGER NOT NULL, is_protected INTEGER NOT NULL DEFAULT 0); CREATE TABLE provider_iq_artifacts(id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES provider_iq_runs(id) ON DELETE CASCADE, provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE, created_at_ms INTEGER NOT NULL, is_protected INTEGER NOT NULL DEFAULT 0);").unwrap();
        let now = now_unix_millis();
        conn.execute_batch(FINGERPRINT_RETENTION_TABLE).unwrap();
        conn.execute("INSERT INTO providers VALUES (1)", [])
            .unwrap();
        conn.execute(
            "INSERT INTO iq_global_settings VALUES (1, NULL, NULL, 1, 5, 1, NULL, 3, 1)",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO provider_iq_runs(id, provider_id, finished_at_ms) VALUES (1, 1, ?1), (2, 1, ?2)", params![now - 2 * 24 * 60 * 60 * 1000, now]).unwrap();
        conn.execute("INSERT INTO provider_iq_artifacts(id, run_id, provider_id, created_at_ms) VALUES (1, 1, 1, 1)", []).unwrap();
        for id in 2_i64..=8 {
            conn.execute("INSERT INTO provider_iq_artifacts(id, run_id, provider_id, created_at_ms) VALUES (?1, 2, 1, ?2)", params![id, id]).unwrap();
        }
        assert_eq!(cleanup_retention(&mut conn).unwrap(), (1, 2, 0));
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM provider_iq_runs", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM provider_iq_artifacts", [], |row| row
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            5
        );
    }

    #[test]
    fn provider_config_update_preserves_cursor_and_reports_stale_quarantine_clear() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE iq_test_cases(case_uuid TEXT PRIMARY KEY, enabled INTEGER NOT NULL); CREATE TABLE provider_iq_configs(provider_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, normal_interval_minutes INTEGER NOT NULL, abnormal_interval_minutes INTEGER NOT NULL, test_model TEXT, fingerprint_expected_target TEXT, fingerprint_min_confidence INTEGER NOT NULL DEFAULT 85, suite_mode TEXT NOT NULL, case_uuids_json TEXT NOT NULL, round_robin_cursor INTEGER NOT NULL, judge_provider_uuid TEXT, judge_model TEXT, quarantine_enabled INTEGER NOT NULL, quarantine_trigger_level TEXT NOT NULL, quarantine_consecutive_failures INTEGER NOT NULL, quarantine_max_duration_minutes INTEGER NOT NULL, daily_max_runs INTEGER NOT NULL DEFAULT 24, quiet_hours_start TEXT, quiet_hours_end TEXT, reasoning_effort TEXT, client_simulation_mode TEXT NOT NULL DEFAULT 'standard', updated_at INTEGER NOT NULL); CREATE TABLE provider_iq_quarantine(provider_id INTEGER PRIMARY KEY); INSERT INTO iq_test_cases VALUES ('case-a', 1); INSERT INTO provider_iq_configs VALUES (7, 1, 60, 10, 'model-a', NULL, 85, 'all', '[\"case-a\"]', 9, NULL, NULL, 1, 'fail_only', 2, 0, 24, NULL, NULL, NULL, 'standard', 1); INSERT INTO provider_iq_quarantine VALUES (7);").unwrap();
        let input = ProviderIqConfigInput {
            provider_id: 7,
            enabled: true,
            normal_interval_minutes: 60,
            abnormal_interval_minutes: 10,
            test_model: Some("model-a".into()),
            fingerprint_expected_target: Some("model-a".into()),
            fingerprint_min_confidence: 92,
            suite_mode: IqSuiteMode::All,
            case_uuids: vec!["case-a".into()],
            round_robin_cursor: 0,
            judge_provider_uuid: None,
            judge_model: None,
            quarantine_enabled: true,
            quarantine_trigger_level: IqQuarantineTriggerLevel::FailOnly,
            quarantine_consecutive_failures: 2,
            quarantine_max_duration_minutes: 0,
            daily_max_runs: 24,
            quiet_hours_start: None,
            quiet_hours_end: None,
            reasoning_effort: None,
            client_simulation_mode: IqClientSimulationMode::Standard,
        };

        let (saved, cleared) = set_provider_config(&mut conn, &input).unwrap();
        assert_eq!(saved.round_robin_cursor, 9);
        assert_eq!(saved.daily_max_runs, 24);
        assert_eq!(
            saved.fingerprint_expected_target.as_deref(),
            Some("model-a")
        );
        assert_eq!(saved.fingerprint_min_confidence, 92);
        assert!(!cleared);

        let changed = ProviderIqConfigInput {
            test_model: Some("model-b".into()),
            ..input
        };
        let (_, cleared) = set_provider_config(&mut conn, &changed).unwrap();
        assert!(cleared);
    }

    #[test]
    fn provider_config_rejects_bad_daily_limit_and_quiet_hours() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE iq_test_cases(case_uuid TEXT PRIMARY KEY, enabled INTEGER NOT NULL); CREATE TABLE provider_iq_configs(provider_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, normal_interval_minutes INTEGER NOT NULL, abnormal_interval_minutes INTEGER NOT NULL, test_model TEXT, fingerprint_expected_target TEXT, fingerprint_min_confidence INTEGER NOT NULL DEFAULT 85, suite_mode TEXT NOT NULL, case_uuids_json TEXT NOT NULL, round_robin_cursor INTEGER NOT NULL, judge_provider_uuid TEXT, judge_model TEXT, quarantine_enabled INTEGER NOT NULL, quarantine_trigger_level TEXT NOT NULL, quarantine_consecutive_failures INTEGER NOT NULL, quarantine_max_duration_minutes INTEGER NOT NULL, daily_max_runs INTEGER NOT NULL DEFAULT 24, quiet_hours_start TEXT, quiet_hours_end TEXT, reasoning_effort TEXT, client_simulation_mode TEXT NOT NULL DEFAULT 'standard', updated_at INTEGER NOT NULL); CREATE TABLE provider_iq_quarantine(provider_id INTEGER PRIMARY KEY); INSERT INTO iq_test_cases VALUES('case-a', 1);").unwrap();
        let input = ProviderIqConfigInput {
            provider_id: 1,
            enabled: true,
            normal_interval_minutes: 60,
            abnormal_interval_minutes: 10,
            test_model: None,
            fingerprint_expected_target: None,
            fingerprint_min_confidence: 85,
            suite_mode: IqSuiteMode::All,
            case_uuids: vec!["case-a".into()],
            round_robin_cursor: 0,
            judge_provider_uuid: None,
            judge_model: None,
            quarantine_enabled: false,
            quarantine_trigger_level: IqQuarantineTriggerLevel::FailOnly,
            quarantine_consecutive_failures: 1,
            quarantine_max_duration_minutes: 0,
            daily_max_runs: 289,
            quiet_hours_start: None,
            quiet_hours_end: None,
            reasoning_effort: None,
            client_simulation_mode: IqClientSimulationMode::Standard,
        };
        assert!(set_provider_config(&mut conn, &input).is_err());
        assert!(set_provider_config(
            &mut conn,
            &ProviderIqConfigInput {
                daily_max_runs: 24,
                fingerprint_min_confidence: 49,
                ..input.clone()
            }
        )
        .is_err());
        assert!(set_provider_config(
            &mut conn,
            &ProviderIqConfigInput {
                daily_max_runs: 24,
                fingerprint_min_confidence: 100,
                ..input.clone()
            }
        )
        .is_err());
        for confidence in [50, 99] {
            let saved = set_provider_config(
                &mut conn,
                &ProviderIqConfigInput {
                    daily_max_runs: 24,
                    fingerprint_min_confidence: confidence,
                    ..input.clone()
                },
            )
            .unwrap()
            .0;
            assert_eq!(saved.fingerprint_min_confidence, confidence);
        }
        let invalid_window = ProviderIqConfigInput {
            daily_max_runs: 24,
            quiet_hours_start: Some("23:00".into()),
            ..input.clone()
        };
        assert!(set_provider_config(&mut conn, &invalid_window).is_err());
        let invalid_time = ProviderIqConfigInput {
            daily_max_runs: 24,
            quiet_hours_start: Some("24:00".into()),
            quiet_hours_end: Some("07:00".into()),
            ..input.clone()
        };
        assert!(set_provider_config(&mut conn, &invalid_time).is_err());
        let saved = ProviderIqConfigInput {
            daily_max_runs: 24,
            quiet_hours_start: Some("23:00".into()),
            quiet_hours_end: Some("07:00".into()),
            reasoning_effort: Some("high".into()),
            client_simulation_mode: IqClientSimulationMode::MatchCli,
            ..input
        };
        assert_eq!(
            set_provider_config(&mut conn, &saved)
                .unwrap()
                .0
                .client_simulation_mode,
            IqClientSimulationMode::MatchCli
        );
    }

    #[test]
    fn automatic_schedule_uses_local_day_quota_and_cross_midnight_silence() {
        assert!(in_quiet_hours(23 * 60 + 30, 23 * 60, 7 * 60));
        assert!(in_quiet_hours(6 * 60 + 59, 23 * 60, 7 * 60));
        assert!(!in_quiet_hours(12 * 60, 23 * 60, 7 * 60));
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE provider_iq_runs(provider_id INTEGER, trigger_source TEXT, finished_at_ms INTEGER);").unwrap();
        let now_ms = now_unix_millis();
        conn.execute(
            "INSERT INTO provider_iq_runs VALUES(1, 'scheduled', ?1), (1, 'manual', ?1)",
            [now_ms],
        )
        .unwrap();
        let mut config = default_config(1);
        config.daily_max_runs = 2;
        assert!(automatic_schedule_allowed(&conn, &config, now_ms).unwrap());
        config.daily_max_runs = 1;
        assert!(!automatic_schedule_allowed(&conn, &config, now_ms).unwrap());
        config.daily_max_runs = 0;
        let current_minute: u16 = conn.query_row(
            "SELECT CAST(strftime('%H', ?1, 'unixepoch', 'localtime') AS INTEGER) * 60 + CAST(strftime('%M', ?1, 'unixepoch', 'localtime') AS INTEGER)",
            [now_ms / 1000], |row| row.get(0),
        ).unwrap();
        let next_minute = (current_minute + 1) % 1440;
        config.quiet_hours_start = Some(format!(
            "{:02}:{:02}",
            current_minute / 60,
            current_minute % 60
        ));
        config.quiet_hours_end = Some(format!("{:02}:{:02}", next_minute / 60, next_minute % 60));
        assert!(!automatic_schedule_allowed(&conn, &config, now_ms).unwrap());
        config.quiet_hours_start = None;
        config.quiet_hours_end = None;
        assert!(automatic_schedule_allowed(&conn, &config, now_ms).unwrap());
    }

    #[test]
    fn protected_runs_and_artifacts_survive_retention_and_run_conditions_round_trip() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE providers(id INTEGER PRIMARY KEY); CREATE TABLE iq_global_settings(id INTEGER PRIMARY KEY, default_judge_provider_uuid TEXT, default_judge_model TEXT, retention_days INTEGER NOT NULL, max_artifacts_per_provider INTEGER NOT NULL, fingerprint_auto_sync_enabled INTEGER NOT NULL DEFAULT 1, fingerprint_last_sync_check_at INTEGER, fingerprint_concurrency INTEGER NOT NULL DEFAULT 3, updated_at INTEGER NOT NULL); CREATE TABLE provider_iq_runs(id INTEGER PRIMARY KEY, provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE, finished_at_ms INTEGER NOT NULL, is_protected INTEGER NOT NULL DEFAULT 0, run_conditions_json TEXT NOT NULL DEFAULT '{}'); CREATE TABLE provider_iq_artifacts(id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES provider_iq_runs(id) ON DELETE CASCADE, provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE, created_at_ms INTEGER NOT NULL, is_protected INTEGER NOT NULL DEFAULT 0); CREATE TABLE provider_iq_quarantine(provider_id INTEGER PRIMARY KEY); INSERT INTO providers VALUES(1); INSERT INTO iq_global_settings VALUES(1, NULL, NULL, 1, 5, 1, NULL, 3, 1);").unwrap();
        let expired = now_unix_millis() - 2 * 24 * 60 * 60 * 1000;
        conn.execute_batch(FINGERPRINT_RETENTION_TABLE).unwrap();
        let conditions = IqRunConditions {
            tested_model: Some("m".into()),
            fingerprint_expected_target: None,
            fingerprint_min_confidence: None,
            case_uuids: vec!["case".into()],
            reasoning_effort: Some("high".into()),
            client_simulation_mode: IqClientSimulationMode::MatchCli,
        };
        let json = serde_json::to_string(&conditions).unwrap();
        conn.execute("INSERT INTO provider_iq_runs(id, provider_id, finished_at_ms, run_conditions_json) VALUES(1, 1, ?1, ?2)", params![expired, json]).unwrap();
        conn.execute("INSERT INTO provider_iq_artifacts(id, run_id, provider_id, created_at_ms, is_protected) VALUES(1, 1, 1, ?1, 1)", [expired]).unwrap();
        assert!(set_run_protected(&conn, 1, true).unwrap());
        assert!(set_artifact_protected(&conn, 1, false).unwrap());
        assert_eq!(
            load_run_conditions(&conn, 1)
                .unwrap()
                .1
                .tested_model
                .as_deref(),
            Some("m")
        );
        conn.execute(
            "INSERT INTO provider_iq_runs(id, provider_id, finished_at_ms) VALUES(2, 1, ?1)",
            [expired],
        )
        .unwrap();
        assert!(load_run_conditions(&conn, 2)
            .unwrap_err()
            .to_string()
            .contains("没有原始运行条件"));
        assert_eq!(cleanup_retention(&mut conn).unwrap().0, 1);
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM provider_iq_runs", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert!(set_run_protected(&conn, 1, false).unwrap());
        assert!(set_artifact_protected(&conn, 1, true).unwrap());
        assert_eq!(cleanup_retention(&mut conn).unwrap(), (0, 0, 0));
    }

    #[test]
    fn usage_summary_separates_iq_runs_from_fingerprint_runs() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE provider_iq_runs(provider_id INTEGER, finished_at_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, reasoning_tokens INTEGER, cache_read_tokens INTEGER, total_tokens INTEGER); CREATE TABLE provider_iq_fingerprint_runs(provider_id INTEGER, created_at_ms INTEGER, total_tokens INTEGER);").unwrap();
        let now = now_unix_millis();
        conn.execute(
            "INSERT INTO provider_iq_runs VALUES(1, ?1, 90, 30, 10, 8, 120)",
            [now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO provider_iq_fingerprint_runs VALUES(1, ?1, 90)",
            [now],
        )
        .unwrap();
        let summary = get_provider_usage_summary(&conn, 1).unwrap();
        assert_eq!(summary.today_iq_runs, 1);
        assert_eq!(
            summary.today_iq_usage,
            IqTokenUsage {
                input_tokens: 90,
                output_tokens: 30,
                reasoning_tokens: 10,
                cache_read_tokens: 8,
                total_tokens: 120
            }
        );
        assert_eq!(summary.last_7_days_iq_usage, summary.today_iq_usage);
        assert_eq!(
            (
                summary.today_fingerprint_runs,
                summary.today_fingerprint_tokens
            ),
            (1, 90)
        );
        assert_eq!(
            (
                summary.last_7_days_iq_runs,
                summary.last_7_days_fingerprint_runs
            ),
            (1, 1)
        );
    }

    #[test]
    fn global_fingerprint_sync_settings_round_trip_and_touch_check_time() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE iq_global_settings(id INTEGER PRIMARY KEY, default_judge_provider_uuid TEXT, default_judge_model TEXT, retention_days INTEGER NOT NULL, max_artifacts_per_provider INTEGER NOT NULL, fingerprint_auto_sync_enabled INTEGER NOT NULL DEFAULT 1, fingerprint_last_sync_check_at INTEGER, fingerprint_concurrency INTEGER NOT NULL DEFAULT 3, updated_at INTEGER NOT NULL);").unwrap();
        let input = IqGlobalSettingsInput {
            default_judge_provider_uuid: None,
            default_judge_model: None,
            retention_days: 30,
            max_artifacts_per_provider: 20,
            fingerprint_auto_sync_enabled: false,
            fingerprint_concurrency: 2,
        };
        let saved = set_global_settings(&conn, &input).unwrap();
        assert!(!saved.fingerprint_auto_sync_enabled);
        assert_eq!(saved.fingerprint_concurrency, 2);
        assert_eq!(saved.fingerprint_last_sync_check_at, None);
        touch_fingerprint_sync_check_at(&conn, 123456).unwrap();
        let loaded = get_global_settings(&conn).unwrap();
        assert!(!loaded.fingerprint_auto_sync_enabled);
        assert_eq!(loaded.fingerprint_concurrency, 2);
        assert_eq!(loaded.fingerprint_last_sync_check_at, Some(123456));
    }

    #[test]
    fn global_run_and_artifact_lists_filter_providers_and_sort_newest_first() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE providers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, cli_key TEXT NOT NULL); CREATE TABLE provider_iq_runs(id INTEGER PRIMARY KEY, provider_id INTEGER NOT NULL, trace_id TEXT NOT NULL, trigger_source TEXT NOT NULL, started_at_ms INTEGER NOT NULL, finished_at_ms INTEGER NOT NULL, tested_model TEXT, overall_verdict TEXT NOT NULL, overall_score INTEGER, summary TEXT NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, reasoning_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL, total_tokens INTEGER NOT NULL, is_protected INTEGER NOT NULL); CREATE TABLE provider_iq_artifacts(id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL, provider_id INTEGER NOT NULL, case_uuid TEXT NOT NULL, case_name TEXT NOT NULL, created_at_ms INTEGER NOT NULL, artifact_kind TEXT NOT NULL, content_text TEXT NOT NULL, preview_frame_png_base64 TEXT, preview_sheet_base64 TEXT, judge_mode TEXT NOT NULL, judge_verdict TEXT NOT NULL, judge_score INTEGER, judge_reason TEXT NOT NULL, runtime_errors_json TEXT NOT NULL, is_protected INTEGER NOT NULL);
            INSERT INTO providers VALUES (1,'Claude A','claude'),(2,'Codex','codex'),(3,'Claude B','claude');
            INSERT INTO provider_iq_runs VALUES (1,1,'t1','manual',1,100,'m','pass',100,'first',2,3,0,0,5,0),(2,2,'t2','scheduled',2,200,'m','fail',0,'second',4,1,0,0,5,0),(3,3,'t3','manual',3,300,'m','review',NULL,'third',0,0,0,0,0,0);
            INSERT INTO provider_iq_artifacts VALUES (1,1,1,'a','one',100,'html','<html/>',NULL,NULL,'source','pass',100,'ok','[]',0),(2,2,2,'b','two',200,'svg','<svg/>',NULL,NULL,'visual','fail',0,'bad','[]',0),(3,3,3,'c','three',300,'html','<html/>',NULL,NULL,'none','review',NULL,'review','[]',0);").unwrap();
        let claude_runs = list_all_runs(&conn, Some("claude"), None, None, 20).unwrap();
        assert_eq!(
            claude_runs
                .iter()
                .map(|run| run.summary.id)
                .collect::<Vec<_>>(),
            vec![3, 1]
        );
        let codex_runs = list_all_runs(&conn, None, Some(2), None, 20).unwrap();
        assert_eq!(
            codex_runs
                .iter()
                .map(|run| run.summary.id)
                .collect::<Vec<_>>(),
            vec![2]
        );
        let claude_artifacts = list_all_artifacts(&conn, Some("claude"), None, 20).unwrap();
        assert_eq!(
            claude_artifacts
                .iter()
                .map(|item| item.artifact.id)
                .collect::<Vec<_>>(),
            vec![3, 1]
        );
        let provider_artifacts = list_all_artifacts(&conn, None, Some(2), 20).unwrap();
        assert_eq!(
            provider_artifacts
                .iter()
                .map(|item| item.artifact.id)
                .collect::<Vec<_>>(),
            vec![2]
        );
    }

    #[test]
    fn fingerprint_history_round_trips_and_keeps_protected_expired_records() {
        use super::super::fingerprint::ProviderIqFingerprintCandidate;

        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE providers(id INTEGER PRIMARY KEY);
             INSERT INTO providers VALUES (7), (8);
             CREATE TABLE iq_global_settings(id INTEGER PRIMARY KEY, default_judge_provider_uuid TEXT,
                default_judge_model TEXT, retention_days INTEGER NOT NULL,
                max_artifacts_per_provider INTEGER NOT NULL, fingerprint_auto_sync_enabled INTEGER NOT NULL DEFAULT 1, fingerprint_last_sync_check_at INTEGER, fingerprint_concurrency INTEGER NOT NULL DEFAULT 3, updated_at INTEGER NOT NULL);
             INSERT INTO iq_global_settings VALUES (1, NULL, NULL, 1, 5, 1, NULL, 3, 1);
             CREATE TABLE provider_iq_runs(id INTEGER PRIMARY KEY, finished_at_ms INTEGER, is_protected INTEGER);
             CREATE TABLE provider_iq_artifacts(id INTEGER PRIMARY KEY, run_id INTEGER, provider_id INTEGER,
                created_at_ms INTEGER, is_protected INTEGER);
             CREATE TABLE provider_iq_fingerprint_runs(
                id INTEGER PRIMARY KEY AUTOINCREMENT, provider_id INTEGER REFERENCES providers(id) ON DELETE CASCADE,
                created_at_ms INTEGER, tested_model TEXT, predicted_model TEXT, confidence REAL, top_k_json TEXT,
                samples_json TEXT, bank_version TEXT, bank_sha256 TEXT, total_tokens INTEGER, is_protected INTEGER
             );",
        ).unwrap();
        let now = now_unix_millis();
        let old = insert_fingerprint_run(
            &conn,
            ProviderIqFingerprintRunDetail {
                id: 0,
                provider_id: 7,
                created_at_ms: now - 2 * 24 * 60 * 60 * 1000,
                tested_model: "requested".into(),
                response_model: Some("claimed".into()),
                predicted_model: Some("reference-id".into()),
                confidence: Some(0.8),
                decision: ProviderIqFingerprintDecision::Scored,
                error: None,
                top_k: vec![ProviderIqFingerprintCandidate {
                    model_id: "reference-id".into(),
                    model_name: "Reference".into(),
                    family_id: "family".into(),
                    family_name: "Family".into(),
                    score: 1.5,
                    probability: Some(0.8),
                }],
                samples: (0..3)
                    .map(|index| ProviderIqFingerprintSample {
                        challenge_id: format!("probe-{index}"),
                        expected_count: 300,
                        parsed_count: 300,
                        out_of_range_count: 0,
                        accepted: true,
                        response_model: Some("claimed".into()),
                        finish_reason: Some("stop".into()),
                        usage: Some(IqTokenUsage {
                            total_tokens: 10,
                            ..IqTokenUsage::default()
                        }),
                        error: None,
                    })
                    .collect(),
                bank_version: "2026-01-01".into(),
                bank_sha256: "digest".into(),
                total_tokens: 30,
                is_protected: false,
            },
        )
        .unwrap();
        assert!(set_fingerprint_run_protected(&conn, old.id, true).unwrap());
        let new = insert_fingerprint_run(
            &conn,
            ProviderIqFingerprintRunDetail {
                created_at_ms: now,
                ..old.clone()
            },
        )
        .unwrap();
        let runs = list_fingerprint_runs(&conn, 7, 10).unwrap();
        assert_eq!(
            runs.iter().map(|run| run.id).collect::<Vec<_>>(),
            [new.id, old.id]
        );
        assert_eq!(runs[1].response_model.as_deref(), Some("claimed"));
        assert_eq!(runs[1].decision, ProviderIqFingerprintDecision::Scored);
        assert_eq!(runs[1].top_k[0].model_id, "reference-id");
        assert_eq!(runs[1].samples[2].usage.as_ref().unwrap().total_tokens, 10);
        assert_eq!(runs[1].bank_sha256, "digest");
        assert_eq!(runs[1].total_tokens, 30);
        assert!(runs[1].is_protected);
        assert!(list_fingerprint_runs(&conn, 8, 10).unwrap().is_empty());
        assert_eq!(cleanup_retention(&mut conn).unwrap(), (0, 0, 0));
        assert!(set_fingerprint_run_protected(&conn, old.id, false).unwrap());
        assert_eq!(cleanup_retention(&mut conn).unwrap(), (0, 0, 1));
        assert_eq!(list_fingerprint_runs(&conn, 7, 10).unwrap()[0].id, new.id);
    }

    #[test]
    fn run_and_artifact_observations_round_trip() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE provider_iq_runs(id INTEGER PRIMARY KEY AUTOINCREMENT, provider_id INTEGER NOT NULL, trace_id TEXT NOT NULL, trigger_source TEXT NOT NULL, started_at_ms INTEGER NOT NULL, finished_at_ms INTEGER NOT NULL, tested_model TEXT, overall_verdict TEXT NOT NULL, overall_score INTEGER, summary TEXT NOT NULL, case_results_json TEXT NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, reasoning_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL, total_tokens INTEGER NOT NULL, is_protected INTEGER NOT NULL DEFAULT 0, run_conditions_json TEXT NOT NULL); CREATE TABLE provider_iq_artifacts(id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, provider_id INTEGER NOT NULL, case_uuid TEXT NOT NULL, case_name TEXT NOT NULL, created_at_ms INTEGER NOT NULL, artifact_kind TEXT NOT NULL, content_text TEXT NOT NULL, preview_frame_png_base64 TEXT, preview_sheet_base64 TEXT, judge_mode TEXT NOT NULL, judge_verdict TEXT NOT NULL, judge_score INTEGER, judge_reason TEXT NOT NULL, runtime_errors_json TEXT NOT NULL DEFAULT '[]', is_protected INTEGER NOT NULL DEFAULT 0);").unwrap();
        let case_results = [IqCaseResult {
            case_uuid: "case".into(),
            case_name: "case".into(),
            verdict: IqVerdict::Truncated,
            score: None,
            reason: "截断".into(),
            response_text: "partial".into(),
            extracted_artifact: None,
            judge_mode: IqJudgeMode::None,
            reasoning_chars: 17,
            reasoning_preview: Some("thinking".into()),
            finish_reason: Some("max_tokens".into()),
            response_model: Some("actual".into()),
            usage: Some(IqTokenUsage {
                input_tokens: 5,
                output_tokens: 8,
                reasoning_tokens: 3,
                cache_read_tokens: 1,
                total_tokens: 13,
            }),
            fingerprint: None,
        }];
        let usage = IqTokenUsage {
            input_tokens: 5,
            output_tokens: 8,
            reasoning_tokens: 3,
            cache_read_tokens: 1,
            total_tokens: 13,
        };
        let run_id = insert_run(&conn, &IqRunInput {
            provider_id: 1, trace_id: "trace", trigger: IqTriggerSource::Manual, started_at_ms: 10,
            finished_at_ms: 20, tested_model: Some("model"), verdict: IqVerdict::Truncated,
            score: None, summary: "截断", case_results: &case_results, usage: &usage,
            run_conditions_json: r#"{"testedModel":"model","caseUuids":["case"],"reasoningEffort":"high","clientSimulationMode":"match_cli"}"#,
        }).unwrap();
        insert_artifact(
            &conn,
            &ProviderIqArtifactView {
                id: 0,
                run_id,
                provider_id: 1,
                case_uuid: "case".into(),
                case_name: "case".into(),
                created_at_ms: 20,
                artifact_kind: IqArtifactKind::Html,
                content_text: "<html></html>".into(),
                preview_frame_png_base64: None,
                preview_sheet_base64: None,
                judge_mode: IqJudgeMode::None,
                judge_verdict: IqVerdict::Review,
                judge_score: None,
                judge_reason: "待复核".into(),
                runtime_errors: vec!["TypeError".into()],
                is_protected: false,
            },
        )
        .unwrap();
        let detail = get_run_detail(&conn, run_id).unwrap();
        assert_eq!(detail.summary.total_tokens, 13);
        assert_eq!(detail.case_results[0].reasoning_chars, 17);
        assert_eq!(
            detail.case_results[0].finish_reason.as_deref(),
            Some("max_tokens")
        );
        assert_eq!(detail.artifacts[0].runtime_errors, vec!["TypeError"]);
        assert_eq!(detail.artifacts[0].judge_verdict, IqVerdict::Review);
        assert_eq!(detail.reasoning_effort.as_deref(), Some("high"));
    }

    #[test]
    fn set_case_reference_updates_high_and_low_anchors_independently() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE iq_test_cases(case_uuid TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', case_kind TEXT NOT NULL, prompt TEXT NOT NULL, eval_mode TEXT NOT NULL, eval_config_json TEXT NOT NULL DEFAULT '{}', max_tokens INTEGER NOT NULL DEFAULT 0, timeout_secs INTEGER NOT NULL DEFAULT 150, temperature REAL, is_builtin INTEGER NOT NULL, enabled INTEGER NOT NULL, sort_order INTEGER NOT NULL, reference_artifact_html TEXT, reference_score INTEGER, reference_preview_frames_json TEXT, low_reference_artifact_html TEXT, low_reference_score INTEGER, low_reference_preview_frames_json TEXT, capture_frame_count INTEGER NOT NULL DEFAULT 6, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);")
            .unwrap();
        conn.execute(
            "INSERT INTO iq_test_cases(case_uuid, name, case_kind, prompt, eval_mode, is_builtin, enabled, sort_order, reference_preview_frames_json, low_reference_preview_frames_json, created_at, updated_at) VALUES ('visual-1', 'Pelican', 'visual_html', 'draw', 'llm_judge', 1, 1, 4, 'cached-high', 'cached-low', 1, 1)",
            [],
        )
        .unwrap();

        let high = set_case_reference(
            &mut conn,
            "visual-1",
            Some("<svg>high</svg>"),
            Some(95),
            Some("high"),
        )
        .unwrap();
        assert_eq!(
            high.reference_artifact_html.as_deref(),
            Some("<svg>high</svg>")
        );
        assert_eq!(high.reference_score, Some(95));
        assert!(get_case_reference_preview_frames(&conn, "visual-1", false)
            .unwrap()
            .is_none());
        assert_eq!(
            get_case_reference_preview_frames(&conn, "visual-1", true)
                .unwrap()
                .as_deref(),
            Some("cached-low")
        );

        let low = set_case_reference(
            &mut conn,
            "visual-1",
            Some("<svg>low</svg>"),
            Some(30),
            Some("low"),
        )
        .unwrap();
        assert_eq!(
            low.reference_artifact_html.as_deref(),
            Some("<svg>high</svg>")
        );
        assert_eq!(
            low.low_reference_artifact_html.as_deref(),
            Some("<svg>low</svg>")
        );
        assert_eq!(low.low_reference_score, Some(30));
        assert!(get_case_reference_preview_frames(&conn, "visual-1", true)
            .unwrap()
            .is_none());

        assert!(set_case_reference(
            &mut conn,
            "visual-1",
            Some("<svg/>"),
            Some(30),
            Some("invalid")
        )
        .is_err());
    }
}
