// Usage: 用量页面 KPI 统计栏 — 5 栏瑞士极细线分栏。

import type { UsageSummary } from "../../services/usage/usage";
import { computeCacheHitRate } from "../../utils/cacheRateMetrics";
import { formatInteger, formatPercent, formatUsd, formatDurationMs } from "../../utils/formatters";

const SUMMARY_CARD_COUNT = 5;
const SUMMARY_SKELETON_KEYS = Array.from({ length: SUMMARY_CARD_COUNT }, (_, i) => i);

function computeCacheStats(summary: UsageSummary) {
  const total = summary.cache_read_input_tokens + summary.cache_creation_input_tokens;
  const hitRate = computeCacheHitRate(
    summary.input_tokens,
    summary.cache_creation_input_tokens,
    summary.cache_read_input_tokens
  );
  return { total, hitRate };
}

type UsageSummaryCardsProps = {
  summary: UsageSummary | null;
  /** 来自排行榜 rows 的费用合计（由父组件计算，避免重复） */
  totalCostUsd: number;
  /** 排行榜维度数量 */
  leaderboardCount: number;
  loading: boolean;
};

type CardConfig = {
  key: string;
  title: string;
  value: string;
  hint?: string;
};

function UsageSummaryCardsSkeleton() {
  return (
    <div className="grid grid-cols-2 divide-y divide-line-subtle border-b border-line-subtle bg-background lg:grid-cols-5 lg:divide-x lg:divide-y-0">
      {SUMMARY_SKELETON_KEYS.map((key) => (
        <div key={key} className="min-w-0 animate-pulse space-y-1.5 px-4 py-2.5 first:pl-1">
          <div className="h-3 w-16 rounded bg-surface-muted" />
          <div className="h-6 w-24 rounded bg-surface-muted" />
          <div className="h-3 w-28 rounded bg-surface-inset" />
        </div>
      ))}
    </div>
  );
}

function buildCardConfigs({
  summary,
  totalCostUsd,
  leaderboardCount,
}: Pick<UsageSummaryCardsProps, "summary" | "totalCostUsd" | "leaderboardCount">): CardConfig[] {
  const cacheStats = summary ? computeCacheStats(summary) : null;

  return [
    {
      key: "requests_total",
      title: "总请求数",
      value: formatInteger(summary?.requests_total),
      hint: summary
        ? `成功 ${formatInteger(summary.requests_success)} / 失败 ${formatInteger(summary.requests_failed)}`
        : undefined,
    },
    {
      key: "total_cost_usd",
      title: "总消耗金额",
      value: formatUsd(totalCostUsd),
      hint: leaderboardCount > 0 ? `${leaderboardCount} 个维度合计` : undefined,
    },
    {
      key: "io_total_tokens",
      title: "总 Token 数",
      value: formatInteger(summary?.io_total_tokens),
      hint: summary
        ? `输入 ${formatInteger(summary.input_tokens)} / 输出 ${formatInteger(summary.output_tokens)}`
        : undefined,
    },
    {
      key: "cache_hit_rate",
      title: "缓存命中率",
      value: cacheStats ? formatPercent(cacheStats.hitRate, 1) : "—",
      hint: cacheStats ? `总缓存 Token ${formatInteger(cacheStats.total)}` : undefined,
    },
    {
      key: "avg_duration_ms",
      title: "平均延迟",
      value: formatDurationMs(summary?.avg_duration_ms),
      hint:
        summary?.avg_ttfb_ms != null ? `首字 ${formatDurationMs(summary.avg_ttfb_ms)}` : undefined,
    },
  ];
}

export function UsageSummaryCards({
  summary,
  totalCostUsd,
  leaderboardCount,
  loading,
}: UsageSummaryCardsProps) {
  if (loading && !summary) return <UsageSummaryCardsSkeleton />;

  const cards = buildCardConfigs({ summary, totalCostUsd, leaderboardCount });

  return (
    <div className="grid grid-cols-2 divide-y divide-line-subtle border-b border-line-subtle bg-background lg:grid-cols-5 lg:divide-x lg:divide-y-0">
      {cards.map((card) => (
        <div key={card.key} className="min-w-0 space-y-1 px-4 py-2.5 first:pl-1">
          <div className="truncate text-[11px] font-medium text-muted-foreground">{card.title}</div>
          <div className="font-mono text-xl font-semibold leading-[1.15] tracking-tight tabular-nums text-foreground [overflow-wrap:anywhere]">
            {card.value}
          </div>
          {card.hint ? (
            <div className="font-mono text-[11px] tabular-nums text-muted-foreground [overflow-wrap:anywhere]">
              {card.hint}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
