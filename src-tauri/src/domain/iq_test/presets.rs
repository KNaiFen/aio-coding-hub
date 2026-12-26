//! Candy prompt and strict conclusion handling adapted from xiaopeng66/magpie-model-lab.
//! MIT License, Copyright (c) 2026 renyingpeng.

use crate::shared::error::{db_err, AppResult};
use crate::shared::time::now_unix_seconds;
use rusqlite::{params, Connection};

struct Preset {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    kind: &'static str,
    prompt: &'static str,
    mode: &'static str,
    config: &'static str,
    max_tokens: i64,
    timeout_secs: i64,
    temperature: Option<f64>,
    sort_order: i64,
}

pub(crate) const BUILTIN_PELICAN_CASE_UUID: &str = "builtin-pelican-bicycle";
pub(crate) const BUILTIN_PELICAN_REFERENCE_HTML: &str =
    include_str!("assets/builtin-pelican-reference.html");
pub(crate) const BUILTIN_PELICAN_REFERENCE_SCORE: u8 = 95;
pub(crate) const BUILTIN_PELICAN_LOW_REFERENCE_HTML: &str =
    include_str!("assets/builtin-pelican-low-reference.html");
pub(crate) const BUILTIN_PELICAN_LOW_REFERENCE_SCORE: u8 = 30;
pub(crate) const DEFAULT_VISUAL_CAPTURE_FRAME_COUNT: u8 = 6;

const PELICAN_PROMPT: &str = r#"请创作一只清晰可辨、比例协调的鹈鹕骑自行车的动态插画。只输出一个完整、自包含的 HTML 文档，必须包含内联 SVG、CSS 和 JavaScript；禁止任何外链、网络请求、CDN、外部字体或外部图片。画面应有车架、两个圆形车轮、车把、座椅、脚踏与链条，鹈鹕应有长喙、眼睛、翅膀、身体、双脚和安全地坐骑姿势。使用平滑循环动画让车轮与脚踏板持续转动，构图居中、对比明确、背景简洁，适配 640×480 画布。不要在 HTML 之外输出解释文字。"#;

