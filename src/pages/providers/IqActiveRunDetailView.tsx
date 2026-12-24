import { useEffect, useMemo, useState } from "react";
import { IQ_JUDGE_MODE_LABELS, IQ_VERDICT_LABELS } from "../../constants/iqTest";
import type { IqRunProgressState } from "../../hooks/useIqRunProgress";
import type { ActiveIqRunSnapshot } from "../../services/providers/iqTest";
import { cn } from "../../utils/cn";
import { IqCaseFingerprintDetail } from "./IqCaseFingerprintDetail";
import { IqLiveProgressBanner } from "./IqLiveProgressBanner";
import { CaseObservationMeta } from "./IqRunDetailView";
import {
  IQ_TRIGGER_LABELS,
  formatIqActiveStepCounter,
  formatIqRunTime,
  verdictBadgeClass,
  verdictTextClass,
} from "./iqPresentation";

const ACTIVE_DETAIL_TICK_MS = 100;

export type IqActiveRunDetailViewProps = {
  run: ActiveIqRunSnapshot;
  sourceLabel?: string;
  casePromptByUuid?: ReadonlyMap<string, string>;
};

export function IqActiveRunDetailView({
  run,
  sourceLabel,
  casePromptByUuid,
}: IqActiveRunDetailViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, ACTIVE_DETAIL_TICK_MS);
    return () => window.clearInterval(timer);
  }, [run.providerId, run.startedAtMs]);

  const safeStartedAtMs =
    Number.isFinite(run.startedAtMs) && run.startedAtMs > 0 ? run.startedAtMs : 0;
  const elapsedMs = safeStartedAtMs > 0 ? Math.max(0, nowMs - safeStartedAtMs) : 0;
  const stepCounter = formatIqActiveStepCounter(run.stepIndex, run.stepTotal);

  const liveProgressState: IqRunProgressState = useMemo(
    () => ({
      event: {
        providerId: run.providerId,
        kind: "iq_run",
        phase: run.phase,
        stepIndex: run.stepIndex,
        stepTotal: run.stepTotal,
        stepLabel: run.stepLabel,
        startedAtMs: safeStartedAtMs,
        activeTraceId: run.activeTraceId,
        completedTokens: run.completedTokens,
        done: false,
        triggerSource: run.triggerSource,
      },
      isRunning: true,
      hasError: run.phase === "error",
      elapsedMs,
    }),
    [
      elapsedMs,
      run.activeTraceId,
      run.completedTokens,
      run.phase,
      run.providerId,
      run.stepIndex,
      run.stepLabel,
      run.stepTotal,
      run.triggerSource,
      safeStartedAtMs,
    ]
  );

  const completedCases = run.completedCases;

  return (
    <section
      aria-label="进行中的智商测试详情"
      data-testid="iq-active-run-detail"
      className="space-y-4"
    >
      <div className="space-y-2 border-b border-line-subtle pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
          />
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary">
            测试中
          </span>
          {sourceLabel ? (
            <span className="max-w-full truncate rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[11px] font-medium text-foreground">
              {sourceLabel}
            </span>
          ) : null}
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {IQ_TRIGGER_LABELS[run.triggerSource]}
          </span>
          {stepCounter ? (
            <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
              {stepCounter}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
          <span>
            {safeStartedAtMs > 0 ? `开始于 ${formatIqRunTime(safeStartedAtMs)}` : "开始时间待同步"}
          </span>
          {run.testedModel ? <span>模型：{run.testedModel}</span> : null}
        </div>
      </div>

      <IqLiveProgressBanner progress={liveProgressState} />

      {completedCases.length > 0 ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-line-subtle pb-2">
            <h3 className="text-xs font-semibold text-foreground">已完成的阶段题目</h3>
            <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
              已完成 {completedCases.length} 题
            </span>
          </div>

          <div className="divide-y divide-line-subtle">
            {completedCases.map((caseResult, index) => {
              const prompt = casePromptByUuid?.get(caseResult.caseUuid);
              const badgeClass = verdictBadgeClass(caseResult.verdict);
              return (
                <article
                  key={`${caseResult.caseUuid}-${index}`}
                  className="space-y-2.5 py-3.5 first:pt-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-foreground">
                      {caseResult.caseName}
                    </span>
                    <span className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span className="whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-muted-foreground">
                        {IQ_JUDGE_MODE_LABELS[caseResult.judgeMode]}
                      </span>
                      <span
                        className={cn(
                          "whitespace-nowrap font-medium",
                          badgeClass ?? verdictTextClass(caseResult.verdict)
                        )}
                      >
                        {IQ_VERDICT_LABELS[caseResult.verdict]}
                      </span>
                      {caseResult.score != null ? (
                        <span className="whitespace-nowrap text-foreground">
                          {caseResult.score} 分
                        </span>
                      ) : null}
                    </span>
                  </div>

                  <CaseObservationMeta
                    caseResult={caseResult}
                    requestedModel={run.testedModel}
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
      ) : (
        <div className="py-1 text-xs text-muted-foreground">
          正在执行当前测试题，完成后将实时显示单题结果…
        </div>
      )}
    </section>
  );
}
