// Usage:
// - Render as the right side column in `HomeOverviewPanel` to show realtime traces + request logs list.
// - Selection state is controlled by parent; the detail dialog is rendered outside the grid layout.

import {
  cloneElement, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState,
  type ReactElement,
} from "react";
import { useNavigate } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cliBadgeToneStatic, cliShortLabel } from "../../constants/clis";
import { useCliSessionsFolderLookupByIdsQuery } from "../../query/cliSessions";
import type {
  CliSessionsFolderLookupEntry,
  CliSessionsFolderLookupInput,
  CliSessionsSource,
} from "../../services/cli/cliSessions";
import { type PersistedRequestLogActivityState } from "../../services/gateway/requestLogState";
import {
  buildRequestActivitySourceIndex,
  nextRealtimeCardExpiry,
  projectIndexedRequestActivity,
  type ActiveRequestSnapshotItem,
  type ProjectedRealtimeCard,
  type ProjectedRequestLogRow,
  type RequestLogProjectionOrder,
} from "../../services/gateway/requestActivityProjection";
import { countActiveInferenceRequests } from "../../services/gateway/activeRequests";
import type { RequestLogSummary } from "../../services/gateway/requestLogs";
import { hasCodexSystemRequestSpecialSetting } from "../../services/gateway/requestLogSpecialSettings";
import type { TraceSession } from "../../services/gateway/traceStore";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { Tooltip } from "../../ui/Tooltip";
import { cn } from "../../utils/cn";
import {
  computeEstimatedOutputTokensPerSecond,
  computeOutputTokensPerSecond,
  formatBytes,
  formatDurationMs,
  formatDurationMsShort,
  formatInteger,
  formatPercent,
  formatRelativeTimeFromUnixSeconds,
  formatTokensPerSecond,
  formatTokensPerSecondShort,
  formatUsd,
  sanitizeTtfbMs,
} from "../../utils/formatters";
import {
  buildRequestTelemetryPresentation,
  formatHttpVersionLabel,
  formatProxySummary,
  isTruncatedStopReason,
  STREAM_PAUSE_THRESHOLD_MS,
} from "./requestTelemetryPresentation";
import {
  buildRequestLogAuditMeta,
  buildRequestRouteMeta,
  computeStatusBadge,
  resolveCacheCreationDisplay,
  resolveRequestLogModelDisplayMeta,
} from "./requestLogPresentation";
import { FastModeBadge, FolderBadge, FreeBadge, SessionReuseBadge } from "./LogBadges";
import {
  hasPriorityServiceTierSpecialSetting,
  resolveClaudeModelMappingFromSpecialSettings,
} from "./requestLogSpecialSettings";
import { getErrorCodeLabel } from "./requestLogErrorLabels";
import {
  ArrowUp,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Server,
  XCircle,
} from "lucide-react";
import {
  CodexContextCompactionBadge,
  RealtimeTraceCards,
  UpstreamErrorResponseRuleBadge,
} from "./RealtimeTraceCards";
import { CliBrandIcon } from "./CliBrandIcon";
import {
  buildPreviewRequestLogs,
  buildPreviewSessionFolderLookups,
  buildPreviewTraces,
} from "./previewData";

// Estimated height for each request log card (px): padding + 2 rows of content + margin
const ESTIMATED_LOG_CARD_HEIGHT = 90;

// Threshold below which we skip virtualization (overhead not worth it).
// Set to 30 so the default 50-item HomePage list benefits from virtualization.
const VIRTUALIZATION_THRESHOLD = 30;

// Module-level stable reference: pure function, no need to recreate per render.
const formatUnixSecondsStable = (ts: number) => formatRelativeTimeFromUnixSeconds(ts);

function isFolderLookupCliKey(cliKey: string): cliKey is CliSessionsSource {
  return cliKey === "claude" || cliKey === "codex";
}

function sessionFolderLookupKey(cliKey: string, sessionId: string | null | undefined) {
  const normalized = sessionId?.trim();
  if (!normalized) return null;
  return `${cliKey}:${normalized}`;
}

type RequestLogCardProps = {
  compactMode: boolean;
  richMetricsRow: boolean;
  log: RequestLogSummary;
  activityState: PersistedRequestLogActivityState;
  isSelected: boolean;
  sessionFolder?: CliSessionsFolderLookupEntry | null;
  showCustomTooltip: boolean;
  onSelectLogId: (id: number | null) => void;
  formatUnixSeconds: (ts: number) => string;
};

