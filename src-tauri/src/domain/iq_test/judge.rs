use super::evaluator::judge_config_string;
use super::types::{
    InlinePngImage, IqClientSimulationMode, IqJudgeMode, IqTransportRequest, IqVerdict,
};
use crate::db;
use crate::shared::error::{AppError, AppResult};
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;
use std::sync::LazyLock;

const SOURCE_FALLBACK_LIMIT_BYTES: usize = 24 * 1024;

static HTTP_URL_REGEX: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r#"(?i)https?://[^\s"'<>()`]+"#).expect("static http url regex")
});
static PROTO_REL_ATTR_REGEX: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r#"(?i)(?:src|href|action|poster)\s*=\s*["']\s*//[^"'\s]+"#)
        .expect("static protocol-relative attribute regex")
});
static CSS_URL_PROTO_REL_REGEX: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r#"(?i)url\(\s*["']?\s*//[^)"'\s]+"#)
        .expect("static css url protocol-relative regex")
});
static NETWORK_API_REGEX: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(
        r#"(?i)\b(?:fetch\s*\(|xmlhttprequest\b|new\s+websocket\s*\(|new\s+eventsource\s*\(|@import\b)"#,
    )
    .expect("static network api regex")
});

const ALLOWED_XML_NS_PREFIXES: [&str; 5] = [
    "http://www.w3.org/2000/svg",
    "https://www.w3.org/2000/svg",
    "http://www.w3.org/1999/xlink",
    "https://www.w3.org/1999/xlink",
    "http://www.w3.org/1999/xhtml",
];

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
    pub reference_images: Vec<InlinePngImage>,
    pub reference_score: Option<u8>,
    pub low_reference_images: Vec<InlinePngImage>,
    pub low_reference_score: Option<u8>,
    pub fallback_images: Vec<InlinePngImage>,
    pub avg_motion_percent: Option<f64>,
    pub runtime_errors: &'a [String],
    pub preassigned_trace_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct VisualSourceAudit {
    pub byte_len: usize,
    pub has_complete_closure: bool,
    pub external_refs: Vec<String>,
    pub animation_drivers: Vec<&'static str>,
    pub avg_motion_percent: Option<f64>,
}

struct JudgeRequest<'a> {
    target: &'a JudgeTarget,
    system_prompt: String,
    user_prompt: String,
    images: Vec<InlinePngImage>,
    timeout_secs: u16,
    preassigned_trace_id: Option<String>,
}

#[derive(Deserialize)]
struct VisualScoreBreakdown {
    subject: Option<i64>,
    structure: Option<i64>,
    animation: Option<i64>,
    composition: Option<i64>,
    stability: Option<i64>,
}

#[derive(Deserialize)]
struct JudgeJson {
    verdict: Option<String>,
    score: Option<i64>,
    #[serde(default)]
    reason: String,
    #[serde(default)]
    breakdown: Option<VisualScoreBreakdown>,
}

fn is_allowed_xml_namespace(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let trimmed = lower.trim_end_matches('/');
    ALLOWED_XML_NS_PREFIXES.contains(&trimmed)
        || trimmed == "https://www.w3.org/1999/xhtml"
        || trimmed == "http://www.w3.org/2000/xmlns"
        || trimmed == "https://www.w3.org/2000/xmlns"
        || trimmed == "http://www.w3.org/xml/1998/namespace"
        || trimmed == "https://www.w3.org/xml/1998/namespace"
}

