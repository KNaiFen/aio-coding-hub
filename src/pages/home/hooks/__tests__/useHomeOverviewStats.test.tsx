import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gatewayEventNames } from "../../../../constants/gatewayEvents";
import { subscribeGatewayEvent } from "../../../../services/gateway/gatewayEventBus";
import { createRequestLogSummary } from "../../../../services/gateway/requestLogFixtures";
import {
  HOME_USAGE_DAY_START_HOUR_STORAGE_KEY,
  writeHomeUsageDayStartHourToStorage,
} from "../../../../services/home/homeUsageDayBoundary";
import {
  usageLeaderboardV2,
  usageSummaryV2,
  type UsageLeaderboardRow,
  type UsageSummary,
} from "../../../../services/usage/usage";
import { createDeferred } from "../../../../test/utils/deferred";
import { createQueryWrapper, createTestQueryClient } from "../../../../test/utils/reactQuery";
import { useHomeOverviewStats } from "../useHomeOverviewStats";

vi.mock(import("../../../../services/usage/usage"), async (importOriginal) => ({
  ...(await importOriginal()),
  usageSummaryV2: vi.fn(),
  usageLeaderboardV2: vi.fn(),
}));

vi.mock("../../../../services/gateway/gatewayEventBus", () => ({
  subscribeGatewayEvent: vi.fn(() => ({
    ready: Promise.resolve(),
    unsubscribe: vi.fn(),
  })),
}));

const SUMMARY: UsageSummary = {
  requests_total: 3,
  requests_with_usage: 2,
  requests_success: 2,
  requests_failed: 1,
  cost_covered_success: 1,
  total_duration_ms: 2400,
  avg_duration_ms: 800,
  avg_ttfb_ms: 350,
  avg_output_tokens_per_second: 10,
  input_tokens: 90,
  output_tokens: 15,
  io_total_tokens: 105,
  total_tokens: 165,
  cache_read_input_tokens: 50,
  cache_creation_input_tokens: 10,
  cache_creation_5m_input_tokens: 10,
  cache_creation_1h_input_tokens: 0,
};

function cliRow(key: string, overrides: Partial<UsageLeaderboardRow> = {}): UsageLeaderboardRow {
  return {
    key,
    name: key,
    requests_total: 1,
    requests_failed: 0,
    requests_success: 1,
    total_duration_ms: 800,
    first_request_created_at_ms: null,
    last_request_created_at_ms: null,
    input_tokens: 90,
    output_tokens: 15,
    io_total_tokens: 105,
    cache_creation_input_tokens: 10,
    cache_read_input_tokens: 50,
    total_tokens: 165,
    avg_duration_ms: 800,
    avg_ttfb_ms: 350,
    avg_output_tokens_per_second: 10,
    cost_usd: null,
    ...overrides,
  };
}

const OPTIONS = {
  overviewActive: true,
  foregroundActive: true,
  requestLogs: [],
  cliPriorityOrder: ["codex", "claude", "gemini", "grok"] as const,
  devPreviewEnabled: false,
};

function signal(phase: "start" | "complete") {
  const [event, handler] = vi.mocked(subscribeGatewayEvent).mock.lastCall!;
  expect(event).toBe(gatewayEventNames.requestSignal);
  void handler({
    phase,
    trace_id: "test",
    cli_key: "codex",
    session_id: null,
    requested_model: null,
    ts: Date.now(),
  });
}

