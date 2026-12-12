import { useCallback, useMemo, useState } from "react";
import { FolderOpen } from "lucide-react";
import {
  formatUsageDayHourLabel,
  formatUsageDayHourTickLabel,
  orderedUsageDayHours,
} from "../../services/home/homeUsageDayBoundary";
import type { UsageDayDetailV1, UsageDayFolderRow, UsageDayHourRow } from "../../services/usage/usage";
import { Spinner } from "../../ui/Spinner";
import { formatTokensMillions } from "../../utils/chartHelpers";
import { cn } from "../../utils/cn";
import { formatInteger, formatUsdCompact } from "../../utils/formatters";
import {
  TABLE_MONO_TD_CLASS,
  TABLE_TD_CLASS,
  SortableColumnHeader,
  TokenBreakdownInline,
  TotalTokenValue,
  cacheHitRateText,
  compareNumberValue,
  compareTextValue,
  formatTokenValue,
  inputOutputTokenText,
  nextSortState,
  stableSort,
  trimCompactZero,
  type SortState,
  type UsageTokenMetricRow,
} from "./homeTokenUsageTable";

type DayFolderSortKey = "folder" | "totalTokens" | "ioTokens" | "cacheTokens" | "cost";

function cacheTokens(row: UsageTokenMetricRow) {
  return row.cache_creation_input_tokens + row.cache_read_input_tokens;
}

function sortDayFolderRows(
  folders: UsageDayFolderRow[],
  sortState: SortState<DayFolderSortKey> | null
) {
  const indexedFolders = folders.map((folder, originalIndex) => ({ folder, originalIndex }));
  const sorted = sortState
    ? stableSort(
        indexedFolders,
        (left, right) => {
          switch (sortState.key) {
            case "folder":
              return compareTextValue(left.folder.name, right.folder.name, sortState.direction);
            case "totalTokens":
              return compareNumberValue(
                left.folder.total_tokens,
                right.folder.total_tokens,
                sortState.direction
              );
            case "ioTokens":
              return compareNumberValue(
                left.folder.io_total_tokens,
                right.folder.io_total_tokens,
                sortState.direction
              );
            case "cacheTokens":
              return compareNumberValue(
                cacheTokens(left.folder),
                cacheTokens(right.folder),
                sortState.direction
              );
            case "cost":
              return compareNumberValue(
                left.folder.cost_usd,
                right.folder.cost_usd,
                sortState.direction
              );
          }
        },
        (item) => item.originalIndex
      )
    : indexedFolders;
  return sorted.map((item) => item.folder);
}

function InputOutputTokenValue({ row }: { row: Pick<UsageTokenMetricRow, "io_total_tokens"> }) {
  return <span className="whitespace-nowrap tabular-nums">{inputOutputTokenText(row)}</span>;
}

function CacheHitRateBreakdown({ row }: { row: UsageTokenMetricRow }) {
  const cacheText =
    Number.isFinite(row.total_tokens) && row.total_tokens > 0
      ? trimCompactZero(formatTokensMillions(cacheTokens(row)))
      : "—";
  return <TokenBreakdownInline parts={[cacheText, cacheHitRateText(row)]} />;
}

function DayDetailLoading() {
  return (
    <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
      <Spinner size="sm" />
      <span>加载日期详情中…</span>
    </div>
  );
}

function DayFolderUsageTable({ folders }: { folders: UsageDayFolderRow[] }) {
  const [sortState, setSortState] = useState<SortState<DayFolderSortKey> | null>(null);
  const sortedFolders = useMemo(() => sortDayFolderRows(folders, sortState), [folders, sortState]);
  const handleSort = useCallback((key: DayFolderSortKey) => {
    setSortState((current) => nextSortState(current, key));
  }, []);

  if (folders.length === 0) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        当天暂无可展示的文件夹用量。
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-left text-xs">
        <caption className="sr-only">日期文件夹用量明细</caption>
        <thead>
          <tr>
            <SortableColumnHeader
              label="文件夹"
              sortKey="folder"
              sortState={sortState}
              onSort={handleSort}
            />
            <SortableColumnHeader
              label="总Token"
              sortKey="totalTokens"
              sortState={sortState}
              onSort={handleSort}
            />
            <SortableColumnHeader
              label="输入+输出"
              sortKey="ioTokens"
              sortState={sortState}
              onSort={handleSort}
            />
            <SortableColumnHeader
              label="缓存情况"
              sortKey="cacheTokens"
              sortState={sortState}
              onSort={handleSort}
            />
            <SortableColumnHeader
              label="花费"
              sortKey="cost"
              sortState={sortState}
              onSort={handleSort}
            />
          </tr>
        </thead>
        <tbody>
          {sortedFolders.map((folder) => (
            <tr key={folder.key} className="align-top">
              <td className={TABLE_TD_CLASS}>
                <div className="flex min-w-[180px] items-start gap-2">
                  <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{folder.name}</div>
                    {folder.folder_path ? (
                      <div
                        className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground"
                        title={folder.folder_path}
                      >
                        {folder.folder_path}
                      </div>
                    ) : null}
                  </div>
                </div>
              </td>
              <td className={TABLE_MONO_TD_CLASS}>
                <TotalTokenValue row={folder} />
              </td>
              <td className={TABLE_MONO_TD_CLASS}>
                <InputOutputTokenValue row={folder} />
              </td>
              <td className={TABLE_MONO_TD_CLASS}>
                <CacheHitRateBreakdown row={folder} />
              </td>
              <td className={TABLE_MONO_TD_CLASS}>{formatUsdCompact(folder.cost_usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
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
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-foreground">24 小时分布</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {formatTokenValue(totalTokens)} · {formatInteger(totalRequests)} 次请求
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">{activeRangeText}</div>
        </div>
      </div>
      <figure className="flex h-28 items-end gap-1 rounded-lg border border-line-subtle bg-surface-inset px-2 py-2">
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
                  "w-full rounded-sm transition-colors",
                  row.total_tokens > 0
                    ? "bg-primary hover:bg-primary/80"
                    : "bg-surface-muted"
                )}
                style={{ height: `${height}%` }}
              />
            </div>
          );
        })}
      </figure>
      <div className="mt-2 grid grid-cols-5 text-[10px] tabular-nums text-muted-foreground">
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
  detail: UsageDayDetailV1 | null;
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

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(280px,0.85fr)]">
      <div className="min-w-0">
        <div className="mb-3 text-sm font-semibold text-foreground">文件夹 Token 明细</div>
        <DayFolderUsageTable folders={detail.folders} />
      </div>
      <DayHourlyMiniBarChart hours={detail.hours} dayStartHour={dayStartHour} />
    </div>
  );
}
