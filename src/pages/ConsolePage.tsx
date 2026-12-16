// Usage: Runtime log console. Shows in-memory app logs (time / level / title) with optional on-demand details.
// Request log details are persisted separately and should not be displayed here.

import { memo, useCallback, useMemo, useReducer, useRef, useState } from "react";
import {
  clearConsoleLogs,
  formatConsoleLogDetails,
  formatConsoleLogDetailsSmart,
  getConsoleDebugEnabled,
  setConsoleDebugEnabled,
  type ConsoleLogEntry,
  type ConsoleLogLevel,
  useConsoleLogs,
} from "../services/consoleLog";
import { collectAppMemoryDiagnostics } from "../services/app/memoryDiagnostics";
import { gatewayEventNames } from "../constants/gatewayEvents";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Activity, ChevronRight, Filter, Search, Terminal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";
import { PageHeader } from "../ui/PageHeader";
import { Switch } from "../ui/Switch";
import { cn } from "../utils/cn";

function copyToClipboard(text: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => {
      toast("已复制到剪贴板");
    })
    .catch(() => {});
}

function levelText(level: ConsoleLogEntry["level"]) {
  switch (level) {
    case "error":
      return "ERROR";
    case "warn":
      return "WARN";
    case "debug":
      return "DEBUG";
    default:
      return "INFO";
  }
}

function getLevelBadgeStyles(level: ConsoleLogEntry["level"]) {
  switch (level) {
    case "error":
      return "text-rose-600 dark:text-rose-400";
    case "warn":
      return "text-amber-700 dark:text-amber-300";
    case "debug":
      return "text-muted-foreground";
    default:
      return "text-emerald-700 dark:text-emerald-400";
  }
}
/** Left color bar indicator class based on event type and level */
function getRowIndicatorClass(entry: ConsoleLogEntry): string | null {
  if (entry.eventType === gatewayEventNames.circuit) {
    if (entry.level === "warn") return "border-l-2 border-l-rose-500";
    if (entry.level === "info") return "border-l-2 border-l-emerald-500";
  }
  if (entry.level === "error") return "border-l-2 border-l-rose-500 bg-rose-500/5";
  return null;
}

const ROW_GRID_CLASS = "grid grid-cols-[136px_64px_1fr_20px] gap-2.5";

const LEVEL_CHIPS: ConsoleLogLevel[] = ["error", "warn", "info", "debug"];
const ALL_LEVELS = new Set<ConsoleLogLevel>(LEVEL_CHIPS);

type ConsolePageState = {
  autoScroll: boolean;
  debugEnabled: boolean;
  diagnosticsRunning: boolean;
  showFilters: boolean;
  searchQuery: string;
  levelFilter: Set<ConsoleLogLevel>;
};

type ConsolePageAction =
  | { type: "setAutoScroll"; value: boolean }
  | { type: "setDebugEnabled"; value: boolean }
  | { type: "setDiagnosticsRunning"; value: boolean }
  | { type: "toggleFilters" }
  | { type: "setSearchQuery"; value: string }
  | { type: "toggleLevel"; level: ConsoleLogLevel };

function createConsolePageState(): ConsolePageState {
  return {
    autoScroll: true,
    debugEnabled: getConsoleDebugEnabled(),
    diagnosticsRunning: false,
    showFilters: false,
    searchQuery: "",
    levelFilter: new Set(ALL_LEVELS),
  };
}

function consolePageReducer(state: ConsolePageState, action: ConsolePageAction): ConsolePageState {
  switch (action.type) {
    case "setAutoScroll":
      return { ...state, autoScroll: action.value };
    case "setDebugEnabled":
      return { ...state, debugEnabled: action.value };
    case "setDiagnosticsRunning":
      return { ...state, diagnosticsRunning: action.value };
    case "toggleFilters":
      return { ...state, showFilters: !state.showFilters };
    case "setSearchQuery":
      return { ...state, searchQuery: action.value };
    case "toggleLevel": {
      const levelFilter = new Set(state.levelFilter);
      if (levelFilter.has(action.level)) {
        levelFilter.delete(action.level);
      } else {
        levelFilter.add(action.level);
      }
      return { ...state, levelFilter };
    }
  }
}