pub(crate) fn analyze_visual_html_source(
    html: &str,
    avg_motion_percent: Option<f64>,
) -> VisualSourceAudit {
    let trimmed = html.trim();
    let lower = trimmed.to_ascii_lowercase();
    let has_complete_closure = if lower.starts_with("<svg") {
        lower.contains("</svg>") || lower.ends_with("/>")
    } else {
        lower.contains("</html>")
    };
    let mut external_refs = Vec::new();
    let mut push_ref = |item: String| {
        if external_refs.len() < 8 && !external_refs.contains(&item) {
            external_refs.push(item);
        }
    };
    for matched in HTTP_URL_REGEX.find_iter(trimmed) {
        let url = matched.as_str();
        if !is_allowed_xml_namespace(url) {
            push_ref(url.chars().take(120).collect());
        }
    }
    for matched in PROTO_REL_ATTR_REGEX.find_iter(trimmed) {
        push_ref(matched.as_str().chars().take(120).collect());
    }
    for matched in CSS_URL_PROTO_REL_REGEX.find_iter(trimmed) {
        push_ref(matched.as_str().chars().take(120).collect());
    }
    for matched in NETWORK_API_REGEX.find_iter(trimmed) {
        push_ref(matched.as_str().trim().to_owned());
    }

    let mut animation_drivers = Vec::new();
    for (needle, label) in [
        ("<script", "<script>"),
        ("requestanimationframe", "requestAnimationFrame"),
        ("@keyframes", "CSS @keyframes"),
        ("<animate", "SMIL <animate>"),
        ("<animatetransform", "SMIL <animateTransform>"),
        ("<animatemotion", "SMIL <animateMotion>"),
    ] {
        if lower.contains(needle) {
            animation_drivers.push(label);
        }
    }

    VisualSourceAudit {
        byte_len: html.len(),
        has_complete_closure,
        external_refs,
        animation_drivers,
        avg_motion_percent: avg_motion_percent
            .filter(|value| value.is_finite())
            .map(|value| value.clamp(0.0, 100.0)),
    }
}

fn format_visual_audit(audit: &VisualSourceAudit, runtime_errors: &[String]) -> String {
    let closure = if audit.has_complete_closure {
        "完整闭合"
    } else {
        "文档未完整闭合"
    };
    let external = if audit.external_refs.is_empty() {
        "零外链、零网络请求（全文扫描通过）".to_owned()
    } else {
        format!(
            "发现 {} 处疑似外链/网络请求：{}",
            audit.external_refs.len(),
            audit.external_refs.join("；")
        )
    };
    let drivers = if audit.animation_drivers.is_empty() {
        "未检测到常见动画驱动标记".to_owned()
    } else {
        audit.animation_drivers.join("、")
    };
    let motion = match audit.avg_motion_percent {
        Some(pct) => format!("相邻截帧平均像素变化率：{pct:.2}%（>0.3% 表明画面真实在运动）"),
        None => "未测得相邻截帧像素变化率".to_owned(),
    };
    let errors = if runtime_errors.is_empty() {
        "0 条运行期报错".to_owned()
    } else {
        format!(
            "{} 条运行期报错：\n{}",
            runtime_errors.len(),
            runtime_errors
                .iter()
                .map(|error| format!("  - {error}"))
                .collect::<Vec<_>>()
                .join("\n")
        )
    };
    format!(
        "程序对完整源码与沙箱实跑的确定性核验报告（客观事实，无需猜测源码）：\n- 文档大小与完整性：{} 字节，{}\n- 全文外链与自包含扫描：{}\n- 动画驱动特征：{}\n- 实测动态变化：{}\n- 沙箱运行期 JS 报错：{}",
        audit.byte_len, closure, external, drivers, motion, errors
    )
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

fn verdict_from_score(score: u8) -> IqVerdict {
    if score >= 75 {
        IqVerdict::Pass
    } else if score >= 45 {
        IqVerdict::Degraded
    } else {
        IqVerdict::Fail
    }
}

fn breakdown_total(breakdown: &VisualScoreBreakdown) -> Option<u8> {
    let subject = u8::try_from(breakdown.subject?).ok()?.min(20);
    let structure = u8::try_from(breakdown.structure?).ok()?.min(25);
    let animation = u8::try_from(breakdown.animation?).ok()?.min(30);
    let composition = u8::try_from(breakdown.composition?).ok()?.min(15);
    let stability = u8::try_from(breakdown.stability?).ok()?.min(10);
    Some(subject + structure + animation + composition + stability)
}

pub(crate) fn parse_judge_json(raw: &str) -> AppResult<(IqVerdict, Option<u8>, String)> {
    let text = raw.trim();
    let text = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```JSON"))
        .or_else(|| text.strip_prefix("```"))
        .unwrap_or(text);
    let text = text.strip_suffix("```").unwrap_or(text).trim();
    let value: Value = serde_json::from_str(text)
        .map_err(|_| AppError::new("IQ_JUDGE_ERROR", "裁判回复不是合法 JSON"))?;
    let parsed: JudgeJson = serde_json::from_value(value)
        .map_err(|_| AppError::new("IQ_JUDGE_ERROR", "裁判 JSON 字段格式无效"))?;
    let reason: String = parsed.reason.chars().take(200).collect();

    if let Some(total) = parsed.breakdown.as_ref().and_then(breakdown_total) {
        return Ok((verdict_from_score(total), Some(total), reason));
    }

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
            Some(value) => verdict_from_score(value),
            None => {
                return Err(AppError::new(
                    "IQ_JUDGE_ERROR",
                    "裁判回复缺少 verdict 和 score",
                ))
            }
        },
    };
    Ok((verdict, score, reason))
}

