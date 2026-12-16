import { cliShortLabel, isCliKey } from "../../constants/clis";
import type {
  HomeOverviewDetailPeriod,
  HomeOverviewStats,
} from "../../pages/home/hooks/useHomeOverviewStats";
import { TabList, type TabListItem } from "../../ui/TabList";
import { cn } from "../../utils/cn";
import {
  formatCompactTokens,
  formatDurationMsShort,
  formatInteger,
  formatPercent,
  formatUsdCompact,
} from "../../utils/formatters";
import { CliBrandIcon } from "./CliBrandIcon";

const DETAIL_PERIODS: Array<TabListItem<HomeOverviewDetailPeriod>> = [
  { key: "daily", label: "今日" },
  { key: "weekly", label: "近7天" },
  { key: "monthly", label: "本月" },
  { key: "allTime", label: "历史" },
];

const KPI_VALUE =
  "font-mono text-[22px] font-semibold leading-[1.1] tracking-tight tabular-nums text-foreground [overflow-wrap:anywhere]";
const KPI_NOTE = "font-mono text-[11px] tabular-nums text-muted-foreground [overflow-wrap:anywhere]";
const FAILED_TONE = "font-mono text-[11px] font-medium tabular-nums text-rose-600 dark:text-rose-400";

function CacheHitRing({ rate }: { rate: number }) {
  const clamped = Number.isFinite(rate) ? Math.min(1, Math.max(0, rate)) : 0;
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" className="shrink-0" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" strokeWidth="2" className="stroke-line-subtle" />
      {clamped > 0 ? (
        <circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          pathLength="1"
          strokeDasharray={`${clamped} 1`}
          transform="rotate(-90 12 12)"
          className="stroke-primary"
        />
      ) : null}
    </svg>
  );
}

export type HomeOverviewRuntimeSummary = {
  concurrency: number | null;
  activeSessionCount: number;
  providerLimitCount: number;
  oauthQuotaCount: number;
};

export function HomeOverviewKpis({
  stats,
  runtimeSummary,
}: {
  stats: HomeOverviewStats;
  runtimeSummary?: HomeOverviewRuntimeSummary;
}) {
  const {
    todayCostUsd,
    allTimeCostUsd,
    todayCacheHitRate,
    allTimeCacheHitRate,
    todayCacheRead,
    todayRequestsTotal,
    todayRequestsFailed,
    todayAvgTtfbMs,
    rpm,
    tpm,
  } = stats;
  const isLiveActive = runtimeSummary != null && (runtimeSummary.concurrency ?? 0) > 0;

  return (
    <section
      className={cn(
        "grid shrink-0 grid-cols-1 divide-y divide-line-subtle border-b border-line-subtle bg-background sm:divide-x sm:divide-y-0",
        runtimeSummary ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"
      )}
    >
      <div className="min-w-0 space-y-0.5 px-5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11.5px] font-medium text-muted-foreground">今日消费</h2>
          <span className="font-mono text-[11px] text-muted-foreground">USD</span>
        </div>
        <p className={KPI_VALUE}>{formatUsdCompact(todayCostUsd)}</p>
        <p className={KPI_NOTE}>总计 {formatUsdCompact(allTimeCostUsd)}</p>
      </div>
      <div className="min-w-0 space-y-0.5 px-5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11.5px] font-medium text-muted-foreground">缓存命中率</h2>
          <CacheHitRing rate={todayCacheHitRate} />
        </div>
        <p className={KPI_VALUE}>{formatPercent(todayCacheHitRate, 1)}</p>
        <div className={cn(KPI_NOTE, "flex flex-wrap items-center justify-between gap-x-3")}>
          <span title={formatInteger(todayCacheRead)}>读取 {formatCompactTokens(todayCacheRead)}</span>
          <span>累计 {formatPercent(allTimeCacheHitRate, 1)}</span>
        </div>
      </div>
      <div className="min-w-0 space-y-0.5 px-5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11.5px] font-medium text-muted-foreground">今日请求</h2>
          {todayRequestsFailed > 0 ? (
            <span className={FAILED_TONE}>失败 {formatInteger(todayRequestsFailed)}</span>
          ) : null}
        </div>
        <p className={KPI_VALUE}>{formatInteger(todayRequestsTotal)}</p>
        <p
          className={KPI_NOTE}
          title={`最近 1 分钟样本：${formatInteger(tpm)} Token${todayAvgTtfbMs != null ? ` · 首字 ${formatDurationMsShort(todayAvgTtfbMs)}` : ""}`}
        >
          {formatInteger(rpm)} RPM · {formatCompactTokens(tpm)} TPM
        </p>
      </div>
      {runtimeSummary ? (
        <div className="min-w-0 space-y-0.5 px-5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[11.5px] font-medium text-muted-foreground">实时并发</h2>
            <span
              className={cn(
                "inline-flex items-center gap-1 font-mono text-[11px]",
                isLiveActive ? "text-primary" : "text-muted-foreground"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "h-[5px] w-[5px] rounded-full",
                  isLiveActive ? "bg-primary" : "bg-line-strong"
                )}
              />
              {runtimeSummary.concurrency == null ? "—" : isLiveActive ? "实时" : "空闲"}
            </span>
          </div>
          <p className={KPI_VALUE}>
            {runtimeSummary.concurrency == null
              ? "--"
              : formatInteger(runtimeSummary.concurrency)}
          </p>
          <p className={KPI_NOTE}>
            会话 {formatInteger(runtimeSummary.activeSessionCount)} · 限额{" "}
            {formatInteger(runtimeSummary.providerLimitCount)} · OAuth{" "}
            {formatInteger(runtimeSummary.oauthQuotaCount)}
          </p>
        </div>
      ) : null}
    </section>
  );
}

