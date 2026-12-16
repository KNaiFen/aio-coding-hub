// Usage:
// - Rendered in `HomeOverviewPanel` when the "供应商限额" tab is selected.
// - Displays providers with configured limits and their current usage.
// - Use `HomeProviderLimitPanelContent` for inline rendering without Card wrapper.

import { useMemo } from "react";
import { cliShortLabel } from "../../constants/clis";
import type { ProviderLimitUsageRow } from "../../services/providers/providerLimitUsage";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatPercent, formatUsdRaw } from "../../utils/formatters";
import { AlertTriangle, RefreshCw } from "lucide-react";

/** Format a unix timestamp (seconds) to a short local date-time string like "1/27 14:00" */
function formatWindowTs(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export type HomeProviderLimitPanelProps = {
  rows: ProviderLimitUsageRow[];
  loading: boolean;
  available: boolean | null;
  onRefresh: () => void;
  refreshing: boolean;
};

type LimitDisplay = {
  label: string;
  limit: number;
  usage: number;
  percent: number;
  warning: boolean;
  windowStartTs: number | null; // unix seconds, null for "Total"
  windowEndTs: number | null;
};

function getLimitDisplays(row: ProviderLimitUsageRow): LimitDisplay[] {
  const displays: LimitDisplay[] = [];

  if (row.limit_5h_usd != null) {
    const percent = row.limit_5h_usd > 0 ? row.usage_5h_usd / row.limit_5h_usd : 0;
    displays.push({
      label: "5h",
      limit: row.limit_5h_usd,
      usage: row.usage_5h_usd,
      percent,
      warning: percent >= 0.8,
      windowStartTs: row.window_5h_start_ts,
      windowEndTs: row.window_5h_end_ts,
    });
  }

  if (row.limit_daily_usd != null) {
    const percent = row.limit_daily_usd > 0 ? row.usage_daily_usd / row.limit_daily_usd : 0;
    const modeLabel = row.daily_reset_mode === "rolling" && !row.daily_manual_anchor ? "24h" : "Daily";
    displays.push({
      label: modeLabel,
      limit: row.limit_daily_usd,
      usage: row.usage_daily_usd,
      percent,
      warning: percent >= 0.8,
      windowStartTs: row.window_daily_start_ts,
      windowEndTs: row.window_daily_end_ts,
    });
  }

  if (row.limit_weekly_usd != null) {
    const percent = row.limit_weekly_usd > 0 ? row.usage_weekly_usd / row.limit_weekly_usd : 0;
    displays.push({
      label: "Weekly",
      limit: row.limit_weekly_usd,
      usage: row.usage_weekly_usd,
      percent,
      warning: percent >= 0.8,
      windowStartTs: row.window_weekly_start_ts,
      windowEndTs: row.window_weekly_end_ts,
    });
  }

  if (row.limit_monthly_usd != null) {
    const percent = row.limit_monthly_usd > 0 ? row.usage_monthly_usd / row.limit_monthly_usd : 0;
    displays.push({
      label: "Monthly",
      limit: row.limit_monthly_usd,
      usage: row.usage_monthly_usd,
      percent,
      warning: percent >= 0.8,
      windowStartTs: row.window_monthly_start_ts,
      windowEndTs: row.window_monthly_end_ts,
    });
  }

  if (row.limit_total_usd != null) {
    const percent = row.limit_total_usd > 0 ? row.usage_total_usd / row.limit_total_usd : 0;
    displays.push({
      label: "Total",
      limit: row.limit_total_usd,
      usage: row.usage_total_usd,
      percent,
      warning: percent >= 0.8,
      windowStartTs: null, // Total has no window start
      windowEndTs: null,
    });
  }

  return displays;
}

function ProgressBar({ percent, warning }: { percent: number; warning: boolean }) {
  const width = Math.min(100, Math.max(0, percent * 100));
  return (
    <div className="h-1 w-full overflow-hidden rounded-[1px] bg-surface-muted">
      <div
        className={cn(
          "h-full rounded-[1px] transition-all duration-300",
          warning ? "bg-amber-500" : "bg-primary"
        )}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

function LimitItem({ display }: { display: LimitDisplay }) {
  const windowLabel =
    display.windowStartTs != null && display.windowEndTs != null
      ? `${formatWindowTs(display.windowStartTs)} → ${formatWindowTs(display.windowEndTs)}`
      : null;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-muted-foreground">{display.label}</span>
          {windowLabel && (
            <span className="font-mono tabular-nums text-muted-foreground">{windowLabel}</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {display.warning && <AlertTriangle className="h-3 w-3 text-amber-500" />}
          <span className="font-mono tabular-nums text-foreground">
            {formatUsdRaw(display.usage)} / {formatUsdRaw(display.limit)}
          </span>
          <span className="font-mono tabular-nums text-muted-foreground">
            ({formatPercent(display.percent, 0)})
          </span>
        </div>
      </div>
      <ProgressBar percent={display.percent} warning={display.warning} />
    </div>
  );
}

function ProviderCard({ row }: { row: ProviderLimitUsageRow }) {
  const limitDisplays = useMemo(() => getLimitDisplays(row), [row]);
  const hasWarning = limitDisplays.some((d) => d.warning);

  return (
    <div
      className={cn(
        "py-2.5 transition-colors first:pt-1 hover:bg-state-hover/35",
        hasWarning && "border-l-2 border-amber-500 pl-2.5"
      )}
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-xs text-secondary-foreground">
            <span className="shrink-0 font-mono text-[11px] font-medium uppercase text-muted-foreground">
              {cliShortLabel(row.cli_key)}
            </span>
            <span className="max-w-[180px] truncate font-medium text-foreground">
              {row.provider_name}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
            {!row.enabled && (
              <span className="text-muted-foreground">已禁用</span>
            )}
            {hasWarning && (
              <span className="font-medium text-amber-700 dark:text-amber-300">
                接近限额
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          {limitDisplays.map((display) => (
            <LimitItem key={display.label} display={display} />
          ))}
        </div>
      </div>
    </div>
  );
}

export type HomeProviderLimitPanelContentProps = {
  rows: ProviderLimitUsageRow[];
  loading: boolean;
  available: boolean | null;
  onRefresh?: () => void;
  refreshing?: boolean;
};

/** Content-only version for embedding in external Card */
export function HomeProviderLimitPanelContent({
  rows,
  loading,
  available,
  onRefresh,
  refreshing = false,
}: HomeProviderLimitPanelContentProps) {
  const sortedRows = useMemo(() => {
    return rows.filter((row) => getLimitDisplays(row).length > 0).sort((a, b) => {
      const cliCompare = a.cli_key.localeCompare(b.cli_key);
      if (cliCompare !== 0) return cliCompare;
      return a.provider_name.localeCompare(b.provider_name);
    });
  }, [rows]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner size="sm" />
        加载中...
      </div>
    );
  }

  if (available === false) {
    return <div className="text-sm text-muted-foreground">数据不可用</div>;
  }

  if (sortedRows.length === 0) {
    return <EmptyState title="暂无配置限额的供应商" description="请在供应商编辑界面配置限额。" />;
  }

  return (
    <div className="flex flex-col h-full gap-2">
      <div className="flex items-center justify-between shrink-0">
        <span className="text-xs text-muted-foreground">{sortedRows.length} 个供应商</span>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            title="刷新供应商限额"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 divide-y divide-line-subtle overflow-auto border-t border-line-subtle pr-1 scrollbar-overlay">
        {sortedRows.map((row) => (
          <ProviderCard key={`${row.cli_key}:${row.provider_id}`} row={row} />
        ))}
      </div>
    </div>
  );
}

export function HomeProviderLimitPanel({
  rows,
  loading,
  available,
  onRefresh,
  refreshing,
}: HomeProviderLimitPanelProps) {
  const sortedRows = useMemo(() => {
    return rows.filter((row) => getLimitDisplays(row).length > 0).sort((a, b) => {
      // Sort by CLI key first, then by provider name
      const cliCompare = a.cli_key.localeCompare(b.cli_key);
      if (cliCompare !== 0) return cliCompare;
      return a.provider_name.localeCompare(b.provider_name);
    });
  }, [rows]);

  return (
    <Card padding="sm" className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="text-sm font-semibold">供应商限额</div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{sortedRows.length} 个供应商</span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className={cn(
              "inline-flex items-center gap-1 rounded border border-line-subtle bg-surface-panel px-2 py-1 text-xs font-medium text-foreground transition-colors",
              refreshing
                ? "cursor-not-allowed opacity-50"
                : "hover:border-line hover:bg-state-hover"
            )}
          >
            <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} />
            刷新
          </button>
        </div>
      </div>

      {loading ? (
        <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner size="sm" />
          加载中...
        </div>
      ) : available === false ? (
        <div className="mt-2 text-sm text-muted-foreground">数据不可用</div>
      ) : sortedRows.length === 0 ? (
        <div className="mt-2">
          <EmptyState title="暂无配置限额的供应商" description="请在供应商编辑界面配置限额。" />
        </div>
      ) : (
        <div className="mt-3 min-h-0 flex-1 divide-y divide-line-subtle overflow-auto border-t border-line-subtle pr-1 scrollbar-overlay">
          {sortedRows.map((row) => (
            <ProviderCard key={`${row.cli_key}:${row.provider_id}`} row={row} />
          ))}
        </div>
      )}
    </Card>
  );
}
