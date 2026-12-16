import type { RequestLogSummary } from "../../services/gateway/requestLogs";
import {
  buildRequestTimingWaterfall,
  computeDecodeTokensPerSecond,
  computeUploadBytesPerSecond,
  parseRequestTelemetry,
} from "../../services/gateway/requestTelemetry";
import { formatBytes, formatDurationMs } from "../../utils/formatters";
import { computeCacheHitRate } from "../../utils/cacheRateMetrics";

export const STREAM_PAUSE_THRESHOLD_MS = 3_000;

export function isTruncatedStopReason(stopReason: string | null | undefined): boolean {
  return ["max_tokens", "length", "max_output_tokens"].includes(stopReason?.toLowerCase() ?? "");
}

export function formatStopReasonLabel(stopReason: string | null | undefined): string | null {
  if (!stopReason) return null;
  switch (stopReason.toLowerCase()) {
    case "stop":
    case "end_turn":
    case "completed":
      return "正常结束";
    case "tool_calls":
    case "tool_use":
      return "调用工具";
    default:
      return isTruncatedStopReason(stopReason) ? `截断 (${stopReason})` : stopReason;
  }
}

export function formatHttpVersionLabel(version: string | null | undefined): string | null {
  switch (version) {
    case "h1.0": return "HTTP/1.0";
    case "h1": return "HTTP/1.1";
    case "h2": return "HTTP/2";
    case "h3": return "HTTP/3";
    default: return null;
  }
}

export function formatProxySummary(
  mode: string | null | undefined,
  label?: string | null
): string | null {
  switch (mode) {
    case "explicit": return label ? `显式代理 (${label})` : "显式代理";
    case "system": return "跟随系统";
    case "direct": return "直连";
    default: return null;
  }
}

export function buildRequestTelemetryPresentation(log: Pick<
  RequestLogSummary,
  | "request_telemetry_json"
  | "duration_ms"
  | "ttfb_ms"
  | "upstream_stream_duration_ms"
  | "upstream_stream_timing_version"
  | "output_tokens"
  | "effective_input_tokens"
  | "cache_creation_input_tokens"
  | "cache_read_input_tokens"
>) {
  const telemetry = parseRequestTelemetry(log.request_telemetry_json);
  const cacheHitRate = computeCacheHitRate(
    log.effective_input_tokens,
    log.cache_creation_input_tokens,
    log.cache_read_input_tokens
  );
  const payload = telemetry?.payload;
  const waterfall = buildRequestTimingWaterfall({
    telemetry,
    durationMs: log.duration_ms,
    ttfbMs: log.ttfb_ms,
    streamDurationMs: log.upstream_stream_duration_ms,
    streamTimingVersion: log.upstream_stream_timing_version,
  });
  const { uploadUnmeasured } = waterfall;
  const { uploadMs } = waterfall.points;
  const uploadRate = uploadUnmeasured
    ? null
    : computeUploadBytesPerSecond(payload?.request_wire_bytes, uploadMs);
  const decodeRate = computeDecodeTokensPerSecond(
    log.output_tokens,
    log.upstream_stream_duration_ms,
    log.upstream_stream_timing_version
  );
  return {
    telemetry,
    cacheHitRate: Number.isFinite(cacheHitRate) ? cacheHitRate : null,
    payload,
    waterfall,
    uploadUnmeasured,
    uploadText: uploadUnmeasured
      ? "未单独测得（回环代理）"
      : uploadMs == null
        ? null
        : `${formatDurationMs(uploadMs)}${uploadRate == null ? "" : ` (${formatBytes(uploadRate)}/s)`}`,
    decodeRate,
  };
}
