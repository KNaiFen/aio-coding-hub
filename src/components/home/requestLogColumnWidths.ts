// Usage:
// - Shared resizable column state and geometry math for HomePage and LogsPage request-log grids.

import { useCallback, useSyncExternalStore } from "react";
import { emitListenerSnapshot } from "../../utils/listeners";

export type RequestLogFixedColumnKey =
  | "status"
  | "provider"
  | "tokens"
  | "cache"
  | "timing"
  | "cost"
  | "time";

export type RequestLogColumnKey = RequestLogFixedColumnKey | "model";

export type RequestLogColumnDef = {
  key: RequestLogColumnKey;
  label: string;
  align: "left" | "right";
  flex?: boolean;
};

export type RequestLogColumnWidths = Record<RequestLogFixedColumnKey, number>;

export const REQUEST_LOG_COLUMN_WIDTHS_STORAGE_KEY = "aio-request-logs-column-widths-v1";

export const REQUEST_LOG_COLUMNS: readonly RequestLogColumnDef[] = [
  { key: "status", label: "状态", align: "left" },
  { key: "model", label: "CLI / 模型 · 诊断与特征", align: "left", flex: true },
  { key: "provider", label: "供应商 / 路由", align: "left" },
  { key: "tokens", label: "输入 / 输出", align: "right" },
  { key: "cache", label: "缓存读 / 写", align: "right" },
  { key: "timing", label: "首字 / 耗时", align: "right" },
  { key: "cost", label: "花费 / 速率", align: "right" },
  { key: "time", label: "时间", align: "right" },
] as const;

const FIXED_COLUMN_KEYS: readonly RequestLogFixedColumnKey[] = [
  "status",
  "provider",
  "tokens",
  "cache",
  "timing",
  "cost",
  "time",
];

const RIGHT_FIXED_COLUMN_KEYS: readonly RequestLogFixedColumnKey[] = [
  "provider",
  "tokens",
  "cache",
  "timing",
  "cost",
  "time",
];

export const WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS: RequestLogColumnWidths = {
  status: 96,
  provider: 148,
  tokens: 78,
  cache: 98,
  timing: 78,
  cost: 86,
  time: 44,
};

export const COMPACT_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS: RequestLogColumnWidths = {
  status: 90,
  provider: 136,
  tokens: 74,
  cache: 92,
  timing: 74,
  cost: 82,
  time: 42,
};

export const REQUEST_LOG_COLUMN_BOUNDS: Record<
  RequestLogFixedColumnKey,
  { min: number; max: number }
> = {
  status: { min: 68, max: 200 },
  provider: { min: 96, max: 420 },
  tokens: { min: 64, max: 180 },
  cache: { min: 72, max: 220 },
  timing: { min: 68, max: 220 },
  cost: { min: 68, max: 180 },
  time: { min: 40, max: 140 },
};

const COMPACT_CONTAINER_BREAKPOINT_PX = 1080;
const MIN_MODEL_COLUMN_WIDTH_PX = 140;
const WIDE_OVERHEAD_PX = 7 * 22 + 2 * 22;
const COMPACT_OVERHEAD_PX = 7 * 16 + 2 * 16;
const MIN_FIXED_WIDTH_SUM = FIXED_COLUMN_KEYS.reduce(
  (sum, key) => sum + REQUEST_LOG_COLUMN_BOUNDS[key].min,
  0
);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sumFixedWidths(widths: RequestLogColumnWidths): number {
  let total = 0;
  for (const key of FIXED_COLUMN_KEYS) {
    total += widths[key];
  }
  return total;
}

function getHorizontalOverhead(containerWidth: number): number {
  return containerWidth > 0 && containerWidth <= COMPACT_CONTAINER_BREAKPOINT_PX
    ? COMPACT_OVERHEAD_PX
    : WIDE_OVERHEAD_PX;
}

function getMaxFixedSum(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(
    MIN_FIXED_WIDTH_SUM,
    Math.floor(containerWidth - getHorizontalOverhead(containerWidth) - MIN_MODEL_COLUMN_WIDTH_PX)
  );
}

export function getDefaultRequestLogColumnWidths(
  containerWidth = 0
): RequestLogColumnWidths {
  return containerWidth > 0 && containerWidth <= COMPACT_CONTAINER_BREAKPOINT_PX
    ? { ...COMPACT_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS }
    : { ...WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS };
}

