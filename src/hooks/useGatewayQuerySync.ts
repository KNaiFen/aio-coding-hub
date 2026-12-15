import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { gatewayEventNames } from "../constants/gatewayEvents";
import { gatewayKeys, oauthLimitsKeys, providerLimitUsageKeys, usageKeys } from "../query/keys";
import { logToConsole } from "../services/consoleLog";
import { listenDesktopEvent } from "../services/desktop/event";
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
  const pendingOAuthProviderIds = useRef(new Set<number>());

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
    () => {
      void queryClient.cancelQueries({ queryKey: oauthLimitsKeys.all });
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: usageKeys.all,
          // The home overview owns its own refresh cadence, especially the historical aggregate.
          predicate: ({ queryKey }) => queryKey[1] !== usageKeys.homeOverview[1],
        }),
        queryClient.invalidateQueries({ queryKey: providerLimitUsageKeys.all }),
        queryClient.invalidateQueries({ queryKey: oauthLimitsKeys.all }),
      ]);
    },
    (error) => logInvalidationError("usage", error)
  );

  const scheduleInvalidateOAuthLimits = useForegroundInvalidation(
    visible,
    CIRCUIT_INVALIDATE_THROTTLE_MS,
    async () => {
      const providerIds = [...pendingOAuthProviderIds.current];
      pendingOAuthProviderIds.current.clear();
      await Promise.all(
        providerIds.map((id) => {
          const filters = { queryKey: oauthLimitsKeys.detail(id), exact: true };
          void queryClient.cancelQueries(filters);
          return queryClient.invalidateQueries(filters);
        })
      );
    },
    (error) => logInvalidationError("oauth_limits", error)
  );

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listenDesktopEvent<{ provider_ids?: unknown }>(
      "provider:oauth_limits_updated",
      (payload) => {
        if (cancelled || !Array.isArray(payload?.provider_ids)) return;
        const ids: unknown[] = payload.provider_ids;
        for (const id of ids) {
          if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) {
            pendingOAuthProviderIds.current.add(id);
          }
        }
        if (pendingOAuthProviderIds.current.size === 0) return;
        scheduleInvalidateOAuthLimits();
        scheduleInvalidateCircuits();
      }
    ).then(
      (unsubscribe) => {
        if (cancelled) unsubscribe();
        else unlisten = unsubscribe;
      },
      (error) => {
        if (!cancelled) logInvalidationError("oauth_limits_listener", error);
      }
    );
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [logInvalidationError, scheduleInvalidateCircuits, scheduleInvalidateOAuthLimits]);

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
