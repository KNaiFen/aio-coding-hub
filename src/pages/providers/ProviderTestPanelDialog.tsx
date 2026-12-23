import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Image as ImageIcon, Lock, LockOpen, Play, RotateCcw, Zap } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog as DialogRoot,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/ui/shadcn/dialog";
import {
  IQ_CASE_KIND_LABELS,
  IQ_JUDGE_MODE_LABELS,
  IQ_VERDICT_LABELS,
} from "../../constants/iqTest";
import {
  useIqTestCasesQuery,
  useProviderIqConfigQuery,
  useProviderIqRunDetailQuery,
  useProviderIqRunNowMutation,
  useProviderIqRunRetestMutation,
  useProviderIqRunSetProtectedMutation,
  useProviderIqRunsQuery,
  useProviderIqUsageSummaryQuery,
} from "../../query/iqTest";
import type {
  IqCaseResult,
  IqTokenUsage,
  IqTriggerSource,
  IqVerdict,
  ProviderIqRunDetail,
  ProviderIqRunSummary,
  ProviderIqUsageSummary,
  ProviderIqTimeline,
} from "../../services/providers/iqTest";
import {
  normalizeProviderAvailabilityOverrides,
  type ProviderAvailabilityResult,
  type ProviderSummary,
} from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { Spinner } from "../../ui/Spinner";
import { TabList } from "../../ui/TabList";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import { formatUnixSeconds } from "../../utils/formatters";
import { IqArtifactGalleryPane } from "./IqArtifactGalleryPane";
import { IqFingerprintPane } from "./IqFingerprintPane";
import { RadioButtonGroup } from "./RadioButtonGroup";
import { getConfiguredProbeModel, validateProbeOverride } from "./providerProbeDefaults";
import type { ProviderProbeExecution } from "./hooks/useProvidersViewDataModel";

export type ProviderTestPanelTab = "probe" | "history" | "gallery" | "fingerprint";
type HistoryFilter = "all" | "abnormal" | "needs_review" | "judge_error" | "protected";
type IqRunMode = "bound" | "custom";

const HISTORY_FILTERS: Array<{ value: HistoryFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "abnormal", label: "降智异常" },
  { value: "needs_review", label: "截断/复核" },
  { value: "judge_error", label: "裁判异常" },
  { value: "protected", label: "已保护" },
];

const RUN_TIME_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const TRIGGER_LABELS: Record<IqTriggerSource, string> = {
  scheduled: "定时",
  manual: "手动",
  abnormal_retry: "异常复测",
};

function formatTokenCount(count: number): string {
  return count.toLocaleString("zh-CN");
}

function hasTokenBreakdown(usage: IqTokenUsage | null | undefined): usage is IqTokenUsage {
  return (
    usage != null &&
    (usage.inputTokens > 0 ||
      usage.outputTokens > 0 ||
      usage.reasoningTokens > 0 ||
      usage.cacheReadTokens > 0 ||
      usage.totalTokens > 0)
  );
}

function hasAnyUsageTelemetry(usage: ProviderIqUsageSummary | null | undefined): usage is ProviderIqUsageSummary {
  return (
    usage != null &&
    (usage.todayIqRuns > 0 ||
      usage.todayIqUsage.totalTokens > 0 ||
      usage.todayFingerprintRuns > 0 ||
      usage.todayFingerprintTokens > 0 ||
      usage.last7DaysIqRuns > 0 ||
      usage.last7DaysIqUsage.totalTokens > 0 ||
      usage.last7DaysFingerprintRuns > 0 ||
      usage.last7DaysFingerprintTokens > 0)
  );
}

