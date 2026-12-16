import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { UsageLeaderboardRow } from "../../services/usage/usage";
import { computeCacheHitRate } from "../../utils/cacheRateMetrics";
import { formatTokensMillions } from "../../utils/chartHelpers";
import { cn } from "../../utils/cn";
import { formatPercent } from "../../utils/formatters";

export const TABLE_TH_CLASS =
  "border-b border-line-subtle bg-surface-panel/75 px-3 py-2 text-left text-[11px] font-medium tracking-wide text-muted-foreground backdrop-blur-sm first:pl-5 last:pr-5";
export const TABLE_TD_CLASS = "border-b border-line-subtle px-3 py-2 first:pl-5 last:pr-5";
export const TABLE_MONO_TD_CLASS =
  "border-b border-line-subtle px-3 py-2 font-mono text-xs tabular-nums text-foreground first:pl-5 last:pr-5";

export type UsageTokenMetricRow = Pick<
  UsageLeaderboardRow,
  | "total_tokens"
  | "io_total_tokens"
  | "input_tokens"
  | "output_tokens"
  | "cache_creation_input_tokens"
  | "cache_read_input_tokens"
>;
type SortDirection = "asc" | "desc";
export type SortState<T extends string> = { key: T; direction: SortDirection };

export function nextSortState<T extends string>(current: SortState<T> | null, key: T): SortState<T> {
  if (current?.key === key) {
    return {
      key,
      direction: current.direction === "desc" ? "asc" : "desc",
    };
  }
  return { key, direction: "desc" };
}

export function compareTextValue(
  left: string | null | undefined,
  right: string | null | undefined,
  direction: SortDirection
) {
  const leftText = left?.trim() ?? "";
  const rightText = right?.trim() ?? "";
  if (!leftText && !rightText) return 0;
  if (!leftText) return 1;
  if (!rightText) return -1;
  const comparison = leftText.localeCompare(rightText, "zh-CN");
  return direction === "asc" ? comparison : -comparison;
}

export function compareNumberValue(
  left: number | null | undefined,
  right: number | null | undefined,
  direction: SortDirection
) {
  const leftValid = left != null && Number.isFinite(left);
  const rightValid = right != null && Number.isFinite(right);
  if (!leftValid && !rightValid) return 0;
  if (!leftValid) return 1;
  if (!rightValid) return -1;
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  return direction === "asc" ? leftNumber - rightNumber : rightNumber - leftNumber;
}

export function stableSort<T>(
  items: T[],
  compare: (left: T, right: T) => number,
  originalIndex: (item: T) => number
) {
  return [...items].sort(
    (left, right) => compare(left, right) || originalIndex(left) - originalIndex(right)
  );
}

export function TableHeaderLabel({ label, note }: { label: string; note?: string }) {
  return (
    <div className="inline-flex items-baseline gap-1 whitespace-nowrap normal-case">
      <span>{label}</span>
      {note ? (
        <span className="text-[10px] font-normal tracking-normal text-muted-foreground">
          （{note}）
        </span>
      ) : null}
    </div>
  );
}

export function SortableColumnHeader<T extends string>({
  label,
  note,
  sortKey,
  sortState,
  onSort,
}: {
  label: string;
  note?: string;
  sortKey: T;
  sortState: SortState<T> | null;
  onSort: (key: T) => void;
}) {
  const activeDirection = sortState?.key === sortKey ? sortState.direction : null;
  const active = activeDirection != null;
  const ariaSort = activeDirection
    ? activeDirection === "asc"
      ? "ascending"
      : "descending"
    : "none";
  const SortIcon = activeDirection
    ? activeDirection === "asc"
      ? ArrowUp
      : ArrowDown
    : ArrowUpDown;

  return (
    <th scope="col" className={TABLE_TH_CLASS} aria-sort={ariaSort}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-left transition hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring/30",
          active && "font-semibold text-primary"
        )}
      >
        <TableHeaderLabel label={label} note={note} />
        <SortIcon
          aria-hidden="true"
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            active ? "text-primary" : "text-muted-foreground"
          )}
        />
      </button>
    </th>
  );
}

export function TokenBreakdownInline({ parts }: { parts: string[] }) {
  return (
    <span aria-label={parts.join("/")} className="inline-flex items-baseline gap-0.5 tabular-nums">
      {parts.map((part, index) => (
        <span key={`${part}-${index}`} className="inline-flex items-baseline gap-0.5">
          {index > 0 ? (
            <span className="text-muted-foreground" aria-hidden="true">
              /
            </span>
          ) : null}
          <span>{part}</span>
        </span>
      ))}
    </span>
  );
}

export function trimCompactZero(value: string) {
  return value.replace(/\.0([KM])$/, "$1").replace(/\.0%$/, "%");
}

export function formatTokenValue(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatTokensMillions(value);
}

export function inputOutputTokenText(row: Pick<UsageTokenMetricRow, "io_total_tokens">) {
  return trimCompactZero(formatTokensMillions(row.io_total_tokens));
}

export function cacheHitRateText(row: UsageTokenMetricRow) {
  const totalWithCache = row.total_tokens;
  const hasValidTotal = Number.isFinite(totalWithCache) && totalWithCache > 0;
  const hitRate = computeCacheHitRate(
    row.input_tokens,
    row.cache_creation_input_tokens,
    row.cache_read_input_tokens
  );
  return hasValidTotal && Number.isFinite(hitRate) ? trimCompactZero(formatPercent(hitRate)) : "—";
}

export function totalTokenText(row: Pick<UsageTokenMetricRow, "total_tokens">) {
  return trimCompactZero(formatTokensMillions(row.total_tokens));
}

export function TotalTokenValue({ row }: { row: Pick<UsageTokenMetricRow, "total_tokens"> }) {
  return <span className="whitespace-nowrap tabular-nums">{totalTokenText(row)}</span>;
}
