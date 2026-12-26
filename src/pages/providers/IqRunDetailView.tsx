import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Copy, Image as ImageIcon, Lock, LockOpen, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { IQ_JUDGE_MODE_LABELS, IQ_VERDICT_LABELS } from "../../constants/iqTest";
import type { IqRunProgressState } from "../../hooks/useIqRunProgress";
import { copyText } from "../../services/clipboard";
import type {
  IqCaseResult,
  IqTokenUsage,
  ProviderIqArtifactView,
  ProviderIqRunDetail,
  ProviderIqRunSummary,
} from "../../services/providers/iqTest";
import { Button } from "../../ui/Button";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatDurationMs } from "../../utils/formatters";
import { IqArtifactStage, type IqArtifactStageViewMode } from "./IqArtifactStage";
import { IqCaseFingerprintDetail } from "./IqCaseFingerprintDetail";
import { IqLiveProgressBanner } from "./IqLiveProgressBanner";
import {
  IQ_TRIGGER_LABELS,
  finishReasonBadge,
  formatIqReasoningEffortWithKey,
  formatIqRunTime,
  formatIqTokenCount,
  hasIqTokenBreakdown,
  verdictBadgeClass,
  verdictDotClass,
  verdictTextClass,
} from "./iqPresentation";

const RESPONSE_COLLAPSE_MAX_LINES = 6;
const RESPONSE_COLLAPSE_MAX_CHARS = 360;

