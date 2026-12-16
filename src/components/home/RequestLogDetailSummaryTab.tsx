import type { RequestLogDetail } from "../../services/gateway/requestLogs";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { copyText } from "../../services/clipboard";
import { isSensitiveDiagnosticKey } from "../../services/diagnosticRedaction";
import type { RequestLogErrorObservation } from "./requestLogErrorDetails";
import { cn } from "../../utils/cn";
import {
  computeEstimatedOutputTokensPerSecond,
  computeOutputTokensPerSecond,
  formatBytes,
  formatDurationMs,
  formatPercent,
  formatTokensPerSecond,
  formatUsd,
  sanitizeTtfbMs,
} from "../../utils/formatters";
import { RequestLogErrorObservationCard } from "./RequestLogErrorObservationCard";
import {
  formatCodexReasoningEffortSource,
  resolveRequestReasoningEffort,
} from "../../services/gateway/requestLogSpecialSettings";
import {
  buildRequestLogAuditMeta,
  computeStatusBadge,
  resolveCacheCreationDisplay,
  resolveRequestLogModelDisplayMeta,
  resolveRequestLogUsageReasoningTokens,
} from "./requestLogPresentation";
import { FastModeBadge, LogStatusInline } from "./LogBadges";
import { hasPriorityServiceTierSpecialSetting } from "./requestLogSpecialSettings";
import {
  buildRequestTelemetryPresentation,
  formatHttpVersionLabel,
  formatProxySummary,
  formatStopReasonLabel,
  isTruncatedStopReason,
  STREAM_PAUSE_THRESHOLD_MS,
} from "./requestTelemetryPresentation";

const WATERFALL_COLORS = {
  prepare: "bg-muted-foreground/45",
  failover: "bg-amber-500",
  connect: "bg-muted-foreground/65",
  upload: "bg-amber-400/80",
  headers: "bg-sky-500/75",
  uploadAndHeaders: "bg-sky-500/75",
  firstByte: "bg-primary",
  firstOutput: "bg-sky-400",
  decode: "bg-emerald-600 dark:bg-emerald-400",
  finish: "bg-muted-foreground/50",
};

export type RequestLogDetailSummaryTabProps = {
  selectedLog: RequestLogDetail;
  errorObservation: RequestLogErrorObservation | null;
  statusBadge: ReturnType<typeof computeStatusBadge> | null;
  hasTokens: boolean;
  displayDurationMs: number;
  isInProgress: boolean;
  attemptCount: number;
};

