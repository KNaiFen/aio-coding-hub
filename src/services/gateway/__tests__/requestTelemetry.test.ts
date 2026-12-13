import { describe, expect, it } from "vitest";
import {
  formatHttpVersionLabel,
  formatProxySummary,
  formatStopReasonLabel,
  isTruncatedStopReason,
} from "../../../components/home/requestTelemetryPresentation";
import requestFixture from "../__fixtures__/gatewayEvents/request.json";
import { parseAttemptsJson } from "../attemptsJson";
import { normalizeGatewayRequestEvent } from "../gatewayEvents";
import { createRequestLogSummary } from "../requestLogFixtures";
import {
  buildRequestTimingWaterfall,
  computeDecodeTokensPerSecond,
  computeFailoverOverheadMs,
  computeUploadBytesPerSecond,
  parseRequestTelemetry,
} from "../requestTelemetry";
import { mergeTraceWithRequestLog } from "../traceRequestLogMerge";
import type { TraceSession } from "../traceStore";

describe("request telemetry", () => {
  it("retains valid network, rate limit and response values alongside malformed fields", () => {
    const raw = JSON.stringify({
      v: 1,
      network: {
        http_version: "h2",
        proxy_mode: { mode: "direct" },
        upstream_request_id: "  upstream-1 ",
        cf_ray: "bad\nray",
        upstream_processing_ms: 0,
        ratelimit: { requests_remaining: 0, tokens_remaining: -1, reset_tokens: " 2m " },
      },
      response: { stop_reason: " LENGTH ", chunk_count: 3, tool_call_count: 0, max_chunk_gap_ms: "3000" },
    });
    expect(parseRequestTelemetry(raw)).toEqual({
      v: 1,
      timing: {},
      payload: {},
      network: {
        http_version: "h2",
        upstream_request_id: "upstream-1",
        upstream_processing_ms: 0,
        ratelimit: { requests_remaining: 0, reset_tokens: "2m" },
      },
      response: { stop_reason: "LENGTH", chunk_count: 3 },
    });
    const attempt = { ...requestFixture.attempts[0], upstream_request_id: 42 };
    const event = normalizeGatewayRequestEvent({
      ...requestFixture,
      request_telemetry_json: raw,
      attempts: [attempt],
    });
    expect(event?.status).toBe(200);
    expect(event?.request_telemetry_json).toBe(raw);
    expect(event?.attempts[0]?.upstream_request_id).toBeNull();
    expect(parseAttemptsJson(JSON.stringify([attempt]))?.[0]?.upstream_request_id).toBeNull();
    expect(
      parseAttemptsJson(JSON.stringify([{ ...attempt, upstream_request_id: "upstream-1" }]))?.[0]
        ?.upstream_request_id
    ).toBe("upstream-1");
  });

  it("recognizes documented truncation reasons and formats the known network labels", () => {
    for (const reason of ["MAX_TOKENS", "length", "Max_Output_Tokens"]) {
      expect(isTruncatedStopReason(reason)).toBe(true);
      expect(formatStopReasonLabel(reason)).toBe(`截断 (${reason})`);
    }
    for (const reason of [undefined, "incomplete", "length_limit", "tool_calls"]) {
      expect(isTruncatedStopReason(reason)).toBe(false);
    }
    expect(["h1.0", "h1", "h2", "h3", "future"].map(formatHttpVersionLabel)).toEqual([
      "HTTP/1.0", "HTTP/1.1", "HTTP/2", "HTTP/3", null,
    ]);
    expect(formatProxySummary("explicit", "http://proxy.example")).toBe("显式代理 (http://proxy.example)");
    expect(formatProxySummary("explicit")).toBe("显式代理");
    expect(formatProxySummary("system")).toBe("跟随系统");
    expect(formatProxySummary("direct")).toBe("直连");
  });

  it("ignores malformed data and reads known fields of future versions", () => {
    for (const raw of [null, "", "{", "[]", '{"v":-1}']) {
      expect(parseRequestTelemetry(raw)).toBeNull();
    }
    const future = parseRequestTelemetry(JSON.stringify({
      v: 7,
      timing: { upload_ms: 0, connect_wait_ms: -1, next_field: 12 },
      payload: { image_count: 3, request_wire_bytes: "123", stream: false, request_encoding: "gzip" },
    }));
    expect(future).toEqual({
      v: 7,
      timing: { upload_ms: 0 },
      payload: { image_count: 3, stream: false, request_encoding: "gzip" },
    });
  });

  it("derives upload and decode rates only for meaningful denominators", () => {
    expect(computeUploadBytesPerSecond(2_000_000, 2000)).toBe(1_000_000);
    expect(computeUploadBytesPerSecond(100, 0)).toBeNull();
    expect(computeUploadBytesPerSecond(0, 100)).toBeNull();
    expect(computeDecodeTokensPerSecond(150, 1500, 1)).toBe(100);
    expect(computeDecodeTokensPerSecond(150, 1500, 2)).toBeNull();
    expect(computeDecodeTokensPerSecond(150, 0, 1)).toBeNull();
    expect(computeDecodeTokensPerSecond(0, 1500, 1)).toBeNull();
    expect(computeFailoverOverheadMs({ gateway_prepare_ms: 8, final_attempt_send_offset_ms: 8 })).toBeNull();
    expect(computeFailoverOverheadMs({ gateway_prepare_ms: 8, final_attempt_send_offset_ms: 22 })).toBe(14);
  });

  it("uses the winning send offset to lay out contiguous phases", () => {
    const result = buildRequestTimingWaterfall({
      telemetry: {
        v: 1,
        timing: {
          gateway_prepare_ms: 8,
          final_attempt_send_offset_ms: 20,
          connect_wait_ms: 10,
          upload_ms: 20,
          response_headers_ms: 50,
          first_output_ms: 80,
        },
        payload: {},
      },
      durationMs: 160,
      ttfbMs: 60,
      streamDurationMs: 50,
      streamTimingVersion: 1,
    });
    expect(result.segments.map(({ id, startMs, durationMs }) => [id, startMs, durationMs])).toEqual([
      ["prepare", 0, 8],
      ["failover", 8, 12],
      ["connect", 20, 10],
      ["upload", 30, 20],
      ["headers", 50, 20],
      ["firstByte", 70, 10],
      ["firstOutput", 80, 20],
      ["decode", 100, 50],
      ["finish", 150, 10],
    ]);
  });

  it("omits backwards spans and never invents an upload after replay", () => {
    const { segments } = buildRequestTimingWaterfall({
      telemetry: {
        v: 1,
        timing: { gateway_prepare_ms: 20, final_attempt_send_offset_ms: 20, response_headers_ms: 70 },
        payload: {},
      },
      durationMs: 100,
      ttfbMs: 30,
      streamDurationMs: null,
      streamTimingVersion: 0,
    });
    expect(segments.map(({ id }) => id)).toEqual(["prepare", "finish"]);
    expect(segments[1]?.startMs).toBeGreaterThanOrEqual(segments[0]!.durationMs);
  });

  it("keeps a terminal event when individual telemetry fields are malformed", () => {
    const event = normalizeGatewayRequestEvent({
      ...requestFixture,
      request_telemetry_json: "{broken",
      attempts: [{
        ...requestFixture.attempts[0],
        connect_wait_ms: "10",
        upload_ms: -1,
        response_headers_ms: 20,
      }],
    });
    expect(event?.status).toBe(200);
    expect(event?.request_telemetry_json).toBeNull();
    expect(event?.attempts[0]).toMatchObject({
      connect_wait_ms: null,
      upload_ms: null,
      response_headers_ms: 20,
    });
  });

  it("prefers the terminal DB report and retains the event report for a missing DB value", () => {
    const eventRaw = '{"v":1,"timing":{"upload_ms":5}}';
    const dbRaw = '{"v":1,"timing":{"upload_ms":8}}';
    const summary = normalizeGatewayRequestEvent({ ...requestFixture, request_telemetry_json: eventRaw });
    if (!summary) throw new Error("fixture must be accepted");
    const trace: TraceSession = {
      trace_id: summary.trace_id,
      cli_key: summary.cli_key,
      method: summary.method,
      path: summary.path,
      query: summary.query,
      first_seen_ms: 0,
      last_seen_ms: 1,
      attempts: [],
      summary,
    };
    const row = createRequestLogSummary({ trace_id: summary.trace_id, request_telemetry_json: dbRaw });
    expect(mergeTraceWithRequestLog(trace, row).summary?.request_telemetry_json).toBe(dbRaw);
    expect(mergeTraceWithRequestLog(trace, row, { inProgress: true }).summary?.request_telemetry_json).toBe(eventRaw);
    expect(mergeTraceWithRequestLog(trace, { ...row, request_telemetry_json: null }).summary?.request_telemetry_json).toBe(eventRaw);
  });
});
