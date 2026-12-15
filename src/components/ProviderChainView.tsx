import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "../ui/Spinner";
import { cn } from "../utils/cn";
import { Globe, AlertTriangle, Zap, ChevronDown, ArrowRight, Copy } from "lucide-react";
import { CLIENT_ABORT_ERROR_CODES, getGatewayErrorShortLabel } from "../constants/gatewayErrorCodes";
import { DisclosureSection } from "./home/DisclosureSection";
import {
  parseAttemptsJson,
  type AttemptJsonEntry,
  type StreamInternalErrorEvidence,
} from "../services/gateway/attemptsJson";
import { normalizeCircuitState } from "../services/gateway/circuitState";
import { formatCircuitRecovery, formatDurationMs } from "../utils/formatters";
import { copyText } from "../services/clipboard";
import { Tooltip } from "../ui/Tooltip";

export type ProviderChainAttemptLog = {
  attempt_index: number;
  provider_id: number;
  provider_name: string;
  base_url: string;
  outcome: string;
  status: number | null;
  attempt_started_ms?: number | null;
  attempt_duration_ms?: number | null;
};

type ProviderChainAttempt = {
  attempt_index: number;
  provider_id: number;
  provider_name: string;
  base_url: string;
  outcome: string;
  status: number | null;
  attempt_started_ms: number | null;
  attempt_duration_ms: number | null;
  connect_wait_ms: number | null;
  upload_ms: number | null;
  response_headers_ms: number | null;
  upstream_request_id: string | null;
  provider_index: number | null;
  retry_index: number | null;
  session_reuse: boolean | null;
  error_category: string | null;
  error_code: string | null;
  decision: string | null;
  reason: string | null;
  selection_method: string | null;
  reason_code: string | null;
  circuit_state_before: string | null;
  circuit_state_after: string | null;
  circuit_failure_count: number | null;
  circuit_failure_threshold: number | null;
  circuit_recover_at_unix: number | null;
  circuit_trigger_error_code: string | null;
  stream_internal_error: StreamInternalErrorEvidence | null;
};

function isClientAborted(attempt: ProviderChainAttempt): boolean {
  return (
    attempt.status === 499 ||
    attempt.error_category === "CLIENT_ABORT" ||
    (attempt.error_code !== null && CLIENT_ABORT_ERROR_CODES.has(attempt.error_code))
  );
}

function formatProviderIdentity(providerName: unknown, providerId: unknown): string {
  const normalizedName = typeof providerName === "string" ? providerName.trim() : "";
  const providerLabel =
    normalizedName && normalizedName.toLowerCase() !== "unknown" && normalizedName !== "未知"
      ? normalizedName
      : "未知供应商";
  const hasStableId =
    typeof providerId === "number" && Number.isSafeInteger(providerId) && providerId > 0;

  return hasStableId ? `${providerLabel} (#${providerId})` : `${providerLabel} (ID 不可用)`;
}