fn text_judge_system_prompt(criteria: Option<&str>) -> String {
    format!(
        "你是独立的模型能力裁判。只根据题目与候选答案判断，不猜测隐含事实。必须仅输出 JSON 对象，形状为 {{\"verdict\":\"pass|degraded|fail\",\"score\":0 到 100 的整数,\"reason\":\"不超过 200 字的中文理由\"}}。判定标准：pass=正确且符合约束；degraded=部分正确或明显遗漏；fail=核心错误、未答或违背关键约束。{}",
        criteria.map(|value| format!("本题专项标准：{value}")).unwrap_or_default()
    )
}

fn visual_judge_system_prompt(
    criteria: Option<&str>,
    high_reference_score: Option<u8>,
    low_reference_score: Option<u8>,
) -> String {
    let reference_anchor = match (high_reference_score, low_reference_score) {
        (Some(high), Some(low)) => format!(
            "\n双极参考标尺校准规则：\n- 随附高分参考图代表约 {high} 分的优质标尺（主体自然协调、结构完整贴合、车轮绕正确轴心转动且关节物理联动流畅）；\n- 随附低分反例图代表约 {low} 分的典型低分标尺（例如：主体拼凑畸形、车轮与车架脱节、缺链条、双脚悬空未踩踏板、两轮同组公转飞离车架或双腿静止零联动等严重硬伤）；\n- 请用这组高/低两极标尺严格校准候选作品的实际分位：凡出现与低分反例同等严重的结构脱节、旋转轴心错误、部件飞离脱轨或严重穿模的作品，总分应严控在约 {low} 分上下（通常不超过 {} 分），绝不可因“闭合无报错、配色尚可”给虚高分；同时严禁因为候选作品的画风、配色、视角或构图布局与参考图不同而扣分。",
            low.saturating_add(8).min(44)
        ),
        (Some(high), None) => format!(
            "\n参考标杆校准规则：随附高分参考图代表约 {high} 分的质量标尺，仅用于对标“主体比例自然度、结构完整与接触贴合度、连续帧动画物理联动感、构图完成度”的质量水准；严禁因为候选作品的画风、配色、视角或构图布局与参考图不同而扣分。"
        ),
        (None, Some(low)) => format!(
            "\n低分反例校准规则：随附低分反例图代表约 {low} 分的典型低分标尺，凡出现同等严重的结构脱节、旋转轴心错误、部件飞离脱轨或双腿静止悬空等硬伤的候选作品，总分应严控在约 {low} 分上下，不得给虚高分；严禁因画风、配色或视角差异误扣分。"
        ),
        (None, None) => String::new(),
    };
    let extra = criteria
        .map(|value| format!("\n本题专项标准：{value}"))
        .unwrap_or_default();
    format!(
        "你是独立的视觉与动效作品裁判。必须严格按照下面 5 个维度逐项独立打分，仅输出一个 JSON 对象，不要输出任何额外文字：\n{{\"breakdown\":{{\"subject\":0到20的整数,\"structure\":0到25的整数,\"animation\":0到30的整数,\"composition\":0到15的整数,\"stability\":0到10的整数}},\"verdict\":\"pass|degraded|fail\",\"score\":五项之和,\"reason\":\"不超过 200 字的中文评语，简明指出优点与具体扣分项\"}}\n\n评分细则（总分 100 分，>=75 为 pass，45-74 为 degraded，<45 为 fail）：\n1. subject（主体辨识与比例，0-20）：0-3 无法辨认；4-8 严重畸形/比例失衡/圆球椭圆堆叠拼凑感强或特征错位；9-14 可辨但造型简陋粗糙；15-20 特征准确、颈身过渡与体态自然协调。\n2. structure（关键结构完整度与接触贴合，0-25）：逐项核验题目要求的全部关键部件及物理连接/接触关系（如骑行题的三角车架、前后轮与车叉准确连接、双圆带辐条轮、车把、坐垫、脚踏曲柄、链条，以及坐姿/扶把/踩踏接触）；0-6 严重脱节或多项缺件（如车轮与车架未连接、无链条、双脚明显悬空离踏板、未扶车把、身体穿模）；7-14 部件基本齐全但存在明显错位、缺链条或未接触；15-20 结构较完整、仅局部贴合粗糙；21-25 全部关键部件齐全且几何连接、扶把与踩踏接触严密自然。\n3. animation（连续多帧动画与物理联动，0-30，核心高权重维度）：逐帧比对候选作品各连续时间帧的部件位置、旋转轴心、相位变化与关节联动，并结合程序实测帧间像素变化率评估——完全静止 0 分；严重动效破损 1-6 分（包括部件旋转轴心错误导致车轮/部件公转飞离车架、漂移脱轨或严重穿模，以及仅整体微晃/背景漂移而车轮与脚踏未正常联动）；核心部件位置不飞不脱轨但存在明显机械硬伤 7-14 分（如直条腿无膝关节、脚掌随曲柄 360 度倒挂乱甩、双腿静止未随踏板联动）；车轮绕正确轮轴自转且不脱轨但联动略生硬 15-22 分；车轮绕各自轮轴平滑自转、脚踏与双腿关节自然联动、各部件稳固不飞不脱轨、循环流畅 23-30 分。\n4. composition（构图、色彩与视觉完成度，0-15）：居中无裁切、前景背景层次、色彩和谐与细节精致度；若动态过程中车轮或部件飞离/出画破坏画面完整性，本题不得高于 6 分。\n5. stability（运行稳定性与自包含，0-10）：以程序对完整源码与沙箱实跑的确定性核验报告为准——完整闭合、零外链、零报错、无破坏性渲染破图得 9-10 分；代码闭合无 JS 报错但存在明显标签/属性缺陷或严重变换错乱得 6-8 分；每条运行期报错或外链违规扣 3-5 分；黑块破图或无法渲染 0-3 分。\n\n重要纪律：文档闭合性、全文外链扫描与动画脚本特征已由程序核验完毕并附在提示中；禁止以“未提供完整源码或看不到 JS 代码”为由扣分。{reference_anchor}{extra}"
    )
}