function matchesSearch(entry: ConsoleLogEntry, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  if (entry.title.toLowerCase().includes(q)) return true;
  if (entry.meta?.trace_id?.toLowerCase().includes(q)) return true;
  if (entry.meta?.cli_key?.toLowerCase().includes(q)) return true;
  if (entry.meta?.error_code?.toLowerCase().includes(q)) return true;
  if (entry.meta?.providers?.some((p) => p.toLowerCase().includes(q))) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Meta tags component
// ---------------------------------------------------------------------------

function MetaTags({ meta }: { meta: ConsoleLogEntry["meta"] }) {
  if (!meta) return null;
  const hasAny =
    meta.trace_id ||
    meta.cli_key ||
    meta.error_code ||
    (meta.providers && meta.providers.length > 0);
  if (!hasAny) return null;

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
      {meta.trace_id ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            copyToClipboard(meta.trace_id!);
          }}
          className="inline-flex cursor-pointer items-center font-mono text-[11px] text-secondary-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
          title="点击复制 Trace ID"
        >
          trace:{meta.trace_id.slice(0, 8)}
        </button>
      ) : null}
      {meta.cli_key ? (
        <span className="inline-flex items-center font-mono text-[11px] text-muted-foreground">
          cli:{meta.cli_key}
        </span>
      ) : null}
      {meta.error_code ? (
        <span className="inline-flex items-center font-mono text-[11px] text-rose-600 dark:text-rose-400">
          {meta.error_code}
        </span>
      ) : null}
      {meta.providers?.map((p) => (
        <span
          key={p}
          className="inline-flex items-center font-mono text-[11px] text-muted-foreground"
        >
          {p}
        </span>
      ))}
    </div>
  );
}

type ConsoleLogRowProps = {
  entry: ConsoleLogEntry;
  /** Callback ref from virtualizer for dynamic size measurement */
  measureRef: (node: HTMLElement | null) => void;
  dataIndex: number;
};

