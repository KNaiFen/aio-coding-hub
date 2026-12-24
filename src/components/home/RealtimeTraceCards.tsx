// Usage:
// - Render in Home page "概览 / 使用记录" area to show up-to-date in-flight traces.
// - Accepts projected realtime cards; visibility is decided by requestActivityProjection.

import { memo, useMemo, type ReactNode } from "react";
import { cliShortLabel } from "../../constants/clis";
import { GatewayErrorCodes } from "../../constants/gatewayErrorCodes";
import { useNowMs } from "../../hooks/useNowMs";
import type { ProjectedRealtimeCard } from "../../services/gateway/requestActivityProjection";
import { REALTIME_TRACE_EXIT_START_MS } from "../../services/gateway/requestActivityProjection";
import {
  formatCodexContextCompactionBadgeLabel,
  formatCodexContextCompactionTooltip,
  formatUpstreamErrorResponseRuleTooltip,
  resolveCodexContextCompactionMarker,
  resolveUpstreamErrorResponseRuleMarker,
} from "../../services/gateway/requestLogSpecialSettings";
import { requestLogActiveActivityState } from "../../services/gateway/requestLogState";
import { hasFailoverFromSegments } from "../../services/gateway/traceRoute";
import { Tooltip } from "../../ui/Tooltip";
import { cn } from "../../utils/cn";
import {
  computeOutputTokensPerSecond,
  formatBytes,
  formatDurationMs,
  formatInteger,
  formatTokensPerSecond,
  formatTokensPerSecondShort,
  formatUsd,
  sanitizeTtfbMs,
} from "../../utils/formatters";
import {
  computeStatusBadge,
  resolveRequestLogModelDisplayMeta,
  resolveCacheCreationDisplay,
} from "./requestLogPresentation";
import {
  FreeBadge,
  LogDotMetaList,
  LogKvMetric,
  LogModelLine,
  LogStatusInline,
  SessionReuseBadge,
  type LogMetaItem,
} from "./LogBadges";
import { getErrorCodeLabel } from "./requestLogErrorLabels";
import { InternalSourceBadge } from "./InternalSourceBadge";

export type RealtimeTraceCardsProps = {
  cards: ProjectedRealtimeCard[];
  nowMs?: number;
  formatUnixSeconds: (ts: number) => string;
  showCustomTooltip: boolean;
};

export function CodexContextCompactionBadge({
  cliKey,
  specialSettingsJson,
  showCustomTooltip,
}: {
  cliKey: string;
  specialSettingsJson: string | null | undefined;
  showCustomTooltip: boolean;
}) {
  if (cliKey.trim().toLowerCase() !== "codex") return null;

  const marker = resolveCodexContextCompactionMarker(specialSettingsJson);
  if (!marker) return null;

  const label = formatCodexContextCompactionBadgeLabel(marker);
  const tooltip = formatCodexContextCompactionTooltip(marker);
  const badge = (
    <span
      className={cn(
        "inline-flex shrink-0 cursor-help items-center whitespace-nowrap text-[11px] font-medium leading-4",
        marker.mode === "local"
          ? "text-emerald-700 dark:text-emerald-300"
          : marker.mode === "remote"
            ? "text-cyan-700 dark:text-cyan-300"
            : "text-muted-foreground"
      )}
      title={showCustomTooltip ? undefined : tooltip}
    >
      {label}
    </span>
  );

  return showCustomTooltip ? (
    <Tooltip
      content={tooltip}
      contentClassName="max-w-[320px] whitespace-pre-line text-left leading-5"
    >
      {badge}
    </Tooltip>
  ) : (
    badge
  );
}

export function UpstreamErrorResponseRuleBadge({
  specialSettingsJson,
  showCustomTooltip,
}: {
  specialSettingsJson: string | null | undefined;
  showCustomTooltip: boolean;
}) {
  const marker = resolveUpstreamErrorResponseRuleMarker(specialSettingsJson);
  if (!marker) return null;

  const tooltip = formatUpstreamErrorResponseRuleTooltip(marker);
  const badge = (
    <span
      className="inline-flex max-w-44 shrink-0 cursor-help items-center text-[11px] font-medium leading-4 text-amber-700 dark:text-amber-300"
      title={showCustomTooltip ? undefined : tooltip}
    >
      <span className="truncate">响应规则 · {marker.ruleName}</span>
    </span>
  );

  return showCustomTooltip ? (
    <Tooltip
      content={tooltip}
      contentClassName="max-w-[360px] whitespace-pre-line text-left leading-5"
    >
      {badge}
    </Tooltip>
  ) : (
    badge
  );
}

