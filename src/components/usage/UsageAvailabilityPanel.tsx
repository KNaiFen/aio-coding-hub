import { useMemo } from "react";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatInteger, formatPercent, formatDurationMs } from "../../utils/formatters";
import { RefreshCw } from "lucide-react";
import type {
  AvailabilityTimelineData,
  ProviderTimeline,
  TimeBucket,
} from "./usageAvailabilityTimeline";

function rateColor(rate: number) {
  if (rate >= 0.95) return "text-emerald-600 dark:text-emerald-400";
  if (rate >= 0.8) return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
}

function statusDotColor(rate: number) {
  if (rate >= 0.95) return "bg-emerald-500";
  if (rate >= 0.8) return "bg-amber-500";
  return "bg-rose-500";
}

function bucketDotColor(bucket: TimeBucket) {
  if (bucket.totalRequests === 0) return null;
  if (bucket.availabilityRate >= 0.95) return "bg-emerald-500/85 dark:bg-emerald-400";
  if (bucket.availabilityRate >= 0.8) return "bg-amber-500/85 dark:bg-amber-400";
  return "bg-rose-500/85 dark:bg-rose-400";
}

function densityLabel(density: "dense" | "sparse" | "none") {
  if (density === "dense") return "密集";
  if (density === "sparse") return "稀疏";
  return "";
}

function formatTimeLabel(ms: number) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatDateTimeLabel(ms: number) {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function TimeAxisLabels({
  startMs,
  endMs,
  tickCount,
  rangeMs,
}: {
  startMs: number;
  endMs: number;
  tickCount: number;
  rangeMs: number;
}) {
  const showDate = rangeMs > 48 * 60 * 60_000;
  const formatter = showDate ? formatDateTimeLabel : formatTimeLabel;
  const ticks: { label: string; pct: number }[] = [];
  const step = (endMs - startMs) / tickCount;
  for (let i = 0; i <= tickCount; i++) {
    const ms = startMs + step * i;
    ticks.push({ label: formatter(ms), pct: (i / tickCount) * 100 });
  }

  return (
    <div className="relative h-5 font-mono text-[10px] tabular-nums text-muted-foreground">
      {ticks.map((tick) => (
        <span
          key={`${tick.label}-${tick.pct}`}
          className="absolute -translate-x-1/2 whitespace-nowrap"
          style={{ left: `${tick.pct}%` }}
        >
          {tick.label}
        </span>
      ))}
    </div>
  );
}

function BucketBar({ bucket, maxRequests }: { bucket: TimeBucket; maxRequests: number }) {
  if (bucket.totalRequests === 0) {
    return (
      <div className="flex h-full items-end px-px">
        <div className="h-[2px] w-full bg-line-subtle/45" />
      </div>
    );
  }

  const color = bucketDotColor(bucket)!;
  const ratio = maxRequests > 0 ? bucket.totalRequests / maxRequests : 0;
  const heightPct = Math.round(28 + ratio * 72);

  return (
    <div
      className="flex h-full items-end px-px"
      title={
        `${formatTimeLabel(bucket.startMs)} - ${formatTimeLabel(bucket.endMs)}\n` +
        `请求: ${bucket.totalRequests}\n` +
        `成功: ${bucket.successCount}\n` +
        `可用率: ${formatPercent(bucket.availabilityRate, 1)}`
      }
    >
      <div
        className={cn("w-full rounded-t-[1px] transition-opacity hover:opacity-80", color)}
        style={{ height: `${heightPct}%` }}
      />
    </div>
  );
}

function ProviderTimelineRow({
  provider,
  maxBucketRequests,
}: {
  provider: ProviderTimeline;
  maxBucketRequests: number;
}) {
  return (
    <div className="flex items-center gap-0 border-b border-line-subtle transition-colors last:border-b-0 hover:bg-state-hover/40">
      {/* Left: Provider info */}
      <div className="w-44 shrink-0 py-2.5 pr-3">
        <div className="flex items-center gap-2">
          <div
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              provider.totalRequests === 0
                ? "bg-surface-muted"
                : statusDotColor(provider.availabilityRate)
            )}
          />
          <span className="truncate text-xs font-medium text-foreground">
            {provider.providerName}
          </span>
        </div>
        {provider.totalRequests > 0 && (
          <div className="ml-3.5 mt-0.5 text-[10.5px] text-muted-foreground">
            {densityLabel(provider.density)}
          </div>
        )}
      </div>

      {/* Middle: Timeline bars */}
      <div className="min-w-0 flex-1 py-2">
        <div
          className="grid h-7 bg-transparent"
          style={{ gridTemplateColumns: `repeat(${provider.buckets.length}, 1fr)` }}
        >
          {provider.buckets.map((bucket) => (
            <BucketBar
              key={`${bucket.startMs}-${bucket.endMs}`}
              bucket={bucket}
              maxRequests={maxBucketRequests}
            />
          ))}
        </div>
      </div>

      {/* Right: Rate + count */}
      <div className="w-28 shrink-0 py-2.5 pl-3 text-right">
        {provider.totalRequests > 0 ? (
          <>
            <div
              className={cn(
                "font-mono text-xs font-semibold tabular-nums",
                rateColor(provider.availabilityRate)
              )}
            >
              {formatPercent(provider.availabilityRate, 1)}
            </div>
            <div className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
              {formatInteger(provider.totalRequests)} 个请求
            </div>
          </>
        ) : (
          <>
            <div className="text-xs text-muted-foreground">暂无数据</div>
            <div className="text-[10.5px] text-muted-foreground">无请求</div>
          </>
        )}
      </div>
    </div>
  );
}