const ConsoleLogRow = memo(function ConsoleLogRow({
  entry,
  measureRef,
  dataIndex,
}: ConsoleLogRowProps) {
  const hasDetails = entry.details !== undefined;
  const [smartText, setSmartText] = useState<string | null>(null);
  const [rawText, setRawText] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const indicatorClass = getRowIndicatorClass(entry);

  const row = (
    <div
      className={cn(
        ROW_GRID_CLASS,
        "items-start px-3 py-2 group-hover:bg-state-hover/40 transition-colors duration-150"
      )}
    >
      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground pt-0.5">
        {entry.tsText}
      </span>
      <div className="flex items-center pt-0.5">
        <span
          className={cn(
            "inline-flex shrink-0 items-center font-mono text-[11px] font-medium leading-4",
            getLevelBadgeStyles(entry.level)
          )}
        >
          {levelText(entry.level)}
        </span>
      </div>
      <div className="min-w-0">
        <span className="whitespace-pre-wrap break-words font-sans text-[12.5px] leading-relaxed text-foreground">
          {entry.title}
        </span>
        <MetaTags meta={entry.meta} />
      </div>
      <span className="flex justify-end text-muted-foreground group-open:text-foreground transition-colors duration-150 pt-0.5">
        {hasDetails ? (
          <ChevronRight className="h-3.5 w-3.5 transition-transform duration-150 group-open:rotate-90" />
        ) : null}
      </span>
    </div>
  );

  if (!hasDetails) {
    return (
      <div
        ref={measureRef}
        data-index={dataIndex}
        className={cn(
          "group border-b border-line-subtle transition-colors duration-150",
          indicatorClass
        )}
      >
        {row}
      </div>
    );
  }

  return (
    <details
      ref={measureRef}
      data-index={dataIndex}
      className={cn(
        "group border-b border-line-subtle transition-colors duration-150",
        indicatorClass
      )}
      onToggle={(e) => {
        const nextOpen = e.currentTarget.open;
        setIsOpen(nextOpen);

        if (!nextOpen) return;
        if (smartText != null) return;
        const nextSmart = formatConsoleLogDetailsSmart(entry);
        setSmartText(nextSmart ?? "");
        const nextRaw = formatConsoleLogDetails(entry.details);
        setRawText(nextRaw ?? "");
      }}
    >
      <summary
        className={cn(
          "block cursor-pointer select-none outline-none transition-colors duration-150",
          "list-none [&::-webkit-details-marker]:hidden [&::marker]:content-none",
          "focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        )}
      >
        {row}
      </summary>
      {isOpen ? (
        <div className={cn(ROW_GRID_CLASS, "border-t border-line-subtle bg-surface-inset/45 px-3 py-2.5")}>
          <div className="col-start-3 col-span-2 space-y-2">
            <pre className="scrollbar-overlay max-h-60 overflow-auto border-l-2 border-line pl-3 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap">
              {smartText == null ? "加载中…" : smartText ? smartText : "// 无可显示的详情"}
            </pre>
            <details className="group/raw border-t border-line-subtle/70 pt-1.5">
              <summary className="inline-flex cursor-pointer select-none items-center gap-1 text-[10.5px] font-medium text-muted-foreground transition-colors hover:text-foreground">
                <ChevronRight className="h-3 w-3 transition-transform duration-150 group-open/raw:rotate-90" />
                原始数据
              </summary>
              <pre className="scrollbar-overlay mt-1.5 max-h-40 overflow-auto border-l-2 border-line-subtle pl-3 font-mono text-[11px] leading-relaxed text-secondary-foreground">
                {rawText == null ? "加载中…" : rawText ? rawText : "// 无原始数据"}
              </pre>
            </details>
          </div>
        </div>
      ) : null}
    </details>
  );
});

// Estimated row height for collapsed console log entries (px)
const ESTIMATED_ROW_HEIGHT = 56;

export function ConsolePage() {
  const logsContainerRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRef = useRef(true);
  const visibleLogCountRef = useRef(0);
  const scrollToIndexRef = useRef<((index: number) => void) | null>(null);
  const scheduleScrollToBottom = useCallback((force = false) => {
    const scroll = () => {
      if (!force && !autoScrollRef.current) return;
      const count = visibleLogCountRef.current;
      if (count <= 0) return;
      scrollToIndexRef.current?.(count - 1);
    };

    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(scroll);
      return;
    }
    setTimeout(scroll, 0);
  }, []);
  const logs = useConsoleLogs(scheduleScrollToBottom);
  const [state, dispatch] = useReducer(consolePageReducer, undefined, createConsolePageState);
  const { autoScroll, debugEnabled, diagnosticsRunning, showFilters, searchQuery, levelFilter } =
    state;

  const visibleLogs = useMemo(() => {
    let filtered = debugEnabled ? logs : logs.filter((entry) => entry.level !== "debug");

    // Apply level filter (only when filters are shown and user has deselected something)
    if (showFilters && levelFilter.size < 4) {
      filtered = filtered.filter((entry) => levelFilter.has(entry.level));
    }

    // Apply text search
    if (showFilters && searchQuery) {
      filtered = filtered.filter((entry) => matchesSearch(entry, searchQuery));
    }

    return filtered;
  }, [logs, debugEnabled, showFilters, levelFilter, searchQuery]);

  const hiddenCount = logs.length - visibleLogs.length;

  const virtualizer = useVirtualizer({
    count: visibleLogs.length,
    getScrollElement: () => logsContainerRef.current,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: 10,
  });
  scrollToIndexRef.current = (index) => {
    virtualizer.scrollToIndex(index, { align: "end" });
  };
  autoScrollRef.current = autoScroll;
  visibleLogCountRef.current = visibleLogs.length;

  const virtualItems = virtualizer.getVirtualItems();

  // Detect user scroll to auto-disable/enable auto-scroll
  const handleScroll = useCallback(() => {
    const el = logsContainerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
    dispatch({ type: "setAutoScroll", value: atBottom });
  }, []);

  const toggleLevel = useCallback((level: ConsoleLogLevel) => {
    dispatch({ type: "toggleLevel", level });
  }, []);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="shrink-0">
        <PageHeader
          title="控制台"
          actions={
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex h-7 items-center gap-1.5 text-xs text-muted-foreground">
                <span>自动滚动</span>
                <Switch
                  checked={autoScroll}
                  onCheckedChange={(next) => {
                    dispatch({ type: "setAutoScroll", value: next });
                    if (next) scheduleScrollToBottom(true);
                  }}
                  size="sm"
                />
              </div>
              <div className="flex h-7 items-center gap-1.5 text-xs text-muted-foreground">
                <span>调试日志</span>
                <Switch
                  checked={debugEnabled}
                  onCheckedChange={(next) => {
                    setConsoleDebugEnabled(next);
                    dispatch({ type: "setDebugEnabled", value: next });
                    toast(next ? "已开启调试日志" : "已关闭调试日志");
                  }}
                  size="sm"
                />
              </div>
              <div aria-hidden="true" className="hidden h-3.5 w-px bg-line-subtle sm:block" />
              <Button
                size="sm"
                onClick={() => dispatch({ type: "toggleFilters" })}
                variant="ghost"
                className={cn(
                  showFilters &&
                    "bg-surface-panel font-medium text-primary ring-1 ring-inset ring-line-subtle"
                )}
              >
                <Filter className="h-3.5 w-3.5" />
                过滤
              </Button>
              <Button
                size="sm"
                onClick={async () => {
                  if (diagnosticsRunning) return;
                  dispatch({ type: "setDiagnosticsRunning", value: true });
                  try {
                    await collectAppMemoryDiagnostics();
                    toast("已生成内存诊断日志");
                  } catch {
                    toast("内存诊断失败，请查看错误日志");
                  } finally {
                    dispatch({ type: "setDiagnosticsRunning", value: false });
                  }
                }}
                variant="ghost"
                disabled={diagnosticsRunning}
              >
                <Activity className="h-3.5 w-3.5" />
                内存诊断
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  clearConsoleLogs();
                  toast("已清空控制台日志");
                }}
                variant="ghost"
                className="text-muted-foreground hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空日志
              </Button>
            </div>
          }
        />
      </div>

      {/* Filter bar */}
      {showFilters ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-line-subtle py-2">
          <div className="relative min-w-[200px] max-w-[340px] flex-1">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => dispatch({ type: "setSearchQuery", value: e.currentTarget.value })}
              placeholder="搜索标题、trace_id、错误码..."
              aria-label="搜索控制台日志"
              className="h-7 w-full rounded-md border border-line-subtle bg-transparent pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground outline-none transition-colors hover:border-line focus:border-ring focus:bg-surface-panel focus:ring-2 focus:ring-ring/20"
            />
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-md border border-line-subtle bg-surface-inset/70 p-0.5">
            {LEVEL_CHIPS.map((level) => {
              const active = levelFilter.has(level);
              return (
                <button
                  key={level}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleLevel(level)}
                  className={cn(
                    "cursor-pointer rounded px-2 py-0.5 font-mono text-[11px] transition-colors",
                    active
                      ? cn(
                          "bg-surface-panel font-semibold ring-1 ring-inset ring-line-subtle",
                          getLevelBadgeStyles(level)
                        )
                      : "font-medium text-muted-foreground/50 hover:text-muted-foreground"
                  )}
                >
                  {levelText(level)}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className={cn(
            ROW_GRID_CLASS,
            "shrink-0 items-center border-b border-line-subtle bg-surface-panel/75 px-3 py-2 text-[11px] font-medium text-muted-foreground"
          )}
        >
          <span>时间</span>
          <span>级别</span>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span>事件与元数据</span>
            <div className="flex items-center gap-2.5 font-mono text-[11px] font-normal tabular-nums text-muted-foreground">
              <span>
                共 <span className="text-foreground">{visibleLogs.length}</span> 条
              </span>
              {hiddenCount > 0 ? (
                <>
                  <span aria-hidden="true" className="text-line-strong">
                    ·
                  </span>
                  <span>已隐藏 {hiddenCount} 条日志</span>
                </>
              ) : null}
            </div>
          </div>
          <span aria-hidden="true" />
        </div>

        <div
          ref={logsContainerRef}
          onScroll={handleScroll}
          className="scrollbar-overlay min-h-0 flex-1 overflow-auto bg-background font-mono text-[12px] leading-relaxed text-foreground"
        >
          {visibleLogs.length === 0 ? (
            <EmptyState
              className="px-4 py-16"
              icon={<Terminal className="h-5 w-5 text-muted-foreground" />}
              title={logs.length === 0 ? "暂无日志" : "暂无可显示的日志"}
              description={logs.length === 0 ? "系统日志将在这里显示" : "调整过滤器以查看更多日志"}
            />
          ) : (
            <div
              style={{
                height: virtualizer.getTotalSize(),
                width: "100%",
                position: "relative",
              }}
            >
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${virtualItems[0]?.start ?? 0}px)`,
                }}
              >
                {virtualItems.map((virtualRow) => (
                  <ConsoleLogRow
                    key={visibleLogs[virtualRow.index].id}
                    entry={visibleLogs[virtualRow.index]}
                    measureRef={virtualizer.measureElement}
                    dataIndex={virtualRow.index}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
