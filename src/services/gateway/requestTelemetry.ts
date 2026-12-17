const TIMING_FIELDS = [
  "gateway_prepare_ms",
  "final_attempt_send_offset_ms",
  "connect_wait_ms",
  "upload_ms",
  "response_headers_ms",
  "first_output_ms",
] as const;

const PAYLOAD_COUNTS = [
  "request_wire_bytes",
  "request_decoded_bytes",
  "response_bytes",
  "image_count",
  "image_bytes",
  "message_count",
  "tool_count",
] as const;

type Timing = Partial<Record<(typeof TIMING_FIELDS)[number], number>>;
type RequestEncoding = "identity" | "gzip" | "zstd" | "other";
type Payload = Partial<Record<(typeof PAYLOAD_COUNTS)[number], number>> & {
  request_encoding?: RequestEncoding;
  stream?: boolean;
};

const HTTP_VERSIONS = ["h1.0", "h1", "h2", "h3"] as const;
const PROXY_MODES = ["explicit", "system", "direct"] as const;
type HttpVersion = (typeof HTTP_VERSIONS)[number];
type ProxyMode = (typeof PROXY_MODES)[number];
type RateLimitTelemetry = {
  requests_remaining?: number;
  tokens_remaining?: number;
  retry_after_secs?: number;
  reset_requests?: string;
  reset_tokens?: string;
};
type NetworkTelemetry = {
  http_version?: HttpVersion;
  proxy_mode?: ProxyMode;
  proxy_label?: string;
  auth_mode?: string;
  bridge_type?: string;
  upstream_request_id?: string;
  cf_ray?: string;
  upstream_processing_ms?: number;
  ratelimit?: RateLimitTelemetry;
};
type ResponseTelemetry = {
  stop_reason?: string;
  tool_call_count?: number;
  reasoning_tokens?: number;
  chunk_count?: number;
  max_chunk_gap_ms?: number;
};

export type RequestTelemetry = {
  v: number;
  timing: Timing;
  payload: Payload;
  network?: NetworkTelemetry;
  response?: ResponseTelemetry;
};

export function normalizeTelemetryNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function shortText(value: unknown, limit: number): string | undefined {
  return typeof value === "string" ? value.trim().slice(0, limit) || undefined : undefined;
}

function asciiText(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string" || !/^[ -~]+$/.test(value.trim())) return undefined;
  return shortText(value, limit);
}

export function normalizeUpstreamRequestId(value: unknown): string | null {
  return asciiText(value, 128) ?? null;
}

function parsedNumber(value: unknown): number | undefined {
  return normalizeTelemetryNumber(value) ?? undefined;
}

