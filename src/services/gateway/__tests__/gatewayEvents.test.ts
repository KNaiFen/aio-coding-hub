import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { gatewayEventNames } from "../../../constants/gatewayEvents";
import { clearTauriEventListeners, tauriListen, tauriUnlisten } from "../../../test/mocks/tauri";
import { setTauriRuntime } from "../../../test/utils/tauriRuntime";
import { MAX_ATTEMPTS_PER_TRACE } from "../traceLimits";

describe("services/gateway/gatewayEvents", () => {
  it("cleans up successful listeners when one subscription fails", async () => {
    setTauriRuntime();
    vi.resetModules();
    clearTauriEventListeners();

    const unlistenFns = Array.from({ length: 4 }, () => vi.fn());
    vi.mocked(tauriListen)
      .mockResolvedValueOnce(unlistenFns[0])
      .mockResolvedValueOnce(unlistenFns[1])
      .mockRejectedValueOnce(new Error("listen boom"))
      .mockResolvedValueOnce(unlistenFns[2])
      .mockResolvedValueOnce(unlistenFns[3]);

    const { listenGatewayEvents } = await import("../gatewayEvents");

    await expect(listenGatewayEvents()).rejects.toThrow("listen boom");

    expect(tauriListen).toHaveBeenCalledTimes(5);
    unlistenFns.forEach((fn) => expect(fn).toHaveBeenCalledTimes(1));
  });

  it("bounds non-transition circuit dedup without clearing hot entries", async () => {
    vi.resetModules();
    const { shouldLogCircuitNonTransition } = await import("../gatewayEvents");

    const dedup = new Map<string, number>();
    expect(shouldLogCircuitNonTransition(dedup, "same", 0)).toBe(true);
    expect(shouldLogCircuitNonTransition(dedup, "same", 100)).toBe(false);
    expect(shouldLogCircuitNonTransition(dedup, "same", 3000)).toBe(true);

    const withExpired = new Map<string, number>([
      ["old", 0],
      ["fresh", 9500],
    ]);
    expect(shouldLogCircuitNonTransition(withExpired, "next", 10_000)).toBe(true);
    expect(withExpired.has("old")).toBe(false);
    expect(withExpired.has("fresh")).toBe(true);
    expect(withExpired.has("next")).toBe(true);

    const full = new Map<string, number>();
    for (let index = 0; index < 500; index += 1) {
      full.set(`key-${index}`, 10_000 + index);
    }

    expect(shouldLogCircuitNonTransition(full, "key-new", 11_000)).toBe(true);

    expect(full.size).toBe(500);
    expect(full.has("key-0")).toBe(false);
    expect(full.has("key-1")).toBe(true);
    expect(full.has("key-new")).toBe(true);
  });

  it("registers listeners and handles payload branches", async () => {
    setTauriRuntime();
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const { setConsoleLogMinLevel } = await import("../../consoleLog");
    setConsoleLogMinLevel("debug");

    vi.mocked(tauriListen).mockResolvedValue(tauriUnlisten);

    const { listenGatewayEvents } = await import("../gatewayEvents");
    const unlisten = await listenGatewayEvents();

    expect(tauriListen).toHaveBeenCalledTimes(5);

    const handlerFor = (eventName: string) =>
      vi.mocked(tauriListen).mock.calls.find((call) => call[0] === eventName)?.[1];

    const requestStart = handlerFor(gatewayEventNames.requestStart);
    requestStart?.({ payload: null } as any);
    requestStart?.({
      payload: {
        trace_id: "t1",
        cli_key: "claude",
        method: "GET",
        path: "/v1/test",
        query: null,
        requested_model: "claude-3",
        ts: 0,
      },
    } as any);

    const attempt = handlerFor(gatewayEventNames.attempt);
    attempt?.({ payload: null } as any);
    attempt?.({
      payload: {
        trace_id: "t1",
        cli_key: "claude",
        method: "GET",
        path: "/v1/test",
        query: null,
        attempt_index: 1,
        provider_id: 1,
        provider_name: "P1",
        base_url: "https://p1",
        outcome: "started",
        status: null,
        attempt_started_ms: 0,
        attempt_duration_ms: 0,
      },
    } as any);
    attempt?.({
      payload: {
        trace_id: "t1",
        cli_key: "claude",
        method: "GET",
        path: "/v1/test",
        query: null,
        attempt_index: 1,
        provider_id: 1,
        provider_name: "P1",
        base_url: "https://p1",
        outcome: "failed",
        status: 500,
        attempt_started_ms: 0,
        attempt_duration_ms: 12,
        circuit_state_before: "OPEN",
        circuit_state_after: "CLOSED",
        circuit_failure_count: 1,
        circuit_failure_threshold: 5,
      },
    } as any);

    const request = handlerFor(gatewayEventNames.request);
    request?.({ payload: null } as any);
    request?.({
      payload: {
        trace_id: "t1",
        cli_key: "claude",
        method: "GET",
        path: "/v1/test",
        query: null,
        status: 500,
        error_category: "upstream",
        error_code: "E",
        duration_ms: 1000,
        ttfb_ms: 200,
        attempts: [],
        input_tokens: 1,
        output_tokens: 1,
        total_tokens: 2,
      },
    } as any);
    request?.({
      payload: {
        trace_id: "t2",
        cli_key: "claude",
        method: "POST",
        path: "/v1/ok",
        query: null,
        status: 200,
        error_category: null,
        error_code: null,
        duration_ms: 1000,
        ttfb_ms: 999,
        attempts: [],
        output_tokens: 5,
      },
    } as any);

    const log = handlerFor(gatewayEventNames.log);
    log?.({ payload: null } as any);
    log?.({
      payload: {
        level: "nope",
        error_code: "GW_PORT_IN_USE",
        message: "x",
        requested_port: 1,
        bound_port: 2,
        base_url: "http://x",
      },
    } as any);

    const circuit = handlerFor(gatewayEventNames.circuit);
    circuit?.({ payload: null } as any);
    circuit?.({
      payload: {
        trace_id: "t1",
        cli_key: "claude",
        provider_id: 1,
        provider_name: "P1",
        base_url: "https://p1",
        prev_state: "CLOSED",
        next_state: "OPEN",
        failure_count: 5,
        failure_threshold: 5,
        open_until: 123,
        cooldown_until: null,
        reason: "FAILURE_THRESHOLD_REACHED",
        ts: 0,
      },
    } as any);

    // Non-transition + dedup.
    circuit?.({
      payload: {
        trace_id: "t1",
        cli_key: "claude",
        provider_id: 1,
        provider_name: "P1",
        base_url: "https://p1",
        prev_state: "OPEN",
        next_state: "OPEN",
        failure_count: 5,
        failure_threshold: 5,
        open_until: 123,
        cooldown_until: null,
        reason: "SKIP_OPEN",
        ts: 0,
      },
    } as any);
    circuit?.({
      payload: {
        trace_id: "t1",
        cli_key: "claude",
        provider_id: 1,
        provider_name: "P1",
        base_url: "https://p1",
        prev_state: "OPEN",
        next_state: "OPEN",
        failure_count: 5,
        failure_threshold: 5,
        open_until: 123,
        cooldown_until: null,
        reason: "SKIP_OPEN",
        ts: 0,
      },
    } as any);

    unlisten();
    vi.useRealTimers();
  });

  it("routes valid circuit payloads to maybeSendCircuitBreakerNotice", async () => {
    setTauriRuntime();
    vi.resetModules();
    vi.clearAllMocks();
    clearTauriEventListeners();

    vi.doMock("../circuitNotice", () => ({
      maybeSendCircuitBreakerNotice: vi.fn().mockResolvedValue(undefined),
    }));
    vi.mocked(tauriListen).mockResolvedValue(tauriUnlisten);

    const { listenGatewayEvents } = await import("../gatewayEvents");
    const { maybeSendCircuitBreakerNotice } = await import("../circuitNotice");
    const unlisten = await listenGatewayEvents();

    const circuit = vi
      .mocked(tauriListen)
      .mock.calls.slice()
      .reverse()
      .find((call) => call[0] === gatewayEventNames.circuit)?.[1];

    const payload = {
      trace_id: "t-circuit",
      cli_key: "claude",
      provider_id: 1,
      provider_name: "P1",
      base_url: "https://p1",
      prev_state: "CLOSED",
      next_state: "OPEN",
      failure_count: 5,
      failure_threshold: 5,
      open_until: 123,
      cooldown_until: null,
      reason: "FAILURE_THRESHOLD_REACHED",
      ts: 0,
      trigger_error_code: "GW_UPSTREAM_TIMEOUT",
      first_byte_timeout_secs: 300,
    };

    circuit?.({ payload } as any);
    expect(maybeSendCircuitBreakerNotice).toHaveBeenCalledTimes(1);
    expect(maybeSendCircuitBreakerNotice).toHaveBeenCalledWith(payload);

    // 无效 payload 被守卫丢弃，不应触达通知编排。
    circuit?.({ payload: null } as any);
    expect(maybeSendCircuitBreakerNotice).toHaveBeenCalledTimes(1);

    unlisten();
    vi.doUnmock("../circuitNotice");
  });

  it("accepts valid trace payloads and drops invalid payloads observably", async () => {
    setTauriRuntime();
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    clearTauriEventListeners();

    vi.mocked(tauriListen).mockResolvedValue(tauriUnlisten);

    const { setConsoleLogMinLevel, useConsoleLogs } = await import("../../consoleLog");
    setConsoleLogMinLevel("debug");

    const { useTraceStore } = await import("../traceStore");
    const { listenGatewayEvents } = await import("../gatewayEvents");
    const unlisten = await listenGatewayEvents();

    const traceResult = renderHook(() => useTraceStore()).result;
    const consoleResult = renderHook(() => useConsoleLogs()).result;

    const handlerFor = (eventName: string) =>
      vi
        .mocked(tauriListen)
        .mock.calls.slice()
        .reverse()
        .find((call) => call[0] === eventName)?.[1];

    act(() => {
      handlerFor(gatewayEventNames.requestStart)?.({
        payload: {
          trace_id: "valid-trace",
          cli_key: "claude",
          method: "POST",
          path: "/v1/messages",
          query: null,
          requested_model: "claude-3",
          ts: 0,
        },
      } as any);
    });

    expect(traceResult.current.traces).toHaveLength(1);
    expect(traceResult.current.traces[0]?.trace_id).toBe("valid-trace");

    act(() => {
      handlerFor(gatewayEventNames.requestStart)?.({
        payload: {
          trace_id: "invalid-trace",
          cli_key: "claude",
          method: "POST",
          path: "/v1/messages",
          query: null,
          ts: "bad-ts",
        },
      } as any);
    });

    act(() => {
      handlerFor(gatewayEventNames.requestStart)?.({
        payload: {
          trace_id: "invalid-null-method",
          cli_key: "claude",
          method: null,
          path: "/v1/messages",
          query: null,
          requested_model: "claude-3",
          ts: 0,
        },
      } as any);
    });

    expect(traceResult.current.traces.map((trace) => trace.trace_id)).toEqual(["valid-trace"]);

    act(() => {
      vi.runOnlyPendingTimers();
    });

    expect(consoleResult.current.some((entry) => entry.eventType === "gateway:event_guard")).toBe(
      true
    );

    const guardEntry = consoleResult.current.find(
      (entry) => entry.eventType === "gateway:event_guard"
    );
    expect(guardEntry?.level).toBe("warn");
    expect(guardEntry?.details).toMatchObject({ event: gatewayEventNames.requestStart });

    unlisten();
    vi.useRealTimers();
  });

  it("accepts valid Claude model mapping payloads and drops invalid ones", async () => {
    setTauriRuntime();
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    clearTauriEventListeners();

    vi.mocked(tauriListen).mockResolvedValue(tauriUnlisten);

    const { useTraceStore } = await import("../traceStore");
    const { listenGatewayEvents } = await import("../gatewayEvents");
    const unlisten = await listenGatewayEvents();

    const traceResult = renderHook(() => useTraceStore()).result;

    const handlerFor = (eventName: string) =>
      vi
        .mocked(tauriListen)
        .mock.calls.slice()
        .reverse()
        .find((call) => call[0] === eventName)?.[1];

    act(() => {
      handlerFor(gatewayEventNames.attempt)?.({
        payload: {
          trace_id: "mapping-trace",
          cli_key: "claude",
          method: "POST",
          path: "/v1/messages",
          query: null,
          requested_model: "claude-sonnet",
          attempt_index: 1,
          provider_id: 1,
          provider_name: "Provider A",
          base_url: "https://provider-a.example",
          outcome: "started",
          status: null,
          attempt_started_ms: 0,
          attempt_duration_ms: 0,
          claude_model_mapping: {
            requestedModel: "claude-sonnet",
            effectiveModel: "gpt-5.4",
            mappingKind: "sonnet",
            providerId: 1,
            providerName: "Provider A",
            applied: true,
          },
        },
      } as any);
    });

    expect(traceResult.current.traces[0]?.claude_model_mapping?.effectiveModel).toBe("gpt-5.4");

    act(() => {
      handlerFor(gatewayEventNames.request)?.({
        payload: {
          trace_id: "invalid-mapping-trace",
          cli_key: "claude",
          method: "POST",
          path: "/v1/messages",
          query: null,
          requested_model: "claude-sonnet",
          status: 200,
          error_category: null,
          error_code: null,
          duration_ms: 10,
          ttfb_ms: null,
          attempts: [],
          input_tokens: null,
          output_tokens: null,
          total_tokens: null,
          cache_read_input_tokens: null,
          cache_creation_input_tokens: null,
          cache_creation_5m_input_tokens: null,
          cache_creation_1h_input_tokens: null,
          claude_model_mapping: {
            requestedModel: "claude-sonnet",
            effectiveModel: "gpt-5.4",
            mappingKind: "sonnet",
            providerId: "bad",
            providerName: "Provider A",
            applied: true,
          },
        },
      } as any);
    });

    expect(traceResult.current.traces.map((trace) => trace.trace_id)).toEqual(["mapping-trace"]);

    unlisten();
    vi.useRealTimers();
  });

  it("normalizes request-signal text while rejecting oversized identity fields", async () => {
    vi.resetModules();
    const { normalizeGatewayRequestSignalEvent } = await import("../gatewayEvents");

    const signal = {
      trace_id: "trace-1",
      cli_key: "claude",
      session_id: "session-1",
      requested_model: "m".repeat(5000),
      phase: "complete",
      ts: 1,
    };

    expect(normalizeGatewayRequestSignalEvent(signal)?.requested_model).toHaveLength(512);
    expect(normalizeGatewayRequestSignalEvent({ ...signal, trace_id: "t".repeat(300) })).toBeNull();
  });

  it("bounds high-frequency gateway event text fields before forwarding consumers", async () => {
    setTauriRuntime();
    vi.resetModules();
    tauriListen.mockResolvedValue(tauriUnlisten);

    const consoleLog = await import("../../consoleLog");
    vi.spyOn(consoleLog, "shouldLogToConsole").mockReturnValue(false);
    const traceStore = await import("../traceStore");
    const traceStart = vi.spyOn(traceStore, "ingestTraceStart").mockImplementation(() => {});
    const traceAttempt = vi.spyOn(traceStore, "ingestTraceAttempt").mockImplementation(() => {});
    const traceRequest = vi.spyOn(traceStore, "ingestTraceRequest").mockImplementation(() => {});
    const { listenGatewayEvents } = await import("../gatewayEvents");
    const unlisten = await listenGatewayEvents();

    const long = "x".repeat(5000);
    const common = {
      cli_key: "claude",
      method: "POST".repeat(20),
      path: `/${long}`,
      query: long,
      requested_model: long,
    };
    const attemptFields = {
      provider_name: long,
      base_url: `https://${long}.example`,
      outcome: long,
    };
    const handlerFor = (name: string) =>
      tauriListen.mock.calls.find(([event]) => event === name)?.[1];
    const { requestStart, attempt, request } = gatewayEventNames;

    handlerFor(requestStart)?.({
      event: requestStart,
      payload: { ...common, trace_id: "text-start", ts: 0, internal_source: "iq_test" },
    });
    handlerFor(attempt)?.({
      event: attempt,
      payload: {
        ...common,
        ...attemptFields,
        trace_id: "text-attempt",
        attempt_index: 1,
        provider_id: 1,
        status: null,
        attempt_started_ms: 1,
        attempt_duration_ms: 0,
      },
    });
    handlerFor(request)?.({
      event: request,
      payload: {
        ...common,
        trace_id: "text-request",
        internal_source: "iq_test",
        status: 500,
        error_category: long,
        error_code: long,
        duration_ms: 100,
        ttfb_ms: 10,
        attempts: [{ ...attemptFields, provider_id: 7, status: 500 }],
      },
    });
    unlisten();

    const startPayload = traceStart.mock.calls[0]?.[0];
    const attemptPayload = traceAttempt.mock.calls[0]?.[0];
    const requestPayload = traceRequest.mock.calls[0]?.[0];
    expect(startPayload?.internal_source).toBe("iq_test");
    expect(requestPayload?.internal_source).toBe("iq_test");
    for (const payload of [startPayload, attemptPayload, requestPayload]) {
      expect(payload?.method).toHaveLength(32);
      expect(payload?.path).toHaveLength(2048);
      expect(payload?.query).toHaveLength(4096);
      expect(payload?.requested_model).toHaveLength(512);
    }
    expect(requestPayload?.error_category).toHaveLength(512);
    expect(requestPayload?.error_code).toHaveLength(512);
    for (const payload of [attemptPayload, requestPayload?.attempts[0]]) {
      expect(payload?.provider_name).toHaveLength(512);
      expect(payload?.base_url).toHaveLength(2048);
      expect(payload?.outcome).toHaveLength(64);
    }
  });

  it("bounds oversized request attempts before forwarding to trace and anomaly consumers", async () => {
    setTauriRuntime();
    vi.resetModules();
    tauriListen.mockResolvedValue(tauriUnlisten);

    const traceStore = await import("../traceStore");
    const cacheAnomalyMonitor = await import("../cacheAnomalyMonitor");
    const traceRequest = vi.spyOn(traceStore, "ingestTraceRequest").mockImplementation(() => {});
    const anomalyRequest = vi
      .spyOn(cacheAnomalyMonitor, "ingestCacheAnomalyRequest")
      .mockImplementation(() => {});
    const { listenGatewayEvents } = await import("../gatewayEvents");
    const unlisten = await listenGatewayEvents();

    const finalProviderId = MAX_ATTEMPTS_PER_TRACE + 49;
    const attempts = Array.from({ length: MAX_ATTEMPTS_PER_TRACE + 50 }, (_, index) => ({
      provider_id: index,
      provider_name: `P${index}`,
      base_url: `https://p${index}.example`,
      outcome: index === finalProviderId ? "success" : "failed",
      status: index === finalProviderId ? 200 : 500,
    }));
    const { request } = gatewayEventNames;

    tauriListen.mock.calls.find(([event]) => event === request)?.[1]({
      event: request,
      payload: {
        trace_id: "large-attempts",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        query: null,
        status: 200,
        error_category: null,
        error_code: null,
        duration_ms: 100,
        ttfb_ms: 10,
        attempts,
        output_tokens: 10,
      },
    });
    unlisten();

    for (const consumer of [traceRequest, anomalyRequest]) {
      const forwarded = consumer.mock.calls[0]?.[0].attempts;
      expect(forwarded).toHaveLength(MAX_ATTEMPTS_PER_TRACE);
      expect(forwarded?.[0]?.provider_id).toBe(50);
      expect(forwarded?.[MAX_ATTEMPTS_PER_TRACE - 1]).toMatchObject({
        provider_id: finalProviderId,
        outcome: "success",
        status: 200,
      });
    }
    expect(attempts).toHaveLength(MAX_ATTEMPTS_PER_TRACE + 50);
  });
});
