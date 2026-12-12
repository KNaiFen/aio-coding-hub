import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { gatewayEventNames } from "../constants/gatewayEvents";
import { gatewayKeys, providerLimitUsageKeys, usageKeys } from "../query/keys";
import { logToConsole } from "../services/consoleLog";
import { subscribeGatewayEvent } from "../services/gateway/gatewayEventBus";
import { normalizeGatewayRequestSignalEvent } from "../services/gateway/gatewayEvents";
import { isRequestSignalComplete } from "../services/gateway/requestLogState";
import { useCoalescedAsyncRefresh } from "./useCoalescedAsyncRefresh";
import { useDocumentVisibility } from "./useDocumentVisibility";

const CIRCUIT_INVALIDATE_THROTTLE_MS = 500;
const STATUS_INVALIDATE_THROTTLE_MS = 300;
const USAGE_INVALIDATE_THROTTLE_MS = 1000;

function useForegroundInvalidation(
  visible: boolean,
  delayMs: number,
  invalidate: () => Promise<unknown>,
  onError: (error: unknown) => null
) {
  const dirty = useRef(false);
  const { schedule } = useCoalescedAsyncRefresh<void, unknown>({
    enabled: visible,
    delayMs,
    task: async () => {
      if (document.visibilityState === "hidden") return;
      dirty.current = false;
      await invalidate();
    },
    onError,
  });

  useEffect(() => {
    if (visible && dirty.current) schedule();
  }, [schedule, visible]);

  return useCallback(() => {
    dirty.current = true;
    if (document.visibilityState !== "hidden") schedule();
  }, [schedule]);
}

export function useGatewayQuerySync() {
  const queryClient = useQueryClient();
  const visible = useDocumentVisibility();

  const logInvalidationError = useCallback((source: string, error: unknown) => {
    logToConsole("warn", "网关查询缓存失效失败", {
      stage: "useGatewayQuerySync",
      source,
      error: String(error),
    });
    return null;
  }, []);

  const scheduleInvalidateCircuits = useForegroundInvalidation(
    visible,
    CIRCUIT_INVALIDATE_THROTTLE_MS,
    () => queryClient.invalidateQueries({ queryKey: gatewayKeys.circuits() }),
    (error) => logInvalidationError("circuit", error)
  );

  const scheduleInvalidateStatus = useForegroundInvalidation(
    visible,
    STATUS_INVALIDATE_THROTTLE_MS,
    () => queryClient.invalidateQueries({ queryKey: gatewayKeys.status() }),
    (error) => logInvalidationError("status", error)
  );

  const scheduleInvalidateUsageDerived = useForegroundInvalidation(
    visible,
    USAGE_INVALIDATE_THROTTLE_MS,
    () => Promise.all([
      queryClient.invalidateQueries({ queryKey: usageKeys.all }),
      queryClient.invalidateQueries({ queryKey: providerLimitUsageKeys.all }),
    ]),
    (error) => logInvalidationError("usage", error)
  );

  useEffect(() => {
    let cancelled = false;

    const circuitSub = subscribeGatewayEvent(gatewayEventNames.circuit, () => {
      if (cancelled) return;
      scheduleInvalidateCircuits();
    });
    const statusSub = subscribeGatewayEvent(gatewayEventNames.status, () => {
      if (cancelled) return;
      scheduleInvalidateStatus();
    });
    const requestSignalSub = subscribeGatewayEvent(gatewayEventNames.requestSignal, (payload) => {
      const requestSignal = normalizeGatewayRequestSignalEvent(payload);
      if (!requestSignal || !isRequestSignalComplete(requestSignal)) {
        return;
      }
      if (cancelled) return;
      scheduleInvalidateUsageDerived();
    });

    void Promise.allSettled([circuitSub.ready, statusSub.ready, requestSignalSub.ready]).then(
      (results) => {
        if (cancelled) return;

        const subscribeFailed = results.some((result) => result.status === "rejected");
        if (!subscribeFailed) return;

        circuitSub.unsubscribe();
        statusSub.unsubscribe();
        requestSignalSub.unsubscribe();

        const failedResult = results.find((result) => result.status === "rejected");
        logToConsole("warn", "网关查询同步监听初始化失败", {
          stage: "useGatewayQuerySync",
          error: String(failedResult?.status === "rejected" ? failedResult.reason : "unknown"),
        });
      }
    );

    return () => {
      cancelled = true;
      circuitSub.unsubscribe();
      statusSub.unsubscribe();
      requestSignalSub.unsubscribe();
    };
  }, [scheduleInvalidateCircuits, scheduleInvalidateStatus, scheduleInvalidateUsageDerived]);
}