export function HomeOverviewUsageDetails({ stats }: { stats: HomeOverviewStats }) {
  const { detail, detailLoading, detailPeriod, setDetailPeriod } = stats;
  const cells = [
    {
      label: "请求调用",
      value: formatInteger(detail.requests_total),
      failed: detail.requests_failed,
    },
    {
      label: "输入 Token",
      value: formatCompactTokens(detail.input_tokens),
      title: formatInteger(detail.input_tokens),
    },
    {
      label: "输出 Token",
      value: formatCompactTokens(detail.output_tokens),
      title: formatInteger(detail.output_tokens),
    },
    {
      label: "缓存创建",
      value: formatCompactTokens(detail.cache_creation_input_tokens),
      title: formatInteger(detail.cache_creation_input_tokens),
      tone: detail.cache_creation_input_tokens > 0 && "text-emerald-700 dark:text-emerald-400",
    },
    {
      label: "缓存命中",
      value: formatCompactTokens(detail.cache_read_input_tokens),
      title: formatInteger(detail.cache_read_input_tokens),
      tone: detail.cache_read_input_tokens > 0 && "text-primary",
    },
    { label: "估算花费", value: formatUsdCompact(detail.costUsd) },
  ];

  return (
    <div className="shrink-0 px-5 py-2">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-xs font-semibold tracking-[-0.015em] text-foreground">用量明细</h2>
          <span
            className="font-mono text-[11px] tabular-nums text-muted-foreground"
            title={detailLoading ? undefined : formatInteger(detail.total_tokens)}
          >
            总计 {detailLoading ? "…" : formatCompactTokens(detail.total_tokens)}
          </span>
        </div>
        <TabList
          ariaLabel="用量明细范围"
          items={DETAIL_PERIODS}
          value={detailPeriod}
          onChange={setDetailPeriod}
          variant="underline"
          className="border-b-0"
          buttonClassName="whitespace-nowrap py-0.5 font-mono text-[11px] tabular-nums"
        />
      </div>
      <dl
        aria-busy={detailLoading}
        className="grid grid-cols-3 gap-x-3 gap-y-1.5 sm:grid-cols-6"
      >
        {cells.map(({ label, value, title, tone, failed }) => (
          <div key={label} className="min-w-0">
            <dt className="text-[10.5px] text-muted-foreground">{label}</dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5">
              <span
                className={cn(
                  "font-mono text-xs font-semibold tabular-nums text-foreground [overflow-wrap:anywhere]",
                  !detailLoading && tone
                )}
                title={detailLoading ? undefined : title}
              >
                {detailLoading ? "…" : value}
              </span>
              {!detailLoading && failed ? (
                <span className={FAILED_TONE}>失败 {formatInteger(failed)}</span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function HomeOverviewPlatforms({ rows }: { rows: HomeOverviewStats["platformRows"] }) {
  const maxCost = Math.max(0, ...rows.map((row) => row.allTimeCostUsd ?? 0));
  const totalRequests = rows.reduce((sum, row) => sum + (row.allTimeRequests ?? 0), 0);

  return (
    <div className="shrink-0 px-5 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold tracking-[-0.015em] text-foreground">按平台拆分</h2>
        <span className={KPI_NOTE}>{formatInteger(rows.length)} 个平台</span>
      </div>
      {rows.length === 0 ? (
        <p className="py-1 text-xs text-muted-foreground">暂无平台用量记录</p>
      ) : (
        <div className="flex flex-col gap-1">
          {rows.map((row, idx) => {
            const rawShare =
              maxCost > 0
                ? ((row.allTimeCostUsd ?? 0) / maxCost) * 100
                : totalRequests > 0
                  ? ((row.allTimeRequests ?? 0) / totalRequests) * 100
                  : 0;
            const barWidth =
              rawShare > 0 ? Math.min(100, Math.max(3, rawShare)) : 0;

            return (
              <div
                key={row.cliKey}
                className="grid grid-cols-[72px_minmax(40px,1fr)_auto_auto_auto_auto] items-center gap-x-2.5 text-[11.5px]"
              >
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                  {isCliKey(row.cliKey) ? (
                    <CliBrandIcon cliKey={row.cliKey} className="h-3.5 w-3.5 shrink-0" />
                  ) : null}
                  <span className="truncate">{cliShortLabel(row.cliKey)}</span>
                </span>
                <div
                  aria-hidden="true"
                  className="h-[3px] min-w-0 overflow-hidden rounded-[1px] bg-surface-muted"
                >
                  <div
                    className={cn("h-full", idx === 0 ? "bg-primary" : "bg-muted-foreground/60")}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
                <span
                  className="text-right font-mono font-semibold tabular-nums text-foreground"
                  title="累计消费"
                >
                  {formatUsdCompact(row.allTimeCostUsd)}
                </span>
                <span
                  className="text-right font-mono tabular-nums text-secondary-foreground"
                  title="今日消费"
                >
                  {formatUsdCompact(row.todayCostUsd)}
                </span>
                <span
                  className="text-right font-mono tabular-nums text-muted-foreground"
                  title="请求"
                >
                  {formatInteger(row.allTimeRequests)} 次
                </span>
                <span
                  className="text-right font-mono tabular-nums text-muted-foreground"
                  title={formatInteger(row.allTimeTotalTokens)}
                >
                  {formatCompactTokens(row.allTimeTotalTokens)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
