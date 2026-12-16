import type { ReactNode, RefObject } from "react";
import type { UsageDataPanelProps } from "./UsageDataPanel";
import { TabList } from "../../ui/TabList";
import { cn } from "../../utils/cn";
import { formatInteger } from "../../utils/formatters";
import { PROVIDER_FILTER_ALL, SCOPE_ITEMS, USAGE_TABLE_TAB_ITEMS } from "./constants";
import { CacheTrendBody, MetricsTrendBody, UsageTableBody } from "./UsageDataPanelBodies";
import { UsageAvailabilityPanel } from "../../components/usage/UsageAvailabilityPanel";

function UsageScopeGroup({
  scope,
  onChangeScope,
  loading,
}: Pick<UsageDataPanelProps, "scope" | "onChangeScope" | "loading">) {
  return (
    <fieldset className="inline-flex flex-wrap items-center gap-0.5 rounded-md border border-line-subtle bg-surface-inset/70 p-0.5">
      <legend className="sr-only">维度筛选</legend>
      {SCOPE_ITEMS.map((item) => {
        const active = scope === item.key;
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChangeScope(item.key)}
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

function UsagePanelTitle({
  tableTab,
  cacheTrendProviderCount,
  metricsTrendProviderCount,
}: Pick<
  UsageDataPanelProps,
  "tableTab" | "cacheTrendProviderCount" | "metricsTrendProviderCount"
>) {
  if (tableTab === "cacheTrend") {
    if (cacheTrendProviderCount > 0) {
      return `${formatInteger(cacheTrendProviderCount)} 供应商 · 命中率走势`;
    }
    return "命中率走势";
  }
  if (tableTab === "metricsTrend") {
    if (metricsTrendProviderCount > 0) {
      return `${formatInteger(metricsTrendProviderCount)} 供应商 · 性能趋势`;
    }
    return "性能趋势";
  }
  return null;
}

function UsageProviderFilterSelect({
  providerSelectValue,
  providerOptions,
  onProviderIdChange,
  loading,
}: Pick<UsageDataPanelProps, "providerSelectValue" | "providerOptions" | "onProviderIdChange"> & {
  loading: boolean;
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="whitespace-nowrap text-xs font-medium text-muted-foreground">供应商</span>
      <select
        value={providerSelectValue}
        aria-label="供应商筛选"
        onChange={(e) => {
          const next = e.currentTarget.value;
          onProviderIdChange(next === PROVIDER_FILTER_ALL ? null : Number(next));
        }}
        disabled={loading}
        className="h-7 min-w-44 appearance-none rounded-md border border-line-subtle bg-transparent pl-2.5 pr-7 text-xs text-foreground outline-none transition-colors ui-select-chevron hover:border-line focus:border-ring focus:bg-surface-panel focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60"
      >
        <option value={PROVIDER_FILTER_ALL}>全部</option>
        {providerOptions.map((option) => (
          <option key={option.id} value={String(option.id)}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function UsageDataPanelHeader({
  tableTab,
  onChangeTableTab,
  scope,
  onChangeScope,
  loading,
  cacheTrendProviderCount,
  metricsTrendProviderCount,
  providerSelectValue,
  providerOptions,
  onProviderIdChange,
  providersLoading,
}: Pick<
  UsageDataPanelProps,
  | "tableTab"
  | "onChangeTableTab"
  | "scope"
  | "onChangeScope"
  | "loading"
  | "cacheTrendProviderCount"
  | "metricsTrendProviderCount"
  | "providerSelectValue"
  | "providerOptions"
  | "onProviderIdChange"
  | "providersLoading"
>) {
  const titleText = UsagePanelTitle({
    tableTab,
    cacheTrendProviderCount,
    metricsTrendProviderCount,
  });

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line-subtle px-1 pt-2">
      <div className="flex flex-wrap items-center gap-3">
        <TabList
          ariaLabel="用量数据视图"
          items={USAGE_TABLE_TAB_ITEMS}
          value={tableTab}
          onChange={onChangeTableTab}
          variant="underline"
          className="shrink-0 border-b-0"
          buttonClassName="py-2"
          size="sm"
        />
        {tableTab === "usage" && (
          <>
            <div aria-hidden="true" className="hidden h-3.5 w-px bg-line-subtle sm:block" />
            <div className="pb-1">
              <UsageScopeGroup scope={scope} onChangeScope={onChangeScope} loading={loading} />
            </div>
          </>
        )}
      </div>
      <div className="flex items-center gap-3 pb-1.5">
        {titleText ? (
          <div className="font-mono text-xs tabular-nums text-muted-foreground">{titleText}</div>
        ) : null}
        <UsageProviderFilterSelect
          providerSelectValue={providerSelectValue}
          providerOptions={providerOptions}
          onProviderIdChange={onProviderIdChange}
          loading={loading || providersLoading}
        />
      </div>
    </div>
  );
}

function UsageStaleBar({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className="h-0.5 w-full overflow-hidden bg-surface-inset">
      <div className="h-full w-1/3 animate-[loading_1.5s_ease-in-out_infinite] bg-primary" />
    </div>
  );
}

function UsageDataPanelScrollArea({
  activeStale,
  children,
}: {
  activeStale: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`min-h-0 flex-1 scrollbar-overlay transition-opacity lg:overflow-y-auto ${
        activeStale ? "opacity-60" : ""
      }`}
    >
      {children}
    </div>
  );
}

function CacheTrendPanelBody({
  activeStale,
  cacheTrendLoading,
  cacheTrendRows,
  errorText,
  customPending,
  period,
  customApplied,
}: Pick<
  UsageDataPanelProps,
  | "cacheTrendLoading"
  | "cacheTrendRows"
  | "errorText"
  | "customPending"
  | "period"
  | "customApplied"
> & { activeStale: boolean }) {
  return (
    <UsageDataPanelScrollArea activeStale={activeStale}>
      <div className="px-1 pb-4 pt-3">
        <CacheTrendBody
          cacheTrendLoading={cacheTrendLoading}
          cacheTrendRows={cacheTrendRows}
          errorText={errorText}
          customPending={customPending}
          period={period}
          customApplied={customApplied}
        />
      </div>
    </UsageDataPanelScrollArea>
  );
}

function MetricsTrendPanelBody({
  activeStale,
  metricsTrendLoading,
  metricsTrendRows,
  errorText,
  customPending,
  period,
  customApplied,
}: Pick<
  UsageDataPanelProps,
  | "metricsTrendLoading"
  | "metricsTrendRows"
  | "errorText"
  | "customPending"
  | "period"
  | "customApplied"
> & { activeStale: boolean }) {
  return (
    <UsageDataPanelScrollArea activeStale={activeStale}>
      <div className="px-1 pb-4 pt-3">
        <MetricsTrendBody
          metricsTrendLoading={metricsTrendLoading}
          metricsTrendRows={metricsTrendRows}
          errorText={errorText}
          customPending={customPending}
          period={period}
          customApplied={customApplied}
        />
      </div>
    </UsageDataPanelScrollArea>
  );
}

function UsageTablePanelBody({
  activeStale,
  dataLoading,
  rows,
  summary,
  totalCostUsd,
  errorText,
  customPending,
}: Pick<
  UsageDataPanelProps,
  "dataLoading" | "rows" | "summary" | "totalCostUsd" | "errorText" | "customPending"
> & { activeStale: boolean }) {
  return (
    <UsageDataPanelScrollArea activeStale={activeStale}>
      <UsageTableBody
        dataLoading={dataLoading}
        rows={rows}
        summary={summary}
        totalCostUsd={totalCostUsd}
        errorText={errorText}
        customPending={customPending}
      />
    </UsageDataPanelScrollArea>
  );
}

function AvailabilityPanelBody({
  activeStale,
  availabilityData,
  availabilityLoading,
  availabilityRefreshing,
  onRefreshAvailability,
}: Pick<
  UsageDataPanelProps,
  "availabilityData" | "availabilityLoading" | "availabilityRefreshing" | "onRefreshAvailability"
> & { activeStale: boolean }) {
  return (
    <UsageDataPanelScrollArea activeStale={activeStale}>
      <UsageAvailabilityPanel
        data={availabilityData}
        loading={availabilityLoading}
        onRefresh={onRefreshAvailability}
        refreshing={availabilityRefreshing}
      />
    </UsageDataPanelScrollArea>
  );
}

function UsageDataPanelBody({
  tableTab,
  activeStale,
  cacheTrendLoading,
  cacheTrendRows,
  metricsTrendLoading,
  metricsTrendRows,
  errorText,
  customPending,
  period,
  customApplied,
  dataLoading,
  rows,
  summary,
  totalCostUsd,
  availabilityData,
  availabilityLoading,
  availabilityRefreshing,
  onRefreshAvailability,
}: Pick<
  UsageDataPanelProps,
  | "tableTab"
  | "cacheTrendLoading"
  | "cacheTrendRows"
  | "metricsTrendLoading"
  | "metricsTrendRows"
  | "errorText"
  | "customPending"
  | "period"
  | "customApplied"
  | "dataLoading"
  | "rows"
  | "summary"
  | "totalCostUsd"
  | "availabilityData"
  | "availabilityLoading"
  | "availabilityRefreshing"
  | "onRefreshAvailability"
> & { activeStale: boolean }) {
  if (tableTab === "availability") {
    return (
      <AvailabilityPanelBody
        activeStale={activeStale}
        availabilityData={availabilityData}
        availabilityLoading={availabilityLoading}
        availabilityRefreshing={availabilityRefreshing}
        onRefreshAvailability={onRefreshAvailability}
      />
    );
  }

  if (tableTab === "cacheTrend") {
    return (
      <CacheTrendPanelBody
        activeStale={activeStale}
        cacheTrendLoading={cacheTrendLoading}
        cacheTrendRows={cacheTrendRows}
        errorText={errorText}
        customPending={customPending}
        period={period}
        customApplied={customApplied}
      />
    );
  }

  if (tableTab === "metricsTrend") {
    return (
      <MetricsTrendPanelBody
        activeStale={activeStale}
        metricsTrendLoading={metricsTrendLoading}
        metricsTrendRows={metricsTrendRows}
        errorText={errorText}
        customPending={customPending}
        period={period}
        customApplied={customApplied}
      />
    );
  }

  return (
    <UsageTablePanelBody
      activeStale={activeStale}
      dataLoading={dataLoading}
      rows={rows}
      summary={summary}
      totalCostUsd={totalCostUsd}
      errorText={errorText}
      customPending={customPending}
    />
  );
}

export function UsageDataPanelContent({
  contentRef,
  overlayOpen,
  activeStale,
  ...props
}: UsageDataPanelProps & {
  contentRef: RefObject<HTMLDivElement | null>;
  overlayOpen: boolean;
  activeStale: boolean;
}) {
  return (
    <div
      ref={contentRef}
      className={`flex min-h-0 flex-1 flex-col ${overlayOpen ? "pointer-events-none" : ""}`}
      aria-hidden={overlayOpen || undefined}
    >
      <UsageDataPanelHeader
        tableTab={props.tableTab}
        onChangeTableTab={props.onChangeTableTab}
        scope={props.scope}
        onChangeScope={props.onChangeScope}
        loading={props.loading}
        cacheTrendProviderCount={props.cacheTrendProviderCount}
        metricsTrendProviderCount={props.metricsTrendProviderCount}
        providerSelectValue={props.providerSelectValue}
        providerOptions={props.providerOptions}
        onProviderIdChange={props.onProviderIdChange}
        providersLoading={props.providersLoading}
      />
      <UsageStaleBar active={activeStale} />
      <UsageDataPanelBody
        tableTab={props.tableTab}
        activeStale={activeStale}
        cacheTrendLoading={props.cacheTrendLoading}
        cacheTrendRows={props.cacheTrendRows}
        metricsTrendLoading={props.metricsTrendLoading}
        metricsTrendRows={props.metricsTrendRows}
        errorText={props.errorText}
        customPending={props.customPending}
        period={props.period}
        customApplied={props.customApplied}
        dataLoading={props.dataLoading}
        rows={props.rows}
        summary={props.summary}
        totalCostUsd={props.totalCostUsd}
        availabilityData={props.availabilityData}
        availabilityLoading={props.availabilityLoading}
        availabilityRefreshing={props.availabilityRefreshing}
        onRefreshAvailability={props.onRefreshAvailability}
      />
    </div>
  );
}
