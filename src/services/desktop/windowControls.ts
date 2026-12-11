import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Minimize the current desktop window. No-ops safely outside Tauri.
 */
export async function minimizeDesktopWindow(): Promise<void> {
  try {
    await getCurrentWindow().minimize();
  } catch {
    // Best-effort outside Tauri runtime or when window control is unavailable.
  }
}

/**
 * Toggle maximize/restore on the current desktop window. No-ops safely outside Tauri.
 */
export async function toggleMaximizeDesktopWindow(): Promise<void> {
  try {
    await getCurrentWindow().toggleMaximize();
  } catch {
    // Best-effort outside Tauri runtime or when window control is unavailable.
  }
}

/**
 * Close the current desktop window (triggers CloseRequested for tray minimize behavior).
 * No-ops safely outside Tauri.
 */
export async function closeDesktopWindow(): Promise<void> {
  try {
    await getCurrentWindow().close();
  } catch {
    // Best-effort outside Tauri runtime or when window control is unavailable.
  }
}

/**
 * Query whether the current desktop window is maximized. Returns `false` outside Tauri.
 */
export async function isDesktopWindowMaximized(): Promise<boolean> {
  try {
    return await getCurrentWindow().isMaximized();
  } catch {
    return false;
  }
}

/**
 * Subscribe to desktop window resize events and notify listeners with the latest maximized state.
 */
export async function subscribeDesktopWindowMaximized(
  listener: (maximized: boolean) => void
): Promise<() => void> {
  try {
    const appWindow = getCurrentWindow();
    let disposed = false;

    const unlisten = await appWindow.onResized(() => {
      void appWindow
        .isMaximized()
        .then((maximized) => {
          if (!disposed) {
            listener(maximized);
          }
        })
        .catch(() => {
          // Ignore best-effort resize query failures.
        });
    });

    return () => {
      disposed = true;
      try {
        unlisten();
      } catch {
        // Ignore unlisten failures.
      }
    };
  } catch {
    return () => {};
  }
}
