import { describe, expect, it, vi } from "vitest";
import {
  closeDesktopWindow,
  isDesktopWindowMaximized,
  minimizeDesktopWindow,
  subscribeDesktopWindowMaximized,
  toggleMaximizeDesktopWindow,
} from "../windowControls";

const windowMocks = vi.hoisted(() => ({
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
  isMaximized: vi.fn(),
  onResized: vi.fn(),
  shouldThrowOnGetCurrentWindow: false,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => {
    if (windowMocks.shouldThrowOnGetCurrentWindow) {
      throw new Error("not in tauri runtime");
    }
    return {
      minimize: windowMocks.minimize,
      toggleMaximize: windowMocks.toggleMaximize,
      close: windowMocks.close,
      isMaximized: windowMocks.isMaximized,
      onResized: windowMocks.onResized,
    };
  },
}));

describe("services/desktop/windowControls", () => {
  it("delegates minimize, toggleMaximize, close, and isMaximized to current window", async () => {
    windowMocks.shouldThrowOnGetCurrentWindow = false;
    windowMocks.minimize.mockResolvedValueOnce(undefined);
    windowMocks.toggleMaximize.mockResolvedValueOnce(undefined);
    windowMocks.close.mockResolvedValueOnce(undefined);
    windowMocks.isMaximized.mockResolvedValueOnce(true);

    await minimizeDesktopWindow();
    await toggleMaximizeDesktopWindow();
    await closeDesktopWindow();
    const maximized = await isDesktopWindowMaximized();

    expect(windowMocks.minimize).toHaveBeenCalledTimes(1);
    expect(windowMocks.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(windowMocks.close).toHaveBeenCalledTimes(1);
    expect(windowMocks.isMaximized).toHaveBeenCalledTimes(1);
    expect(maximized).toBe(true);
  });

  it("subscribes to onResized and reports maximized state until disposed", async () => {
    windowMocks.shouldThrowOnGetCurrentWindow = false;
    const unlisten = vi.fn();
    let resizeCallback: (() => void) | undefined;
    windowMocks.onResized.mockImplementationOnce(async (cb: () => void) => {
      resizeCallback = cb;
      return unlisten;
    });
    windowMocks.isMaximized.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const listener = vi.fn();
    const dispose = await subscribeDesktopWindowMaximized(listener);

    resizeCallback?.();
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledWith(true);
    });

    dispose();
    expect(unlisten).toHaveBeenCalledTimes(1);

    resizeCallback?.();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("fails safely outside Tauri or when window APIs reject", async () => {
    windowMocks.shouldThrowOnGetCurrentWindow = true;

    await expect(minimizeDesktopWindow()).resolves.toBeUndefined();
    await expect(toggleMaximizeDesktopWindow()).resolves.toBeUndefined();
    await expect(closeDesktopWindow()).resolves.toBeUndefined();
    await expect(isDesktopWindowMaximized()).resolves.toBe(false);
    const noopDispose = await subscribeDesktopWindowMaximized(vi.fn());
    expect(() => noopDispose()).not.toThrow();

    windowMocks.shouldThrowOnGetCurrentWindow = false;
    windowMocks.minimize.mockRejectedValueOnce(new Error("denied"));
    windowMocks.toggleMaximize.mockRejectedValueOnce(new Error("denied"));
    windowMocks.close.mockRejectedValueOnce(new Error("denied"));
    windowMocks.isMaximized.mockRejectedValueOnce(new Error("denied"));
    windowMocks.onResized.mockRejectedValueOnce(new Error("denied"));

    await expect(minimizeDesktopWindow()).resolves.toBeUndefined();
    await expect(toggleMaximizeDesktopWindow()).resolves.toBeUndefined();
    await expect(closeDesktopWindow()).resolves.toBeUndefined();
    await expect(isDesktopWindowMaximized()).resolves.toBe(false);
    const fallbackDispose = await subscribeDesktopWindowMaximized(vi.fn());
    expect(() => fallbackDispose()).not.toThrow();
  });
});
