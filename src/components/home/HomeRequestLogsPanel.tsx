// Usage:
// - Render as the right side column in `HomeOverviewPanel` to show realtime traces + request logs list.
// - Selection state is controlled by parent; the detail dialog is rendered outside the grid layout.

import {
  cloneElement,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { useNavigate } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cliShortLabel } from "../../constants/clis";
import {
  isInternalProbeSource,
  useShowInternalProbeLogs,
} from "../../hooks/useShowInternalProbeLogs";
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
import {
  hasCodexSystemRequestSpecialSetting,
  resolveCodexContextCompactionMarker,
  resolveUpstreamErrorResponseRuleMarker,
} from "../../services/gateway/requestLogSpecialSettings";
import type { TraceSession } from "../../services/gateway/traceStore";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { TabList, type TabListItem } from "../../ui/TabList";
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
import {
  FastModeBadge,
  FreeBadge,
  LogDotMetaList,
  LogKvMetric,
  LogModelLine,
  LogStatusInline,
  SessionReuseBadge,
  type LogMetaItem,
} from "./LogBadges";
import {
  hasPriorityServiceTierSpecialSetting,
  resolveClaudeModelMappingFromSpecialSettings,
} from "./requestLogSpecialSettings";
import { getErrorCodeLabel } from "./requestLogErrorLabels";
import { ArrowUp, ArrowUpRight, RefreshCw } from "lucide-react";
import {
  CodexContextCompactionBadge,
  RealtimeTraceCards,
  UpstreamErrorResponseRuleBadge,
} from "./RealtimeTraceCards";
import { InternalSourceBadge } from "./InternalSourceBadge";
import { RequestLogInlineDetail } from "./RequestLogInlineDetail";
import { buildPreviewRequestLogs, buildPreviewTraces } from "./previewData";
import {
  formatRequestLogGridTemplate,
  getDefaultRequestLogColumnWidths,
  REQUEST_LOG_COLUMNS,
  resizeRequestLogColumns,
  resolveEffectiveRequestLogColumnWidths,
  useRequestLogColumnWidths,
  type RequestLogColumnWidths,
} from "./requestLogColumnWidths";

// Estimated height for each request log row (px)
const ESTIMATED_LOG_CARD_HEIGHT = 64;
const ESTIMATED_COMPACT_LOG_CARD_HEIGHT = 42;

// Threshold below which we skip virtualization (overhead not worth it).
// Set to 30 so the default 50-item HomePage list benefits from virtualization.
const VIRTUALIZATION_THRESHOLD = 30;

// Module-level stable reference: pure function, no need to recreate per render.
const formatUnixSecondsStable = (ts: number) => formatRelativeTimeFromUnixSeconds(ts);

type RequestLogCardProps = {
  compactMode: boolean;
  richMetricsRow: boolean;
  log: RequestLogSummary;
  activityState: PersistedRequestLogActivityState;
  isSelected: boolean;
  isExpanded: boolean;
  showCustomTooltip: boolean;
  onToggleExpand: (id: number) => void;
  onSelectLogId: (id: number | null) => void;
  formatUnixSeconds: (ts: number) => string;
};