export function sanitizeRequestLogColumnWidths(
  raw: unknown
): RequestLogColumnWidths | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const next = { ...WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS };
  let hasValidEntry = false;

  for (const key of FIXED_COLUMN_KEYS) {
    const value = record[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const { min, max } = REQUEST_LOG_COLUMN_BOUNDS[key];
    next[key] = Math.round(clamp(value, min, max));
    hasValidEntry = true;
  }

  return hasValidEntry ? next : null;
}

export function resolveEffectiveRequestLogColumnWidths(
  savedWidths: RequestLogColumnWidths | null,
  containerWidth: number
): RequestLogColumnWidths | null {
  if (!savedWidths) return null;
  const maxFixedSum = getMaxFixedSum(containerWidth);
  if (!Number.isFinite(maxFixedSum)) return savedWidths;

  const total = sumFixedWidths(savedWidths);
  if (total <= maxFixedSum) return savedWidths;

  const excess = total - maxFixedSum;
  let totalSlack = 0;
  for (const key of FIXED_COLUMN_KEYS) {
    totalSlack += Math.max(0, savedWidths[key] - REQUEST_LOG_COLUMN_BOUNDS[key].min);
  }

  if (totalSlack <= 0) {
    return {
      status: REQUEST_LOG_COLUMN_BOUNDS.status.min,
      provider: REQUEST_LOG_COLUMN_BOUNDS.provider.min,
      tokens: REQUEST_LOG_COLUMN_BOUNDS.tokens.min,
      cache: REQUEST_LOG_COLUMN_BOUNDS.cache.min,
      timing: REQUEST_LOG_COLUMN_BOUNDS.timing.min,
      cost: REQUEST_LOG_COLUMN_BOUNDS.cost.min,
      time: REQUEST_LOG_COLUMN_BOUNDS.time.min,
    };
  }

  const keepRatio = Math.max(0, (totalSlack - Math.min(excess, totalSlack)) / totalSlack);
  const resolved = { ...savedWidths };
  for (const key of FIXED_COLUMN_KEYS) {
    const { min, max } = REQUEST_LOG_COLUMN_BOUNDS[key];
    const slack = Math.max(0, savedWidths[key] - min);
    resolved[key] = clamp(Math.floor(min + slack * keepRatio), min, max);
  }
  return resolved;
}