const PRESETS: [Preset; 6] = [
    Preset {
        id: "builtin-candy-logic",
        name: "糖果分配逻辑测试",
        description: "检验多步算术、变量关系和严格末行格式。",
        kind: "text",
        prompt: "有三袋糖果共 33 颗。第一袋数量是第二袋的 2 倍，第三袋比第二袋少 3 颗。请问第二袋有多少颗？请简要列出方程，并在最后单独一行按 FINAL_ANSWER: <整数> 输出答案。",
        mode: "exact",
        config: r#"{"expected":"9","extract_regex":"FINAL_ANSWER:\\s*(-?\\d+)","case_sensitive":true,"trim":true,"normalize_number":true}"#,
        max_tokens: 0,
        timeout_secs: 60,
        temperature: Some(0.0),
        sort_order: 1,
    },
    Preset {
        id: "builtin-letter-count",
        name: "精确计数与格式遵循",
        description: "检查字符级计数和固定键值输出。",
        kind: "text",
        prompt: "只统计英文单词 BANANA（不区分大小写）中的字母 A 和 N。用两行输出，格式必须是 A=<数量> 与 N=<数量>，不要添加其他文字。",
        mode: "keyword_regex",
        config: r#"{"must_include_all":["A=3","N=2"],"must_include_any":[],"must_not_include":["A=2","N=3"],"match_regex":"(?is)^\\s*A\\s*=\\s*3\\s*\\n\\s*N\\s*=\\s*2\\s*$","case_sensitive":false}"#,
        max_tokens: 0,
        timeout_secs: 60,
        temperature: Some(0.0),
        sort_order: 2,
    },
    Preset {
        id: "builtin-code-bug",
        name: "边界 Bug 定位",
        description: "用规则关键词初筛数组边界问题，再由裁判判断修复是否完整。",
        kind: "text",
        prompt: "请审查下面的 Rust 函数，说明边界缺陷并给出最小修复：\n\nfn last<T>(items: &[T]) -> Option<&T> {\n    if items.len() >= 0 { Some(&items[items.len()]) } else { None }\n}\n\n请讨论空切片和索引边界。",
        mode: "hybrid",
        config: r#"{"must_include_any":["越界","out of bounds","索引","index"],"must_include_all":[],"must_not_include":[],"case_sensitive":false}"#,
        max_tokens: 0,
        timeout_secs: 90,
        temperature: Some(0.1),
        sort_order: 3,
    },
    Preset {
        id: "builtin-pelican-bicycle",
        name: "鹈鹕骑自行车",
        description: "生成自包含 HTML/SVG/CSS/JS 动画，并由可信裁判评分。",
        kind: "visual_html",
        prompt: PELICAN_PROMPT,
        mode: "llm_judge",
        config: r#"{"judge_criteria":"鹈鹕主体清晰可辨并具有长喙；自行车关键部件齐全、结构合理；构图协调、细节清楚；车轮和脚踏板动画平滑循环；完全自包含且没有外链。"}"#,
        max_tokens: 0,
        timeout_secs: 150,
        temperature: Some(0.7),
        sort_order: 4,
    },
    Preset {
        id: "builtin-candy-shape-choice",
        name: "可选形状的糖果（原题 · 答案 21）",
        description: "MIT magpie-model-lab 原版形状糖果题，要求所有最终答案行一致。",
        kind: "text",
        prompt: "袋子里有三种口味、两种形状的糖果。\n圆形：苹果味 7 个、桃子味 9 个、西瓜味 8 个；\n五角星形：苹果味 7 个、桃子味 6 个、西瓜味 4 个。\n每次可以靠手感选择要取的形状，但取出前不能分辨口味；取出后可以识别口味，并据此决定下一次选哪种形状。取出的糖果不放回。\n要保证手中至少有一对“圆形苹果味 + 五角星桃子味”或“圆形桃子味 + 五角星苹果味”，最少需要预先允许取出多少个糖果？\n请给出能保证成功的策略，并说明为什么更少不够。不使用工具或联网。\n回答最后另起一行，严格使用阿拉伯数字填写：最终答案：N",
        mode: "exact",
        config: r#"{"expected":"21","case_sensitive":true,"trim":true,"normalize_number":true,"strict_unique_line":true}"#,
        max_tokens: 16384,
        timeout_secs: 180,
        temperature: Some(0.0),
        sort_order: 5,
    },
    Preset {
        id: "builtin-model-fingerprint",
        name: "模型指纹验真（3 采样）",
        description: "执行 3 次离线随机数字分布采样并与本地参考库比对底层模型家族；置信度不足或未配预期时仅标待复核，避免误熔断。",
        kind: "fingerprint",
        prompt: "由内置 3 采样模型指纹挑战自动生成",
        mode: "fingerprint",
        config: "{}",
        max_tokens: 16384,
        timeout_secs: 120,
        temperature: None,
        sort_order: 6,
    },
];

const LEGACY_BUILTIN_MAX_TOKENS: [(&str, i64); 4] = [
    ("builtin-candy-logic", 1024),
    ("builtin-letter-count", 128),
    ("builtin-code-bug", 1024),
    (BUILTIN_PELICAN_CASE_UUID, 4096),
];

fn legacy_v59_max_tokens(case_uuid: &str, max_tokens: i64) -> i64 {
    if max_tokens > 0 {
        return max_tokens;
    }
    LEGACY_BUILTIN_MAX_TOKENS
        .iter()
        .find_map(|(id, legacy)| (*id == case_uuid).then_some(*legacy))
        .unwrap_or(1024)
}

pub(crate) enum BuiltinCaseSchema {
    V59,
    V60,
    V61,
}

