import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { gatewayEventNames } from "../../constants/gatewayEvents";
import { useRequestLogsFeed } from "../useRequestLogsFeed";
import {
  useActiveRequestLogsSnapshotQuery,
  useRequestLogsIncrementalRefreshMutation,
  useRequestLogsListAllQuery,
} from "../../query/requestLogs";
import { subscribeGatewayEvent } from "../../services/gateway/gatewayEventBus";
import { requestLogGetByTraceId } from "../../services/gateway/requestLogs";
import { createRequestLogDetail, createRequestLogSummary } from "../../services/gateway/requestLogFixtures";
import { createDeferred } from "../../test/utils/deferred";
import { reconcileTraceFromRequestLog } from "../../services/gateway/traceStore";
import { useDocumentVisibility } from "../useDocumentVisibility";
import { useWindowForeground } from "../useWindowForeground";

vi.mock("../../query/requestLogs", () => ({
  useActiveRequestLogsSnapshotQuery: vi.fn(),
  useRequestLogsListAllQuery: vi.fn(),
  useRequestLogsIncrementalRefreshMutation: vi.fn(),
}));

vi.mock("../../services/gateway/gatewayEventBus", () => ({
  subscribeGatewayEvent: vi.fn(),
}));

vi.mock("../../services/gateway/requestLogs", () => ({
  requestLogGetByTraceId: vi.fn(),
}));

vi.mock("../../services/gateway/traceStore", () => ({
  reconcileTraceFromRequestLog: vi.fn(),
}));

vi.mock("../useDocumentVisibility", () => ({
  useDocumentVisibility: vi.fn(),
}));

vi.mock("../useWindowForeground", () => ({
  useWindowForeground: vi.fn(),
}));