function presentSection<T extends object>(section: T): T | undefined {
  const entries = Object.entries(section).filter(([, value]) => value !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

function parseNetwork(value: unknown): NetworkTelemetry | undefined {
  const data = asRecord(value);
  if (!data) return undefined;
  const rate = asRecord(data.ratelimit);
  return presentSection({
    http_version: HTTP_VERSIONS.find((version) => version === data.http_version),
    proxy_mode: PROXY_MODES.find((mode) => mode === data.proxy_mode),
    proxy_label: shortText(data.proxy_label, 128),
    auth_mode: shortText(data.auth_mode, 32),
    bridge_type: shortText(data.bridge_type, 64),
    upstream_request_id: normalizeUpstreamRequestId(data.upstream_request_id) ?? undefined,
    cf_ray: asciiText(data.cf_ray, 64),
    upstream_processing_ms: parsedNumber(data.upstream_processing_ms),
    ratelimit: rate
      ? presentSection({
          requests_remaining: parsedNumber(rate.requests_remaining),
          tokens_remaining: parsedNumber(rate.tokens_remaining),
          retry_after_secs: parsedNumber(rate.retry_after_secs),
          reset_requests: asciiText(rate.reset_requests, 32),
          reset_tokens: asciiText(rate.reset_tokens, 32),
        })
      : undefined,
  });
}

function parseResponse(value: unknown): ResponseTelemetry | undefined {
  const data = asRecord(value);
  if (!data) return undefined;
  return presentSection({
    stop_reason: shortText(data.stop_reason, 64),
    tool_call_count: parsedNumber(data.tool_call_count) || undefined,
    reasoning_tokens: parsedNumber(data.reasoning_tokens),
    chunk_count: parsedNumber(data.chunk_count),
    max_chunk_gap_ms: parsedNumber(data.max_chunk_gap_ms),
  });
}

export function parseRequestTelemetry(raw: string | null | undefined): RequestTelemetry | null {
  if (!raw || raw.length > 16_384) return null;
  try {
    const data = asRecord(JSON.parse(raw));
    const v = normalizeTelemetryNumber(data?.v);
    if (v == null || v === 0) return null;
    const timing: Timing = {};
    const payload: Payload = {};
    const rawTiming = asRecord(data?.timing);
    const rawPayload = asRecord(data?.payload);
    for (const key of TIMING_FIELDS) {
      const value = normalizeTelemetryNumber(rawTiming?.[key]);
      if (value != null) timing[key] = value;
    }
    for (const key of PAYLOAD_COUNTS) {
      const value = normalizeTelemetryNumber(rawPayload?.[key]);
      if (value != null) payload[key] = value;
    }
    const encoding = rawPayload?.request_encoding;
    if (encoding === "identity" || encoding === "gzip" || encoding === "zstd" || encoding === "other") {
      payload.request_encoding = encoding;
    }
    if (typeof rawPayload?.stream === "boolean") payload.stream = rawPayload.stream;
    const network = parseNetwork(data?.network);
    const response = parseResponse(data?.response);
    return { v, timing, payload, ...(network && { network }), ...(response && { response }) };
  } catch {
    return null;
  }
}

type Metric = number | null | undefined;

function perSecond(value: Metric, ms: Metric): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0 ||
    ms == null || !Number.isFinite(ms) || ms <= 0) return null;
  const rate = (value / ms) * 1000;
  return Number.isFinite(rate) ? rate : null;
}

export function computeUploadBytesPerSecond(wireBytes: Metric, uploadMs: Metric) {
  return perSecond(wireBytes, uploadMs);
}

