import { vi } from "vitest";

type TauriEvent<TPayload = unknown> = {
  event: string;
  payload: TPayload;
};

type TauriEventHandler<TPayload = unknown> = (event: TauriEvent<TPayload>) => void;

const listeners = new Map<string, Set<TauriEventHandler<any>>>();

export const emitTauriEvent = (event: string, payload: unknown) => {
  const handlers = listeners.get(event);
  if (!handlers) return;

  // Defensive copy: handlers may unregister while we're iterating.
  Array.from(handlers).forEach((handler) => handler({ event, payload }));
};

export const clearTauriEventListeners = () => {
  listeners.clear();
};

// Back-compat alias (older tests may refer to the reset name).
export const resetTauriEventListeners = clearTauriEventListeners;

async function maybeHandleMockDesktopCommand(
  commandPath: string,
  payload: Record<string, unknown> | undefined
) {
  if (commandPath === "desktop_dialog_open") {
    const selection = await tauriDialogOpen((payload?.options ?? {}) as Record<string, unknown>);
    if (!selection) {
      return null;
    }
    return Array.isArray(selection) ? selection : [selection];
  }

  if (commandPath === "desktop_dialog_save") {
    const selection = await tauriDialogSave((payload?.options ?? {}) as Record<string, unknown>);
    return selection ?? null;
  }

  if (commandPath === "desktop_opener_open_url") {
    const input = (payload?.input ?? payload) as Record<string, unknown> | undefined;
    const url = typeof input?.url === "string" ? input.url : "";
    await tauriOpenUrl(url);
    return true;
  }

  if (commandPath === "desktop_opener_open_path") {
    const input = (payload?.input ?? payload) as Record<string, unknown> | undefined;
    const path = typeof input?.path === "string" ? input.path : "";
    await tauriOpenPath(path);
    return true;
  }

  if (commandPath === "desktop_opener_reveal_item_in_dir") {
    const input = (payload?.input ?? payload) as Record<string, unknown> | undefined;
    const path = typeof input?.path === "string" ? input.path : "";
    await tauriRevealItemInDir(path);
    return true;
  }

  return undefined;
}

export const tauriInvoke = vi.fn<
  (command: string, payload?: Record<string, unknown>) => Promise<unknown>
>(async (command, payload) => {
  const commandPath = String(command).replace(/^\/+/, "");
  return (await maybeHandleMockDesktopCommand(commandPath, payload)) ?? null;
});

export const tauriUnlisten = vi.fn();

export const tauriListen = vi.fn(async (event: string, handler: TauriEventHandler<any>) => {
  const set = listeners.get(event) ?? new Set<TauriEventHandler<any>>();
  set.add(handler);
  listeners.set(event, set);

  return () => {
    tauriUnlisten();
    const current = listeners.get(event);
    current?.delete(handler);
    if (current && current.size === 0) listeners.delete(event);
  };
});

export const tauriEmit = vi.fn(async (event: string, payload?: unknown) => {
  emitTauriEvent(event, payload);
});

export const tauriOpenUrl = vi.fn();
export const tauriOpenPath = vi.fn();
export const tauriRevealItemInDir = vi.fn();
export const tauriDialogOpen = vi.fn();
export const tauriDialogSave = vi.fn();


export class MockChannel<T> {
  private handler: (message: T) => void;
  constructor(handler: (message: T) => void) {
    this.handler = handler;
  }
  __emit(message: T) {
    this.handler(message);
  }
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriInvoke,
  Channel: MockChannel,
}));

vi.mock("@tauri-apps/api/event", () => ({
  emit: tauriEmit,
  listen: tauriListen,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: tauriDialogOpen,
  save: tauriDialogSave,
}));
