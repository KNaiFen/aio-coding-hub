import { act, renderHook, waitFor } from "@testing-library/react";
import { focusManager, QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  REQUEST_ATTEMPT_LOGS_DEFAULT_LIMIT,
  REQUEST_ATTEMPT_LOGS_MAX_LIMIT,
  REQUEST_LOGS_DEFAULT_LIMIT,
  REQUEST_LOGS_MAX_LIMIT,
  REQUEST_LOGS_PAGE_DEFAULT_LIMIT,
  REQUEST_LOG_TRACE_ID_MAX_LENGTH,
  requestAttemptLogsByTraceId,
  requestLogGet,
  requestLogsPageAll,
  requestLogsSnapshotPageAll,
  requestLogsListAfterIdAll,
  requestLogsListAll,
  type RequestLogPageFilters,
  type RequestLogSummary,
} from "../../services/gateway/requestLogs";
import { activeRequestLogsSnapshot } from "../../services/gateway/activeRequests";
import {
  createRequestLogDetail,
  createRequestLogSummary as createRequestLogSummaryFixture,
} from "../../services/gateway/requestLogFixtures";
import { createQueryWrapper, createTestQueryClient } from "../../test/utils/reactQuery";
import { setTauriRuntime } from "../../test/utils/tauriRuntime";
import { requestLogsKeys } from "../keys";
import {
  REQUEST_LOG_DETAIL_GC_TIME_MS,
  REQUEST_LOG_DETAIL_STALE_TIME_MS,
  useRequestAttemptLogsByTraceIdQuery,
  useActiveRequestLogsSnapshotQuery,
  useRequestLogDetailQuery,
  useRequestLogsIncrementalRefreshMutation,
  useRequestLogsListAllQuery,
  useRequestLogsPageAllQuery,
  useRequestLogsSnapshotPageAllQuery,
} from "../requestLogs";

vi.mock("../../services/gateway/requestLogs", async () => {
  const actual = await vi.importActual<typeof import("../../services/gateway/requestLogs")>(
    "../../services/gateway/requestLogs"
  );
  return {
    ...actual,
    requestLogsListAll: vi.fn(),
    requestLogsPageAll: vi.fn(),
    requestLogsSnapshotPageAll: vi.fn(),
    requestLogsListAfterIdAll: vi.fn(),
    requestLogGet: vi.fn(),
    requestAttemptLogsByTraceId: vi.fn(),
  };
});

vi.mock("../../services/gateway/activeRequests", () => ({
  activeRequestLogsSnapshot: vi.fn(),
}));

function makeRequestLogSummary(
  overrides: Parameters<typeof createRequestLogSummaryFixture>[0] = {}
): RequestLogSummary {
  const hasTimestampOverride = "created_at" in overrides || "created_at_ms" in overrides;
  return createRequestLogSummaryFixture({
    ...(hasTimestampOverride ? {} : { created_at_ms: 10_000, created_at: 10 }),
    ...overrides,
  });
}

const PAGE_FILTERS: RequestLogPageFilters = {
  cliKey: "codex",
  status: { op: "gte", value: 400 },
  errorCodeContains: "timeout",
  methodPathContains: "POST /v1/responses",
};

