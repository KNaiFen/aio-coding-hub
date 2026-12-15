import { act, render } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { gatewayEventNames } from "../../constants/gatewayEvents";
import { useGatewayQuerySync } from "../useGatewayQuerySync";
import { createTestQueryClient } from "../../test/utils/reactQuery";
import { setTauriRuntime } from "../../test/utils/tauriRuntime";
import { tauriInvoke, tauriListen, tauriUnlisten } from "../../test/mocks/tauri";
import { gatewayKeys, oauthLimitsKeys, providerLimitUsageKeys, usageKeys } from "../../query/keys";
import { useOAuthLimitsQuery } from "../../query/providers";

function Harness() {
  useGatewayQuerySync();
  return null;
}

function OAuthQuotaObserver({ providerId }: { providerId: number }) {
  useOAuthLimitsQuery(providerId, true);
  return null;
}

describe("hooks/useGatewayQuerySync", () => {
  it("throttles invalidations for gateway events and cleans up listeners", async () => {
    vi.useFakeTimers();
    setTauriRuntime();

    const handlers = new Map<string, (event: any) => void>();
    vi.mocked(tauriListen).mockImplementation(async (event: string, handler: any) => {
      handlers.set(event, handler);
      return tauriUnlisten;
    });

    const client = createTestQueryClient();
    client.setQueryDefaults(usageKeys.all, { gcTime: Infinity });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    const normalUsage = usageKeys.hourlySeries(15);
    const overviewUsage = [...usageKeys.homeOverview, "summaryV2", "daily"];
    const overviewHistory = [...usageKeys.homeOverview, "leaderboardV2", "cli", "allTime"];

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    );

    // wait for dynamic import("@tauri-apps/api/event") + listen registrations
    await vi.runAllTimersAsync();
    await Promise.resolve();
    for (const key of [normalUsage, overviewUsage, overviewHistory]) client.setQueryData(key, []);

    expect(handlers.has(gatewayEventNames.circuit)).toBe(true);
    expect(handlers.has(gatewayEventNames.status)).toBe(true);
    expect(handlers.has(gatewayEventNames.requestSignal)).toBe(true);
    expect(handlers.has("provider:oauth_limits_updated")).toBe(true);
    expect(handlers.has(gatewayEventNames.requestStart)).toBe(false);
    expect(handlers.has(gatewayEventNames.attempt)).toBe(false);
    expect(handlers.has(gatewayEventNames.request)).toBe(false);

    // Circuit invalidation throttled at 500ms.
    const circuitHandler = handlers.get(gatewayEventNames.circuit)!;
    circuitHandler({ payload: null });
    circuitHandler({ payload: null }); // should be ignored while timer is set
    vi.advanceTimersByTime(499);
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: gatewayKeys.circuits() });
    vi.advanceTimersByTime(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: gatewayKeys.circuits() });

    // Status invalidation throttled at 300ms.
    const statusHandler = handlers.get(gatewayEventNames.status)!;
    statusHandler({ payload: null });
    statusHandler({ payload: null });
    vi.advanceTimersByTime(300);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: gatewayKeys.status() });

    // Usage invalidation only reacts to request completion signals.
    const requestHandler = handlers.get(gatewayEventNames.requestSignal)!;
    requestHandler({
      payload: {
        phase: "start",
        trace_id: "t-1",
        cli_key: "claude",
        session_id: null,
        requested_model: null,
        ts: 1,
      },
    });
    vi.advanceTimersByTime(1000);
    expect(client.getQueryState(normalUsage)?.isInvalidated).toBe(false);

    requestHandler({
      payload: {
        phase: "complete",
        trace_id: "t-1",
        cli_key: "claude",
        session_id: null,
        requested_model: "m".repeat(5000),
        ts: 2,
      },
    });
    requestHandler({
      payload: {
        phase: "complete",
        trace_id: "t-1",
        cli_key: "claude",
        session_id: null,
        requested_model: null,
        ts: 2,
      },
    });
    vi.advanceTimersByTime(1000);
    expect(client.getQueryState(normalUsage)?.isInvalidated).toBe(true);
    expect(client.getQueryState(overviewUsage)?.isInvalidated).toBe(false);
    expect(client.getQueryState(overviewHistory)?.isInvalidated).toBe(false);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: providerLimitUsageKeys.all });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: oauthLimitsKeys.all });

    unmount();
    expect(tauriUnlisten).toHaveBeenCalled();

    vi.useRealTimers();
  });

  it("coalesces OAuth events into local reads for the affected provider IDs only", async () => {
    vi.useFakeTimers();
    setTauriRuntime();
    const handlers = new Map<string, (event: { payload: unknown }) => void>();
    vi.mocked(tauriListen).mockImplementation(async (event, handler) => {
      handlers.set(event, (message) => handler({ ...message, event }));
      return tauriUnlisten;
    });
    const client = createTestQueryClient();
    client.setQueryData(oauthLimitsKeys.detail(11), null);
    client.setQueryData(oauthLimitsKeys.detail(22), null);
    const invalidate = vi.spyOn(client, "invalidateQueries");
    render(
      <QueryClientProvider client={client}>
        <Harness />
        <OAuthQuotaObserver providerId={11} />
        <OAuthQuotaObserver providerId={22} />
      </QueryClientProvider>
    );
    await vi.runAllTimersAsync();

    const listener = handlers.get("provider:oauth_limits_updated");
    const cachedLimitsCommand = "provider_oauth_get_cached_limits";
    expect(listener).toBeDefined();
    listener?.({ payload: { provider_ids: [11, 11, -2, 1.5, "22"] } });
    listener?.({ payload: { provider_ids: [11] } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: oauthLimitsKeys.detail(11), exact: true });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: gatewayKeys.circuits() });
    expect(tauriInvoke).toHaveBeenCalledTimes(1);
    expect(tauriInvoke).toHaveBeenCalledWith(cachedLimitsCommand, { providerId: 11 });

    vi.mocked(tauriInvoke).mockClear();
    handlers.get(gatewayEventNames.requestSignal)?.({
      payload: { phase: "complete", trace_id: "quota-estimate", cli_key: "codex", ts: 1 },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: oauthLimitsKeys.all });
    expect(tauriInvoke).toHaveBeenCalledTimes(2);
    expect(tauriInvoke).toHaveBeenCalledWith(cachedLimitsCommand, { providerId: 11 });
    expect(tauriInvoke).toHaveBeenCalledWith(cachedLimitsCommand, { providerId: 22 });
    vi.useRealTimers();
  });

  it("drops queued invalidations on unmount", async () => {
    vi.useFakeTimers();
    setTauriRuntime();

    const handlers = new Map<string, (event: any) => void>();
    vi.mocked(tauriListen).mockImplementation(async (event: string, handler: any) => {
      handlers.set(event, handler);
      return tauriUnlisten;
    });

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    );

    await vi.runAllTimersAsync();
    await Promise.resolve();

    handlers.get(gatewayEventNames.circuit)?.({ payload: null });
    unmount();

    vi.advanceTimersByTime(500);
    expect(invalidateSpy).not.toHaveBeenCalled();

    vi.useRealTimers();
  });

  it("coalesces queued and hidden gateway events into one invalidation per key on return", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    setTauriRuntime();
    const handlers = new Map<string, (event: { payload: unknown }) => void>();
    vi.mocked(tauriListen).mockImplementation(async (event, handler) => {
      handlers.set(event, (message) => handler({ ...message, event }));
      return tauriUnlisten;
    });
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    );
    await vi.runAllTimersAsync();

    handlers.get(gatewayEventNames.circuit)?.({ payload: null });
    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    for (const trace_id of ["one", "two"]) {
      handlers.get(gatewayEventNames.status)?.({ payload: null });
      handlers.get(gatewayEventNames.requestSignal)?.({
        payload: { phase: "complete", trace_id, cli_key: "codex", ts: 1 },
      });
    }
    await vi.runAllTimersAsync();
    expect(invalidate).not.toHaveBeenCalled();

    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await vi.runAllTimersAsync();
    expect(invalidate.mock.calls).toHaveLength(5);
    for (const queryKey of [
      gatewayKeys.circuits(),
      gatewayKeys.status(),
      usageKeys.all,
      providerLimitUsageKeys.all,
      oauthLimitsKeys.all,
    ]) {
      expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey }));
    }
    vi.useRealTimers();
  });

  it("coalesces request-signal usage invalidations while a prior invalidation is in flight", async () => {
    vi.useFakeTimers();
    setTauriRuntime();

    const handlers = new Map<string, (event: any) => void>();
    vi.mocked(tauriListen).mockImplementation(async (event: string, handler: any) => {
      handlers.set(event, handler);
      return tauriUnlisten;
    });

    const client = createTestQueryClient();
    const usageResolvers: Array<() => void> = [];
    const invalidateSpy = vi.spyOn(client, "invalidateQueries").mockImplementation((filters) => {
      if (filters?.queryKey === usageKeys.all) {
        return new Promise<void>((resolve) => {
          usageResolvers.push(resolve);
        }) as ReturnType<typeof client.invalidateQueries>;
      }
      return Promise.resolve() as ReturnType<typeof client.invalidateQueries>;
    });

    render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    );

    await vi.runAllTimersAsync();
    await Promise.resolve();

    const requestHandler = handlers.get(gatewayEventNames.requestSignal)!;
    const emitComplete = (traceId: string) =>
      requestHandler({
        payload: {
          phase: "complete",
          trace_id: traceId,
          cli_key: "codex",
          session_id: null,
          requested_model: null,
          ts: 1,
        },
      });
    const countInvalidationsFor = (queryKey: readonly unknown[]) =>
      invalidateSpy.mock.calls.filter(([filters]) => filters?.queryKey === queryKey).length;

    emitComplete("t-1");
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.resolve();

    expect(countInvalidationsFor(usageKeys.all)).toBe(1);
    expect(countInvalidationsFor(providerLimitUsageKeys.all)).toBe(1);

    emitComplete("t-2");
    emitComplete("t-3");
    emitComplete("t-4");
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.resolve();

    expect(countInvalidationsFor(usageKeys.all)).toBe(1);
    expect(countInvalidationsFor(providerLimitUsageKeys.all)).toBe(1);

    usageResolvers.shift()?.();
    for (let i = 0; i < 5; i += 1) {
      await Promise.resolve();
    }

    expect(countInvalidationsFor(usageKeys.all)).toBe(2);
    expect(countInvalidationsFor(providerLimitUsageKeys.all)).toBe(2);

    vi.useRealTimers();
  });
});