describe("useHomeOverviewStats", () => {
  beforeEach(() => {
    localStorage.removeItem(HOME_USAGE_DAY_START_HOUR_STORAGE_KEY);
    vi.mocked(usageSummaryV2).mockResolvedValue(SUMMARY);
    vi.mocked(usageLeaderboardV2).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.removeItem(HOME_USAGE_DAY_START_HOUR_STORAGE_KEY);
  });

  it("loads three aggregates, merges CLI keys in priority order and leaves history independent of day start", async () => {
    writeHomeUsageDayStartHourToStorage(5);
    vi.mocked(usageLeaderboardV2).mockImplementation(async (_scope, period) =>
      period === "daily"
        ? [cliRow("claude", { requests_total: 2 }), cliRow("codex", { cost_usd: 0 })]
        : [
            cliRow("gemini", { requests_total: 12, input_tokens: 300, cost_usd: 2.5 }),
            cliRow("claude", {
              requests_total: 20,
              input_tokens: 50,
              cache_creation_input_tokens: 40,
              cache_read_input_tokens: 60,
            }),
            cliRow("grok", {
              requests_total: 0,
              requests_success: 0,
              input_tokens: 0,
              output_tokens: 0,
              io_total_tokens: 0,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
              total_tokens: 0,
            }),
          ]
    );
    const { result } = renderHook(() => useHomeOverviewStats(OPTIONS), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });
    await waitFor(() => expect(result.current.platformRows.map((row) => row.cliKey)).toEqual([
      "codex", "claude", "gemini",
    ]));

    expect(usageSummaryV2).toHaveBeenCalledOnce();
    expect(usageSummaryV2).toHaveBeenCalledWith(
      "daily",
      expect.objectContaining({ dayStartHour: 5, excludeCx2CcGatewayBridge: true })
    );
    expect(usageLeaderboardV2).toHaveBeenCalledTimes(2);
    expect(usageLeaderboardV2).toHaveBeenCalledWith(
      "cli", "daily", expect.objectContaining({ dayStartHour: 5, excludeCx2CcGatewayBridge: true })
    );
    expect(usageLeaderboardV2).toHaveBeenCalledWith(
      "cli", "allTime", expect.objectContaining({ dayStartHour: null, excludeCx2CcGatewayBridge: true })
    );
    expect(result.current.todayCostUsd).toBe(0);
    expect(result.current.allTimeCostUsd).toBe(2.5);
    expect(result.current.todayCacheHitRate).toBeCloseTo(50 / 150);
    expect(result.current.platformRows[1]).toMatchObject({
      todayCostUsd: null, allTimeCostUsd: null, allTimeRequests: 20,
    });

    act(() => result.current.setDetailPeriod("allTime"));
    expect(result.current.detail).toMatchObject({ costUsd: 2.5, requests_total: 32 });
    expect(result.current.allTimeCacheHitRate).toBeCloseTo(110 / (350 + 50 + 110));
    expect(usageLeaderboardV2).toHaveBeenCalledTimes(2);
    act(() => writeHomeUsageDayStartHourToStorage(7));
    await waitFor(() => expect(usageSummaryV2).toHaveBeenLastCalledWith(
      "daily", expect.objectContaining({ dayStartHour: 7 })
    ));
    expect(vi.mocked(usageLeaderboardV2).mock.calls.filter(([, period]) => period === "allTime"))
      .toHaveLength(1);
  });

  it("does not show weekly placeholder numbers under the monthly label", async () => {
    const monthly = createDeferred<UsageLeaderboardRow[]>();
    vi.mocked(usageLeaderboardV2).mockImplementation(async (_scope, period) => {
      if (period === "monthly") return monthly.promise;
      return period === "weekly" ? [cliRow("claude", { requests_failed: 9, requests_total: 24 })] : [];
    });
    const { result } = renderHook(() => useHomeOverviewStats(OPTIONS), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });

    act(() => result.current.setDetailPeriod("weekly"));
    await waitFor(() => expect(result.current.detail).toMatchObject({
      requests_total: 24, requests_failed: 9, costUsd: null,
    }));
    act(() => result.current.setDetailPeriod("monthly"));
    expect(result.current.detailLoading).toBe(true);
    expect(result.current.detail.requests_total).not.toBe(24);

    monthly.resolve([]);
    await waitFor(() => expect(result.current.detailLoading).toBe(false));
    expect(result.current.detail).toMatchObject({ requests_total: 0, costUsd: 0 });
  });

  it("uses preview statistics only when all real aggregates are empty", async () => {
    vi.mocked(usageSummaryV2).mockResolvedValue({ ...SUMMARY, requests_total: 0 });
    const { result, rerender } = renderHook(
      ({ devPreviewEnabled }) => useHomeOverviewStats({ ...OPTIONS, devPreviewEnabled }),
      {
        initialProps: { devPreviewEnabled: true },
        wrapper: createQueryWrapper(createTestQueryClient()),
      }
    );
    await waitFor(() => expect(result.current.platformRows).toHaveLength(2));
    expect(result.current.todayRequestsTotal).toBeGreaterThan(0);
    expect(result.current.todayCostUsd).toBeGreaterThan(0);

    rerender({ devPreviewEnabled: false });
    expect(result.current.platformRows).toHaveLength(0);
    expect(result.current.todayCostUsd).toBe(0);
    expect(result.current.allTimeCacheHitRate).toBeNaN();
  });

  it("coalesces completed work across backgrounding and keeps historical refresh separate", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const { result, rerender } = renderHook(
      ({ foregroundActive }) => useHomeOverviewStats({ ...OPTIONS, foregroundActive }),
      {
        initialProps: { foregroundActive: true },
        wrapper: createQueryWrapper(createTestQueryClient()),
      }
    );
    await act(async () => vi.advanceTimersByTimeAsync(1));
    act(() => result.current.setDetailPeriod("weekly"));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(usageLeaderboardV2).toHaveBeenCalledTimes(3);

    signal("start");
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(usageSummaryV2).toHaveBeenCalledTimes(1);
    signal("complete");
    visibility.mockReturnValue("hidden");
    rerender({ foregroundActive: false });
    signal("complete");
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(usageSummaryV2).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue("visible");
    rerender({ foregroundActive: true });
    window.dispatchEvent(new Event("focus"));
    await act(async () => vi.advanceTimersByTimeAsync(5_999));
    expect(usageSummaryV2).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(usageSummaryV2).toHaveBeenCalledTimes(2);
    expect(vi.mocked(usageLeaderboardV2).mock.calls.map(([, period]) => period).sort()).toEqual([
      "allTime", "daily", "daily", "weekly", "weekly",
    ]);

    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    window.dispatchEvent(new Event("focus"));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(usageSummaryV2).toHaveBeenCalledTimes(2);
    expect(usageLeaderboardV2).toHaveBeenLastCalledWith("cli", "allTime", expect.anything());

    act(() => result.current.refreshStats());
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(usageSummaryV2).toHaveBeenCalledTimes(3);
    expect(vi.mocked(usageLeaderboardV2).mock.calls.filter(([, period]) => period === "allTime"))
      .toHaveLength(3);
  });

  it("counts only recent terminal samples and expires each at its own minute boundary", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
    const now = Date.now();
    const requestLogs = [
      createRequestLogSummary({ created_at_ms: now - 59_000, total_tokens: 150, input_tokens: 999 }),
      createRequestLogSummary({
        created_at_ms: now - 5_000,
        status: null,
        error_code: "test",
        effective_input_tokens: 10,
        input_tokens: 40,
        output_tokens: 20,
        cache_creation_input_tokens: 8,
        cache_read_input_tokens: 12,
      }),
      createRequestLogSummary({ created_at_ms: now - 60_001, total_tokens: 999 }),
      createRequestLogSummary({ status: null, is_interrupted: false, total_tokens: 999 }),
      createRequestLogSummary({ is_interrupted: true, total_tokens: 999 }),
      createRequestLogSummary({ excluded_from_stats: true, total_tokens: 999 }),
    ];
    const { result } = renderHook(() => useHomeOverviewStats({ ...OPTIONS, requestLogs }), {
      wrapper: createQueryWrapper(createTestQueryClient()),
    });

    expect(result.current).toMatchObject({ rpm: 2, tpm: 200 });
    await act(async () => vi.advanceTimersByTimeAsync(1050));
    expect(result.current).toMatchObject({ rpm: 1, tpm: 50 });
    await act(async () => vi.advanceTimersByTimeAsync(54_000));
    expect(result.current).toMatchObject({ rpm: 0, tpm: 0 });
  });
});