describe("query/requestLogs", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    { hasImages: true },
    { minUploadMs: 1000 },
    { minTtfbMs: 3000 },
    { truncatedOnly: true },
  ])("isolates observation filters in cursor and snapshot caches: %j", (filter) => {
    const filtered = { ...PAGE_FILTERS, ...filter };
    expect(requestLogsKeys.pageAll(filtered, null, 50)).not.toEqual(
      requestLogsKeys.pageAll(PAGE_FILTERS, null, 50)
    );
    const key = requestLogsKeys.snapshotPageAll(filtered, "snapshot", 1, 50, 2);
    expect(key.slice(0, -3)).not.toEqual(
      requestLogsKeys.snapshotPageAll(PAGE_FILTERS, "snapshot", 1, 50, 2).slice(0, -3)
    );
    expect(key.slice(0, -3)).toEqual(
      requestLogsKeys.snapshotPageAll(filtered, "snapshot", 2, 50, 2).slice(0, -3)
    );
  });

  it("calls requestLogsListAll with tauri runtime", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsListAll).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useRequestLogsListAllQuery(10), { wrapper });

    await waitFor(() => {
      expect(requestLogsListAll).toHaveBeenCalledWith(10, false);
    });
  });

  it("normalizes request log list query limit for fetch and cache key", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsListAll).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(
      () => useRequestLogsListAllQuery(999, { excludeInternalProbes: true }),
      { wrapper }
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(requestLogsListAll).toHaveBeenCalledWith(REQUEST_LOGS_MAX_LIMIT, true);
    expect(client.getQueryState(requestLogsKeys.listAll(REQUEST_LOGS_MAX_LIMIT, true))).toBeTruthy();
    expect(client.getQueryState(requestLogsKeys.listAll(REQUEST_LOGS_MAX_LIMIT))).toBeUndefined();
    expect(client.getQueryState(requestLogsKeys.listAll(999, true))).toBeUndefined();
  });

  it("uses the backend default request log list limit when omitted", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsListAll).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useRequestLogsListAllQuery(), { wrapper });

    await waitFor(() => {
      expect(requestLogsListAll).toHaveBeenCalledWith(REQUEST_LOGS_DEFAULT_LIMIT, false);
    });
    expect(client.getQueryState(requestLogsKeys.listAll(REQUEST_LOGS_DEFAULT_LIMIT))).toBeTruthy();
  });

  it("loads a filtered cursor page into an object-shaped cache bucket", async () => {
    setTauriRuntime();
    vi.mocked(requestLogsPageAll).mockResolvedValue({
      items: [makeRequestLogSummary({ id: 8 }), makeRequestLogSummary({ id: 5 })],
      nextCursor: "opaque-next",
    });

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const { result } = renderHook(
      () => useRequestLogsPageAllQuery(PAGE_FILTERS, "opaque-current", 100),
      { wrapper }
    );

    await waitFor(() => {
      expect(result.current.data?.items.map((row) => row.id)).toEqual([8, 5]);
    });

    expect(requestLogsPageAll).toHaveBeenCalledWith(PAGE_FILTERS, "opaque-current", 100);
    expect(
      client.getQueryData(requestLogsKeys.pageAll(PAGE_FILTERS, "opaque-current", 100))
    ).toEqual({
      items: [expect.objectContaining({ id: 8 }), expect.objectContaining({ id: 5 })],
      nextCursor: "opaque-next",
    });
  });

  it("uses the page default and preserves service order without client sorting", async () => {
    setTauriRuntime();
    vi.mocked(requestLogsPageAll).mockResolvedValue({
      items: [
        makeRequestLogSummary({ id: 1, created_at_ms: 1_000 }),
        makeRequestLogSummary({ id: 2, created_at_ms: 2_000 }),
      ],
      nextCursor: null,
    });

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const { result } = renderHook(() => useRequestLogsPageAllQuery(PAGE_FILTERS, null), {
      wrapper,
    });

    await waitFor(() => {
      expect(result.current.data?.items.map((row) => row.id)).toEqual([1, 2]);
    });
    expect(requestLogsPageAll).toHaveBeenCalledWith(
      PAGE_FILTERS,
      null,
      REQUEST_LOGS_PAGE_DEFAULT_LIMIT
    );
  });

  it("loads a fixed snapshot page with its own cache key and total-page metadata", async () => {
    setTauriRuntime();
    vi.mocked(requestLogsSnapshotPageAll).mockResolvedValue({
      items: [makeRequestLogSummary({ id: 8 }), makeRequestLogSummary({ id: 5 })],
      snapshotId: "snapshot-1",
      totalCount: 102,
      totalPages: 3,
      page: 2,
      pageSize: 50,
      expiresAtMs: 1_700_000_600_000,
    });

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const { result } = renderHook(
      () => useRequestLogsSnapshotPageAllQuery(PAGE_FILTERS, "snapshot-1", 2, 50, 4),
      { wrapper }
    );

    await waitFor(() => {
      expect(result.current.data?.items.map((row) => row.id)).toEqual([8, 5]);
    });
    expect(requestLogsSnapshotPageAll).toHaveBeenCalledWith(PAGE_FILTERS, "snapshot-1", 2, 50);
    expect(
      client.getQueryData(requestLogsKeys.snapshotPageAll(PAGE_FILTERS, "snapshot-1", 2, 50, 4))
    ).toEqual(expect.objectContaining({ totalPages: 3, page: 2 }));
  });

  it("refetches the latest page after a completion arrives while history is active", async () => {
    setTauriRuntime();
    let latestItems = [makeRequestLogSummary({ id: 1 })];
    vi.mocked(requestLogsPageAll).mockImplementation(async (_filters, cursor) => ({
      items:
        cursor == null ? latestItems : [makeRequestLogSummary({ id: 50, trace_id: "history-row" })],
      nextCursor: cursor == null ? "opaque-history" : null,
    }));

    const client = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          staleTime: 5 * 60 * 1000,
        },
      },
    });
    const wrapper = createQueryWrapper(client);
    const { result, rerender } = renderHook(
      ({ cursor }: { cursor: string | null }) =>
        useRequestLogsPageAllQuery(PAGE_FILTERS, cursor, 50),
      {
        wrapper,
        initialProps: { cursor: null as string | null },
      }
    );

    await waitFor(() => {
      expect(result.current.data?.items.map((row) => row.id)).toEqual([1]);
    });

    rerender({ cursor: "opaque-history" });
    await waitFor(() => {
      expect(result.current.data?.items.map((row) => row.id)).toEqual([50]);
    });

    latestItems = [
      makeRequestLogSummary({ id: 2, trace_id: "completed-while-in-history" }),
      makeRequestLogSummary({ id: 1 }),
    ];
    expect(
      vi.mocked(requestLogsPageAll).mock.calls.filter(([, cursor]) => cursor == null)
    ).toHaveLength(1);

    rerender({ cursor: null });
    await waitFor(() => {
      expect(result.current.data?.items.map((row) => row.id)).toEqual([2, 1]);
    });
    expect(
      vi.mocked(requestLogsPageAll).mock.calls.filter(([, cursor]) => cursor == null)
    ).toHaveLength(2);

    rerender({ cursor: "opaque-history" });
    await waitFor(() => {
      expect(result.current.data?.items.map((row) => row.id)).toEqual([50]);
    });
    expect(
      vi.mocked(requestLogsPageAll).mock.calls.filter(([, cursor]) => cursor != null)
    ).toHaveLength(1);
  });

  it("sorts rows from the backend list-all query", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsListAll).mockResolvedValue([
      makeRequestLogSummary({ id: 1, path: "/v1/messages", created_at: 10 }),
      makeRequestLogSummary({ id: 2, path: "/v1/messages", created_at: 11 }),
    ]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestLogsListAllQuery(10), { wrapper });

    await waitFor(() => {
      expect(result.current.data?.map((row) => row.id)).toEqual([2, 1]);
    });
  });

  it("caps list-all query rows defensively when backend returns more than requested", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsListAll).mockResolvedValue([
      makeRequestLogSummary({ id: 1, created_at: 10 }),
      makeRequestLogSummary({ id: 2, created_at: 12 }),
      makeRequestLogSummary({ id: 3, created_at: 11 }),
    ]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestLogsListAllQuery(2), { wrapper });

    await waitFor(() => {
      expect(result.current.data?.map((row) => row.id)).toEqual([2, 3]);
    });
    expect(
      (client.getQueryData<RequestLogSummary[]>(requestLogsKeys.listAll(2)) ?? []).map(
        (row) => row.id
      )
    ).toEqual([2, 3]);
  });

  it("useRequestLogsListAllQuery enters error state when requestLogsListAll rejects", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsListAll).mockRejectedValue(new Error("request logs query boom"));

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestLogsListAllQuery(10), { wrapper });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });

  it("respects options.enabled=false", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useRequestLogsListAllQuery(10, { enabled: false }), { wrapper });
    await Promise.resolve();

    expect(requestLogsListAll).not.toHaveBeenCalled();
  });

  it("loads active request snapshots into their own query bucket", async () => {
    setTauriRuntime();

    vi.mocked(activeRequestLogsSnapshot).mockResolvedValue([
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
    ]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useActiveRequestLogsSnapshotQuery(), { wrapper });

    await waitFor(() => {
      expect(result.current.data?.map((row) => row.trace_id)).toEqual(["trace-active"]);
    });
    expect(client.getQueryState(requestLogsKeys.activeSnapshot())).toBeTruthy();
  });

  it("preserves the active snapshot query error state when loading rejects", async () => {
    setTauriRuntime();

    vi.mocked(activeRequestLogsSnapshot).mockRejectedValue(new Error("snapshot unavailable"));

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useActiveRequestLogsSnapshotQuery(), { wrapper });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(result.current.data).toBeUndefined();
  });

  it("polls only while the live snapshot has active requests", async () => {
    setTauriRuntime();
    vi.useFakeTimers();
    focusManager.setFocused(true);
    vi.mocked(activeRequestLogsSnapshot)
      .mockResolvedValueOnce([{
        trace_id: "trace-poll",
        cli_key: "codex",
        method: "POST",
        path: "/v1/responses",
        query: null,
        session_id: null,
        requested_model: null,
        special_settings_json: null,
        internal_source: null,
        created_at_ms: 1000,
        last_activity_ms: 1000,
        current_attempt: null,
        live_phase: "waiting_first_byte",
        upload_sent_bytes: null,
        upload_total_bytes: null,
        stream_chunks: null,
        stream_received_bytes: null,
        live_output_tokens: null,
      }])
      .mockResolvedValue([]);
    const wrapper = createQueryWrapper(createTestQueryClient());
    const view = renderHook(() => useActiveRequestLogsSnapshotQuery({ pollWhenActive: true }), {
      wrapper,
    });
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(activeRequestLogsSnapshot).toHaveBeenCalledTimes(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(activeRequestLogsSnapshot).toHaveBeenCalledTimes(2);
      expect(view.result.current.data).toEqual([]);
    } finally {
      view.unmount();
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });

  it("does not call requestLogGet when logId is null (even on manual refetch)", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestLogDetailQuery(null), { wrapper });
    await act(async () => {
      const res = await result.current.refetch();
      expect(res.data).toBeNull();
    });

    expect(requestLogGet).not.toHaveBeenCalled();
  });

  it("calls requestLogGet when logId is provided", async () => {
    setTauriRuntime();

    vi.mocked(requestLogGet).mockResolvedValue(createRequestLogDetail());

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useRequestLogDetailQuery(1), { wrapper });

    await waitFor(() => {
      expect(requestLogGet).toHaveBeenCalledWith(1);
    });
  });

  it("does not call requestAttemptLogsByTraceId when traceId is null (even on manual refetch)", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestAttemptLogsByTraceIdQuery(null, 10), { wrapper });
    await act(async () => {
      const res = await result.current.refetch();
      expect(res.data).toBeNull();
    });

    expect(requestAttemptLogsByTraceId).not.toHaveBeenCalled();
  });

  it("calls requestAttemptLogsByTraceId when traceId is provided", async () => {
    setTauriRuntime();

    vi.mocked(requestAttemptLogsByTraceId).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useRequestAttemptLogsByTraceIdQuery("trace-1", 10), { wrapper });

    await waitFor(() => {
      expect(requestAttemptLogsByTraceId).toHaveBeenCalledWith("trace-1", 10);
    });
  });

  it("normalizes trace id before request attempt fetch and cache key", async () => {
    setTauriRuntime();

    vi.mocked(requestAttemptLogsByTraceId).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useRequestAttemptLogsByTraceIdQuery(" trace-1 ", 10), { wrapper });

    await waitFor(() => {
      expect(requestAttemptLogsByTraceId).toHaveBeenCalledWith("trace-1", 10);
    });
    expect(client.getQueryState(requestLogsKeys.attemptsByTrace("trace-1", 10))).toBeTruthy();
    expect(client.getQueryState(requestLogsKeys.attemptsByTrace(" trace-1 ", 10))).toBeUndefined();
  });

  it("does not retain invalid trace id in request attempt query keys", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const tooLongTraceId = "t".repeat(REQUEST_LOG_TRACE_ID_MAX_LENGTH + 1);

    renderHook(() => useRequestAttemptLogsByTraceIdQuery(tooLongTraceId, 10), { wrapper });
    await Promise.resolve();

    expect(requestAttemptLogsByTraceId).not.toHaveBeenCalled();
    expect(
      client.getQueryState(requestLogsKeys.attemptsByTrace(tooLongTraceId, 10))
    ).toBeUndefined();
    expect(client.getQueryState(requestLogsKeys.attemptsByTrace(null, 10))).toBeTruthy();
  });

  it("normalizes request attempt log query limit for fetch and cache key", async () => {
    setTauriRuntime();

    vi.mocked(requestAttemptLogsByTraceId).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestAttemptLogsByTraceIdQuery("trace-1", 999), {
      wrapper,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(requestAttemptLogsByTraceId).toHaveBeenCalledWith(
      "trace-1",
      REQUEST_ATTEMPT_LOGS_MAX_LIMIT
    );
    expect(
      client.getQueryState(
        requestLogsKeys.attemptsByTrace("trace-1", REQUEST_ATTEMPT_LOGS_MAX_LIMIT)
      )
    ).toBeTruthy();
    expect(client.getQueryState(requestLogsKeys.attemptsByTrace("trace-1", 999))).toBeUndefined();
  });

  it("uses the backend default request attempt log limit when omitted", async () => {
    setTauriRuntime();

    vi.mocked(requestAttemptLogsByTraceId).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useRequestAttemptLogsByTraceIdQuery("trace-1"), { wrapper });

    await waitFor(() => {
      expect(requestAttemptLogsByTraceId).toHaveBeenCalledWith(
        "trace-1",
        REQUEST_ATTEMPT_LOGS_DEFAULT_LIMIT
      );
    });
    expect(
      client.getQueryState(
        requestLogsKeys.attemptsByTrace("trace-1", REQUEST_ATTEMPT_LOGS_DEFAULT_LIMIT)
      )
    ).toBeTruthy();
  });

  it("uses short-lived cache options for heavy detail and attempt queries", async () => {
    setTauriRuntime();

    vi.mocked(requestLogGet).mockResolvedValue(createRequestLogDetail());
    vi.mocked(requestAttemptLogsByTraceId).mockResolvedValue([]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(
      () => ({
        detail: useRequestLogDetailQuery(1),
        attempts: useRequestAttemptLogsByTraceIdQuery("trace-1", 10),
      }),
      { wrapper }
    );

    await waitFor(() => {
      expect(requestLogGet).toHaveBeenCalledWith(1);
      expect(requestAttemptLogsByTraceId).toHaveBeenCalledWith("trace-1", 10);
    });

    const detailQuery = client.getQueryCache().find({ queryKey: requestLogsKeys.detail(1) });
    const attemptsQuery = client
      .getQueryCache()
      .find({ queryKey: requestLogsKeys.attemptsByTrace("trace-1", 10) });
    const detailOptions = detailQuery?.options as
      | { staleTime?: unknown; gcTime?: unknown }
      | undefined;
    const attemptsOptions = attemptsQuery?.options as
      | { staleTime?: unknown; gcTime?: unknown }
      | undefined;
    expect(detailOptions?.staleTime).toBe(REQUEST_LOG_DETAIL_STALE_TIME_MS);
    expect(detailOptions?.gcTime).toBe(REQUEST_LOG_DETAIL_GC_TIME_MS);
    expect(attemptsOptions?.staleTime).toBe(REQUEST_LOG_DETAIL_STALE_TIME_MS);
    expect(attemptsOptions?.gcTime).toBe(REQUEST_LOG_DETAIL_GC_TIME_MS);
  });

  it("incremental refresh mutation keeps backend rows and cache stable on empty incremental items", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const listKey = requestLogsKeys.listAll(10, true);

    vi.mocked(requestLogsListAll).mockResolvedValueOnce([
      makeRequestLogSummary({ id: 1, created_at: 9, created_at_ms: null }),
      makeRequestLogSummary({ id: 2, created_at: 10, created_at_ms: null }),
    ]);
    const { result } = renderHook(() => useRequestLogsIncrementalRefreshMutation(10, true), {
      wrapper,
    });

    await act(async () => {
      const res = await result.current.mutateAsync();
      expect(res?.mode).toBe("full");
      expect(res?.items?.map((row) => row.id)).toEqual([2, 1]);
    });
    expect((client.getQueryData<RequestLogSummary[]>(listKey) ?? []).map((row) => row.id)).toEqual([
      2, 1,
    ]);

    client.setQueryData(listKey, [makeRequestLogSummary({ id: 5, created_at: 10 })]);
    vi.mocked(requestLogsListAfterIdAll).mockResolvedValueOnce([
      makeRequestLogSummary({ id: 6, created_at: 11 }),
      makeRequestLogSummary({ id: 7, created_at: 12 }),
    ]);
    await act(async () => {
      const res = await result.current.mutateAsync();
      expect(res?.mode).toBe("incremental");
      expect(res?.items?.map((row) => row.id)).toEqual([7, 6]);
    });
    expect(
      (client.getQueryData<RequestLogSummary[]>(listKey) ?? []).some((row) => row.id === 6)
    ).toBe(true);
    expect(
      (client.getQueryData<RequestLogSummary[]>(listKey) ?? []).some((row) => row.id === 7)
    ).toBe(true);

    const nowSec2 = Math.floor(Date.now() / 1000);
    client.setQueryData(listKey, [
      makeRequestLogSummary({ id: 8, status: null, error_code: null, created_at: nowSec2 }),
    ]);
    vi.mocked(requestLogsListAll).mockResolvedValueOnce([
      makeRequestLogSummary({ id: 8, status: 200, error_code: null, created_at: nowSec2 }),
    ]);
    await act(async () => {
      const res = await result.current.mutateAsync();
      expect(res?.mode).toBe("full");
      expect(res?.items?.map((row) => row.id)).toEqual([8]);
    });
    expect((client.getQueryData<RequestLogSummary[]>(listKey) ?? [])[0]?.status).toBe(200);

    vi.mocked(requestLogsListAfterIdAll).mockResolvedValueOnce([]);
    await act(async () => {
      const res = await result.current.mutateAsync();
      expect(res?.mode).toBe("incremental");
      expect(res?.items).toEqual([]);
    });
    expect(
      (client.getQueryData<RequestLogSummary[]>(listKey) ?? []).some((row) => row.id === 8)
    ).toBe(true);
    expect(requestLogsListAll).toHaveBeenCalledWith(10, true);
    expect(requestLogsListAfterIdAll).toHaveBeenCalledWith(5, 10, true);
    expect(client.getQueryData(requestLogsKeys.listAll(10))).toBeUndefined();
  });

  it("caps full refresh mutation results before returning and caching them", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const listKey = requestLogsKeys.listAll(2);

    vi.mocked(requestLogsListAll).mockResolvedValueOnce([
      makeRequestLogSummary({ id: 1, created_at: 10 }),
      makeRequestLogSummary({ id: 2, created_at: 12 }),
      makeRequestLogSummary({ id: 3, created_at: 11 }),
    ]);

    const { result } = renderHook(() => useRequestLogsIncrementalRefreshMutation(2), { wrapper });

    await act(async () => {
      const res = await result.current.mutateAsync();
      expect(res?.mode).toBe("full");
      expect(res?.items.map((row) => row.id)).toEqual([2, 3]);
    });
    expect((client.getQueryData<RequestLogSummary[]>(listKey) ?? []).map((row) => row.id)).toEqual([
      2, 3,
    ]);
  });

  it("caps incremental refresh mutation results before returning and merging them", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const listKey = requestLogsKeys.listAll(2);
    client.setQueryData(listKey, [makeRequestLogSummary({ id: 1, created_at: 10 })]);

    vi.mocked(requestLogsListAfterIdAll).mockResolvedValueOnce([
      makeRequestLogSummary({ id: 2, created_at: 12 }),
      makeRequestLogSummary({ id: 3, created_at: 13 }),
      makeRequestLogSummary({ id: 4, created_at: 11 }),
    ]);

    const { result } = renderHook(() => useRequestLogsIncrementalRefreshMutation(2), { wrapper });

    await act(async () => {
      const res = await result.current.mutateAsync();
      expect(res?.mode).toBe("incremental");
      expect(res?.items.map((row) => row.id)).toEqual([3, 2]);
    });
    expect((client.getQueryData<RequestLogSummary[]>(listKey) ?? []).map((row) => row.id)).toEqual([
      3, 2,
    ]);
  });

  it("normalizes incremental refresh mutation limit for fetch and cache writes", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsListAll).mockResolvedValueOnce([
      makeRequestLogSummary({ id: 1, created_at: 10 }),
    ]);

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestLogsIncrementalRefreshMutation(999), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(requestLogsListAll).toHaveBeenCalledWith(REQUEST_LOGS_MAX_LIMIT, false);
    expect(
      (
        client.getQueryData<RequestLogSummary[]>(requestLogsKeys.listAll(REQUEST_LOGS_MAX_LIMIT)) ??
        []
      ).map((row) => row.id)
    ).toEqual([1]);
    expect(client.getQueryData(requestLogsKeys.listAll(999))).toBeUndefined();
  });
});
