// Usage: 用量页面筛选器组件 — CLI + 时间窗 + 自定义日期。

import { Button } from "../../ui/Button";
import { cn } from "../../utils/cn";
import { cliFilterItemsWith, type CliFilterKey } from "../../constants/clis";
import { PERIOD_ITEMS } from "../../constants/periods";
import type { UsagePeriod } from "../../services/usage/usage";
import type { CustomDateRangeApplied } from "../../hooks/useCustomDateRange";

type UsageFiltersProps = {
  cliKey: CliFilterKey;
  onCliKeyChange: (key: CliFilterKey) => void;
  period: UsagePeriod;
  onPeriodChange: (period: UsagePeriod) => void;
  loading: boolean;
  showCustomForm: boolean;
  customStartDate: string;
  customEndDate: string;
  onCustomStartDateChange: (v: string) => void;
  onCustomEndDateChange: (v: string) => void;
  customApplied: CustomDateRangeApplied | null;
  onApplyCustomRange: () => void;
  onClearCustomRange: () => void;
};

type ButtonGroupItem<T extends string> = { key: T; label: string };
const USAGE_CLI_FILTER_ITEMS = cliFilterItemsWith("usage");

function FilterButtonGroup<T extends string>({
  ariaLabel,
  items,
  value,
  onChange,
  loading,
}: {
  ariaLabel: string;
  items: readonly ButtonGroupItem<T>[];
  value: T;
  onChange: (next: T) => void;
  loading: boolean;
}) {
  return (
    <fieldset className="inline-flex flex-wrap items-center gap-0.5 rounded-md border border-line-subtle bg-surface-inset/70 p-0.5">
      <legend className="sr-only">{ariaLabel}</legend>
      {items.map((item) => {
        const active = value === item.key;
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.key)}
            disabled={loading}
            className={cn(
              "inline-flex h-6 items-center justify-center whitespace-nowrap rounded px-2 text-xs transition-colors",
              active
                ? "cursor-default bg-surface-panel font-medium text-foreground ring-1 ring-inset ring-line-subtle"
                : "cursor-pointer font-normal text-muted-foreground hover:text-foreground",
              "disabled:cursor-not-allowed disabled:opacity-50",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            )}
          >
            {item.label}
          </button>
        );
      })}
    </fieldset>
  );
}

function CustomDateRangeForm({
  customStartDate,
  customEndDate,
  onCustomStartDateChange,
  onCustomEndDateChange,
  onApplyCustomRange,
  onClearCustomRange,
  customApplied,
  loading,
}: Pick<
  UsageFiltersProps,
  | "customStartDate"
  | "customEndDate"
  | "onCustomStartDateChange"
  | "onCustomEndDateChange"
  | "onApplyCustomRange"
  | "onClearCustomRange"
  | "customApplied"
  | "loading"
>) {
  return (
    <div className="flex w-full flex-wrap items-center gap-1.5 pt-1.5 sm:w-auto sm:pt-0">
      <input
        type="date"
        value={customStartDate}
        onChange={(e) => onCustomStartDateChange(e.currentTarget.value)}
        aria-label="开始日期"
        className="h-7 rounded-md border border-line-subtle bg-transparent px-2 font-mono text-xs tabular-nums text-foreground outline-none transition-colors hover:border-line focus:border-ring focus:bg-surface-panel focus:ring-2 focus:ring-ring/20"
      />
      <span className="text-xs text-muted-foreground">→</span>
      <input
        type="date"
        value={customEndDate}
        onChange={(e) => onCustomEndDateChange(e.currentTarget.value)}
        aria-label="结束日期"
        className="h-7 rounded-md border border-line-subtle bg-transparent px-2 font-mono text-xs tabular-nums text-foreground outline-none transition-colors hover:border-line focus:border-ring focus:bg-surface-panel focus:ring-2 focus:ring-ring/20"
      />
      <Button size="sm" variant="primary" onClick={onApplyCustomRange} disabled={loading}>
        应用
      </Button>
      <Button size="sm" variant="ghost" onClick={onClearCustomRange} disabled={loading}>
        清空
      </Button>
      {customApplied ? (
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {customApplied.startDate} → {customApplied.endDate}
        </span>
      ) : null}
    </div>
  );
}

export function UsageFilters({
  cliKey,
  onCliKeyChange,
  period,
  onPeriodChange,
  loading,
  // 自定义日期
  showCustomForm,
  customStartDate,
  customEndDate,
  onCustomStartDateChange,
  onCustomEndDateChange,
  customApplied,
  onApplyCustomRange,
  onClearCustomRange,
}: UsageFiltersProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* CLI 筛选 */}
      <FilterButtonGroup
        ariaLabel="CLI 筛选"
        items={USAGE_CLI_FILTER_ITEMS}
        value={cliKey}
        onChange={onCliKeyChange}
        loading={loading}
      />

      {/* 分隔 */}
      <div className="hidden h-4 w-px bg-line-subtle sm:block" />

      {/* 时间窗筛选 */}
      <FilterButtonGroup
        ariaLabel="时间窗筛选"
        items={PERIOD_ITEMS}
        value={period}
        onChange={onPeriodChange}
        loading={loading}
      />

      {/* 自定义日期范围 */}
      {showCustomForm ? (
        <CustomDateRangeForm
          customStartDate={customStartDate}
          customEndDate={customEndDate}
          onCustomStartDateChange={onCustomStartDateChange}
          onCustomEndDateChange={onCustomEndDateChange}
          onApplyCustomRange={onApplyCustomRange}
          onClearCustomRange={onClearCustomRange}
          customApplied={customApplied}
          loading={loading}
        />
      ) : null}
    </div>
  );
}
