import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryObserver } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dbDiskUsageGet, requestLogsClearAll } from "../../services/app/dataManagement";
import { createQueryWrapper, createTestQueryClient } from "../../test/utils/reactQuery";
import { setTauriRuntime } from "../../test/utils/tauriRuntime";
import { EMPTY_OAUTH_LIMITS_FIXTURE } from "../../test/fixtures/oauthLimits";
import { tauriInvoke } from "../../test/mocks/tauri";
import {
  appAboutKeys,
  dataManagementKeys,
  gatewayKeys,
  modelPricesKeys,
  oauthLimitsKeys,
  providerModelsKeys,
  providersKeys,
  requestLogsKeys,
  settingsKeys,
  usageKeys,
} from "../keys";
import {
  APP_DATA_RESET_STOPPED_GATEWAY_STATUS,
  formatDbDiskUsageAvailable,
  isClearRequestLogsResult,
  resetAppDataQueryCaches,
  useDbDiskUsageQuery,
  useRequestLogsClearAllMutation,
} from "../dataManagement";

vi.mock("../../services/app/dataManagement", async () => {
  const actual = await vi.importActual<typeof import("../../services/app/dataManagement")>(
    "../../services/app/dataManagement"
  );
  return { ...actual, dbDiskUsageGet: vi.fn(), requestLogsClearAll: vi.fn() };
});

