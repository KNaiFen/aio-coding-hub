import { Suspense, useMemo } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "./charts/lazyRecharts";
import type { UsageHourlyRow } from "../services/usage/usage";
import { useTheme } from "../hooks/useTheme";
import { cn } from "../utils/cn";
import { buildRecentDayKeys, dayKeyFromLocalDate } from "../utils/dateKeys";
import {
  computeNiceYAxis,
  computeYAxisWidth,
  formatTokensMillions,
  toDateLabel,
} from "../utils/chartHelpers";
import {
  getAxisStyle,
  getGridLineStyle,
  getAxisLineStroke,
  getCursorStroke,
  CHART_ANIMATION,
} from "./charts/chartTheme";
import { buildUsageTokensXAxisTicks } from "./usageTokensChartModel";

type ChartDataPoint = {
  label: string;
  tokens: number;
};

type ChartTooltipProps = {
  active?: boolean;
  payload?: Array<{ value?: unknown }>;
  label?: string;
};

const CustomTooltip = ({ active, payload, label }: ChartTooltipProps) => {
  if (active && payload && payload.length) {
    const value = typeof payload[0]?.value === "number" ? payload[0].value : 0;

    return (
      <div className="rounded-lg border border-line bg-surface-panel px-3 py-2 shadow-panel">
        <p className="mb-1 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
          {label}
        </p>
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-1.5 rounded-full bg-page-accent" />
          <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
            {formatTokensMillions(value)}
          </span>
          <span className="text-[10px] font-medium text-muted-foreground">Tokens</span>
        </div>
      </div>
    );
  }
  return null;
};

export function UsageTokensChart({
  rows,
  days = 15,
  mode = "daily",
  className,
}: {
  rows: UsageHourlyRow[];
  days?: number;
  mode?: "daily" | "todayHourly";
  className?: string;
}) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const axisStyle = useMemo(() => getAxisStyle(isDark), [isDark]);
  const gridLineStyle = useMemo(() => getGridLineStyle(isDark), [isDark]);
  const axisLineStroke = getAxisLineStroke(isDark);
  const cursorStroke = getCursorStroke(isDark);

  const today = dayKeyFromLocalDate(new Date());
  const chartData = useMemo<ChartDataPoint[]>(() => {
    if (mode === "todayHourly") {
      const hourly = Array.from({ length: 24 }, (_, hour) => ({
        label: `${String(hour).padStart(2, "0")}:00`,
        tokens: 0,
      }));
      for (const row of rows) {
        if (row.day === today && Number.isInteger(row.hour) && row.hour >= 0 && row.hour < 24) {
          hourly[row.hour].tokens += Number(row.total_tokens) || 0;
        }
      }
      return hourly;
    }
    const map = new Map<string, number>();
    for (const row of rows) {
      const day = row.day;
      if (!day) continue;
      const prev = map.get(day) ?? 0;
      const next = prev + (Number(row.total_tokens) || 0);
      map.set(day, next);
    }
    return buildRecentDayKeys(days).map((day) => ({
      label: toDateLabel(day),
      tokens: map.get(day) ?? 0,
    }));
  }, [days, mode, rows, today]);

  const yAxisConfig = useMemo(() => {
    const maxY = Math.max(0, ...chartData.map((d) => d.tokens));
    return computeNiceYAxis(maxY, 5);
  }, [chartData]);

  const tickValues = useMemo(() => {
    const ticks: number[] = [];
    for (let v = 0; v <= yAxisConfig.max; v += yAxisConfig.interval) {
      ticks.push(v);
    }
    return ticks;
  }, [yAxisConfig]);

  const yAxisWidth = useMemo(() => computeYAxisWidth(tickValues), [tickValues]);

  const xAxisTicks = useMemo(() => {
    return mode === "todayHourly"
      ? ["00:00", "06:00", "12:00", "18:00", "23:00"]
      : buildUsageTokensXAxisTicks(chartData.map((d) => d.label));
  }, [chartData, mode]);

  return (
    <div className={cn("h-full w-full", className)}>
      <Suspense fallback={<div className="h-full w-full" />}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chartData} margin={{ left: 0, right: 16, top: 8, bottom: 0 }}>
            <defs>
              <linearGradient id="tokenAreaGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--page-accent-color))" stopOpacity={0.18} />
                <stop offset="100%" stopColor="hsl(var(--page-accent-color))" stopOpacity={0} />
              </linearGradient>
            </defs>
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
              domain={[0, yAxisConfig.max]}
              ticks={tickValues}
              axisLine={false}
              tickLine={false}
              tick={{ ...axisStyle }}
              tickFormatter={formatTokensMillions}
              width={yAxisWidth}
            />
            <Tooltip
              content={<CustomTooltip />}
              cursor={{ stroke: cursorStroke, strokeWidth: 1 }}
            />
            <Area
              type="monotone"
              dataKey="tokens"
              stroke="hsl(var(--page-accent-color))"
              strokeWidth={2}
              fill="url(#tokenAreaGradient)"
              animationDuration={CHART_ANIMATION.animationDuration}
              activeDot={{
                r: 4,
                stroke: "hsl(var(--page-accent-color))",
                strokeWidth: 2,
                fill: "hsl(var(--chart-active-dot-fill))",
              }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </Suspense>
    </div>
  );
}
