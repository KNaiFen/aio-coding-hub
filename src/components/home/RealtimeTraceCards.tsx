// Usage:
// - Render in Home page "概览 / 使用记录" area to show up-to-date in-flight traces.
// - Accepts projected realtime cards; visibility is decided by requestActivityProjection.

import { memo, useMemo } from "react";
import { cliShortLabel } from "../../constants/clis";
import { GatewayErrorCodes } from "../../constants/gatewayErrorCodes";
import { useNowMs } from "../../hooks/useNowMs";
import type { CliSessionsFolderLookupEntry } from "../../services/cli/cliSessions";
import type { CliKey } from "../../services/providers/providers";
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
import { Clock, Server, CheckCircle2, XCircle } from "lucide-react";
import {
  computeStatusBadge,
  resolveRequestLogModelDisplayMeta,
  resolveCacheCreationDisplay,
} from "./requestLogPresentation";
import { FolderBadge, FreeBadge, SessionReuseBadge } from "./LogBadges";
import { CliBrandIcon } from "./CliBrandIcon";
import { getErrorCodeLabel } from "./requestLogErrorLabels";

export type RealtimeTraceCardsProps = {
  folderLookupBySessionKey: Map<string, CliSessionsFolderLookupEntry>;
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
        "inline-flex shrink-0 cursor-help items-center whitespace-nowrap rounded border px-1.5 py-0.5 text-[10.5px] font-medium leading-4",
        marker.mode === "local"
          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300"
          : marker.mode === "remote"
            ? "border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:border-cyan-400/25 dark:bg-cyan-500/15 dark:text-cyan-300"
            : "border-line-subtle bg-surface-inset text-muted-foreground"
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
      className="inline-flex max-w-44 shrink-0 cursor-help items-center rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-amber-700 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300"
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

function sessionFolderLookupKey(cliKey: string, sessionId: string | null | undefined) {
  const normalized = sessionId?.trim();
  if (!normalized) return null;
  return `${cliKey}:${normalized}`;
}

/**
 * When multiple traces complete within this window, they batch-exit together
 * to avoid staggered collapse animations that feel chaotic.
 */
const BATCH_EXIT_WINDOW_MS = 500;
const LIVE_METRIC_CARD_BASE =
  "h-full min-w-0 rounded-lg border px-2.5 py-1.5 transition-colors duration-150";
const LIVE_METRIC_CARD_SURFACE = "border-line-subtle bg-surface-inset";
const LIVE_METRIC_LABEL =
  "leading-3 text-[10px] font-medium tracking-wide text-muted-foreground";
const LIVE_METRIC_VALUE =
  "mt-1 truncate leading-none text-xs font-semibold font-mono tabular-nums tracking-tight text-foreground";
const LIVE_METRIC_STAGE_VALUE = "mt-1 truncate text-xs font-semibold leading-none text-primary";

export const RealtimeTraceCards = memo(function RealtimeTraceCards({
  folderLookupBySessionKey,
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
        const sessionFolder = (() => {
          const key = sessionFolderLookupKey(trace.cli_key, trace.session_id);
          return key ? (folderLookupBySessionKey.get(key) ?? null) : null;
        })();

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
        return (
          <div
            key={trace.trace_id}
            className={cn(
              "transform overflow-hidden transition-all ease-out motion-reduce:transition-none motion-reduce:transform-none",
              isExiting
                ? "max-h-0 opacity-0 scale-y-95 !mt-0 !mb-0 duration-400 ease-in"
                : "max-h-[220px] opacity-100 scale-y-100 duration-300 ease-out my-1.5 mx-2"
            )}
          >
            <div
              className={cn(
                "group/item relative rounded-lg border transition-colors duration-150",
                isInProgress
                  ? "border-primary/35 bg-surface-panel shadow-card hover:border-primary/50"
                  : "border-line-subtle bg-surface-panel/75 hover:border-line hover:bg-state-hover/35"
              )}
            >
              {isInProgress ? (
                <div
                  aria-hidden="true"
                  className="absolute bottom-2 left-0 top-2 w-[2.5px] rounded-full bg-primary"
                />
              ) : null}
              <div className="px-3 py-2.5">
                <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium leading-4",
                      statusBadge.tone
                    )}
                    title={statusBadge.title}
                  >
                    {isInProgress ? (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-current animate-pulse"
                      />
                    ) : statusBadge.isError ? (
                      <XCircle className="h-3 w-3 shrink-0" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                    )}
                    <span className="flex-1 text-center truncate">{statusBadge.text}</span>
                  </span>

                  <span
                    className={cn(
                      "inline-flex min-w-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium leading-4",
                      isSevereRouteMismatch
                        ? "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-200"
                        : modelDisplayMeta.isExpectedAutoReviewRoute
                          ? "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-200"
                          : "border-line-subtle bg-surface-inset text-muted-foreground"
                    )}
                    title={modelTitle}
                  >
                    <CliBrandIcon
                      cliKey={trace.cli_key as CliKey}
                      className="h-2.5 w-2.5 shrink-0 rounded-[3px] object-contain opacity-85"
                    />
                    <span className="shrink-0">{cliLabel} /</span>
                    <span
                      className={cn(
                        "truncate",
                        isSevereRouteMismatch && "font-semibold text-rose-600 dark:text-rose-300",
                        modelDisplayMeta.isExpectedAutoReviewRoute &&
                          "font-semibold text-sky-700 dark:text-sky-200"
                      )}
                    >
                      {modelText}
                    </span>
                  </span>

                  {modelDisplayMeta.isConfiguredRoute ? (
                    <span
                      className="inline-flex shrink-0 cursor-help items-center whitespace-nowrap rounded border border-teal-500/25 bg-teal-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-teal-700 dark:border-teal-400/25 dark:bg-teal-500/15 dark:text-teal-300"
                      title={modelDisplayMeta.title}
                    >
                      模型路由
                    </span>
                  ) : null}

                  <CodexContextCompactionBadge
                    cliKey={trace.cli_key}
                    specialSettingsJson={specialSettingsJson}
                    showCustomTooltip={showCustomTooltip}
                  />

                  <UpstreamErrorResponseRuleBadge
                    specialSettingsJson={specialSettingsJson}
                    showCustomTooltip={showCustomTooltip}
                  />

                  {sessionFolder && (
                    <FolderBadge
                      folderName={sessionFolder.folder_name}
                      folderPath={sessionFolder.folder_path}
                    />
                  )}

                  {isFree && <FreeBadge />}

                  {summaryErrorCode && (
                    <span className="shrink-0 rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-amber-700 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300">
                      {getErrorCodeLabel(summaryErrorCode)}
                    </span>
                  )}

                  {!isInProgress ? (
                    <span className="ml-auto flex w-[150px] shrink-0 items-center justify-end gap-1.5 text-xs text-muted-foreground whitespace-nowrap">
                      {hasSessionReuse && (
                        <SessionReuseBadge showCustomTooltip={showCustomTooltip} />
                      )}
                      <span className="flex items-center gap-1 w-[64px] justify-end shrink-0 font-mono tabular-nums select-none">
                        <Clock className="h-3 w-3 shrink-0" />
                        <span>{formatUnixSeconds(Math.floor(trace.first_seen_ms / 1000))}</span>
                      </span>
                    </span>
                  ) : (
                    <span className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                      {hasSessionReuse && (
                        <SessionReuseBadge showCustomTooltip={showCustomTooltip} />
                      )}
                      <span className="flex items-center gap-1 w-[64px] justify-end shrink-0 text-xs font-mono font-semibold tabular-nums text-muted-foreground select-none">
                        <Clock className="h-3 w-3 shrink-0 text-primary" />
                        <span>{formatDurationMs(runningMs)}</span>
                      </span>
                    </span>
                  )}
                </div>

                {isInProgress ? (
                  <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-12">
                    <div
                      className={cn(
                        LIVE_METRIC_CARD_BASE,
                        LIVE_METRIC_CARD_SURFACE,
                        "sm:col-span-3 border-primary/25"
                      )}
                    >
                      <div className={LIVE_METRIC_LABEL}>当前阶段</div>
                      <div className={LIVE_METRIC_STAGE_VALUE} title={liveStageText ?? undefined}>
                        {liveStageText}
                      </div>
                      {uploadPercent != null ? (
                        <div
                          role="progressbar"
                          aria-label="请求体上传进度"
                          aria-valuenow={uploadPercent}
                          className="mt-1.5 h-1 overflow-hidden rounded-full bg-line-subtle"
                        >
                          <div className="h-full bg-primary" style={{ width: `${uploadPercent}%` }} />
                        </div>
                      ) : null}
                    </div>
                    <div
                      className={cn(
                        LIVE_METRIC_CARD_BASE,
                        LIVE_METRIC_CARD_SURFACE,
                        "sm:col-span-2"
                      )}
                    >
                      <div className={LIVE_METRIC_LABEL}>尝试次数</div>
                      <div className={cn(LIVE_METRIC_VALUE, "font-mono tabular-nums")}>
                        {formatInteger(attemptCount)}
                      </div>
                    </div>
                    <div
                      className={cn(
                        LIVE_METRIC_CARD_BASE,
                        LIVE_METRIC_CARD_SURFACE,
                        "sm:col-span-7"
                      )}
                    >
                      <div className={LIVE_METRIC_LABEL}>当前链路</div>
                      <div
                        className={cn(LIVE_METRIC_VALUE, "font-medium")}
                        title={routeTooltipText ?? liveRouteText}
                      >
                        {liveRouteText}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3 text-[11px]">
                    <div
                      className="flex w-[110px] shrink-0 flex-col gap-y-0.5"
                      title={providerTitle}
                    >
                      <div className="flex items-center gap-1 h-4">
                        <Server className="h-3 w-3 text-muted-foreground/75 shrink-0" />
                        <span className="truncate font-semibold text-foreground/90">
                          {providerText}
                        </span>
                      </div>
                      <div className="flex items-center h-4">
                        <div className="flex min-w-0 w-full items-center gap-1">
                          {routeLabel && routeTooltipText ? (
                            <span
                              className="cursor-help text-[11px] font-mono tabular-nums text-muted-foreground"
                              title={routeTooltipText}
                            >
                              {routeLabel}
                            </span>
                          ) : null}
                          {showCostMultiplier ? (
                            <span className="inline-flex shrink-0 items-center font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                              {costMultiplierText}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="grid flex-1 grid-cols-4 gap-x-3 gap-y-0.5 text-muted-foreground">
                      <div className="flex items-center gap-1 h-4" title="Input Tokens">
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          未缓存输入
                        </span>
                        <span className="font-mono tabular-nums text-foreground font-semibold truncate">
                          {formatInteger(displayInputTokens)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 h-4" title="Cache Write">
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          缓存写入
                        </span>
                        <span className="font-mono tabular-nums text-foreground font-semibold truncate">
                          {cacheWrite ? formatInteger(cacheWrite.tokens) : "—"}
                        </span>
                        {cacheWrite?.ttl && cacheWrite.tokens > 0 ? (
                          <span className="font-mono text-muted-foreground/70 text-[10px]">
                            ({cacheWrite.ttl})
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1 h-4" title="TTFB">
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          首字
                        </span>
                        <span className="font-mono tabular-nums text-foreground font-semibold truncate">
                          {ttfbMs != null ? formatDurationMs(ttfbMs) : "—"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 h-4" title="Cost">
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          花费
                        </span>
                        <span className="font-mono tabular-nums text-foreground font-semibold truncate">
                          {displayCostText}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 h-4" title="Output Tokens">
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          输出
                        </span>
                        <span className="font-mono tabular-nums text-foreground font-semibold truncate">
                          {formatInteger(displayOutputTokens)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 h-4" title="Cache Read">
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          缓存读取
                        </span>
                        {displayCacheReadTokens != null ? (
                          <span className="font-mono tabular-nums text-foreground font-semibold truncate">
                            {formatInteger(displayCacheReadTokens)}
                          </span>
                        ) : (
                          <span className="font-mono text-muted-foreground/40">—</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 h-4" title="Duration">
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          耗时
                        </span>
                        <span className="font-mono tabular-nums text-secondary-foreground font-medium truncate">
                          {formatDurationMs(runningMs)}
                        </span>
                      </div>
                      <div
                        className="flex items-center gap-1 h-4"
                        title={
                          displayOutputTokensPerSecond != null
                            ? formatTokensPerSecond(displayOutputTokensPerSecond)
                            : undefined
                        }
                      >
                        <span className="text-[10.5px] font-medium text-muted-foreground/80 shrink-0">
                          速率
                        </span>
                        {displayOutputTokensPerSecond != null ? (
                          <span className="font-mono tabular-nums text-foreground font-semibold truncate">
                            {formatTokensPerSecondShort(displayOutputTokensPerSecond)}
                          </span>
                        ) : (
                          <span className="font-mono text-muted-foreground/40">—</span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
});
