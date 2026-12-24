import { useCallback, useEffect, useMemo, useRef } from "react";
import { gatewayEventNames } from "../constants/gatewayEvents";
import {
  useActiveRequestLogsSnapshotQuery,
  useRequestLogsIncrementalRefreshMutation,
  useRequestLogsListAllQuery,
} from "../query/requestLogs";
import { logToConsole } from "../services/consoleLog";
import { subscribeGatewayEvent } from "../services/gateway/gatewayEventBus";
import { normalizeGatewayRequestSignalEvent } from "../services/gateway/gatewayEvents";
import { isRequestSignalComplete } from "../services/gateway/requestLogState";
import { requestLogGetByTraceId } from "../services/gateway/requestLogs";
import { reconcileTraceFromRequestLog } from "../services/gateway/traceStore";
import { useCoalescedAsyncRefresh } from "./useCoalescedAsyncRefresh";
import { useDocumentVisibility } from "./useDocumentVisibility";
import { useWindowForeground } from "./useWindowForeground";

const TRACE_RECONCILIATION_MAX_DELAY_MS = 30_000;
const TRACE_RECONCILIATION_MAX_ATTEMPTS = 10;

type UseRequestLogsFeedOptions = {
  limit: number;
  enabled?: boolean;
  pollWhenActive?: boolean;
  liveUpdatesEnabled?: boolean;
  liveUpdateIntervalMs?: number | false;
  refreshOnForeground?: boolean;
  foregroundThrottleMs?: number;
  excludeInternalProbes?: boolean;
};

const ACTIVE_REQUEST_SIGNAL_REFRESH_WINDOW_MS = 200;

function resolveSignalRefreshWindowMs(input: number | false | undefined) {
  if (input === false) return 400;
  if (!Number.isFinite(input) || input == null) return 400;
  return Math.max(200, Math.min(2_000, Math.trunc(input)));
}

function resolveTraceReconciliationRetryDelayMs(baseDelayMs: number, attempt: number) {
  const multiplier = 2 ** Math.min(Math.max(0, attempt), 6);
  return Math.min(TRACE_RECONCILIATION_MAX_DELAY_MS, baseDelayMs * multiplier);
}

