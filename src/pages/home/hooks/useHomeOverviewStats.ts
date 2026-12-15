import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { gatewayEventNames } from "../../../constants/gatewayEvents";
import {
  PREVIEW_ALL_TIME_CLI_USAGE,
  PREVIEW_DAILY_CLI_USAGE,
  PREVIEW_DAILY_SUMMARY,
} from "../../../components/home/previewOverviewData";
import { useCoalescedAsyncRefresh } from "../../../hooks/useCoalescedAsyncRefresh";
import { useWindowForeground } from "../../../hooks/useWindowForeground";
import { useUsageLeaderboardV2Query, useUsageSummaryV2Query } from "../../../query/usage";
import { logToConsole } from "../../../services/consoleLog";
import { subscribeGatewayEvent } from "../../../services/gateway/gatewayEventBus";
import { normalizeGatewayRequestSignalEvent } from "../../../services/gateway/gatewayEvents";
import type { RequestLogSummary } from "../../../services/gateway/requestLogs";
import {
  isPersistedRequestLogTerminal,
  isRequestSignalComplete,
  requestLogCreatedAtMs,
} from "../../../services/gateway/requestLogState";
import {
  readHomeUsageDayStartHourFromStorage,
  subscribeHomeUsageDayStartHour,
} from "../../../services/home/homeUsageDayBoundary";
import type { CliKey } from "../../../services/providers/providers";
import type { UsageLeaderboardRow } from "../../../services/usage/usage";
import { computeCacheHitRate } from "../../../utils/cacheRateMetrics";

type AdditiveUsage = Pick<
  UsageLeaderboardRow,
  | "requests_total"
  | "requests_failed"
  | "input_tokens"
  | "output_tokens"
  | "cache_creation_input_tokens"
  | "cache_read_input_tokens"
  | "total_tokens"
>;

type CliUsage = AdditiveUsage & Pick<UsageLeaderboardRow, "key" | "cost_usd">;
type DetailUsage = AdditiveUsage & { costUsd: number | null };
export type HomeOverviewDetailPeriod = "daily" | "weekly" | "monthly" | "allTime";

const EMPTY_USAGE: AdditiveUsage = {
  requests_total: 0,
  requests_failed: 0,
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  total_tokens: 0,
};
const USAGE_FILTERS = {
  startTs: null,
  endTs: null,
  cliKey: null,
  providerId: null,
  excludeCx2CcGatewayBridge: true,
};
const LIVE_WINDOW_MS = 60_000;

function aggregateCliUsage(rows: readonly CliUsage[] = []): DetailUsage {
  const total = { ...EMPTY_USAGE };
  let costUsd: number | null = null;
  for (const row of rows) {
    total.requests_total += row.requests_total;
    total.requests_failed += row.requests_failed;
    total.input_tokens += row.input_tokens;
    total.output_tokens += row.output_tokens;
    total.cache_creation_input_tokens += row.cache_creation_input_tokens;
    total.cache_read_input_tokens += row.cache_read_input_tokens;
    total.total_tokens += row.total_tokens;
    if (row.cost_usd != null && Number.isFinite(row.cost_usd)) {
      costUsd = (costUsd ?? 0) + row.cost_usd;
    }
  }
  return { ...total, costUsd: costUsd ?? (total.requests_total === 0 ? 0 : null) };
}

function cacheHitRate(usage: AdditiveUsage) {
  return computeCacheHitRate(
    usage.input_tokens,
    usage.cache_creation_input_tokens,
    usage.cache_read_input_tokens
  );
}

function buildPlatforms(
  cliPriorityOrder: readonly CliKey[],
  dailyRows: readonly CliUsage[] = [],
  allTimeRows: readonly CliUsage[] = []
) {
  const todayByCli = new Map(dailyRows.map((row) => [row.key, row]));
  const allTimeByCli = new Map(allTimeRows.map((row) => [row.key, row]));
  const ranks = new Map<string, number>(cliPriorityOrder.map((key, index) => [key, index]));
  const keys = [...new Set([...todayByCli.keys(), ...allTimeByCli.keys()])];

  return keys
    .sort((a, b) => (ranks.get(a) ?? ranks.size) - (ranks.get(b) ?? ranks.size))
    .flatMap((cliKey) => {
      const today = todayByCli.get(cliKey);
      const history = allTimeByCli.get(cliKey);
      if (!today?.requests_total && !history?.requests_total) return [];
      return [
        {
          cliKey,
          todayCostUsd: today ? today.cost_usd : 0,
          allTimeCostUsd: history ? history.cost_usd : 0,
          allTimeRequests: history?.requests_total ?? 0,
          allTimeTotalTokens: history?.total_tokens ?? 0,
        },
      ];
    });
}

