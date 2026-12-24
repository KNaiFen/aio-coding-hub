import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { HomeRequestLogsPanelProps } from "../../components/home/HomeRequestLogsPanel";
import { useRequestLogsPageFeed } from "../../hooks/useRequestLogsPageFeed";
import { requestLogsKeys } from "../../query/keys";
import { createRequestLogSummary } from "../../services/gateway/requestLogFixtures";
import { requestLogsSnapshotPageAll, type RequestLogSnapshotPage } from "../../services/gateway/requestLogs";
import type { ActiveRequestSnapshotItem } from "../../services/gateway/requestActivityProjection";
import type { TraceSession, TraceSummary } from "../../services/gateway/traceStore";
import { createDeferred } from "../../test/utils/deferred";
import { createTestQueryClient } from "../../test/utils/reactQuery";
import { clearTauriRuntime, setTauriRuntime } from "../../test/utils/tauriRuntime";
import { LOGS_PAGE_SIZE_STORAGE_KEY, LogsPage } from "../LogsPage";

const traceStoreState = vi.hoisted(() => ({
  traces: [] as TraceSession[],
}));
const renderLogsPanel = vi.hoisted(() => vi.fn<(props: HomeRequestLogsPanelProps) => void>());

const originalLocalStorage = window.localStorage;
const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
const localStorageEntries = new Map<string, string>();
const testLocalStorage: Storage = {
  get length() {
    return localStorageEntries.size;
  },
  clear() {
    localStorageEntries.clear();
  },
  getItem(key) {
    return localStorageEntries.get(key) ?? null;
  },
  key(index) {
    return Array.from(localStorageEntries.keys())[index] ?? null;
  },
  removeItem(key) {
    localStorageEntries.delete(key);
  },
  setItem(key, value) {
    localStorageEntries.set(key, String(value));
  },
};

vi.mock("../../components/home/HomeRequestLogsPanel", () => ({
  HomeRequestLogsPanel: (props: HomeRequestLogsPanelProps) => {
    renderLogsPanel(props);
    const {
      requestLogs,
      activeRequests = [],
      emptyStateTitle,
      traces,
      requestLogOrder,
      pendingNewRequestCount,
      onRequestLogsTopChange,
      onShowNewRequestLogs,
      presentationResetKey,
      activityClockNowMs,
    } = props;
    return (
      <div data-testid="home-request-logs-panel">
        <span data-testid="page-log-ids">{requestLogs.map((log) => log.id).join(",")}</span>
        <span data-testid="active-count">{activeRequests.length}</span>
        <span data-testid="active-ids">
          {activeRequests.map((request) => request.trace_id).join(",")}
        </span>
        <span data-testid="empty-title">{emptyStateTitle ?? ""}</span>
        <span data-testid="trace-ids">{traces.map((trace) => trace.trace_id).join(",")}</span>
        <span data-testid="request-log-order">{requestLogOrder ?? ""}</span>
        <span data-testid="pending-new-request-count">{pendingNewRequestCount ?? 0}</span>
        <span data-testid="presentation-reset-key">{presentationResetKey ?? 0}</span>
        <span data-testid="activity-clock-now">{activityClockNowMs ?? ""}</span>
        <button type="button" onClick={() => onRequestLogsTopChange?.(false)}>
          模拟离顶
        </button>
        <button type="button" onClick={() => onRequestLogsTopChange?.(true)}>
          模拟回顶
        </button>
        <button type="button" onClick={onShowNewRequestLogs}>
          显示新请求
        </button>
      </div>
    );
  },
}));

vi.mock("../../components/home/RequestLogDetailDialog", () => ({
  RequestLogDetailDialog: () => <div data-testid="request-log-detail-dialog" />,
}));

vi.mock("../../hooks/useRequestLogsPageFeed", () => ({
  useRequestLogsPageFeed: vi.fn(),
}));

vi.mock("../../services/gateway/requestLogs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/gateway/requestLogs")>()),
  requestLogsSnapshotPageAll: vi.fn(),
}));

vi.mock("../../services/gateway/traceStore", () => ({
  useTraceStore: () => ({ traces: traceStoreState.traces }),
}));

function renderWithProviders(element: ReactElement) {
  const client = createTestQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>
  );
  return { ...view, client };
}

