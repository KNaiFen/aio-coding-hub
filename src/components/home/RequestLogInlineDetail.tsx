import { QueryClientContext } from "@tanstack/react-query";
import { ArrowUpRight, Copy } from "lucide-react";
import { useCallback, useContext, useMemo } from "react";
import { toast } from "sonner";
import {
  CLIENT_ABORT_ERROR_CODES,
  getGatewayErrorShortLabel,
} from "../../constants/gatewayErrorCodes";
import { useRequestLogDetailSignalRefresh } from "../../hooks/useRequestLogDetailSignalRefresh";
import {
  useRequestAttemptLogsByTraceIdQuery,
  useRequestLogDetailQuery,
} from "../../query/requestLogs";
import { copyText } from "../../services/clipboard";
import { isSensitiveDiagnosticKey } from "../../services/diagnosticRedaction";
import { parseAttemptsJson } from "../../services/gateway/attemptsJson";
import type {
  RequestAttemptLog,
  RequestLogDetail,
  RequestLogRouteHop,
  RequestLogSummary,
} from "../../services/gateway/requestLogs";
import { resolveRequestReasoningEffort } from "../../services/gateway/requestLogSpecialSettings";
import type { RequestTimingPhaseId } from "../../services/gateway/requestTelemetry";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import {
  formatBytes,
  formatDurationMs,
  formatInteger,
  formatTokensPerSecond,
  sanitizeTtfbMs,
} from "../../utils/formatters";
import { resolveRequestLogErrorObservation } from "./requestLogErrorDetails";
import { getErrorCodeLabel } from "./requestLogErrorLabels";
import {
  buildRequestRouteMeta,
  resolveCacheCreationDisplay,
} from "./requestLogPresentation";
import {
  buildRequestTelemetryPresentation,
  formatHttpVersionLabel,
  formatProxySummary,
  formatStopReasonLabel,
  isTruncatedStopReason,
  REQUEST_TIMING_WATERFALL_COLORS,
  STREAM_PAUSE_THRESHOLD_MS,
} from "./requestTelemetryPresentation";

type InlineChainHop = {
  key: string;
  index: number;
  providerName: string;
  statusText: string;
  tone: "ok" | "err" | "muted";
  durationText: string | null;
};

type InlineTimingRow = {
  label: string;
  value: string;
  dotClass?: string;
};

export type RequestLogInlineDetailProps = {
  log: RequestLogSummary;
  onOpenDetailDialog: (logId: number) => void;
  onCollapse: () => void;
};

function sanitizePathQuery(path: string, query: string | null | undefined): string {
  if (!query) return path;
  const params = new URLSearchParams(query);
  let redacted = false;
  for (const name of Array.from(params.keys())) {
    if (name.toLowerCase() === "key" || isSensitiveDiagnosticKey(name)) {
      params.set(name, "***");
      redacted = true;
    }
  }
  const finalQuery = redacted ? params.toString() : query;
  return finalQuery ? `${path}?${finalQuery}` : path;
}

function normalizeProviderName(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  return !trimmed || trimmed === "Unknown" ? "未知" : trimmed;
}

