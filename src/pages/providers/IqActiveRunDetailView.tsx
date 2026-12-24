import { useEffect, useMemo, useState } from "react";
import type { IqRunProgressState } from "../../hooks/useIqRunProgress";
import type { ActiveIqRunSnapshot } from "../../services/providers/iqTest";
import { IqLiveProgressBanner } from "./IqLiveProgressBanner";
import { IqCaseResultRow } from "./IqRunDetailView";
import {
  IQ_TRIGGER_LABELS,
  formatIqActiveStepCounter,
  formatIqRunTime,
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
      className="space-y-3"
    >
      <div className="space-y-1.5 border-b border-line-subtle pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
          />
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary">
            测试中
          </span>
          {sourceLabel ? (
            <span className="max-w-full truncate rounded bg-surface-inset px-1.5 py-0.5 text-[11px] font-medium text-foreground">
              {sourceLabel}
            </span>
          ) : null}
          <span className="whitespace-nowrap text-[11.5px] text-muted-foreground">
            {IQ_TRIGGER_LABELS[run.triggerSource]}
          </span>
          {stepCounter ? (
            <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
              {stepCounter}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
          <span>
            {safeStartedAtMs > 0 ? `开始于 ${formatIqRunTime(safeStartedAtMs)}` : "开始时间待同步"}
          </span>
          {run.testedModel ? (
            <>
              <span aria-hidden="true" className="text-line-strong">
                ·
              </span>
              <span>模型 {run.testedModel}</span>
            </>
          ) : null}
        </div>
      </div>

      <IqLiveProgressBanner progress={liveProgressState} />

      {completedCases.length > 0 ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 border-b border-line-subtle pb-2">
            <h3 className="text-xs font-semibold text-foreground">已完成的阶段题目</h3>
            <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
              已完成 {completedCases.length} 题
            </span>
          </div>

          <div className="divide-y divide-line-subtle">
            {completedCases.map((caseResult, index) => (
              <IqCaseResultRow
                key={`${caseResult.caseUuid}-${index}`}
                index={index}
                caseResult={caseResult}
                requestedModel={run.testedModel}
                prompt={casePromptByUuid?.get(caseResult.caseUuid)}
              />
            ))}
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