/**
 * When multiple traces complete within this window, they batch-exit together
 * to avoid staggered collapse animations that feel chaotic.
 */
const BATCH_EXIT_WINDOW_MS = 500;

export const RealtimeTraceCards = memo(function RealtimeTraceCards({
  cards,
  nowMs: fixedNowMs,
  formatUnixSeconds,
  showCustomTooltip,
}: RealtimeTraceCardsProps) {
  const tickingNowMs = useNowMs(fixedNowMs == null && cards.length > 0);
  const nowMs = fixedNowMs ?? tickingNowMs;
  // Compute a batch-aligned exit threshold: if multiple traces completed within
  // BATCH_EXIT_WINDOW_MS of each other, they all exit when the earliest one would.
  const batchExitThresholdMs = useMemo(() => {
    const completedTraces = cards.flatMap((card) => (card.kind === "settling" ? [card.trace] : []));
    if (completedTraces.length <= 1) return null;
    // Find earliest completion
    const earliestLastSeen = Math.min(...completedTraces.map((t) => t.last_seen_ms));
    const latestLastSeen = Math.max(...completedTraces.map((t) => t.last_seen_ms));
    // If completions are within the batch window, align exits to the earliest
    if (latestLastSeen - earliestLastSeen <= BATCH_EXIT_WINDOW_MS) {
      return earliestLastSeen + REALTIME_TRACE_EXIT_START_MS;
    }
    return null;
  }, [cards]);

  return (
    <>
      {cards.map((card) => {
        const trace = card.trace;
        const summary = card.kind === "settling" ? card.trace.summary : null;
        const isInProgress = card.kind === "active";
        const completedAgeMs = summary ? Math.max(0, nowMs - trace.last_seen_ms) : 0;
        const isExiting =
          summary != null &&
          (batchExitThresholdMs != null
            ? nowMs >= batchExitThresholdMs
            : completedAgeMs >= REALTIME_TRACE_EXIT_START_MS);
        const runningMs = summary?.duration_ms ?? Math.max(0, nowMs - trace.first_seen_ms);

        const summaryStatus = summary?.status ?? null;
        const summaryErrorCode = summary?.error_code ?? null;

        const attemptRoute = (() => {
          const sortedAttempts = (trace.attempts ?? [])
            .slice()
            .sort((a, b) => a.attempt_index - b.attempt_index);

          type RouteSeg = { provider: string; status: "success" | "started" | "failed" };
          const segs: RouteSeg[] = [];

          for (const attempt of sortedAttempts) {
            const raw = attempt.provider_name?.trim();
            if (!raw || raw === "Unknown") continue;

            const status: RouteSeg["status"] =
              attempt.outcome === "success"
                ? "success"
                : attempt.outcome === "started"
                  ? "started"
                  : "failed";

            const last = segs[segs.length - 1];
            if (last?.provider === raw) {
              if (last.status === status) continue;
              if (last.status === "success") continue;
              if (status === "success") {
                last.status = "success";
                continue;
              }
              if (last.status === "started") continue;
              if (status === "started") {
                last.status = "started";
                continue;
              }
              continue;
            }

            segs.push({ provider: raw, status });
          }

          const startProvider = segs[0]?.provider ?? null;
          const endProvider = segs[segs.length - 1]?.provider ?? null;
          const providerText = endProvider ?? "未知";

          return { providerText, startProvider, endProvider, segments: segs };
        })();

        // 与落库后徽章同规则（见 traceRoute.ts，复刻后端 has_failover）。
        const hasFailover = hasFailoverFromSegments(attemptRoute.segments);

        const statusBadge = computeStatusBadge({
          status: summaryStatus,
          errorCode: summaryErrorCode,
          inProgress: isInProgress,
          hasFailover,
        });
        const isClientAbort =
          statusBadge.isClientAbort ||
          summaryStatus === 499 ||
          summaryErrorCode === GatewayErrorCodes.REQUEST_ABORTED ||
          summaryErrorCode === GatewayErrorCodes.STREAM_ABORTED;
        const hasSessionReuse = (trace.attempts ?? []).some(
          (attempt) => attempt.session_reuse === true
        );
        let latestAttempt: NonNullable<typeof trace.attempts>[number] | undefined;
        let successfulAttempt: NonNullable<typeof trace.attempts>[number] | undefined;
        let attemptCount = trace.attempts?.length ?? 0;
        for (const attempt of trace.attempts ?? []) {
          attemptCount = Math.max(attemptCount, attempt.attempt_index);
          if (!latestAttempt || attempt.attempt_index > latestAttempt.attempt_index) {
            latestAttempt = attempt;
          }
          if (
            (attempt.outcome === "success" || attempt.status === 200) &&
            (!successfulAttempt || attempt.attempt_index > successfulAttempt.attempt_index)
          ) {
            successfulAttempt = attempt;
          }
        }
        const routeProviderId =
          successfulAttempt?.provider_id ?? latestAttempt?.provider_id ?? null;

        const providerText = attemptRoute.providerText;

        const routeSummary = (() => {
          if (!attemptRoute.startProvider && !attemptRoute.endProvider) return "—";
          if (!attemptRoute.startProvider) return attemptRoute.endProvider ?? "—";
          if (!attemptRoute.endProvider) return attemptRoute.startProvider;
          const routeSegCount = attemptRoute.segments.length;
          const extra = routeSegCount > 2 ? ` +${routeSegCount - 2}` : "";
          return attemptRoute.startProvider === attemptRoute.endProvider
            ? attemptRoute.startProvider
            : `${attemptRoute.startProvider} → ${attemptRoute.endProvider}${extra}`;
        })();

        const cliLabel = cliShortLabel(trace.cli_key);
        const specialSettingsJson =
          trace.special_settings_json ?? summary?.special_settings_json ?? null;
        const modelDisplayMeta = resolveRequestLogModelDisplayMeta(
          trace.cli_key,
          trace.requested_model,
          specialSettingsJson,
          trace.claude_model_mapping,
          routeProviderId
        );
        const modelText = modelDisplayMeta.text;
        const modelTitle = modelDisplayMeta.isRouteMismatch
          ? `${cliLabel} / ${modelDisplayMeta.title}`
          : `${cliLabel} / ${modelText}`;
        const isSevereRouteMismatch = modelDisplayMeta.isSevereRouteMismatch;

        const cacheWrite = summary ? resolveCacheCreationDisplay(summary) : null;

        const ttfbMs = summary ? sanitizeTtfbMs(summary.ttfb_ms, summary.duration_ms) : null;
        const effectiveInputTokens = summary?.effective_input_tokens ?? null;
        const displayInputTokens = effectiveInputTokens ?? (isClientAbort ? 0 : null);
        const displayOutputTokens = summary?.output_tokens ?? (isClientAbort ? 0 : null);
        const displayCacheReadTokens =
          summary?.cache_read_input_tokens ?? (isClientAbort ? 0 : null);
        const displayCostUsd = summary?.cost_usd ?? (isClientAbort ? 0 : null);
        const displayCostText = displayCostUsd == null ? "—" : formatUsd(displayCostUsd);
        const costMultiplier =
          typeof summary?.cost_multiplier === "number" ? summary.cost_multiplier : null;
        const isFree = costMultiplier === 0;
        const showCostMultiplier =
          costMultiplier != null && costMultiplier >= 0 && Math.abs(costMultiplier - 1) > 0.0001;
        const costMultiplierText = isFree
          ? "免费"
          : costMultiplier != null
            ? `x${costMultiplier.toFixed(2)}`
            : null;

        const outputTokensPerSecond = summary
          ? computeOutputTokensPerSecond(
              displayOutputTokens,
              summary.final_upstream_attempt_duration_ms,
              summaryStatus != null &&
                summaryStatus >= 200 &&
                summaryStatus < 300 &&
                !summaryErrorCode
                ? summary.final_upstream_attempt_timing_version
                : 0
            )
          : null;
        const displayOutputTokensPerSecond = outputTokensPerSecond;
        const routeLabel = (() => {
          if (attemptRoute.segments.length === 0) return null;
          if (isInProgress) return "链路[进行中]";
          if (hasFailover) return `链路[降级*${attemptRoute.segments.length}]`;
          return "链路";
        })();
        const routeTooltipText =
          routeSummary !== "—"
            ? routeSummary
            : attemptRoute.segments.length > 0
              ? attemptRoute.segments.map((seg) => seg.provider).join(" → ")
              : null;
        const providerTitle = providerText;
        const activeRequest = card.kind === "active" ? card.activeRequest : null;
        const livePhase = activeRequest?.live_phase;
        const uploadSent = activeRequest?.upload_sent_bytes;
        const uploadTotal = activeRequest?.upload_total_bytes;
        const idleMinutes = (() => {
          if (!activeRequest) return null;
          if (
            requestLogActiveActivityState(activeRequest.last_activity_ms, nowMs) !==
            "in_progress_idle"
          ) {
            return null;
          }
          return Math.max(
            1,
            Math.floor(Math.max(0, nowMs - activeRequest.last_activity_ms) / 60_000)
          );
        })();
        const liveStageText = (() => {
          if (!activeRequest) return null;
          switch (livePhase) {
            case "preparing":
              return "准备中";
            case "uploading":
              return uploadTotal != null && uploadTotal > 0
                ? `上传中 ${formatBytes(uploadSent)} / ${formatBytes(uploadTotal)}`
                : "上传中";
            case "waiting_first_byte":
              return "等待响应";
            case "streaming":
              return "接收响应";
          }
          if (idleMinutes != null) return `已静默 ${idleMinutes} 分钟`;
          if (!latestAttempt) return "等待首个尝试";
          if (hasFailover) return "切换处理中";
          if (latestAttempt.outcome === "started") return "处理中";
          return "等待结果";
        })();
        const uploadPercent =
          livePhase === "uploading" && uploadTotal != null && uploadTotal > 0
            ? Math.min(100, Math.max(0, ((uploadSent ?? 0) / uploadTotal) * 100))
            : null;
        const liveRouteText =
          routeSummary !== "—"
            ? routeSummary
            : latestAttempt?.provider_name?.trim() || providerText || "等待 provider";
        const metaItems: LogMetaItem[] = [];
        const pushMeta = (key: string, node: ReactNode) => metaItems.push({ key, node });
        if (modelDisplayMeta.isConfiguredRoute) {
          pushMeta(
            "configured-route",
            <span
              className="cursor-help font-medium text-teal-700 dark:text-teal-300"
              title={modelDisplayMeta.title}
            >
              模型路由
            </span>
          );
        }
        if (trace.cli_key.trim().toLowerCase() === "codex" && resolveCodexContextCompactionMarker(specialSettingsJson)) {
          pushMeta(
            "compaction",
            <CodexContextCompactionBadge
              cliKey={trace.cli_key}
              specialSettingsJson={specialSettingsJson}
              showCustomTooltip={showCustomTooltip}
            />
          );
        }
        if (resolveUpstreamErrorResponseRuleMarker(specialSettingsJson)) {
          pushMeta(
            "resp-rule",
            <UpstreamErrorResponseRuleBadge
              specialSettingsJson={specialSettingsJson}
              showCustomTooltip={showCustomTooltip}
            />
          );
        }
        if (hasSessionReuse) {
          pushMeta("session-reuse", <SessionReuseBadge showCustomTooltip={showCustomTooltip} />);
        }
        if (summaryErrorCode) {
          pushMeta(
            "error-code",
            <span className="font-medium text-amber-700 dark:text-amber-300">
              {getErrorCodeLabel(summaryErrorCode)}
            </span>
          );
        }
        if (isInProgress) {
          pushMeta(
            "live-stage",
            <div className="inline-flex min-w-0 flex-col gap-1">
              <span className="sr-only">当前阶段</span>
              <span
                className="truncate font-medium text-primary"
                title={liveStageText ?? undefined}
              >
                {liveStageText}
              </span>
              {uploadPercent != null ? (
                <div
                  role="progressbar"
                  aria-label="请求体上传进度"
                  aria-valuenow={uploadPercent}
                  className="h-1 w-24 overflow-hidden rounded-full bg-line-subtle"
                >
                  <div className="h-full bg-primary" style={{ width: `${uploadPercent}%` }} />
                </div>
              ) : null}
            </div>
          );
          pushMeta(
            "live-attempts",
            <span className="inline-flex items-baseline gap-0.5 font-mono tabular-nums text-muted-foreground">
              <span className="sr-only">尝试次数</span>
              <span aria-hidden="true">尝试</span>
              <span>{formatInteger(attemptCount)}</span>
            </span>
          );
          pushMeta(
            "live-route",
            <span className="inline-flex min-w-0 items-baseline gap-1">
              <span className="sr-only">当前链路</span>
              <span
                className="truncate text-foreground/85"
                title={routeTooltipText ?? liveRouteText}
              >
                {liveRouteText}
              </span>
            </span>
          );
        }

        return (
          <div
            key={trace.trace_id}
            className={cn(
              "transition-all ease-out motion-reduce:transition-none",
              isExiting
                ? "max-h-0 overflow-hidden opacity-0 duration-400 ease-in"
                : "opacity-100 duration-300 ease-out"
            )}
          >
            <div
              className={cn(
                "aio-log-grid border-b border-line-subtle py-2.5 transition-colors duration-100",
                isInProgress
                  ? "border-l-2 border-l-primary bg-primary/[0.06]"
                  : "bg-background hover:bg-state-hover/60"
              )}
            >
              {/* Col 1: Status */}
              <div className="min-w-0">
                <LogStatusInline
                  text={statusBadge.text}
                  tone={statusBadge.tone}
                  dotClass={statusBadge.dotClass}
                  title={statusBadge.title}
                />
              </div>

              {/* Col 2: CLI / Model + Diagnostics & Live Telemetry */}
              <div className="flex min-w-0 flex-col gap-0.5">
                <LogModelLine
                  cliKey={trace.cli_key}
                  cliLabel={cliLabel}
                  modelText={modelText}
                  modelTitle={modelTitle}
                  isSevereRouteMismatch={isSevereRouteMismatch}
                  isExpectedAutoReviewRoute={modelDisplayMeta.isExpectedAutoReviewRoute}
                  suffix={
                    <>
                      <InternalSourceBadge
                        source={trace.internal_source ?? activeRequest?.internal_source}
                      />
                      {isFree ? <FreeBadge /> : null}
                    </>
                  }
                />
                <LogDotMetaList items={metaItems} />
              </div>

              {/* Col 3: Provider / Route */}
              {isInProgress ? (
                <div
                  className="flex min-w-0 flex-col gap-0.5"
                  title={routeTooltipText ?? liveRouteText}
                >
                  <span className="truncate font-mono text-xs font-medium text-primary">
                    {routeLabel ?? "等待分配"}
                  </span>
                  <span
                    className="truncate font-mono text-[11px] text-muted-foreground"
                    title={`${trace.method} ${trace.path}`}
                  >
                    {trace.method} {trace.path}
                  </span>
                </div>
              ) : (
                <div className="flex min-w-0 flex-col gap-0.5" title={providerTitle}>
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground">
                      {providerText}
                    </span>
                    {showCostMultiplier && !isFree ? (
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {costMultiplierText}
                      </span>
                    ) : null}
                  </div>
                  {routeLabel && routeTooltipText ? (
                    <span
                      className={cn(
                        "w-fit cursor-help whitespace-nowrap font-mono text-[11px] tabular-nums",
                        hasFailover
                          ? "border-b border-dotted border-amber-500/55 pb-[0.5px] font-medium text-amber-700 dark:text-amber-300"
                          : "text-muted-foreground"
                      )}
                      title={routeTooltipText}
                    >
                      {routeLabel}
                    </span>
                  ) : null}
                </div>
              )}

              {/* Col 4: Input / Output */}
              <div className="flex min-w-0 flex-col gap-0.5 font-mono tabular-nums">
                <LogKvMetric
                  srLabel="未缓存输入"
                  visibleLabel="入"
                  value={isInProgress ? "—" : formatInteger(displayInputTokens)}
                  title="Input Tokens"
                  zeroOrEmpty={isInProgress || displayInputTokens == null || displayInputTokens === 0}
                />
                <LogKvMetric
                  srLabel="输出"
                  visibleLabel="出"
                  value={isInProgress ? "—" : formatInteger(displayOutputTokens)}
                  title="Output Tokens"
                  sub
                  zeroOrEmpty={isInProgress || displayOutputTokens == null || displayOutputTokens === 0}
                />
              </div>

              {/* Col 5: Cache Read / Write */}
              <div className="flex min-w-0 flex-col gap-0.5 font-mono tabular-nums">
                <LogKvMetric
                  srLabel="缓存读取"
                  visibleLabel="读"
                  value={
                    isInProgress
                      ? "—"
                      : displayCacheReadTokens != null
                        ? formatInteger(displayCacheReadTokens)
                        : "—"
                  }
                  title="Cache Read"
                  zeroOrEmpty={
                    isInProgress || displayCacheReadTokens == null || displayCacheReadTokens === 0
                  }
                />
                <LogKvMetric
                  srLabel="缓存写入"
                  visibleLabel="写"
                  value={isInProgress ? "—" : cacheWrite ? formatInteger(cacheWrite.tokens) : "—"}
                  suffix={
                    !isInProgress && cacheWrite?.ttl && cacheWrite.tokens > 0 ? (
                      <span className="font-mono text-[10px] text-muted-foreground/75">
                        ({cacheWrite.ttl})
                      </span>
                    ) : undefined
                  }
                  title="Cache Write"
                  sub
                  zeroOrEmpty={isInProgress || !cacheWrite || cacheWrite.tokens === 0}
                />
              </div>

              {/* Col 6: TTFB / Duration */}
              <div className="flex min-w-0 flex-col gap-0.5 font-mono tabular-nums">
                <LogKvMetric
                  visibleLabel="首字"
                  value={!isInProgress && ttfbMs != null ? formatDurationMs(ttfbMs) : "—"}
                  title="TTFB"
                  zeroOrEmpty={isInProgress || ttfbMs == null}
                />
                <LogKvMetric
                  visibleLabel="耗时"
                  value={formatDurationMs(runningMs)}
                  title="Duration"
                  sub
                  zeroOrEmpty={false}
                  valueClassName={isInProgress ? "font-semibold text-primary" : undefined}
                />
              </div>

              {/* Col 7: Cost / Rate */}
              <div className="flex min-w-0 flex-col gap-0.5 text-right font-mono tabular-nums">
                <div
                  className="flex items-baseline justify-end whitespace-nowrap"
                  title={isInProgress ? undefined : "Cost"}
                >
                  <span className="sr-only">花费</span>
                  <span
                    className={cn(
                      "text-xs",
                      isInProgress || displayCostText === "—"
                        ? "text-muted-foreground"
                        : "font-semibold text-foreground"
                    )}
                  >
                    {isInProgress ? "—" : displayCostText}
                  </span>
                </div>
                <div
                  className="flex items-baseline justify-end whitespace-nowrap"
                  title={
                    !isInProgress && displayOutputTokensPerSecond != null
                      ? formatTokensPerSecond(displayOutputTokensPerSecond)
                      : undefined
                  }
                >
                  <span className="sr-only">速率</span>
                  {!isInProgress && displayOutputTokensPerSecond != null ? (
                    <span className="text-[11px] text-muted-foreground">
                      {formatTokensPerSecondShort(displayOutputTokensPerSecond)}
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground/60">—</span>
                  )}
                </div>
              </div>

              {/* Col 8: Time */}
              <span
                className={cn(
                  "whitespace-nowrap text-right font-mono text-[11px] tabular-nums",
                  isInProgress ? "font-semibold text-primary" : "text-muted-foreground"
                )}
              >
                {isInProgress
                  ? "实时"
                  : formatUnixSeconds(Math.floor(trace.first_seen_ms / 1000))}
              </span>
            </div>
          </div>
        );
      })}
    </>
  );
});
