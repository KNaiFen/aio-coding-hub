import type { CSSProperties } from "react";
import { IQ_VERDICT_LABELS } from "../../constants/iqTest";
import type {
  IqBucketState,
  ProviderAvailabilityBucket,
  ProviderAvailabilityState,
  ProviderAvailabilityTimeline,
  ProviderIqBucket,
  ProviderIqTimeline,
} from "../../generated/bindings";
import { Tooltip } from "../../ui/Tooltip";
import { cn } from "../../utils/cn";

const DESKTOP_BUCKET_COUNT = 36;
const AVAILABILITY_HOURS = new Set([3, 6, 12]);
type ProviderAvailabilityRenderState = ProviderAvailabilityState | "degraded";
const AVAILABILITY_STATES = new Set<ProviderAvailabilityRenderState>([
  "healthy",
  "degraded",
  "unhealthy",
  "no_data",
]);
const IQ_BUCKET_STATES = new Set<IqBucketState>([
  "pass",
  "degraded",
  "fail",
  "truncated",
  "review",
  "judge_error",
  "transport_error",
  "no_data",
]);
const JUDGE_ERROR_STRIPE_STYLE: CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(-45deg, hsl(var(--surface-muted)) 0px, hsl(var(--surface-muted)) 2px, hsl(var(--border-strong) / 0.55) 2px, hsl(var(--border-strong) / 0.55) 3.5px)",
};
// Vertical cut-hatch distinguishes truncated outputs from availability amber and IQ purple.
const TRUNCATED_STRIPE_STYLE: CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(90deg, rgb(217 119 6 / 0.68) 0px, rgb(217 119 6 / 0.68) 2px, rgb(217 119 6 / 0.16) 2px, rgb(217 119 6 / 0.16) 4px)",
};
const TIME_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function validCount(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validTimestamp(value: number) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
}

function validBucket(bucket: ProviderAvailabilityBucket) {
  if (!bucket || typeof bucket !== "object") return false;
  return (
    validTimestamp(bucket.start_at_ms) &&
    validTimestamp(bucket.end_at_ms) &&
    bucket.end_at_ms > bucket.start_at_ms &&
    validCount(bucket.success_count) &&
    validCount(bucket.failure_count) &&
    AVAILABILITY_STATES.has(bucket.state as ProviderAvailabilityRenderState)
  );
}

function validIqBucket(bucket: ProviderIqBucket) {
  if (!bucket || typeof bucket !== "object") return false;
  return (
    validTimestamp(bucket.startAtMs) &&
    validTimestamp(bucket.endAtMs) &&
    bucket.endAtMs > bucket.startAtMs &&
    IQ_BUCKET_STATES.has(bucket.effectiveVerdict) &&
    typeof bucket.isCarryForward === "boolean" &&
    typeof bucket.hasVisualArtifact === "boolean"
  );
}

export function normalizeProviderAvailabilityTimeline(
  timeline: ProviderAvailabilityTimeline | null | undefined
) {
  if (!timeline) return null;
  if (!Number.isSafeInteger(timeline.provider_id) || timeline.provider_id <= 0) return null;
  if (!AVAILABILITY_HOURS.has(timeline.hours)) return null;
  if (timeline.bucket_count !== DESKTOP_BUCKET_COUNT) return null;
  if (timeline.bucket_minutes !== (timeline.hours * 60) / DESKTOP_BUCKET_COUNT) return null;
  if (!validCount(timeline.success_count) || !validCount(timeline.failure_count)) return null;
  if (!Array.isArray(timeline.buckets)) return null;
  if (timeline.buckets.length !== DESKTOP_BUCKET_COUNT) return null;
  if (!timeline.buckets.every(validBucket)) return null;
  if (
    timeline.buckets.some(
      (bucket, index) => index > 0 && timeline.buckets[index - 1].end_at_ms !== bucket.start_at_ms
    )
  ) {
    return null;
  }
  return timeline;
}