describe("hooks/useRequestLogsFeed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    vi.mocked(useDocumentVisibility).mockReturnValue(true);
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(null),
      isPending: false,
    });
    vi.mocked(requestLogGetByTraceId).mockResolvedValue(createRequestLogDetail({ trace_id: "t-1" }));
    vi.mocked(reconcileTraceFromRequestLog).mockReturnValue(true);
    vi.mocked(useActiveRequestLogsSnapshotQuery, { partial: true }).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    });
    vi.mocked(subscribeGatewayEvent).mockReturnValue({
      ready: Promise.resolve(),
      unsubscribe: vi.fn(),
    });
  });

  it("disables live subscription and foreground refresh when the feed is disabled", () => {
    const requestRefetch = vi.fn();

    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: false,
      refetch: requestRefetch,
    });

    const { result } = renderHook(() =>
      useRequestLogsFeed({
        limit: 20,
        enabled: false,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 1500,
        refreshOnForeground: true,
      })
    );

    expect(subscribeGatewayEvent).not.toHaveBeenCalled();
    expect(useWindowForeground).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: false,
      })
    );
    expect(result.current.requestLogs).toEqual([]);
    expect(result.current.requestLogsLoading).toBe(true);
    expect(result.current.requestLogsAvailable).toBeNull();
    expect(result.current.activeRequests).toEqual([]);
    expect(result.current.activeRequestsAvailable).toBeNull();

    act(() => {
      void result.current.refreshRequestLogs();
    });
    expect(requestRefetch).toHaveBeenCalledTimes(1);
  });

  it("exposes active request snapshots from the feed", () => {
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useActiveRequestLogsSnapshotQuery, { partial: true }).mockReturnValue({
      data: [
        {
          trace_id: "trace-active",
          cli_key: "codex",
          method: "POST",
          path: "/v1/responses",
          query: null,
          session_id: "sess-1",
          requested_model: "gpt-5",
          special_settings_json: null,
          internal_source: null,
          created_at_ms: 1_000,
          last_activity_ms: 2_000,
          current_attempt: null,
          live_phase: null,
          upload_sent_bytes: null,
          upload_total_bytes: null,
          stream_chunks: null,
          stream_received_bytes: null,
          live_output_tokens: null,
        },
      ],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });

    const { result } = renderHook(() => useRequestLogsFeed({ limit: 20 }));

    expect(useActiveRequestLogsSnapshotQuery).toHaveBeenCalledWith({
      enabled: true,
      pollWhenActive: false,
    });
    expect(result.current.activeRequests.map((row) => row.trace_id)).toEqual(["trace-active"]);
    expect(result.current.activeRequestsAvailable).toBe(true);
  });

  it("marks active requests unavailable when the snapshot query fails", () => {
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useActiveRequestLogsSnapshotQuery, { partial: true }).mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      isError: true,
      refetch: vi.fn(),
    });

    const { result } = renderHook(() => useRequestLogsFeed({ limit: 20 }));

    expect(result.current.activeRequests).toEqual([]);
    expect(result.current.activeRequestsAvailable).toBe(false);
  });

  it("refreshRequestLogs reloads request logs and active request snapshots together", async () => {
    const requestRefetch = vi.fn().mockResolvedValue({ data: [] });
    const activeRefetch = vi.fn().mockResolvedValue({ data: [] });

    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: requestRefetch,
    });
    vi.mocked(useActiveRequestLogsSnapshotQuery, { partial: true }).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: activeRefetch,
    });

    const { result } = renderHook(() => useRequestLogsFeed({ limit: 20 }));

    await act(async () => {
      await result.current.refreshRequestLogs();
    });

    expect(requestRefetch).toHaveBeenCalledTimes(1);
    expect(activeRefetch).toHaveBeenCalledTimes(1);
  });

  it("subscribes to request signals and coalesces complete events into incremental refreshes", async () => {
    vi.useFakeTimers();
    const requestRefetch = vi.fn();
    const incrementalRefresh = vi.fn().mockResolvedValue(null);
    const activeRefetch = vi.fn().mockResolvedValue({ data: [] });
    let eventHandler:
      | ((payload: {
          trace_id: string;
          cli_key: string;
          phase: "start" | "complete";
          ts: number;
        }) => void)
      | null = null;

    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: requestRefetch,
    });
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: incrementalRefresh,
      isPending: true,
    });
    vi.mocked(useActiveRequestLogsSnapshotQuery, { partial: true }).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: activeRefetch,
    });
    vi.mocked(subscribeGatewayEvent).mockImplementation((event: string, handler) => {
      expect(event).toBe(gatewayEventNames.requestSignal);
      eventHandler = handler;
      return {
        ready: Promise.resolve(),
        unsubscribe: vi.fn(),
      };
    });

    const { result } = renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 2500,
        refreshOnForeground: true,
      })
    );

    expect(result.current.requestLogsRefreshing).toBe(true);
    expect(result.current.requestLogsAvailable).toBe(true);
    expect(subscribeGatewayEvent).toHaveBeenCalledTimes(1);

    act(() => {
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "start", ts: 1 });
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "complete", ts: 2 });
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "complete", ts: 2 });
    });

    expect(incrementalRefresh).not.toHaveBeenCalled();

    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
      await Promise.resolve();
    });

    expect(incrementalRefresh).toHaveBeenCalledTimes(1);
    expect(requestLogGetByTraceId).toHaveBeenCalledTimes(1);
    expect(activeRefetch).toHaveBeenCalledTimes(1);
    expect(requestRefetch).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("defers complete signals and trace reconciliation until the window is visible", async () => {
    vi.useFakeTimers();
    vi.mocked(useDocumentVisibility).mockReturnValue(false);
    const incrementalRefresh = vi.fn().mockResolvedValue(null);
    const terminalLog = createRequestLogDetail({
      trace_id: "t-hidden",
      status: 200,
      error_code: null,
    });
    let eventHandler:
      | ((payload: {
          trace_id: string;
          cli_key: string;
          phase: "start" | "complete";
          ts: number;
        }) => void)
      | null = null;

    vi.mocked(requestLogGetByTraceId).mockResolvedValue(terminalLog);
    vi.mocked(reconcileTraceFromRequestLog).mockReturnValue(true);
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: incrementalRefresh,
      isPending: false,
    });
    vi.mocked(subscribeGatewayEvent).mockImplementation((event: string, handler) => {
      expect(event).toBe(gatewayEventNames.requestSignal);
      eventHandler = handler;
      return {
        ready: Promise.resolve(),
        unsubscribe: vi.fn(),
      };
    });

    const view = renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 400,
      })
    );

    act(() => {
      eventHandler?.({ trace_id: "t-hidden", cli_key: "codex", phase: "complete", ts: 2 });
    });

    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
      await Promise.resolve();
    });

    expect(incrementalRefresh).not.toHaveBeenCalled();
    expect(requestLogGetByTraceId).not.toHaveBeenCalled();

    vi.mocked(useDocumentVisibility).mockReturnValue(true);
    view.rerender();
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });

    expect(incrementalRefresh).toHaveBeenCalledTimes(1);
    expect(requestLogGetByTraceId).toHaveBeenCalledWith("t-hidden");
    expect(reconcileTraceFromRequestLog).toHaveBeenCalledWith(terminalLog);
    vi.useRealTimers();
  });

  it("keeps retrying trace reconciliation until a terminal request log is available", async () => {
    vi.useFakeTimers();
    const incrementalRefresh = vi.fn().mockResolvedValue(null);
    const terminalLog = createRequestLogDetail({
      trace_id: "t-delayed",
      status: 200,
      error_code: null,
    });
    let eventHandler:
      | ((payload: {
          trace_id: string;
          cli_key: string;
          phase: "start" | "complete";
          ts: number;
        }) => void)
      | null = null;

    vi.mocked(requestLogGetByTraceId)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(terminalLog);
    vi.mocked(reconcileTraceFromRequestLog).mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: incrementalRefresh,
      isPending: false,
    });
    vi.mocked(subscribeGatewayEvent).mockImplementation((event: string, handler) => {
      expect(event).toBe(gatewayEventNames.requestSignal);
      eventHandler = handler;
      return {
        ready: Promise.resolve(),
        unsubscribe: vi.fn(),
      };
    });

    renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 400,
      })
    );

    act(() => {
      eventHandler?.({ trace_id: "t-delayed", cli_key: "codex", phase: "complete", ts: 2 });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      await Promise.resolve();
    });

    expect(requestLogGetByTraceId).toHaveBeenCalledTimes(1);
    expect(reconcileTraceFromRequestLog).toHaveBeenCalledWith(null);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
      await Promise.resolve();
    });

    expect(requestLogGetByTraceId).toHaveBeenCalledTimes(2);
    expect(reconcileTraceFromRequestLog).toHaveBeenLastCalledWith(terminalLog);
    expect(incrementalRefresh).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("queues a fresh active snapshot after complete arrives during a start refresh", async () => {
    vi.useFakeTimers();
    let resolveFirstRefresh: (() => void) | null = null;
    const activeRefetch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstRefresh = () => resolve({ data: [{ trace_id: "stale" }] });
          })
      )
      .mockResolvedValueOnce({ data: [] });
    let eventHandler:
      | ((payload: {
          trace_id: string;
          cli_key: string;
          phase: "start" | "complete";
          ts: number;
        }) => void)
      | null = null;

    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useActiveRequestLogsSnapshotQuery, { partial: true }).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: activeRefetch,
    });
    vi.mocked(subscribeGatewayEvent).mockImplementation((_event: string, handler) => {
      eventHandler = handler;
      return { ready: Promise.resolve(), unsubscribe: vi.fn() };
    });

    renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 2_000,
      })
    );

    act(() => {
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "start", ts: 1 });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(activeRefetch).toHaveBeenCalledTimes(1);

    act(() => {
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "complete", ts: 2 });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(activeRefetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirstRefresh?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(activeRefetch).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("treats fake-200 and stream-abort complete signals as live refresh triggers", async () => {
    vi.useFakeTimers();
    const incrementalRefresh = vi.fn().mockResolvedValue(null);
    let eventHandler: ((payload: Record<string, unknown>) => void) | null = null;

    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: incrementalRefresh,
      isPending: false,
    });
    vi.mocked(subscribeGatewayEvent).mockImplementation((event: string, handler) => {
      expect(event).toBe(gatewayEventNames.requestSignal);
      eventHandler = handler;
      return {
        ready: Promise.resolve(),
        unsubscribe: vi.fn(),
      };
    });

    renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 400,
      })
    );

    act(() => {
      eventHandler?.({
        trace_id: "t-fake-200",
        cli_key: "codex",
        phase: "start",
        status: 502,
        error_code: "GW_FAKE_200",
        ts: 1,
      });
      eventHandler?.({
        trace_id: "t-fake-200",
        cli_key: "codex",
        phase: "complete",
        status: 502,
        error_code: "GW_FAKE_200",
        ts: 2,
      });
      eventHandler?.({
        trace_id: "t-abort",
        cli_key: "codex",
        phase: "complete",
        status: 499,
        error_code: "GW_STREAM_ABORTED",
        ts: 3,
      });
    });

    expect(incrementalRefresh).not.toHaveBeenCalled();

    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
      await Promise.resolve();
    });

    expect(incrementalRefresh).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("refreshes through incremental mutation on foreground when live updates own freshness", () => {
    const incrementalRefresh = vi.fn().mockResolvedValue(null);
    let foregroundArgs: { onForeground: () => void } | null = null;

    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: incrementalRefresh,
      isPending: false,
    });
    vi.mocked(useWindowForeground).mockImplementation((args) => {
      foregroundArgs = args;
    });

    renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        refreshOnForeground: true,
      })
    );

    act(() => {
      foregroundArgs?.onForeground();
    });

    expect(incrementalRefresh).not.toHaveBeenCalled();
  });

  it("refreshes the list query on foreground when live updates are off", () => {
    const requestRefetch = vi.fn();
    let foregroundArgs: { onForeground: () => void } | null = null;

    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: true,
      refetch: requestRefetch,
    });
    vi.mocked(useWindowForeground).mockImplementation((args) => {
      foregroundArgs = args;
    });

    const { result } = renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: false,
        refreshOnForeground: true,
      })
    );

    expect(result.current.requestLogsRefreshing).toBe(true);

    act(() => {
      foregroundArgs?.onForeground();
    });

    expect(requestRefetch).toHaveBeenCalledTimes(1);
  });

  it("keeps signal subscription while hidden but pauses visible list refresh state", () => {
    vi.mocked(useDocumentVisibility).mockReturnValue(false);
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });

    const { result } = renderHook(() =>
      useRequestLogsFeed({
        limit: 30,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 3000,
        refreshOnForeground: true,
      })
    );

    expect(subscribeGatewayEvent).toHaveBeenCalledWith(
      gatewayEventNames.requestSignal,
      expect.any(Function)
    );
    expect(result.current.requestLogsRefreshing).toBe(false);
    expect(result.current.requestLogsAvailable).toBe(false);
  });

  it("cancels a queued live refresh when the window hides before the debounce fires", async () => {
    vi.useFakeTimers();
    const incrementalRefresh = vi.fn().mockResolvedValue(null);
    let eventHandler:
      | ((payload: {
          trace_id: string;
          cli_key: string;
          phase: "start" | "complete";
          ts: number;
        }) => void)
      | null = null;
    let visible = true;

    vi.mocked(useDocumentVisibility).mockImplementation(() => visible);
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: incrementalRefresh,
      isPending: false,
    });
    vi.mocked(subscribeGatewayEvent).mockImplementation((event: string, handler) => {
      expect(event).toBe(gatewayEventNames.requestSignal);
      eventHandler = handler;
      return {
        ready: Promise.resolve(),
        unsubscribe: vi.fn(),
      };
    });

    const view = renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 400,
      })
    );

    act(() => {
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "complete", ts: 2 });
    });

    visible = false;
    view.rerender();

    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
      await Promise.resolve();
    });

    expect(incrementalRefresh).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("drops an in-flight trace read on unmount without scheduling a retry", async () => {
    vi.useFakeTimers();
    const traceRead = createDeferred<null>();
    vi.mocked(requestLogGetByTraceId).mockReturnValue(traceRead.promise);
    const reconcile = vi.mocked(reconcileTraceFromRequestLog).mockReturnValue(false);
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({ data: [] });
    let emit!: (payload: unknown) => void;
    vi.mocked(subscribeGatewayEvent).mockImplementation((_event, handler) => {
      emit = handler;
      return { ready: Promise.resolve(), unsubscribe: vi.fn() };
    });
    const view = renderHook(() => useRequestLogsFeed({ limit: 10, liveUpdatesEnabled: true }));
    emit({ trace_id: "slow", cli_key: "codex", phase: "complete", ts: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(requestLogGetByTraceId).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => {
      traceRead.resolve(null);
      await vi.runAllTimersAsync();
    });
    expect(reconcile).not.toHaveBeenCalled();
    expect(requestLogGetByTraceId).toHaveBeenCalledTimes(1);
  });

  it("ends trace reconciliation after ten unsuccessful reads", async () => {
    vi.useFakeTimers();
    vi.mocked(requestLogGetByTraceId).mockResolvedValue(null);
    vi.mocked(reconcileTraceFromRequestLog).mockReturnValue(false);
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({ data: [] });
    let emit!: (payload: unknown) => void;
    vi.mocked(subscribeGatewayEvent).mockImplementation((_event, handler) => {
      emit = handler;
      return { ready: Promise.resolve(), unsubscribe: vi.fn() };
    });
    renderHook(() => useRequestLogsFeed({ limit: 10, liveUpdatesEnabled: true }));
    emit({ trace_id: "missing", cli_key: "codex", phase: "complete", ts: 1 });
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(requestLogGetByTraceId).toHaveBeenCalledTimes(10);
  });

  it("drops queued follow-up refreshes after the window hides during an in-flight refresh", async () => {
    vi.useFakeTimers();
    let resolveRefresh: (() => void) | null = null;
    const incrementalRefresh = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        })
    );
    let eventHandler:
      | ((payload: {
          trace_id: string;
          cli_key: string;
          phase: "start" | "complete";
          ts: number;
        }) => void)
      | null = null;
    let visible = true;

    vi.mocked(useDocumentVisibility).mockImplementation(() => visible);
    vi.mocked(useRequestLogsListAllQuery, { partial: true }).mockReturnValue({
      data: [createRequestLogSummary()],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    vi.mocked(useRequestLogsIncrementalRefreshMutation, { partial: true }).mockReturnValue({
      mutateAsync: incrementalRefresh,
      isPending: false,
    });
    vi.mocked(subscribeGatewayEvent).mockImplementation((event: string, handler) => {
      expect(event).toBe(gatewayEventNames.requestSignal);
      eventHandler = handler;
      return {
        ready: Promise.resolve(),
        unsubscribe: vi.fn(),
      };
    });

    const view = renderHook(() =>
      useRequestLogsFeed({
        limit: 10,
        liveUpdatesEnabled: true,
        liveUpdateIntervalMs: 400,
      })
    );

    await act(async () => {
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "complete", ts: 2 });
      await vi.runOnlyPendingTimersAsync();
      await Promise.resolve();
    });

    expect(incrementalRefresh).toHaveBeenCalledTimes(1);

    act(() => {
      eventHandler?.({ trace_id: "t-1", cli_key: "claude", phase: "complete", ts: 2 });
      vi.advanceTimersByTime(400);
    });

    visible = false;
    view.rerender();

    await act(async () => {
      resolveRefresh?.();
      await Promise.resolve();
    });

    expect(incrementalRefresh).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
