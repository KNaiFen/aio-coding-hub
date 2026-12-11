import { Suspense, useMemo, useState, type ReactNode } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "./charts/lazyRecharts";
import type { UsageProviderCacheRateTrendRowV1 } from "../services/usage/usage";
import { useTheme } from "../hooks/useTheme";
import { cn } from "../utils/cn";
import { formatInteger, formatPercent } from "../utils/formatters";
import {
  pickPaletteColor,
  getAxisStyle,
  getGridLineStyle,
  getTooltipStyle,
  getAxisLineStroke,
  CHART_ANIMATION,
  THRESHOLD_COLORS,
} from "./charts/chartTheme";
import {
  buildProviderTrendTicks,
  providerTrendBucketKey,
  providerTrendBucketLabel,
  providerTrendLabelContext,
} from "./charts/providerTrendAxis";
import { ProviderTrendLegend } from "./charts/ProviderTrendLegend";

const WARN_THRESHOLD = 0.6;

type ChartDataPoint = {
  label: string;
  [provider: string]: string | number | PointMeta | undefined;
};

type PointMeta = {
  denomTokens: number;
  cacheReadTokens: number;
  requestsSuccess: number;
};

type TooltipItem = PointMeta & {
  name: string;
  color: string;
  value: number;
};

type ChartTooltipPayloadEntry = {
  dataKey?: string | number;
  payload?: unknown;
  value?: unknown;
  name?: unknown;
  color?: string;
};

type ChartTooltipProps = {
  active?: boolean;
  payload?: ChartTooltipPayloadEntry[];
  label?: ReactNode;
};