export function normalizeProviderIqTimeline(
  iqTimeline: ProviderIqTimeline | null | undefined,
  availability: ProviderAvailabilityTimeline
): ProviderIqTimeline | null {
  if (!iqTimeline) return null;
  if (iqTimeline.providerId !== availability.provider_id) return null;
  if (iqTimeline.hours !== availability.hours) return null;
  if (iqTimeline.bucketCount !== DESKTOP_BUCKET_COUNT) return null;
  if (iqTimeline.bucketMinutes !== (iqTimeline.hours * 60) / DESKTOP_BUCKET_COUNT) return null;
  if (!Number.isFinite(iqTimeline.activeIntervalMinutes) || iqTimeline.activeIntervalMinutes <= 0) {
    return null;
  }
  if (!Array.isArray(iqTimeline.buckets) || iqTimeline.buckets.length !== DESKTOP_BUCKET_COUNT) {
    return null;
  }
  if (!iqTimeline.buckets.every(validIqBucket)) return null;
  if (
    iqTimeline.buckets.some(
      (bucket, index) => index > 0 && iqTimeline.buckets[index - 1].endAtMs !== bucket.startAtMs
    )
  ) {
    return null;
  }
  const hasIqActivity =
    iqTimeline.isQuarantined ||
    iqTimeline.buckets.some(
      (bucket) => bucket.effectiveVerdict !== "no_data" || bucket.latestRunId != null
    );
  return hasIqActivity ? iqTimeline : null;
}

export function isIqTimelineAbnormal(iqTimeline: ProviderIqTimeline): boolean {
  if (iqTimeline.isQuarantined) return true;
  for (let index = iqTimeline.buckets.length - 1; index >= 0; index -= 1) {
    const verdict = iqTimeline.buckets[index].effectiveVerdict;
    if (verdict === "pass") return false;
    if (verdict === "degraded" || verdict === "fail") return true;
  }
  return false;
}

function stateLabel(state: ProviderAvailabilityRenderState) {
  switch (state) {
    case "healthy":
      return "高可用";
    case "degraded":
      return "可用性降级";
    case "unhealthy":
      return "低可用";
    default:
      return "无数据";
  }
}

function stateClassName(state: ProviderAvailabilityRenderState) {
  switch (state) {
    case "healthy":
      return "bg-success ring-1 ring-emerald-700/15 dark:ring-emerald-200/15";
    case "degraded":
      return "bg-warning ring-1 ring-amber-700/15 dark:ring-amber-200/15";
    case "unhealthy":
      return "bg-danger ring-1 ring-rose-800/15 dark:ring-rose-100/15";
    default:
      return "bg-surface-muted ring-1 ring-inset ring-line-subtle";
  }
}

function availabilityHalfClassName(state: ProviderAvailabilityRenderState) {
  switch (state) {
    case "healthy":
      return "bg-success";
    case "degraded":
      return "bg-warning";
    case "unhealthy":
      return "bg-danger";
    default:
      return "bg-surface-muted";
  }
}

function iqHalfClassName(state: IqBucketState, isCarryForward: boolean) {
  switch (state) {
    case "pass":
      return isCarryForward ? "bg-emerald-500/35" : "bg-emerald-500";
    case "degraded":
      return isCarryForward ? "bg-indigo-500/35" : "bg-indigo-500";
    case "fail":
      return isCarryForward ? "bg-purple-500/35" : "bg-purple-600 dark:bg-purple-500";
    case "truncated":
      return isCarryForward
        ? "bg-amber-500/10 ring-1 ring-inset ring-amber-600/25 dark:ring-amber-400/25"
        : "bg-amber-500/15 ring-1 ring-inset ring-amber-600/40 dark:ring-amber-400/40";
    case "review":
      return isCarryForward
        ? "bg-sky-600/20 ring-1 ring-inset ring-sky-700/20 dark:bg-sky-400/20 dark:ring-sky-300/20"
        : "bg-sky-600/45 ring-1 ring-inset ring-sky-700/35 dark:bg-sky-400/40 dark:ring-sky-300/35";
    case "judge_error":
      return "bg-surface-muted ring-1 ring-inset ring-line-subtle";
    default:
      return "bg-surface-muted";
  }
}

function iqVerdictTextClassName(state: IqBucketState) {
  switch (state) {
    case "pass":
      return "text-emerald-700 dark:text-emerald-300";
    case "degraded":
      return "text-indigo-700 dark:text-indigo-300";
    case "fail":
      return "text-purple-700 dark:text-purple-300";
    case "truncated":
      return "text-amber-700 dark:text-amber-300";
    case "review":
      return "text-sky-700 dark:text-sky-300";
    default:
      return "text-muted-foreground";
  }
}

