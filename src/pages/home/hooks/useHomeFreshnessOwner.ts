import { useCallback, useEffect, useRef } from "react";
import { gatewayEventNames } from "../../../constants/gatewayEvents";
import { useCoalescedAsyncRefresh } from "../../../hooks/useCoalescedAsyncRefresh";
import { useWindowForeground } from "../../../hooks/useWindowForeground";
import { logToConsole } from "../../../services/consoleLog";
import { subscribeGatewayEvent } from "../../../services/gateway/gatewayEventBus";
import { normalizeGatewayRequestSignalEvent } from "../../../services/gateway/gatewayEvents";
import { isRequestSignalComplete } from "../../../services/gateway/requestLogState";

type RefreshSource =
  | "request_signal.complete"
  | "foreground"
  | "manual"
  | "request_activity.watchdog";

type ActiveRequestRefreshSource = "request_signal.start" | RefreshSource;

const ACTIVE_REQUEST_REFRESH_WINDOW_MS = 200;

type UseHomeFreshnessOwnerOptions = {
  overviewActive: boolean;
  foregroundActive: boolean;
  requestActivityPending?: boolean;
  requestLogsRefreshWindowMs?: number;
  requestActivityWatchdogIntervalMs?: number | false;
  foregroundThrottleMs?: number;
  onRefreshActiveRequests: () => Promise<unknown>;
  onRefreshRequestLogs: () => Promise<unknown>;
};

function resolveRequestLogsRefreshWindowMs(input: number | undefined) {
  if (!Number.isFinite(input) || input == null) return 1000;
  return Math.max(200, Math.min(2_000, Math.trunc(input)));
}

function resolveRequestActivityWatchdogIntervalMs(input: number | false | undefined) {
  if (input === false) return false;
  if (!Number.isFinite(input) || input == null) return 15_000;
  return Math.max(5_000, Math.min(60_000, Math.trunc(input)));
}

export function useHomeFreshnessOwner({
  overviewActive,
  foregroundActive,
  requestActivityPending = false,
  requestLogsRefreshWindowMs,
  requestActivityWatchdogIntervalMs,
  foregroundThrottleMs = 1000,
  onRefreshActiveRequests,
  onRefreshRequestLogs,
}: UseHomeFreshnessOwnerOptions) {
  const active = overviewActive && foregroundActive;
  const dirty = useRef({ activeRequests: false, logs: false });
  const refreshWindowMs = resolveRequestLogsRefreshWindowMs(requestLogsRefreshWindowMs);
  const watchdogIntervalMs = resolveRequestActivityWatchdogIntervalMs(
    requestActivityWatchdogIntervalMs
  );
  const {
    clearQueued: clearActiveRefresh,
    flush: flushActiveRequests,
    schedule: scheduleActive,
  } = useCoalescedAsyncRefresh<ActiveRequestRefreshSource, unknown>({
    enabled: overviewActive,
    delayMs: ACTIVE_REQUEST_REFRESH_WINDOW_MS,
    task: async (source) => {
      if (source !== "manual" && document.visibilityState === "hidden") return null;
      dirty.current.activeRequests = false;
      return onRefreshActiveRequests();
    },
    onError: (error, source) => {
      logToConsole("warn", "首页进行中请求快照刷新失败", {
        source,
        error: String(error),
      });
      return { error };
    },
  });
  const { clearQueued: clearLogsRefresh, flush: flushRequestLogs, schedule: scheduleLogs } =
    useCoalescedAsyncRefresh<RefreshSource, unknown>({
      enabled: overviewActive,
      delayMs: refreshWindowMs,
      task: async (source) => {
        if (source !== "manual" && document.visibilityState === "hidden") return null;
        dirty.current.logs = false;
        return onRefreshRequestLogs();
      },
      onError: (error, source) => {
        logToConsole("warn", "首页请求记录刷新失败", {
          source,
          error: String(error),
        });
        return { error };
      },
    });

  const scheduleActiveRequestsRefresh = useCallback(
    (source: ActiveRequestRefreshSource) => {
      dirty.current.activeRequests = true;
      if (foregroundActive && document.visibilityState !== "hidden") scheduleActive(source);
    },
    [foregroundActive, scheduleActive]
  );
  const scheduleRequestLogsRefresh = useCallback(
    (source: RefreshSource) => {
      dirty.current.logs = true;
      if (foregroundActive && document.visibilityState !== "hidden") scheduleLogs(source);
    },
    [foregroundActive, scheduleLogs]
  );

  const refreshRequestLogsNow = useCallback(async () => {
    const [result] = await Promise.all([flushRequestLogs("manual"), flushActiveRequests("manual")]);
    return result;
  }, [flushActiveRequests, flushRequestLogs]);

  useEffect(() => {
    if (!active) {
      clearActiveRefresh();
      clearLogsRefresh();
      if (!overviewActive) dirty.current = { activeRequests: false, logs: false };
      return;
    }
    if (dirty.current.activeRequests) scheduleActive("foreground");
    if (dirty.current.logs) scheduleLogs("foreground");
  }, [active, clearActiveRefresh, clearLogsRefresh, overviewActive, scheduleActive, scheduleLogs]);

  useWindowForeground({
    enabled: overviewActive,
    throttleMs: foregroundThrottleMs,
    onForeground: () => {
      if (document.visibilityState === "hidden") return;
      scheduleActiveRequestsRefresh("foreground");
      scheduleRequestLogsRefresh("foreground");
    },
  });

  useEffect(() => {
    if (!active || !requestActivityPending || watchdogIntervalMs === false) {
      return;
    }

    const intervalId = window.setInterval(() => {
      scheduleActiveRequestsRefresh("request_activity.watchdog");
      scheduleRequestLogsRefresh("request_activity.watchdog");
    }, watchdogIntervalMs);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [
    active,
    requestActivityPending,
    scheduleActiveRequestsRefresh,
    scheduleRequestLogsRefresh,
    watchdogIntervalMs,
  ]);

  useEffect(() => {
    if (!overviewActive) {
      return;
    }

    let cancelled = false;
    const requestSignalSub = subscribeGatewayEvent(gatewayEventNames.requestSignal, (payload) => {
      const requestSignal = normalizeGatewayRequestSignalEvent(payload);
      if (cancelled || !requestSignal) {
        return;
      }

      scheduleActiveRequestsRefresh(`request_signal.${requestSignal.phase}`);
      if (!isRequestSignalComplete(requestSignal)) {
        return;
      }

      scheduleRequestLogsRefresh("request_signal.complete");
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
      logToConsole("warn", "首页请求记录实时监听初始化失败", {
        stage: "useHomeFreshnessOwner",
        error: String(failedResult?.status === "rejected" ? failedResult.reason : "unknown"),
      });
    });

    return () => {
      cancelled = true;
      requestSignalSub.unsubscribe();
    };
  }, [overviewActive, scheduleActiveRequestsRefresh, scheduleRequestLogsRefresh]);

  return {
    refreshRequestLogsNow,
  };
}