export function isLoopbackProxyLabel(label: string | null | undefined): boolean {
  if (!label) return false;
  try {
    const hostname = new URL(label.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return (
      hostname === "localhost" ||
      hostname === "::1" ||
      (/^127(?:\.\d{1,3}){3}$/.test(hostname) &&
        hostname.split(".").every((part) => Number(part) <= 255))
    );
  } catch {
    return false;
  }
}

export function isUploadUnmeasuredOverLoopbackProxy(
  telemetry: RequestTelemetry | null | undefined
): boolean {
  const network = telemetry?.network;
  if (network?.proxy_mode !== "explicit" || !isLoopbackProxyLabel(network.proxy_label)) return false;

  const uploadMs = normalizeTelemetryNumber(telemetry?.timing.upload_ms);
  const wireBytes = normalizeTelemetryNumber(telemetry?.payload.request_wire_bytes);
  if (uploadMs == null || wireBytes == null || wireBytes === 0) return false;

  const rate = computeUploadBytesPerSecond(wireBytes, uploadMs);
  return uploadMs <= 5 || (rate != null && rate > 100 * 1024 * 1024);
}

export function computeDecodeTokensPerSecond(
  outputTokens: Metric,
  upstreamStreamDurationMs: Metric,
  upstreamStreamTimingVersion: Metric
) {
  return upstreamStreamTimingVersion === 1
    ? perSecond(outputTokens, upstreamStreamDurationMs)
    : null;
}

export function computeFailoverOverheadMs(timing: Timing | null | undefined): number | null {
  const prepare = normalizeTelemetryNumber(timing?.gateway_prepare_ms);
  const send = normalizeTelemetryNumber(timing?.final_attempt_send_offset_ms);
  return prepare != null && send != null && send > prepare ? send - prepare : null;
}

const PHASE_LABELS = {
  prepare: "准备",
  failover: "重试与切换",
  connect: "建连等待",
  upload: "请求体上传",
  headers: "上游等待响应头",
  uploadAndHeaders: "上传与等待响应头",
  firstByte: "等待首包",
  firstOutput: "等待真首字",
  decode: "流式吐字",
  finish: "收尾",
};

export type RequestTimingPhaseId = keyof typeof PHASE_LABELS;

export function buildRequestTimingWaterfall(input: {
  telemetry: RequestTelemetry | null;
  durationMs: Metric;
  ttfbMs: Metric;
  streamDurationMs: Metric;
  streamTimingVersion: Metric;
}) {
  const timing = input.telemetry?.timing;
  const uploadUnmeasured = isUploadUnmeasuredOverLoopbackProxy(input.telemetry);
  const totalMs = normalizeTelemetryNumber(input.durationMs);
  const within = (value: Metric, max = totalMs) =>
    value != null && Number.isSafeInteger(value) && value >= 0 && (max == null || value <= max)
      ? value
      : null;
  const prepareMs = within(timing?.gateway_prepare_ms);
  const offset = within(timing?.final_attempt_send_offset_ms);
  const sendMs = offset != null && (prepareMs == null || offset >= prepareMs) ? offset : null;
  const attemptMax = totalMs != null && sendMs != null ? totalMs - sendMs : null;
  const connectMs = within(timing?.connect_wait_ms, attemptMax);
  const uploadMs = within(timing?.upload_ms, attemptMax);
  const headersMs = within(timing?.response_headers_ms, attemptMax);
  const firstByteMs = within(input.ttfbMs, attemptMax);
  const firstOutputMs = within(timing?.first_output_ms, attemptMax);
  const decodeMs = input.streamTimingVersion === 1
    ? within(input.streamDurationMs, attemptMax)
    : null;
  const segments: {
    id: RequestTimingPhaseId;
    label: string;
    startMs: number;
    durationMs: number;
  }[] = [];
  const add = (id: RequestTimingPhaseId, start: Metric, end: Metric) => {
    if (start == null || end == null || end < start || within(end) == null) return;
    if (id === "failover" && end === start) return;
    const previous = segments[segments.length - 1];
    if (previous && previous.startMs + previous.durationMs > start) return;
    segments.push({ id, label: PHASE_LABELS[id], startMs: start, durationMs: end - start });
  };
  if (timing) {
    add("prepare", 0, prepareMs);
    add("failover", prepareMs, sendMs);
    if (sendMs != null) {
      const connectEnd = connectMs == null ? null : sendMs + connectMs;
      const headersEnd = headersMs == null ? null : sendMs + headersMs;
      const uploadEnd = connectEnd == null || uploadMs == null ? null : connectEnd + uploadMs;
      add("connect", sendMs, connectEnd);
      if (uploadUnmeasured && connectEnd != null && headersEnd != null && connectEnd <= headersEnd) {
        add("uploadAndHeaders", connectEnd, headersEnd);
      } else {
        if (headersEnd == null || uploadEnd == null || uploadEnd <= headersEnd) {
          add("upload", connectEnd, uploadEnd);
        }
        add("headers", uploadEnd, headersEnd);
      }
      const firstByte = firstByteMs == null || (headersMs != null && firstByteMs < headersMs)
        ? null
        : sendMs + firstByteMs;
      const firstOutput = firstOutputMs == null ||
        (headersMs != null && firstOutputMs < headersMs) ||
        (firstByteMs != null && firstOutputMs < firstByteMs)
        ? null
        : sendMs + firstOutputMs;
      add("firstByte", headersEnd, firstByte);
      add("firstOutput", firstByte, firstOutput);
      const decodeEnd = firstOutput == null || decodeMs == null ? null : within(firstOutput + decodeMs);
      add("decode", firstOutput, decodeEnd);
      add("finish", decodeEnd ?? firstOutput ?? firstByte ?? headersEnd, totalMs);
    }
  }
  return {
    segments,
    totalMs,
    uploadUnmeasured,
    points: {
      prepareMs,
      sendMs,
      failoverMs: sendMs == null ? null : computeFailoverOverheadMs(timing),
      connectMs,
      uploadMs,
      headersMs,
      firstByteMs,
      firstOutputMs,
      decodeMs,
    },
  };
}