function useLiveUsage(requestLogs: readonly RequestLogSummary[], enabled: boolean) {
  const [version, tick] = useReducer((n: number) => n + 1, 0);
  const nowMs = Date.now();
  let rpm = 0;
  let tpm = 0;
  let oldest = Infinity;
  if (enabled) {
    for (const log of requestLogs) {
      if (log.excluded_from_stats || log.is_interrupted || !isPersistedRequestLogTerminal(log)) {
        continue;
      }
      const createdAtMs = requestLogCreatedAtMs(log);
      if (createdAtMs < nowMs - LIVE_WINDOW_MS) continue;
      rpm += 1;
      oldest = Math.min(oldest, createdAtMs);
      tpm +=
        log.total_tokens ??
        (log.effective_input_tokens ?? log.input_tokens ?? 0) +
          (log.output_tokens ?? 0) +
          (log.cache_creation_input_tokens ??
            (log.cache_creation_5m_input_tokens ?? 0) +
              (log.cache_creation_1h_input_tokens ?? 0)) +
          (log.cache_read_input_tokens ?? 0);
    }
  }

  useEffect(() => {
    if (oldest === Infinity) return;
    const timer = globalThis.setTimeout(tick, Math.max(0, oldest + LIVE_WINDOW_MS + 50 - Date.now()));
    return () => globalThis.clearTimeout(timer);
  }, [oldest, version]);

  return { rpm, tpm };
}

