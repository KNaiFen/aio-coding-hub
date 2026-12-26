//! Usage: Gateway stream adapters (gunzip, relays, usage/timing tees).

mod types;
pub(super) use types::{StreamActivityTracker, StreamFinalizeCtx, UpstreamOutputTiming};

mod finalize;
mod first_output;
pub(super) use first_output::{has_codex_first_output, FirstOutputDeadline};
mod request_end;

mod relay;
pub(super) use relay::{FirstChunkStream, RelayBodyStream};

mod gunzip;
pub(super) use gunzip::GunzipStream;

mod codex_responses_overload_rewrite;
pub(super) use codex_responses_overload_rewrite::{
    extract_requested_max_output_tokens, CodexResponsesOverloadErrorRewriter,
    CodexResponsesStreamRewriteConfig, PrematureMaxOutputTokensObserver,
};

mod usage_tee;
pub(super) use usage_tee::{
    spawn_upstream_body_timing_stream, spawn_upstream_output_timing_stream,
    spawn_usage_sse_relay_body, UpstreamModelObserverStream, UsageBodyBufferTeeStream,
    UsageSseTeeStream,
};

mod timing;
pub(super) use timing::TimingOnlyTeeStream;