export function ProviderChainView({
  attemptLogs,
  attemptLogsLoading,
  attemptsJson,
}: {
  attemptLogs: ProviderChainAttemptLog[];
  attemptLogsLoading?: boolean;
  attemptsJson: string | null | undefined;
}) {
  const parsedAttemptsJson = useMemo(() => {
    const attempts = parseAttemptsJson(attemptsJson);
    return attempts
      ? { ok: true as const, attempts }
      : { ok: false as const, attempts: null as AttemptJsonEntry[] | null };
  }, [attemptsJson]);

  const attempts = useMemo((): ProviderChainAttempt[] | null => {
    const logs = attemptLogs ?? [];
    const jsonAttempts = parsedAttemptsJson.ok ? parsedAttemptsJson.attempts : null;

    if (logs.length === 0 && !jsonAttempts) return null;

    if (logs.length === 0 && jsonAttempts) {
      return jsonAttempts.map((a, index) => ({
        attempt_index: index + 1,
        provider_id: a.provider_id,
        provider_name: a.provider_name,
        base_url: a.base_url,
        outcome: a.outcome,
        status: a.status ?? null,
        attempt_started_ms: a.attempt_started_ms ?? null,
        attempt_duration_ms: a.attempt_duration_ms ?? null,
        connect_wait_ms: a.connect_wait_ms ?? null,
        upload_ms: a.upload_ms ?? null,
        response_headers_ms: a.response_headers_ms ?? null,
        upstream_request_id: a.upstream_request_id ?? null,
        provider_index: a.provider_index ?? null,
        retry_index: a.retry_index ?? null,
        session_reuse: a.session_reuse ?? null,
        error_category: a.error_category ?? null,
        error_code: a.error_code ?? null,
        decision: a.decision ?? null,
        reason: a.reason ?? null,
        selection_method: a.selection_method ?? null,
        reason_code: a.reason_code ?? null,
        circuit_state_before: a.circuit_state_before ?? null,
        circuit_state_after: a.circuit_state_after ?? null,
        circuit_failure_count: a.circuit_failure_count ?? null,
        circuit_failure_threshold: a.circuit_failure_threshold ?? null,
        circuit_recover_at_unix: a.circuit_recover_at_unix ?? null,
        circuit_trigger_error_code: a.circuit_trigger_error_code ?? null,
        stream_internal_error: a.stream_internal_error ?? null,
      }));
    }

    const byAttemptIndex: Record<number, AttemptJsonEntry | undefined> = {};
    if (jsonAttempts) {
      for (let i = 0; i < jsonAttempts.length; i += 1) {
        byAttemptIndex[i + 1] = jsonAttempts[i];
      }
    }

    const normalized = logs
      .slice()
      .sort((a, b) => a.attempt_index - b.attempt_index)
      .map((log) => {
        const json = byAttemptIndex[log.attempt_index];
        return {
          attempt_index: log.attempt_index,
          provider_id: log.provider_id ?? json?.provider_id ?? 0,
          provider_name: log.provider_name || json?.provider_name || "未知",
          base_url: log.base_url || json?.base_url || "",
          outcome: log.outcome || json?.outcome || "",
          status: log.status ?? json?.status ?? null,
          attempt_started_ms: log.attempt_started_ms ?? json?.attempt_started_ms ?? null,
          attempt_duration_ms: log.attempt_duration_ms ?? json?.attempt_duration_ms ?? null,
          connect_wait_ms: json?.connect_wait_ms ?? null,
          upload_ms: json?.upload_ms ?? null,
          response_headers_ms: json?.response_headers_ms ?? null,
          upstream_request_id: json?.upstream_request_id ?? null,
          provider_index: json?.provider_index ?? null,
          retry_index: json?.retry_index ?? null,
          session_reuse: json?.session_reuse ?? null,
          error_category: json?.error_category ?? null,
          error_code: json?.error_code ?? null,
          decision: json?.decision ?? null,
          reason: json?.reason ?? null,
          selection_method: json?.selection_method ?? null,
          reason_code: json?.reason_code ?? null,
          circuit_state_before: json?.circuit_state_before ?? null,
          circuit_state_after: json?.circuit_state_after ?? null,
          circuit_failure_count: json?.circuit_failure_count ?? null,
          circuit_failure_threshold: json?.circuit_failure_threshold ?? null,
          circuit_recover_at_unix: json?.circuit_recover_at_unix ?? null,
          circuit_trigger_error_code: json?.circuit_trigger_error_code ?? null,
          stream_internal_error: json?.stream_internal_error ?? null,
        };
      });

    return normalized;
  }, [attemptLogs, parsedAttemptsJson]);

  const dataSourceLabel = useMemo(() => {
    if (attemptLogsLoading) return "加载中…";
    if (attemptLogs.length > 0) {
      return parsedAttemptsJson.ok
        ? "数据源：request_logs.attempts_json（结构化）"
        : "数据源：attempts 兼容接口";
    }
    if (parsedAttemptsJson.ok) return "数据源：request_logs.attempts_json";
    return "数据源：尝试 JSON（原始）";
  }, [attemptLogs.length, attemptLogsLoading, parsedAttemptsJson.ok]);

  if (attemptLogsLoading) {
    return (
      <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner size="sm" />
        加载中…
      </div>
    );
  }

  if (!attempts) {
    if (attemptsJson && !parsedAttemptsJson.ok && attemptLogs.length === 0) {
      return (
        <div role="alert" className="mt-2 text-sm text-amber-700 dark:text-amber-400">
          尝试 JSON 解析失败
        </div>
      );
    }
    return <div className="mt-2 text-sm text-muted-foreground">无故障切换尝试。</div>;
  }

  if (attempts.length === 0) {
    return <div className="mt-2 text-sm text-muted-foreground">无故障切换尝试。</div>;
  }

  const startAttempt = attempts[0] ?? null;
  const finalAttempt = attempts.length > 0 ? attempts[attempts.length - 1] : null;
  const startProviderLabel = startAttempt
    ? formatProviderIdentity(startAttempt.provider_name, startAttempt.provider_id)
    : "—";
  const finalProviderLabel = finalAttempt
    ? formatProviderIdentity(finalAttempt.provider_name, finalAttempt.provider_id)
    : "—";
  const finalClientAborted = finalAttempt !== null && isClientAborted(finalAttempt);
  const finalSuccess = finalAttempt?.outcome === "success";

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded-md border border-line-subtle bg-surface-inset px-2 py-0.5">
          起始供应商：
          <span className="font-medium text-foreground">{startProviderLabel}</span>
        </span>
        <span className="text-muted-foreground">→</span>
        <span className="rounded-md border border-line-subtle bg-surface-inset px-2 py-0.5">
          最终供应商：
          <span className="font-medium text-foreground">{finalProviderLabel}</span>
        </span>
        <span className="rounded-md border border-line-subtle bg-surface-inset px-2 py-0.5 font-mono tabular-nums">
          共尝试 {attempts.length} 次
        </span>
        {finalAttempt ? (
          <span
            className={cn(
              "rounded-md border px-2 py-0.5 font-medium",
              finalClientAborted
                ? "border-line-subtle bg-surface-inset text-secondary-foreground"
                : finalSuccess
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-300"
            )}
          >
            {finalClientAborted ? "客户端中断" : finalSuccess ? "最终成功" : "最终失败"}
          </span>
        ) : null}
        <span className="text-muted-foreground">{dataSourceLabel}</span>
        {attemptLogs.length === 0 && parsedAttemptsJson.ok ? (
          <span className="rounded-md border border-line-subtle bg-surface-inset px-2 py-0.5 font-medium text-secondary-foreground">
            当前显示的是摘要链路，未拿到逐次尝试日志
          </span>
        ) : null}
        {attemptsJson && !parsedAttemptsJson.ok ? (
          <span className="rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 font-medium text-amber-700 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300">
            尝试 JSON 解析失败
          </span>
        ) : null}
      </div>

      <div className="relative pl-8">
        <div className="absolute left-[15px] top-2 bottom-2 w-px bg-line-subtle" />
        <div className="space-y-4">
          {attempts.map((attempt) => (
            <AttemptCard
              key={`${attempt.attempt_index}-${attempt.provider_id}-${attempt.base_url}`}
              attempt={attempt}
              isFinal={Boolean(
                finalAttempt && attempt.attempt_index === finalAttempt.attempt_index
              )}
              hasMultipleAttempts={attempts.length > 1}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function AttemptCard({
  attempt,
  isFinal,
  hasMultipleAttempts,
}: {
  attempt: ProviderChainAttempt;
  isFinal: boolean;
  hasMultipleAttempts: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  const sendStages = [
    attempt.connect_wait_ms == null ? null : `建连 ${formatDurationMs(attempt.connect_wait_ms)}`,
    attempt.upload_ms == null ? null : `上传 ${formatDurationMs(attempt.upload_ms)}`,
    attempt.response_headers_ms == null
      ? null
      : `响应头 ${formatDurationMs(attempt.response_headers_ms)}`,
  ].filter(Boolean);
  const clientAborted = isClientAborted(attempt);
  const success = !clientAborted && attempt.outcome === "success";
  const skipped = !clientAborted && attempt.outcome === "skipped";
  const decision = clientAborted && attempt.decision ? "abort" : attempt.decision;
  const reasonCode =
    clientAborted &&
    (attempt.reason_code === "request_success" || attempt.reason_code === "retry_success")
      ? "aborted"
      : attempt.reason_code;
  const providerIdentity = formatProviderIdentity(attempt.provider_name, attempt.provider_id);

  const hasCircuitBreaker =
    attempt.circuit_state_after != null || attempt.circuit_state_before != null;

  return (
    <div className="relative">
      <div
        className={cn(
          "absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-full border bg-surface-panel font-mono text-xs font-semibold tabular-nums shadow-card",
          success
            ? "border-emerald-500/40 text-emerald-600 dark:border-emerald-400/40 dark:text-emerald-400"
            : skipped || clientAborted
              ? "border-line text-muted-foreground"
              : "border-rose-500/40 text-rose-600 dark:border-rose-400/40 dark:text-rose-400"
        )}
      >
        {attempt.attempt_index}
      </div>

      <div
        className={cn(
          "overflow-hidden rounded-xl border bg-surface-panel shadow-card",
          isFinal
            ? success
              ? "border-emerald-500/30 bg-emerald-500/[0.04]"
              : skipped || clientAborted
                ? "border-line-subtle bg-surface-inset/45"
                : "border-rose-500/30 bg-rose-500/[0.04]"
            : "border-line-subtle"
        )}
      >
        {/* Header */}
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-state-hover/40"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">
              {clientAborted
                ? "客户端中断"
                : success
                  ? "请求成功"
                  : skipped
                    ? "跳过"
                    : hasMultipleAttempts
                      ? `重试 #${attempt.attempt_index}`
                      : "请求失败"}
            </span>
            <span className="min-w-0 break-words text-sm font-medium text-foreground">
              {providerIdentity}
            </span>
            {attempt.attempt_duration_ms != null ? (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                +{attempt.attempt_duration_ms}ms
              </span>
            ) : null}
            {attempt.status != null ? (
              <span
                className={cn(
                  "font-mono text-xs font-medium tabular-nums",
                  attempt.status >= 400 && !clientAborted
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-muted-foreground"
                )}
              >
                HTTP {attempt.status}
              </span>
            ) : null}
          </div>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground shrink-0 transition-transform",
              expanded && "rotate-180"
            )}
          />
        </button>

        {/* Detail body */}
        {expanded && (
          <div className="space-y-3 border-t border-line-subtle px-4 pb-4 pt-3">
            <div className="text-sm text-muted-foreground">
              供应商：
              <span className="font-semibold text-foreground">{providerIdentity}</span>
            </div>

            {/* Decision tags */}
            <DecisionTags attempt={attempt} decision={decision} clientAborted={clientAborted} />
            {sendStages.length > 0 ? (
              <div className="text-xs tabular-nums text-muted-foreground">{sendStages.join(" · ")}</div>
            ) : null}
            {attempt.upstream_request_id && (
              <div className="truncate font-mono text-xs text-muted-foreground" title={attempt.upstream_request_id}>
                Req ID: {attempt.upstream_request_id}
              </div>
            )}

            {attempt.base_url ? (
              <div className="flex items-start gap-2 text-sm">
                <Globe className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                <div>
                  <span className="text-muted-foreground">端点</span>
                  <div className="font-mono text-foreground break-all">{attempt.base_url}</div>
                </div>
              </div>
            ) : null}

            {hasCircuitBreaker ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Zap className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="text-muted-foreground">熔断器:</span>
                <CircuitBadge attempt={attempt} />
                {attempt.circuit_trigger_error_code ? (
                  <span className="text-sm text-muted-foreground">
                    触发：{getGatewayErrorShortLabel(attempt.circuit_trigger_error_code)}
                  </span>
                ) : null}
                {attempt.circuit_recover_at_unix != null ? (
                  <span className="text-sm text-muted-foreground">
                    {formatCircuitRecovery(attempt.circuit_recover_at_unix)}
                  </span>
                ) : null}
              </div>
            ) : null}

            {(skipped || clientAborted) && attempt.reason ? (
              <div className="rounded-lg border border-line-subtle bg-surface-inset px-3 py-2">
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  {clientAborted ? "中断原因" : "跳过原因"}
                  {clientAborted && reasonCode && reasonCode !== attempt.reason ? (
                    <span className="ml-2 font-mono">{reasonCode}</span>
                  ) : null}
                </div>
                <pre className="whitespace-pre-wrap break-all text-xs font-mono text-foreground/90 leading-relaxed">
                  {attempt.reason}
                </pre>
              </div>
            ) : null}

            {!success && !skipped && !clientAborted && attempt.reason ? (
              <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2.5">
                <div className="mb-2 flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                    错误
                  </span>
                  {attempt.reason_code && attempt.reason_code !== attempt.reason ? (
                    <span className="rounded border border-rose-500/25 bg-rose-500/15 px-1.5 py-0.5 font-mono text-xs font-medium text-rose-700 dark:text-rose-200">
                      {attempt.reason_code}
                    </span>
                  ) : null}
                </div>
                <pre className="whitespace-pre-wrap break-all text-xs font-mono text-rose-800 dark:text-rose-200 leading-relaxed">
                  {attempt.reason}
                </pre>
              </div>
            ) : null}

            {attempt.stream_internal_error ? (
              <StreamInternalErrorDetails evidence={attempt.stream_internal_error} />
            ) : null}

            {/* Expandable structured error details */}
            {!success && !skipped && hasStructuredDetails(attempt) ? (
              <DisclosureSection label={clientAborted ? "结构化中断详情" : "结构化错误详情"}>
                <div className="space-y-1.5 text-xs">
                  {attempt.error_code ? (
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 text-muted-foreground">错误码:</span>
                      <span className="font-mono text-secondary-foreground">
                        {getGatewayErrorShortLabel(attempt.error_code)} ({attempt.error_code})
                      </span>
                    </div>
                  ) : null}
                  {attempt.error_category ? (
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 text-muted-foreground">错误分类:</span>
                      <span className="font-mono text-secondary-foreground">
                        {attempt.error_category}
                      </span>
                    </div>
                  ) : null}
                  {decision ? (
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 text-muted-foreground">决策:</span>
                      <span className="font-mono text-secondary-foreground">
                        {decision}
                      </span>
                    </div>
                  ) : null}
                  {attempt.selection_method ? (
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 text-muted-foreground">选择方式:</span>
                      <span className="font-mono text-secondary-foreground">
                        {attempt.selection_method}
                      </span>
                    </div>
                  ) : null}
                  {hasCircuitBreaker ? (
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 text-muted-foreground">熔断器变化:</span>
                      <span className="font-mono text-secondary-foreground">
                        {attempt.circuit_state_before ?? "—"}
                        {attempt.circuit_state_after &&
                        attempt.circuit_state_after !== attempt.circuit_state_before ? (
                          <>
                            {" "}
                            <ArrowRight className="inline h-3 w-3" /> {attempt.circuit_state_after}
                          </>
                        ) : null}
                        {attempt.circuit_failure_count != null &&
                        attempt.circuit_failure_threshold != null
                          ? ` (${attempt.circuit_failure_count}/${attempt.circuit_failure_threshold})`
                          : null}
                      </span>
                    </div>
                  ) : null}
                </div>
              </DisclosureSection>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function StreamInternalErrorDetails({ evidence }: { evidence: StreamInternalErrorEvidence }) {
  const fields = [
    ["事件", evidence.event_type],
    ["错误类型", evidence.error_type],
    ["错误码", evidence.error_code],
    ["分类", evidence.classification],
    ["匹配关键词", evidence.matched_keyword],
    ["处理", evidence.disposition],
  ].filter((field): field is [string, string] => Boolean(field[1]));

  const copyMessage = async () => {
    if (!evidence.message) return;
    try {
      await copyText(evidence.message);
      toast("流内部错误消息已复制");
    } catch {
      toast("复制流内部错误消息失败");
    }
  };

  return (
    <div className="border-l-2 border-amber-400 py-1 pl-3 dark:border-amber-500">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="text-sm font-semibold text-amber-800 dark:text-amber-300">
            流内部错误
          </span>
        </div>
        {evidence.message ? (
          <Tooltip content="复制已脱敏错误消息">
            <button
              type="button"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-amber-700 transition-colors hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-300 dark:hover:bg-amber-900/40"
              aria-label="复制已脱敏错误消息"
              onClick={() => void copyMessage()}
            >
              <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        ) : null}
      </div>
      {evidence.message ? (
        <pre className="mb-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-amber-500/20 bg-surface-inset px-2.5 py-2 text-xs font-mono leading-relaxed text-foreground">
          {evidence.message}
        </pre>
      ) : null}
      <div className="space-y-1 text-xs">
        {fields.map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-2">
            <span className="shrink-0 text-muted-foreground">{label}:</span>
            <span className="break-all font-mono text-secondary-foreground">{value}</span>
          </div>
        ))}
        {evidence.truncated ? (
          <div className="text-muted-foreground">部分字段已按日志上限截断</div>
        ) : null}
      </div>
    </div>
  );
}

// --- Helper components for AttemptCard ---

const DECISION_BADGE_TONES: Record<string, string> = {
  switch:
    "border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300",
  retry:
    "border border-blue-500/25 bg-blue-500/10 text-blue-700 dark:border-blue-400/25 dark:bg-blue-500/15 dark:text-blue-300",
  abort:
    "border border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-300",
};

function DecisionTags({
  attempt,
  decision,
  clientAborted,
}: {
  attempt: ProviderChainAttempt;
  decision: ProviderChainAttempt["decision"];
  clientAborted: boolean;
}) {
  const tags: Array<{ label: string; value: string; tone: string }> = [];
  const neutralTone = "border border-line-subtle bg-surface-inset text-secondary-foreground";

  if (attempt.selection_method) {
    tags.push({
      label: "选择",
      value: attempt.selection_method,
      tone: "border border-blue-500/25 bg-blue-500/10 text-blue-700 dark:border-blue-400/25 dark:bg-blue-500/15 dark:text-blue-300",
    });
  }
  if (decision) {
    tags.push({
      label: "决策",
      value: decision,
      tone: clientAborted ? neutralTone : (DECISION_BADGE_TONES[decision] ?? neutralTone),
    });
  }
  if (attempt.error_code) {
    tags.push({
      label: "错误码",
      value: getGatewayErrorShortLabel(attempt.error_code),
      tone: clientAborted ? neutralTone : DECISION_BADGE_TONES.abort,
    });
  }
  if (attempt.error_category) {
    tags.push({
      label: "分类",
      value: attempt.error_category,
      tone: "border border-line-subtle bg-surface-inset text-muted-foreground",
    });
  }

  if (tags.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <span
          key={tag.label}
          className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium leading-4", tag.tone)}
          title={tag.label}
        >
          {tag.value}
        </span>
      ))}
    </div>
  );
}

function CircuitBadge({ attempt }: { attempt: ProviderChainAttempt }) {
  const state = attempt.circuit_state_after ?? attempt.circuit_state_before;
  // 后端写入大写状态（"OPEN"/"HALF_OPEN"），配色比较必须经归一化。
  const normalized = normalizeCircuitState(state);
  return (
    <>
      <span
        className={cn(
          "rounded-md px-2 py-0.5 text-xs font-bold text-white",
          normalized === "OPEN"
            ? "bg-rose-500"
            : normalized === "HALF_OPEN"
              ? "bg-amber-500"
              : "bg-emerald-500"
        )}
      >
        {state}
      </span>
      {attempt.circuit_failure_count != null && attempt.circuit_failure_threshold != null ? (
        <span className="text-sm text-muted-foreground dark:text-secondary-foreground">
          {attempt.circuit_failure_count}/{attempt.circuit_failure_threshold} 次失败
        </span>
      ) : null}
    </>
  );
}

function hasStructuredDetails(attempt: ProviderChainAttempt): boolean {
  return (
    attempt.error_code != null ||
    attempt.error_category != null ||
    attempt.decision != null ||
    attempt.selection_method != null ||
    attempt.circuit_state_before != null ||
    attempt.circuit_state_after != null
  );
}
