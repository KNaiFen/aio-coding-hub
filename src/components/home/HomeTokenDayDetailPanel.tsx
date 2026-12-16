import { useMemo } from "react";
import {
  formatUsageDayHourLabel,
  formatUsageDayHourTickLabel,
  orderedUsageDayHours,
} from "../../services/home/homeUsageDayBoundary";
import type { UsageDayDetailV1, UsageDayHourRow } from "../../services/usage/usage";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatInteger } from "../../utils/formatters";
import { formatTokenValue } from "./homeTokenUsageTable";
function DayDetailLoading() {
  return (
    <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
      <Spinner size="sm" />
      <span>加载日期详情中…</span>
    </div>
  );
}
type DisplayDayHourRow = UsageDayHourRow & {
  label: string;
  tickLabel: string;
};

function buildDisplayDayHours(hours: UsageDayHourRow[], dayStartHour: number): DisplayDayHourRow[] {
  const hoursByHour = new Map(hours.map((row) => [row.hour, row] as const));
  return orderedUsageDayHours(dayStartHour).map((hour) => {
    const row = hoursByHour.get(hour);
    return {
      hour,
      requests_total: row?.requests_total ?? 0,
      total_tokens: row?.total_tokens ?? 0,
      io_total_tokens: row?.io_total_tokens ?? 0,
      label: formatUsageDayHourLabel(hour, dayStartHour),
      tickLabel: formatUsageDayHourTickLabel(hour, dayStartHour),
    };
  });
}

function DayHourlyMiniBarChart({
  hours,
  dayStartHour,
}: {
  hours: UsageDayHourRow[];
  dayStartHour: number;
}) {
  const displayHours = useMemo(
    () => buildDisplayDayHours(hours, dayStartHour),
    [dayStartHour, hours]
  );
  const maxTokens = Math.max(1, ...displayHours.map((row) => row.total_tokens));
  const totalTokens = displayHours.reduce((sum, row) => sum + row.total_tokens, 0);
  const totalRequests = displayHours.reduce((sum, row) => sum + row.requests_total, 0);
  const activeHours = displayHours.filter((row) => row.total_tokens > 0 || row.requests_total > 0);
  const firstActiveHour = activeHours[0] ?? null;
  const lastActiveHour = activeHours[activeHours.length - 1] ?? null;
  const activeRangeText =
    firstActiveHour == null || lastActiveHour == null
      ? "最早 — · 最晚 —"
      : `最早 ${firstActiveHour.label} · 最晚 ${lastActiveHour.label}`;
  const tickLabels = [0, 6, 12, 18, 23].map((index) => displayHours[index]?.tickLabel ?? "");

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <div className="text-xs font-semibold text-foreground">24 小时分布</div>
          <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {formatTokenValue(totalTokens)} · {formatInteger(totalRequests)} 次请求
          </div>
          <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {activeRangeText}
          </div>
        </div>
      </div>
      <figure className="flex h-24 items-end gap-1 border-b border-line-subtle pb-1 pt-2">
        <figcaption className="sr-only">24 小时 Token 分布</figcaption>
        {displayHours.map((row) => {
          const ratio = maxTokens > 0 ? row.total_tokens / maxTokens : 0;
          const height = row.total_tokens > 0 ? Math.max(8, Math.round(ratio * 100)) : 2;
          return (
            <div
              key={row.hour}
              className="flex h-full min-w-[5px] flex-1 items-end"
              title={`${row.label} · ${formatTokenValue(row.total_tokens)} · ${formatInteger(row.requests_total)} 次请求`}
            >
              <div
                data-testid="day-hour-bar"
                className={cn(
                  "w-full rounded-t-[1px] transition-colors",
                  row.total_tokens > 0 ? "bg-primary/85 hover:bg-primary" : "bg-line-subtle/60"
                )}
                style={{ height: `${height}%` }}
              />
            </div>
          );
        })}
      </figure>
      <div className="mt-1.5 grid grid-cols-5 font-mono text-[10px] tabular-nums text-muted-foreground">
        <span>{tickLabels[0]}</span>
        <span className="text-center">{tickLabels[1]}</span>
        <span className="text-center">{tickLabels[2]}</span>
        <span className="text-center">{tickLabels[3]}</span>
        <span className="text-right">{tickLabels[4]}</span>
      </div>
    </div>
  );
}

export function HomeTokenDayDetailPanel({
  detail,
  loading,
  errorText,
  dayStartHour,
}: {
  detail: Pick<UsageDayDetailV1, "hours"> | null;
  loading: boolean;
  errorText: string | null;
  dayStartHour: number;
}) {
  if (loading) return <DayDetailLoading />;

  if (errorText) {
    return (
      <div className="py-6 text-sm text-rose-600 dark:text-rose-300">
        日期详情加载失败：{errorText}
      </div>
    );
  }

  if (!detail) {
    return <div className="py-6 text-sm text-muted-foreground">暂无日期详情。</div>;
  }

  return <DayHourlyMiniBarChart hours={detail.hours} dayStartHour={dayStartHour} />;
}
