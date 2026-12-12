const runtime = globalThis as typeof globalThis & { __TAURI_INTERNALS__?: Record<string, unknown> };

export function setTauriRuntime() {
  runtime.__TAURI_INTERNALS__ = {};
}

export function clearTauriRuntime() {
  delete runtime.__TAURI_INTERNALS__;
}
