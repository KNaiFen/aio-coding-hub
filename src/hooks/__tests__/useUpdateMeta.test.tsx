import { act, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { tauriInvoke, type MockChannel } from "../../test/mocks/tauri";
import { clearTauriRuntime, setTauriRuntime } from "../../test/utils/tauriRuntime";
import { createDeferred } from "../../test/utils/deferred";
import { updaterKeys } from "../../query/keys";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/consoleLog", () => ({ logToConsole: vi.fn() }));

describe("hooks/useUpdateMeta", () => {
  beforeEach(() => {
    localStorage.removeItem("devPreview.enabled");
    localStorage.removeItem("updater.lastCheckedAtMs");
  });

  it("reuses the successful check time across startup and bypasses it for a manual check", async () => {
    vi.resetModules();
    setTauriRuntime();
    const { UPDATE_CHECK_INTERVAL_MS, updateCheckNow } = await import("../useUpdateMeta");
    const check = vi.mocked(tauriInvoke).mockResolvedValue(false);
    const getCheckCount = () =>
      check.mock.calls.filter(([command]) => command === "desktop_updater_check").length;
    const automatic = { silent: true, openDialogIfUpdate: false, automatic: true };
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    localStorage.setItem("updater.lastCheckedAtMs", String(now - UPDATE_CHECK_INTERVAL_MS + 1));

    await updateCheckNow(automatic);
    expect(getCheckCount()).toBe(0);
    await updateCheckNow({ silent: false, openDialogIfUpdate: true });
    expect(getCheckCount()).toBe(1);
    expect(localStorage.getItem("updater.lastCheckedAtMs")).toBe(String(now));
    await updateCheckNow(automatic);
    expect(getCheckCount()).toBe(1);

    clock.mockReturnValue(now + UPDATE_CHECK_INTERVAL_MS);
    await updateCheckNow(automatic);
    expect(getCheckCount()).toBe(2);
  });

  it("uses the shared dev preview toggle to return a mock update and block install", async () => {
    vi.resetModules();
    clearTauriRuntime();
    localStorage.setItem("devPreview.enabled", "1");

    const { queryClient } = await import("../../query/queryClient");
    queryClient.clear();

    const mod = await import("../useUpdateMeta");
    const { updateCheckNow, updateDownloadAndInstall, updateDialogSetOpen, useUpdateMeta } = mod;

    const update = await updateCheckNow({ silent: true, openDialogIfUpdate: true });
    expect(update?.rid).toBe(9_999_001);
    expect(update?.body).toContain("Dev 预览更新日志");

    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useUpdateMeta(), { wrapper });
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.dialogOpen).toBe(true);
    expect(result.current.updateCandidate?.rid).toBe(9_999_001);
    expect(result.current.updateCandidate?.body).toContain("不会参与真实安装");

    queryClient.setQueryData(updaterKeys.check(), update);
    updateDialogSetOpen(true);
    await expect(updateDownloadAndInstall()).resolves.toBe(false);
    expect(toast).toHaveBeenCalledWith("Dev 预览更新仅用于展示，不能安装");

    localStorage.removeItem("devPreview.enabled");
  });

  it("covers update check, dialog state, and download/install flows", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-02-01T00:00:00Z"));

    vi.resetModules();
    clearTauriRuntime();

    const { queryClient } = await import("../../query/queryClient");
    queryClient.clear();

    const mod = await import("../useUpdateMeta");
    const { updateCheckNow, updateDownloadAndInstall, updateDialogSetOpen, useUpdateMeta } = mod;

    // no runtime -> null and no toast
    expect(await updateCheckNow({ silent: false, openDialogIfUpdate: true })).toBeNull();

    setTauriRuntime();

    const checkResults = [false, { rid: 1, version: "v1", currentVersion: "v0" }];

    const installDeferred = createDeferred<unknown>();

    vi.mocked(tauriInvoke).mockImplementation(async (cmd, args) => {
      if (cmd === "desktop_updater_check") {
        return checkResults.shift() ?? false;
      }
      if (cmd === "desktop_updater_download_and_install") {
        const channel = args?.onEvent as MockChannel<unknown> | undefined;
        channel?.__emit({ event: "started", data: { contentLength: 100 } });
        channel?.__emit({ event: "progress", data: { chunkLength: 10 } });
        channel?.__emit({ event: "progress", data: { chunkLength: 5 } });
        channel?.__emit({ event: "finished", data: { ok: true } });
        return installDeferred.promise;
      }
      return null;
    });

    // latest -> toast
    expect(await updateCheckNow({ silent: false, openDialogIfUpdate: false })).toBeNull();
    expect(toast).toHaveBeenCalledWith("已是最新版本");

    // update available -> open dialog
    const update = await updateCheckNow({ silent: true, openDialogIfUpdate: true });
    expect(update?.rid).toBe(1);

    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useUpdateMeta(), { wrapper });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.dialogOpen).toBe(true);

    // prepare candidate in cache (updateDownloadAndInstall reads queryClient)
    queryClient.setQueryData(updaterKeys.check(), update);

    // cannot close while installing
    const installingPromise = updateDownloadAndInstall();
    await act(async () => {
      await Promise.resolve();
    });
    updateDialogSetOpen(false);
    expect(result.current.dialogOpen).toBe(true);

    installDeferred.resolve(true);
    expect(await installingPromise).toBe(true);

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.installTotalBytes).toBe(100);
    expect(result.current.installDownloadedBytes).toBe(15);

    // close resets install progress
    updateDialogSetOpen(false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.dialogOpen).toBe(false);
    expect(result.current.installDownloadedBytes).toBe(0);
    expect(result.current.installTotalBytes).toBeNull();

    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("sets installError when download/install throws", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    setTauriRuntime();

    const { queryClient } = await import("../../query/queryClient");
    queryClient.clear();

    const mod = await import("../useUpdateMeta");
    const { updateDownloadAndInstall, updateDialogSetOpen, useUpdateMeta } = mod;

    queryClient.setQueryData(updaterKeys.check(), { rid: 2 });

    vi.mocked(tauriInvoke).mockImplementation(async (cmd: string) => {
      if (cmd === "desktop_updater_download_and_install") throw new Error("boom");
      return null;
    });

    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useUpdateMeta(), { wrapper });

    updateDialogSetOpen(true);
    await act(async () => {
      await Promise.resolve();
    });

    expect(await updateDownloadAndInstall()).toBe(false);
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.installError).toBe("Error: boom");
    expect(toast).toHaveBeenCalledWith("安装更新失败：请稍后重试");

    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("keeps UI state subscribers isolated when one listener throws", async () => {
    vi.resetModules();
    clearTauriRuntime();

    const mod = await import("../useUpdateMeta");
    const { logToConsole } = await import("../../services/consoleLog");
    const failingListener = vi.fn(() => {
      throw new Error("listener boom");
    });
    const healthyListener = vi.fn();

    const unsubscribeFailing = mod.subscribeUpdateMeta(failingListener);
    const unsubscribeHealthy = mod.subscribeUpdateMeta(healthyListener);

    expect(() => mod.updateDialogSetOpen(true)).not.toThrow();
    expect(failingListener).toHaveBeenCalledTimes(1);
    expect(healthyListener).toHaveBeenCalledTimes(1);
    expect(logToConsole).toHaveBeenCalledWith("warn", "更新状态订阅处理失败", {
      error: "Error: listener boom",
    });

    unsubscribeFailing();
    unsubscribeHealthy();
    mod.updateDialogSetOpen(false);
  });

  it("reports a failed check and leaves automatic retries eligible", async () => {
    vi.resetModules();
    setTauriRuntime();

    const { queryClient } = await import("../../query/queryClient");
    queryClient.clear();
    const defaults = queryClient.getDefaultOptions();
    queryClient.setDefaultOptions({
      ...defaults,
      queries: {
        ...defaults.queries,
        retry: false,
      },
    });

    const { UPDATE_CHECK_INTERVAL_MS, updateCheckNow } = await import("../useUpdateMeta");
    const previous = String(Date.now() - UPDATE_CHECK_INTERVAL_MS - 1);
    localStorage.setItem("updater.lastCheckedAtMs", previous);

    vi.mocked(tauriInvoke).mockImplementation(async (cmd: string) => {
      if (cmd === "desktop_updater_check") throw new Error("check boom");
      return null;
    });

    expect(await updateCheckNow({ silent: false, openDialogIfUpdate: false })).toBeNull();
    expect(toast).toHaveBeenCalledWith("检查更新失败：Error: check boom");
    expect(localStorage.getItem("updater.lastCheckedAtMs")).toBe(previous);

    vi.mocked(tauriInvoke).mockResolvedValue(false);
    await updateCheckNow({ silent: true, openDialogIfUpdate: false, automatic: true });
    expect(Number(localStorage.getItem("updater.lastCheckedAtMs"))).toBeGreaterThan(Number(previous));
  });

  it("returns null without candidate and reuses the in-flight install promise", async () => {
    vi.resetModules();
    setTauriRuntime();

    const { queryClient } = await import("../../query/queryClient");
    queryClient.clear();

    const mod = await import("../useUpdateMeta");
    const { updateDownloadAndInstall, useUpdateMeta } = mod;

    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useUpdateMeta(), { wrapper });

    expect(await updateDownloadAndInstall()).toBeNull();

    const installDeferred = createDeferred<boolean>();
    let downloadCalls = 0;
    queryClient.setQueryData(updaterKeys.check(), { rid: 3 });

    vi.mocked(tauriInvoke).mockImplementation(async (cmd, args) => {
      if (cmd === "desktop_updater_download_and_install") {
        downloadCalls += 1;
        const channel = args?.onEvent as MockChannel<unknown> | undefined;
        channel?.__emit({ event: "started", data: {} });
        channel?.__emit({ event: "progress", data: { chunkLength: 0 } });
        return installDeferred.promise;
      }
      return null;
    });

    const firstPromise = updateDownloadAndInstall();
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.installTotalBytes).toBeNull();

    const secondPromise = updateDownloadAndInstall();
    expect(downloadCalls).toBe(1);

    installDeferred.resolve(true);
    await expect(firstPromise).resolves.toBe(true);
    await expect(secondPromise).resolves.toBe(true);
  });
});
