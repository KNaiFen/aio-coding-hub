use crate::gateway::events::GatewayAttemptEvent;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ActiveRequestStart {
    pub(crate) trace_id: String,
    pub(crate) cli_key: String,
    pub(crate) method: String,
    pub(crate) path: String,
    pub(crate) query: Option<String>,
    pub(crate) session_id: Option<String>,
    pub(crate) requested_model: Option<String>,
    pub(crate) special_settings_json: Option<String>,
    pub(crate) internal_source: Option<String>,
    pub(crate) created_at_ms: i64,
}

#[derive(Debug, Clone, Copy, Serialize, specta::Type, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ActiveRequestLivePhase {
    Preparing,
    Uploading,
    WaitingFirstByte,
    Streaming,
}

#[derive(Debug, Clone, Serialize, specta::Type, PartialEq, Eq)]
pub(crate) struct ActiveRequestSnapshotItem {
    pub trace_id: String,
    pub cli_key: String,
    pub method: String,
    pub path: String,
    pub query: Option<String>,
    pub session_id: Option<String>,
    pub requested_model: Option<String>,
    pub special_settings_json: Option<String>,
    pub internal_source: Option<String>,
    pub created_at_ms: i64,
    pub last_activity_ms: i64,
    pub current_attempt: Option<GatewayAttemptEvent>,
    pub live_phase: Option<ActiveRequestLivePhase>,
    pub upload_sent_bytes: Option<u64>,
    pub upload_total_bytes: Option<u64>,
    pub stream_chunks: Option<u64>,
    pub stream_received_bytes: Option<u64>,
    pub live_output_tokens: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ActiveRequestFinishReason {
    Completed,
    Failed,
    ClientAborted,
    GatewayStopped,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ActiveRequestEntry {
    start: ActiveRequestStart,
    last_activity_ms: i64,
    current_attempt: Option<GatewayAttemptEvent>,
    live_phase: Option<ActiveRequestLivePhase>,
    upload_sent_bytes: Option<u64>,
    upload_total_bytes: Option<u64>,
    stream_chunks: Option<u64>,
    stream_received_bytes: Option<u64>,
    live_output_tokens: Option<u64>,
    phase_attempt_index: u32,
}

#[derive(Debug, Default)]
pub(crate) struct ActiveRequestRegistry {
    entries: RwLock<HashMap<String, ActiveRequestEntry>>,
}

impl ActiveRequestRegistry {
    pub(crate) fn register(&self, start: ActiveRequestStart) {
        let last_activity_ms = start.created_at_ms.max(0);
        if let Ok(mut entries) = self.entries.write() {
            entries.insert(
                start.trace_id.clone(),
                ActiveRequestEntry {
                    start,
                    last_activity_ms,
                    current_attempt: None,
                    live_phase: Some(ActiveRequestLivePhase::Preparing),
                    upload_sent_bytes: None,
                    upload_total_bytes: None,
                    stream_chunks: None,
                    stream_received_bytes: None,
                    live_output_tokens: None,
                    phase_attempt_index: 0,
                },
            );
        }
    }

    pub(crate) fn touch(&self, trace_id: &str, last_activity_ms: i64) {
        if let Ok(mut entries) = self.entries.write() {
            if let Some(entry) = entries.get_mut(trace_id) {
                entry.last_activity_ms = entry.last_activity_ms.max(last_activity_ms.max(0));
            }
        }
    }

    pub(crate) fn record_attempt_start(&self, attempt: GatewayAttemptEvent, last_activity_ms: i64) {
        if let Ok(mut entries) = self.entries.write() {
            let Some(entry) = entries.get_mut(&attempt.trace_id) else {
                return;
            };
            if entry
                .current_attempt
                .as_ref()
                .is_some_and(|current| current.attempt_index > attempt.attempt_index)
            {
                return;
            }
            if attempt.attempt_index > entry.phase_attempt_index {
                entry.phase_attempt_index = attempt.attempt_index;
                entry.live_phase = Some(ActiveRequestLivePhase::Preparing);
                entry.upload_sent_bytes = None;
                entry.upload_total_bytes = None;
                entry.stream_chunks = None;
                entry.stream_received_bytes = None;
                entry.live_output_tokens = None;
            }
            entry.last_activity_ms = entry.last_activity_ms.max(last_activity_ms.max(0));
            entry.current_attempt = Some(attempt);
        }
    }

    pub(crate) fn update_phase(
        &self,
        trace_id: &str,
        attempt_index: u32,
        phase: ActiveRequestLivePhase,
        upload_sent_bytes: Option<u64>,
        upload_total_bytes: Option<u64>,
        last_activity_ms: i64,
    ) {
        if let Ok(mut entries) = self.entries.write() {
            if let Some(entry) = entries.get_mut(trace_id) {
                // An early upstream response can race with outstanding upload polls.
                if (attempt_index, Some(phase)) >= (entry.phase_attempt_index, entry.live_phase) {
                    entry.phase_attempt_index = attempt_index;
                    entry.live_phase = Some(phase);
                    entry.upload_sent_bytes = upload_sent_bytes;
                    entry.upload_total_bytes = upload_total_bytes;
                    entry.last_activity_ms = entry.last_activity_ms.max(last_activity_ms);
                }
            }
        }
    }

    pub(crate) fn update_stream_progress(
        &self,
        trace_id: &str,
        attempt_index: u32,
        stream_chunks: u64,
        stream_received_bytes: u64,
        live_output_tokens: Option<u64>,
        last_activity_ms: i64,
    ) {
        if let Ok(mut entries) = self.entries.write() {
            if let Some(entry) = entries.get_mut(trace_id) {
                if attempt_index >= entry.phase_attempt_index {
                    entry.phase_attempt_index = attempt_index;
                    entry.live_phase = Some(ActiveRequestLivePhase::Streaming);
                    entry.upload_sent_bytes = None;
                    entry.upload_total_bytes = None;
                    entry.stream_chunks = Some(stream_chunks);
                    entry.stream_received_bytes = Some(stream_received_bytes);
                    entry.live_output_tokens = live_output_tokens;
                    entry.last_activity_ms = entry.last_activity_ms.max(last_activity_ms);
                }
            }
        }
    }

    pub(crate) fn finish(
        &self,
        trace_id: &str,
        _reason: ActiveRequestFinishReason,
    ) -> Option<ActiveRequestSnapshotItem> {
        self.entries
            .write()
            .ok()
            .and_then(|mut entries| entries.remove(trace_id))
            .map(ActiveRequestEntry::into_snapshot)
    }

    pub(crate) fn finish_all(
        &self,
        _reason: ActiveRequestFinishReason,
    ) -> Vec<ActiveRequestSnapshotItem> {
        let Ok(mut entries) = self.entries.write() else {
            return Vec::new();
        };
        let mut rows: Vec<_> = entries
            .drain()
            .map(|(_, entry)| entry.into_snapshot())
            .collect();
        sort_snapshot_items(&mut rows);
        rows
    }

    pub(crate) fn snapshot(&self) -> Vec<ActiveRequestSnapshotItem> {
        let Ok(entries) = self.entries.read() else {
            return Vec::new();
        };
        let mut rows: Vec<_> = entries
            .values()
            .cloned()
            .map(ActiveRequestEntry::into_snapshot)
            .collect();
        sort_snapshot_items(&mut rows);
        rows
    }
}

impl ActiveRequestEntry {
    fn into_snapshot(self) -> ActiveRequestSnapshotItem {
        ActiveRequestSnapshotItem {
            trace_id: self.start.trace_id,
            cli_key: self.start.cli_key,
            method: self.start.method,
            path: self.start.path,
            query: self.start.query,
            session_id: self.start.session_id,
            requested_model: self.start.requested_model,
            special_settings_json: self.start.special_settings_json,
            internal_source: self.start.internal_source,
            created_at_ms: self.start.created_at_ms,
            last_activity_ms: self.last_activity_ms,
            current_attempt: self.current_attempt,
            live_phase: self.live_phase,
            upload_sent_bytes: self.upload_sent_bytes,
            upload_total_bytes: self.upload_total_bytes,
            stream_chunks: self.stream_chunks,
            stream_received_bytes: self.stream_received_bytes,
            live_output_tokens: self.live_output_tokens,
        }
    }
}

pub(crate) struct LiveUploadReporter {
    pub(crate) trace_id: String,
    pub(crate) attempt_index: u32,
    pub(crate) active_requests: Arc<ActiveRequestRegistry>,
}

impl LiveUploadReporter {
    pub(crate) fn report(
        &self,
        phase: ActiveRequestLivePhase,
        sent: Option<u64>,
        total: Option<u64>,
    ) {
        self.active_requests.update_phase(
            &self.trace_id,
            self.attempt_index,
            phase,
            sent,
            total,
            crate::shared::time::now_unix_millis(),
        );
    }
}

fn sort_snapshot_items(rows: &mut [ActiveRequestSnapshotItem]) {
    rows.sort_by(|a, b| {
        b.created_at_ms
            .cmp(&a.created_at_ms)
            .then_with(|| b.trace_id.cmp(&a.trace_id))
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gateway::events::GatewayAttemptEvent;

    fn active_request_start(trace_id: &str) -> ActiveRequestStart {
        ActiveRequestStart {
            trace_id: trace_id.to_string(),
            cli_key: "claude".to_string(),
            method: "POST".to_string(),
            path: "/v1/messages".to_string(),
            query: None,
            session_id: None,
            requested_model: Some("claude-sonnet-4".to_string()),
            special_settings_json: None,
            internal_source: None,
            created_at_ms: 1_000,
        }
    }

    fn gateway_attempt(
        trace_id: &str,
        attempt_index: u32,
        provider_name: &str,
    ) -> GatewayAttemptEvent {
        GatewayAttemptEvent {
            trace_id: trace_id.to_string(),
            cli_key: "claude".to_string(),
            session_id: None,
            method: "POST".to_string(),
            path: "/v1/messages".to_string(),
            query: None,
            requested_model: Some("claude-sonnet-4".to_string()),
            requested_upstream_model: None,
            special_settings_json: None,
            attempt_index,
            provider_id: i64::from(attempt_index),
            session_reuse: None,
            provider_name: provider_name.to_string(),
            base_url: "https://provider.example".to_string(),
            outcome: "started".to_string(),
            status: None,
            attempt_started_ms: u128::from(attempt_index) * 100,
            attempt_duration_ms: 0,
            circuit_state_before: Some("CLOSED"),
            circuit_state_after: None,
            circuit_failure_count: Some(0),
            circuit_failure_threshold: Some(3),
            claude_model_mapping: None,
        }
    }

    #[test]
    fn registry_register_touch_finish_lifecycle() {
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start("trace-active"));

        assert_eq!(registry.snapshot().len(), 1);
        registry.touch("trace-active", 2_000);
        assert_eq!(registry.snapshot()[0].last_activity_ms, 2_000);

        assert!(registry
            .finish("trace-active", ActiveRequestFinishReason::Completed)
            .is_some());
        assert!(registry.snapshot().is_empty());
    }

    #[test]
    fn registry_finish_is_idempotent() {
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start("trace-once"));

        assert!(registry
            .finish("trace-once", ActiveRequestFinishReason::Completed)
            .is_some());
        assert!(registry
            .finish("trace-once", ActiveRequestFinishReason::Completed)
            .is_none());
    }

    #[test]
    fn registry_finish_all_clears_entries() {
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start("trace-a"));
        registry.register(active_request_start("trace-b"));
        registry.record_attempt_start(gateway_attempt("trace-a", 1, "Provider A"), 1_100);

        let removed = registry.finish_all(ActiveRequestFinishReason::GatewayStopped);

        assert_eq!(removed.len(), 2);
        assert!(removed.iter().any(|row| row.current_attempt.is_some()));
        assert!(registry.snapshot().is_empty());
    }

    #[test]
    fn registry_snapshot_replays_latest_attempt() {
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start("trace-progress"));
        let attempt = gateway_attempt("trace-progress", 1, "Provider A");

        registry.record_attempt_start(attempt.clone(), 1_100);

        let snapshot = registry.snapshot();
        assert_eq!(snapshot[0].current_attempt, Some(attempt));
        assert_eq!(snapshot[0].last_activity_ms, 1_100);
    }