function createTrace(
  traceId: string,
  { summary, ...overrides }: Omit<Partial<TraceSession>, "summary"> & {
    summary?: Partial<TraceSummary>;
  } = {}
): TraceSession {
  return {
    trace_id: traceId,
    cli_key: "claude",
    method: "POST",
    path: "/v1/messages",
    query: null,
    requested_model: "test-model",
    first_seen_ms: 1_000,
    last_seen_ms: 2_000,
    attempts: [],
    summary: summary && {
      ...createRequestLogSummary({ trace_id: traceId }),
      query: null,
      error_category: null,
      attempts: [],
      claude_model_mapping: null,
      ...summary,
    },
    ...overrides,
  };
}

function activeRequest(trace_id: string, cli_key = "claude"): ActiveRequestSnapshotItem {
  return {
    trace_id,
    cli_key,
    method: "POST",
    path: cli_key === "codex" ? "/v1/responses" : "/v1/messages",
    query: null,
    session_id: null,
    requested_model: null,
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
  };
}

function mockPageFeed(overrides: Partial<ReturnType<typeof useRequestLogsPageFeed>> = {}) {
  const refreshRequestLogs = vi.fn().mockResolvedValue({ data: null });
  vi.mocked(useRequestLogsPageFeed).mockImplementation((options) => {
    const capturedSnapshotId =
      options.snapshotId ?? (options.snapshotRevision === 0 ? "snapshot-1" : null);
    return {
      requestLogs: [],
      snapshotId: capturedSnapshotId,
      totalCount: 120,
      totalPages: 3,
      page: options.page,
      activeRequests: [],
      activeRequestsAvailable: true,
      requestLogsLoading: false,
      requestLogsRefreshing: false,
      requestLogsPageFetching: false,
      requestLogsAvailable: true,
      requestLogsSnapshotExpired: false,
      refreshActiveRequests: vi.fn(),
      refreshRequestLogs,
      ...overrides,
    };
  });
  return refreshRequestLogs;
}

function latestFeedOptions() {
  const calls = vi.mocked(useRequestLogsPageFeed).mock.calls;
  return calls[calls.length - 1]?.[0];
}

function openAdvancedFilters() {
  fireEvent.click(screen.getByRole("button", { name: /高级筛选/ }));
}

function reportScroll(scrollTop: number, maxScrollTop: number) {
  const panel = renderLogsPanel.mock.lastCall?.[0];
  act(() => {
    panel?.onRequestLogsTopChange?.(scrollTop <= 4);
    panel?.onRequestLogsScrollMetrics?.({ scrollTop, maxScrollTop });
  });
}