export function useRequestLogsFeed({
  limit,
  enabled = true,
  pollWhenActive,
  liveUpdatesEnabled = false,
  liveUpdateIntervalMs = false,
  refreshOnForeground = false,
  foregroundThrottleMs = 1000,
  excludeInternalProbes = false,
}: UseRequestLogsFeedOptions) {
  const foregroundActive = useDocumentVisibility();
  const requestLogsQuery = useRequestLogsListAllQuery(limit, { enabled, excludeInternalProbes });
  const activeRequestsQuery = useActiveRequestLogsSnapshotQuery({
    enabled,
    pollWhenActive: enabled && foregroundActive && pollWhenActive === true,
  });
  const incrementalRefreshMutation = useRequestLogsIncrementalRefreshMutation(
    limit,
    excludeInternalProbes
  );
  const liveRefreshEnabled = enabled && liveUpdatesEnabled && foregroundActive;
  const signalSubscriptionEnabled = enabled && liveUpdatesEnabled;
  const liveRefreshWindowMs = resolveSignalRefreshWindowMs(liveUpdateIntervalMs);
  const dirty = useRef({ activeRequests: false, logs: false });
  const pendingTraceReconciliationIdsRef = useRef(new Set<string>());
  const traceReconciliationAttemptsRef = useRef(new Map<string, number>());
  const traceReconciliationTimerRef = useRef<number | null>(null);
  const traceReconciliationInFlightRef = useRef(false);
  const traceReconciliationGenerationRef = useRef(0);
  const scheduleTraceReconciliationRef = useRef<(delayMs?: number) => void>(() => {});
  const refreshActiveRequests = useCallback(
    () => activeRequestsQuery.refetch(),
    [activeRequestsQuery]
  );
  const { schedule: scheduleActiveRequestsRefresh } = useCoalescedAsyncRefresh<
    "start" | "complete",
    unknown
  >({
    enabled: liveRefreshEnabled,
    delayMs: ACTIVE_REQUEST_SIGNAL_REFRESH_WINDOW_MS,
    task: async () => {
      if (document.visibilityState === "hidden") return;
      dirty.current.activeRequests = false;
      await refreshActiveRequests();
    },
    onError: (error) => {
      logToConsole("warn", "刷新进行中请求快照失败", { limit, error: String(error) });
      return null;
    },
  });
  const { schedule: scheduleLiveRefresh } = useCoalescedAsyncRefresh<void, unknown>({
    enabled: liveRefreshEnabled,
    delayMs: liveRefreshWindowMs,
    task: async () => {
      if (document.visibilityState === "hidden") return;
      dirty.current.logs = false;
      await incrementalRefreshMutation.mutateAsync();
    },
    onError: (error) => {
      logToConsole("warn", "增量刷新请求记录失败", { limit, error: String(error) });
      return null;
    },
  });
  const clearTraceReconciliationTimer = useCallback(() => {
    if (traceReconciliationTimerRef.current == null) return;
    window.clearTimeout(traceReconciliationTimerRef.current);
    traceReconciliationTimerRef.current = null;
  }, []);

  const runTraceReconciliation = useCallback(async () => {
    if (
      !liveRefreshEnabled ||
      document.visibilityState === "hidden" ||
      traceReconciliationInFlightRef.current
    ) {
      return;
    }

    const traceIds = Array.from(pendingTraceReconciliationIdsRef.current);
    if (traceIds.length === 0) {
      return;
    }

    pendingTraceReconciliationIdsRef.current.clear();
    traceReconciliationInFlightRef.current = true;
    const generation = traceReconciliationGenerationRef.current;
    let nextDelayMs = liveRefreshWindowMs;

    await Promise.all(
      traceIds.map(async (traceId) => {
        try {
          const requestLog = await requestLogGetByTraceId(traceId);
          if (generation !== traceReconciliationGenerationRef.current) return;
          if (reconcileTraceFromRequestLog(requestLog)) {
            traceReconciliationAttemptsRef.current.delete(traceId);
            return;
          }
        } catch (error) {
          if (generation !== traceReconciliationGenerationRef.current) return;
          logToConsole("warn", "按追踪 ID 校准实时请求状态失败", {
            trace_id: traceId,
            error: String(error),
          });
        }
        const nextAttempt = (traceReconciliationAttemptsRef.current.get(traceId) ?? 0) + 1;
        if (nextAttempt >= TRACE_RECONCILIATION_MAX_ATTEMPTS) {
          traceReconciliationAttemptsRef.current.delete(traceId);
          return;
        }
        traceReconciliationAttemptsRef.current.set(traceId, nextAttempt);
        pendingTraceReconciliationIdsRef.current.add(traceId);
        nextDelayMs = Math.max(
          nextDelayMs,
          resolveTraceReconciliationRetryDelayMs(liveRefreshWindowMs, nextAttempt)
        );
      })
    );

    if (generation !== traceReconciliationGenerationRef.current) return;
    traceReconciliationInFlightRef.current = false;
    if (pendingTraceReconciliationIdsRef.current.size > 0) {
      scheduleTraceReconciliationRef.current(nextDelayMs);
    }
  }, [liveRefreshEnabled, liveRefreshWindowMs]);

  const scheduleTraceReconciliation = useCallback(
    (delayMs = liveRefreshWindowMs) => {
      if (
        !liveRefreshEnabled ||
        document.visibilityState === "hidden" ||
        traceReconciliationTimerRef.current != null
      ) {
        return;
      }

      traceReconciliationTimerRef.current = window.setTimeout(() => {
        traceReconciliationTimerRef.current = null;
        void runTraceReconciliation();
      }, delayMs);
    },
    [liveRefreshEnabled, liveRefreshWindowMs, runTraceReconciliation]
  );
  scheduleTraceReconciliationRef.current = scheduleTraceReconciliation;

  const refreshRequestLogs = useCallback(() => {
    return Promise.all([requestLogsQuery.refetch(), activeRequestsQuery.refetch()]).then(
      ([requestLogsResult]) => requestLogsResult
    );
  }, [activeRequestsQuery, requestLogsQuery]);

  const refreshForForeground = useCallback(() => {
    if (!enabled || document.visibilityState === "hidden") {
      return;
    }

    if (liveUpdatesEnabled) {
      scheduleActiveRequestsRefresh("start");
      scheduleLiveRefresh();
      return;
    }

    void refreshRequestLogs();
  }, [enabled, liveUpdatesEnabled, refreshRequestLogs, scheduleActiveRequestsRefresh, scheduleLiveRefresh]);

  useWindowForeground({
    enabled: enabled && refreshOnForeground,
    throttleMs: foregroundThrottleMs,
    onForeground: refreshForForeground,
  });

  useEffect(() => {
    if (!signalSubscriptionEnabled) {
      return;
    }

    let cancelled = false;
    const requestSignalSub = subscribeGatewayEvent(gatewayEventNames.requestSignal, (payload) => {
      const requestSignal = normalizeGatewayRequestSignalEvent(payload);
      if (cancelled || !requestSignal) {
        return;
      }

      dirty.current.activeRequests = true;
      if (document.visibilityState !== "hidden") scheduleActiveRequestsRefresh(requestSignal.phase);
      if (!isRequestSignalComplete(requestSignal)) {
        return;
      }

      dirty.current.logs = true;
      if (document.visibilityState !== "hidden") {
        scheduleLiveRefresh();
      }
      pendingTraceReconciliationIdsRef.current.add(requestSignal.trace_id);
      scheduleTraceReconciliation();
    });

    void Promise.allSettled([requestSignalSub.ready]).then((results) => {
      if (cancelled) {
        return;
      }

      const subscribeFailed = results.some((result) => result.status === "rejected");
      if (!subscribeFailed) {
        return;
      }

      requestSignalSub.unsubscribe();
      const failedResult = results.find((result) => result.status === "rejected");
      logToConsole("warn", "请求记录实时监听初始化失败", {
        stage: "useRequestLogsFeed",
        error: String(failedResult?.status === "rejected" ? failedResult.reason : "unknown"),
      });
    });

    return () => {
      cancelled = true;
      requestSignalSub.unsubscribe();
    };
  }, [
    scheduleActiveRequestsRefresh,
    scheduleLiveRefresh,
    scheduleTraceReconciliation,
    signalSubscriptionEnabled,
  ]);

  useEffect(() => {
    if (!signalSubscriptionEnabled) return;
    const pendingTraceIds = pendingTraceReconciliationIdsRef.current;
    const traceAttempts = traceReconciliationAttemptsRef.current;
    return () => {
      traceReconciliationGenerationRef.current += 1;
      clearTraceReconciliationTimer();
      pendingTraceIds.clear();
      traceAttempts.clear();
      traceReconciliationInFlightRef.current = false;
      dirty.current = { activeRequests: false, logs: false };
    };
  }, [clearTraceReconciliationTimer, signalSubscriptionEnabled]);

  useEffect(() => {
    if (liveRefreshEnabled) {
      if (dirty.current.activeRequests) scheduleActiveRequestsRefresh("start");
      if (dirty.current.logs) scheduleLiveRefresh();
      if (pendingTraceReconciliationIdsRef.current.size > 0) scheduleTraceReconciliation();
    }
    return clearTraceReconciliationTimer;
  }, [
    clearTraceReconciliationTimer,
    liveRefreshEnabled,
    scheduleActiveRequestsRefresh,
    scheduleLiveRefresh,
    scheduleTraceReconciliation,
  ]);

  const requestLogs = useMemo(() => requestLogsQuery.data ?? [], [requestLogsQuery.data]);
  const activeRequests = useMemo(() => activeRequestsQuery.data ?? [], [activeRequestsQuery.data]);
  const activeRequestsAvailable: boolean | null = !enabled
    ? null
    : activeRequestsQuery.isLoading
      ? null
      : activeRequestsQuery.isError
        ? false
        : activeRequestsQuery.data != null;
  const requestLogsLoading = requestLogsQuery.isLoading;
  const requestLogsRefreshing =
    (requestLogsQuery.isFetching && !requestLogsQuery.isLoading) ||
    incrementalRefreshMutation.isPending ||
    (activeRequestsQuery.isFetching && !activeRequestsQuery.isLoading);
  const requestLogsAvailable: boolean | null = requestLogsQuery.isLoading
    ? null
    : requestLogsQuery.data != null;

  return {
    requestLogs,
    activeRequests,
    activeRequestsAvailable,
    requestLogsLoading,
    requestLogsRefreshing,
    requestLogsAvailable,
    refreshActiveRequests,
    refreshPersistedRequestLogs: requestLogsQuery.refetch,
    refreshRequestLogs,
  };
}