function iqNonDegradationNote(state: IqBucketState): string | null {
  switch (state) {
    case "truncated":
      return "输出截断 · 未计为降智与熔断";
    case "review":
      return "待人工复核 · 未计为降智与熔断";
    default:
      return null;
  }
}

function iqHalfStyle(state: IqBucketState): CSSProperties | undefined {
  if (state === "judge_error") return JUDGE_ERROR_STRIPE_STYLE;
  if (state === "truncated") return TRUNCATED_STRIPE_STYLE;
  return undefined;
}

function bucketTooltip(bucket: ProviderAvailabilityBucket, iqBucket?: ProviderIqBucket) {
  const total = bucket.success_count + bucket.failure_count;
  const successRate = total > 0 ? `${((bucket.success_count / total) * 100).toFixed(1)}%` : "—";
  const iqLabel = iqBucket ? IQ_VERDICT_LABELS[iqBucket.effectiveVerdict] : "";
  const sampleModeLabel =
    iqBucket && iqBucket.effectiveVerdict !== "no_data"
      ? iqBucket.isCarryForward
        ? "延续"
        : "实测"
      : null;

  const iqNote = iqBucket ? iqNonDegradationNote(iqBucket.effectiveVerdict) : null;
  return (
    <div className="space-y-1.5 text-xs">
      <div className="space-y-1">
        <div className="font-medium tabular-nums text-popover-foreground">
          {TIME_FORMATTER.format(new Date(bucket.start_at_ms))} -{" "}
          {TIME_FORMATTER.format(new Date(bucket.end_at_ms))}
        </div>
        <div className="tabular-nums text-muted-foreground">
          {stateLabel(bucket.state)} · 成功 {bucket.success_count} · 失败 {bucket.failure_count}
        </div>
        <div className="tabular-nums text-muted-foreground">成功率 {successRate}</div>
      </div>
      {iqBucket ? (
        <div className="space-y-1 border-t border-line-subtle pt-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className={cn("font-medium", iqVerdictTextClassName(iqBucket.effectiveVerdict))}>
              智商：{iqLabel}
            </span>
            <span className="flex items-center gap-1.5 tabular-nums text-muted-foreground">
              {sampleModeLabel ? <span>{sampleModeLabel}</span> : null}
              {iqBucket.latestScore != null ? <span>{iqBucket.latestScore} 分</span> : null}
            </span>
          </div>
          {iqNote ? (
            <div className={cn("text-[11px] font-medium", iqVerdictTextClassName(iqBucket.effectiveVerdict))}>
              {iqNote}
            </div>
          ) : null}
          {iqBucket.latestSummary ? (
            <div className="line-clamp-2 text-muted-foreground">{iqBucket.latestSummary}</div>
          ) : null}
          {iqBucket.latestRunId != null ? (
            <div className="text-[11px] font-medium text-primary">点击查看该次详情</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ProviderAvailabilityStrip({
  timeline,
  iqTimeline = null,
  providerName,
  className,
  onSelectIqRun,
}: {
  timeline: ProviderAvailabilityTimeline | null | undefined;
  iqTimeline?: ProviderIqTimeline | null;
  providerName: string;
  className?: string;
  onSelectIqRun?: (runId: number, hasVisualArtifact: boolean) => void;
}) {
  const normalized = normalizeProviderAvailabilityTimeline(timeline);
  if (!normalized) return null;

  const normalizedIq = normalizeProviderIqTimeline(iqTimeline, normalized);
  const iqAbnormal = normalizedIq ? isIqTimelineAbnormal(normalizedIq) : false;

  return (
    <section
      aria-label={`${providerName} 过去 ${normalized.hours} 小时可用性`}
      className={cn("w-full pt-0.5 sm:basis-full", className)}
    >
      <div className="mb-1 flex items-center justify-between gap-3 text-[10.5px] text-muted-foreground/85">
        <span className="font-mono tabular-nums">{normalized.hours}h</span>
        <span className="flex min-w-0 items-center gap-2 font-mono tabular-nums">
          <span>
            成功 {normalized.success_count} · 失败 {normalized.failure_count}
          </span>
          {normalizedIq ? (
            <span
              className={cn(
                "whitespace-nowrap",
                iqAbnormal
                  ? "font-medium text-purple-600 dark:text-purple-400"
                  : "text-muted-foreground/80"
              )}
            >
              {iqAbnormal ? "异常复测" : "智商"} {normalizedIq.activeIntervalMinutes}m
            </span>
          ) : null}
        </span>
      </div>
      <div
        className="grid w-full grid-cols-[repeat(36,minmax(3px,1fr))] gap-[2px]"
        data-testid="provider-availability-cells"
      >
        {normalized.buckets.map((bucket, index) => {
          const iqBucket = normalizedIq?.buckets[index];
          const rangeLabel = `${TIME_FORMATTER.format(new Date(bucket.start_at_ms))} 至 ${TIME_FORMATTER.format(
            new Date(bucket.end_at_ms)
          )}`;
          const baseLabel = `${rangeLabel}，${stateLabel(bucket.state)}，成功 ${bucket.success_count}，失败 ${bucket.failure_count}`;

          if (!normalizedIq || !iqBucket) {
            return (
              <Tooltip
                key={`${bucket.start_at_ms}-${bucket.end_at_ms}`}
                content={bucketTooltip(bucket)}
                surface="panel"
                contentClassName="w-56"
                collisionPadding={12}
              >
                <span
                  role="img"
                  tabIndex={0}
                  aria-label={baseLabel}
                  data-state={bucket.state}
                  className={cn(
                    "block h-1.5 min-w-0 rounded-[1px] outline-none transition-[filter,box-shadow] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                    stateClassName(bucket.state)
                  )}
                />
              </Tooltip>
            );
          }

          const iqLabel = IQ_VERDICT_LABELS[iqBucket.effectiveVerdict];
          const iqSampleText =
            iqBucket.effectiveVerdict === "no_data"
              ? ""
              : iqBucket.isCarryForward
                ? "（延续）"
                : "（实测）";
          const iqNote = iqNonDegradationNote(iqBucket.effectiveVerdict);
          const iqNoteText = iqNote ? `，${iqNote}` : "";
          const scoreText = iqBucket.latestScore != null ? `，${iqBucket.latestScore} 分` : "";
          const dualLabel = `${baseLabel}；智商${iqLabel}${iqSampleText}${iqNoteText}${scoreText}`;
          const interactive = iqBucket.latestRunId != null && onSelectIqRun != null;
          const handleSelect = () => {
            if (iqBucket.latestRunId != null && onSelectIqRun) {
              onSelectIqRun(iqBucket.latestRunId, iqBucket.hasVisualArtifact);
            }
          };

          const capsuleContent = (
            <>
              <span
                data-availability-half={bucket.state}
                className={cn("block w-full flex-1", availabilityHalfClassName(bucket.state))}
              />
              <span
                data-iq-half={iqBucket.effectiveVerdict}
                data-iq-carry={iqBucket.isCarryForward ? "true" : "false"}
                style={iqHalfStyle(iqBucket.effectiveVerdict)}
                className={cn(
                  "block w-full flex-1",
                  iqHalfClassName(iqBucket.effectiveVerdict, iqBucket.isCarryForward)
                )}
              />
            </>
          );

          return (
            <Tooltip
              key={`${bucket.start_at_ms}-${bucket.end_at_ms}`}
              content={bucketTooltip(bucket, iqBucket)}
              surface="panel"
              contentClassName="w-60"
              collisionPadding={12}
            >
              {interactive ? (
                <button
                  type="button"
                  aria-label={dualLabel}
                  data-state={bucket.state}
                  data-iq-state={iqBucket.effectiveVerdict}
                  data-iq-carry={iqBucket.isCarryForward ? "true" : "false"}
                  onClick={(event) => {
                    event.stopPropagation();
                    handleSelect();
                  }}
                  className="flex h-3.5 min-w-0 cursor-pointer flex-col gap-px overflow-hidden rounded-[3px] border-0 bg-transparent p-0 outline-none transition-[filter,box-shadow] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                >
                  {capsuleContent}
                </button>
              ) : (
                <span
                  role="img"
                  tabIndex={0}
                  aria-label={dualLabel}
                  data-state={bucket.state}
                  data-iq-state={iqBucket.effectiveVerdict}
                  data-iq-carry={iqBucket.isCarryForward ? "true" : "false"}
                  className="flex h-3.5 min-w-0 flex-col gap-px overflow-hidden rounded-[3px] outline-none transition-[filter,box-shadow] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                >
                  {capsuleContent}
                </span>
              )}
            </Tooltip>
          );
        })}
      </div>
    </section>
  );
}