export function useHomeOverviewStats({
  overviewActive,
  foregroundActive,
  requestLogs,
  cliPriorityOrder,
  devPreviewEnabled,
}: {
  overviewActive: boolean;
  foregroundActive: boolean;
  requestLogs: readonly RequestLogSummary[];
  cliPriorityOrder: readonly CliKey[];
  devPreviewEnabled: boolean;
}) {
  const dayStartHour = useSyncExternalStore(
    subscribeHomeUsageDayStartHour,
    readHomeUsageDayStartHourFromStorage,
    readHomeUsageDayStartHourFromStorage
  );
  const [detailPeriod, setDetailPeriod] = useState<HomeOverviewDetailPeriod>("daily");
  const periodic = detailPeriod === "weekly" || detailPeriod === "monthly";
  const dailyInput = { ...USAGE_FILTERS, dayStartHour };
  const overviewQueryOptions = { enabled: overviewActive, cacheScope: "homeOverview" } as const;
  const dailySummaryQuery = useUsageSummaryV2Query("daily", dailyInput, overviewQueryOptions);
  const dailyCliQuery = useUsageLeaderboardV2Query(
    "cli",
    "daily",
    { ...dailyInput, limit: null },
    overviewQueryOptions
  );
  const allTimeCliQuery = useUsageLeaderboardV2Query(
    "cli",
    "allTime",
    { ...USAGE_FILTERS, dayStartHour: null, limit: null },
    overviewQueryOptions
  );
  const periodCliQuery = useUsageLeaderboardV2Query(
    "cli",
    detailPeriod === "monthly" ? "monthly" : "weekly",
    { ...dailyInput, limit: null },
    { ...overviewQueryOptions, enabled: overviewActive && periodic }
  );
  const refreshActive = overviewActive && foregroundActive;
  const dirty = useRef(false);
  const { clearQueued, flush, schedule } = useCoalescedAsyncRefresh<
    "complete" | "foreground" | "manual"
  >({
    enabled: refreshActive,
    delayMs: 6_000,
    task: async () => {
      if (document.visibilityState === "hidden") return;
      dirty.current = false;
      await Promise.all([
        dailySummaryQuery.refetch({ cancelRefetch: false }),
        dailyCliQuery.refetch({ cancelRefetch: false }),
        ...(periodic ? [periodCliQuery.refetch({ cancelRefetch: false })] : []),
      ]);
    },
    onError: (error, source) => {
      logToConsole("warn", "首页用量统计刷新失败", { source, error: String(error) });
    },
  });

  useEffect(() => {
    if (!overviewActive) return;
    const subscription = subscribeGatewayEvent(gatewayEventNames.requestSignal, (payload) => {
      if (!isRequestSignalComplete(normalizeGatewayRequestSignalEvent(payload))) return;
      if (dirty.current) return;
      dirty.current = true;
      if (document.visibilityState === "visible") schedule("complete");
    });
    // The event bus logs subscription failures before rejecting.
    void subscription.ready.catch(subscription.unsubscribe);
    return subscription.unsubscribe;
  }, [overviewActive, schedule]);

  useEffect(() => {
    if (!overviewActive) dirty.current = false;
    if (refreshActive && dirty.current) schedule("foreground");
  }, [overviewActive, refreshActive, schedule]);

  useWindowForeground({
    enabled: overviewActive,
    onForeground: () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - allTimeCliQuery.dataUpdatedAt >= 60_000) {
        void allTimeCliQuery.refetch({ cancelRefetch: false });
      }
    },
  });

  function refreshStats() {
    clearQueued();
    void flush("manual");
    void allTimeCliQuery.refetch({ cancelRefetch: false });
  }

  const dailySummaryLoading = dailySummaryQuery.isLoading || dailySummaryQuery.isPlaceholderData;
  const dailyCliLoading = dailyCliQuery.isLoading || dailyCliQuery.isPlaceholderData;
  const periodLoading = periodCliQuery.isLoading || periodCliQuery.isPlaceholderData;
  const periodRows = periodic && !periodLoading ? periodCliQuery.data : undefined;
  const dailyRows = dailyCliLoading ? undefined : dailyCliQuery.data;
  const allTimeRows = allTimeCliQuery.data;
  const summary = dailySummaryLoading ? undefined : dailySummaryQuery.data;
  const showPreview =
    devPreviewEnabled &&
    !dailySummaryLoading &&
    !dailyCliLoading &&
    !allTimeCliQuery.isLoading &&
    !summary?.requests_total &&
    ![dailyRows, allTimeRows, periodRows].some((rows) => rows?.some((row) => row.requests_total));
  const displayedSummary = showPreview ? PREVIEW_DAILY_SUMMARY : summary;
  const today = displayedSummary ?? EMPTY_USAGE;
  const displayedDailyRows = showPreview ? PREVIEW_DAILY_CLI_USAGE : dailyRows;
  const displayedAllTimeRows = showPreview ? PREVIEW_ALL_TIME_CLI_USAGE : allTimeRows;
  const todayCostUsd = displayedDailyRows ? aggregateCliUsage(displayedDailyRows).costUsd : null;
  const allTime = aggregateCliUsage(displayedAllTimeRows);
  const detailLoading = periodic
    ? periodLoading
    : detailPeriod === "allTime"
      ? allTimeCliQuery.isLoading
      : dailySummaryLoading || dailyCliLoading;
  const detail = periodic
    ? aggregateCliUsage(showPreview ? displayedDailyRows : periodRows)
    : detailPeriod === "allTime"
      ? allTime
      : { ...today, costUsd: todayCostUsd };
  const liveUsage = useLiveUsage(requestLogs, overviewActive);

  return {
    todayCostUsd,
    allTimeCostUsd: displayedAllTimeRows ? allTime.costUsd : null,
    todayCacheHitRate: cacheHitRate(today),
    allTimeCacheHitRate: cacheHitRate(allTime),
    todayCacheRead: displayedSummary?.cache_read_input_tokens ?? null,
    todayRequestsTotal: displayedSummary?.requests_total ?? null,
    todayRequestsFailed: today.requests_failed,
    todayAvgTtfbMs: displayedSummary?.avg_ttfb_ms,
    ...liveUsage,
    detail,
    detailLoading,
    detailPeriod,
    setDetailPeriod,
    platformRows: buildPlatforms(cliPriorityOrder, displayedDailyRows, displayedAllTimeRows),
    refreshStats,
  };
}

export type HomeOverviewStats = ReturnType<typeof useHomeOverviewStats>;