const RequestLogCard = memo(function RequestLogCard({
  compactMode,
  richMetricsRow,
  log,
  activityState,
  isSelected,
  isExpanded,
  showCustomTooltip,
  onToggleExpand,
  onSelectLogId,
  formatUnixSeconds,
}: RequestLogCardProps) {
  const auditMeta = buildRequestLogAuditMeta(log);
  const isInterrupted = activityState === "interrupted";
  const statusBadge = isInterrupted
    ? {
        text: "未完成",
        semanticText: "请求未完成",
        tone: "font-medium text-amber-700 dark:text-amber-300",
        dotClass: "bg-amber-500",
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

  const { telemetry, cacheHitRate, payload, waterfall, uploadUnmeasured, uploadText, decodeRate } =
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
  const hasCodexCompaction =
    log.cli_key.trim().toLowerCase() === "codex" &&
    resolveCodexContextCompactionMarker(log.special_settings_json) != null;
  const hasUpstreamErrorRule =
    resolveUpstreamErrorResponseRuleMarker(log.special_settings_json) != null;

  const metaItems: LogMetaItem[] = [];
  const pushMeta = (key: string, node: ReactNode) => metaItems.push({ key, node });
  if (!compactMode && auditMeta.summary) {
    pushMeta(
      "summary",
      <span
        className={cn(
          isSevereRouteMismatch
            ? "font-medium text-rose-600 dark:text-rose-300"
            : modelDisplayMeta.isExpectedAutoReviewRoute
              ? "font-medium text-sky-700 dark:text-sky-300"
              : "text-muted-foreground"
        )}
      >
        {auditMeta.summary}
      </span>
    );
  }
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
  if (hasCodexCompaction) {
    pushMeta(
      "compaction",
      <CodexContextCompactionBadge
        cliKey={log.cli_key}
        specialSettingsJson={log.special_settings_json}
        showCustomTooltip={showCustomTooltip}
      />
    );
  }
  if (hasUpstreamErrorRule) {
    pushMeta(
      "resp-rule",
      <UpstreamErrorResponseRuleBadge
        specialSettingsJson={log.special_settings_json}
        showCustomTooltip={showCustomTooltip}
      />
    );
  }
  if (isCodexSystemRequest) {
    pushMeta(
      "codex-sys",
      <span className="font-medium text-foreground/85">Codex 系统请求</span>
    );
  }
  if (isTruncatedStopReason(stopReason)) {
    pushMeta(
      "truncated",
      <span className="font-medium text-amber-700 dark:text-amber-300" title={stopReason ?? undefined}>
        截断
      </span>
    );
  }
  if (payloadBadge) {
    pushMeta(
      "payload",
      <LogMetricTooltip
        custom={showCustomTooltip}
        text={
          hasImages
            ? `图片与附件数量${imageBytes == null ? "" : " · 内联体积估算"}`
            : "发往上游的请求体积"
        }
      >
        <span className="font-mono text-secondary-foreground">{payloadBadge}</span>
      </LogMetricTooltip>
    );
  }
  if (!compactMode && log.session_reuse) {
    pushMeta("session-reuse", <SessionReuseBadge showCustomTooltip={showCustomTooltip} />);
  }
  if (log.error_code) {
    pushMeta(
      "error-code",
      <span className="font-medium text-amber-700 dark:text-amber-300">
        {getErrorCodeLabel(log.error_code)}
      </span>
    );
  }
  for (const tag of auditMeta.tags) {
    pushMeta(
      `tag-${tag.label}`,
      <span className={cn("font-medium", tag.className)} title={tag.title}>
        {tag.label}
      </span>
    );
  }

  const routeHasFailover =
    (routeMeta.hasRoute && (routeMeta.transitionCount ?? 0) > 0) || log.has_failover;
  const routeHasRetryOrSkip =
    routeMeta.hasRoute && ((routeMeta.retryCount ?? 0) > 0 || (routeMeta.skippedCount ?? 0) > 0);
  const routeToneClass = routeHasFailover
    ? "border-b border-dotted border-amber-500/55 pb-[0.5px] font-medium text-amber-700 dark:text-amber-300"
    : routeHasRetryOrSkip
      ? "border-b border-dotted border-line-strong pb-[0.5px] font-medium text-foreground/85"
      : "text-muted-foreground";

  const modelSuffix = (
    <>
      <InternalSourceBadge source={log.internal_source} />
      {!compactMode && isPriorityServiceTier ? (
        <FastModeBadge showCustomTooltip={showCustomTooltip} />
      ) : null}
      {isFree ? <FreeBadge /> : null}
    </>
  );

  return (
    <div>
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => onToggleExpand(log.id)}
        onDoubleClick={() => {
          if (log.id > 0) {
            onSelectLogId(log.id);
          }
        }}
        className={cn(
          "block w-full border-b border-line-subtle text-left transition-colors duration-100 group",
          isExpanded || isSelected
            ? "border-l-2 border-l-primary bg-surface-inset/50"
            : auditMeta.muted
              ? "opacity-75 hover:bg-state-hover/60 hover:opacity-100"
              : "hover:bg-state-hover/60"
        )}
      >
      {compactMode ? (
        <div className="flex items-center gap-3 px-4 py-2 sm:px-[22px]">
          <div className="w-[90px] shrink-0">
            <LogStatusInline
              text={statusBadge.text}
              tone={statusBadge.tone}
              dotClass={statusBadge.dotClass}
              title={statusBadge.title}
            />
          </div>

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
            <LogModelLine
              cliKey={log.cli_key}
              cliLabel={cliLabel}
              modelText={modelText}
              modelTitle={modelTitle}
              isSevereRouteMismatch={isSevereRouteMismatch}
              isExpectedAutoReviewRoute={modelDisplayMeta.isExpectedAutoReviewRoute}
              muted={auditMeta.muted}
              suffix={modelSuffix}
            />
            <LogDotMetaList items={metaItems} />
          </div>

          <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
            <span
              className="max-w-[140px] truncate font-medium text-foreground/85"
              title={providerTitle}
            >
              {providerText}
            </span>
            {log.session_reuse ? <SessionReuseBadge showCustomTooltip={showCustomTooltip} /> : null}
            <span className="w-12 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
              {formatUnixSeconds(log.created_at)}
            </span>
          </div>
        </div>
      ) : (
        <div className="aio-log-grid py-2.5">
          {/* Col 1: Status */}
          <div className="min-w-0">
            <LogStatusInline
              text={statusBadge.text}
              tone={statusBadge.tone}
              dotClass={statusBadge.dotClass}
              title={statusBadge.title}
            />
          </div>

          {/* Col 2: CLI / Model + Diagnostics & Telemetry */}
          <div className="flex min-w-0 flex-col gap-0.5">
            <LogModelLine
              cliKey={log.cli_key}
              cliLabel={cliLabel}
              modelText={modelText}
              modelTitle={modelTitle}
              isSevereRouteMismatch={isSevereRouteMismatch}
              isExpectedAutoReviewRoute={modelDisplayMeta.isExpectedAutoReviewRoute}
              muted={auditMeta.muted}
              suffix={modelSuffix}
            />
            <LogDotMetaList items={metaItems} />
            {richMetricsRow && (richMetrics || pauseText) ? (
              <div
                className="truncate font-mono text-[10.5px] leading-4 text-muted-foreground"
                title={[richMetrics, pauseText].filter(Boolean).join(" · ")}
              >
                {richMetrics}
                {pauseText ? (
                  <>
                    {richMetrics ? " · " : null}
                    <span className="font-medium text-amber-700 dark:text-amber-300">
                      {pauseText}
                    </span>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Col 3: Provider / Route */}
          <div className="flex min-w-0 flex-col gap-0.5" title={providerTitle}>
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span
                className={cn(
                  "truncate text-xs font-medium",
                  auditMeta.muted ? "text-muted-foreground" : "text-foreground"
                )}
              >
                {providerText}
              </span>
              {showCostMultiplier && !isFree ? (
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {costMultiplierText}
                </span>
              ) : null}
            </div>
            {routeMeta.hasRoute && routeMeta.tooltipText ? (
              showCustomTooltip ? (
                <Tooltip
                  content={routeMeta.tooltipContent}
                  className="w-fit max-w-full"
                  contentClassName="max-h-[min(32rem,var(--radix-tooltip-content-available-height,calc(100vh-1.5rem)))] w-[min(35rem,calc(100vw-1.5rem))] max-w-none overflow-y-auto overscroll-contain break-words p-3"
                  placement="top"
                  surface="panel"
                  interactive
                  collisionPadding={12}
                >
                  <span
                    className={cn(
                      "block w-fit max-w-full cursor-help truncate whitespace-nowrap font-mono text-[11px] tabular-nums hover:text-foreground",
                      routeToneClass
                    )}
                    aria-label={routeMeta.summary}
                  >
                    {routeMeta.label}
                  </span>
                </Tooltip>
              ) : (
                <span
                  className={cn(
                    "block w-fit max-w-full cursor-help truncate whitespace-nowrap font-mono text-[11px] tabular-nums",
                    routeToneClass
                  )}
                  aria-label={routeMeta.summary}
                  title={`${routeMeta.summary}；${routeMeta.tooltipText}`}
                >
                  {routeMeta.label}
                </span>
              )
            ) : null}
          </div>

          {/* Col 4: Input / Output */}
          <div className="flex min-w-0 flex-col gap-0.5 font-mono tabular-nums">
            <LogKvMetric
              srLabel="未缓存输入"
              visibleLabel="入"
              value={effectiveInputTokens != null ? formatInteger(effectiveInputTokens) : "—"}
              title="Input Tokens"
              zeroOrEmpty={effectiveInputTokens == null || effectiveInputTokens === 0}
            />
            <LogKvMetric
              srLabel="输出"
              visibleLabel="出"
              value={log.output_tokens != null ? formatInteger(log.output_tokens) : "—"}
              title="Output Tokens"
              sub
              zeroOrEmpty={log.output_tokens == null || log.output_tokens === 0}
            />
          </div>

          {/* Col 5: Cache Read / Write */}
          <div className="flex min-w-0 flex-col gap-0.5 font-mono tabular-nums">
            <LogKvMetric
              srLabel="缓存读取"
              visibleLabel="读"
              value={
                log.cache_read_input_tokens != null
                  ? formatInteger(log.cache_read_input_tokens)
                  : "—"
              }
              title="Cache Read"
              zeroOrEmpty={
                log.cache_read_input_tokens == null || log.cache_read_input_tokens === 0
              }
            />
            <LogKvMetric
              srLabel="缓存写入"
              visibleLabel="写"
              value={cacheWrite ? formatInteger(cacheWrite.tokens) : "—"}
              suffix={
                cacheWrite?.ttl && cacheWrite.tokens > 0 ? (
                  <span className="font-mono text-[10px] text-muted-foreground/75">
                    ({cacheWrite.ttl})
                  </span>
                ) : undefined
              }
              title="Cache Write"
              sub
              zeroOrEmpty={!cacheWrite || cacheWrite.tokens === 0}
            />
          </div>

          {/* Col 6: TTFB / Duration */}
          <div className="flex min-w-0 flex-col gap-0.5 font-mono tabular-nums">
            <LogMetricTooltip custom={showCustomTooltip} text={timingTooltip || "TTFB"}>
              <div className="flex min-w-0 items-baseline justify-between gap-1.5 whitespace-nowrap">
                <span className="shrink-0 font-sans text-[10px] text-muted-foreground/80 select-none">
                  首字
                </span>
                <span className="inline-flex min-w-0 items-baseline justify-end gap-1">
                  <span
                    className={cn(
                      "font-mono text-xs tabular-nums",
                      ttfbMs == null ? "text-muted-foreground" : "text-foreground"
                    )}
                  >
                    {ttfbMs != null ? formatDurationMs(ttfbMs) : "—"}
                  </span>
                  {!uploadUnmeasured && uploadMs != null && uploadMs >= 200 ? (
                    <span className="truncate font-sans text-[10px] text-muted-foreground">
                      (传 {formatDurationMsShort(uploadMs)})
                    </span>
                  ) : null}
                </span>
              </div>
            </LogMetricTooltip>
            <LogMetricTooltip custom={showCustomTooltip} text={timingTooltip || "Duration"}>
              <div className="flex min-w-0 items-baseline justify-between gap-1.5 whitespace-nowrap">
                <span className="shrink-0 font-sans text-[10px] text-muted-foreground/80 select-none">
                  耗时
                </span>
                <span className="font-mono text-[11px] tabular-nums text-secondary-foreground">
                  {formatDurationMs(log.duration_ms)}
                </span>
              </div>
            </LogMetricTooltip>
          </div>

          {/* Col 7: Cost / Rate */}
          <div className="flex min-w-0 flex-col gap-0.5 text-right font-mono tabular-nums">
            <div
              className="flex items-baseline justify-end whitespace-nowrap"
              title={costUsdText === "—" ? undefined : costUsdText}
            >
              <span className="sr-only">花费</span>
              <span
                className={cn(
                  "text-xs",
                  costUsdText === "—"
                    ? "text-muted-foreground"
                    : "font-semibold text-foreground"
                )}
              >
                {costUsdText}
              </span>
            </div>
            <LogMetricTooltip custom={showCustomTooltip} text={rateTooltip}>
              <div className="flex items-baseline justify-end whitespace-nowrap">
                <span className="sr-only">速率</span>
                {endToEndRate != null ? (
                  <span className="text-[11px] text-muted-foreground">
                    {formatTokensPerSecondShort(endToEndRate, outputTokensPerSecond == null)}
                  </span>
                ) : (
                  <span className="text-[11px] text-muted-foreground/60">—</span>
                )}
              </div>
            </LogMetricTooltip>
          </div>

          {/* Col 8: Time */}
          <span className="whitespace-nowrap text-right font-mono text-[11px] tabular-nums text-muted-foreground">
            {formatUnixSeconds(log.created_at)}
          </span>
        </div>
      )}
      </button>
      {isExpanded ? (
        <RequestLogInlineDetail
          log={log}
          onOpenDetailDialog={(id) => onSelectLogId(id > 0 ? id : null)}
          onCollapse={() => onToggleExpand(log.id)}
        />
      ) : null}
    </div>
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
  header?: boolean;
  customTooltip: boolean;
  summaryText: boolean;
  openLogsPageButton: boolean;
  refreshButton: boolean;
  compactModeToggle: boolean;
  internalProbeToggle?: boolean;
  quickFilters?: boolean;
};

const DEFAULT_HOME_REQUEST_LOGS_DISPLAY_OPTIONS: HomeRequestLogsDisplayOptions = {
  header: true,
  customTooltip: false,
  summaryText: true,
  openLogsPageButton: true,
  refreshButton: true,
  compactModeToggle: true,
  internalProbeToggle: false,
  quickFilters: false,
};

type HomeLogQuickFilter = "all" | "failoverOrRetry" | "modelRouteAnomaly";

const HOME_LOG_QUICK_FILTER_ITEMS: Array<TabListItem<HomeLogQuickFilter>> = [
  { key: "all", label: "全部" },
  { key: "failoverOrRetry", label: "切换 / 重试" },
  { key: "modelRouteAnomaly", label: "模型路由异常" },
];

function matchesRequestLogQuickFilter(
  log: RequestLogSummary,
  filter: HomeLogQuickFilter
): boolean {
  if (filter === "all") return true;
  if (filter === "failoverOrRetry") {
    if (log.attempt_count > 1) return true;
    const routeMeta = buildRequestRouteMeta({
      route: log.route,
      status: log.status,
      hasFailover: log.attempt_count > 1,
      attemptCount: log.attempt_count,
    });
    return (
      routeMeta.hasRoute &&
      ((routeMeta.transitionCount ?? 0) > 0 ||
        (routeMeta.retryCount ?? 0) > 0 ||
        (routeMeta.skippedCount ?? 0) > 0)
    );
  }
  return resolveRequestLogModelDisplayMeta(
    log.cli_key,
    log.requested_model,
    log.special_settings_json,
    null,
    log.final_provider_id
  ).isSevereRouteMismatch;
}

function matchesRealtimeCardQuickFilter(
  card: ProjectedRealtimeCard,
  filter: HomeLogQuickFilter
): boolean {
  if (filter === "all") return true;
  if (filter === "failoverOrRetry") {
    return (
      card.trace.attempts.length > 1 ||
      (card.activeRequest?.current_attempt?.attempt_index ?? 0) > 1
    );
  }
  let latestAttempt: (typeof card.trace.attempts)[number] | undefined;
  let successfulAttempt: (typeof card.trace.attempts)[number] | undefined;
  for (const attempt of card.trace.attempts ?? []) {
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
  return resolveRequestLogModelDisplayMeta(
    card.trace.cli_key,
    card.trace.requested_model ?? card.activeRequest?.requested_model ?? null,
    card.trace.special_settings_json ?? card.activeRequest?.special_settings_json ?? null,
    card.trace.claude_model_mapping ?? null,
    routeProviderId
  ).isSevereRouteMismatch;
}

const CURRENT_CONCURRENCY_DESCRIPTION = "按活跃模型推理请求统计；同一会话与子代理的每个请求均计 1";
const REQUEST_LOGS_TOP_THRESHOLD_PX = 4;

export type RequestLogsScrollMetrics = { scrollTop: number; maxScrollTop: number };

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
  showInternalProbes?: boolean;
  onShowInternalProbesChange?: (next: boolean) => void;
  pendingNewRequestCount?: number;
  onRequestLogsTopChange?: (atTop: boolean) => void;
  onRequestLogsScrollMetrics?: (metrics: RequestLogsScrollMetrics) => void;
  onShowNewRequestLogs?: () => void;
  presentationResetKey?: number;
  activityClockNowMs?: number;
  headerRightSlotRef?: Ref<HTMLDivElement>;
  overlaySlotRef?: Ref<HTMLDivElement>;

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
  showInternalProbes,
  onShowInternalProbesChange,
  pendingNewRequestCount = 0,
  onRequestLogsTopChange,
  onRequestLogsScrollMetrics,
  onShowNewRequestLogs,
  presentationResetKey = 0,
  activityClockNowMs,
  headerRightSlotRef,
  overlaySlotRef,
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
  const [storedShowInternalProbes, setStoredShowInternalProbes] = useShowInternalProbeLogs();
  const effectiveShowInternalProbes = showInternalProbes ?? storedShowInternalProbes;
  const handleShowInternalProbesChange = onShowInternalProbesChange ?? setStoredShowInternalProbes;
  const [quickFilter, setQuickFilter] = useState<HomeLogQuickFilter>("all");
  const effectiveQuickFilter: HomeLogQuickFilter = resolvedDisplayOptions.quickFilters
    ? quickFilter
    : "all";
  const effectiveCompactMode = compactModeOverride ?? compactMode;
  const previewTraces = useMemo(
    () => (devPreviewEnabled && traces.length === 0 ? buildPreviewTraces() : []),
    [devPreviewEnabled, traces.length]
  );
  const previewRequestLogs = useMemo(
    () => (devPreviewEnabled && requestLogs.length === 0 ? buildPreviewRequestLogs() : []),
    [devPreviewEnabled, requestLogs.length]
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
        internal_source: trace.internal_source ?? null,
        created_at_ms: trace.first_seen_ms,
        last_activity_ms: trace.last_seen_ms,
        current_attempt: null,
        live_phase: null,
        upload_sent_bytes: null,
        upload_total_bytes: null,
        stream_chunks: null,
        stream_received_bytes: null,
        live_output_tokens: null,
      })),
    [previewTraces]
  );
  const displayedTraces = useMemo(() => {
    const base = traces.length > 0 ? traces : previewTraces;
    return effectiveShowInternalProbes
      ? base
      : base.filter((trace) => !isInternalProbeSource(trace.internal_source));
  }, [effectiveShowInternalProbes, previewTraces, traces]);
  const displayedRequestLogs = useMemo(() => {
    const base = requestLogs.length > 0 ? requestLogs : previewRequestLogs;
    return effectiveShowInternalProbes
      ? base
      : base.filter((log) => !isInternalProbeSource(log.internal_source));
  }, [effectiveShowInternalProbes, previewRequestLogs, requestLogs]);
  const displayedActiveRequests = useMemo(() => {
    const base = activeRequests.length > 0 ? activeRequests : previewActiveRequests;
    return effectiveShowInternalProbes
      ? base
      : base.filter((request) => !isInternalProbeSource(request.internal_source));
  }, [activeRequests, effectiveShowInternalProbes, previewActiveRequests]);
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
  const filteredRealtimeCards = useMemo(
    () =>
      effectiveQuickFilter === "all"
        ? activityProjection.realtimeCards
        : activityProjection.realtimeCards.filter((card) =>
            matchesRealtimeCardQuickFilter(card, effectiveQuickFilter)
          ),
    [activityProjection.realtimeCards, effectiveQuickFilter]
  );
  const filteredRequestRows = useMemo(
    () =>
      effectiveQuickFilter === "all"
        ? activityProjection.requestRows
        : activityProjection.requestRows.filter((row) =>
            matchesRequestLogQuickFilter(row.log, effectiveQuickFilter)
          ),
    [activityProjection.requestRows, effectiveQuickFilter]
  );
  const effectiveEmptyStateTitle =
    effectiveQuickFilter === "failoverOrRetry"
      ? "当前没有切换或重试记录"
      : effectiveQuickFilter === "modelRouteAnomaly"
        ? "当前没有模型路由异常记录"
        : emptyStateTitle;
  const summaryText =
    summaryTextOverride ??
    (requestLogsAvailable === false
      ? "数据不可用"
      : activityProjection.summaryCount === 0 && requestLogsLoading
        ? "加载中…"
        : requestLogsLoading || requestLogsRefreshing
          ? `更新中… · 共 ${activityProjection.summaryCount} 条`
          : `共 ${activityProjection.summaryCount} 条`);

  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const { savedWidths, saveWidths, resetWidths } = useRequestLogColumnWidths();
  const [draftWidths, setDraftWidths] = useState<RequestLogColumnWidths | null>(null);
  const [activeDividerIndex, setActiveDividerIndex] = useState<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const syncWidth = () => {
      const nextWidth = Math.round(element.getBoundingClientRect().width || element.clientWidth || 0);
      setContainerWidth((current) => (current === nextWidth ? current : nextWidth));
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const effectiveWidths = useMemo(
    () =>
      draftWidths ??
      resolveEffectiveRequestLogColumnWidths(savedWidths, containerWidth),
    [containerWidth, draftWidths, savedWidths]
  );

  const gridContainerStyle = useMemo<CSSProperties | undefined>(() => {
    if (!effectiveWidths) return undefined;
    return {
      "--aio-log-grid-columns": formatRequestLogGridTemplate(effectiveWidths),
    } as CSSProperties;
  }, [effectiveWidths]);

  const handleResizePointerDown = useCallback(
    (dividerIndex: number, event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      dragCleanupRef.current?.();
      const measuredWidth = Math.round(
        containerRef.current?.getBoundingClientRect().width ||
          containerRef.current?.clientWidth ||
          containerWidth
      );
      const startWidths =
        resolveEffectiveRequestLogColumnWidths(savedWidths, measuredWidth) ??
        getDefaultRequestLogColumnWidths(measuredWidth);
      const startX = event.clientX;
      const pointerId = event.pointerId;
      const handleElement = event.currentTarget;
      let latestWidths = startWidths;
      let moved = false;

      setActiveDividerIndex(dividerIndex);
      if (typeof pointerId === "number") {
        try {
          handleElement.setPointerCapture?.(pointerId);
        } catch {
          // Ignore capture failures in synthetic or unsupported environments.
        }
      }

      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      function finish(commit: boolean) {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        if (typeof pointerId === "number") {
          try {
            if (handleElement.hasPointerCapture?.(pointerId)) {
              handleElement.releasePointerCapture?.(pointerId);
            }
          } catch {
            // Ignore release failures when element unmounted.
          }
        }
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        dragCleanupRef.current = null;
        setActiveDividerIndex(null);
        setDraftWidths(null);
        if (commit && moved) {
          saveWidths(latestWidths);
        }
      }

      function onPointerMove(moveEvent: PointerEvent) {
        if (moveEvent.pointerId !== pointerId) return;
        const deltaX = moveEvent.clientX - startX;
        if (!Number.isFinite(deltaX) || (deltaX === 0 && !moved)) return;
        moved = true;
        latestWidths = resizeRequestLogColumns(startWidths, dividerIndex, deltaX, measuredWidth);
        setDraftWidths(latestWidths);
      }

      function onPointerUp(upEvent: PointerEvent) {
        if (upEvent.pointerId !== pointerId) return;
        finish(true);
      }

      function onPointerCancel(cancelEvent: PointerEvent) {
        if (cancelEvent.pointerId !== pointerId) return;
        finish(false);
      }

      dragCleanupRef.current = () => finish(false);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
    },
    [containerWidth, saveWidths, savedWidths]
  );

  const handleResizeKeyDown = useCallback(
    (dividerIndex: number, event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Home") {
        event.preventDefault();
        resetWidths();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const step = event.shiftKey ? 24 : 8;
      const deltaX = event.key === "ArrowRight" ? step : -step;
      const measuredWidth = Math.round(
        containerRef.current?.getBoundingClientRect().width ||
          containerRef.current?.clientWidth ||
          containerWidth
      );
      const baseWidths =
        resolveEffectiveRequestLogColumnWidths(savedWidths, measuredWidth) ??
        getDefaultRequestLogColumnWidths(measuredWidth);
      saveWidths(resizeRequestLogColumns(baseWidths, dividerIndex, deltaX, measuredWidth));
    },
    [containerWidth, resetWidths, saveWidths, savedWidths]
  );

  return (
    <div
      ref={containerRef}
      style={gridContainerStyle}
      className="aio-log-container flex h-full min-h-0 flex-1 flex-col bg-background"
    >
      {resolvedDisplayOptions.header !== false ? (
        <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line-subtle bg-surface-inset/50 px-5 sm:px-[22px]">
          <div className="flex flex-wrap items-center gap-4">
            <div className="py-1.5 text-[12.5px] font-semibold tracking-[-0.015em] text-foreground">
              {title ?? "最近代理记录"}
            </div>
            {resolvedDisplayOptions.quickFilters ? (
              <TabList
                ariaLabel="代理记录快捷筛选"
                items={HOME_LOG_QUICK_FILTER_ITEMS}
                value={effectiveQuickFilter}
                onChange={setQuickFilter}
                variant="underline"
                size="sm"
                className="border-b-0"
                buttonClassName="py-2 text-[11.5px]"
              />
            ) : null}
            {showCurrentConcurrency ? (
              <div
                className="inline-flex items-baseline gap-1 text-xs text-muted-foreground"
                aria-label={`当前并发 ${currentConcurrency ?? "不可用"}`}
                aria-describedby={currentConcurrencyDescriptionId}
                title={CURRENT_CONCURRENCY_DESCRIPTION}
              >
                <span>当前并发</span>
                <span className="font-mono font-semibold tabular-nums text-primary">
                  {currentConcurrency ?? "--"}
                </span>
                <span id={currentConcurrencyDescriptionId} className="sr-only">
                  {CURRENT_CONCURRENCY_DESCRIPTION}
                </span>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 py-1">
            {headerRightSlotRef ? (
              <div ref={headerRightSlotRef} className="flex items-center" />
            ) : null}
            {resolvedDisplayOptions.summaryText ? (
              <div className="font-mono text-xs tabular-nums text-muted-foreground">
                {summaryText}
              </div>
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
            {resolvedDisplayOptions.internalProbeToggle ? (
              <div className="flex items-center gap-1.5 pl-1">
                <span className="whitespace-nowrap text-xs text-muted-foreground">
                  显示探测与测试
                </span>
                <Switch
                  checked={effectiveShowInternalProbes}
                  onCheckedChange={handleShowInternalProbesChange}
                  size="sm"
                  aria-label="显示探测与测试"
                />
              </div>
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
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {overlaySlotRef ? (
          <div
            ref={overlaySlotRef}
            className="pointer-events-none absolute inset-0 z-20 flex flex-col items-stretch overflow-hidden"
          />
        ) : null}
        <RequestLogsList
          richMetricsRow={richMetricsRow}
          realtimeCards={filteredRealtimeCards}
          formatUnixSeconds={formatUnixSecondsStable}
          showCustomTooltip={resolvedDisplayOptions.customTooltip}
          compactMode={effectiveCompactMode}
          activityClockNowMs={activityClockNowMs}
          requestLogsAvailable={requestLogsAvailable}
          requestRows={filteredRequestRows}
          requestLogsLoading={requestLogsLoading}
          emptyStateTitle={effectiveEmptyStateTitle}
          pendingNewRequestCount={pendingNewRequestCount}
          onRequestLogsTopChange={onRequestLogsTopChange}
          onRequestLogsScrollMetrics={onRequestLogsScrollMetrics}
          onShowNewRequestLogs={onShowNewRequestLogs}
          presentationResetKey={presentationResetKey}
          selectedLogId={selectedLogId}
          onSelectLogId={onSelectLogId}
          activeDividerIndex={activeDividerIndex}
          onResizePointerDown={handleResizePointerDown}
          onResizeKeyDown={handleResizeKeyDown}
          onResetColumnWidths={resetWidths}
        />
      </div>
    </div>
  );
}

// Inner list component that conditionally applies virtualization
type RequestLogsListProps = {
  richMetricsRow: boolean;
  realtimeCards: ProjectedRealtimeCard[];
  formatUnixSeconds: (ts: number) => string;
  showCustomTooltip: boolean;
  compactMode: boolean;
  activityClockNowMs?: number;
  requestLogsAvailable: boolean | null;
  requestRows: ProjectedRequestLogRow[];
  requestLogsLoading: boolean;
  emptyStateTitle: string;
  pendingNewRequestCount: number;
  onRequestLogsTopChange?: (atTop: boolean) => void;
  onRequestLogsScrollMetrics?: (metrics: RequestLogsScrollMetrics) => void;
  onShowNewRequestLogs?: () => void;
  presentationResetKey: number;
  selectedLogId: number | null;
  onSelectLogId: (id: number | null) => void;
  activeDividerIndex: number | null;
  onResizePointerDown: (dividerIndex: number, event: ReactPointerEvent<HTMLDivElement>) => void;
  onResizeKeyDown: (dividerIndex: number, event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onResetColumnWidths: () => void;
};

const RequestLogsList = memo(function RequestLogsList({
  richMetricsRow,
  realtimeCards,
  formatUnixSeconds,
  showCustomTooltip,
  compactMode,
  activityClockNowMs,
  requestLogsAvailable,
  requestRows,
  requestLogsLoading,
  emptyStateTitle,
  pendingNewRequestCount,
  onRequestLogsTopChange,
  onRequestLogsScrollMetrics,
  onShowNewRequestLogs,
  presentationResetKey,
  selectedLogId,
  onSelectLogId,
  activeDividerIndex,
  onResizePointerDown,
  onResizeKeyDown,
  onResetColumnWidths,
}: RequestLogsListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const lastAtTopRef = useRef<boolean | null>(null);
  const toggleExpandLogId = useCallback((id: number) => {
    setExpandedLogId((prev) => (prev === id ? null : id));
  }, []);
  const onRequestLogsTopChangeRef = useRef(onRequestLogsTopChange);
  onRequestLogsTopChangeRef.current = onRequestLogsTopChange;
  const onRequestLogsScrollMetricsRef = useRef(onRequestLogsScrollMetrics);
  onRequestLogsScrollMetricsRef.current = onRequestLogsScrollMetrics;
  const hasRealtimeCards = realtimeCards.length > 0;
  const useVirtual = requestRows.length >= VIRTUALIZATION_THRESHOLD;

  const notifyAtTop = useCallback((atTop: boolean) => {
    if (lastAtTopRef.current === atTop) return;
    lastAtTopRef.current = atTop;
    onRequestLogsTopChangeRef.current?.(atTop);
  }, []);
  const reportScrollPosition = useCallback(() => {
    const scrollElement = scrollRef.current;
    const scrollTop = scrollElement?.scrollTop ?? 0;
    notifyAtTop(Math.max(0, scrollTop) <= REQUEST_LOGS_TOP_THRESHOLD_PX);
    if (scrollElement) {
      onRequestLogsScrollMetricsRef.current?.({
        scrollTop,
        maxScrollTop: Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight),
      });
    }
  }, [notifyAtTop]);
  const showNewRequestLogs = useCallback(() => {
    const scrollElement = scrollRef.current;
    if (scrollElement) {
      scrollElement.scrollTop = 0;
      reportScrollPosition();
    } else {
      notifyAtTop(true);
    }
    onShowNewRequestLogs?.();
  }, [notifyAtTop, onShowNewRequestLogs, reportScrollPosition]);

  useLayoutEffect(() => {
    reportScrollPosition();
  }, [reportScrollPosition]);

  useLayoutEffect(() => {
    setExpandedLogId(null);
    const scrollElement = scrollRef.current;
    if (!scrollElement) return;
    scrollElement.scrollTop = 0;
    reportScrollPosition();
  }, [presentationResetKey, reportScrollPosition]);

  const virtualizer = useVirtualizer({
    count: requestRows.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => requestRows[index]?.log.id ?? index,
    estimateSize: () =>
      compactMode ? ESTIMATED_COMPACT_LOG_CARD_HEIGHT : ESTIMATED_LOG_CARD_HEIGHT,
    overscan: 8,
    enabled: useVirtual,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const showColumnHeader = !compactMode && (hasRealtimeCards || requestRows.length > 0);

  // Non-virtualized fallback for small lists
  const plainList = !useVirtual && requestRows.length > 0 && (
    <>
      {requestRows.map((row) => {
        const { log } = row;
        return (
          <RequestLogCard
            richMetricsRow={richMetricsRow}
            compactMode={compactMode}
            key={log.id}
            log={log}
            activityState={row.activityState}
            isSelected={selectedLogId === log.id}
            isExpanded={expandedLogId === log.id}
            showCustomTooltip={showCustomTooltip}
            onToggleExpand={toggleExpandLogId}
            onSelectLogId={onSelectLogId}
            formatUnixSeconds={formatUnixSeconds}
          />
        );
      })}
    </>
  );

  return (
    <>
      {showColumnHeader ? (
        <div className="aio-log-grid h-7 shrink-0 border-b border-line-subtle bg-background font-mono text-[10.5px] whitespace-nowrap text-muted-foreground select-none">
          {REQUEST_LOG_COLUMNS.map((col, colIndex) => {
            const nextCol = REQUEST_LOG_COLUMNS[colIndex + 1];
            const isActive = activeDividerIndex === colIndex;
            return (
              <div
                key={col.key}
                className={cn(
                  "relative flex h-full min-w-0 items-center",
                  col.align === "right" && "justify-end"
                )}
              >
                <span className="truncate">{col.label}</span>
                {nextCol ? (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`调整「${col.label}」与「${nextCol.label}」列宽`}
                    tabIndex={0}
                    title="拖动调整列宽，双击恢复默认"
                    data-testid={`log-col-resize-${col.key}`}
                    onPointerDown={(event) => onResizePointerDown(colIndex, event)}
                    onDoubleClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onResetColumnWidths();
                    }}
                    onKeyDown={(event) => onResizeKeyDown(colIndex, event)}
                    className="aio-log-resize-handle group/resize absolute top-0 bottom-0 z-10 flex w-3 cursor-col-resize touch-none items-center justify-center focus-visible:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "block rounded-full transition-all duration-100",
                        isActive
                          ? "h-full w-[2px] bg-primary"
                          : "h-3 w-px bg-line-subtle/80 group-hover/resize:h-4 group-hover/resize:w-[2px] group-hover/resize:bg-primary/80 group-focus-visible/resize:h-4 group-focus-visible/resize:w-[2px] group-focus-visible/resize:bg-primary"
                      )}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      <div
        ref={scrollRef}
        data-testid="request-logs-scroll-container"
        className="scrollbar-overlay relative flex-1 overflow-auto"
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
              return (
                <div key={vLog.id} data-index={virtualRow.index} ref={virtualizer.measureElement}>
                  <RequestLogCard
                    richMetricsRow={richMetricsRow}
                    compactMode={compactMode}
                    log={vLog}
                    activityState={vRow.activityState}
                    isSelected={selectedLogId === vLog.id}
                    isExpanded={expandedLogId === vLog.id}
                    showCustomTooltip={showCustomTooltip}
                    onToggleExpand={toggleExpandLogId}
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
    </>
  );
});