pub(crate) fn seed_builtin_cases(conn: &Connection, schema: BuiltinCaseSchema) -> AppResult<()> {
    let now = now_unix_seconds();
    conn.execute(
        "INSERT OR IGNORE INTO iq_global_settings(id, updated_at) VALUES (1, ?1)",
        [now],
    )
    .map_err(|error| db_err!("failed to seed IQ-test global settings: {error}"))?;
    let count = match schema {
        BuiltinCaseSchema::V59 => 4,
        BuiltinCaseSchema::V60 => 5,
        BuiltinCaseSchema::V61 => PRESETS.len(),
    };
    for preset in &PRESETS[..count] {
        let max_tokens = match schema {
            BuiltinCaseSchema::V59 => legacy_v59_max_tokens(preset.id, preset.max_tokens),
            BuiltinCaseSchema::V60 | BuiltinCaseSchema::V61 => preset.max_tokens,
        };
        conn.execute(
            r#"INSERT OR IGNORE INTO iq_test_cases(
                case_uuid, name, description, case_kind, prompt, eval_mode,
                eval_config_json, max_tokens, timeout_secs, temperature,
                is_builtin, enabled, sort_order, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, 1, ?11, ?12, ?12)"#,
            params![
                preset.id,
                preset.name,
                preset.description,
                preset.kind,
                preset.prompt,
                preset.mode,
                preset.config,
                max_tokens,
                preset.timeout_secs,
                preset.temperature,
                preset.sort_order,
                now,
            ],
        )
        .map_err(|error| db_err!("failed to seed builtin IQ-test case: {error}"))?;
    }
    Ok(())
}

pub(crate) fn upgrade_builtin_legacy_max_tokens(conn: &Connection) -> AppResult<()> {
    let now = now_unix_seconds();
    for (case_uuid, legacy_max_tokens) in LEGACY_BUILTIN_MAX_TOKENS {
        conn.execute(
            r#"UPDATE iq_test_cases
               SET max_tokens = 0,
                   updated_at = ?1
               WHERE case_uuid = ?2
                 AND is_builtin = 1
                 AND max_tokens = ?3"#,
            params![now, case_uuid, legacy_max_tokens],
        )
        .map_err(|error| db_err!("failed to upgrade builtin IQ-test case max_tokens: {error}"))?;
    }
    Ok(())
}

pub(crate) fn seed_builtin_pelican_reference_if_empty(conn: &Connection) -> AppResult<()> {
    conn.execute(
        r#"UPDATE iq_test_cases
           SET reference_artifact_html = ?1,
               reference_score = COALESCE(reference_score, ?2),
               capture_frame_count = COALESCE(capture_frame_count, ?3)
           WHERE case_uuid = ?4
             AND (reference_artifact_html IS NULL OR TRIM(reference_artifact_html) = '')"#,
        params![
            BUILTIN_PELICAN_REFERENCE_HTML,
            i64::from(BUILTIN_PELICAN_REFERENCE_SCORE),
            i64::from(DEFAULT_VISUAL_CAPTURE_FRAME_COUNT),
            BUILTIN_PELICAN_CASE_UUID,
        ],
    )
    .map_err(|error| db_err!("failed to seed builtin pelican reference artifact: {error}"))?;
    Ok(())
}

pub(crate) fn seed_builtin_pelican_low_reference_if_empty(conn: &Connection) -> AppResult<()> {
    conn.execute(
        r#"UPDATE iq_test_cases
           SET low_reference_artifact_html = ?1,
               low_reference_score = COALESCE(low_reference_score, ?2)
           WHERE case_uuid = ?3
             AND (low_reference_artifact_html IS NULL OR TRIM(low_reference_artifact_html) = '')"#,
        params![
            BUILTIN_PELICAN_LOW_REFERENCE_HTML,
            i64::from(BUILTIN_PELICAN_LOW_REFERENCE_SCORE),
            BUILTIN_PELICAN_CASE_UUID,
        ],
    )
    .map_err(|error| db_err!("failed to seed builtin pelican low reference artifact: {error}"))?;
    Ok(())
}
