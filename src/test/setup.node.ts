import { afterEach, vi } from "vitest";
import { resetTauriEventListeners } from "./mocks/tauri";
import { clearTauriRuntime } from "./utils/tauriRuntime";

afterEach(() => {
  resetTauriEventListeners();
  clearTauriRuntime();
  vi.clearAllMocks();
});
