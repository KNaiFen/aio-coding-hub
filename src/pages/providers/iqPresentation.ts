import { IQ_REASONING_EFFORT_LABELS, IQ_TEST_LIMITS } from "../../constants/iqTest";
import type { IqTokenUsage, IqTriggerSource, IqVerdict } from "../../services/providers/iqTest";

const REASONING_EFFORT_SET = new Set<string>(IQ_TEST_LIMITS.reasoningEfforts);

function isKnownReasoningEffort(
  value: string
): value is (typeof IQ_TEST_LIMITS.reasoningEfforts)[number] {
  return REASONING_EFFORT_SET.has(value);
}

export function formatIqReasoningEffort(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "默认";
  return isKnownReasoningEffort(trimmed) ? IQ_REASONING_EFFORT_LABELS[trimmed] : trimmed;
}

export function formatIqReasoningEffortWithKey(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  return isKnownReasoningEffort(trimmed)
    ? `${trimmed}（${IQ_REASONING_EFFORT_LABELS[trimmed]}）`
    : trimmed;
}

export const IQ_TRIGGER_LABELS: Record<IqTriggerSource, string> = {
  scheduled: "定时",
  manual: "手动",
  abnormal_retry: "异常复测",
};

export const IQ_RUN_TIME_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function formatIqTokenCount(count: number): string {
  return Number.isFinite(count) ? count.toLocaleString("zh-CN") : "0";
}

export function hasIqTokenBreakdown(usage: IqTokenUsage | null | undefined): usage is IqTokenUsage {
  return (
    usage != null &&
    (usage.inputTokens > 0 ||
      usage.outputTokens > 0 ||
      usage.reasoningTokens > 0 ||
      usage.cacheReadTokens > 0 ||
      usage.totalTokens > 0)
  );
}

export function formatIqRunTime(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return "—";
  return IQ_RUN_TIME_FORMATTER.format(new Date(timestampMs));
}

export function formatIqActiveElapsed(startedAtMs: number, nowMs: number): string {
  if (!Number.isFinite(startedAtMs) || startedAtMs <= 0 || !Number.isFinite(nowMs)) return "—";
  const totalSeconds = Math.floor(Math.max(0, nowMs - startedAtMs) / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}m${String(seconds).padStart(2, "0")}s`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  return `${hours}h${String(minutes).padStart(2, "0")}m`;
}

export function formatIqActiveStepCounter(stepIndex: number, stepTotal: number): string | null {
  if (!Number.isFinite(stepTotal) || stepTotal <= 0) return null;
  const total = Math.floor(stepTotal);
  if (Number.isFinite(stepIndex) && stepIndex > 0) {
    return `第 ${Math.min(Math.floor(stepIndex), total)}/${total} 题`;
  }
  return `共 ${total} 题`;
}

export type PendingCompletedActiveRun = {
  providerId: number;
  startedAtMs: number;
  droppedAtMs: number;
};

export function findCompletedRunAfterActive<
  T extends { id: number; providerId: number; startedAtMs: number; finishedAtMs: number },
>(
  summaries: readonly T[],
  pending: PendingCompletedActiveRun
): { fresh: T | null; fallback: T | null } {
  const providerRuns = summaries.filter((item) => item.providerId === pending.providerId);
  if (providerRuns.length === 0) return { fresh: null, fallback: null };

  const byNewest = (a: T, b: T) => {
    const finDiff =
      (Number.isFinite(b.finishedAtMs) ? b.finishedAtMs : 0) -
      (Number.isFinite(a.finishedAtMs) ? a.finishedAtMs : 0);
    if (finDiff !== 0) return finDiff;
    return b.id - a.id;
  };

  const freshRuns = providerRuns.filter(
    (item) =>
      (Number.isFinite(item.finishedAtMs) && item.finishedAtMs >= pending.startedAtMs) ||
      (Number.isFinite(item.startedAtMs) && item.startedAtMs >= pending.startedAtMs)
  );
  if (freshRuns.length > 0) {
    const matched = [...freshRuns].sort(byNewest)[0];
    return { fresh: matched, fallback: matched };
  }
  return { fresh: null, fallback: [...providerRuns].sort(byNewest)[0] };
}

export function formatIqShortSha(sha: string | null | undefined): string {
  const trimmed = sha?.trim() ?? "";
  if (!trimmed) return "—";
  return trimmed.length > 12 ? `${trimmed.slice(0, 12)}…` : trimmed;
}

export function formatIqProbability(probability: number | null | undefined): string | null {
  if (probability == null || !Number.isFinite(probability)) return null;
  const clamped = Math.max(0, Math.min(1, probability));
  return `${(clamped * 100).toFixed(1)}%`;
}

export function formatIqScore(score: number): string {
  return Number.isFinite(score) ? score.toFixed(2) : "—";
}

export function verdictDotClass(verdict: IqVerdict): string {
  switch (verdict) {
    case "pass":
      return "bg-emerald-500";
    case "degraded":
      return "bg-indigo-500";
    case "fail":
      return "bg-purple-600 dark:bg-purple-500";
    case "truncated":
      return "bg-amber-500";
    case "review":
      return "bg-sky-500";
    default:
      return "bg-muted-foreground/60";
  }
}

export function verdictTextClass(verdict: IqVerdict): string {
  switch (verdict) {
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

export function verdictBadgeClass(verdict: IqVerdict): string | null {
  if (verdict === "truncated") {
    return "rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300";
  }
  if (verdict === "review") {
    return "rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 text-sky-700 dark:text-sky-300";
  }
  return null;
}

export function finishReasonBadge(finishReason: string | null): { label: string; className: string } | null {
  const trimmed = finishReason?.trim() ?? "";
  if (!trimmed) return null;
  if (trimmed === "length" || trimmed === "max_tokens") {
    return {
      label: `截断 · ${trimmed}`,
      className:
        "rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300",
    };
  }
  if (trimmed === "content_filter") {
    return {
      label: "安全拦截 · content_filter",
      className:
        "rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-rose-700 dark:text-rose-300",
    };
  }
  return null;
}
