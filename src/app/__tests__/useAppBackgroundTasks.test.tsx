import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UPDATE_CHECK_INTERVAL_MS } from "../../hooks/useUpdateMeta";
import { queryClient } from "../../query/queryClient";
import { updaterCheck } from "../../services/app/updater";
import { resetBackgroundTaskSchedulerForTests } from "../../services/backgroundTasks";
import { useAppBackgroundTasks } from "../useAppBackgroundTasks";

vi.mock("../../services/app/updater", () => ({
  updaterCheck: vi.fn().mockResolvedValue(null),
  updaterDownloadAndInstall: vi.fn(),
}));
vi.mock("../../services/cli/cliProxy", () => ({
  cliProxyStatusAll: vi.fn().mockResolvedValue([]),
}));

afterEach(() => {
  resetBackgroundTaskSchedulerForTests();
  queryClient.clear();
  localStorage.removeItem("updater.lastCheckedAtMs");
});

it("checks immediately when a hidden window returns after the cooldown expires", async () => {
  const now = Date.now();
  localStorage.setItem("updater.lastCheckedAtMs", String(now));
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  renderHook(() => useAppBackgroundTasks());
  await act(async () => {});
  expect(updaterCheck).not.toHaveBeenCalled();

  clock.mockReturnValue(now + UPDATE_CHECK_INTERVAL_MS);
  visibility.mockReturnValue("visible");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await waitFor(() => expect(updaterCheck).toHaveBeenCalledTimes(1));
});