describe("pages/LogsPage", () => {
  beforeAll(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: testLocalStorage,
    });
  });

  afterAll(() => {
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, "localStorage", originalLocalStorageDescriptor);
      return;
    }
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
    setTauriRuntime();
    traceStoreState.traces = [];
    mockPageFeed();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    clearTauriRuntime();
    traceStoreState.traces = [];
  });

  it("disables request-log filters when request logs are unavailable", () => {
    mockPageFeed({ requestLogsAvailable: false });
    renderWithProviders(<LogsPage />);
    openAdvancedFilters();

    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByPlaceholderText("例：499 / 524 / !200 / >=400")).toBeDisabled();
    expect(screen.getByPlaceholderText("例：GW_UPSTREAM_TIMEOUT")).toBeDisabled();
    expect(screen.getByPlaceholderText("例：/v1/messages")).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Codex" })).toBeDisabled();
    expect(screen.getByRole("tab", { name: "全部报错" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /全部时间/ })).toBeDisabled();
  });

  it("shows status validation immediately and does not apply an invalid expression", () => {
    renderWithProviders(<LogsPage />);
    openAdvancedFilters();

    fireEvent.change(screen.getByPlaceholderText("例：499 / 524 / !200 / >=400"), {
      target: { value: "nope" },
    });

    expect(screen.getByText(/表达式不合法/)).toBeInTheDocument();
    expect(latestFeedOptions()?.filters.status).toBeNull();
  });

  it("debounces text filters and rebuilds the stable snapshot", () => {
    vi.useFakeTimers();
    renderWithProviders(<LogsPage />);
    openAdvancedFilters();
    const initialRevision = latestFeedOptions()?.snapshotRevision;

    fireEvent.change(screen.getByPlaceholderText("例：/v1/messages"), {
      target: { value: "messages" },
    });
    fireEvent.change(screen.getByLabelText("error_code"), {
      target: { value: "GW_UPSTREAM_TIMEOUT" },
    });
    act(() => vi.advanceTimersByTime(299));
    expect(latestFeedOptions()?.filters.methodPathContains).toBeNull();
    expect(latestFeedOptions()?.filters.errorCodeContains).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(latestFeedOptions()?.filters.methodPathContains).toBe("messages");
    expect(latestFeedOptions()?.filters.errorCodeContains).toBe("GW_UPSTREAM_TIMEOUT");
    expect(latestFeedOptions()?.snapshotId).toBeNull();
    expect(latestFeedOptions()?.page).toBe(1);
    expect(latestFeedOptions()?.snapshotRevision).toBe((initialRevision ?? 0) + 1);
    openAdvancedFilters();
    expect(screen.queryByLabelText("Path")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /高级筛选.*2/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("maps status expressions to the server DTO after the debounce", () => {
    vi.useFakeTimers();
    renderWithProviders(<LogsPage />);
    openAdvancedFilters();

    fireEvent.change(screen.getByPlaceholderText("例：499 / 524 / !200 / >=400"), {
      target: { value: "!200" },
    });
    act(() => vi.advanceTimersByTime(300));

    expect(latestFeedOptions()?.filters.status).toEqual({ op: "neq", value: 200 });
  });

  it("offers direct error scopes without status-code input", () => {
    traceStoreState.traces = [
      createTrace("trace-interrupted", {
        summary: { status: 499, error_code: "GW_STREAM_ABORTED" },
      }),
      createTrace("trace-upstream-error", {
        summary: { status: 503, error_code: "GW_UPSTREAM_TIMEOUT" },
      }),
    ];
    renderWithProviders(<LogsPage />);
    expect(screen.queryByLabelText("Status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "含图片" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "全部报错" }));
    expect(latestFeedOptions()?.filters.errorScope).toBe("all_errors");
    expect(latestFeedOptions()?.snapshotId).toBeNull();
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-upstream-error");
    expect(screen.getByTestId("trace-ids")).not.toHaveTextContent("trace-interrupted");

    fireEvent.click(screen.getByRole("tab", { name: "流内错误" }));
    expect(latestFeedOptions()?.filters.errorScope).toBe("stream_internal_error");
  });

  it("applies quick and custom minute-level time ranges", () => {
    vi.useFakeTimers();
    const now = new Date(2026, 7, 1, 10, 45, 37, 500);
    vi.setSystemTime(now);
    renderWithProviders(<LogsPage />);

    fireEvent.click(screen.getByRole("button", { name: /全部时间/ }));
    fireEvent.click(screen.getByRole("button", { name: "1小时内" }));
    const expectedEnd = new Date(2026, 7, 1, 10, 46).getTime();
    expect(latestFeedOptions()?.filters.createdAtMsFrom).toBe(expectedEnd - 60 * 60 * 1000);
    expect(latestFeedOptions()?.filters.createdAtMsTo).toBe(expectedEnd);
    expect(latestFeedOptions()?.filters.createdAtMsTo).toBeGreaterThan(now.getTime());

    vi.setSystemTime(new Date(2026, 7, 1, 23, 59, 37, 500));
    fireEvent.click(screen.getByRole("button", { name: /1小时内/ }));
    fireEvent.click(screen.getByRole("button", { name: "今天" }));
    expect(latestFeedOptions()?.filters.createdAtMsFrom).toBe(new Date(2026, 7, 1, 0, 0).getTime());
    expect(latestFeedOptions()?.filters.createdAtMsTo).toBe(new Date(2026, 7, 2, 0, 0).getTime());

    fireEvent.change(screen.getByLabelText("开始时间"), { target: { value: "2026-08-01T09:15" } });
    fireEvent.change(screen.getByLabelText("结束时间"), { target: { value: "2026-08-01T10:45" } });
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    expect(latestFeedOptions()?.filters.createdAtMsTo).toBeGreaterThan(
      latestFeedOptions()?.filters.createdAtMsFrom ?? 0
    );

    fireEvent.change(screen.getByLabelText("开始时间"), { target: { value: "2026-08-01T11:00" } });
    fireEvent.change(screen.getByLabelText("结束时间"), { target: { value: "2026-08-01T10:45" } });
    const error = screen.getByRole("alert");
    expect(error).toHaveTextContent("结束时间必须晚于开始时间");
    expect(screen.getByLabelText("开始时间")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("结束时间")).toHaveAttribute(
      "aria-describedby",
      "logs-time-range-error"
    );
  });

  it("keeps null-status active requests for neq while exact status filters hide them", () => {
    vi.useFakeTimers();
    traceStoreState.traces = [
      createTrace("trace-live"),
      createTrace("trace-ok", { summary: { status: 200 } }),
      createTrace("trace-error", { summary: { status: 524 } }),
    ];
    mockPageFeed({
      activeRequests: [activeRequest("active-live")],
    });
    renderWithProviders(<LogsPage />);
    openAdvancedFilters();

    fireEvent.change(screen.getByPlaceholderText("例：499 / 524 / !200 / >=400"), {
      target: { value: "!200" },
    });
    act(() => vi.advanceTimersByTime(300));
    expect(screen.getByTestId("active-count")).toHaveTextContent("1");
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-live,trace-error");

    fireEvent.change(screen.getByPlaceholderText("例：499 / 524 / !200 / >=400"), {
      target: { value: "200" },
    });
    act(() => vi.advanceTimersByTime(300));
    expect(screen.getByTestId("active-count")).toHaveTextContent("0");
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-ok");
  });

  it("opens a snapshot with one request and jumps directly with its exact totals", async () => {
    const realFeed = await vi.importActual<typeof import("../../hooks/useRequestLogsPageFeed")>(
      "../../hooks/useRequestLogsPageFeed"
    );
    vi.mocked(useRequestLogsPageFeed).mockImplementation(realFeed.useRequestLogsPageFeed);
    vi.mocked(requestLogsSnapshotPageAll).mockImplementation(async (_, snapshotId, page, pageSize) => ({
      items: [],
      snapshotId: snapshotId ?? "stable-snapshot",
      totalCount: 125,
      totalPages: 3,
      page,
      pageSize: pageSize ?? 50,
      expiresAtMs: Date.now() + 60_000,
    }));

    const { client } = renderWithProviders(<LogsPage />);
    await waitFor(() => expect(latestFeedOptions()?.snapshotId).toBe("stable-snapshot"));
    expect(requestLogsSnapshotPageAll).toHaveBeenCalledTimes(1);
    expect(requestLogsSnapshotPageAll).toHaveBeenNthCalledWith(1, expect.any(Object), null, 1, 50);
    expect(screen.getByRole("status")).toHaveTextContent("共 125 条");
    expect(screen.getByRole("spinbutton", { name: "跳转页码" })).toHaveValue(1);
    expect(screen.getByText("/ 3 页")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("spinbutton", { name: "跳转页码" }), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "跳转" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled()
    );
    expect(requestLogsSnapshotPageAll).toHaveBeenCalledTimes(2);
    expect(requestLogsSnapshotPageAll).toHaveBeenNthCalledWith(
      2, expect.any(Object), "stable-snapshot", 3, 50
    );

    fireEvent.change(screen.getByRole("spinbutton", { name: "跳转页码" }), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "跳转" }));
    const options = latestFeedOptions()!;
    const oldHistory = requestLogsKeys.snapshotPageAll(options.filters, "stable-snapshot", 3, 50, 0);
    expect(client.getQueryData(oldHistory)).toBeDefined();
    const refresh = createDeferred<RequestLogSnapshotPage>();
    vi.mocked(requestLogsSnapshotPageAll).mockReturnValueOnce(refresh.promise);
    let settled = false;
    act(() => {
      const pending = options.onRefreshSnapshot("live");
      expect(options.onRefreshSnapshot("foreground")).toBe(pending);
      void pending.then(() => { settled = true; });
    });
    await waitFor(() => expect(requestLogsSnapshotPageAll).toHaveBeenCalledTimes(3));
    expect(settled).toBe(false);
    expect(client.getQueryData(oldHistory)).toBeDefined();
    await act(async () => {
      refresh.resolve({
        items: [], snapshotId: "replacement", totalCount: 126,
        totalPages: 3, page: 1, pageSize: 50, expiresAtMs: Date.now() + 60_000,
      });
    });
    await waitFor(() => expect(latestFeedOptions()?.snapshotId).toBe("replacement"));
    expect(settled).toBe(true);
    expect(requestLogsSnapshotPageAll).toHaveBeenCalledTimes(3);
    expect(client.getQueryData(oldHistory)).toBeUndefined();
  });

  it("combines observation filters in snapshot requests and resets page and scroll freeze", async () => {
    const realFeed = await vi.importActual<typeof import("../../hooks/useRequestLogsPageFeed")>(
      "../../hooks/useRequestLogsPageFeed"
    );
    vi.mocked(useRequestLogsPageFeed).mockImplementation(realFeed.useRequestLogsPageFeed);
    let sequence = 0;
    vi.mocked(requestLogsSnapshotPageAll).mockImplementation(async (_, snapshotId, page, pageSize) => ({
      items: [],
      snapshotId: snapshotId ?? `observation-${++sequence}`,
      totalCount: 125,
      totalPages: 3,
      page,
      pageSize: pageSize ?? 50,
      expiresAtMs: Date.now() + 60_000,
    }));
    renderWithProviders(<LogsPage />);
    await waitFor(() => expect(latestFeedOptions()?.snapshotId).toBe("observation-1"));
    openAdvancedFilters();

    const goToPageTwoAndFreeze = async () => {
      fireEvent.change(screen.getByRole("spinbutton", { name: "跳转页码" }), {
        target: { value: "2" },
      });
      fireEvent.click(screen.getByRole("button", { name: "跳转" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "上一页" })).toBeEnabled());
      fireEvent.click(screen.getByRole("button", { name: "模拟离顶" }));
      expect(screen.getByTestId("activity-clock-now").textContent).not.toBe("");
    };
    await goToPageTwoAndFreeze();

    const filters = { hasImages: false, minUploadMs: null, minTtfbMs: null, truncatedOnly: false };
    for (const [label, next] of [
      ["含图片", { hasImages: true }],
      ["慢上传 ≥1s", { minUploadMs: 1000 }],
      ["慢首字 ≥3s", { minTtfbMs: 3000 }],
      ["输出截断", { truncatedOnly: true }],
    ] as const) {
      const button = screen.getByRole("button", { name: label });
      fireEvent.click(button);
      Object.assign(filters, next);
      expect(button).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("activity-clock-now").textContent).toBe("");
      expect(latestFeedOptions()).toMatchObject({ page: 1, preservePlaceholderPageData: false });
      await waitFor(() =>
        expect(requestLogsSnapshotPageAll).toHaveBeenLastCalledWith(
          expect.objectContaining(filters), null, 1, 50
        )
      );
    }
    await waitFor(() => expect(latestFeedOptions()?.snapshotId).toBe("observation-5"));
    await goToPageTwoAndFreeze();

    fireEvent.click(screen.getByRole("button", { name: /清空筛选.*4/ }));
    expect(latestFeedOptions()?.page).toBe(1);
    expect(screen.getByTestId("activity-clock-now").textContent).toBe("");
    expect(screen.getByRole("button", { name: "清空筛选" })).toBeDisabled();
    await waitFor(() =>
      expect(requestLogsSnapshotPageAll).toHaveBeenLastCalledWith(
        expect.objectContaining({
          hasImages: false, minUploadMs: null, minTtfbMs: null, truncatedOnly: false,
        }),
        null, 1, 50
      )
    );
  });

  it("matches observation filters against only completed realtime summaries", () => {
    const telemetry = {
      v: 1,
      payload: { image_count: 1 },
      timing: { upload_ms: 1000, first_output_ms: 9000 },
      response: { stop_reason: " MAX_TOKENS " },
    };
    traceStoreState.traces = [
      createTrace("pending"),
      createTrace("legacy", { summary: { ttfb_ms: 3000 } }),
      createTrace("matches", {
        summary: { ttfb_ms: 3000, request_telemetry_json: JSON.stringify(telemetry) },
      }),
      createTrace("missing-ttfb", {
        summary: { ttfb_ms: null, request_telemetry_json: JSON.stringify(telemetry) },
      }),
      createTrace("short-upload", {
        summary: {
          ttfb_ms: 3000,
          request_telemetry_json: JSON.stringify({ ...telemetry, timing: { upload_ms: 999 } }),
        },
      }),
      createTrace("not-truncated", {
        summary: {
          ttfb_ms: 3000,
          request_telemetry_json: JSON.stringify({ ...telemetry, response: { stop_reason: "stop" } }),
        },
      }),
    ];
    mockPageFeed({ activeRequests: [activeRequest("active")] });
    renderWithProviders(<LogsPage />);
    openAdvancedFilters();
    expect(screen.getByTestId("active-ids")).toHaveTextContent("active");
    fireEvent.click(screen.getByRole("button", { name: "慢首字 ≥3s" }));
    expect(screen.getByTestId("active-count")).toHaveTextContent("0");
    expect(screen.getByTestId("trace-ids").textContent).toBe("legacy,matches,short-upload,not-truncated");
    fireEvent.click(screen.getByRole("button", { name: "含图片" }));
    expect(screen.getByTestId("trace-ids").textContent).toBe("matches,short-upload,not-truncated");
    fireEvent.click(screen.getByRole("button", { name: "慢上传 ≥1s" }));
    expect(screen.getByTestId("trace-ids").textContent).toBe("matches,not-truncated");
    fireEvent.click(screen.getByRole("button", { name: "输出截断" }));
    expect(screen.getByTestId("trace-ids").textContent).toBe("matches");
  });

  it("navigates by any page number within the captured snapshot and displays totals", () => {
    vi.mocked(useRequestLogsPageFeed).mockImplementation((options) => {
      const ids = options.page === 1 ? [9, 7] : options.page === 3 ? [1] : [];
      return {
        requestLogs: ids.map((id) => createRequestLogSummary({ id })),
        snapshotId: options.snapshotId ?? "snapshot-1",
        totalCount: 5,
        totalPages: 3,
        page: options.page,
        activeRequests: [],
        activeRequestsAvailable: true,
        requestLogsLoading: false,
        requestLogsRefreshing: false,
        requestLogsPageFetching: false,
        requestLogsAvailable: true,
        requestLogsSnapshotExpired: false,
        refreshActiveRequests: vi.fn(),
        refreshRequestLogs: vi.fn(),
      };
    });
    renderWithProviders(<LogsPage />);

    expect(screen.getByTestId("page-log-ids")).toHaveTextContent("9,7");
    expect(screen.getByRole("status")).toHaveTextContent("共 5 条");
    expect(screen.getByText("本页 2 条")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "跳转页码" })).toHaveValue(1);
    expect(screen.getByText("/ 3 页")).toBeInTheDocument();
    expect(screen.getByTestId("request-log-order")).toHaveTextContent("source");

    fireEvent.change(screen.getByRole("spinbutton", { name: "跳转页码" }), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "跳转" }));
    expect(latestFeedOptions()?.page).toBe(3);
    expect(latestFeedOptions()?.snapshotId).toBe("snapshot-1");
    expect(screen.getByTestId("page-log-ids")).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    expect(latestFeedOptions()?.page).toBe(2);
  });

  it("resets the snapshot when CLI, page size, or manual refresh changes", () => {
    window.localStorage.setItem(LOGS_PAGE_SIZE_STORAGE_KEY, "100");
    renderWithProviders(<LogsPage />);
    expect(screen.getByRole("combobox", { name: "每页条数" })).toHaveValue("100");
    const initialRevision = latestFeedOptions()?.snapshotRevision ?? 0;
    const initialPresentationResetKey = Number(
      screen.getByTestId("presentation-reset-key").textContent
    );

    fireEvent.click(screen.getByRole("tab", { name: "Codex" }));
    expect(latestFeedOptions()?.filters.cliKey).toBe("codex");
    expect(latestFeedOptions()?.snapshotId).toBeNull();
    expect(latestFeedOptions()?.snapshotRevision).toBe(initialRevision + 1);
    expect(screen.getByTestId("presentation-reset-key")).toHaveTextContent(
      String(initialPresentationResetKey + 1)
    );

    fireEvent.change(screen.getByRole("combobox", { name: "每页条数" }), {
      target: { value: "200" },
    });
    expect(latestFeedOptions()?.limit).toBe(200);
    expect(latestFeedOptions()?.snapshotRevision).toBe(initialRevision + 2);
    expect(screen.getByTestId("presentation-reset-key")).toHaveTextContent(
      String(initialPresentationResetKey + 2)
    );
    expect(window.localStorage.getItem(LOGS_PAGE_SIZE_STORAGE_KEY)).toBe("200");

    fireEvent.click(screen.getByRole("button", { name: "刷新并重建分页" }));
    expect(latestFeedOptions()?.snapshotRevision).toBe(initialRevision + 3);
    expect(screen.getByTestId("presentation-reset-key")).toHaveTextContent(
      String(initialPresentationResetKey + 3)
    );
    expect(renderLogsPanel.mock.lastCall?.[0].displayOptions?.header).toBe(false);
    expect(screen.getAllByRole("button", { name: /刷新/ })).toHaveLength(1);
    act(() => { void latestFeedOptions()?.onRefreshSnapshot("live"); });
    expect(latestFeedOptions()?.snapshotRevision).toBe(initialRevision + 4);
    expect(latestFeedOptions()?.preservePlaceholderPageData).toBe(true);
    expect(screen.getByTestId("presentation-reset-key")).toHaveTextContent(
      String(initialPresentationResetKey + 3)
    );
  });

  it("keeps the filter bar visible when a short list would lose its scroll range", () => {
    renderWithProviders(<LogsPage />);
    const filters = document.getElementById("logs-filters")!;
    vi.spyOn(filters, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 100));

    reportScroll(48, 159);
    expect(document.getElementById("logs-filters")).toBe(filters);
    reportScroll(4, 159);
    expect(document.getElementById("logs-filters")).toBe(filters);
  });

  it("collapses filters on long lists, pins them on request, and unfreezes at the top", () => {
    renderWithProviders(<LogsPage />);
    openAdvancedFilters();
    const filters = document.getElementById("logs-filters")!;
    vi.spyOn(filters, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 100));
    const panel = screen.getByTestId("home-request-logs-panel");

    reportScroll(47, 200);
    expect(screen.getByLabelText("Status")).toBeInTheDocument();
    reportScroll(48, 200);
    expect(screen.queryByRole("tablist", { name: "CLI 过滤" })).not.toBeInTheDocument();
    expect(screen.getByTestId("activity-clock-now").textContent).not.toBe("");
    expect(screen.getByTestId("home-request-logs-panel")).toBe(panel);

    fireEvent.click(screen.getByRole("button", { name: "展开筛选" }));
    reportScroll(70, 300);
    expect(screen.getByRole("tablist", { name: "CLI 过滤" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Status")).not.toBeInTheDocument();
    expect(screen.getByTestId("activity-clock-now").textContent).not.toBe("");
    fireEvent.click(screen.getByRole("button", { name: "筛选" }));
    expect(screen.queryByRole("tablist", { name: "CLI 过滤" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "展开筛选" }));
    reportScroll(4, 300);
    expect(screen.getByTestId("activity-clock-now").textContent).toBe("");
    expect(screen.getByRole("tablist", { name: "CLI 过滤" })).toBeInTheDocument();
    reportScroll(48, 300);
    expect(screen.getByRole("button", { name: "展开筛选" })).toBeInTheDocument();
    reportScroll(0, 300);
    expect(screen.getByRole("tablist", { name: "CLI 过滤" })).toBeInTheDocument();
    expect(screen.getByTestId("home-request-logs-panel")).toBe(panel);
  });

  it("freezes the complete reading projection away from the top and reveals buffered requests", () => {
    let feedState: {
      requestLogs: ReturnType<typeof useRequestLogsPageFeed>["requestLogs"];
      totalCount: number;
      activeRequests: ActiveRequestSnapshotItem[];
    } = {
      requestLogs: [createRequestLogSummary({ id: 120 })],
      totalCount: 120,
      activeRequests: [activeRequest("active-old")],
    };
    traceStoreState.traces = [createTrace("trace-old")];
    vi.mocked(useRequestLogsPageFeed).mockImplementation(
      (options) =>
        ({
          requestLogs: feedState.requestLogs,
          snapshotId: options.snapshotId ?? "snapshot-live",
          totalCount: feedState.totalCount,
          totalPages: 3,
          page: options.page,
          activeRequests: feedState.activeRequests,
          activeRequestsAvailable: true,
          requestLogsLoading: false,
          requestLogsRefreshing: false,
          requestLogsPageFetching: false,
          requestLogsAvailable: true,
          requestLogsSnapshotExpired: false,
          refreshActiveRequests: vi.fn(),
          refreshRequestLogs: vi.fn(),
        })
    );
    renderWithProviders(<LogsPage />);
    const initialRevision = latestFeedOptions()?.snapshotRevision ?? 0;

    fireEvent.click(screen.getByRole("button", { name: "模拟离顶" }));
    expect(screen.getByTestId("activity-clock-now").textContent).not.toBe("");

    feedState = {
      requestLogs: [123, 122].map((id) => createRequestLogSummary({ id })),
      totalCount: 123,
      activeRequests: [activeRequest("active-new", "codex")],
    };
    traceStoreState.traces = [createTrace("trace-new", { cli_key: "codex" })];
    act(() => { void latestFeedOptions()?.onRefreshSnapshot("live"); });

    expect(latestFeedOptions()?.snapshotRevision).toBe(initialRevision + 1);
    expect(screen.getByTestId("page-log-ids")).toHaveTextContent("120");
    expect(screen.getByTestId("active-ids")).toHaveTextContent("active-old");
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-old");
    expect(screen.getByTestId("pending-new-request-count")).toHaveTextContent("3");

    fireEvent.click(screen.getByRole("button", { name: "显示新请求" }));

    expect(latestFeedOptions()?.snapshotRevision).toBe(initialRevision + 2);
    expect(latestFeedOptions()?.snapshotId).toBe("snapshot-live");
    expect(screen.getByTestId("page-log-ids")).toHaveTextContent("123,122");
    expect(screen.getByTestId("active-ids")).toHaveTextContent("active-new");
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-new");
    expect(screen.getByTestId("pending-new-request-count")).toHaveTextContent("0");
    expect(screen.getByTestId("activity-clock-now")).toHaveTextContent("");
  });

  it("falls back to 50 when the stored page size is unsupported", () => {
    window.localStorage.setItem(LOGS_PAGE_SIZE_STORAGE_KEY, "75");
    renderWithProviders(<LogsPage />);

    expect(screen.getByRole("combobox", { name: "每页条数" })).toHaveValue("50");
    expect(latestFeedOptions()?.limit).toBe(50);
  });

  it("keeps active cards separate from the persisted page-size count", () => {
    mockPageFeed({
      requestLogs: Array.from({ length: 50 }, (_, index) => createRequestLogSummary({ id: 100 - index })),
      totalCount: 50,
      activeRequests: [activeRequest("active-1"), activeRequest("active-2")],
    });
    renderWithProviders(<LogsPage />);

    expect(screen.getByTestId("page-log-ids").textContent?.split(",")).toHaveLength(50);
    expect(screen.getByTestId("active-count")).toHaveTextContent("2");
    expect(screen.getByText("本页 50 条")).toBeInTheDocument();
  });

  it("filters live traces with path, time, and stream-internal-error semantics", () => {
    vi.useFakeTimers();
    traceStoreState.traces = [
      createTrace("trace-stream", {
        first_seen_ms: new Date("2026-08-01T09:30").getTime(),
        summary: {
          status: 200,
          attempts: [{
            provider_id: 1,
            provider_name: "Provider A",
            base_url: "https://example.com",
            outcome: "failed",
            upstream_sent: true,
            status: 200,
            requested_upstream_model: null,
            stream_internal_error: {
              event_type: "error",
              error_type: null,
              error_code: null,
              message: null,
              classification: "error",
              matched_keyword: null,
              disposition: "observed",
              truncated: false,
            },
          }],
        },
      }),
      createTrace("trace-health", {
        method: "GET",
        path: "/health",
        first_seen_ms: new Date("2026-08-01T09:45").getTime(),
      }),
    ];
    renderWithProviders(<LogsPage />);
    fireEvent.click(screen.getByRole("tab", { name: "流内错误" }));
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-stream");

    fireEvent.click(screen.getByRole("button", { name: /全部时间/ }));
    fireEvent.change(screen.getByLabelText("开始时间"), { target: { value: "2026-08-01T09:00" } });
    fireEvent.change(screen.getByLabelText("结束时间"), { target: { value: "2026-08-01T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-stream");
  });

  it("toggles internal probes across request logs, active requests, and traces, and resets to default on", () => {
    traceStoreState.traces = [
      createTrace("trace-user", { internal_source: null }),
      createTrace("trace-iq", { internal_source: "iq_test" }),
    ];
    mockPageFeed({
      requestLogs: [
        createRequestLogSummary({ id: 10, internal_source: null }),
        createRequestLogSummary({ id: 11, internal_source: "availability_probe" }),
      ],
      activeRequests: [
        activeRequest("active-user"),
        { ...activeRequest("active-probe"), internal_source: "iq_fingerprint" },
      ],
    });
    renderWithProviders(<LogsPage />);

    const probeToggle = screen.getByRole("button", { name: "显示探测与测试" });
    expect(probeToggle).toHaveAttribute("aria-pressed", "true");
    expect(latestFeedOptions()?.filters.excludeInternalProbes).toBe(false);
    expect(screen.getByTestId("page-log-ids")).toHaveTextContent("10,11");
    expect(screen.getByTestId("active-ids")).toHaveTextContent("active-user,active-probe");
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-user,trace-iq");

    fireEvent.click(probeToggle);
    expect(probeToggle).toHaveAttribute("aria-pressed", "false");
    expect(latestFeedOptions()?.filters.excludeInternalProbes).toBe(true);
    expect(screen.getByTestId("page-log-ids")).toHaveTextContent("10");
    expect(screen.getByTestId("active-ids")).toHaveTextContent("active-user");
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-user");

    fireEvent.click(screen.getByRole("button", { name: /清空筛选.*1/ }));
    expect(probeToggle).toHaveAttribute("aria-pressed", "true");
    expect(latestFeedOptions()?.filters.excludeInternalProbes).toBe(false);
    expect(screen.getByTestId("page-log-ids")).toHaveTextContent("10,11");
    expect(screen.getByTestId("active-ids")).toHaveTextContent("active-user,active-probe");
    expect(screen.getByTestId("trace-ids")).toHaveTextContent("trace-user,trace-iq");
  });
});