function buildInlineChainHops({
  attemptLogs,
  attemptsJson,
  routeHops,
  finalStatus,
}: {
  attemptLogs: RequestAttemptLog[];
  attemptsJson: string | null | undefined;
  routeHops: RequestLogRouteHop[] | null | undefined;
  finalStatus: number | null;
}): InlineChainHop[] {
  const parsedJson = parseAttemptsJson(attemptsJson);

  if (attemptLogs.length > 0) {
    const byIndex = new Map(
      (parsedJson ?? []).map((entry, idx) => [idx + 1, entry] as const)
    );
    return attemptLogs
      .slice()
      .sort((a, b) => a.attempt_index - b.attempt_index)
      .map((attempt) => {
        const json = byIndex.get(attempt.attempt_index);
        const status = attempt.status ?? json?.status ?? null;
        const errorCode = json?.error_code ?? null;
        const clientAborted =
          status === 499 ||
          json?.error_category === "CLIENT_ABORT" ||
          (errorCode != null && CLIENT_ABORT_ERROR_CODES.has(errorCode));
        const skipped = !clientAborted && attempt.outcome === "skipped";
        const ok = !clientAborted && attempt.outcome === "success";
        const statusText = clientAborted
          ? "客户端中断"
          : skipped
            ? `已跳过${errorCode ? ` · ${getGatewayErrorShortLabel(errorCode)}` : ""}`
            : ok
              ? `${status ?? 200} 成功`
              : `${status != null ? `${status} ` : ""}${errorCode ? getGatewayErrorShortLabel(errorCode) : "失败"}`;
        const durationMs = attempt.attempt_duration_ms ?? json?.attempt_duration_ms ?? null;
        return {
          key: `attempt-${attempt.attempt_index}-${attempt.provider_id}`,
          index: attempt.attempt_index,
          providerName: normalizeProviderName(attempt.provider_name || json?.provider_name),
          statusText,
          tone: ok ? "ok" : skipped || clientAborted ? "muted" : "err",
          durationText: durationMs != null ? formatDurationMs(durationMs) : null,
        };
      });
  }

  if (parsedJson && parsedJson.length > 0) {
    return parsedJson.map((entry, idx) => {
      const status = entry.status ?? null;
      const errorCode = entry.error_code ?? null;
      const clientAborted =
        status === 499 ||
        entry.error_category === "CLIENT_ABORT" ||
        (errorCode != null && CLIENT_ABORT_ERROR_CODES.has(errorCode));
      const skipped = !clientAborted && entry.outcome === "skipped";
      const ok = !clientAborted && entry.outcome === "success";
      const statusText = clientAborted
        ? "客户端中断"
        : skipped
          ? `已跳过${errorCode ? ` · ${getGatewayErrorShortLabel(errorCode)}` : ""}`
          : ok
            ? `${status ?? 200} 成功`
            : `${status != null ? `${status} ` : ""}${errorCode ? getGatewayErrorShortLabel(errorCode) : "失败"}`;
      return {
        key: `json-${idx}-${entry.provider_id}`,
        index: idx + 1,
        providerName: normalizeProviderName(entry.provider_name),
        statusText,
        tone: ok ? "ok" : skipped || clientAborted ? "muted" : "err",
        durationText:
          entry.attempt_duration_ms != null ? formatDurationMs(entry.attempt_duration_ms) : null,
      };
    });
  }

  if (routeHops && routeHops.length > 0) {
    return routeHops.map((hop, idx) => {
      const skipped = hop.skipped === true;
      const status = hop.status ?? (idx === routeHops.length - 1 ? finalStatus : null) ?? null;
      const attempts =
        typeof hop.attempts === "number" && Number.isSafeInteger(hop.attempts) && hop.attempts > 0
          ? hop.attempts
          : 1;
      const retries = Math.max(attempts - 1, 0);
      const errLabel = hop.error_code ? getErrorCodeLabel(hop.error_code) : null;
      const statusText = skipped
        ? `已跳过${errLabel ? ` · ${errLabel}` : ""}`
        : hop.ok
          ? `${status ?? 200} 成功${retries > 0 ? `（重试 ${retries} 次）` : ""}`
          : `${status != null ? `${status} ` : ""}${errLabel ?? "失败"}${retries > 0 ? `（重试 ${retries} 次）` : ""}`;
      return {
        key: `route-${idx}-${hop.provider_id}`,
        index: idx + 1,
        providerName: normalizeProviderName(hop.provider_name),
        statusText,
        tone: hop.ok ? "ok" : skipped ? "muted" : "err",
        durationText: null,
      };
    });
  }

  return [];
}