function UsageProviderCacheRateTooltip({
  active,
  payload,
  label,
  isDark,
  tooltipStyle,
}: ChartTooltipProps & {
  isDark: boolean;
  tooltipStyle: ReturnType<typeof getTooltipStyle>;
}) {
  if (!active || !payload || payload.length === 0) return null;

  const items: TooltipItem[] = payload
    .map((entry) => {
      const providerKey = String(entry.dataKey ?? "");
      if (!providerKey) return null;
      const meta = (entry.payload as ChartDataPoint | undefined)?.[`${providerKey}_meta`] as
        | PointMeta
        | undefined;
      const value = entry.value;
      if (value == null || !Number.isFinite(value as number) || !meta) return null;

      return {
        name: entry.name as string,
        color: entry.color ?? "",
        value: value as number,
        ...meta,
      };
    })
    .filter((v): v is TooltipItem => v != null);

  const warnItems = items
    .filter((item) => item.value < WARN_THRESHOLD)
    .sort((a, b) => a.value - b.value);
  const okItems = items
    .filter((item) => item.value >= WARN_THRESHOLD)
    .sort((a, b) => b.denomTokens - a.denomTokens);

  const MAX_ITEMS = 12;
  const renderItems = warnItems.length > 0 ? warnItems : okItems;
  const sliced = renderItems.slice(0, MAX_ITEMS);
  const hidden = renderItems.length - sliced.length;

  return (
    <div
      style={{
        backgroundColor: tooltipStyle.backgroundColor,
        border: tooltipStyle.border,
        borderRadius: tooltipStyle.borderRadius,
        boxShadow: tooltipStyle.boxShadow,
        padding: tooltipStyle.padding,
        color: tooltipStyle.color,
        minWidth: 200,
      }}
    >
      <div style={{ marginBottom: 6, fontWeight: 600 }}>{label}</div>
      {warnItems.length > 0 ? (
        <div style={{ marginBottom: 6, color: isDark ? "#f87171" : "#b91c1c" }}>
          预警（&lt;60%）: {warnItems.length}
        </div>
      ) : (
        <div style={{ marginBottom: 6, color: isDark ? "#9ca3af" : "#64748b" }}>
          供应商: {items.length}
        </div>
      )}
      {sliced.map((item: TooltipItem) => {
        const isWarn = item.value < WARN_THRESHOLD;
        const valueColor = isWarn
          ? isDark
            ? "#f87171"
            : "#b91c1c"
          : isDark
            ? "#eceef2"
            : "#171b24";

        return (
          <div key={item.name}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{
                  display: "inline-block",
                  width: 8,
                  height: 8,
                  borderRadius: 999,
                  background: item.color,
                }}
              />
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {item.name}
              </span>
              <span
                style={{
                  fontVariantNumeric: "tabular-nums",
                  color: valueColor,
                }}
              >
                {formatPercent(item.value, 2)}
              </span>
            </div>
            <div
              style={{
                margin: "2px 0 8px 16px",
                color: isDark ? "#9ca3af" : "#64748b",
                fontSize: 12,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              denom {formatInteger(item.denomTokens)} · read {formatInteger(item.cacheReadTokens)} ·
              ok {formatInteger(item.requestsSuccess)}
            </div>
          </div>
        );
      })}
      {hidden > 0 && (
        <div style={{ marginTop: 4, color: isDark ? "#9ca3af" : "#64748b" }}>
          ... +{hidden}（可通过图例过滤）
        </div>
      )}
    </div>
  );
}

type ProviderSeries = {
  key: string;
  name: string;
  color: string;
  totalDenomTokens: number;
};

export function UsageProviderCacheRateTrendChart({
  rows,
  className,
}: {
  rows: UsageProviderCacheRateTrendRowV1[];
  className?: string;
}) {
  const { resolvedTheme } = useTheme();
  const [hiddenProviders, setHiddenProviders] = useState<ReadonlySet<string>>(() => new Set());
  const isDark = resolvedTheme === "dark";

  const axisStyle = useMemo(() => getAxisStyle(isDark), [isDark]);
  const gridLineStyle = useMemo(() => getGridLineStyle(isDark), [isDark]);
  const tooltipStyle = useMemo(() => getTooltipStyle(isDark), [isDark]);
  const axisLineStroke = getAxisLineStroke(isDark);

  const { xLabels, chartData, providers, warnRanges, yAxisRange } = useMemo(() => {
    const labelContext = providerTrendLabelContext(rows);
    const buckets = new Map<string, UsageProviderCacheRateTrendRowV1>();

    const byProvider = new Map<
      string,
      {
        name: string;
        totalDenomTokens: number;
        points: Map<string, UsageProviderCacheRateTrendRowV1>;
      }
    >();

    for (const row of rows) {
      const key = row.key;
      if (!key) continue;
      const xKey = providerTrendBucketKey(row);
      if (!xKey) continue;
      buckets.set(xKey, row);
      const provider = byProvider.get(key) ?? {
        name: row.name || row.key,
        totalDenomTokens: 0,
        points: new Map(),
      };

      provider.name = row.name || provider.name;
      provider.totalDenomTokens += Number(row.denom_tokens) || 0;
      provider.points.set(xKey, row);
      byProvider.set(key, provider);
    }

    const providers: ProviderSeries[] = Array.from(byProvider.entries())
      .map(([key, value]) => ({ key, ...value }))
      .sort((a, b) => b.totalDenomTokens - a.totalDenomTokens)
      .map((provider, idx) => ({
        key: provider.key,
        name: provider.name,
        color: pickPaletteColor(idx),
        totalDenomTokens: provider.totalDenomTokens,
      }));

    const bucketEntries = Array.from(buckets.entries()).sort(([left], [right]) =>
      left.localeCompare(right)
    );
    const xLabels = bucketEntries.map(([, row]) => providerTrendBucketLabel(row, labelContext));
    const warnAtX: boolean[] = Array.from({ length: bucketEntries.length }, () => false);
    let globalMin = Number.POSITIVE_INFINITY;
    let globalMax = Number.NEGATIVE_INFINITY;

    const chartData: ChartDataPoint[] = bucketEntries.map(([xKey], xIndex) => {
      const label = xLabels[xIndex]!;
      const point: ChartDataPoint = { label };

      providers.forEach((provider) => {
        const providerData = byProvider.get(provider.key);
        const row = providerData?.points.get(xKey);
        if (!row) return;

        const denom = Number(row.denom_tokens) || 0;
        const read = Number(row.cache_read_input_tokens) || 0;
        const ok = Number(row.requests_success) || 0;
        if (!Number.isFinite(denom) || denom <= 0) return;

        const rateRaw = read / denom;
        if (!Number.isFinite(rateRaw)) return;

        const value = Math.max(0, Math.min(1, rateRaw));
        if (!hiddenProviders.has(provider.key)) {
          globalMin = Math.min(globalMin, value);
          globalMax = Math.max(globalMax, value);
          if (value < WARN_THRESHOLD) warnAtX[xIndex] = true;
        }

        point[provider.key] = value;
        point[`${provider.key}_meta`] = {
          denomTokens: denom,
          cacheReadTokens: read,
          requestsSuccess: ok,
        };
      });

      return point;
    });

    // Compute Y-axis range
    const yAxisRange = (() => {
      if (!Number.isFinite(globalMin) || !Number.isFinite(globalMax)) {
        return { min: 0, max: 1, interval: 0.1 };
      }

      const span = Math.max(0.02, globalMax - globalMin);
      const pad = Math.min(0.15, span * 0.25 + 0.02);

      let min = Math.max(0, globalMin - pad);
      let max = Math.min(1, globalMax + pad);

      if (max - min < 0.08) {
        const mid = (min + max) / 2;
        min = Math.max(0, mid - 0.04);
        max = Math.min(1, mid + 0.04);
      }

      const nextSpan = max - min;
      const steps = [0.01, 0.02, 0.05, 0.1];
      const maxTicks = 10;
      const interval = steps.find((step) => Math.ceil(nextSpan / step) <= maxTicks) ?? 0.1;

      min = Math.floor(min / interval) * interval;
      max = Math.ceil(max / interval) * interval;

      min = Math.max(0, min);
      max = Math.min(1, max);

      if (max - min < interval) {
        max = Math.min(1, min + interval);
      }

      return {
        min: Math.round(min * 100) / 100,
        max: Math.round(max * 100) / 100,
        interval,
      };
    })();

    // Compute warning ranges
    const warnRanges: Array<{ x1: string; x2: string }> = [];
    let start: number | null = null;
    for (let i = 0; i < warnAtX.length; i += 1) {
      if (warnAtX[i]) {
        if (start == null) start = i;
        continue;
      }
      if (start != null) {
        warnRanges.push({ x1: xLabels[start]!, x2: xLabels[i - 1]! });
        start = null;
      }
    }
    if (start != null) {
      warnRanges.push({ x1: xLabels[start]!, x2: xLabels[warnAtX.length - 1]! });
    }

    return { xLabels, chartData, providers, warnRanges, yAxisRange };
  }, [hiddenProviders, rows]);

  const yAxisTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let v = yAxisRange.min; v <= yAxisRange.max; v += yAxisRange.interval) {
      ticks.push(Math.round(v * 100) / 100);
    }
    return ticks;
  }, [yAxisRange]);

  const xAxisTicks = useMemo(() => buildProviderTrendTicks(xLabels), [xLabels]);

  const lineWidth = providers.length > 25 ? 1.5 : 2;

  const toggleProvider = (providerKey: string) => {
    setHiddenProviders((current) => {
      const next = new Set(current);
      if (next.has(providerKey)) next.delete(providerKey);
      else next.add(providerKey);
      return next;
    });
  };

  return (
    <div className={cn("flex h-full min-h-0 w-full flex-col", className)}>
      <ProviderTrendLegend
        providers={providers}
        hiddenProviders={hiddenProviders}
        onToggle={toggleProvider}
      />
      <div className="min-h-0 flex-1">
        <Suspense fallback={<div className="h-full w-full" />}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={chartData}
              margin={{ left: 0, right: 16, top: 12, bottom: 0 }}
              accessibilityLayer
              aria-label="供应商缓存命中率趋势图"
            >
              <CartesianGrid
                vertical={false}
                stroke={gridLineStyle.stroke}
                strokeDasharray={gridLineStyle.strokeDasharray}
              />
              <XAxis
                dataKey="label"
                axisLine={{ stroke: axisLineStroke }}
                tickLine={false}
                tick={{ ...axisStyle }}
                ticks={xAxisTicks}
                interval="preserveStartEnd"
              />
              <YAxis
                domain={[yAxisRange.min, yAxisRange.max]}
                ticks={yAxisTicks}
                axisLine={false}
                tickLine={false}
                tick={{ ...axisStyle }}
                tickFormatter={(v: number) => formatPercent(v, 0)}
                width={45}
              />
              <Tooltip
                content={
                  <UsageProviderCacheRateTooltip isDark={isDark} tooltipStyle={tooltipStyle} />
                }
              />
              <ReferenceLine
                y={WARN_THRESHOLD}
                stroke={THRESHOLD_COLORS.warningLine}
                strokeDasharray="3 3"
                strokeWidth={1}
              />
              {warnRanges.map((range) => (
                <ReferenceArea
                  key={`${range.x1}:${range.x2}`}
                  x1={range.x1}
                  x2={range.x2}
                  fill={THRESHOLD_COLORS.warning}
                  fillOpacity={1}
                />
              ))}
              {providers.map((provider) => (
                <Line
                  key={provider.key}
                  type="monotone"
                  dataKey={provider.key}
                  name={provider.name}
                  stroke={provider.color}
                  strokeWidth={lineWidth}
                  dot={false}
                  hide={hiddenProviders.has(provider.key)}
                  animationDuration={CHART_ANIMATION.animationDuration}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </Suspense>
      </div>
    </div>
  );
}
