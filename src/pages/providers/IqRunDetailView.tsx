import { Image as ImageIcon, Lock, LockOpen, RotateCcw } from "lucide-react";
import { IQ_JUDGE_MODE_LABELS, IQ_VERDICT_LABELS } from "../../constants/iqTest";
import type { IqRunProgressState } from "../../hooks/useIqRunProgress";
import type {
  IqCaseResult,
  IqTokenUsage,
  ProviderIqRunDetail,
  ProviderIqRunSummary,
} from "../../services/providers/iqTest";
import { Button } from "../../ui/Button";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatDurationMs } from "../../utils/formatters";
import { IqCaseFingerprintDetail } from "./IqCaseFingerprintDetail";
import { IqLiveProgressBanner } from "./IqLiveProgressBanner";
import {
  IQ_TRIGGER_LABELS,
  finishReasonBadge,
  formatIqRunTime,
  formatIqTokenCount,
  hasIqTokenBreakdown,
  verdictBadgeClass,
  verdictDotClass,
  verdictTextClass,
} from "./iqPresentation";

export function CaseObservationMeta({
  caseResult,
  requestedModel,
}: {
  caseResult: IqCaseResult;
  requestedModel: string | null;
}) {
  const reasoningChars = caseResult.reasoningChars ?? 0;
  const reasoningPreview = caseResult.reasoningPreview?.trim() || null;
  const finishReason = caseResult.finishReason?.trim() || null;
  const responseModel = caseResult.responseModel?.trim() || null;
  const caseUsage = caseResult.usage ?? null;
  const normalizedRequested = requestedModel?.trim() || null;
  const isModelMismatch = Boolean(
    responseModel && normalizedRequested && responseModel !== normalizedRequested
  );
  const finishBadge = finishReasonBadge(finishReason);

  const hasAnyMeta =
    finishBadge != null ||
    responseModel != null ||
    reasoningChars > 0 ||
    reasoningPreview != null ||
    hasIqTokenBreakdown(caseUsage);
  if (!hasAnyMeta) return null;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] tabular-nums text-muted-foreground">
        {finishBadge ? <span className={finishBadge.className}>{finishBadge.label}</span> : null}
        {responseModel ? (
          <span
            className={cn(
              isModelMismatch
                ? "rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300"
                : null
            )}
          >
            响应模型：{responseModel}
            {isModelMismatch ? "（与请求不同）" : ""}
          </span>
        ) : null}
        {reasoningChars > 0 ? <span>思考 {formatIqTokenCount(reasoningChars)} 字</span> : null}
        {hasIqTokenBreakdown(caseUsage) ? (
          <span>
            输入 {formatIqTokenCount(caseUsage.inputTokens)} · 输出{" "}
            {formatIqTokenCount(caseUsage.outputTokens)} · 思考{" "}
            {formatIqTokenCount(caseUsage.reasoningTokens)} · 缓存{" "}
            {formatIqTokenCount(caseUsage.cacheReadTokens)} · 总计{" "}
            {formatIqTokenCount(caseUsage.totalTokens)}
          </span>
        ) : null}
      </div>

      {reasoningPreview ? (
        <details className="rounded-md border border-line-subtle bg-surface-inset/50 px-2.5 py-1.5 text-xs">
          <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35">
            思考片段{reasoningChars > 0 ? `（${formatIqTokenCount(reasoningChars)} 字）` : ""}
          </summary>
          <pre className="mt-1.5 whitespace-pre-wrap break-words border-t border-line-subtle/70 pt-1.5 font-mono text-[11px] leading-relaxed text-foreground">
            {reasoningPreview}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

export type IqRunDetailViewProps = {
  detail: ProviderIqRunDetail;
  casePromptByUuid: ReadonlyMap<string, string>;
  sourceLabel?: string;
  showDuration?: boolean;
  protectPending?: boolean;
  retestPending?: boolean;
  retestDisabled?: boolean;
  retestDisabledReason?: string;
  retestProgress?: IqRunProgressState | null;
  showRetestBanner?: boolean;
  retestError?: string | null;
  galleryActionLabel?: string;
  onToggleProtected: (summary: ProviderIqRunSummary) => void;
  onRetest: (runId: number) => void;
  onJumpToGallery?: (runId: number) => void;
};

export function IqRunDetailView({
  detail,
  casePromptByUuid,
  sourceLabel,
  showDuration = false,
  protectPending = false,
  retestPending = false,
  retestDisabled = false,
  retestDisabledReason,
  retestProgress = null,
  showRetestBanner = false,
  retestError = null,
  galleryActionLabel = "查看画作",
  onToggleProtected,
  onRetest,
  onJumpToGallery,
}: IqRunDetailViewProps) {
  const { summary } = detail;
  const activeRunUsage: IqTokenUsage = {
    inputTokens: summary.inputTokens,
    outputTokens: summary.outputTokens,
    reasoningTokens: summary.reasoningTokens,
    cacheReadTokens: summary.cacheReadTokens,
    totalTokens: summary.totalTokens,
  };
  const durationMs =
    Number.isFinite(summary.finishedAtMs) && Number.isFinite(summary.startedAtMs)
      ? Math.max(0, summary.finishedAtMs - summary.startedAtMs)
      : null;
  const hasArtifacts = detail.artifacts.length > 0 || summary.hasVisualArtifact;

  return (
    <div className="space-y-4">
      <div className="space-y-2.5 border-b border-line-subtle pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                aria-hidden="true"
                className={cn("h-2 w-2 rounded-full", verdictDotClass(summary.overallVerdict))}
              />
              <span className={cn("text-sm font-semibold", verdictTextClass(summary.overallVerdict))}>
                {IQ_VERDICT_LABELS[summary.overallVerdict]}
              </span>
              {summary.overallScore != null ? (
                <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                  {summary.overallScore} 分
                </span>
              ) : null}
              {sourceLabel ? (
                <span className="max-w-full truncate rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                  {sourceLabel}
                </span>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {IQ_TRIGGER_LABELS[summary.triggerSource]}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
              <span>{formatIqRunTime(summary.finishedAtMs)}</span>
              {showDuration && durationMs != null ? (
                <span>耗时 {formatDurationMs(durationMs)}</span>
              ) : null}
              {summary.testedModel ? <span>模型：{summary.testedModel}</span> : null}
            </div>
            {summary.summary ? (
              <div className="text-xs text-muted-foreground">{summary.summary}</div>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              aria-pressed={summary.isProtected}
              disabled={protectPending}
              onClick={() => onToggleProtected(summary)}
            >
              {summary.isProtected ? (
                <Lock
                  className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
              ) : (
                <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {summary.isProtected ? "已保护" : "保护锁定"}
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              disabled={retestPending || retestDisabled}
              title={
                retestDisabled
                  ? (retestDisabledReason ?? "此历史记录没有原始运行条件，无法按原条件复测")
                  : "按原始模型、题组、思考档位与模拟模式重新测试"
              }
              onClick={() => onRetest(summary.id)}
            >
              {retestPending ? (
                <span aria-hidden="true" className="inline-flex">
                  <Spinner size="sm" />
                </span>
              ) : (
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              原条件复测
            </Button>

            {hasArtifacts && onJumpToGallery ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                onClick={() => onJumpToGallery(summary.id)}
              >
                <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {galleryActionLabel}
              </Button>
            ) : null}
          </div>
        </div>

        {hasIqTokenBreakdown(activeRunUsage) ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            <span>输入 {formatIqTokenCount(activeRunUsage.inputTokens)}</span>
            <span>输出 {formatIqTokenCount(activeRunUsage.outputTokens)}</span>
            <span>思考 {formatIqTokenCount(activeRunUsage.reasoningTokens)}</span>
            <span>缓存 {formatIqTokenCount(activeRunUsage.cacheReadTokens)}</span>
            <span className="font-medium text-foreground">
              总计 {formatIqTokenCount(activeRunUsage.totalTokens)} Token
            </span>
          </div>
        ) : null}

        {showRetestBanner || retestPending ? (
          <IqLiveProgressBanner
            progress={retestProgress}
            externalRunning={retestPending}
            externalStepLabel="准备复测"
          />
        ) : null}

        {retestError ? (
          <div role="alert" className="break-words text-xs text-rose-700 dark:text-rose-300">
            复测失败：{retestError}
          </div>
        ) : null}
      </div>

      <div className="divide-y divide-line-subtle">
        {detail.caseResults.map((caseResult) => {
          const prompt = casePromptByUuid.get(caseResult.caseUuid);
          const badgeClass = verdictBadgeClass(caseResult.verdict);
          return (
            <article key={caseResult.caseUuid} className="space-y-2.5 py-3.5 first:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-foreground">
                  {caseResult.caseName}
                </span>
                <span className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span className="rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-muted-foreground">
                    {IQ_JUDGE_MODE_LABELS[caseResult.judgeMode]}
                  </span>
                  <span
                    className={cn(
                      "font-medium",
                      badgeClass ?? verdictTextClass(caseResult.verdict)
                    )}
                  >
                    {IQ_VERDICT_LABELS[caseResult.verdict]}
                  </span>
                  {caseResult.score != null ? (
                    <span className="text-foreground">{caseResult.score} 分</span>
                  ) : null}
                </span>
              </div>

              <CaseObservationMeta
                caseResult={caseResult}
                requestedModel={summary.testedModel}
              />

              {caseResult.fingerprint ? (
                <IqCaseFingerprintDetail fingerprint={caseResult.fingerprint} />
              ) : null}

              {caseResult.reason ? (
                <div className="text-xs text-muted-foreground">
                  判定说明：{caseResult.reason}
                </div>
              ) : null}

              {prompt ? (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-muted-foreground">题目 Prompt</div>
                  <div className="whitespace-pre-wrap break-words rounded-md border border-line-subtle bg-surface-inset/60 px-2.5 py-2 text-xs text-foreground/90">
                    {prompt}
                  </div>
                </div>
              ) : null}

              <div className="space-y-1">
                <div className="text-[11px] font-medium text-muted-foreground">模型原始回答</div>
                <pre className="whitespace-pre-wrap break-words rounded-md border border-line-subtle bg-surface-inset p-2.5 font-mono text-[11.5px] leading-relaxed text-foreground">
                  {caseResult.responseText || "（空响应）"}
                </pre>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
