import type { CliKey, OAuthLimitsResult } from "../../services/providers/providers";
import { cn } from "../../utils/cn";

export type OAuthQuotaUsageSegment = {
  key: "short" | "weekly" | "shortEstimate" | "weeklyEstimate" | "credits" | "resetCredit";
  text: string;
  title: string;
  resetCreditCount?: number;
};

function getOAuthShortWindowLabel(cliKey: CliKey, limits: OAuthLimitsResult | null): string {
  if (cliKey === "gemini") return "短窗";
  return limits?.limit_short_label ?? "5h";
}

function formatOAuthQuotaResetCountdown(resetAt: number | null, nowUnix: number): string | null {
  if (resetAt == null) return null;
  const remaining = resetAt - nowUnix;
  if (remaining <= 0) return "已重置";

  const totalMinutes = Math.floor(remaining / 60);
  if (totalMinutes < 1) return "<1m";

  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];

  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || parts.length === 0) parts.push(`${minutes}m`);

  return parts.join(" ");
}

function buildOAuthQuotaUsageSegments({
  cliKey,
  limits,
  nowUnix,
  oauthUseCredits,
}: {
  cliKey: CliKey;
  limits: OAuthLimitsResult | null;
  nowUnix: number;
  oauthUseCredits: boolean;
}): OAuthQuotaUsageSegment[] {
  if (!limits) return [];

  const shortLabel = getOAuthShortWindowLabel(cliKey, limits);
  const segments: OAuthQuotaUsageSegment[] = [];

  const windows = [
    ["short", shortLabel, limits.limit_5h_text, limits.limit_5h_reset_at],
    ["weekly", "周", limits.limit_weekly_text, limits.limit_weekly_reset_at],
  ] as const;
  for (const [key, label, text, resetAt] of windows) {
    if (text) {
      const reset = formatOAuthQuotaResetCountdown(resetAt, nowUnix);
      const usageTitle = key === "short" ? `${label} 用量` : "周用量";
      segments.push({
        key,
        text: `${label}: ${text}${reset ? `(重置时间: ${reset})` : ""}`,
        title: `${usageTitle}: ${text}${reset ? `，重置时间: ${reset}` : ""}`,
      });
    }
    const estimate = limits.quota_estimates?.[key];
    if (estimate && estimate.status !== "sampling" && estimate.remaining_percent != null) {
      segments.push({
        key: key === "short" ? "shortEstimate" : "weeklyEstimate",
        text: `${text ? "" : `${label}: `}预估 ~${Math.round(estimate.remaining_percent)}%`,
        title: [
          `${label}剩余额度预估，采样 ${estimate.sample_count} 次`,
          estimate.status === "partial" ? `含未定价请求（${estimate.unpriced_count} 次）` : null,
          "预估仅供参考，不参与路由判定",
        ]
          .filter(Boolean)
          .join("；"),
      });
    }
  }

  const credits = cliKey === "codex" ? limits.credits : null;
  if (
    credits &&
    (credits.has_credits || credits.unlimited || credits.balance != null || oauthUseCredits)
  ) {
    const balance = credits.unlimited
      ? "无限"
      : credits.has_credits
        ? credits.balance || "可用"
        : "不可用";
    segments.push({
      key: "credits",
      text: `Credits: ${balance}`,
      title: oauthUseCredits
        ? "套餐耗尽且存在可用 Credits 时允许继续路由"
        : "本地路由未启用 Credits 放行",
    });
  }

  const resetCreditCount =
    cliKey === "codex" ? (limits.reset_credit_available_count ?? null) : null;
  if (resetCreditCount != null) {
    segments.push({
      key: "resetCredit",
      text: `可重置次数: ${resetCreditCount}`,
      title:
        resetCreditCount > 0 ? `Codex 可重置次数: ${resetCreditCount}` : "Codex 可重置次数不足",
      resetCreditCount,
    });
  }

  return segments;
}

export function OAuthQuotaUsageInline({
  cliKey,
  limits,
  nowUnix,
  oauthUseCredits = false,
  className,
  segmentClassName,
  resetCreditDisabled = false,
  resetCreditLoading = false,
  onResetCreditClick,
}: {
  cliKey: CliKey;
  limits: OAuthLimitsResult | null;
  nowUnix: number;
  oauthUseCredits?: boolean;
  className?: string;
  segmentClassName?: string;
  resetCreditDisabled?: boolean;
  resetCreditLoading?: boolean;
  onResetCreditClick?: () => void;
}) {
  const segments = buildOAuthQuotaUsageSegments({ cliKey, limits, nowUnix, oauthUseCredits });
  if (segments.length === 0) return null;

  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-2", className)}>
      {segments.map((segment) => {
        if (segment.key === "resetCredit") {
          const resetCreditCount = segment.resetCreditCount ?? 0;
          const canReset =
            Boolean(onResetCreditClick) &&
            !resetCreditDisabled &&
            !resetCreditLoading &&
            resetCreditCount > 0;
          const resetText =
            canReset || resetCreditLoading
              ? `${segment.text}(${resetCreditLoading ? "重置中..." : "点击重置"})`
              : segment.text;

          if (onResetCreditClick) {
            return (
              <button
                key={segment.key}
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  if (!canReset) return;
                  onResetCreditClick();
                }}
                disabled={!canReset}
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 font-mono text-xs tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                  segmentClassName,
                  canReset
                    ? "cursor-pointer border border-sky-500/25 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300"
                    : "text-muted-foreground"
                )}
                title={segment.title}
              >
                {resetText}
              </button>
            );
          }

          return (
            <span
              key={segment.key}
              className={cn(
                "shrink-0 font-mono text-xs tabular-nums text-muted-foreground",
                segmentClassName
              )}
              title={segment.title}
            >
              {resetText}
            </span>
          );
        }

        return (
          <span
            key={segment.key}
            className={cn(
              "shrink-0 font-mono text-xs tabular-nums text-muted-foreground",
              segmentClassName
            )}
            title={segment.title}
          >
            {segment.text}
          </span>
        );
      })}
    </span>
  );
}
