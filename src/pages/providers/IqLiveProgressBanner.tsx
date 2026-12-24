import { useActiveRequestLogsSnapshotQuery } from "../../query/requestLogs";
import type { IqRunProgressState } from "../../hooks/useIqRunProgress";
import type { ActiveRequest } from "../../services/gateway/activeRequests";
import { cn } from "../../utils/cn";
import { formatBytes, formatInteger } from "../../utils/formatters";

const ACTIVE_TRACE_POLL_INTERVAL_MS = 500;

function formatElapsedSeconds(elapsedMs: number): string {
  const safeMs = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  return `${(safeMs / 1000).toFixed(1)}s`;
}

function formatLiveRequestStatus(request: ActiveRequest | null): string | null {
  if (!request?.live_phase) return null;

  switch (request.live_phase) {
    case "preparing":
      return "准备请求中";
    case "uploading": {
      const sent = request.upload_sent_bytes;
      const total = request.upload_total_bytes;
      if (sent != null && total != null && total > 0) {
        return `上传中 ${formatBytes(sent)} / ${formatBytes(total)}`;
      }
      if (sent != null && sent > 0) {
        return `上传中 ${formatBytes(sent)}`;
      }
      return "上传中";
    }
    case "waiting_first_byte":
      return "等待首字";
    case "streaming": {
      const metrics: string[] = [];
      if (request.stream_chunks != null) {
        metrics.push(`${formatInteger(request.stream_chunks)} 分片`);
      }
      if (request.stream_received_bytes != null) {
        metrics.push(formatBytes(request.stream_received_bytes));
      }
      if (request.live_output_tokens != null) {
        metrics.push(`${formatInteger(request.live_output_tokens)} tok`);
      }
      return metrics.length > 0 ? `接收流中 · ${metrics.join(" · ")}` : "接收流中";
    }
    default:
      return null;
  }
}

function ActiveTraceTelemetry({ traceId }: { traceId: string }) {
  const snapshotQuery = useActiveRequestLogsSnapshotQuery({
    enabled: true,
    refetchIntervalMs: ACTIVE_TRACE_POLL_INTERVAL_MS,
  });
  const matched = snapshotQuery.data?.find((item) => item.trace_id === traceId) ?? null;
  const label = formatLiveRequestStatus(matched);
  if (!label) return null;

  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] tabular-nums text-primary">
      <span aria-hidden="true" className="text-muted-foreground/45">
        ·
      </span>
      <span>{label}</span>
    </span>
  );
}

function resolveStepLabel(progress: IqRunProgressState): string {
  const raw = progress.event.stepLabel.trim();
  if (raw) return raw;
  if (progress.isRunning) return "准备中";
  return progress.hasError ? "运行失败" : "已完成";
}

function resolveProgressPercent(progress: IqRunProgressState): number | null {
  const { stepIndex, stepTotal, phase } = progress.event;
  if (!progress.isRunning) return 100;
  if (phase === "preparing" || stepTotal <= 1 || stepIndex <= 0) return null;
  return Math.min(100, Math.max(8, (stepIndex / stepTotal) * 100));
}

export type IqLiveProgressBannerProps = {
  progress: IqRunProgressState | null;
  externalRunning?: boolean;
  externalStepLabel?: string;
  className?: string;
};

export function IqLiveProgressBanner({
  progress,
  externalRunning = false,
  externalStepLabel = "运行中…",
  className,
}: IqLiveProgressBannerProps) {
  if (!progress && !externalRunning) return null;

  const effectiveProgress = externalRunning && progress && !progress.isRunning ? null : progress;
  const isRunning = effectiveProgress ? effectiveProgress.isRunning : externalRunning;
  const hasError = effectiveProgress ? effectiveProgress.hasError : false;
  const stepLabel = effectiveProgress ? resolveStepLabel(effectiveProgress) : externalStepLabel;
  const activeTraceId = effectiveProgress && isRunning ? effectiveProgress.event.activeTraceId : null;
  const completedTokens = effectiveProgress?.event.completedTokens ?? 0;
  const elapsedLabel = effectiveProgress
    ? `${isRunning ? "已耗时" : "耗时"} ${formatElapsedSeconds(effectiveProgress.elapsedMs)}`
    : null;
  const progressPercent = effectiveProgress ? resolveProgressPercent(effectiveProgress) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="iq-live-progress-banner"
      className={cn(
        "overflow-hidden border-y border-line-subtle bg-surface-inset/45",
        className
      )}
    >
      <div className="relative h-[2px] w-full overflow-hidden bg-line-subtle/75" aria-hidden="true">
        {isRunning ? (
          progressPercent != null ? (
            <div
              className="relative h-full overflow-hidden bg-primary transition-[width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
              style={{ width: `${progressPercent}%` }}
            >
              <div className="h-full w-1/2 bg-white/35 animate-[loading_1.6s_linear_infinite] motion-reduce:animate-none" />
            </div>
          ) : (
            <div className="h-full w-1/2 bg-primary animate-[loading_1.5s_linear_infinite] motion-reduce:animate-none" />
          )
        ) : (
          <div
            className={cn(
              "h-full w-full transition-colors duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
              hasError ? "bg-rose-500/75" : "bg-emerald-500/75"
            )}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2 text-[11.5px] leading-4">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              isRunning
                ? "bg-primary animate-pulse motion-reduce:animate-none"
                : hasError
                  ? "bg-rose-500"
                  : "bg-emerald-500"
            )}
          />
          <span
            className={cn(
              "min-w-0 break-words font-medium",
              isRunning
                ? "text-foreground"
                : hasError
                  ? "text-rose-700 dark:text-rose-300"
                  : "text-muted-foreground"
            )}
          >
            {stepLabel}
          </span>
        </span>

        {activeTraceId ? <ActiveTraceTelemetry traceId={activeTraceId} /> : null}

        {completedTokens > 0 ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
            <span aria-hidden="true" className="text-muted-foreground/45">
              ·
            </span>
            <span>已耗 {formatInteger(completedTokens)} tok</span>
          </span>
        ) : null}

        {elapsedLabel ? (
          <span className="ml-auto shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
            {elapsedLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}