function formatResponseSize(bytes: number): string {
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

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

function CollapsibleModelResponse({ responseText }: { responseText: string }) {
  const [expanded, setExpanded] = useState(false);
  const displayText = responseText || "（空响应）";
  const lineCount = responseText ? responseText.split(/\r?\n/).length : 0;
  const charCount = responseText.length;
  const isLong =
    Boolean(responseText) &&
    (lineCount > RESPONSE_COLLAPSE_MAX_LINES || charCount > RESPONSE_COLLAPSE_MAX_CHARS);
  const byteSize = responseText ? new TextEncoder().encode(responseText).length : 0;

  return (
    <div className="rounded bg-surface-inset px-2.5 py-2">
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">模型原始回答</span>
          {isLong ? (
            <span className="font-mono text-[10.5px] tabular-nums">
              {lineCount} 行 · {formatResponseSize(byteSize)}
            </span>
          ) : null}
        </div>
        {responseText ? (
          <button
            type="button"
            className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
            onClick={() => {
              void copyText(responseText).then(
                () => toast("回答内容已复制"),
                () => toast("复制回答失败")
              );
            }}
          >
            <Copy className="h-3 w-3" aria-hidden="true" />
            复制
          </button>
        ) : null}
      </div>

      <div className="relative">
        <pre
          className={cn(
            "whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-foreground",
            isLong && !expanded && "max-h-[92px] overflow-hidden"
          )}
        >
          {displayText}
        </pre>
        {isLong && !expanded ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-b from-transparent to-[hsl(var(--surface-inset))]"
          />
        ) : null}
      </div>

      {isLong ? (
        <button
          type="button"
          aria-expanded={expanded}
          className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <>
              收起回答
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
            </>
          ) : (
            <>
              展开全部回答（{lineCount} 行）
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}

function InlineCaseArtifactPreview({ artifact }: { artifact: ProviderIqArtifactView }) {
  const [viewMode, setViewMode] = useState<IqArtifactStageViewMode>("render");
  const [replayVersion, setReplayVersion] = useState(0);

  return (
    <IqArtifactStage
      artifact={artifact}
      embedded
      viewMode={viewMode}
      replayVersion={replayVersion}
      onReplayStage={() => setReplayVersion((version) => version + 1)}
      onViewModeChange={setViewMode}
      stageHeightClassName="h-[300px] sm:h-[360px]"
    />
  );
}

export function IqCaseResultRow({
  index,
  caseResult,
  requestedModel,
  prompt,
  artifact = null,
}: {
  index: number;
  caseResult: IqCaseResult;
  requestedModel: string | null;
  prompt?: string;
  artifact?: ProviderIqArtifactView | null;
}) {
  const badgeClass = verdictBadgeClass(caseResult.verdict);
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
  const hasTelemetry =
    finishBadge != null ||
    responseModel != null ||
    reasoningChars > 0 ||
    hasIqTokenBreakdown(caseUsage);
  const rawResponseLineCount = caseResult.responseText
    ? caseResult.responseText.split(/\r?\n/).length
    : 0;
  const hasCollapsedRawResponse = Boolean(artifact && caseResult.responseText);

  return (
    <article className="py-3 first:pt-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <span
            className={cn(
              "inline-block min-w-[20px] font-mono text-[11.5px] font-semibold tabular-nums",
              verdictTextClass(caseResult.verdict)
            )}
          >
            #{index + 1}
          </span>
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-foreground">
            {caseResult.caseName}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium",
              badgeClass ?? verdictTextClass(caseResult.verdict)
            )}
          >
            <span
              aria-hidden="true"
              className={cn("h-1.5 w-1.5 rounded-full", verdictDotClass(caseResult.verdict))}
            />
            {IQ_VERDICT_LABELS[caseResult.verdict]}
            {caseResult.score != null ? (
              <span className="font-mono tabular-nums">{caseResult.score} 分</span>
            ) : null}
          </span>
          <span className="whitespace-nowrap text-[11px] text-muted-foreground">
            {IQ_JUDGE_MODE_LABELS[caseResult.judgeMode]}
          </span>
        </div>

        {hasTelemetry ? (
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            {finishBadge ? <span className={finishBadge.className}>{finishBadge.label}</span> : null}
            {responseModel ? (
              <span
                className={cn(
                  isModelMismatch
                    ? "rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-px text-amber-700 dark:text-amber-300"
                    : null
                )}
              >
                响应模型：{responseModel}
                {isModelMismatch ? "（与请求不同）" : ""}
              </span>
            ) : null}
            {hasIqTokenBreakdown(caseUsage) ? (
              <span>
                输入 {formatIqTokenCount(caseUsage.inputTokens)} · 输出{" "}
                {formatIqTokenCount(caseUsage.outputTokens)}
                {caseUsage.reasoningTokens > 0
                  ? ` · 思考 ${formatIqTokenCount(caseUsage.reasoningTokens)}`
                  : ""}
                {caseUsage.cacheReadTokens > 0
                  ? ` · 缓存 ${formatIqTokenCount(caseUsage.cacheReadTokens)}`
                  : ""}
                {" · "}总计 {formatIqTokenCount(caseUsage.totalTokens)}
              </span>
            ) : null}
            {reasoningChars > 0 && !reasoningPreview ? (
              <span>思考 {formatIqTokenCount(reasoningChars)} 字</span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-1.5 space-y-2 pl-[28px]">
        {caseResult.fingerprint ? (
          <IqCaseFingerprintDetail fingerprint={caseResult.fingerprint} />
        ) : null}

        {caseResult.reason ? (
          <div className="text-xs leading-relaxed text-secondary-foreground">
            <span className="mr-1.5 font-medium text-muted-foreground">判定说明：</span>
            {caseResult.reason}
          </div>
        ) : null}

        {artifact ? (
          <InlineCaseArtifactPreview key={artifact.id} artifact={artifact} />
        ) : (
          <CollapsibleModelResponse responseText={caseResult.responseText} />
        )}

        {prompt || reasoningPreview || hasCollapsedRawResponse ? (
          <div className="flex flex-wrap items-start gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
            {prompt ? (
              <details className="min-w-0 max-w-full">
                <summary className="cursor-pointer select-none font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35">
                  题目 Prompt
                </summary>
                <div className="mt-1.5 whitespace-pre-wrap break-words border-l-2 border-line-subtle pl-2.5 text-xs leading-relaxed text-foreground/90">
                  {prompt}
                </div>
              </details>
            ) : null}
            {reasoningPreview ? (
              <details className="min-w-0 max-w-full">
                <summary className="cursor-pointer select-none font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35">
                  思考片段{reasoningChars > 0 ? `（${formatIqTokenCount(reasoningChars)} 字）` : ""}
                </summary>
                <pre className="mt-1.5 whitespace-pre-wrap break-words border-l-2 border-line-subtle pl-2.5 font-mono text-[11px] leading-relaxed text-foreground">
                  {reasoningPreview}
                </pre>
              </details>
            ) : null}
            {hasCollapsedRawResponse ? (
              <details className="min-w-0 max-w-full">
                <summary className="cursor-pointer select-none font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35">
                  模型原始回答（{rawResponseLineCount} 行）
                </summary>
                <div className="mt-1.5 space-y-1 border-l-2 border-line-subtle pl-2.5">
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
                      onClick={() => {
                        void copyText(caseResult.responseText).then(
                          () => toast("回答内容已复制"),
                          () => toast("复制回答失败")
                        );
                      }}
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      复制
                    </button>
                  </div>
                  <pre className="max-h-[260px] overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground scrollbar-overlay">
                    {caseResult.responseText}
                  </pre>
                </div>
              </details>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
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
  const reasoningEffortLabel = formatIqReasoningEffortWithKey(detail.reasoningEffort);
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
  const artifactByCaseUuid = useMemo(() => {
    const map = new Map<string, ProviderIqArtifactView>();
    for (const artifact of detail.artifacts) {
      if (!map.has(artifact.caseUuid)) {
        map.set(artifact.caseUuid, artifact);
      }
    }
    return map;
  }, [detail.artifacts]);

  return (
    <div className="space-y-1">
      <div className="space-y-2 border-b border-line-subtle pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                aria-hidden="true"
                className={cn("h-2 w-2 rounded-full", verdictDotClass(summary.overallVerdict))}
              />
              <span className={cn("text-[13px] font-semibold", verdictTextClass(summary.overallVerdict))}>
                {IQ_VERDICT_LABELS[summary.overallVerdict]}
              </span>
              {summary.overallScore != null ? (
                <span className="font-mono text-[13px] font-semibold tabular-nums text-foreground">
                  {summary.overallScore} 分
                </span>
              ) : null}
              {sourceLabel ? (
                <span className="max-w-full truncate rounded bg-surface-inset px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                  {sourceLabel}
                </span>
              ) : null}
              <span className="text-[11.5px] text-muted-foreground">
                {IQ_TRIGGER_LABELS[summary.triggerSource]} · 共 {detail.caseResults.length} 题
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
              <span>{formatIqRunTime(summary.finishedAtMs)}</span>
              {showDuration && durationMs != null ? (
                <>
                  <span aria-hidden="true" className="text-line-strong">
                    ·
                  </span>
                  <span>耗时 {formatDurationMs(durationMs)}</span>
                </>
              ) : null}
              {summary.testedModel ? (
                <>
                  <span aria-hidden="true" className="text-line-strong">
                    ·
                  </span>
                  <span>模型 {summary.testedModel}</span>
                </>
              ) : null}
              {reasoningEffortLabel ? (
                <>
                  <span aria-hidden="true" className="text-line-strong">
                    ·
                  </span>
                  <span>思考 {reasoningEffortLabel}</span>
                </>
              ) : null}
              {hasIqTokenBreakdown(activeRunUsage) ? (
                <>
                  <span aria-hidden="true" className="text-line-strong">
                    ·
                  </span>
                  <span>
                    入 {formatIqTokenCount(activeRunUsage.inputTokens)} / 出{" "}
                    {formatIqTokenCount(activeRunUsage.outputTokens)}
                    {activeRunUsage.reasoningTokens > 0
                      ? ` / 思 ${formatIqTokenCount(activeRunUsage.reasoningTokens)}`
                      : ""}
                    {activeRunUsage.cacheReadTokens > 0
                      ? ` / 缓 ${formatIqTokenCount(activeRunUsage.cacheReadTokens)}`
                      : ""}{" "}
                    / 总{" "}
                    <span className="font-medium text-foreground">
                      {formatIqTokenCount(activeRunUsage.totalTokens)} tok
                    </span>
                  </span>
                </>
              ) : null}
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
        {detail.caseResults.map((caseResult, index) => (
          <IqCaseResultRow
            key={`${summary.id}-${caseResult.caseUuid}`}
            index={index}
            caseResult={caseResult}
            requestedModel={summary.testedModel}
            prompt={casePromptByUuid.get(caseResult.caseUuid)}
            artifact={artifactByCaseUuid.get(caseResult.caseUuid) ?? null}
          />
        ))}
      </div>
    </div>
  );
}