function InlineKvRow({
  label,
  value,
  dotClass,
  tone = "default",
}: {
  label: string;
  value: string | number;
  dotClass?: string;
  tone?: "default" | "warn" | "err";
}) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2">
      <span className="inline-flex shrink-0 items-center gap-1.5 text-muted-foreground">
        {dotClass && (
          <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
        )}
        {label}
      </span>
      <span
        className={cn(
          "truncate font-mono font-medium tabular-nums text-foreground",
          tone === "warn" && "text-amber-700 dark:text-amber-300",
          tone === "err" && "text-rose-700 dark:text-rose-300"
        )}
        title={String(value)}
      >
        {value}
      </span>
    </div>
  );
}

function RequestLogInlineDetailBody({
  log,
  detail,
  attemptLogs,
  loading,
  onOpenDetailDialog,
  onCollapse,
}: {
  log: RequestLogSummary;
  detail: RequestLogDetail | null;
  attemptLogs: RequestAttemptLog[];
  loading: boolean;
  onOpenDetailDialog: (logId: number) => void;
  onCollapse: () => void;
}) {
  const effectiveSource = detail ?? log;
  const { telemetry, payload, waterfall, uploadUnmeasured, uploadText, decodeRate } =
    buildRequestTelemetryPresentation(effectiveSource);
  const network = telemetry?.network;
  const responseSemantics = telemetry?.response;
  const { segments, totalMs, points } = waterfall;
  const barSegments = segments.filter((segment) => segment.durationMs > 0);
  const waterfallTotalMs =
    barSegments.length > 0 && totalMs != null && totalMs > 0 ? totalMs : null;
  const visibleBarPhaseIds = new Set<RequestTimingPhaseId>(
    waterfallTotalMs != null ? barSegments.map((segment) => segment.id) : []
  );
  const ttfbMs = sanitizeTtfbMs(effectiveSource.ttfb_ms, effectiveSource.duration_ms);
  const cacheCreation = resolveCacheCreationDisplay(effectiveSource);
  const reasoningEffort = resolveRequestReasoningEffort(
    effectiveSource.cli_key,
    effectiveSource.requested_model,
    effectiveSource.special_settings_json
  );
  const routeMeta = buildRequestRouteMeta({
    route: log.route,
    status: log.status,
    hasFailover: log.has_failover,
    attemptCount: log.attempt_count,
  });

  const errorObservation = useMemo(
    () => (detail ? resolveRequestLogErrorObservation(detail) : null),
    [detail]
  );

  const hops = useMemo(
    () =>
      buildInlineChainHops({
        attemptLogs,
        attemptsJson: detail?.attempts_json,
        routeHops: log.route,
        finalStatus: effectiveSource.status,
      }),
    [attemptLogs, detail?.attempts_json, effectiveSource.status, log.route]
  );

  const timingCandidates: Array<{ label: string; value: string | null; dotClass?: string }> = [
    {
      label: "切换损耗",
      value: points.failoverMs == null ? null : formatDurationMs(points.failoverMs),
      dotClass: visibleBarPhaseIds.has("failover")
        ? REQUEST_TIMING_WATERFALL_COLORS.failover
        : undefined,
    },
    {
      label: "建连等待",
      value: points.connectMs == null ? null : formatDurationMs(points.connectMs),
      dotClass: visibleBarPhaseIds.has("connect")
        ? REQUEST_TIMING_WATERFALL_COLORS.connect
        : undefined,
    },
    {
      label: "上传耗时",
      value: uploadText,
      dotClass: !uploadUnmeasured && visibleBarPhaseIds.has("upload")
        ? REQUEST_TIMING_WATERFALL_COLORS.upload
        : undefined,
    },
    {
      label: "首包 TTFB",
      value: points.firstByteMs != null
        ? formatDurationMs(points.firstByteMs)
        : ttfbMs != null ? formatDurationMs(ttfbMs) : null,
    },
    {
      label: "真首字 TTFT",
      value: points.firstOutputMs == null ? null : formatDurationMs(points.firstOutputMs),
    },
    {
      label: "纯吐字",
      value: points.decodeMs == null ? null : formatDurationMs(points.decodeMs),
      dotClass: visibleBarPhaseIds.has("decode") ? REQUEST_TIMING_WATERFALL_COLORS.decode : undefined,
    },
    { label: "吐字速率", value: decodeRate == null ? null : formatTokensPerSecond(decodeRate) },
    { label: "总耗时", value: formatDurationMs(effectiveSource.duration_ms) },
  ];
  const timingRows: InlineTimingRow[] = timingCandidates
    .filter((row): row is InlineTimingRow => row.value != null)
    .slice(0, 6);

  const rate = network?.ratelimit;
  const rateRemain =
    rate?.requests_remaining != null
      ? `${rate.requests_remaining} req`
      : rate?.tokens_remaining != null
        ? `${rate.tokens_remaining} tok`
        : rate?.retry_after_secs != null
          ? `${rate.retry_after_secs}s 后重试`
          : null;
  const stopReason = responseSemantics?.stop_reason;
  const maxGap = responseSemantics?.max_chunk_gap_ms;
  const msgTools =
    payload?.message_count != null || payload?.tool_count != null
      ? `${payload?.message_count ?? "—"} / ${payload?.tool_count ?? "—"}`
      : null;

  const payloadRows: Array<{ label: string; value: string | number; tone?: "default" | "warn" | "err" }> = [];
  if (payload?.request_wire_bytes != null) {
    payloadRows.push({ label: "请求体积", value: formatBytes(payload.request_wire_bytes) });
  }
  if (payload?.response_bytes != null) {
    payloadRows.push({ label: "响应体积", value: formatBytes(payload.response_bytes) });
  }
  if (msgTools) {
    payloadRows.push({ label: "消息/工具", value: msgTools });
  }
  if (responseSemantics?.chunk_count != null) {
    payloadRows.push({ label: "流分片", value: formatInteger(responseSemantics.chunk_count) });
  }
  if (maxGap != null) {
    payloadRows.push({
      label: "最大间隔",
      value: formatDurationMs(maxGap),
      tone: maxGap >= STREAM_PAUSE_THRESHOLD_MS ? "warn" : "default",
    });
  }
  if (stopReason) {
    payloadRows.push({
      label: "结束原因",
      value: formatStopReasonLabel(stopReason) ?? stopReason,
      tone: isTruncatedStopReason(stopReason) ? "warn" : "default",
    });
  }
  if (rateRemain) {
    payloadRows.push({ label: "限流余量", value: rateRemain });
  }
  const proxySummary = formatProxySummary(network?.proxy_mode, network?.proxy_label);
  if (proxySummary && payloadRows.length < 8) {
    payloadRows.push({ label: "出口代理", value: proxySummary });
  }
  if (reasoningEffort && payloadRows.length < 8) {
    payloadRows.push({ label: "请求等级", value: reasoningEffort.effort });
  }
  if (payloadRows.length < 8) {
    payloadRows.push({ label: "会话状态", value: log.session_reuse ? "复用" : "新会话" });
  }

  const httpLabel = formatHttpVersionLabel(network?.http_version);
  const targetPath = sanitizePathQuery(
    detail?.path ?? log.path,
    detail?.query ?? null
  );
  const method = detail?.method ?? log.method;
  const cacheRead = effectiveSource.cache_read_input_tokens ?? 0;
  const cacheWriteTokens = cacheCreation?.tokens ?? 0;

  const errorCodeText =
    errorObservation?.displayErrorCode ?? (log.error_code ? log.error_code : null);
  const errorShortLabel = errorCodeText ? getGatewayErrorShortLabel(errorCodeText) : null;
  const errorHeadline =
    errorObservation?.gwDescription?.desc ?? errorObservation?.reason ?? null;
  const errorSuggestion = errorObservation?.gwDescription?.suggestion ?? null;

  return (
    <div
      data-testid={`request-log-inline-detail-${log.id}`}
      className="border-b border-line-strong border-l-2 border-l-primary bg-surface-inset/60 text-xs"
      onClick={(event) => event.stopPropagation()}
    >
      {/* Inline error callout when request failed */}
      {errorCodeText ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line-subtle bg-rose-500/[0.06] px-4 py-2 sm:px-[22px]">
          <div className="min-w-0">
            <span className="font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-300">
              {errorShortLabel && errorShortLabel !== errorCodeText
                ? `${errorShortLabel} (${errorCodeText})`
                : errorCodeText}
            </span>
            {errorHeadline ? (
              <span className="ml-2 text-[11px] text-foreground/90">{errorHeadline}</span>
            ) : null}
          </div>
          {errorSuggestion ? (
            <span className="text-[11px] text-amber-800 dark:text-amber-300">
              {errorSuggestion}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Top metadata & action bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line-subtle px-4 py-1.5 sm:px-[22px]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-muted-foreground">
          <button
            type="button"
            aria-label="复制 Trace ID"
            className="inline-flex items-center gap-1 border-b border-dotted border-line-strong text-secondary-foreground transition-colors hover:text-foreground"
            onClick={() => {
              void copyText(log.trace_id).then(
                () => toast("Trace ID 已复制"),
                () => toast("复制 Trace ID 失败")
              );
            }}
          >
            <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>trace: {log.trace_id}</span>
          </button>
          <span aria-hidden="true" className="text-line-strong">
            ·
          </span>
          <span className="max-w-[260px] truncate text-secondary-foreground" title={`${method} ${targetPath}`}>
            {method} {targetPath}
          </span>
          {httpLabel ? (
            <>
              <span aria-hidden="true" className="text-line-strong">
                ·
              </span>
              <span>{httpLabel}</span>
            </>
          ) : null}
          {cacheRead > 0 || cacheWriteTokens > 0 ? (
            <>
              <span aria-hidden="true" className="text-line-strong">
                ·
              </span>
              <span className="tabular-nums">
                缓存读 {formatInteger(cacheRead)} / 写 {formatInteger(cacheWriteTokens)}
                {cacheCreation?.ttl && cacheWriteTokens > 0 ? `(${cacheCreation.ttl})` : ""}
              </span>
            </>
          ) : null}
          {loading ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Spinner size="sm" className="h-3 w-3" />
              <span>同步完整链路…</span>
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {log.id > 0 ? (
            <button
              type="button"
              onClick={() => onOpenDetailDialog(log.id)}
              className="inline-flex items-center gap-1 rounded border border-line bg-surface-panel px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary hover:text-primary"
            >
              完整详情 / 原始数据
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onCollapse}
            className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            收起
          </button>
        </div>
      </div>

      {/* 3-Column Swiss Hairline Inspector */}
      <div className="grid grid-cols-1 divide-y divide-line-subtle md:grid-cols-[1.05fr_1.35fr_1fr] md:divide-x md:divide-y-0">
        {/* Col 1: Timing Waterfall */}
        <div className="min-w-0 px-4 py-3 sm:px-[22px]">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-secondary-foreground">耗时拆解</span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatDurationMs(totalMs ?? effectiveSource.duration_ms)}
            </span>
          </div>
          {waterfallTotalMs != null ? (
            <div
              aria-hidden="true"
              className="relative mb-2.5 h-1.5 overflow-hidden rounded-[1px] bg-surface-muted"
            >
              {barSegments.map((segment) => (
                <span
                  key={segment.id}
                  className={cn("absolute inset-y-0", REQUEST_TIMING_WATERFALL_COLORS[segment.id])}
                  title={`${segment.label} ${formatDurationMs(segment.durationMs)}`}
                  style={{
                    left: `${(100 * segment.startMs) / waterfallTotalMs}%`,
                    width: `${(100 * segment.durationMs) / waterfallTotalMs}%`,
                  }}
                />
              ))}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
            {timingRows.map(({ label, value, dotClass }) => (
              <InlineKvRow key={label} label={label} value={value} dotClass={dotClass} />
            ))}
          </div>
        </div>

        {/* Col 2: Routing Decision Chain */}
        <div className="min-w-0 px-4 py-3 sm:px-[22px]">
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-secondary-foreground">路由决策链</span>
            {hops.length > 0 ? (
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {hops.length} 跳
              </span>
            ) : null}
          </div>
          {routeMeta.hasRoute && routeMeta.summary ? (
            <div className="mb-1.5 text-[11px] leading-snug text-muted-foreground">
              {routeMeta.summary}
            </div>
          ) : null}
          {hops.length === 0 ? (
            <div className="py-1 text-[11px] text-muted-foreground">暂无链路信息</div>
          ) : (
            <div className="divide-y divide-line-subtle">
              {hops.slice(0, 5).map((hop) => (
                <div
                  key={hop.key}
                  className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-baseline gap-2 py-1 font-mono text-[11px] first:pt-0.5"
                >
                  <span
                    className={cn(
                      "tabular-nums",
                      hop.tone === "ok"
                        ? "text-emerald-700 dark:text-emerald-400"
                        : hop.tone === "err"
                          ? "text-rose-700 dark:text-rose-400"
                          : "text-muted-foreground"
                    )}
                  >
                    #{hop.index}
                  </span>
                  <div className="min-w-0 truncate">
                    <span className="font-sans font-medium text-foreground">
                      {hop.providerName}
                    </span>
                    <span
                      className={cn(
                        "ml-2 text-[10.5px]",
                        hop.tone === "ok"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : hop.tone === "err"
                            ? "text-rose-700 dark:text-rose-400"
                            : "text-muted-foreground"
                      )}
                    >
                      {hop.statusText}
                    </span>
                  </div>
                  <span className="tabular-nums text-muted-foreground">
                    {hop.durationText ?? "—"}
                  </span>
                </div>
              ))}
              {hops.length > 5 ? (
                <div className="pt-1 text-[11px] text-muted-foreground">
                  其余 {hops.length - 5} 条尝试请在「完整详情 / 原始数据」查看
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Col 3: Payload & Response Semantics */}
        <div className="min-w-0 px-4 py-3 sm:px-[22px]">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-secondary-foreground">
              载荷与响应语义
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {[
                payload?.request_encoding,
                payload?.stream == null ? null : payload.stream ? "流式" : "非流式",
              ]
                .filter(Boolean)
                .join(" · ") || "摘要"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
            {payloadRows.map((row) => (
              <InlineKvRow key={row.label} label={row.label} value={row.value} tone={row.tone} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function RequestLogInlineDetailLive({
  log,
  onOpenDetailDialog,
  onCollapse,
}: RequestLogInlineDetailProps) {
  const detailQuery = useRequestLogDetailQuery(log.id);
  const detail = detailQuery.data?.id === log.id ? detailQuery.data : null;
  const attemptLogsQuery = useRequestAttemptLogsByTraceIdQuery(
    detail?.trace_id ?? log.trace_id ?? null,
    50
  );
  const attemptLogs = (attemptLogsQuery.data ?? []).filter(
    (attempt) => attempt.trace_id === (detail?.trace_id ?? log.trace_id)
  );
  const refresh = useCallback(async () => {
    await Promise.allSettled([detailQuery.refetch(), attemptLogsQuery.refetch()]);
  }, [attemptLogsQuery, detailQuery]);

  useRequestLogDetailSignalRefresh({
    traceId: detail?.trace_id ?? log.trace_id ?? null,
    enabled: true,
    refresh,
  });

  return (
    <RequestLogInlineDetailBody
      log={log}
      detail={detail}
      attemptLogs={attemptLogs}
      loading={detailQuery.isFetching || attemptLogsQuery.isFetching}
      onOpenDetailDialog={onOpenDetailDialog}
      onCollapse={onCollapse}
    />
  );
}

export function RequestLogInlineDetail(props: RequestLogInlineDetailProps) {
  const queryClient = useContext(QueryClientContext);
  if (queryClient && props.log.id > 0) {
    return <RequestLogInlineDetailLive {...props} />;
  }
  return (
    <RequestLogInlineDetailBody
      log={props.log}
      detail={null}
      attemptLogs={[]}
      loading={false}
      onOpenDetailDialog={props.onOpenDetailDialog}
      onCollapse={props.onCollapse}
    />
  );
}
