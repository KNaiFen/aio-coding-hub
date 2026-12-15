import { cliShortLabel, isCliKey } from "../../constants/clis";
import type {
  HomeOverviewDetailPeriod,
  HomeOverviewStats,
} from "../../pages/home/hooks/useHomeOverviewStats";
import { Card } from "../../ui/Card";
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
  "font-mono text-lg font-semibold leading-tight tabular-nums text-foreground [overflow-wrap:anywhere]";
const KPI_NOTE = "font-mono text-[11px] tabular-nums text-muted-foreground [overflow-wrap:anywhere]";
const FAILED_TONE = "font-mono text-[10px] tabular-nums text-rose-600 dark:text-rose-400";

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

export function HomeOverviewKpis({ stats }: { stats: HomeOverviewStats }) {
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
  return (
    <Card
      padding="none"
      className="grid shrink-0 grid-cols-1 divide-y divide-line-subtle sm:grid-cols-3 sm:divide-x sm:divide-y-0"
    >
      <div className="min-w-0 space-y-1 px-2.5 py-2">
        <h2 className="text-xs font-medium text-muted-foreground">今日消费</h2>
        <p className={KPI_VALUE}>{formatUsdCompact(todayCostUsd)}</p>
        <p className={KPI_NOTE}>总计 {formatUsdCompact(allTimeCostUsd)}</p>
      </div>
      <div className="min-w-0 space-y-1 px-2.5 py-2">
        <h2 className="text-xs font-medium text-muted-foreground">缓存命中率</h2>
        <div className="flex items-center justify-between gap-1">
          <p className={KPI_VALUE}>{formatPercent(todayCacheHitRate, 1)}</p>
          <CacheHitRing rate={todayCacheHitRate} />
        </div>
        <div className={KPI_NOTE}>
          <p title={formatInteger(todayCacheRead)}>读取 {formatCompactTokens(todayCacheRead)}</p>
          <p>累计 {formatPercent(allTimeCacheHitRate, 1)}</p>
        </div>
      </div>
      <div className="min-w-0 space-y-1 px-2.5 py-2">
        <h2 className="text-xs font-medium text-muted-foreground">今日请求</h2>
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <p className={KPI_VALUE}>{formatInteger(todayRequestsTotal)}</p>
          {todayRequestsFailed > 0 ? (
            <span className={FAILED_TONE}>失败 {formatInteger(todayRequestsFailed)}</span>
          ) : null}
        </div>
        <p
          className={KPI_NOTE}
          title={`最近 1 分钟样本：${formatInteger(tpm)} Token${todayAvgTtfbMs != null ? ` · 首字 ${formatDurationMsShort(todayAvgTtfbMs)}` : ""}`}
        >
          {formatInteger(rpm)} RPM · {formatCompactTokens(tpm)} TPM
        </p>
      </div>
    </Card>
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
      tone: detail.cache_creation_input_tokens > 0 && "text-emerald-600 dark:text-emerald-400",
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
    <Card padding="sm" className="shrink-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-1.5">
          <h2 className="text-sm font-semibold">用量明细</h2>
          <span
            className="rounded bg-surface-inset px-1.5 font-mono text-[11px] tabular-nums text-muted-foreground"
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
          buttonClassName="whitespace-nowrap px-1.5 py-0.5 font-mono text-[11px] tabular-nums"
        />
      </div>
      <dl
        aria-busy={detailLoading}
        className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line-subtle bg-line-subtle sm:grid-cols-3"
      >
        {cells.map(({ label, value, title, tone, failed }) => (
          <div key={label} className="min-w-0 bg-surface-panel px-2.5 py-2">
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5">
              <span
                className={cn(
                  "font-mono text-sm font-semibold tabular-nums [overflow-wrap:anywhere]",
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
    </Card>
  );
}

export function HomeOverviewPlatforms({ rows }: { rows: HomeOverviewStats["platformRows"] }) {
  return (
    <Card padding="sm" className="shrink-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">按平台拆分</h2>
        <span className={KPI_NOTE}>{formatInteger(rows.length)} 个平台</span>
      </div>
      {rows.length === 0 ? (
        <p className="py-1 text-xs text-muted-foreground">暂无平台用量记录</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {rows.map((row) => (
            <div
              key={row.cliKey}
              className="min-w-0 rounded-lg border border-line-subtle bg-surface-inset/[0.45] px-2.5 py-2"
            >
              <div className="mb-1 flex flex-wrap items-center justify-between gap-x-1.5">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  {isCliKey(row.cliKey) ? (
                    <CliBrandIcon cliKey={row.cliKey} className="h-3.5 w-3.5 shrink-0" />
                  ) : null}
                  {cliShortLabel(row.cliKey)}
                </span>
                <span
                  className="ml-auto font-mono text-xs font-semibold tabular-nums text-primary [overflow-wrap:anywhere]"
                  title="累计消费"
                >
                  {formatUsdCompact(row.allTimeCostUsd)}
                </span>
              </div>
              <dl className="space-y-0.5 text-[11px]">
                {[
                  { label: "今日消费", value: formatUsdCompact(row.todayCostUsd) },
                  { label: "请求", value: formatInteger(row.allTimeRequests) },
                  {
                    label: "Token",
                    value: formatCompactTokens(row.allTimeTotalTokens),
                    title: formatInteger(row.allTimeTotalTokens),
                  },
                ].map(({ label, value, title }) => (
                  <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-1.5">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd
                      className="ml-auto font-mono tabular-nums [overflow-wrap:anywhere]"
                      title={title}
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