function AvailabilitySummaryCards({
  providers,
  loading,
}: {
  providers: ProviderTimeline[];
  loading: boolean;
}) {
  const { overallRate, avgLatency, errorRate } = useMemo(() => {
    let totalReqs = 0;
    let totalSuccess = 0;
    let totalDuration = 0;
    for (const p of providers) {
      totalReqs += p.totalRequests;
      totalSuccess += p.successCount;
      totalDuration += p.avgDurationMs * p.totalRequests;
    }
    return {
      overallRate: totalReqs > 0 ? totalSuccess / totalReqs : 0,
      avgLatency: totalReqs > 0 ? totalDuration / totalReqs : 0,
      errorRate: totalReqs > 0 ? (totalReqs - totalSuccess) / totalReqs : 0,
    };
  }, [providers]);

  if (loading) {
    return (
      <div className="grid grid-cols-3 divide-x divide-line-subtle border-b border-line-subtle bg-background">
        {[0, 1, 2].map((key) => (
          <div key={key} className="min-w-0 animate-pulse space-y-1.5 px-4 py-2.5 first:pl-1">
            <div className="h-3 w-16 rounded bg-surface-muted" />
            <div className="h-6 w-20 rounded bg-surface-muted" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-3 divide-x divide-line-subtle border-b border-line-subtle bg-background">
      <div className="min-w-0 space-y-1 px-4 py-2.5 first:pl-1">
        <div className="truncate text-[11px] font-medium text-muted-foreground">总体可用率</div>
        <div className="font-mono text-xl font-semibold leading-[1.15] tracking-tight tabular-nums text-foreground">
          {formatPercent(overallRate, 2)}
        </div>
        <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {providers.length} 个供应商
        </div>
      </div>
      <div className="min-w-0 space-y-1 px-4 py-2.5">
        <div className="truncate text-[11px] font-medium text-muted-foreground">平均延迟</div>
        <div className="font-mono text-xl font-semibold leading-[1.15] tracking-tight tabular-nums text-foreground">
          {formatDurationMs(avgLatency)}
        </div>
      </div>
      <div className="min-w-0 space-y-1 px-4 py-2.5">
        <div className="truncate text-[11px] font-medium text-muted-foreground">错误率</div>
        <div
          className={cn(
            "font-mono text-xl font-semibold leading-[1.15] tracking-tight tabular-nums",
            errorRate >= 0.05 ? "text-amber-700 dark:text-amber-300" : "text-foreground"
          )}
        >
          {formatPercent(errorRate, 2)}
        </div>
      </div>
    </div>
  );
}

export type UsageAvailabilityPanelProps = {
  data: AvailabilityTimelineData | null;
  loading: boolean;
  onRefresh: () => void;
  refreshing: boolean;
};

export function UsageAvailabilityPanel({
  data,
  loading,
  onRefresh,
  refreshing,
}: UsageAvailabilityPanelProps) {
  if (loading || !data) {
    return (
      <div className="flex flex-col gap-4 px-1 pb-4 pt-3">
        <AvailabilitySummaryCards providers={[]} loading />
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner size="sm" />
          加载可用率数据中...
        </div>
      </div>
    );
  }

  if (data.providers.length === 0) {
    return (
      <div className="flex flex-col gap-4 px-1 pb-4 pt-3">
        <AvailabilitySummaryCards providers={[]} loading={false} />
        <EmptyState title="暂无请求记录" description="当有请求经过网关后，可用率数据将自动展示。" />
      </div>
    );
  }

  const maxBucketRequests = Math.max(
    1,
    ...data.providers.flatMap((p) => p.buckets.map((b) => b.totalRequests))
  );

  const tickCount = Math.min(8, data.bucketCount);
  const rangeMs = data.bucketEndMs - data.bucketStartMs;

  return (
    <div className="flex flex-col gap-3 px-1 pb-4 pt-1">
      <AvailabilitySummaryCards providers={data.providers} loading={false} />

      {/* Timeline section */}
      <section className="flex flex-col">
        <div className="flex items-center justify-between border-b border-line-subtle py-2">
          <h3 className="text-xs font-semibold text-foreground">供应商可用性时间线</h3>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              时间分段: {data.bucketSizeLabel}
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={onRefresh}
              disabled={refreshing}
              className="h-7 w-7"
              aria-label="刷新可用率数据"
              title="刷新可用率数据"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Time axis */}
        <div className="flex items-center border-b border-line-subtle bg-surface-panel/60 py-1.5">
          <div className="w-44 shrink-0 pr-3 text-[11px] font-medium text-muted-foreground">
            供应商
          </div>
          <div className="min-w-0 flex-1">
            <TimeAxisLabels
              startMs={data.bucketStartMs}
              endMs={data.bucketEndMs}
              tickCount={tickCount}
              rangeMs={rangeMs}
            />
          </div>
          <div className="w-28 shrink-0 pl-3 text-right text-[11px] font-medium text-muted-foreground">
            可用率
          </div>
        </div>

        {/* Provider rows */}
        <div className="min-h-0 flex-1">
          {data.providers.map((provider) => (
            <ProviderTimelineRow
              key={`${provider.cliKey}:${provider.providerId}`}
              provider={provider}
              maxBucketRequests={maxBucketRequests}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