    #[test]
    fn registry_snapshot_preserves_special_settings_json_exactly() {
        let registry = ActiveRequestRegistry::default();
        let mut start = active_request_start("trace-settings");
        let settings = r#"[{"type":"codex_context_compaction","mode":"remote"}]"#.to_string();
        start.special_settings_json = Some(settings.clone());

        registry.register(start);

        let snapshot = registry.snapshot();
        assert_eq!(
            snapshot[0].special_settings_json.as_deref(),
            Some(settings.as_str())
        );
        let finished = registry
            .finish("trace-settings", ActiveRequestFinishReason::Completed)
            .expect("active request should finish");
        assert_eq!(
            finished.special_settings_json.as_deref(),
            Some(settings.as_str())
        );
    }

    #[test]
    fn registry_older_attempt_does_not_replace_newer_progress() {
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start("trace-monotonic"));
        let newer = gateway_attempt("trace-monotonic", 2, "Provider B");

        registry.record_attempt_start(newer.clone(), 1_200);
        registry.record_attempt_start(gateway_attempt("trace-monotonic", 1, "Provider A"), 1_300);

        let snapshot = registry.snapshot();
        assert_eq!(snapshot[0].current_attempt, Some(newer));
        assert_eq!(snapshot[0].last_activity_ms, 1_200);
    }

    #[test]
    fn registry_resets_stream_progress_on_new_attempt_and_ignores_stale_updates() {
        use ActiveRequestLivePhase::*;

        let trace = "trace-phases";
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start(trace));
        assert_eq!(registry.snapshot()[0].live_phase, Some(Preparing));

        registry.record_attempt_start(gateway_attempt(trace, 1, "Provider A"), 1_100);
        registry.update_phase(trace, 1, Uploading, Some(32), Some(64), 1_200);
        assert_eq!(registry.snapshot()[0].upload_sent_bytes, Some(32));
        registry.update_stream_progress(trace, 1, 3, 128, Some(7), 1_250);
        let streaming = &registry.snapshot()[0];
        assert_eq!(streaming.live_phase, Some(Streaming));
        assert_eq!(streaming.stream_chunks, Some(3));
        assert_eq!(streaming.stream_received_bytes, Some(128));
        assert_eq!(streaming.live_output_tokens, Some(7));

        registry.record_attempt_start(gateway_attempt(trace, 2, "Provider A"), 1_300);
        registry.update_phase(trace, 1, Streaming, None, None, 1_400);
        let reset = &registry.snapshot()[0];
        assert_eq!(reset.live_phase, Some(Preparing));
        assert_eq!(reset.upload_sent_bytes, None);
        assert_eq!(reset.upload_total_bytes, None);
        assert_eq!(reset.stream_chunks, None);
        assert_eq!(reset.stream_received_bytes, None);
        assert_eq!(reset.live_output_tokens, None);
        assert_eq!(reset.last_activity_ms, 1_300);

        registry.update_phase(trace, 2, WaitingFirstByte, None, None, 1_100);
        registry.update_phase(trace, 2, Uploading, Some(32), Some(64), 1_400);
        let waiting = &registry.snapshot()[0];
        assert_eq!(waiting.live_phase, Some(WaitingFirstByte));
        assert_eq!(waiting.upload_sent_bytes, None);
        assert_eq!(waiting.last_activity_ms, 1_300);

        registry.update_stream_progress(trace, 2, 1, 42, Some(2), 1_350);
        registry.update_stream_progress(trace, 1, 4, 180, Some(9), 1_400);
        let streamed = &registry.snapshot()[0];
        assert_eq!(streamed.live_phase, Some(Streaming));
        assert_eq!(streamed.stream_chunks, Some(1));
        assert_eq!(streamed.stream_received_bytes, Some(42));
        assert_eq!(streamed.live_output_tokens, Some(2));
        assert_eq!(streamed.last_activity_ms, 1_350);
    }

    #[test]
    fn registry_same_attempt_index_refreshes_progress() {
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start("trace-refresh"));
        registry.record_attempt_start(
            gateway_attempt("trace-refresh", 1, "Provider Before"),
            1_100,
        );
        let refreshed = gateway_attempt("trace-refresh", 1, "Provider After");

        registry.record_attempt_start(refreshed.clone(), 1_200);

        let snapshot = registry.snapshot();
        assert_eq!(snapshot[0].current_attempt, Some(refreshed));
        assert_eq!(snapshot[0].last_activity_ms, 1_200);
    }

    #[test]
    fn registry_finish_clears_attempt_progress() {
        let registry = ActiveRequestRegistry::default();
        registry.register(active_request_start("trace-finished"));
        let attempt = gateway_attempt("trace-finished", 1, "Provider A");
        registry.record_attempt_start(attempt.clone(), 1_100);

        let finished = registry
            .finish("trace-finished", ActiveRequestFinishReason::Completed)
            .expect("active request should be removed");

        assert_eq!(finished.current_attempt, Some(attempt));
        assert!(registry.snapshot().is_empty());
    }
}
