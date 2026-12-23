// Usage:
// - 链路 tooltip 的富文本内容组件，展示请求路径概览 + 每个 provider 的尝试详情。
// - 由 `buildRequestRouteMeta` 在 requestLogPresentation.ts 中调用。
// - skipped provider 也是 route hop，并在详情中明确标记为未发出上游请求。

import type { RequestLogRouteHop } from "../../services/gateway/requestLogs";
import { cn } from "../../utils/cn";
import {
  getErrorCodeLabel,
  getIqQuarantineSkipLabel,
  isIqQuarantineSkipReason,
} from "./requestLogErrorLabels";

type RouteTooltipContentProps = {
  hops: RequestLogRouteHop[];
  finalStatus: number | null;
  summary?: string;
};

function resolveProviderName(raw: string | undefined | null): string {
  const trimmed = raw?.trim();
  return !trimmed || trimmed === "Unknown" ? "未知" : trimmed;
}

function normalizeAttempts(value: number | null | undefined): number {
  return Number.isSafeInteger(value) && value != null && value > 0 && value <= 9_999 ? value : 1;
}

function resolveDecisionLabel(
  decision: string | null | undefined,
  input: { skipped: boolean; ok: boolean; retryCount: number }
): string | null {
  const normalized = decision?.trim().toLowerCase();
  if (!normalized) return null;
  if ((normalized === "skip" && input.skipped) || (normalized === "success" && input.ok)) {
    return null;
  }
  if (input.retryCount > 0 && (normalized === "retry" || normalized === "retry_same_provider")) {
    return null;
  }
  const knownLabels: Record<string, string> = {
    abort: "停止重试",
    failover: "切换供应商",
    switch: "切换供应商",
    switch_provider: "切换供应商",
  };
  return knownLabels[normalized] ?? decision?.trim() ?? null;
}

function resolveVisibleReason(hop: RequestLogRouteHop, status: number | null): string | null {
  const reason = hop.reason?.trim();
  if (!reason) return null;
  if (hop.skipped && isIqQuarantineSkipReason(reason)) return null;
  const normalized = reason.toLowerCase();
  if (status != null && normalized === `status=${status}`) return null;
  if (
    hop.error_code === "GW_PROVIDER_RATE_LIMITED" &&
    normalized === "provider skipped by rate limit"
  ) {
    return null;
  }
  if (
    hop.error_code === "GW_PROVIDER_CIRCUIT_OPEN" &&
    (normalized === "provider skipped by circuit breaker" ||
      normalized.startsWith("provider skipped by circuit breaker ("))
  ) {
    return null;
  }
  return reason;
}

export function RouteTooltipContent({ hops, finalStatus, summary }: RouteTooltipContentProps) {
  if (hops.length === 0) return null;

  return (
    <div className="flex min-w-0 flex-col gap-1.5 py-0.5">
      {summary ? (
        <div className="text-[11px] font-medium leading-relaxed text-foreground">{summary}</div>
      ) : null}

      <div className="flex items-start gap-1.5 border-b border-line-subtle pb-2 text-[11px] text-muted-foreground">
        <span className="shrink-0 pt-px">链路</span>
        <span className="flex flex-wrap items-center gap-1 font-mono text-foreground">
          {hops.map((hop, idx) => {
            const name = resolveProviderName(hop.provider_name);
            return (
              <span
                key={`${hop.provider_id}-${hop.status ?? "pending"}-${hop.error_code ?? "ok"}-${name}-${idx}`}
                className="flex items-center gap-1"
              >
                {idx > 0 && <span className="text-muted-foreground">→</span>}
                <span>{name}</span>
              </span>
            );
          })}
        </span>
      </div>

      <div className="flex flex-col">
        {hops.map((hop, idx) => (
          <RouteHopRow
            key={`${hop.provider_id}-${hop.status ?? "pending"}-${hop.error_code ?? "ok"}-${idx}`}
            hop={hop}
            isLast={idx === hops.length - 1}
            finalStatus={finalStatus}
            index={idx}
          />
        ))}
      </div>
    </div>
  );
}

// ── 单个 hop 行 ──────────────────────────────────────────────

type RouteHopRowProps = {
  hop: RequestLogRouteHop;
  index: number;
  isLast: boolean;
  finalStatus: number | null;
};

function RouteHopRow({ hop, index, isLast, finalStatus }: RouteHopRowProps) {
  const providerName = resolveProviderName(hop.provider_name);
  const status = hop.status ?? (isLast ? finalStatus : null) ?? null;
  const attemptCount = normalizeAttempts(hop.attempts);
  const retryCount = Math.max(attemptCount - 1, 0);
  const errorCode = hop.error_code ?? null;
  const iqSkipLabel = getIqQuarantineSkipLabel(hop);
  const errorLabel = errorCode && !iqSkipLabel ? getErrorCodeLabel(errorCode) : null;
  const skipped = hop.skipped === true;
  const decisionLabel = resolveDecisionLabel(hop.decision, {
    skipped,
    ok: hop.ok,
    retryCount,
  });
  const visibleReason = resolveVisibleReason(hop, status);

  const statusLabel = skipped
    ? iqSkipLabel ?? "已跳过"
    : hop.ok
      ? attemptCount > 1
        ? `成功（重试 ${retryCount} 次）`
        : "成功"
      : attemptCount > 1
        ? `失败（重试 ${retryCount} 次）`
        : "失败";

  const semanticColor = skipped
    ? "text-muted-foreground"
    : hop.ok
      ? "text-emerald-700 dark:text-emerald-400"
      : "text-rose-700 dark:text-rose-400";

  return (
    <div className="flex items-start gap-2 border-t border-line-subtle py-1.5 first:border-t-0 first:pt-0 last:pb-0">
      <span
        className={cn(
          "w-3.5 shrink-0 pt-px font-mono text-[11px] font-semibold tabular-nums",
          semanticColor
        )}
      >
        {index + 1}
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="truncate text-[11px] font-medium text-foreground" title={providerName}>
            {providerName}
          </span>
          <span className={cn("shrink-0 text-[11px] font-medium", semanticColor)}>
            {statusLabel}
          </span>
        </div>

        {(status != null || errorLabel || decisionLabel || visibleReason || skipped) && (
          <div className="min-w-0 space-y-0.5 text-[10.5px]">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              {status != null && !skipped && (
                <span className={cn("font-mono tabular-nums", semanticColor)}>{status}</span>
              )}
              {errorLabel && (
                <span className="text-amber-700 dark:text-amber-300">{errorLabel}</span>
              )}
              {decisionLabel && (
                <span className="max-w-full break-all text-muted-foreground">{decisionLabel}</span>
              )}
              {skipped && <span className="text-muted-foreground">未发送</span>}
            </div>
            {visibleReason && (
              <div className="break-words leading-relaxed text-muted-foreground">
                {visibleReason}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