const RequestLogCard = memo(function RequestLogCard({
  compactMode,
  richMetricsRow,
  log,
  activityState,
  isSelected,
  sessionFolder,
  showCustomTooltip,
  onSelectLogId,
  formatUnixSeconds,
}: RequestLogCardProps) {
  const auditMeta = buildRequestLogAuditMeta(log);
  const isInterrupted = activityState === "interrupted";
  const statusBadge = isInterrupted
    ? {
        text: "未完成",
        semanticText: "请求未完成",
        tone: "bg-amber-500/10 text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25",
        title: "请求未完成：历史日志缺少终态，当前网关没有对应的进行中请求",
        isError: false,
        isClientAbort: false,
        hasFailover: log.has_failover,
      }
    : computeStatusBadge({
        status: log.status,
        errorCode: log.error_code,
        hasFailover: log.has_failover,
      });

  const providerText =
    auditMeta.providerFallbackText ??
    (log.final_provider_id === 0 ||
    !log.final_provider_name ||
    log.final_provider_name.trim().length === 0 ||
    log.final_provider_name === "Unknown"
      ? "未知"
      : log.final_provider_name);

  const routeMeta = buildRequestRouteMeta({
    route: log.route,
    status: log.status,
    hasFailover: log.has_failover,
    attemptCount: log.attempt_count,
  });

  const providerTitle = providerText;
  const cliLabel = cliShortLabel(log.cli_key);
  const cliTone = cliBadgeToneStatic(log.cli_key);

  const modelDisplayMeta = resolveRequestLogModelDisplayMeta(
    log.cli_key,
    log.requested_model,
    log.special_settings_json,
    resolveClaudeModelMappingFromSpecialSettings(log.special_settings_json, log.final_provider_id),
    log.final_provider_id
  );
  const modelText = modelDisplayMeta.text;
  const modelTitle = modelDisplayMeta.isRouteMismatch
    ? `${cliLabel} / ${modelDisplayMeta.title}`
    : `${cliLabel} / ${modelText}`;
  const isSevereRouteMismatch = modelDisplayMeta.isSevereRouteMismatch;

  const isCodexSystemRequest =
    log.cli_key === "codex" && hasCodexSystemRequestSpecialSetting(log.special_settings_json);
  const compactTextClass = compactMode ? "whitespace-normal break-all" : "truncate";

  const ttfbMs = sanitizeTtfbMs(log.ttfb_ms, log.duration_ms);
  const hasSuccessfulTerminalResult =
    !isInterrupted &&
    log.status != null &&
    log.status >= 200 &&
    log.status < 300 &&
    !log.error_code;
  const outputTokensPerSecond = computeOutputTokensPerSecond(
    log.output_tokens,
    log.final_upstream_attempt_duration_ms,
    hasSuccessfulTerminalResult ? log.final_upstream_attempt_timing_version : 0
  );
  const estimatedOutputTokensPerSecond =
    outputTokensPerSecond == null && hasSuccessfulTerminalResult
      ? computeEstimatedOutputTokensPerSecond(
          log.output_tokens,
          log.estimated_final_upstream_attempt_duration_ms
        )
      : null;

  const { telemetry, cacheHitRate, payload, waterfall, uploadText, decodeRate } =
    buildRequestTelemetryPresentation(log);
  const network = telemetry?.network;
  const responseSemantics = telemetry?.response;
  const gap = responseSemantics?.max_chunk_gap_ms;
  const pauseText = gap != null && gap >= STREAM_PAUSE_THRESHOLD_MS
    ? `停顿 ${formatDurationMs(gap)}`
    : null;
  const stopReason = responseSemantics?.stop_reason;
  const reasoningTokens = responseSemantics?.reasoning_tokens;
  const toolCalls = responseSemantics?.tool_call_count;
  const protocol = [
    formatHttpVersionLabel(network?.http_version),
    network?.proxy_mode === "explicit" ? formatProxySummary(network.proxy_mode) : null,
  ].filter(Boolean).join(" / ");
  const { uploadMs, firstOutputMs, failoverMs, headersMs } = waterfall.points;
  const wire = payload?.request_wire_bytes;
  const response = payload?.response_bytes;
  const encoding = payload?.request_encoding;
  const hasImages = (payload?.image_count ?? 0) > 0;
  const imageBytes = payload?.image_bytes;
  const payloadBadge = hasImages
    ? `图×${payload?.image_count}${imageBytes == null ? "" : ` · ${formatBytes(imageBytes)}`}`
    : wire != null && wire >= 512 * 1024 ? `↑${formatBytes(wire)}` : null;
  const traffic = [
    wire == null ? null : `↑${formatBytes(wire)}${encoding && encoding !== "identity" ? ` (${encoding})` : ""}`,
    response == null ? null : `↓${formatBytes(response)}`,
  ].filter(Boolean).join(" ");
  const decodeText = decodeRate == null ? null : `纯吐字 ${formatTokensPerSecondShort(decodeRate)}`;
  const richMetrics = richMetricsRow && !compactMode
    ? [
        traffic ? `载荷 ${traffic}` : null,
        uploadText ? `上传 ${uploadText}` : null,
        firstOutputMs == null ? null : `真首字 ${formatDurationMs(firstOutputMs)}`,
        decodeText,
        payload?.tool_count == null ? null : `工具 ${payload.tool_count}`,
        payload?.message_count == null ? null : `消息 ${payload.message_count}`,
        failoverMs == null ? null : `切换损耗 ${formatDurationMs(failoverMs)}`,
        (network || responseSemantics) && cacheHitRate != null
          ? `命中 ${formatPercent(cacheHitRate, 0)}` : null,
        reasoningTokens != null && reasoningTokens > 0 ? `思考 ${formatInteger(reasoningTokens)}` : null,
        toolCalls != null ? `调工具 ${formatInteger(toolCalls)}` : null,
        protocol,
      ].filter(Boolean).join(" · ")
    : "";
  const timingTooltip = [
    ...waterfall.segments.map((segment) =>
      segment.id === "upload" ? null : `${segment.label} ${formatDurationMs(segment.durationMs)}`
    ),
    headersMs == null ? null : `响应头 ${formatDurationMs(headersMs)}`,
    ttfbMs == null ? null : `首包 ${formatDurationMs(ttfbMs)}`,
    firstOutputMs == null ? null : `真首字 ${formatDurationMs(firstOutputMs)}`,
    uploadText == null ? null : `上传 ${uploadText}${wire == null ? "" : ` · ${formatBytes(wire)}`}`,
  ].filter(Boolean).join("\n");
  const endToEndRate = outputTokensPerSecond ?? estimatedOutputTokensPerSecond;
  const rateTooltip = [
    endToEndRate == null ? null : `端到端速率 ${formatTokensPerSecond(endToEndRate, outputTokensPerSecond == null)}`,
    decodeText,
  ].filter(Boolean).join("\n");

  const costMultiplier = log.cost_multiplier;
  const isFree = Number.isFinite(costMultiplier) && costMultiplier === 0;
  const showCostMultiplier =
    Number.isFinite(costMultiplier) && costMultiplier >= 0 && Math.abs(costMultiplier - 1) > 0.0001;
  const costMultiplierText = isFree ? "免费" : `x${costMultiplier.toFixed(2)}`;
  const costUsdText = formatUsd(log.cost_usd);

  // Codex fast mode (priority service tier) detection
  const isPriorityServiceTier =
    log.cli_key === "codex" && hasPriorityServiceTierSpecialSetting(log.special_settings_json);

  const cacheWrite = resolveCacheCreationDisplay(log);

  const effectiveInputTokens = log.effective_input_tokens ?? null;

  return (
    <button
      type="button"
      onClick={() => onSelectLogId(log.id > 0 ? log.id : null)}
      className="w-full text-left group"
    >
      <div
        className={cn(
          "relative mx-2 my-1.5 rounded-lg border transition-colors duration-150 group/item",
          isSelected
            ? "border-state-selected-border bg-state-selected/45"
            : auditMeta.muted
              ? "border-line-subtle bg-surface-inset/50 opacity-75 hover:border-line hover:bg-surface-inset/80 hover:opacity-100"
              : "border-line-subtle bg-surface-panel/70 hover:border-line hover:bg-state-hover/40"
        )}
      >
        {/* Selection indicator */}
        <div
          className={cn(
            "absolute bottom-2.5 left-0 top-2.5 w-[2.5px] rounded-full transition-opacity duration-150",
            isSelected ? "bg-primary opacity-100" : "bg-line-strong opacity-0 group-hover/item:opacity-40"
          )}
        />

        <div className={cn("px-3", compactMode ? "py-2" : "py-2.5")}>
          <div
            className={cn(
              compactMode
                ? "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1"
                : "mb-1.5 flex min-w-0 items-center gap-1.5"
            )}
          >
            <div
              className={cn(
                "min-w-0",
                compactMode ? "flex flex-wrap items-start gap-1.5" : "contents"
              )}
            >
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-medium leading-4",
                  statusBadge.tone
                )}
                title={statusBadge.title}
              >
                {isInterrupted ? (
                  <Clock className="h-3 w-3 shrink-0" />
                ) : statusBadge.isError ? (
                  <XCircle className="h-3 w-3 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                )}
                <span className="flex-1 text-center">{statusBadge.text}</span>
              </span>

              <span
                className={cn(
                  "inline-flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium leading-4",
                  isSevereRouteMismatch
                    ? "bg-rose-500/10 text-rose-700 ring-1 ring-inset ring-rose-500/20 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/25"
                    : modelDisplayMeta.isExpectedAutoReviewRoute
                      ? "bg-sky-500/10 text-sky-700 ring-1 ring-inset ring-sky-500/20 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/25"
                      : cliTone
                )}
                title={modelTitle}
              >
                <CliBrandIcon
                  cliKey={log.cli_key}
                  className="h-2.5 w-2.5 shrink-0 rounded-[3px] object-contain"
                />
                <span className="shrink-0">{cliLabel} /</span>
                <span
                  className={cn(
                    compactTextClass,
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
                cliKey={log.cli_key}
                specialSettingsJson={log.special_settings_json}
                showCustomTooltip={showCustomTooltip}
              />

              <UpstreamErrorResponseRuleBadge
                specialSettingsJson={log.special_settings_json}
                showCustomTooltip={showCustomTooltip}
              />

              {isCodexSystemRequest ? (
                <span className="shrink-0 whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-foreground">
                  Codex 系统请求
                </span>
              ) : null}

              {sessionFolder && (
                <FolderBadge
                  folderName={sessionFolder.folder_name}
                  folderPath={sessionFolder.folder_path}
                  allowWrap={compactMode}
                />
              )}

              {compactMode && (
                <span
                  className="inline-flex min-w-0 items-center gap-1 rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-muted-foreground"
                  title={providerTitle}
                >
                  <Server className="h-3 w-3 shrink-0 text-muted-foreground/70" />
                  <span className={compactTextClass}>{providerText}</span>
                </span>
              )}

              {isFree && <FreeBadge />}
              {isTruncatedStopReason(stopReason) && (
                <span
                  className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300"
                  title={stopReason}
                >
                  截断
                </span>
              )}
              {payloadBadge && (
                <LogMetricTooltip
                  custom={showCustomTooltip}
                  text={hasImages ? `图片与附件数量${imageBytes == null ? "" : " · 内联体积估算"}` : "发往上游的请求体积"}
                >
                  <span className="shrink-0 whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                    {payloadBadge}
                  </span>
                </LogMetricTooltip>
              )}

              {log.error_code && (
                <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25">
                  {getErrorCodeLabel(log.error_code)}
                </span>
              )}

              {auditMeta.tags.map((tag) => (
                <span
                  key={tag.label}
                  className={cn(
                    "shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-medium leading-4",
                    tag.className
                  )}
                  title={tag.title}
                >
                  {tag.label}
                </span>
              ))}
            </div>

            <span
              className={cn(
                "flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground",
                compactMode ? "self-start" : "ml-auto w-[150px] justify-end"
              )}
            >
              {log.session_reuse && <SessionReuseBadge showCustomTooltip={showCustomTooltip} />}
              <span className="flex w-[64px] shrink-0 select-none items-center justify-end gap-1 font-mono tabular-nums">
                <Clock className="h-3 w-3 shrink-0" />
                <span>{formatUnixSeconds(log.created_at)}</span>
              </span>
            </span>
          </div>

          {!compactMode && auditMeta.summary ? (
            <div className="mb-1.5 text-[11px] text-muted-foreground">{auditMeta.summary}</div>
          ) : null}

          {!compactMode && (
            <div className="flex items-start gap-3 text-[11px]">
              <div className="flex flex-col gap-y-0.5 w-[110px] shrink-0" title={providerTitle}>
                <div className="flex items-center gap-1 h-4">
                  <Server className="h-3 w-3 text-muted-foreground/60 shrink-0" />
                  <span className="truncate font-semibold text-foreground/85">{providerText}</span>
                </div>
                <div className="flex items-center h-4">
                  <div className="flex items-center gap-1 min-w-0 w-full">
                    {routeMeta.hasRoute && routeMeta.tooltipText ? (
                      showCustomTooltip ? (
                        <Tooltip
                          content={routeMeta.tooltipContent}
                          className="min-w-0 flex-1"
                          contentClassName="max-h-[min(32rem,var(--radix-tooltip-content-available-height,calc(100vh-1.5rem)))] w-[min(35rem,calc(100vw-1.5rem))] max-w-none overflow-y-auto overscroll-contain break-words p-3"
                          placement="top"
                          surface="panel"
                          interactive
                          collisionPadding={12}
                        >
                          <span
                            className="block min-w-0 max-w-full cursor-help truncate whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground hover:text-foreground"
                            aria-label={routeMeta.summary}
                          >
                            {routeMeta.label}
                          </span>
                        </Tooltip>
                      ) : (
                        <span
                          className="block min-w-0 flex-1 cursor-help truncate whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground"
                          aria-label={routeMeta.summary}
                          title={`${routeMeta.summary}；${routeMeta.tooltipText}`}
                        >
                          {routeMeta.label}
                        </span>
                      )
                    ) : null}

                    {showCostMultiplier ? (
                      <span className="inline-flex items-center font-mono text-[11px] font-medium tabular-nums text-muted-foreground shrink-0">
                        {costMultiplierText}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-x-3 gap-y-0.5 flex-1 text-muted-foreground">
                <div
                  className="col-start-1 row-start-1 flex items-center gap-1 h-4"
                  title="Input Tokens"
                >
                  <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                    未缓存输入
                  </span>
                  <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                    {effectiveInputTokens != null ? formatInteger(effectiveInputTokens) : "—"}
                  </span>
                </div>
                <div
                  className="col-start-2 row-start-1 flex items-center gap-1 h-4"
                  title="Cache Write"
                >
                  <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                    缓存写入
                  </span>
                  <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                    {cacheWrite ? formatInteger(cacheWrite.tokens) : "—"}
                  </span>
                  {cacheWrite?.ttl && cacheWrite.tokens > 0 ? (
                    <span className="font-mono text-[10px] font-medium text-muted-foreground/70">
                      ({cacheWrite.ttl})
                    </span>
                  ) : null}
                </div>
                <LogMetricTooltip custom={showCustomTooltip} text={timingTooltip || "TTFB"}>
                  <div className="col-start-3 row-start-1 flex items-center gap-1 h-4">
                    <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                      首字
                    </span>
                    <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                      {ttfbMs != null ? formatDurationMs(ttfbMs) : "—"}
                    </span>
                    {uploadMs != null && uploadMs >= 200 ? (
                      <span className="truncate text-[10px] text-muted-foreground">
                        (传 {formatDurationMsShort(uploadMs)})
                      </span>
                    ) : null}
                  </div>
                </LogMetricTooltip>
                <div
                  className="col-start-4 row-start-1 flex items-center gap-1 h-4"
                  title={costUsdText === "—" ? undefined : costUsdText}
                >
                  <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                    花费
                  </span>
                  <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                    {costUsdText}
                  </span>
                  {isPriorityServiceTier && <FastModeBadge showCustomTooltip={showCustomTooltip} />}
                </div>

                <div
                  className="col-start-1 row-start-2 flex items-center gap-1 h-4"
                  title="Output Tokens"
                >
                  <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                    输出
                  </span>
                  <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                    {log.output_tokens != null ? formatInteger(log.output_tokens) : "—"}
                  </span>
                </div>
                <div
                  className="col-start-2 row-start-2 flex items-center gap-1 h-4"
                  title="Cache Read"
                >
                  <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                    缓存读取
                  </span>
                  <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                    {log.cache_read_input_tokens != null
                      ? formatInteger(log.cache_read_input_tokens)
                      : "—"}
                  </span>
                </div>
                <LogMetricTooltip custom={showCustomTooltip} text={timingTooltip || "Duration"}>
                  <div className="col-start-3 row-start-2 flex items-center gap-1 h-4">
                    <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                      耗时
                    </span>
                    <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                      {formatDurationMs(log.duration_ms)}
                    </span>
                  </div>
                </LogMetricTooltip>
                <LogMetricTooltip custom={showCustomTooltip} text={rateTooltip}>
                  <div className="col-start-4 row-start-2 flex items-center gap-1 h-4">
                    <span className="text-[10.5px] font-medium text-muted-foreground/80 select-none shrink-0">
                      速率
                    </span>
                    {endToEndRate != null ? (
                      <span className="font-mono tabular-nums text-[11.5px] font-semibold text-foreground truncate">
                        {formatTokensPerSecondShort(endToEndRate, outputTokensPerSecond == null)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground/40 text-xs font-mono select-none">
                        —
                      </span>
                    )}
                  </div>
                </LogMetricTooltip>
              </div>
            </div>
          )}
          {richMetricsRow && !compactMode && (richMetrics || pauseText) && (
            <div
              className="mt-1 truncate text-[10.5px] text-muted-foreground"
              title={[richMetrics, pauseText].filter(Boolean).join(" · ")}
            >
              {richMetrics}
              {pauseText && (
                <>
                  {richMetrics && " · "}
                  <span className="font-medium text-amber-700 dark:text-amber-300">{pauseText}</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </button>
  );
});

function LogMetricTooltip({
  custom,
  text,
  children,
}: {
  custom: boolean;
  text: string;
  children: ReactElement<{ title?: string }>;
}) {
  if (!text) return children;
  return custom
    ? <Tooltip surface="panel" content={<span className="whitespace-pre-line">{text}</span>}>{children}</Tooltip>
    : cloneElement(children, { title: text });
}

export type HomeRequestLogsDisplayOptions = {
  customTooltip: boolean;
  summaryText: boolean;
  openLogsPageButton: boolean;
  refreshButton: boolean;
  compactModeToggle: boolean;
};

const DEFAULT_HOME_REQUEST_LOGS_DISPLAY_OPTIONS: HomeRequestLogsDisplayOptions = {
  customTooltip: false,
  summaryText: true,
  openLogsPageButton: true,
  refreshButton: true,
  compactModeToggle: true,
};

const CURRENT_CONCURRENCY_DESCRIPTION = "按活跃模型推理请求统计；同一会话与子代理的每个请求均计 1";
const REQUEST_LOGS_TOP_THRESHOLD_PX = 4;

export type HomeRequestLogsPanelProps = {
  richMetricsRow?: boolean;
  displayOptions?: Partial<HomeRequestLogsDisplayOptions>;
  title?: string;
  summaryTextOverride?: string;
  compactModeOverride?: boolean;
  emptyStateTitle?: string;
  devPreviewEnabled?: boolean;

  traces: TraceSession[];
  activeRequests?: ActiveRequestSnapshotItem[];
  activeRequestsAvailable?: boolean | null;
  showCurrentConcurrency?: boolean;

  requestLogs: RequestLogSummary[];
  requestLogsLoading: boolean;
  requestLogsRefreshing: boolean;
  requestLogsAvailable: boolean | null;
  requestLogOrder?: RequestLogProjectionOrder;
  onRefreshRequestLogs: () => void;
  pendingNewRequestCount?: number;
  onRequestLogsTopChange?: (atTop: boolean) => void;
  onShowNewRequestLogs?: () => void;
  presentationResetKey?: number;
  activityClockNowMs?: number;

  selectedLogId: number | null;
  onSelectLogId: (id: number | null) => void;
};

export function HomeRequestLogsPanel({
  richMetricsRow = false,
  displayOptions,
  title,
  summaryTextOverride,
  compactModeOverride,
  emptyStateTitle = "当前没有最近使用记录",
  devPreviewEnabled = false,
  traces,
  activeRequests = [],
  activeRequestsAvailable,
  showCurrentConcurrency = false,
  requestLogs,
  requestLogsLoading,
  requestLogsRefreshing,
  requestLogsAvailable,
  requestLogOrder = "activity",
  onRefreshRequestLogs,
  pendingNewRequestCount = 0,
  onRequestLogsTopChange,
  onShowNewRequestLogs,
  presentationResetKey = 0,
  activityClockNowMs,
  selectedLogId,
  onSelectLogId,
}: HomeRequestLogsPanelProps) {
  const navigate = useNavigate();
  const currentConcurrencyDescriptionId = useId();
  const resolvedDisplayOptions = {
    ...DEFAULT_HOME_REQUEST_LOGS_DISPLAY_OPTIONS,
    ...displayOptions,
  };
  const [compactMode, setCompactMode] = useState(() => {
    try {
      const stored = localStorage.getItem("home_request_logs_compact");
      return stored == null ? true : stored === "true";
    } catch {
      return true;
    }
  });
  const handleCompactModeChange = (next: boolean) => {
    setCompactMode(next);
    try {
      localStorage.setItem("home_request_logs_compact", String(next));
    } catch {
      // ignore
    }
  };
  const effectiveCompactMode = compactModeOverride ?? compactMode;
  const previewTraces = useMemo(
    () => (devPreviewEnabled && traces.length === 0 ? buildPreviewTraces() : []),
    [devPreviewEnabled, traces.length]
  );
  const previewRequestLogs = useMemo(
    () => (devPreviewEnabled && requestLogs.length === 0 ? buildPreviewRequestLogs() : []),
    [devPreviewEnabled, requestLogs.length]
  );
  const previewSessionFolderLookups = useMemo(
    () => (devPreviewEnabled ? buildPreviewSessionFolderLookups() : []),
    [devPreviewEnabled]
  );
  const previewActiveRequests = useMemo<ActiveRequestSnapshotItem[]>(
    () =>
      previewTraces.map((trace) => ({
        trace_id: trace.trace_id,
        cli_key: trace.cli_key,
        session_id: trace.session_id ?? null,
        method: trace.method,
        path: trace.path,
        query: trace.query,
        requested_model: trace.requested_model ?? null,
        special_settings_json: trace.special_settings_json ?? null,
        created_at_ms: trace.first_seen_ms,
        last_activity_ms: trace.last_seen_ms,
        current_attempt: null,
        live_phase: null,
        upload_sent_bytes: null,
        upload_total_bytes: null,
      })),
    [previewTraces]
  );
  const displayedTraces = traces.length > 0 ? traces : previewTraces;
  const displayedRequestLogs = requestLogs.length > 0 ? requestLogs : previewRequestLogs;
  const displayedActiveRequests =
    activeRequests.length > 0 ? activeRequests : previewActiveRequests;
  const displayedActiveRequestsAvailable =
    devPreviewEnabled && activeRequests.length === 0 ? true : activeRequestsAvailable;
  const currentConcurrency =
    displayedActiveRequestsAvailable === true
      ? countActiveInferenceRequests(displayedActiveRequests)
      : null;
  const activityIndex = useMemo(
    () =>
      buildRequestActivitySourceIndex({
        requestLogs: displayedRequestLogs,
        activeRequests: displayedActiveRequests,
        traces: displayedTraces,
        requestLogOrder,
      }),
    [displayedActiveRequests, displayedRequestLogs, displayedTraces, requestLogOrder]
  );
  const [, updateExpiredCards] = useReducer((revision: number) => revision + 1, 0);
  const nextExpiry = nextRealtimeCardExpiry(activityIndex, activityClockNowMs ?? Date.now());
  useEffect(() => {
    if (activityClockNowMs != null || !Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(updateExpiredCards, Math.max(0, nextExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [activityClockNowMs, nextExpiry]);
  // Membership is constant until the next settling card expires.
  const activityProjection = useMemo(
    () => projectIndexedRequestActivity(activityIndex, nextExpiry - 1, 5),
    [activityIndex, nextExpiry]
  );
  const summaryText =
    summaryTextOverride ??
    (requestLogsAvailable === false
      ? "数据不可用"
      : activityProjection.summaryCount === 0 && requestLogsLoading
        ? "加载中…"
        : requestLogsLoading || requestLogsRefreshing
          ? `更新中… · 共 ${activityProjection.summaryCount} 条`
          : `共 ${activityProjection.summaryCount} 条`);
  const sessionFolderLookupItems = useMemo(() => {
    const seen = new Set<string>();
    const out: CliSessionsFolderLookupInput[] = [];

    const pushIfNeeded = (cliKey: string, sessionId: string | null | undefined) => {
      if (!isFolderLookupCliKey(cliKey)) return;
      const normalized = sessionId?.trim();
      if (!normalized) return;
      const key = `${cliKey}:${normalized}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ source: cliKey, session_id: normalized });
    };

    for (const row of activityProjection.requestRows) {
      pushIfNeeded(row.log.cli_key, row.log.session_id ?? row.liveTrace?.session_id);
    }
    for (const card of activityProjection.realtimeCards) {
      pushIfNeeded(card.trace.cli_key, card.trace.session_id);
    }

    return out.sort((a, b) => {
      if (a.source !== b.source) return a.source < b.source ? -1 : 1;
      return a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : 0;
    });
  }, [activityProjection]);
  const sessionFolderLookupQuery = useCliSessionsFolderLookupByIdsQuery(sessionFolderLookupItems);
  const sessionFolderLookupBySessionKey = useMemo(() => {
    const map = new Map<string, CliSessionsFolderLookupEntry>();
    for (const item of sessionFolderLookupQuery.data ?? []) {
      const key = sessionFolderLookupKey(item.source, item.session_id);
      if (!key) continue;
      map.set(key, item);
    }
    for (const item of previewSessionFolderLookups) {
      const key = sessionFolderLookupKey(item.source, item.session_id);
      if (!key || map.has(key)) continue;
      map.set(key, item);
    }
    return map;
  }, [previewSessionFolderLookups, sessionFolderLookupQuery.data]);

  return (
    <Card padding="sm" className="flex flex-col gap-3 lg:col-span-7 h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-sm font-semibold">{title ?? "最近代理记录"}</div>
          {showCurrentConcurrency ? (
            <div
              className="inline-flex items-baseline gap-1 text-xs text-muted-foreground"
              aria-label={`当前并发 ${currentConcurrency ?? "不可用"}`}
              aria-describedby={currentConcurrencyDescriptionId}
              title={CURRENT_CONCURRENCY_DESCRIPTION}
            >
              <span>当前并发</span>
              <span className="font-mono font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                {currentConcurrency ?? "--"}
              </span>
              <span id={currentConcurrencyDescriptionId} className="sr-only">
                {CURRENT_CONCURRENCY_DESCRIPTION}
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {resolvedDisplayOptions.summaryText ? (
            <div className="text-xs text-muted-foreground">{summaryText}</div>
          ) : null}
          {resolvedDisplayOptions.openLogsPageButton && (
            <Button
              onClick={() => navigate("/logs")}
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-muted-foreground hover:text-foreground"
              disabled={requestLogsAvailable === false}
              title="打开代理记录页"
            >
              代理记录
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          )}
          {resolvedDisplayOptions.refreshButton ? (
            <Button
              onClick={onRefreshRequestLogs}
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-muted-foreground hover:text-foreground"
              disabled={
                requestLogsAvailable === false || requestLogsLoading || requestLogsRefreshing
              }
            >
              刷新
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5",
                  (requestLogsLoading || requestLogsRefreshing) && "animate-spin"
                )}
              />
            </Button>
          ) : null}
          {resolvedDisplayOptions.compactModeToggle ? (
            <div className="flex items-center gap-1.5 pl-1">
              <span className="text-xs text-muted-foreground">简洁模式</span>
              <Switch
                checked={effectiveCompactMode}
                onCheckedChange={handleCompactModeChange}
                size="sm"
                aria-label="最近使用记录简洁模式"
              />
            </div>
          ) : null}
        </div>
      </div>

      <div className="overflow-hidden flex-1 min-h-0 flex flex-col">
        <RequestLogsList
          richMetricsRow={richMetricsRow}
          realtimeCards={activityProjection.realtimeCards}
          formatUnixSeconds={formatUnixSecondsStable}
          showCustomTooltip={resolvedDisplayOptions.customTooltip}
          compactMode={effectiveCompactMode}
          folderLookupBySessionKey={sessionFolderLookupBySessionKey}
          activityClockNowMs={activityClockNowMs}
          requestLogsAvailable={requestLogsAvailable}
          requestRows={activityProjection.requestRows}
          requestLogsLoading={requestLogsLoading}
          emptyStateTitle={emptyStateTitle}
          pendingNewRequestCount={pendingNewRequestCount}
          onRequestLogsTopChange={onRequestLogsTopChange}
          onShowNewRequestLogs={onShowNewRequestLogs}
          presentationResetKey={presentationResetKey}
          selectedLogId={selectedLogId}
          onSelectLogId={onSelectLogId}
        />
      </div>
    </Card>
  );
}

// Inner list component that conditionally applies virtualization
type RequestLogsListProps = {
  richMetricsRow: boolean;
  realtimeCards: ProjectedRealtimeCard[];
  formatUnixSeconds: (ts: number) => string;
  showCustomTooltip: boolean;
  compactMode: boolean;
  folderLookupBySessionKey: Map<string, CliSessionsFolderLookupEntry>;
  activityClockNowMs?: number;
  requestLogsAvailable: boolean | null;
  requestRows: ProjectedRequestLogRow[];
  requestLogsLoading: boolean;
  emptyStateTitle: string;
  pendingNewRequestCount: number;
  onRequestLogsTopChange?: (atTop: boolean) => void;
  onShowNewRequestLogs?: () => void;
  presentationResetKey: number;
  selectedLogId: number | null;
  onSelectLogId: (id: number | null) => void;
};

const RequestLogsList = memo(function RequestLogsList({
  richMetricsRow,
  realtimeCards,
  formatUnixSeconds,
  showCustomTooltip,
  compactMode,
  folderLookupBySessionKey,
  activityClockNowMs,
  requestLogsAvailable,
  requestRows,
  requestLogsLoading,
  emptyStateTitle,
  pendingNewRequestCount,
  onRequestLogsTopChange,
  onShowNewRequestLogs,
  presentationResetKey,
  selectedLogId,
  onSelectLogId,
}: RequestLogsListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastAtTopRef = useRef<boolean | null>(null);
  const onRequestLogsTopChangeRef = useRef(onRequestLogsTopChange);
  onRequestLogsTopChangeRef.current = onRequestLogsTopChange;
  const hasRealtimeCards = realtimeCards.length > 0;
  const useVirtual = requestRows.length >= VIRTUALIZATION_THRESHOLD;

  const notifyAtTop = useCallback((atTop: boolean) => {
    if (lastAtTopRef.current === atTop) return;
    lastAtTopRef.current = atTop;
    onRequestLogsTopChangeRef.current?.(atTop);
  }, []);
  const reportScrollPosition = useCallback(() => {
    const scrollTop = Math.max(0, scrollRef.current?.scrollTop ?? 0);
    notifyAtTop(scrollTop <= REQUEST_LOGS_TOP_THRESHOLD_PX);
  }, [notifyAtTop]);
  const showNewRequestLogs = useCallback(() => {
    const scrollElement = scrollRef.current;
    if (scrollElement) scrollElement.scrollTop = 0;
    notifyAtTop(true);
    onShowNewRequestLogs?.();
  }, [notifyAtTop, onShowNewRequestLogs]);

  useLayoutEffect(() => {
    reportScrollPosition();
  }, [reportScrollPosition]);

  useLayoutEffect(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement) return;
    scrollElement.scrollTop = 0;
    notifyAtTop(true);
  }, [notifyAtTop, presentationResetKey]);

  const virtualizer = useVirtualizer({
    count: requestRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_LOG_CARD_HEIGHT,
    overscan: 8,
    enabled: useVirtual,
  });

  const virtualItems = virtualizer.getVirtualItems();

  // Non-virtualized fallback for small lists
  const plainList = !useVirtual && requestRows.length > 0 && (
    <>
      {requestRows.map((row) => {
        const { log, liveTrace: trace } = row;
        const sessionFolder = (() => {
          const key = sessionFolderLookupKey(log.cli_key, log.session_id ?? trace?.session_id);
          return key ? (folderLookupBySessionKey.get(key) ?? null) : null;
        })();
        return (
          <RequestLogCard
            richMetricsRow={richMetricsRow}
            compactMode={compactMode}
            key={log.id}
            log={log}
            activityState={row.activityState}
            isSelected={selectedLogId === log.id}
            sessionFolder={sessionFolder}
            showCustomTooltip={showCustomTooltip}
            onSelectLogId={onSelectLogId}
            formatUnixSeconds={formatUnixSeconds}
          />
        );
      })}
    </>
  );

  return (
    <div
      ref={scrollRef}
      data-testid="request-logs-scroll-container"
      className="scrollbar-overlay relative flex-1 overflow-auto pr-1 py-2"
      onScroll={reportScrollPosition}
    >
      {pendingNewRequestCount > 0 && onShowNewRequestLogs ? (
        <div
          className="pointer-events-none sticky top-2 z-20 flex h-0 justify-center px-2"
          aria-live="polite"
        >
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="pointer-events-auto h-7 gap-1.5 border border-state-selected-border bg-surface-raised text-state-selected-foreground shadow-panel hover:bg-state-selected/60"
            onClick={showNewRequestLogs}
          >
            <ArrowUp className="h-3.5 w-3.5" />有 {pendingNewRequestCount} 条新请求
          </Button>
        </div>
      ) : null}

      {/* Wrapper isolates trace exit animations from the log list below,
          preventing layout shifts when multiple traces collapse simultaneously. */}
      <div className="will-change-[height]">
        <RealtimeTraceCards
          folderLookupBySessionKey={folderLookupBySessionKey}
          cards={realtimeCards}
          nowMs={activityClockNowMs}
          formatUnixSeconds={formatUnixSeconds}
          showCustomTooltip={showCustomTooltip}
        />
      </div>

      {requestLogsAvailable === false ? (
        <div className="p-4 text-sm text-muted-foreground">数据不可用</div>
      ) : requestRows.length === 0 ? (
        requestLogsLoading ? (
          <div className="flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground">
            <Spinner size="sm" />
            加载中…
          </div>
        ) : hasRealtimeCards ? null : (
          <EmptyState title={emptyStateTitle} />
        )
      ) : useVirtual ? (
        <div
          style={{
            height: virtualizer.getTotalSize(),
            width: "100%",
            position: "relative",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${virtualItems[0]?.start ?? 0}px)`,
            }}
          >
            {virtualItems.map((virtualRow) => {
              const vRow = requestRows[virtualRow.index];
              const vLog = vRow.log;
              const vTrace = vRow.liveTrace;
              const sessionFolder = (() => {
                const key = sessionFolderLookupKey(
                  vLog.cli_key,
                  vLog.session_id ?? vTrace?.session_id
                );
                return key ? (folderLookupBySessionKey.get(key) ?? null) : null;
              })();
              return (
                <div key={vLog.id} data-index={virtualRow.index} ref={virtualizer.measureElement}>
                  <RequestLogCard
                    richMetricsRow={richMetricsRow}
                    compactMode={compactMode}
                    log={vLog}
                    activityState={vRow.activityState}
                    isSelected={selectedLogId === vLog.id}
                    sessionFolder={sessionFolder}
                    showCustomTooltip={showCustomTooltip}
                    onSelectLogId={onSelectLogId}
                    formatUnixSeconds={formatUnixSeconds}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        plainList
      )}
    </div>
  );
});