export function resizeRequestLogColumns(
  startWidths: RequestLogColumnWidths,
  dividerIndex: number,
  deltaX: number,
  containerWidth = 0
): RequestLogColumnWidths {
  if (!Number.isFinite(deltaX) || dividerIndex < 0 || dividerIndex >= REQUEST_LOG_COLUMNS.length - 1) {
    return { ...startWidths };
  }

  const delta = Math.round(deltaX);
  if (delta === 0) return { ...startWidths };

  const next: RequestLogColumnWidths = { ...startWidths };
  const maxFixedSum = getMaxFixedSum(containerWidth);
  const availableModelSlack = (widths: RequestLogColumnWidths) =>
    Number.isFinite(maxFixedSum)
      ? Math.max(0, maxFixedSum - sumFixedWidths(widths))
      : Number.POSITIVE_INFINITY;

  // Divider 0: status | model (1fr)
  if (dividerIndex === 0) {
    const { min, max } = REQUEST_LOG_COLUMN_BOUNDS.status;
    if (delta > 0) {
      const grow = Math.min(delta, max - next.status, availableModelSlack(next));
      next.status += Math.max(0, grow);
    } else {
      const shrink = Math.min(-delta, next.status - min);
      next.status -= Math.max(0, shrink);
    }
    return next;
  }

  // Divider 1: model (1fr) | provider
  if (dividerIndex === 1) {
    const { min, max } = REQUEST_LOG_COLUMN_BOUNDS.provider;
    const providerDelta = -delta;
    if (providerDelta > 0) {
      const grow = Math.min(providerDelta, max - next.provider, availableModelSlack(next));
      next.provider += Math.max(0, grow);
    } else {
      const shrink = Math.min(-providerDelta, next.provider - min);
      next.provider -= Math.max(0, shrink);
    }
    return next;
  }

  // Dividers 2..6: right-side fixed columns [provider, tokens, cache, timing, cost, time]
  const leftIdx = dividerIndex - 2;
  const rightIdx = dividerIndex - 1;
  const leftKey = RIGHT_FIXED_COLUMN_KEYS[leftIdx];
  const rightKey = RIGHT_FIXED_COLUMN_KEYS[rightIdx];

  if (delta > 0) {
    // Dragging right: widen leftKey by taking width from rightKey (cascading further right if needed).
    let remaining = Math.min(delta, REQUEST_LOG_COLUMN_BOUNDS[leftKey].max - next[leftKey]);
    for (let idx = rightIdx; idx < RIGHT_FIXED_COLUMN_KEYS.length && remaining > 0; idx += 1) {
      const key = RIGHT_FIXED_COLUMN_KEYS[idx];
      const shrinkable = Math.max(0, next[key] - REQUEST_LOG_COLUMN_BOUNDS[key].min);
      const take = Math.min(remaining, shrinkable);
      next[key] -= take;
      next[leftKey] += take;
      remaining -= take;
    }
  } else {
    // Dragging left: widen rightKey by shrinking leftKey first, then borrowing slack from model (1fr).
    let remaining = Math.min(-delta, REQUEST_LOG_COLUMN_BOUNDS[rightKey].max - next[rightKey]);
    const shrinkableLeft = Math.max(0, next[leftKey] - REQUEST_LOG_COLUMN_BOUNDS[leftKey].min);
    const takeFromLeft = Math.min(remaining, shrinkableLeft);
    next[leftKey] -= takeFromLeft;
    next[rightKey] += takeFromLeft;
    remaining -= takeFromLeft;

    if (remaining > 0) {
      const takeFromModel = Math.min(remaining, availableModelSlack(next));
      if (takeFromModel > 0) {
        next[rightKey] += takeFromModel;
      }
    }
  }

  return next;
}

export function formatRequestLogGridTemplate(widths: RequestLogColumnWidths): string {
  return `${widths.status}px minmax(0, 1fr) ${widths.provider}px ${widths.tokens}px ${widths.cache}px ${widths.timing}px ${widths.cost}px ${widths.time}px`;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let initialized = false;
let cachedWidths: RequestLogColumnWidths | null = null;
let lastRawStorageValue: string | null = null;

function readFromStorage(): RequestLogColumnWidths | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(REQUEST_LOG_COLUMN_WIDTHS_STORAGE_KEY);
    if (initialized && raw === lastRawStorageValue) {
      return cachedWidths;
    }
    initialized = true;
    lastRawStorageValue = raw;
    if (!raw) {
      cachedWidths = null;
      return null;
    }
    cachedWidths = sanitizeRequestLogColumnWidths(JSON.parse(raw));
    return cachedWidths;
  } catch {
    initialized = true;
    lastRawStorageValue = null;
    cachedWidths = null;
    return null;
  }
}

function emitChange() {
  emitListenerSnapshot(listeners, (listener) => listener());
}

export function setStoredRequestLogColumnWidths(next: RequestLogColumnWidths | null): void {
  const sanitized = next ? sanitizeRequestLogColumnWidths(next) : null;
  initialized = true;
  cachedWidths = sanitized;
  if (typeof window !== "undefined") {
    try {
      if (sanitized) {
        const serialized = JSON.stringify(sanitized);
        lastRawStorageValue = serialized;
        window.localStorage.setItem(REQUEST_LOG_COLUMN_WIDTHS_STORAGE_KEY, serialized);
      } else {
        lastRawStorageValue = null;
        window.localStorage.removeItem(REQUEST_LOG_COLUMN_WIDTHS_STORAGE_KEY);
      }
    } catch {
      // Persistence is best effort when storage is restricted.
    }
  }
  emitChange();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRequestLogColumnWidths() {
  const savedWidths = useSyncExternalStore(subscribe, readFromStorage, () => null);
  const saveWidths = useCallback((next: RequestLogColumnWidths) => {
    setStoredRequestLogColumnWidths(next);
  }, []);
  const resetWidths = useCallback(() => {
    setStoredRequestLogColumnWidths(null);
  }, []);

  return {
    savedWidths,
    saveWidths,
    resetWidths,
  };
}