fn should_fallback_visual(error: &AppError) -> bool {
    let message = error.to_string().to_ascii_lowercase();
    message.contains("http 400")
        || message.contains("image input unsupported")
        || message.contains("does not support image")
        || message.contains("too many images")
        || message.contains("max images")
}

fn text_user_prompt(question: &str, response: &str, runtime_errors: &[String]) -> String {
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
    format!("题目要求：\n{question}\n\n候选回答或源码：\n{response}{evidence}")
}

fn visual_user_prompt(
    question: &str,
    audit: &VisualSourceAudit,
    runtime_errors: &[String],
    image_manifest: &[String],
) -> String {
    let manifest = image_manifest
        .iter()
        .enumerate()
        .map(|(index, desc)| format!("- 图 {}：{desc}", index + 1))
        .collect::<Vec<_>>()
        .join("\n");
    let audit_text = format_visual_audit(audit, runtime_errors);
    format!(
        "题目要求：\n{question}\n\n随附图片清单（按输入顺序）：\n{manifest}\n\n{audit_text}\n\n请直接对比随附实拍画面与客观核验报告，严格按 5 个维度给出分项 breakdown 与总评 JSON。"
    )
}

async fn request_judge(
    app: &tauri::AppHandle,
    db: db::Db,
    input: JudgeRequest<'_>,
) -> AppResult<(IqVerdict, Option<u8>, String)> {
    let JudgeRequest {
        target,
        system_prompt,
        user_prompt,
        images,
        timeout_secs,
        preassigned_trace_id,
    } = input;
    let request = IqTransportRequest {
        provider_id: target.provider_id,
        source: crate::gateway::GatewayInternalSource::IqJudge,
        preassigned_trace_id: Some(
            preassigned_trace_id.unwrap_or_else(crate::shared::uuid::new_uuid_v4),
        ),
        model: target.model.clone(),
        prompt: user_prompt,
        system_prompt: Some(system_prompt),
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

struct PrimaryVisualBundle {
    images: Vec<InlinePngImage>,
    manifest: Vec<String>,
    active_high_score: Option<u8>,
    active_low_score: Option<u8>,
}

fn build_primary_visual_bundle(
    high_reference_images: Vec<InlinePngImage>,
    high_reference_score: Option<u8>,
    low_reference_images: Vec<InlinePngImage>,
    low_reference_score: Option<u8>,
    candidate_frames: Vec<InlinePngImage>,
) -> PrimaryVisualBundle {
    let total_cap =
        high_reference_images.len() + low_reference_images.len() + candidate_frames.len();
    let mut bundle = Vec::with_capacity(total_cap);
    let mut manifest = Vec::with_capacity(total_cap);
    let active_high_score =
        (!high_reference_images.is_empty()).then_some(high_reference_score.unwrap_or(95));
    let active_low_score =
        (!low_reference_images.is_empty()).then_some(low_reference_score.unwrap_or(30));

    for (idx, image) in high_reference_images.into_iter().enumerate() {
        let score_label = active_high_score
            .map(|score| format!("（约 {score} 分高分标尺）"))
            .unwrap_or_default();
        if idx == 0 {
            manifest.push(format!("高分参考标杆高清主图{score_label}"));
        } else {
            manifest.push(format!("高分参考标杆多帧动态切片{score_label}"));
        }
        bundle.push(image);
    }
    for (idx, image) in low_reference_images.into_iter().enumerate() {
        let score_label = active_low_score
            .map(|score| format!("（约 {score} 分典型低分反例标尺）"))
            .unwrap_or_default();
        if idx == 0 {
            manifest.push(format!("低分参考反例高清主图{score_label}"));
        } else {
            manifest.push(format!("低分参考反例多帧动态切片{score_label}"));
        }
        bundle.push(image);
    }
    let total = candidate_frames.len();
    for (idx, image) in candidate_frames.into_iter().enumerate() {
        manifest.push(format!("待测模型实拍帧 {}/{total}", idx + 1));
        bundle.push(image);
    }
    PrimaryVisualBundle {
        images: bundle,
        manifest,
        active_high_score,
        active_low_score,
    }
}

fn build_compact_visual_manifest(
    has_high_reference: bool,
    high_reference_score: Option<u8>,
    has_low_reference: bool,
    low_reference_score: Option<u8>,
    fallback_len: usize,
) -> Vec<String> {
    let mut manifest = Vec::with_capacity(fallback_len);
    if has_high_reference && manifest.len() < fallback_len {
        let score_label = high_reference_score
            .map(|score| format!("（约 {score} 分高分标尺）"))
            .unwrap_or_default();
        manifest.push(format!("高分参考标杆高清主图{score_label}"));
    }
    if has_low_reference && manifest.len() < fallback_len {
        let score_label = low_reference_score
            .map(|score| format!("（约 {score} 分典型低分反例标尺）"))
            .unwrap_or_default();
        manifest.push(format!("低分参考反例高清主图{score_label}"));
    }
    let remaining = fallback_len.saturating_sub(manifest.len());
    if remaining >= 1 {
        manifest.push("待测模型高清主图（Frame 1）".to_owned());
    }
    if remaining >= 2 {
        manifest.push("待测模型多帧连续动态总览切片".to_owned());
    }
    for extra in 2..remaining {
        manifest.push(format!("待测模型补充帧 {}", extra + 1));
    }
    manifest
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
        reference_images,
        reference_score,
        low_reference_images,
        low_reference_score,
        fallback_images,
        avg_motion_percent,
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
        truncate_utf8(response, SOURCE_FALLBACK_LIMIT_BYTES)
    } else {
        response.to_owned()
    };

    if visual_case && !images.is_empty() {
        let audit = analyze_visual_html_source(response, avg_motion_percent);
        let has_high_reference = !reference_images.is_empty();
        let has_low_reference = !low_reference_images.is_empty();
        let PrimaryVisualBundle {
            images: primary_images,
            manifest: primary_manifest,
            active_high_score,
            active_low_score,
        } = build_primary_visual_bundle(
            reference_images,
            reference_score,
            low_reference_images,
            low_reference_score,
            images,
        );
        let primary_system =
            visual_judge_system_prompt(criteria.as_deref(), active_high_score, active_low_score);
        let primary_prompt =
            visual_user_prompt(question, &audit, runtime_errors, &primary_manifest);
        match request_judge(
            app,
            db.clone(),
            JudgeRequest {
                target,
                system_prompt: primary_system.clone(),
                user_prompt: primary_prompt,
                images: primary_images,
                timeout_secs,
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
                if !fallback_images.is_empty() {
                    let compact_manifest = build_compact_visual_manifest(
                        has_high_reference,
                        active_high_score,
                        has_low_reference,
                        active_low_score,
                        fallback_images.len(),
                    );
                    let compact_prompt =
                        visual_user_prompt(question, &audit, runtime_errors, &compact_manifest);
                    match request_judge(
                        app,
                        db.clone(),
                        JudgeRequest {
                            target,
                            system_prompt: primary_system,
                            user_prompt: compact_prompt,
                            images: fallback_images,
                            timeout_secs,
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
                                mode: IqJudgeMode::Visual,
                            }
                        }
                        Err(compact_error) if !should_fallback_visual(&compact_error) => {
                            return judge_error(IqJudgeMode::Visual);
                        }
                        Err(_) => {}
                    }
                }
                match request_judge(
                    app,
                    db,
                    JudgeRequest {
                        target,
                        system_prompt: text_judge_system_prompt(criteria.as_deref()),
                        user_prompt: text_user_prompt(question, &source, runtime_errors),
                        images: Vec::new(),
                        timeout_secs,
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
            system_prompt: text_judge_system_prompt(criteria.as_deref()),
            user_prompt: text_user_prompt(question, &source, runtime_errors),
            images: Vec::new(),
            timeout_secs,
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
    fn parses_visual_breakdown_and_calibrates_total_score_and_verdict() {
        let raw = r#"{"breakdown":{"subject":19,"structure":24,"animation":28,"composition":14,"stability":10},"verdict":"degraded","score":62,"reason":"细节扎实且动画联动流畅"}"#;
        assert_eq!(
            parse_judge_json(raw).unwrap(),
            (IqVerdict::Pass, Some(95), "细节扎实且动画联动流畅".into())
        );
        let static_perfect = r#"{"breakdown":{"subject":20,"structure":25,"animation":0,"composition":15,"stability":10},"verdict":"pass","score":75,"reason":"静图精致但完全静止"}"#;
        assert_eq!(
            parse_judge_json(static_perfect).unwrap(),
            (IqVerdict::Degraded, Some(70), "静图精致但完全静止".into())
        );
        let degraded = r#"{"breakdown":{"subject":15,"structure":16,"animation":10,"composition":12,"stability":9},"verdict":"pass","score":80,"reason":"车轮漂移且脚掌倒挂乱甩"}"#;
        assert_eq!(
            parse_judge_json(degraded).unwrap(),
            (
                IqVerdict::Degraded,
                Some(62),
                "车轮漂移且脚掌倒挂乱甩".into()
            )
        );
        let fail = r#"{"breakdown":{"subject":4,"structure":6,"animation":0,"composition":6,"stability":5},"reason":"几乎静止且结构缺失"}"#;
        assert_eq!(
            parse_judge_json(fail).unwrap(),
            (IqVerdict::Fail, Some(21), "几乎静止且结构缺失".into())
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
        assert!(should_fallback_visual(&AppError::new(
            "IQ_JUDGE_ERROR",
            "too many images in request"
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
    fn visual_source_audit_exempts_w3c_namespaces_and_js_comments_while_catching_cdns() {
        let clean_html = r#"<!doctype html><html><body><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"></svg><script>// animate wheel\nrequestAnimationFrame(() => {});</script></body></html>"#;
        let clean = analyze_visual_html_source(clean_html, Some(3.59));
        assert!(clean.has_complete_closure);
        assert!(clean.external_refs.is_empty());
        assert!(clean.animation_drivers.contains(&"<script>"));
        assert!(clean.animation_drivers.contains(&"requestAnimationFrame"));
        assert_eq!(clean.avg_motion_percent, Some(3.59));

        let dirty_html = r#"<!doctype html><html><head><script src="https://cdn.example.com/lib.js"></script><img src="//cdn.example.com/a.png"></head><body><script>fetch('/api')</script></body></html>"#;
        let dirty = analyze_visual_html_source(dirty_html, Some(0.0));
        assert!(dirty
            .external_refs
            .iter()
            .any(|item| item.contains("cdn.example.com/lib.js")));
        assert!(dirty
            .external_refs
            .iter()
            .any(|item| item.contains("//cdn.example.com/a.png")));
        assert!(dirty
            .external_refs
            .iter()
            .any(|item| item.to_ascii_lowercase().contains("fetch")));
    }

    #[test]
    fn source_fallback_truncation_is_bounded_in_utf8_bytes() {
        let summary = truncate_utf8(&"语".repeat(9000), SOURCE_FALLBACK_LIMIT_BYTES);
        assert!(summary.len() <= SOURCE_FALLBACK_LIMIT_BYTES);
        assert!(summary.len() >= SOURCE_FALLBACK_LIMIT_BYTES - 3);
    }

    #[test]
    fn dual_reference_calibration_builds_high_low_bundle_prompt_and_compact_manifest() {
        let img = |tag: &str| InlinePngImage {
            mime_type: "image/jpeg".into(),
            base64: tag.into(),
        };
        let bundle = build_primary_visual_bundle(
            vec![img("high-1"), img("high-sheet")],
            Some(95),
            vec![img("low-1"), img("low-sheet")],
            Some(30),
            vec![img("cand-1"), img("cand-2")],
        );
        assert_eq!(bundle.images.len(), 6);
        assert_eq!(bundle.active_high_score, Some(95));
        assert_eq!(bundle.active_low_score, Some(30));
        assert!(
            bundle.manifest[0].contains("高分参考标杆高清主图")
                && bundle.manifest[0].contains("95")
        );
        assert!(bundle.manifest[1].contains("高分参考标杆多帧动态切片"));
        assert!(
            bundle.manifest[2].contains("低分参考反例高清主图")
                && bundle.manifest[2].contains("30")
        );
        assert!(bundle.manifest[3].contains("低分参考反例多帧动态切片"));
        assert_eq!(bundle.manifest[4], "待测模型实拍帧 1/2");
        assert_eq!(bundle.manifest[5], "待测模型实拍帧 2/2");

        let dual_prompt =
            visual_judge_system_prompt(None, bundle.active_high_score, bundle.active_low_score);
        assert!(dual_prompt.contains("双极参考标尺校准规则"));
        assert!(dual_prompt.contains("约 95 分"));
        assert!(dual_prompt.contains("约 30 分"));
        assert!(dual_prompt.contains("严重动效破损 1-6 分"));

        let low_only_prompt = visual_judge_system_prompt(None, None, Some(30));
        assert!(low_only_prompt.contains("低分反例校准规则"));
        assert!(low_only_prompt.contains("约 30 分"));

        let compact = build_compact_visual_manifest(true, Some(95), true, Some(30), 4);
        assert_eq!(compact.len(), 4);
        assert!(compact[0].contains("高分参考标杆高清主图"));
        assert!(compact[1].contains("低分参考反例高清主图"));
        assert_eq!(compact[2], "待测模型高清主图（Frame 1）");
        assert_eq!(compact[3], "待测模型多帧连续动态总览切片");

        let compact_low_only = build_compact_visual_manifest(false, None, true, Some(30), 3);
        assert_eq!(compact_low_only.len(), 3);
        assert!(compact_low_only[0].contains("低分参考反例高清主图"));
        assert_eq!(compact_low_only[1], "待测模型高清主图（Frame 1）");
        assert_eq!(compact_low_only[2], "待测模型多帧连续动态总览切片");
    }
}