describe("query/dataManagement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls dbDiskUsageGet with tauri runtime", async () => {
    setTauriRuntime();

    vi.mocked(dbDiskUsageGet).mockResolvedValue({
      db_bytes: 1,
      wal_bytes: 2,
      shm_bytes: 3,
      total_bytes: 6,
      reclaimable_bytes: 1,
    });

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useDbDiskUsageQuery(), { wrapper });

    await waitFor(() => {
      expect(dbDiskUsageGet).toHaveBeenCalled();
    });
  });

  it("useDbDiskUsageQuery enters error state when dbDiskUsageGet rejects", async () => {
    setTauriRuntime();

    vi.mocked(dbDiskUsageGet).mockRejectedValue(new Error("db usage query boom"));

    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useDbDiskUsageQuery(), { wrapper });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });

  it("clears request details without invalidating quotas or refreshing upstream", async () => {
    setTauriRuntime();

    vi.mocked(requestLogsClearAll).mockResolvedValue({
      request_logs_deleted: 1,
    });

    const client = createTestQueryClient();
    const quotaKey = oauthLimitsKeys.detail(11);
    client.setQueryData(quotaKey, EMPTY_OAUTH_LIMITS_FIXTURE);
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useRequestLogsClearAllMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: dataManagementKeys.dbDiskUsage() });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: requestLogsKeys.all });
    expect(client.getQueryData(quotaKey)).toEqual(EMPTY_OAUTH_LIMITS_FIXTURE);
    expect(client.getQueryState(quotaKey)?.isInvalidated).toBe(false);
    expect(tauriInvoke).not.toHaveBeenCalled();
  });

  it("resetAppDataQueryCaches removes reset-owned caches without invalidating", async () => {
    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    client.setQueryData(gatewayKeys.status(), {
      running: true,
      port: 37123,
      base_url: "http://127.0.0.1:37123",
      listen_addr: "127.0.0.1:37123",
    });
    client.setQueryData(gatewayKeys.sessions(), [{ session_id: "session-1" }]);
    client.setQueryData(providersKeys.list("codex"), [{ id: 1 }]);
    const providerUuid = "11111111-1111-4111-8111-111111111111";
    client.setQueryData(providerModelsKeys.catalog(1, providerUuid), { providerId: 1 });
    client.setQueryData(requestLogsKeys.listAll(null), [{ id: 1 }]);
    const requestLogsPageKey = requestLogsKeys.pageAll(
      {
        cliKey: null,
        status: null,
        errorCodeContains: null,
        methodPathContains: null,
      },
      null,
      50
    );
    client.setQueryData(requestLogsPageKey, {
      items: [{ id: 2 }],
      nextCursor: "opaque-next",
    });
    client.setQueryData(usageKeys.summary("today", { cliKey: null }), { requests_total: 3 });
    client.setQueryData(modelPricesKeys.aliases(), { aliases: [] });
    client.setQueryData(settingsKeys.get(), { preferred_port: 37123 });
    client.setQueryData(dataManagementKeys.dbDiskUsage(), { total_bytes: 1024 });
    client.setQueryData(appAboutKeys.get(), { version: "keep" });

    await resetAppDataQueryCaches(client);

    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(client.getQueryData(gatewayKeys.status())).toEqual(
      APP_DATA_RESET_STOPPED_GATEWAY_STATUS
    );
    expect(client.getQueryData(gatewayKeys.sessions())).toBeUndefined();
    expect(client.getQueryData(providersKeys.list("codex"))).toBeUndefined();
    expect(client.getQueryData(providerModelsKeys.catalog(1, providerUuid))).toBeUndefined();
    expect(client.getQueryData(requestLogsKeys.listAll(null))).toBeUndefined();
    expect(client.getQueryData(requestLogsPageKey)).toBeUndefined();
    expect(client.getQueryData(usageKeys.summary("today", { cliKey: null }))).toBeUndefined();
    expect(client.getQueryData(modelPricesKeys.aliases())).toBeUndefined();
    expect(client.getQueryData(settingsKeys.get())).toBeUndefined();
    expect(client.getQueryData(dataManagementKeys.dbDiskUsage())).toBeUndefined();
    expect(client.getQueryData(appAboutKeys.get())).toEqual({ version: "keep" });
  });

  it("resetAppDataQueryCaches keeps active page caches object-shaped", async () => {
    const client = createTestQueryClient();
    const pageKey = requestLogsKeys.pageAll(
      {
        cliKey: "codex",
        status: { op: "gte", value: 400 },
        errorCodeContains: null,
        methodPathContains: null,
      },
      "opaque-current",
      100
    );
    const observer = new QueryObserver(client, {
      queryKey: pageKey,
      queryFn: async () => ({
        items: [{ id: 7 }],
        nextCursor: "opaque-next",
      }),
    });
    const unsubscribe = observer.subscribe(() => {});
    await observer.refetch();

    await resetAppDataQueryCaches(client);

    expect(client.getQueryData(pageKey)).toEqual({
      items: [],
      nextCursor: null,
    });
    unsubscribe();
  });

  it("resetAppDataQueryCaches overwrites active db usage without refetching", async () => {
    setTauriRuntime();

    vi.mocked(dbDiskUsageGet).mockResolvedValue({
      db_bytes: 1,
      wal_bytes: 2,
      shm_bytes: 3,
      total_bytes: 6,
      reclaimable_bytes: 1,
    });

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    const wrapper = createQueryWrapper(client);

    const { result } = renderHook(() => useDbDiskUsageQuery(), { wrapper });
    await waitFor(() => {
      expect(result.current.data?.total_bytes).toBe(6);
    });

    await act(async () => {
      await resetAppDataQueryCaches(client);
    });

    await waitFor(() => {
      expect(result.current.data).toEqual({
        db_bytes: 0,
        wal_bytes: 0,
        shm_bytes: 0,
        total_bytes: 0,
        reclaimable_bytes: 0,
      });
    });
    expect(dbDiskUsageGet).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("isClearRequestLogsResult validates result shape", () => {
    expect(isClearRequestLogsResult(null)).toBe(false);
    expect(isClearRequestLogsResult({} as any)).toBe(false);
    expect(isClearRequestLogsResult({ request_logs_deleted: -1 } as any)).toBe(false);
    expect(isClearRequestLogsResult({ request_logs_deleted: Number.NaN } as any)).toBe(false);
    expect(isClearRequestLogsResult({ request_logs_deleted: 1 })).toBe(true);
  });

  it("formatDbDiskUsageAvailable returns total_bytes or null", () => {
    expect(formatDbDiskUsageAvailable(null)).toBeNull();
    expect(formatDbDiskUsageAvailable(undefined)).toBeNull();
    expect(formatDbDiskUsageAvailable({ total_bytes: 10 } as any)).toBe(10);
    expect(formatDbDiskUsageAvailable({ total_bytes: -1 } as any)).toBeNull();
    expect(
      formatDbDiskUsageAvailable({ total_bytes: Number.MAX_SAFE_INTEGER + 1 } as any)
    ).toBeNull();
  });
});
