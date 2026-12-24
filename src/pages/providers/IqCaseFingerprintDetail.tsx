import { IQ_FINGERPRINT_DECISION_LABELS } from "../../constants/iqTest";
import type {
  IqCaseFingerprintResult,
  ProviderIqFingerprintCandidate,
} from "../../services/providers/iqTest";
import { cn } from "../../utils/cn";
import { formatIqProbability, formatIqScore } from "./iqPresentation";

function computeCandidateBarWidths(
  candidates: ProviderIqFingerprintCandidate[],
  useProbability: boolean
): number[] {
  if (useProbability) {
    return candidates.map((item) => {
      if (item.probability == null || !Number.isFinite(item.probability)) return 0;
      return Math.max(0, Math.min(100, item.probability * 100));
    });
  }
  const finiteScores = candidates
    .map((item) => item.score)
    .filter((value) => Number.isFinite(value));
  if (finiteScores.length === 0) return candidates.map(() => 0);
  const minScore = Math.min(...finiteScores);
  const maxScore = Math.max(...finiteScores);
  const span = maxScore - minScore;
  if (span <= 1e-9) return candidates.map((item) => (Number.isFinite(item.score) ? 100 : 0));
  return candidates.map((item) => {
    if (!Number.isFinite(item.score)) return 0;
    return Math.max(12, Math.min(100, 12 + ((item.score - minScore) / span) * 88));
  });
}

function getMatchStatus(matchedExpected: boolean | null): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  if (matchedExpected === true) {
    return {
      label: "匹配预期",
      dotClass: "bg-emerald-500",
      badgeClass:
        "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    };
  }
  if (matchedExpected === false) {
    return {
      label: "与预期不符",
      dotClass: "bg-purple-600 dark:bg-purple-500",
      badgeClass:
        "border-purple-500/35 bg-purple-500/10 text-purple-700 dark:text-purple-300",
    };
  }
  return {
    label: "仅观测待复核",
    dotClass: "bg-sky-500",
    badgeClass: "border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  };
}

export function IqCaseFingerprintDetail({
  fingerprint,
}: {
  fingerprint: IqCaseFingerprintResult;
}) {
  const status = getMatchStatus(fingerprint.matchedExpected);
  const confidenceText = formatIqProbability(fingerprint.confidence);
  const confidencePct =
    fingerprint.confidence != null && Number.isFinite(fingerprint.confidence)
      ? fingerprint.confidence * 100
      : null;
  const belowThreshold = confidencePct != null && confidencePct < fingerprint.minConfidence;
  const topCandidates = fingerprint.topK.slice(0, 3);
  const hasCalibratedProbabilities = topCandidates.some((item) => item.probability != null);
  const barWidths = computeCandidateBarWidths(topCandidates, hasCalibratedProbabilities);

  const predictedModelLabel =
    fingerprint.predictedModelName || fingerprint.predictedModelId || "无匹配";
  const showPredictedModelId =
    Boolean(fingerprint.predictedModelId) &&
    fingerprint.predictedModelId !== fingerprint.predictedModelName;
  const predictedFamilyLabel =
    fingerprint.predictedFamilyName || fingerprint.predictedFamilyId || "—";

  return (
    <section
      aria-label="模型指纹结果明细"
      data-testid="case-fingerprint-detail"
      className="space-y-2.5 border-y border-line-subtle bg-surface-inset/35 px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium",
              status.badgeClass
            )}
          >
            <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", status.dotClass)} />
            {status.label}
          </span>
          <span className="whitespace-nowrap rounded border border-line-subtle bg-surface-panel px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {IQ_FINGERPRINT_DECISION_LABELS[fingerprint.decision]}
          </span>
          <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
            {fingerprint.validSamples}/{fingerprint.totalSamples} 有效采样
          </span>
        </div>

        <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
          参考库 {fingerprint.bankVersion || "—"}
        </span>
      </div>

      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 border-t border-line-subtle/70 pt-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0">
          <dt className="text-[11px] text-muted-foreground">预期目标</dt>
          <dd
            title={fingerprint.expectedTarget ?? undefined}
            className="mt-0.5 truncate font-mono text-[11.5px] font-medium text-foreground"
          >
            {fingerprint.expectedTarget || "未配置（仅观测）"}
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="text-[11px] text-muted-foreground">最高匹配模型</dt>
          <dd
            title={fingerprint.predictedModelId ?? predictedModelLabel}
            className="mt-0.5 truncate text-[11.5px] font-semibold text-foreground"
          >
            {predictedModelLabel}
          </dd>
          {showPredictedModelId ? (
            <div className="truncate font-mono text-[10.5px] text-muted-foreground">
              {fingerprint.predictedModelId}
            </div>
          ) : null}
        </div>

        <div className="min-w-0">
          <dt className="text-[11px] text-muted-foreground">所属家族</dt>
          <dd
            title={fingerprint.predictedFamilyId ?? predictedFamilyLabel}
            className="mt-0.5 truncate text-[11.5px] font-medium text-foreground"
          >
            {predictedFamilyLabel}
          </dd>
        </div>

        <div className="min-w-0">
          <dt className="text-[11px] text-muted-foreground">校准置信度</dt>
          <dd className="mt-0.5 flex flex-wrap items-baseline gap-1.5 font-mono tabular-nums">
            <span
              className={cn(
                "text-[12px] font-semibold",
                belowThreshold
                  ? "text-amber-700 dark:text-amber-300"
                  : "text-foreground"
              )}
            >
              {confidenceText ?? "—"}
            </span>
            <span className="text-[10.5px] text-muted-foreground">
              门槛 {fingerprint.minConfidence}%
            </span>
          </dd>
        </div>
      </dl>

      {topCandidates.length > 0 ? (
        <div className="space-y-1.5 border-t border-line-subtle/70 pt-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>Top-{topCandidates.length} 候选</span>
            <span>{hasCalibratedProbabilities ? "校准概率" : "未校准排序分"}</span>
          </div>
          <ol className="divide-y divide-line-subtle/60">
            {topCandidates.map((candidate, index) => {
              const probLabel = formatIqProbability(candidate.probability);
              const scoreLabel = formatIqScore(candidate.score);
              const barWidth = barWidths[index] ?? 0;
              const isTop = index === 0;
              return (
                <li
                  key={`${candidate.modelId}-${index}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span
                        className={cn(
                          "truncate text-[11.5px]",
                          isTop
                            ? "font-semibold text-foreground"
                            : "font-medium text-foreground/90"
                        )}
                      >
                        {candidate.modelName}
                      </span>
                      <span className="shrink-0 truncate text-[10.5px] text-muted-foreground">
                        {candidate.familyName}
                      </span>
                    </div>
                    <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        aria-hidden="true"
                        className={cn(
                          "h-full rounded-full transition-[width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                          isTop ? "bg-primary" : "bg-foreground/30 dark:bg-foreground/35"
                        )}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[11px] tabular-nums text-foreground">
                    {hasCalibratedProbabilities ? (probLabel ?? scoreLabel) : scoreLabel}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