export function RequestLogDetailSummaryTab({
  selectedLog,
  errorObservation,
  statusBadge,
  hasTokens,
  displayDurationMs,
  isInProgress: _isInProgress,
  attemptCount: _attemptCount,
}: RequestLogDetailSummaryTabProps) {
  const auditMeta = buildRequestLogAuditMeta(selectedLog);
  const { telemetry, cacheHitRate, payload, waterfall, uploadText, decodeRate } =
    buildRequestTelemetryPresentation(selectedLog);
  const network = telemetry?.network;
  const responseSemantics = telemetry?.response;
  const usageReasoningTokens = responseSemantics?.reasoning_tokens ??
    resolveRequestLogUsageReasoningTokens(selectedLog.usage_json);
  const reasoningEffort = resolveRequestReasoningEffort(
    selectedLog.cli_key,
    selectedLog.requested_model,
    selectedLog.special_settings_json
  );
  const modelDisplayMeta = resolveRequestLogModelDisplayMeta(
    selectedLog.cli_key,
    selectedLog.requested_model,
    selectedLog.special_settings_json,
    null,
    selectedLog.final_provider_id
  );
  const showKeyMetrics =
    hasTokens ||
    reasoningEffort != null ||
    responseSemantics?.reasoning_tokens != null ||
    modelDisplayMeta.isRouteMismatch;
  const isPriorityServiceTier =
    selectedLog.cli_key === "codex" &&
    hasPriorityServiceTierSpecialSetting(selectedLog.special_settings_json);
  const hasSuccessfulTerminalResult =
    selectedLog.status != null &&
    selectedLog.status >= 200 &&
    selectedLog.status < 300 &&
    !selectedLog.error_code;
  const ttfbMs = sanitizeTtfbMs(selectedLog.ttfb_ms, displayDurationMs);
  const cacheCreation = resolveCacheCreationDisplay(selectedLog);
  const { segments, totalMs, points } = waterfall;
  const timingMetrics = [
    ["网关准备", points.prepareMs == null ? null : formatDurationMs(points.prepareMs)],
    ["切换损耗", points.failoverMs == null ? null : formatDurationMs(points.failoverMs)],
    ["建连等待", points.connectMs == null ? null : formatDurationMs(points.connectMs)],
    ["上传耗时", uploadText],
    ["收到响应头", points.headersMs == null ? null : formatDurationMs(points.headersMs)],
    ["首包 TTFB", points.firstByteMs == null ? null : formatDurationMs(points.firstByteMs)],
    ["真首字 TTFT", points.firstOutputMs == null ? null : formatDurationMs(points.firstOutputMs)],
    ["纯吐字耗时", points.decodeMs == null ? null : formatDurationMs(points.decodeMs)],
    ["纯吐字速率", decodeRate == null ? null : formatTokensPerSecond(decodeRate)],
  ] as const;
  const wire = payload?.request_wire_bytes;
  const decoded = payload?.request_decoded_bytes;
  const response = payload?.response_bytes;
  const imageBytes = payload?.image_bytes;
  const payloadMetrics = [
    ["上游请求体积", wire == null ? null : formatBytes(wire)],
    ["上游请求编码", payload?.request_encoding],
    ["入站解码体积", decoded == null ? null : formatBytes(decoded)],
    ["上游响应体积", response == null ? null : formatBytes(response)],
    ["图片与附件", payload?.image_count],
    ["内联附件估算体积", imageBytes == null ? null : formatBytes(imageBytes)],
    ["消息数", payload?.message_count],
    ["工具数", payload?.tool_count],
    ["流式请求", payload?.stream == null ? null : payload.stream ? "是" : "否"],
  ] as const;
  const rate = network?.ratelimit;
  const rateLimit = [
    rate?.requests_remaining == null ? null : `请求 ${rate.requests_remaining}`,
    rate?.tokens_remaining == null ? null : `Token ${rate.tokens_remaining}`,
    rate?.retry_after_secs == null ? null : `${rate.retry_after_secs}s 后可重试`,
    rate?.reset_requests == null ? null : `请求重置 ${rate.reset_requests}`,
    rate?.reset_tokens == null ? null : `Token 重置 ${rate.reset_tokens}`,
  ].filter(Boolean).join(" · ");
  const processingMs = network?.upstream_processing_ms;
  const gap = responseSemantics?.max_chunk_gap_ms;
  const stopReason = responseSemantics?.stop_reason;
  const networkMetrics = [
    ["HTTP 协议", formatHttpVersionLabel(network?.http_version)],
    ["出口代理", formatProxySummary(network?.proxy_mode, network?.proxy_label)],
    ["认证方式", network?.auth_mode],
    ["协议桥接", network?.bridge_type],
    ["上游处理耗时", processingMs == null ? null : formatDurationMs(processingMs)],
    ["TTFB", processingMs == null || ttfbMs == null ? null : formatDurationMs(ttfbMs)],
    ["结束原因", formatStopReasonLabel(stopReason), isTruncatedStopReason(stopReason), stopReason],
    ["模型调用工具", responseSemantics?.tool_call_count],
    ["流分片数", responseSemantics?.chunk_count],
    ["最大分片间隔", gap == null ? null : formatDurationMs(gap),
      gap != null && gap >= STREAM_PAUSE_THRESHOLD_MS],
    ["限流余量", rateLimit || null],
  ] as const;
  const query = new URLSearchParams(selectedLog.query ?? "");
  let queryRedacted = false;
  for (const name of Array.from(query.keys())) {
    if (name.toLowerCase() === "key" || isSensitiveDiagnosticKey(name)) {
      query.set(name, "***");
      queryRedacted = true;
    }
  }
  const displayQuery = queryRedacted ? query.toString() : selectedLog.query;
  const requestTarget = `${selectedLog.method} ${selectedLog.path}${displayQuery ? `?${displayQuery}` : ""}`;

  return (
    <div className="space-y-4">
      {/* Error observation card (request-level) */}
      <RequestLogErrorObservationCard observation={errorObservation} />

      {segments.length > 0 && (
        <section className="border-t border-line-subtle pt-3 first:border-t-0 first:pt-0">
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-xs font-semibold text-foreground">耗时拆解</div>
            {totalMs != null && totalMs > 0 ? (
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {formatDurationMs(totalMs)}
              </span>
            ) : null}
          </div>
          {totalMs != null && totalMs > 0 && (
            <div aria-hidden className="relative mt-2 h-1.5 overflow-hidden rounded-[1px] bg-surface-muted">
              {segments.map((segment) => (
                <span
                  key={segment.id}
                  className={cn("absolute inset-y-0", WATERFALL_COLORS[segment.id])}
                  style={{
                    left: `${(100 * segment.startMs) / totalMs}%`,
                    width: `${(100 * segment.durationMs) / totalMs}%`,
                  }}
                />
              ))}
            </div>
          )}
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-muted-foreground">
            {segments.map((segment) => (
              <li key={segment.id} className="flex items-center gap-1.5" title={`${segment.durationMs} ms`}>
                <span className={cn("size-1.5 rounded-full", WATERFALL_COLORS[segment.id])} />
                {segment.label} {formatDurationMs(segment.durationMs)}
              </li>
            ))}
          </ul>
          <div className="mt-2.5 grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-3">
            {timingMetrics.map(([label, value]) =>
              value == null ? null : <MetricCard key={label} label={label} value={value} />
            )}
          </div>
        </section>
      )}

      <section className="border-t border-line-subtle pt-3 first:border-t-0 first:pt-0">
        <div className="text-xs font-semibold text-foreground">请求与载荷</div>
        <div className="mt-1.5 break-all font-mono text-xs text-foreground">{requestTarget}</div>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
          <CopyRequestId label="Trace ID" value={selectedLog.trace_id} />
          {selectedLog.session_id && <CopyRequestId label="Session ID" value={selectedLog.session_id} />}
        </div>
        {payloadMetrics.some(([, value]) => value != null) && (
          <div className="mt-2.5 grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-3">
            {payloadMetrics.map(([label, value]) =>
              value == null ? null : <MetricCard key={label} label={label} value={value} />
            )}
          </div>
        )}
      </section>

      {(network?.upstream_request_id || network?.cf_ray ||
        networkMetrics.some(([, value]) => value != null)) && (
        <section className="border-t border-line-subtle pt-3 first:border-t-0 first:pt-0">
          <div className="text-xs font-semibold text-foreground">网络与响应语义</div>
          {(network?.upstream_request_id || network?.cf_ray) && (
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {network.upstream_request_id && (
                <CopyRequestId label="上游请求 ID" value={network.upstream_request_id} />
              )}
              {network.cf_ray && <span className="break-all">CF-Ray：{network.cf_ray}</span>}
            </div>
          )}
          {networkMetrics.some(([, value]) => value != null) && (
            <div className="mt-2.5 grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-3">
              {networkMetrics.map(([label, value, warning, title]) => value == null ? null : (
                <MetricCard
                  key={label}
                  label={label}
                  value={value}
                  tone={warning ? "warning" : "default"}
                  title={title}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Audit meta */}
      {auditMeta && auditMeta.tags.length > 0 ? (
        <section className="border-t border-line-subtle pt-3 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="text-xs font-semibold text-foreground">审计语义</div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {auditMeta.tags.map((tag) => (
                <span
                  key={tag.label}
                  className={cn("text-xs font-medium", tag.className)}
                  title={tag.title}
                >
                  {tag.label}
                </span>
              ))}
            </div>
          </div>
          {auditMeta.summary ? (
            <div className="mt-1.5 text-xs leading-relaxed text-muted-foreground dark:text-secondary-foreground">
              {auditMeta.summary}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Key metrics */}
      {showKeyMetrics ? (
        <section className="border-t border-line-subtle pt-3 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-semibold text-foreground">关键指标</div>
            <div className="flex flex-wrap items-center gap-3">
              {isPriorityServiceTier ? <FastModeBadge showCustomTooltip={false} /> : null}
              {statusBadge ? (
                <LogStatusInline
                  text={statusBadge.text}
                  tone={statusBadge.tone}
                  dotClass={statusBadge.dotClass}
                  title={statusBadge.title}
                />
              ) : null}
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
            <MetricCard label="未缓存输入 Token" value={selectedLog.effective_input_tokens} />
            <MetricCard label="输出 Token" value={selectedLog.output_tokens} />
            <MetricCard label="思考 Token" value={usageReasoningTokens} />
            {modelDisplayMeta.isRouteMismatch ? (
              <MetricCard
                label="模型路由"
                value={modelDisplayMeta.configuredRouteText ?? modelDisplayMeta.text}
                tone={modelDisplayMeta.isSevereRouteMismatch ? "danger" : "info"}
                title={modelDisplayMeta.title}
              />
            ) : null}
            {reasoningEffort && <MetricCard label="请求等级" value={reasoningEffort.effort} />}
            {selectedLog.cli_key === "codex" && reasoningEffort && (
              <MetricCard
                label="等级来源"
                value={formatCodexReasoningEffortSource(reasoningEffort.source)}
              />
            )}
            <MetricCard
              label="缓存写入"
              value={
                cacheCreation
                  ? cacheCreation.ttl && cacheCreation.tokens > 0
                    ? `${cacheCreation.tokens} (${cacheCreation.ttl})`
                    : cacheCreation.tokens
                  : "—"
              }
            />
            <MetricCard label="缓存读取" value={selectedLog.cache_read_input_tokens} />
            {cacheHitRate != null && (
              <MetricCard label="缓存命中率" value={formatPercent(cacheHitRate)} />
            )}
            <MetricCard label="总耗时" value={formatDurationMs(displayDurationMs)} />
            <MetricCard label="TTFB" value={ttfbMs != null ? formatDurationMs(ttfbMs) : "—"} />
            <MetricCard
              label="速率"
              value={(() => {
                const rate = computeOutputTokensPerSecond(
                  selectedLog.output_tokens,
                  selectedLog.final_upstream_attempt_duration_ms,
                  selectedLog.status != null &&
                    selectedLog.status >= 200 &&
                    selectedLog.status < 300 &&
                    !selectedLog.error_code
                    ? selectedLog.final_upstream_attempt_timing_version
                    : 0
                );
                if (rate != null) return formatTokensPerSecond(rate);
                const estimate = hasSuccessfulTerminalResult
                  ? computeEstimatedOutputTokensPerSecond(
                      selectedLog.output_tokens,
                      selectedLog.estimated_final_upstream_attempt_duration_ms
                    )
                  : null;
                return estimate != null ? formatTokensPerSecond(estimate, true) : "—";
              })()}
            />
            <MetricCard label="花费" value={formatUsd(selectedLog.cost_usd)} />
            <MetricCard
              label="费用系数"
              value={formatCostMultiplier(selectedLog.cost_multiplier)}
            />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function CopyRequestId({ label, value }: { label: string; value: string }) {
  return (
    <button
      type="button"
      className="inline-flex min-w-0 items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
      aria-label={`复制 ${label}`}
      onClick={async () => {
        try {
          await copyText(value);
          toast(`${label} 已复制`);
        } catch {
          toast(`复制 ${label} 失败`);
        }
      }}
    >
      <Copy className="size-3 shrink-0" />
      <span className="break-all">{label}：<span className="font-mono">{value}</span></span>
    </button>
  );
}

function MetricCard({
  label,
  value,
  tone = "default",
  title,
}: {
  label: string;
  value: string | number | null | undefined;
  tone?: "default" | "danger" | "info" | "warning";
  title?: string;
}) {
  return (
    <div
      className="min-w-0 border-b border-line-subtle/70 py-1.5"
      title={title}
    >
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-0.5 break-words font-mono text-[14px] font-semibold tabular-nums leading-snug text-foreground",
          tone === "danger" && "break-all text-rose-700 dark:text-rose-300",
          tone === "info" && "break-all text-sky-700 dark:text-sky-300",
          tone === "warning" && "text-amber-700 dark:text-amber-300"
        )}
      >
        {value == null || value === "" ? "—" : value}
      </div>
    </div>
  );
}

function formatCostMultiplier(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—";
  return value === 0 ? "免费" : `x${value.toFixed(2)}`;
}
