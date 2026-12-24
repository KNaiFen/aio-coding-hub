//! Usage: Request log DTOs and insertion payloads.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone)]
pub struct RequestLogInsert {
    pub(crate) oauth_cost_source_provider_id: Option<i64>,
    pub trace_id: String,
    pub cli_key: String,
    pub session_id: Option<String>,
    pub method: String,
    pub path: String,
    pub query: Option<String>,
    pub excluded_from_stats: bool,
    pub internal_source: Option<String>,
    pub special_settings_json: Option<String>,
    pub status: Option<i64>,
    pub error_code: Option<String>,
    pub duration_ms: i64,
    pub ttfb_ms: Option<i64>,
    pub visible_ttfb_ms: Option<i64>,
    pub upstream_stream_duration_ms: Option<i64>,
    pub upstream_stream_timing_version: i64,
    pub request_telemetry_json: Option<String>,
    pub final_upstream_attempt_duration_ms: Option<i64>,
    pub final_upstream_attempt_timing_version: i64,
    pub estimated_final_upstream_attempt_duration_ms: Option<i64>,
    pub attempts_json: String,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub cache_read_input_tokens: Option<i64>,
    pub cache_creation_input_tokens: Option<i64>,
    pub cache_creation_5m_input_tokens: Option<i64>,
    pub cache_creation_1h_input_tokens: Option<i64>,
    pub usage_json: Option<String>,
    pub requested_model: Option<String>,
    pub provider_chain_json: Option<String>,
    pub error_details_json: Option<String>,
    pub created_at_ms: i64,
    pub last_activity_ms: Option<i64>,
    pub activity_details_json: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RequestLogRouteHop {
    pub provider_id: i64,
    pub provider_name: String,
    pub ok: bool,
    pub attempts: i64,
    /// 该 provider 是否被跳过（熔断/限流等，请求未实际发送）
    #[serde(default, skip_serializing_if = "is_false")]
    pub skipped: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

fn is_false(v: &bool) -> bool {
    !v
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RequestLogSummary {
    pub id: i64,
    pub trace_id: String,
    pub cli_key: String,
    pub session_id: Option<String>,
    pub method: String,
    pub path: String,
    pub excluded_from_stats: bool,
    pub internal_source: Option<String>,
    pub special_settings_json: Option<String>,
    pub requested_model: Option<String>,
    pub status: Option<i64>,
    pub error_code: Option<String>,
    // Persisted row never resolved (no status, no error): the request was cut
    // off by a crash/stop before reconciliation. Owned here so the frontend
    // does not re-derive the predicate.
    pub is_interrupted: bool,
    pub duration_ms: i64,
    pub ttfb_ms: Option<i64>,
    pub visible_ttfb_ms: Option<i64>,
    pub upstream_stream_duration_ms: Option<i64>,
    pub upstream_stream_timing_version: i64,
    pub request_telemetry_json: Option<String>,
    pub final_upstream_attempt_duration_ms: Option<i64>,
    pub final_upstream_attempt_timing_version: i64,
    pub estimated_final_upstream_attempt_duration_ms: Option<i64>,
    pub attempt_count: i64,
    pub has_failover: bool,
    pub start_provider_id: i64,
    pub start_provider_name: String,
    pub final_provider_id: i64,
    pub final_provider_name: String,
    pub final_provider_source_id: Option<i64>,
    pub final_provider_source_name: Option<String>,
    pub route: Vec<RequestLogRouteHop>,
    pub session_reuse: bool,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub cache_read_input_tokens: Option<i64>,
    pub cache_creation_input_tokens: Option<i64>,
    pub cache_creation_5m_input_tokens: Option<i64>,
    pub cache_creation_1h_input_tokens: Option<i64>,
    // Computed by the backend via domain::usage_stats::effective_input_tokens_display
    // (single source of truth shared with the usage aggregates). None = usage
    // unknown (no input_tokens recorded), rendered as "—" by the frontend.
    pub effective_input_tokens: Option<i64>,
    pub cost_usd: Option<f64>,
    pub provider_chain_json: Option<String>,
    pub error_details_json: Option<String>,
    pub cost_multiplier: f64,
    pub created_at_ms: i64,
    pub last_activity_ms: Option<i64>,
    pub activity_details_json: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestLogPageFilters {
    pub cli_key: Option<String>,
    pub status: Option<RequestLogStatusFilter>,
    pub error_code_contains: Option<String>,
    pub method_path_contains: Option<String>,
    #[serde(default)]
    pub error_scope: RequestLogErrorScope,
    pub created_at_ms_from: Option<i64>,
    pub created_at_ms_to: Option<i64>,
    #[serde(default)]
    pub has_images: bool,
    #[serde(default)]
    pub min_upload_ms: Option<i64>,
    #[serde(default)]
    pub min_ttfb_ms: Option<i64>,
    #[serde(default)]
    pub truncated_only: bool,
    #[serde(default)]
    pub exclude_internal_probes: bool,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum RequestLogErrorScope {
    #[default]
    All,
    AllErrors,
    StreamInternalError,
}

#[derive(Debug, Clone, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestLogStatusFilter {
    pub op: RequestLogStatusFilterOp,
    pub value: i64,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum RequestLogStatusFilterOp {
    Eq,
    Neq,
    Gte,
    Lte,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RequestLogPage {
    pub items: Vec<RequestLogSummary>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RequestLogSnapshotPage {
    pub items: Vec<RequestLogSummary>,
    pub snapshot_id: String,
    pub total_count: i64,
    pub total_pages: i64,
    pub page: i64,
    pub page_size: i64,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RequestLogDetail {
    pub id: i64,
    pub trace_id: String,
    pub cli_key: String,
    pub session_id: Option<String>,
    pub method: String,
    pub path: String,
    pub query: Option<String>,
    pub excluded_from_stats: bool,
    pub internal_source: Option<String>,
    pub special_settings_json: Option<String>,
    pub status: Option<i64>,
    pub error_code: Option<String>,
    // See RequestLogSummary::is_interrupted.
    pub is_interrupted: bool,
    pub duration_ms: i64,
    pub ttfb_ms: Option<i64>,
    pub visible_ttfb_ms: Option<i64>,
    pub upstream_stream_duration_ms: Option<i64>,
    pub upstream_stream_timing_version: i64,
    pub request_telemetry_json: Option<String>,
    pub final_upstream_attempt_duration_ms: Option<i64>,
    pub final_upstream_attempt_timing_version: i64,
    pub estimated_final_upstream_attempt_duration_ms: Option<i64>,
    pub attempts_json: String,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub cache_read_input_tokens: Option<i64>,
    pub cache_creation_input_tokens: Option<i64>,
    pub cache_creation_5m_input_tokens: Option<i64>,
    pub cache_creation_1h_input_tokens: Option<i64>,
    // See RequestLogSummary::effective_input_tokens.
    pub effective_input_tokens: Option<i64>,
    pub usage_json: Option<String>,
    pub requested_model: Option<String>,
    pub final_provider_id: i64,
    pub final_provider_name: String,
    pub final_provider_source_id: Option<i64>,
    pub final_provider_source_name: Option<String>,
    pub cost_usd: Option<f64>,
    pub provider_chain_json: Option<String>,
    pub error_details_json: Option<String>,
    pub cost_multiplier: f64,
    pub created_at_ms: i64,
    pub last_activity_ms: Option<i64>,
    pub activity_details_json: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct SessionStatsAggregate {
    pub request_count: i64,
    pub total_input_tokens: i64,
    pub total_output_tokens: i64,
    pub total_cost_usd_femto: f64,
    pub total_duration_ms: i64,
}

#[cfg(test)]
mod tests {
    use super::{
        RequestLogErrorScope, RequestLogPage, RequestLogPageFilters, RequestLogSnapshotPage,
        RequestLogStatusFilter, RequestLogStatusFilterOp,
    };

    #[test]
    fn request_log_page_types_use_camel_case_fields_and_typed_status_ops() {
        let filters = RequestLogPageFilters {
            cli_key: Some("codex".to_string()),
            status: Some(RequestLogStatusFilter {
                op: RequestLogStatusFilterOp::Gte,
                value: 500,
            }),
            error_code_contains: Some("timeout".to_string()),
            method_path_contains: Some("post /responses".to_string()),
            error_scope: RequestLogErrorScope::AllErrors,
            created_at_ms_from: Some(1_700_000_000_000),
            created_at_ms_to: Some(1_700_000_060_000),
            has_images: true,
            min_upload_ms: Some(1_000),
            min_ttfb_ms: Some(3_000),
            truncated_only: true,
            exclude_internal_probes: true,
        };

        assert_eq!(
            serde_json::to_value(filters).unwrap(),
            serde_json::json!({
                "cliKey": "codex",
                "status": {"op": "gte", "value": 500},
                "errorCodeContains": "timeout",
                "methodPathContains": "post /responses",
                "errorScope": "all_errors",
                "createdAtMsFrom": 1700000000000_i64,
                "createdAtMsTo": 1700000060000_i64,
                "hasImages": true,
                "minUploadMs": 1000,
                "minTtfbMs": 3000,
                "truncatedOnly": true,
                "excludeInternalProbes": true
            })
        );
        assert_eq!(
            serde_json::to_value(RequestLogPage {
                items: Vec::new(),
                next_cursor: Some("cursor".to_string()),
            })
            .unwrap(),
            serde_json::json!({"items": [], "nextCursor": "cursor"})
        );
        assert_eq!(
            serde_json::to_value(RequestLogSnapshotPage {
                items: Vec::new(),
                snapshot_id: "snapshot".to_string(),
                total_count: 3,
                total_pages: 2,
                page: 1,
                page_size: 2,
                expires_at_ms: 1_700_000_600_000,
            })
            .unwrap(),
            serde_json::json!({
                "items": [],
                "snapshotId": "snapshot",
                "totalCount": 3,
                "totalPages": 2,
                "page": 1,
                "pageSize": 2,
                "expiresAtMs": 1700000600000_i64
            })
        );
    }
}
