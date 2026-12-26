use serde::{Deserialize, Serialize};

pub(crate) const IQ_TEST_PROGRESS_EVENT_NAME: &str = "iq_test:progress";

pub(crate) fn default_fingerprint_min_confidence() -> u8 {
    85
}

pub(crate) fn default_fingerprint_auto_sync_enabled() -> bool {
    true
}

pub(crate) fn default_fingerprint_concurrency() -> u8 {
    3
}

pub(crate) fn is_valid_reasoning_effort(value: &str) -> bool {
    matches!(value, "none" | "low" | "medium" | "high" | "xhigh")
}

pub(crate) fn default_capture_frame_count() -> u8 {
    super::presets::DEFAULT_VISUAL_CAPTURE_FRAME_COUNT
}

pub(crate) fn default_inline_image_mime_type() -> String {
    "image/png".to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqCaseKind {
    Text,
    VisualHtml,
    Fingerprint,
}

impl IqCaseKind {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::VisualHtml => "visual_html",
            Self::Fingerprint => "fingerprint",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqEvalMode {
    Exact,
    KeywordRegex,
    LlmJudge,
    Hybrid,
    Fingerprint,
}

impl IqEvalMode {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Exact => "exact",
            Self::KeywordRegex => "keyword_regex",
            Self::LlmJudge => "llm_judge",
            Self::Hybrid => "hybrid",
            Self::Fingerprint => "fingerprint",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqVerdict {
    Pass,
    Degraded,
    Fail,
    Truncated,
    Review,
    JudgeError,
    TransportError,
}

impl IqVerdict {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Pass => "pass",
            Self::Degraded => "degraded",
            Self::Fail => "fail",
            Self::Truncated => "truncated",
            Self::Review => "review",
            Self::JudgeError => "judge_error",
            Self::TransportError => "transport_error",
        }
    }

    pub(crate) const fn is_carry_forward_verdict(self) -> bool {
        matches!(self, Self::Pass | Self::Degraded | Self::Fail)
    }
}

#[cfg(test)]
mod verdict_tests {
    use super::IqVerdict;

    #[test]
    fn only_health_samples_carry_forward() {
        assert!(IqVerdict::Pass.is_carry_forward_verdict());
        assert!(IqVerdict::Degraded.is_carry_forward_verdict());
        assert!(IqVerdict::Fail.is_carry_forward_verdict());
        for verdict in [
            IqVerdict::Truncated,
            IqVerdict::Review,
            IqVerdict::JudgeError,
            IqVerdict::TransportError,
        ] {
            assert!(!verdict.is_carry_forward_verdict());
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqTriggerSource {
    Scheduled,
    Manual,
    AbnormalRetry,
}

impl IqTriggerSource {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Scheduled => "scheduled",
            Self::Manual => "manual",
            Self::AbnormalRetry => "abnormal_retry",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqSuiteMode {
    All,
    RoundRobin,
}

impl IqSuiteMode {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::RoundRobin => "round_robin",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqQuarantineTriggerLevel {
    FailOnly,
    DegradedOrFail,
}

impl IqQuarantineTriggerLevel {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::FailOnly => "fail_only",
            Self::DegradedOrFail => "degraded_or_fail",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqJudgeMode {
    Visual,
    Source,
    SourceFallback,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqBucketState {
    Pass,
    Degraded,
    Fail,
    Truncated,
    Review,
    JudgeError,
    TransportError,
    NoData,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqArtifactKind {
    Html,
    Svg,
}

impl IqArtifactKind {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Html => "html",
            Self::Svg => "svg",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqTestCase {
    pub case_uuid: String,
    pub name: String,
    pub description: String,
    pub case_kind: IqCaseKind,
    pub prompt: String,
    pub eval_mode: IqEvalMode,
    pub eval_config_json: String,
    pub max_tokens: u32,
    pub timeout_secs: u16,
    pub temperature: Option<f64>,
    pub is_builtin: bool,
    pub enabled: bool,
    pub sort_order: i64,
    #[serde(default)]
    pub reference_artifact_html: Option<String>,
    #[serde(default)]
    pub reference_score: Option<u8>,
    #[serde(default)]
    pub low_reference_artifact_html: Option<String>,
    #[serde(default)]
    pub low_reference_score: Option<u8>,
    #[serde(default = "default_capture_frame_count")]
    pub capture_frame_count: u8,
    #[serde(default)]
    pub has_default_reference: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqTestCaseUpsertInput {
    pub case_uuid: Option<String>,
    pub name: String,
    pub description: String,
    pub case_kind: IqCaseKind,
    pub prompt: String,
    pub eval_mode: IqEvalMode,
    pub eval_config_json: String,
    pub max_tokens: u32,
    pub timeout_secs: u16,
    pub temperature: Option<f64>,
    pub enabled: bool,
    pub sort_order: i64,
    #[serde(default)]
    #[specta(optional)]
    pub reference_artifact_html: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub reference_score: Option<u8>,
    #[serde(default)]
    #[specta(optional)]
    pub low_reference_artifact_html: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub low_reference_score: Option<u8>,
    #[serde(default = "default_capture_frame_count")]
    #[specta(optional)]
    pub capture_frame_count: u8,
    #[serde(default)]
    #[specta(optional)]
    pub reset_reference_to_default: bool,
    #[serde(default)]
    #[specta(optional)]
    pub reset_low_reference_to_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqGlobalSettings {
    pub default_judge_provider_uuid: Option<String>,
    pub default_judge_model: Option<String>,
    pub retention_days: u16,
    pub max_artifacts_per_provider: u16,
    pub fingerprint_auto_sync_enabled: bool,
    pub fingerprint_last_sync_check_at: Option<i64>,
    #[serde(default = "default_fingerprint_concurrency")]
    pub fingerprint_concurrency: u8,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqGlobalSettingsInput {
    pub default_judge_provider_uuid: Option<String>,
    pub default_judge_model: Option<String>,
    pub retention_days: u16,
    pub max_artifacts_per_provider: u16,
    #[serde(default = "default_fingerprint_auto_sync_enabled")]
    pub fingerprint_auto_sync_enabled: bool,
    #[serde(default = "default_fingerprint_concurrency")]
    #[specta(optional)]
    pub fingerprint_concurrency: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqConfig {
    pub provider_id: i64,
    pub enabled: bool,
    pub normal_interval_minutes: u16,
    pub abnormal_interval_minutes: u16,
    pub test_model: Option<String>,
    pub fingerprint_expected_target: Option<String>,
    pub fingerprint_min_confidence: u8,
    pub suite_mode: IqSuiteMode,
    pub case_uuids: Vec<String>,
    pub round_robin_cursor: i64,
    pub judge_provider_uuid: Option<String>,
    pub judge_model: Option<String>,
    pub quarantine_enabled: bool,
    pub quarantine_trigger_level: IqQuarantineTriggerLevel,
    pub quarantine_consecutive_failures: u8,
    pub quarantine_max_duration_minutes: u16,
    pub daily_max_runs: u16,
    pub quiet_hours_start: Option<String>,
    pub quiet_hours_end: Option<String>,
    pub reasoning_effort: Option<String>,
    pub client_simulation_mode: IqClientSimulationMode,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqConfigInput {
    pub provider_id: i64,
    pub enabled: bool,
    pub normal_interval_minutes: u16,
    pub abnormal_interval_minutes: u16,
    pub test_model: Option<String>,
    pub fingerprint_expected_target: Option<String>,
    #[serde(default = "default_fingerprint_min_confidence")]
    pub fingerprint_min_confidence: u8,
    pub suite_mode: IqSuiteMode,
    pub case_uuids: Vec<String>,
    pub round_robin_cursor: i64,
    pub judge_provider_uuid: Option<String>,
    pub judge_model: Option<String>,
    pub quarantine_enabled: bool,
    pub quarantine_trigger_level: IqQuarantineTriggerLevel,
    pub quarantine_consecutive_failures: u8,
    pub quarantine_max_duration_minutes: u16,
    pub daily_max_runs: u16,
    pub quiet_hours_start: Option<String>,
    pub quiet_hours_end: Option<String>,
    pub reasoning_effort: Option<String>,
    pub client_simulation_mode: IqClientSimulationMode,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IqClientSimulationMode {
    #[default]
    Standard,
    MatchCli,
}

impl IqClientSimulationMode {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::MatchCli => "match_cli",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqTokenUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub reasoning_tokens: u64,
    pub cache_read_tokens: u64,
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqRunConditions {
    #[serde(default)]
    pub tested_model: Option<String>,
    #[serde(default)]
    pub fingerprint_expected_target: Option<String>,
    #[serde(default)]
    pub fingerprint_min_confidence: Option<u8>,
    #[serde(default)]
    pub case_uuids: Vec<String>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default)]
    pub client_simulation_mode: IqClientSimulationMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqUsageSummary {
    pub today_iq_runs: u64,
    pub today_iq_usage: IqTokenUsage,
    pub today_fingerprint_runs: u64,
    pub today_fingerprint_tokens: u64,
    pub last_7_days_iq_runs: u64,
    pub last_7_days_iq_usage: IqTokenUsage,
    pub last_7_days_fingerprint_runs: u64,
    pub last_7_days_fingerprint_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqCaseResult {
    pub case_uuid: String,
    pub case_name: String,
    pub verdict: IqVerdict,
    pub score: Option<u8>,
    pub reason: String,
    pub response_text: String,
    pub extracted_artifact: Option<String>,
    pub judge_mode: IqJudgeMode,
    #[serde(default)]
    #[specta(optional)]
    pub reasoning_chars: u32,
    #[serde(default)]
    #[specta(optional)]
    pub reasoning_preview: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub finish_reason: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub response_model: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub usage: Option<IqTokenUsage>,
    #[serde(default)]
    #[specta(optional)]
    pub fingerprint: Option<IqCaseFingerprintResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqCaseFingerprintResult {
    pub decision: crate::domain::iq_test::fingerprint::ProviderIqFingerprintDecision,
    pub expected_target: Option<String>,
    pub min_confidence: u8,
    pub matched_expected: Option<bool>,
    pub predicted_model_id: Option<String>,
    pub predicted_model_name: Option<String>,
    pub predicted_family_id: Option<String>,
    pub predicted_family_name: Option<String>,
    pub confidence: Option<f64>,
    pub valid_samples: u8,
    pub total_samples: u8,
    pub bank_version: Option<String>,
    pub top_k: Vec<crate::domain::iq_test::fingerprint::ProviderIqFingerprintCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqRunProgressEvent {
    pub provider_id: i64,
    pub kind: String,
    pub phase: String,
    pub step_index: u16,
    pub step_total: u16,
    pub step_label: String,
    pub started_at_ms: i64,
    pub active_trace_id: Option<String>,
    pub completed_tokens: u64,
    pub done: bool,
    #[serde(default)]
    #[specta(optional)]
    pub trigger_source: Option<IqTriggerSource>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActiveIqRunSnapshot {
    pub provider_id: i64,
    pub provider_name: String,
    pub cli_key: String,
    pub trigger_source: IqTriggerSource,
    pub tested_model: Option<String>,
    pub started_at_ms: i64,
    pub phase: String,
    pub step_index: u16,
    pub step_total: u16,
    pub step_label: String,
    pub active_trace_id: Option<String>,
    pub completed_tokens: u64,
    pub completed_cases: Vec<IqCaseResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GlobalIqRunSummary {
    pub provider_name: String,
    pub cli_key: String,
    pub summary: ProviderIqRunSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GlobalIqArtifactView {
    pub provider_name: String,
    pub cli_key: String,
    pub artifact: ProviderIqArtifactView,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqRunSummary {
    pub id: i64,
    pub provider_id: i64,
    pub trace_id: String,
    pub trigger_source: IqTriggerSource,
    pub started_at_ms: i64,
    pub finished_at_ms: i64,
    pub tested_model: Option<String>,
    pub overall_verdict: IqVerdict,
    pub overall_score: Option<u8>,
    pub summary: String,
    pub has_visual_artifact: bool,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub reasoning_tokens: u64,
    pub cache_read_tokens: u64,
    pub total_tokens: u64,
    pub is_protected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqRunDetail {
    pub summary: ProviderIqRunSummary,
    pub case_results: Vec<IqCaseResult>,
    pub artifacts: Vec<ProviderIqArtifactView>,
    #[serde(default)]
    #[specta(optional)]
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqArtifactView {
    pub id: i64,
    pub run_id: i64,
    pub provider_id: i64,
    pub case_uuid: String,
    pub case_name: String,
    pub created_at_ms: i64,
    pub artifact_kind: IqArtifactKind,
    pub content_text: String,
    pub preview_frame_png_base64: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub preview_sheet_base64: Option<String>,
    pub judge_mode: IqJudgeMode,
    pub judge_verdict: IqVerdict,
    pub judge_score: Option<u8>,
    pub judge_reason: String,
    pub runtime_errors: Vec<String>,
    pub is_protected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqBucket {
    pub start_at_ms: i64,
    pub end_at_ms: i64,
    pub sample_verdict: Option<IqVerdict>,
    pub effective_verdict: IqBucketState,
    pub is_carry_forward: bool,
    pub latest_run_id: Option<i64>,
    pub latest_score: Option<u8>,
    pub latest_summary: Option<String>,
    pub has_visual_artifact: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqTimeline {
    pub provider_id: i64,
    pub hours: u32,
    pub bucket_count: u16,
    pub bucket_minutes: u32,
    pub active_interval_minutes: u16,
    pub is_quarantined: bool,
    pub quarantine_expires_at_unix: Option<i64>,
    pub buckets: Vec<ProviderIqBucket>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InlinePngImage {
    #[serde(default = "default_inline_image_mime_type")]
    #[specta(optional)]
    pub mime_type: String,
    pub base64: String,
}

impl InlinePngImage {
    pub(crate) fn normalized_mime_type(&self) -> &'static str {
        match self.mime_type.trim().to_ascii_lowercase().as_str() {
            "image/jpeg" | "image/jpg" => "image/jpeg",
            _ => "image/png",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqVisualCaptureResult {
    pub ok: bool,
    pub frames: Vec<InlinePngImage>,
    #[serde(default)]
    #[specta(optional)]
    pub contact_sheet: Option<InlinePngImage>,
    #[serde(default)]
    #[specta(optional)]
    pub avg_motion_percent: Option<f64>,
    pub reason: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub runtime_errors: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqVisualCaptureRequestEvent {
    pub job_id: String,
    pub render_url: String,
    pub capture_token: String,
    pub max_frames: u8,
    pub frame_interval_ms: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqTestUpdatedEvent {
    pub provider_id: i64,
    pub run_id: Option<i64>,
    pub overall_verdict: Option<IqVerdict>,
    pub is_quarantined: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum IqTransportProtocol {
    AnthropicMessages,
    OpenAiResponses,
    OpenAiChatCompletions,
    GeminiGenerateContent,
}

#[derive(Debug, Clone)]
pub(crate) struct IqTransportRequest {
    pub provider_id: i64,
    pub source: crate::gateway::GatewayInternalSource,
    pub preassigned_trace_id: Option<String>,
    pub model: String,
    pub prompt: String,
    pub system_prompt: Option<String>,
    pub max_tokens: u32,
    pub timeout_secs: u16,
    pub temperature: Option<f64>,
    pub images: Vec<InlinePngImage>,
    pub reasoning_effort: Option<String>,
    pub client_simulation_mode: IqClientSimulationMode,
}

#[derive(Debug, Clone)]
pub(crate) struct IqTransportResponse {
    pub text: String,
    pub reasoning_chars: u32,
    pub reasoning_preview: Option<String>,
    pub finish_reason: Option<String>,
    pub usage: Option<IqTokenUsage>,
    pub response_model: Option<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct IqTransportError {
    pub message: String,
}
