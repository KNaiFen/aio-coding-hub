import { useCallback, useEffect, useState } from "react";

export const SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY = "aio-show-internal-probe-logs";
export const SHOW_INTERNAL_PROBE_LOGS_EVENT = "aio:show-internal-probe-logs-change";

export function isInternalProbeSource(source: string | null | undefined): boolean {
  return typeof source === "string" && source.trim().length > 0;
}

export function readShowInternalProbeLogsFromStorage(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY);
    if (raw == null) return true;
    return raw !== "false" && raw !== "0";
  } catch {
    return true;
  }
}

export function writeShowInternalProbeLogsToStorage(show: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY, String(show));
  } catch {
    // Best-effort persistence when storage is restricted.
  }
}

export function useShowInternalProbeLogs(): readonly [boolean, (next: boolean) => void] {
  const [showInternalProbes, setShowInternalProbesState] = useState<boolean>(() =>
    readShowInternalProbeLogsFromStorage()
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleCustomChange = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === "boolean") {
        setShowInternalProbesState(detail);
        return;
      }
      setShowInternalProbesState(readShowInternalProbeLogsFromStorage());
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY) return;
      setShowInternalProbesState(readShowInternalProbeLogsFromStorage());
    };

    window.addEventListener(SHOW_INTERNAL_PROBE_LOGS_EVENT, handleCustomChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(SHOW_INTERNAL_PROBE_LOGS_EVENT, handleCustomChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const setShowInternalProbes = useCallback((next: boolean) => {
    setShowInternalProbesState(next);
    writeShowInternalProbeLogsToStorage(next);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent<boolean>(SHOW_INTERNAL_PROBE_LOGS_EVENT, { detail: next })
      );
    }
  }, []);

  return [showInternalProbes, setShowInternalProbes] as const;
}