function verdictDotClass(verdict: IqVerdict): string {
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

function verdictTextClass(verdict: IqVerdict): string {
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

function verdictBadgeClass(verdict: IqVerdict): string | null {
  if (verdict === "truncated") {
    return "rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300";
  }
  if (verdict === "review") {
    return "rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 text-sky-700 dark:text-sky-300";
  }
  return null;
}

function finishReasonBadge(finishReason: string | null): { label: string; className: string } | null {
  if (!finishReason) return null;
  if (finishReason === "length" || finishReason === "max_tokens") {
    return {
      label: `截断 · ${finishReason}`,
      className:
        "rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300",
    };
  }
  if (finishReason === "content_filter") {
    return {
      label: "安全拦截 · content_filter",
      className:
        "rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-rose-700 dark:text-rose-300",
    };
  }
  return null;
}

function CaseObservationMeta({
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
    hasTokenBreakdown(caseUsage);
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
        {reasoningChars > 0 ? <span>思考 {formatTokenCount(reasoningChars)} 字</span> : null}
        {hasTokenBreakdown(caseUsage) ? (
          <span>
            输入 {formatTokenCount(caseUsage.inputTokens)} · 输出{" "}
            {formatTokenCount(caseUsage.outputTokens)} · 思考{" "}
            {formatTokenCount(caseUsage.reasoningTokens)} · 缓存{" "}
            {formatTokenCount(caseUsage.cacheReadTokens)} · 总计{" "}
            {formatTokenCount(caseUsage.totalTokens)}
          </span>
        ) : null}
      </div>

      {reasoningPreview ? (
        <details className="rounded-md border border-line-subtle bg-surface-inset/50 px-2.5 py-1.5 text-xs">
          <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35">
            思考片段{reasoningChars > 0 ? `（${formatTokenCount(reasoningChars)} 字）` : ""}
          </summary>
          <pre className="mt-1.5 whitespace-pre-wrap break-words border-t border-line-subtle/70 pt-1.5 font-mono text-[11px] leading-relaxed text-foreground">
            {reasoningPreview}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

function formatProbeModel(result: ProviderAvailabilityResult): string | null {
  if (!result.tested_model) return null;
  if (result.requested_model && result.requested_model !== result.tested_model) {
    return `${result.requested_model} → ${result.tested_model}`;
  }
  return result.tested_model;
}

export type ProviderTestPanelDialogProps = {
  open: boolean;
  provider: ProviderSummary;
  iqTimeline?: ProviderIqTimeline | null;
  iqQuarantineClearing?: boolean;
  onClearIqQuarantine?: (provider: ProviderSummary) => void;
  initialTab?: ProviderTestPanelTab;
  initialRunId?: number | null;
  probeRunning?: boolean;
  onClose: () => void;
  onTestAvailability: (
    overrides: ReturnType<typeof normalizeProviderAvailabilityOverrides>
  ) => Promise<ProviderProbeExecution>;
};

export function ProviderTestPanelDialog({
  open,
  provider,
  iqTimeline = null,
  iqQuarantineClearing = false,
  onClearIqQuarantine,
  initialTab = "probe",
  initialRunId = null,
  probeRunning = false,
  onClose,
  onTestAvailability,
}: ProviderTestPanelDialogProps) {
  const [activeTab, setActiveTab] = useState<ProviderTestPanelTab>(initialTab);
  const [galleryFocusRunId, setGalleryFocusRunId] = useState<number | null>(initialRunId);

  // Quick probe state
  const [probeModel, setProbeModel] = useState("");
  const [probePrompt, setProbePrompt] = useState("");
  const [probePending, setProbePending] = useState(false);
  const [probeOutcome, setProbeOutcome] = useState<ProviderProbeExecution | null>(null);
  const probeModelError = validateProbeOverride(probeModel, 256);
  const probePromptError = validateProbeOverride(probePrompt, 2000);
  const configuredModel = getConfiguredProbeModel(provider);

  // Run IQ now state
  const [iqRunMode, setIqRunMode] = useState<IqRunMode>("bound");
  const [selectedCaseUuids, setSelectedCaseUuids] = useState<string[]>([]);
  const [iqModelOverride, setIqModelOverride] = useState("");
  const [iqRunResult, setIqRunResult] = useState<ProviderIqRunDetail | null>(null);
  const [iqRunError, setIqRunError] = useState<string | null>(null);
  const iqModelError = validateProbeOverride(iqModelOverride, 256);

  // History state
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [selectedRunId, setSelectedRunId] = useState<number | null>(initialRunId);
  const [pendingProtectRunId, setPendingProtectRunId] = useState<number | null>(null);
  const [retestError, setRetestError] = useState<string | null>(null);
  const [unretestableRunIds, setUnretestableRunIds] = useState<Set<number>>(() => new Set());
  const justCreatedRunIdRef = useRef<number | null>(null);

  const usageSummaryQuery = useProviderIqUsageSummaryQuery(provider.id, { enabled: open });
  const casesQuery = useIqTestCasesQuery({
    enabled: open && (activeTab === "probe" || activeTab === "history"),
  });
  const providerConfigQuery = useProviderIqConfigQuery(provider.id, {
    enabled: open && activeTab === "probe",
  });
  const runNowMutation = useProviderIqRunNowMutation();
  const retestMutation = useProviderIqRunRetestMutation();
  const protectRunMutation = useProviderIqRunSetProtectedMutation();

  const runsLimit =
    historyFilter === "abnormal" || historyFilter === "needs_review" || historyFilter === "protected"
      ? 200
      : 100;
  const runsVerdictFilter = historyFilter === "judge_error" ? "judge_error" : null;
  const runsQuery = useProviderIqRunsQuery(provider.id, runsLimit, runsVerdictFilter, {
    enabled: open && activeTab === "history",
  });

  const filteredRuns = useMemo(() => {
    const rows = runsQuery.data ?? [];
    if (historyFilter === "abnormal") {
      return rows.filter(
        (row) => row.overallVerdict === "degraded" || row.overallVerdict === "fail"
      );
    }
    if (historyFilter === "needs_review") {
      return rows.filter(
        (row) => row.overallVerdict === "truncated" || row.overallVerdict === "review"
      );
    }
    if (historyFilter === "protected") {
      return rows.filter((row) => row.isProtected);
    }
    return rows;
  }, [historyFilter, runsQuery.data]);

  const casePromptByUuid = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of casesQuery.data ?? []) {
      map.set(item.caseUuid, item.prompt);
    }
    return map;
  }, [casesQuery.data]);

  const enabledCases = useMemo(
    () => (casesQuery.data ?? []).filter((item) => item.enabled),
    [casesQuery.data]
  );

  const runDetailQuery = useProviderIqRunDetailQuery(
    open && activeTab === "history" ? selectedRunId : null,
    { enabled: open && activeTab === "history" && selectedRunId != null }
  );

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setSelectedRunId(initialRunId);
    setGalleryFocusRunId(initialRunId);
    setRetestError(null);
    setUnretestableRunIds(new Set());
    justCreatedRunIdRef.current = null;
  }, [initialRunId, initialTab, open, provider.id]);

  useEffect(() => {
    setRetestError(null);
  }, [selectedRunId]);

  useEffect(() => {
    if (activeTab !== "history") return;
    if (justCreatedRunIdRef.current != null) {
      const targetId = justCreatedRunIdRef.current;
      if (filteredRuns.some((row) => row.id === targetId)) {
        justCreatedRunIdRef.current = null;
        setSelectedRunId(targetId);
      }
      return;
    }
    if (filteredRuns.length === 0) {
      if (historyFilter !== "all" || initialRunId == null) {
        setSelectedRunId(null);
      }
      return;
    }
    setSelectedRunId((current) => {
      if (current != null) {
        if (filteredRuns.some((row) => row.id === current)) return current;
        if (historyFilter === "all" && current === initialRunId) return current;
      }
      return filteredRuns[0].id;
    });
  }, [activeTab, filteredRuns, historyFilter, initialRunId]);

  const iqQuarantined = iqTimeline?.isQuarantined === true;
  const iqQuarantineTitle = iqQuarantined
    ? iqTimeline?.quarantineExpiresAtUnix != null
      ? `到期时间：${formatUnixSeconds(iqTimeline.quarantineExpiresAtUnix)}`
      : "持续至下次智商恢复"
    : "";

  const isProbeBusy = probePending || probeRunning;
  const boundCaseCount = providerConfigQuery.data?.caseUuids.length ?? 0;
  const canRunIqNow =
    !runNowMutation.isPending &&
    !iqModelError &&
    (iqRunMode === "custom"
      ? selectedCaseUuids.length > 0
      : !providerConfigQuery.isLoading && boundCaseCount > 0);

  const handleSubmitProbe = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isProbeBusy || probeModelError || probePromptError) return;
    setProbePending(true);
    setProbeOutcome(null);
    try {
      const outcome = await onTestAvailability(
        normalizeProviderAvailabilityOverrides({ model: probeModel, prompt: probePrompt })
      );
      setProbeOutcome(outcome);
    } catch (error) {
      setProbeOutcome({ status: "failed", error: formatUnknownError(error) });
    } finally {
      setProbePending(false);
    }
  };

  const handleRunIqNow = async () => {
    if (!canRunIqNow) return;
    setIqRunError(null);
    setIqRunResult(null);
    try {
      const result = await runNowMutation.mutateAsync({
        providerId: provider.id,
        caseUuids: iqRunMode === "custom" ? selectedCaseUuids : null,
        modelOverride: iqModelOverride.trim() || null,
      });
      setIqRunResult(result);
    } catch (error) {
      setIqRunError(formatUnknownError(error));
    }
  };

  const jumpToGallery = (runId: number | null) => {
    setGalleryFocusRunId(runId);
    setActiveTab("gallery");
  };

  const toggleCustomCase = (caseUuid: string, checked: boolean) => {
    setSelectedCaseUuids((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(caseUuid);
      } else {
        next.delete(caseUuid);
      }
      return Array.from(next);
    });
  };

  const handleToggleRunProtected = async (target: Pick<ProviderIqRunSummary, "id" | "isProtected">) => {
    if (protectRunMutation.isPending) return;
    const nextProtected = !target.isProtected;
    setPendingProtectRunId(target.id);
    try {
      const updated = await protectRunMutation.mutateAsync({
        providerId: provider.id,
        runId: target.id,
        isProtected: nextProtected,
      });
      if (!updated) {
        toast("运行记录不存在或未更新");
        return;
      }
      toast(nextProtected ? "已保护锁定该运行记录" : "已取消运行记录保护锁定");
    } catch (error) {
      toast(`更新保护状态失败：${formatUnknownError(error)}`);
    } finally {
      setPendingProtectRunId(null);
    }
  };

  const handleRetestRun = async (runId: number) => {
    if (retestMutation.isPending || unretestableRunIds.has(runId)) return;
    setRetestError(null);
    try {
      const retested = await retestMutation.mutateAsync(runId);
      justCreatedRunIdRef.current = retested.summary.id;
      setHistoryFilter("all");
      setSelectedRunId(retested.summary.id);
      toast("已按原条件完成复测");
    } catch (error) {
      const message = formatUnknownError(error);
      if (message.includes("没有原始运行条件")) {
        setUnretestableRunIds((current) => {
          const next = new Set(current);
          next.add(runId);
          return next;
        });
      }
      setRetestError(message);
      toast(`原条件复测失败：${message}`);
    }
  };

  const usageSummary = hasAnyUsageTelemetry(usageSummaryQuery.data)
    ? usageSummaryQuery.data
    : null;
  const activeRunDetail = runDetailQuery.data ?? null;
  const activeRunUsage: IqTokenUsage | null = activeRunDetail
    ? {
        inputTokens: activeRunDetail.summary.inputTokens,
        outputTokens: activeRunDetail.summary.outputTokens,
        reasoningTokens: activeRunDetail.summary.reasoningTokens,
        cacheReadTokens: activeRunDetail.summary.cacheReadTokens,
        totalTokens: activeRunDetail.summary.totalTokens,
      }
    : null;

  return (
    <DialogRoot
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        className="max-w-5xl max-h-[calc(100vh-2rem)] md:h-[min(780px,calc(100vh-3rem))]"
        aria-describedby={undefined}
      >
        {/* Header */}
        <div className="shrink-0 border-b border-line-subtle px-5 pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <DialogTitle className="truncate">{provider.name} · 测试与智商</DialogTitle>
              {iqQuarantined ? (
                <span
                  title={iqQuarantineTitle}
                  className="inline-flex shrink-0 items-center whitespace-nowrap rounded-[3px] bg-purple-500/10 px-1.5 py-[1px] font-mono text-[10.5px] font-medium leading-4 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300"
                >
                  智商熔断
                </span>
              ) : null}
              {iqQuarantined && onClearIqQuarantine ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={iqQuarantineClearing}
                  onClick={() => onClearIqQuarantine(provider)}
                  className="h-6 whitespace-nowrap px-1.5 text-[11px] font-medium text-purple-700 hover:bg-purple-500/10 hover:text-purple-800 dark:text-purple-300 dark:hover:text-purple-200"
                >
                  {iqQuarantineClearing ? "处理中…" : "解除智商熔断"}
                </Button>
              ) : null}
            </div>
            <DialogClose asChild>
              <Button variant="secondary" size="sm" className="shrink-0 whitespace-nowrap text-xs">
                关闭
              </Button>
            </DialogClose>
          </div>
          <DialogDescription className="sr-only">
            连通性探测、智商测试历史记录、画图动效作品画廊与模型指纹检测
          </DialogDescription>
          <TabList<ProviderTestPanelTab>
            ariaLabel="测试与智商面板标签"
            variant="underline"
            size="sm"
            value={activeTab}
            onChange={(next) => {
              if (next === "gallery" && activeTab !== "gallery") {
                setGalleryFocusRunId(activeTab === "history" ? selectedRunId : null);
              }
              setActiveTab(next);
            }}
            className="border-b-0"
            items={[
              { key: "probe", label: "快速测试" },
              { key: "history", label: "智商历史" },
              { key: "gallery", label: "画图画廊" },
              { key: "fingerprint", label: "模型指纹" },
            ]}
          />
        </div>

        {usageSummary ? (
          <div
            data-testid="iq-usage-telemetry"
            className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line-subtle bg-surface-inset/35 px-5 py-1.5 text-[11.5px] text-muted-foreground"
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono tabular-nums">
              <span className="font-sans text-muted-foreground">今日</span>
              <span className="font-medium text-foreground">{usageSummary.todayIqRuns}</span>
              <span>次 ·</span>
              <span className="font-medium text-foreground">
                {formatTokenCount(usageSummary.todayIqUsage.totalTokens)}
              </span>
              <span>Token</span>
              {usageSummary.todayFingerprintRuns > 0 || usageSummary.todayFingerprintTokens > 0 ? (
                <span className="text-muted-foreground/85">
                  （指纹 {usageSummary.todayFingerprintRuns} 次 ·{" "}
                  {formatTokenCount(usageSummary.todayFingerprintTokens)}）
                </span>
              ) : null}
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono tabular-nums">
              <span className="font-sans text-muted-foreground">近 7 天</span>
              <span className="font-medium text-foreground">{usageSummary.last7DaysIqRuns}</span>
              <span>次 ·</span>
              <span className="font-medium text-foreground">
                {formatTokenCount(usageSummary.last7DaysIqUsage.totalTokens)}
              </span>
              <span>Token</span>
              {usageSummary.last7DaysFingerprintRuns > 0 ||
              usageSummary.last7DaysFingerprintTokens > 0 ? (
                <span className="text-muted-foreground/85">
                  （指纹 {usageSummary.last7DaysFingerprintRuns} 次 ·{" "}
                  {formatTokenCount(usageSummary.last7DaysFingerprintTokens)}）
                </span>
              ) : null}
            </span>
          </div>
        ) : null}

        {/* Body */}
        {activeTab === "probe" ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-overlay">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-0">
              {/* Left: Connectivity Probe */}
              <section className="space-y-4 lg:pr-6">
                <div className="flex items-center gap-2">
                  <Zap className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-foreground">连通性探测</h3>
                </div>

                <form className="space-y-3" onSubmit={(event) => void handleSubmitProbe(event)}>
                  <FormField
                    label="模型"
                    hint={
                      probeModelError ??
                      (configuredModel ? "留空使用默认模型" : "留空由后端选择")
                    }
                  >
                    {(id, hintId) => (
                      <Input
                        id={id}
                        aria-describedby={hintId}
                        aria-invalid={Boolean(probeModelError)}
                        value={probeModel}
                        onChange={(event) => setProbeModel(event.currentTarget.value)}
                        placeholder={configuredModel ?? "由后端选择"}
                        disabled={isProbeBusy}
                      />
                    )}
                  </FormField>

                  <FormField label="提示词" hint={probePromptError ?? "留空使用默认提示词"}>
                    {(id, hintId) => (
                      <Input
                        id={id}
                        aria-describedby={hintId}
                        aria-invalid={Boolean(probePromptError)}
                        value={probePrompt}
                        onChange={(event) => setProbePrompt(event.currentTarget.value)}
                        placeholder="使用默认提示词"
                        disabled={isProbeBusy}
                      />
                    )}
                  </FormField>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      className="whitespace-nowrap"
                      disabled={isProbeBusy || Boolean(probeModelError || probePromptError)}
                    >
                      {isProbeBusy ? "探测中…" : "开始探测"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="whitespace-nowrap"
                      onClick={onClose}
                    >
                      取消
                    </Button>
                  </div>
                </form>

                {probeOutcome ? (
                  <div className="space-y-2 border-t border-line-subtle pt-3 text-xs">
                    {probeOutcome.status === "completed" ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            <span
                              aria-hidden="true"
                              className={cn(
                                "h-2 w-2 rounded-full",
                                probeOutcome.result.ok ? "bg-emerald-500" : "bg-rose-500"
                              )}
                            />
                            {probeOutcome.result.ok ? "探测可用" : "探测不可用"}
                          </span>
                          <span className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">
                            <span>{probeOutcome.result.latency_ms}ms</span>
                            {probeOutcome.result.status != null ? (
                              <span>HTTP {probeOutcome.result.status}</span>
                            ) : null}
                          </span>
                        </div>
                        {formatProbeModel(probeOutcome.result) ? (
                          <div className="font-mono text-[11px] text-muted-foreground">
                            模型：{formatProbeModel(probeOutcome.result)}
                          </div>
                        ) : null}
                        {probeOutcome.result.error ? (
                          <div
                            role="alert"
                            className="break-words text-rose-700 dark:text-rose-300"
                          >
                            {probeOutcome.result.error}
                          </div>
                        ) : null}
                        {probeOutcome.result.response_preview ? (
                          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line-subtle bg-surface-inset p-2.5 font-mono text-[11px] leading-relaxed text-foreground scrollbar-overlay">
                            {probeOutcome.result.response_preview}
                          </pre>
                        ) : null}
                      </>
                    ) : probeOutcome.status === "failed" ? (
                      <div role="alert" className="break-words text-rose-700 dark:text-rose-300">
                        探测失败：{probeOutcome.error}
                      </div>
                    ) : probeOutcome.status === "skipped" ? (
                      <div className="text-muted-foreground">当前供应商正在探测中，请稍后再试。</div>
                    ) : (
                      <div className="text-muted-foreground">未返回探测结果。</div>
                    )}
                  </div>
                ) : null}
              </section>

              {/* Right: Run IQ Test Now */}
              <section className="space-y-4 border-t border-line-subtle pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Play className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-foreground">立即运行智商测试</h3>
                  </div>
                  <RadioButtonGroup<IqRunMode>
                    ariaLabel="智商测试题目来源"
                    size="compact"
                    fullWidth={false}
                    value={iqRunMode}
                    onChange={setIqRunMode}
                    disabled={runNowMutation.isPending}
                    items={[
                      { value: "bound", label: "按绑定题组" },
                      { value: "custom", label: "自选题目" },
                    ]}
                  />
                </div>

                {iqRunMode === "bound" ? (
                  <div className="border-y border-line-subtle py-2.5 text-xs text-muted-foreground">
                    {providerConfigQuery.isLoading ? (
                      <span className="inline-flex items-center gap-2">
                        <Spinner size="sm" />
                        正在读取供应商题组…
                      </span>
                    ) : providerConfigQuery.isError ? (
                      <span className="text-rose-700 dark:text-rose-300">
                        读取题组失败：{formatUnknownError(providerConfigQuery.error)}
                      </span>
                    ) : boundCaseCount > 0 ? (
                      <span className="tabular-nums text-foreground">
                        已绑定 {boundCaseCount} 道启用题目
                      </span>
                    ) : (
                      <span>当前未绑定题组，可切换到「自选题目」试跑单题或多题。</span>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-line-subtle/70 border-y border-line-subtle">
                    {casesQuery.isLoading ? (
                      <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                        <Spinner size="sm" />
                        正在加载题库…
                      </div>
                    ) : casesQuery.isError ? (
                      <div className="flex items-center justify-between gap-2 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                        <span>题库读取失败：{formatUnknownError(casesQuery.error)}</span>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void casesQuery.refetch()}
                        >
                          重试
                        </Button>
                      </div>
                    ) : enabledCases.length === 0 ? (
                      <div className="py-3 text-xs text-muted-foreground">暂无可用启用题目。</div>
                    ) : (
                      enabledCases.map((item) => {
                        const checked = selectedCaseUuids.includes(item.caseUuid);
                        return (
                          <label
                            key={item.caseUuid}
                            className="flex cursor-pointer items-center justify-between gap-3 px-1.5 py-2 transition-colors hover:bg-state-hover/55"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                aria-label={item.name}
                                checked={checked}
                                disabled={runNowMutation.isPending}
                                onChange={(event) =>
                                  toggleCustomCase(item.caseUuid, event.currentTarget.checked)
                                }
                                className="h-3.5 w-3.5 shrink-0 rounded border-line accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
                              />
                              <span className="truncate text-xs font-medium text-foreground">
                                {item.name}
                              </span>
                            </span>
                            <span className="shrink-0 whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                              {IQ_CASE_KIND_LABELS[item.caseKind]}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                )}

                <FormField label="临时覆盖模型" hint={iqModelError ?? "留空使用配置或默认模型"}>
                  {(id, hintId) => (
                    <Input
                      id={id}
                      aria-describedby={hintId}
                      aria-invalid={Boolean(iqModelError)}
                      value={iqModelOverride}
                      onChange={(event) => setIqModelOverride(event.currentTarget.value)}
                      placeholder="留空沿用供应商智商测试模型"
                      disabled={runNowMutation.isPending}
                    />
                  )}
                </FormField>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    className="whitespace-nowrap"
                    disabled={!canRunIqNow}
                    onClick={() => void handleRunIqNow()}
                  >
                    {runNowMutation.isPending ? (
                      <>
                        <span aria-hidden="true" className="inline-flex">
                          <Spinner size="sm" />
                        </span>
                        运行中…
                      </>
                    ) : (
                      "立即运行智商测试"
                    )}
                  </Button>
                </div>

                {iqRunError ? (
                  <div role="alert" className="break-words text-xs text-rose-700 dark:text-rose-300">
                    运行失败：{iqRunError}
                  </div>
                ) : null}

                {iqRunResult ? (
                  <div className="space-y-2.5 border-t border-line-subtle pt-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "h-2 w-2 rounded-full",
                            verdictDotClass(iqRunResult.summary.overallVerdict)
                          )}
                        />
                        <span
                          className={cn(
                            "font-semibold",
                            verdictTextClass(iqRunResult.summary.overallVerdict)
                          )}
                        >
                          {IQ_VERDICT_LABELS[iqRunResult.summary.overallVerdict]}
                        </span>
                        {iqRunResult.summary.overallScore != null ? (
                          <span className="font-mono font-medium tabular-nums text-foreground">
                            {iqRunResult.summary.overallScore} 分
                          </span>
                        ) : null}
                      </span>
                      {iqRunResult.artifacts.length > 0 ||
                      iqRunResult.summary.hasVisualArtifact ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="h-6 whitespace-nowrap px-2 text-[11px]"
                          onClick={() => jumpToGallery(iqRunResult.summary.id)}
                        >
                          <ImageIcon className="h-3 w-3" aria-hidden="true" />
                          查看画作
                        </Button>
                      ) : null}
                    </div>
                    {iqRunResult.summary.summary ? (
                      <div className="text-muted-foreground">{iqRunResult.summary.summary}</div>
                    ) : null}
                    <div className="divide-y divide-line-subtle/70 border-t border-line-subtle/70">
                      {iqRunResult.caseResults.map((caseResult) => (
                        <div key={caseResult.caseUuid} className="space-y-0.5 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-foreground">
                              {caseResult.caseName}
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                              <span className={verdictTextClass(caseResult.verdict)}>
                                {IQ_VERDICT_LABELS[caseResult.verdict]}
                              </span>
                              {caseResult.score != null ? (
                                <span className="text-muted-foreground">{caseResult.score} 分</span>
                              ) : null}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                            <span>{IQ_JUDGE_MODE_LABELS[caseResult.judgeMode]}</span>
                            {caseResult.reason ? <span>{caseResult.reason}</span> : null}
                          </div>
                          <CaseObservationMeta
                            caseResult={caseResult}
                            requestedModel={iqRunResult.summary.testedModel}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </div>
        ) : activeTab === "history" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:grid md:grid-cols-[312px_minmax(0,1fr)] md:overflow-hidden">
            {/* Run list */}
            <aside className="flex shrink-0 flex-col border-b border-line-subtle bg-surface-inset/40 md:min-h-0 md:overflow-hidden md:border-b-0 md:border-r">
              <div className="shrink-0 border-b border-line-subtle px-3 py-2">
                <div
                  role="radiogroup"
                  aria-label="历史记录筛选"
                  className="flex flex-wrap gap-1"
                >
                  {HISTORY_FILTERS.map((item) => {
                    const checked = historyFilter === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => {
                          justCreatedRunIdRef.current = null;
                          setHistoryFilter(item.value);
                        }}
                        className={cn(
                          "whitespace-nowrap rounded-[4px] border px-2 py-1 text-[11.5px] transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                          checked
                            ? "border-line bg-surface-panel font-semibold text-foreground"
                            : "border-transparent bg-transparent font-medium text-muted-foreground hover:bg-state-hover/70 hover:text-foreground"
                        )}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="md:min-h-0 md:flex-1 md:overflow-y-auto scrollbar-overlay">
                {runsQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-4 py-5 text-xs text-muted-foreground">
                    <Spinner size="sm" />
                    <span>正在加载历史记录…</span>
                  </div>
                ) : runsQuery.isError ? (
                  <div className="space-y-2 px-4 py-5 text-xs">
                    <div role="alert" className="text-rose-700 dark:text-rose-300">
                      读取失败：{formatUnknownError(runsQuery.error)}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void runsQuery.refetch()}
                    >
                      重试
                    </Button>
                  </div>
                ) : filteredRuns.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                    暂无匹配的智商测试记录
                  </div>
                ) : (
                  <div className="divide-y divide-line-subtle/70">
                    {filteredRuns.map((run) => {
                      const active = selectedRunId === run.id;
                      const protectBusy =
                        protectRunMutation.isPending && pendingProtectRunId === run.id;
                      return (
                        <div
                          key={run.id}
                          className={cn(
                            "flex items-stretch transition-colors",
                            active
                              ? "bg-state-selected text-state-selected-foreground"
                              : "hover:bg-state-hover/70"
                          )}
                        >
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              justCreatedRunIdRef.current = null;
                              setSelectedRunId(run.id);
                            }}
                            className="flex min-w-0 flex-1 flex-col gap-1 px-3.5 py-2.5 pr-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "h-1.5 w-1.5 shrink-0 rounded-full",
                                    verdictDotClass(run.overallVerdict)
                                  )}
                                />
                                <span
                                  className={cn(
                                    "truncate",
                                    verdictTextClass(run.overallVerdict)
                                  )}
                                >
                                  {IQ_VERDICT_LABELS[run.overallVerdict]}
                                </span>
                                {run.hasVisualArtifact ? (
                                  <ImageIcon
                                    className="h-3 w-3 shrink-0 text-muted-foreground"
                                    aria-label="包含画图作品"
                                  />
                                ) : null}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                                {run.overallScore != null ? `${run.overallScore} 分` : "—"}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                              <span>{RUN_TIME_FORMATTER.format(new Date(run.finishedAtMs))}</span>
                              <span>{TRIGGER_LABELS[run.triggerSource]}</span>
                            </div>
                            {run.testedModel ? (
                              <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                                {run.testedModel}
                              </div>
                            ) : null}
                          </button>
                          <button
                            type="button"
                            aria-label={run.isProtected ? "取消保护该记录" : "保护锁定该记录"}
                            aria-pressed={run.isProtected}
                            title={run.isProtected ? "已保护锁定，点击取消" : "保护锁定，避免自动清理"}
                            disabled={protectBusy}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleToggleRunProtected(run);
                            }}
                            className={cn(
                              "flex w-9 shrink-0 items-center justify-center transition-colors",
                              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35",
                              run.isProtected
                                ? "text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300"
                                : "text-muted-foreground/55 hover:text-foreground",
                              protectBusy ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                            )}
                          >
                            {run.isProtected ? (
                              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>

            {/* Detail inspector */}
            <div className="min-h-0 min-w-0 flex-1 px-5 py-4 md:overflow-y-auto scrollbar-overlay">
              {selectedRunId == null ? (
                <EmptyState title="未选择记录" description="从左侧选择一条运行记录查看明细。" />
              ) : runDetailQuery.isLoading ? (
                <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
                  <Spinner size="sm" />
                  <span>正在加载运行详情…</span>
                </div>
              ) : runDetailQuery.isError ? (
                <div className="space-y-2 py-6 text-xs">
                  <div role="alert" className="text-rose-700 dark:text-rose-300">
                    详情读取失败：{formatUnknownError(runDetailQuery.error)}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void runDetailQuery.refetch()}
                  >
                    重试
                  </Button>
                </div>
              ) : activeRunDetail ? (
                <div className="space-y-4">
                  <div className="space-y-2.5 border-b border-line-subtle pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "h-2 w-2 rounded-full",
                              verdictDotClass(activeRunDetail.summary.overallVerdict)
                            )}
                          />
                          <span
                            className={cn(
                              "text-sm font-semibold",
                              verdictTextClass(activeRunDetail.summary.overallVerdict)
                            )}
                          >
                            {IQ_VERDICT_LABELS[activeRunDetail.summary.overallVerdict]}
                          </span>
                          {activeRunDetail.summary.overallScore != null ? (
                            <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                              {activeRunDetail.summary.overallScore} 分
                            </span>
                          ) : null}
                          <span className="text-xs text-muted-foreground">
                            {TRIGGER_LABELS[activeRunDetail.summary.triggerSource]}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                          <span>
                            {RUN_TIME_FORMATTER.format(
                              new Date(activeRunDetail.summary.finishedAtMs)
                            )}
                          </span>
                          {activeRunDetail.summary.testedModel ? (
                            <span>模型：{activeRunDetail.summary.testedModel}</span>
                          ) : null}
                        </div>
                        {activeRunDetail.summary.summary ? (
                          <div className="text-xs text-muted-foreground">
                            {activeRunDetail.summary.summary}
                          </div>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="whitespace-nowrap"
                          aria-pressed={activeRunDetail.summary.isProtected}
                          disabled={
                            protectRunMutation.isPending &&
                            pendingProtectRunId === activeRunDetail.summary.id
                          }
                          onClick={() => void handleToggleRunProtected(activeRunDetail.summary)}
                        >
                          {activeRunDetail.summary.isProtected ? (
                            <Lock
                              className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {activeRunDetail.summary.isProtected ? "已保护" : "保护锁定"}
                        </Button>

                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="whitespace-nowrap"
                          disabled={
                            retestMutation.isPending ||
                            unretestableRunIds.has(activeRunDetail.summary.id)
                          }
                          title={
                            unretestableRunIds.has(activeRunDetail.summary.id)
                              ? "此历史记录没有原始运行条件，无法按原条件复测"
                              : "按原始模型、题组、思考档位与模拟模式重新测试"
                          }
                          onClick={() => void handleRetestRun(activeRunDetail.summary.id)}
                        >
                          {retestMutation.isPending ? (
                            <span aria-hidden="true" className="inline-flex">
                              <Spinner size="sm" />
                            </span>
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          原条件复测
                        </Button>

                        {activeRunDetail.artifacts.length > 0 ||
                        activeRunDetail.summary.hasVisualArtifact ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="shrink-0 whitespace-nowrap"
                            onClick={() => jumpToGallery(activeRunDetail.summary.id)}
                          >
                            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                            查看画作
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {hasTokenBreakdown(activeRunUsage) ? (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        <span>输入 {formatTokenCount(activeRunUsage.inputTokens)}</span>
                        <span>输出 {formatTokenCount(activeRunUsage.outputTokens)}</span>
                        <span>思考 {formatTokenCount(activeRunUsage.reasoningTokens)}</span>
                        <span>缓存 {formatTokenCount(activeRunUsage.cacheReadTokens)}</span>
                        <span className="font-medium text-foreground">
                          总计 {formatTokenCount(activeRunUsage.totalTokens)} Token
                        </span>
                      </div>
                    ) : null}

                    {retestError ? (
                      <div role="alert" className="break-words text-xs text-rose-700 dark:text-rose-300">
                        复测失败：{retestError}
                      </div>
                    ) : null}
                  </div>

                  <div className="divide-y divide-line-subtle">
                    {activeRunDetail.caseResults.map((caseResult) => {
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
                            requestedModel={activeRunDetail.summary.testedModel}
                          />

                          {caseResult.reason ? (
                            <div className="text-xs text-muted-foreground">
                              判定说明：{caseResult.reason}
                            </div>
                          ) : null}

                          {prompt ? (
                            <div className="space-y-1">
                              <div className="text-[11px] font-medium text-muted-foreground">
                                题目 Prompt
                              </div>
                              <div className="whitespace-pre-wrap break-words rounded-md border border-line-subtle bg-surface-inset/60 px-2.5 py-2 text-xs text-foreground/90">
                                {prompt}
                              </div>
                            </div>
                          ) : null}

                          <div className="space-y-1">
                            <div className="text-[11px] font-medium text-muted-foreground">
                              模型原始回答
                            </div>
                            <pre className="whitespace-pre-wrap break-words rounded-md border border-line-subtle bg-surface-inset p-2.5 font-mono text-[11.5px] leading-relaxed text-foreground">
                              {caseResult.responseText || "（空响应）"}
                            </pre>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : activeTab === "gallery" ? (
          <IqArtifactGalleryPane providerId={provider.id} focusRunId={galleryFocusRunId} />
        ) : (
          <IqFingerprintPane provider={provider} />
        )}
      </DialogContent>
    </DialogRoot>
  );
}
