import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Image as ImageIcon, Lock, LockOpen, Play, Zap } from "lucide-react";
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
  IQ_REASONING_EFFORT_LABELS,
  IQ_TEST_LIMITS,
  IQ_VERDICT_LABELS,
} from "../../constants/iqTest";
import {
  useActiveIqRunsQuery,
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
  ActiveIqRunSnapshot,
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
import { ProviderModelCombobox } from "../../components/providers/ProviderModelCombobox";
import { EmptyState } from "../../ui/EmptyState";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { TabList } from "../../ui/TabList";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import { formatUnixSeconds } from "../../utils/formatters";
import { useIqRunProgress } from "../../hooks/useIqRunProgress";
import { IqActiveRunDetailView } from "./IqActiveRunDetailView";
import { IqArtifactGalleryPane } from "./IqArtifactGalleryPane";
import { IqCaseFingerprintDetail } from "./IqCaseFingerprintDetail";
import { IqFingerprintPane } from "./IqFingerprintPane";
import { IqLiveProgressBanner } from "./IqLiveProgressBanner";
import { CaseObservationMeta, IqRunDetailView } from "./IqRunDetailView";
import {
  IQ_TRIGGER_LABELS,
  findCompletedRunAfterActive,
  formatIqActiveElapsed,
  formatIqActiveStepCounter,
  formatIqReasoningEffort,
  formatIqReasoningEffortWithKey,
  formatIqRunTime,
  formatIqTokenCount,
  verdictDotClass,
  verdictTextClass,
  type PendingCompletedActiveRun,
} from "./iqPresentation";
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

const QUICK_PROBE_KINDS = ["quick_probe"] as const;
const IQ_RUN_KINDS = ["iq_run", "fingerprint"] as const;
const ACTIVE_LIST_TICK_MS = 1000;
const COMPLETED_RUN_MATCH_WINDOW_MS = 10_000;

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
  const [iqReasoningEffortOverride, setIqReasoningEffortOverride] = useState("");
  const [iqRunResult, setIqRunResult] = useState<ProviderIqRunDetail | null>(null);
  const [iqRunError, setIqRunError] = useState<string | null>(null);
  const iqModelError = validateProbeOverride(iqModelOverride, 256);

  // History state
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [selectedActiveProviderId, setSelectedActiveProviderId] = useState<number | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(initialRunId);
  const [activeNowMs, setActiveNowMs] = useState(() => Date.now());
  const [pendingProtectRunId, setPendingProtectRunId] = useState<number | null>(null);
  const [retestError, setRetestError] = useState<string | null>(null);
  const [unretestableRunIds, setUnretestableRunIds] = useState<Set<number>>(() => new Set());
  const [iqProgressSlot, setIqProgressSlot] = useState<"runNow" | "retest" | null>(null);
  const justCreatedRunIdRef = useRef<number | null>(null);
  const selectedActiveSnapshotRef = useRef<{ providerId: number; startedAtMs: number } | null>(
    null
  );
  const pendingCompletedRunRef = useRef<PendingCompletedActiveRun | null>(null);

  const quickProbeProgress = useIqRunProgress({
    providerId: provider.id,
    kinds: QUICK_PROBE_KINDS,
    enabled: open,
  });
  const iqRunProgress = useIqRunProgress({
    providerId: provider.id,
    kinds: IQ_RUN_KINDS,
    enabled: open && activeTab !== "fingerprint",
  });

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
  const activeRunsQuery = useActiveIqRunsQuery({
    enabled: open && activeTab === "history",
  });
  const runsQuery = useProviderIqRunsQuery(provider.id, runsLimit, runsVerdictFilter, {
    enabled: open && activeTab === "history",
  });

  const providerActiveRuns = useMemo(
    () => (activeRunsQuery.data ?? []).filter((run) => run.providerId === provider.id),
    [activeRunsQuery.data, provider.id]
  );
  const visibleActiveRuns = useMemo(
    () => (historyFilter === "all" ? providerActiveRuns : []),
    [historyFilter, providerActiveRuns]
  );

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

  const fingerprintCaseUuidSet = useMemo(
    () =>
      new Set(
        (casesQuery.data ?? [])
          .filter((item) => item.caseKind === "fingerprint")
          .map((item) => item.caseUuid)
      ),
    [casesQuery.data]
  );

  const activeIqCaseUuids =
    iqRunMode === "custom" ? selectedCaseUuids : (providerConfigQuery.data?.caseUuids ?? []);
  const activeIqIncludesFingerprint = activeIqCaseUuids.some((uuid) =>
    fingerprintCaseUuidSet.has(uuid)
  );
  const configuredReasoningEffort = providerConfigQuery.data?.reasoningEffort?.trim() || null;
  const configuredReasoningLabel = formatIqReasoningEffort(configuredReasoningEffort);

  const selectedActiveRun: ActiveIqRunSnapshot | null = useMemo(
    () =>
      selectedActiveProviderId != null
        ? (visibleActiveRuns.find((run) => run.providerId === selectedActiveProviderId) ?? null)
        : null,
    [selectedActiveProviderId, visibleActiveRuns]
  );

  const runDetailQuery = useProviderIqRunDetailQuery(
    open && activeTab === "history" && selectedActiveRun == null ? selectedRunId : null,
    {
      enabled:
        open && activeTab === "history" && selectedActiveRun == null && selectedRunId != null,
    }
  );

  const { reset: resetQuickProbeProgress } = quickProbeProgress;
  const { reset: resetIqRunProgress } = iqRunProgress;

  useEffect(() => {
    if (!open) {
      setIqProgressSlot(null);
      setSelectedActiveProviderId(null);
      selectedActiveSnapshotRef.current = null;
      pendingCompletedRunRef.current = null;
      resetQuickProbeProgress();
      resetIqRunProgress();
      return;
    }
    setActiveTab(initialTab);
    setSelectedActiveProviderId(null);
    setSelectedRunId(initialRunId);
    setGalleryFocusRunId(initialRunId);
    setIqReasoningEffortOverride("");
    setRetestError(null);
    setIqProgressSlot(null);
    setUnretestableRunIds(new Set());
    justCreatedRunIdRef.current = null;
    selectedActiveSnapshotRef.current = null;
    pendingCompletedRunRef.current = null;
  }, [initialRunId, initialTab, open, provider.id, resetIqRunProgress, resetQuickProbeProgress]);

  useEffect(() => {
    setRetestError(null);
  }, [selectedActiveProviderId, selectedRunId]);

  const hasVisibleActiveRuns = open && activeTab === "history" && visibleActiveRuns.length > 0;
  useEffect(() => {
    if (!hasVisibleActiveRuns) return;
    setActiveNowMs(Date.now());
    const timer = window.setInterval(() => {
      setActiveNowMs(Date.now());
    }, ACTIVE_LIST_TICK_MS);
    return () => window.clearInterval(timer);
  }, [hasVisibleActiveRuns]);

  useEffect(() => {
    if (activeTab !== "history") return;
    if (justCreatedRunIdRef.current != null) {
      const targetId = justCreatedRunIdRef.current;
      if (filteredRuns.some((row) => row.id === targetId)) {
        justCreatedRunIdRef.current = null;
        pendingCompletedRunRef.current = null;
        selectedActiveSnapshotRef.current = null;
        setSelectedActiveProviderId(null);
        setSelectedRunId(targetId);
      }
      return;
    }

    if (selectedActiveProviderId != null) {
      const matchedActive = visibleActiveRuns.find(
        (run) => run.providerId === selectedActiveProviderId
      );
      if (matchedActive) {
        selectedActiveSnapshotRef.current = {
          providerId: matchedActive.providerId,
          startedAtMs: matchedActive.startedAtMs,
        };
        return;
      }

      const stillRunningForProvider = providerActiveRuns.some(
        (run) => run.providerId === selectedActiveProviderId
      );
      const snapshot = selectedActiveSnapshotRef.current;
      selectedActiveSnapshotRef.current = null;
      setSelectedActiveProviderId(null);

      if (!stillRunningForProvider) {
        const pending: PendingCompletedActiveRun = {
          providerId: selectedActiveProviderId,
          startedAtMs:
            snapshot?.providerId === selectedActiveProviderId ? snapshot.startedAtMs : 0,
          droppedAtMs: Date.now(),
        };
        const { fresh, fallback } = findCompletedRunAfterActive(filteredRuns, pending);
        if (fresh) {
          pendingCompletedRunRef.current = null;
          setSelectedRunId(fresh.id);
          return;
        }
        pendingCompletedRunRef.current = pending;
        if (fallback) {
          setSelectedRunId(fallback.id);
          return;
        }
        if (filteredRuns.length > 0) {
          setSelectedRunId(filteredRuns[0].id);
        } else if (historyFilter !== "all" || initialRunId == null) {
          setSelectedRunId(null);
        }
        return;
      }
      pendingCompletedRunRef.current = null;
    }

    const pending = pendingCompletedRunRef.current;
    if (pending != null) {
      if (Date.now() - pending.droppedAtMs <= COMPLETED_RUN_MATCH_WINDOW_MS) {
        const { fresh, fallback } = findCompletedRunAfterActive(filteredRuns, pending);
        if (fresh) {
          pendingCompletedRunRef.current = null;
          setSelectedRunId(fresh.id);
          return;
        }
        if (fallback && selectedRunId == null) {
          setSelectedRunId(fallback.id);
          return;
        }
      } else {
        pendingCompletedRunRef.current = null;
      }
    }

    if (filteredRuns.length === 0) {
      if (historyFilter !== "all" || initialRunId == null) {
        setSelectedRunId(null);
        if (visibleActiveRuns.length > 0) {
          const firstActive = visibleActiveRuns[0];
          selectedActiveSnapshotRef.current = {
            providerId: firstActive.providerId,
            startedAtMs: firstActive.startedAtMs,
          };
          setSelectedActiveProviderId(firstActive.providerId);
        }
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
  }, [
    activeTab,
    filteredRuns,
    historyFilter,
    initialRunId,
    providerActiveRuns,
    selectedActiveProviderId,
    selectedRunId,
    visibleActiveRuns,
  ]);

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
    const epoch = quickProbeProgress.startOptimistic({
      kind: "quick_probe",
      stepLabel: "连通性探测",
      stepTotal: 1,
    });
    let succeeded = false;
    try {
      const outcome = await onTestAvailability(
        normalizeProviderAvailabilityOverrides({ model: probeModel, prompt: probePrompt })
      );
      setProbeOutcome(outcome);
      succeeded = outcome.status === "completed" && outcome.result.ok;
    } catch (error) {
      setProbeOutcome({ status: "failed", error: formatUnknownError(error) });
    } finally {
      quickProbeProgress.finishRun(succeeded, epoch);
      setProbePending(false);
    }
  };

  const handleRunIqNow = async () => {
    if (!canRunIqNow) return;
    setIqRunError(null);
    setIqRunResult(null);
    setIqProgressSlot("runNow");
    const epoch = iqRunProgress.startOptimistic({
      kind: "iq_run",
      stepLabel: "准备中",
      stepTotal:
        iqRunMode === "custom" ? Math.max(1, selectedCaseUuids.length) : Math.max(1, boundCaseCount),
    });
    let succeeded = false;
    try {
      const result = await runNowMutation.mutateAsync({
        providerId: provider.id,
        caseUuids: iqRunMode === "custom" ? selectedCaseUuids : null,
        modelOverride: iqModelOverride.trim() || null,
        reasoningEffortOverride: iqReasoningEffortOverride.trim() || null,
      });
      setIqRunResult(result);
      succeeded = true;
    } catch (error) {
      setIqRunError(formatUnknownError(error));
    } finally {
      iqRunProgress.finishRun(succeeded, epoch);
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
    setIqProgressSlot("retest");
    const epoch = iqRunProgress.startOptimistic({
      kind: "iq_run",
      stepLabel: "准备复测",
      stepTotal: 1,
    });
    let succeeded = false;
    try {
      const retested = await retestMutation.mutateAsync(runId);
      justCreatedRunIdRef.current = retested.summary.id;
      pendingCompletedRunRef.current = null;
      selectedActiveSnapshotRef.current = null;
      setSelectedActiveProviderId(null);
      setHistoryFilter("all");
      setSelectedRunId(retested.summary.id);
      succeeded = true;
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
    } finally {
      iqRunProgress.finishRun(succeeded, epoch);
    }
  };

  const usageSummary = hasAnyUsageTelemetry(usageSummaryQuery.data)
    ? usageSummaryQuery.data
    : null;
  const activeRunDetail = runDetailQuery.data ?? null;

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
                {formatIqTokenCount(usageSummary.todayIqUsage.totalTokens)}
              </span>
              <span>Token</span>
              {usageSummary.todayFingerprintRuns > 0 || usageSummary.todayFingerprintTokens > 0 ? (
                <span className="text-muted-foreground/85">
                  （指纹 {usageSummary.todayFingerprintRuns} 次 ·{" "}
                  {formatIqTokenCount(usageSummary.todayFingerprintTokens)}）
                </span>
              ) : null}
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono tabular-nums">
              <span className="font-sans text-muted-foreground">近 7 天</span>
              <span className="font-medium text-foreground">{usageSummary.last7DaysIqRuns}</span>
              <span>次 ·</span>
              <span className="font-medium text-foreground">
                {formatIqTokenCount(usageSummary.last7DaysIqUsage.totalTokens)}
              </span>
              <span>Token</span>
              {usageSummary.last7DaysFingerprintRuns > 0 ||
              usageSummary.last7DaysFingerprintTokens > 0 ? (
                <span className="text-muted-foreground/85">
                  （指纹 {usageSummary.last7DaysFingerprintRuns} 次 ·{" "}
                  {formatIqTokenCount(usageSummary.last7DaysFingerprintTokens)}）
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
                      <ProviderModelCombobox
                        id={id}
                        ariaDescribedBy={hintId}
                        ariaInvalid={Boolean(probeModelError)}
                        provider={provider}
                        extraSuggestedModels={[configuredModel]}
                        value={probeModel}
                        onChange={setProbeModel}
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

                <IqLiveProgressBanner
                  progress={quickProbeProgress.state}
                  externalRunning={isProbeBusy}
                  externalStepLabel="连通性探测"
                />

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

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_172px]">
                  <FormField
                    label="临时覆盖模型"
                    hint={
                      iqModelError ??
                      (activeIqIncludesFingerprint && iqModelOverride.trim()
                        ? "含指纹题，将自动按覆盖模型对齐预期目标"
                        : "留空使用配置或默认模型")
                    }
                  >
                    {(id, hintId) => (
                      <ProviderModelCombobox
                        id={id}
                        ariaDescribedBy={hintId}
                        ariaInvalid={Boolean(iqModelError)}
                        provider={provider}
                        extraSuggestedModels={[providerConfigQuery.data?.testModel, configuredModel]}
                        value={iqModelOverride}
                        onChange={setIqModelOverride}
                        placeholder="留空沿用供应商智商测试模型"
                        disabled={runNowMutation.isPending}
                      />
                    )}
                  </FormField>

                  <FormField
                    label="思考强度"
                    hint={
                      configuredReasoningEffort
                        ? `默认沿用配置（${configuredReasoningLabel}）`
                        : "默认跟随模型设置"
                    }
                  >
                    {(id, hintId) => (
                      <Select
                        id={id}
                        aria-label="智商测试思考强度"
                        aria-describedby={hintId}
                        value={iqReasoningEffortOverride}
                        disabled={runNowMutation.isPending}
                        onChange={(event) => setIqReasoningEffortOverride(event.currentTarget.value)}
                      >
                        <option value="">
                          {configuredReasoningEffort
                            ? `沿用配置（${configuredReasoningLabel}）`
                            : "跟随默认"}
                        </option>
                        {IQ_TEST_LIMITS.reasoningEfforts.map((effort) => (
                          <option key={effort} value={effort}>
                            {effort}（{IQ_REASONING_EFFORT_LABELS[effort]}）
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                </div>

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

                {iqProgressSlot === "runNow" || runNowMutation.isPending ? (
                  <IqLiveProgressBanner
                    progress={iqProgressSlot === "runNow" ? iqRunProgress.state : null}
                    externalRunning={runNowMutation.isPending}
                    externalStepLabel="准备中"
                  />
                ) : null}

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
                        {formatIqReasoningEffortWithKey(iqRunResult.reasoningEffort) ? (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            · 思考 {formatIqReasoningEffortWithKey(iqRunResult.reasoningEffort)}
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
                          {caseResult.fingerprint ? (
                            <IqCaseFingerprintDetail fingerprint={caseResult.fingerprint} />
                          ) : null}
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
                          pendingCompletedRunRef.current = null;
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
                {visibleActiveRuns.length === 0 && runsQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-4 py-5 text-xs text-muted-foreground">
                    <Spinner size="sm" />
                    <span>正在加载历史记录…</span>
                  </div>
                ) : visibleActiveRuns.length === 0 && runsQuery.isError ? (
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
                ) : visibleActiveRuns.length === 0 && filteredRuns.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                    暂无匹配的智商测试记录
                  </div>
                ) : (
                  <div className="divide-y divide-line-subtle/70">
                    {visibleActiveRuns.map((run) => {
                      const active = selectedActiveRun?.providerId === run.providerId;
                      const stepCounter = formatIqActiveStepCounter(run.stepIndex, run.stepTotal);
                      const stepSummary = run.stepLabel.trim() || "准备中";
                      return (
                        <button
                          key={`active-${run.providerId}`}
                          type="button"
                          aria-pressed={active}
                          data-testid={`active-iq-run-item-${run.providerId}`}
                          onClick={() => {
                            justCreatedRunIdRef.current = null;
                            pendingCompletedRunRef.current = null;
                            selectedActiveSnapshotRef.current = {
                              providerId: run.providerId,
                              startedAtMs: run.startedAtMs,
                            };
                            setSelectedActiveProviderId(run.providerId);
                            setSelectedRunId(null);
                          }}
                          className={cn(
                            "flex w-full min-w-0 flex-col gap-1 px-3.5 py-2.5 text-left transition-colors",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35",
                            active
                              ? "bg-state-selected text-state-selected-foreground"
                              : "bg-primary/5 hover:bg-state-hover/70"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium">
                              <span
                                aria-hidden="true"
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
                              />
                              <span className="shrink-0 whitespace-nowrap font-medium text-primary">
                                测试中
                              </span>
                              {stepCounter ? (
                                <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted-foreground">
                                  {stepCounter}
                                </span>
                              ) : null}
                            </span>
                            <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-medium tabular-nums text-primary">
                              {formatIqActiveElapsed(run.startedAtMs, activeNowMs)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                            <span className="whitespace-nowrap">
                              {formatIqRunTime(run.startedAtMs)}
                            </span>
                            <span className="shrink-0 whitespace-nowrap font-sans">
                              {IQ_TRIGGER_LABELS[run.triggerSource]}
                            </span>
                          </div>
                          {run.testedModel ? (
                            <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                              {run.testedModel}
                            </div>
                          ) : null}
                          <div className="truncate text-[10.5px] text-muted-foreground">
                            {stepSummary}
                          </div>
                        </button>
                      );
                    })}

                    {runsQuery.isLoading ? (
                      <div className="flex items-center gap-2 px-3.5 py-4 text-xs text-muted-foreground">
                        <Spinner size="sm" />
                        <span>正在加载历史记录…</span>
                      </div>
                    ) : runsQuery.isError ? (
                      <div className="space-y-2 px-3.5 py-4 text-xs">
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
                    ) : (
                      filteredRuns.map((run) => {
                        const active = selectedActiveRun == null && selectedRunId === run.id;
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
                                pendingCompletedRunRef.current = null;
                                selectedActiveSnapshotRef.current = null;
                                setSelectedActiveProviderId(null);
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
                                <span>{formatIqRunTime(run.finishedAtMs)}</span>
                                <span>{IQ_TRIGGER_LABELS[run.triggerSource]}</span>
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
                      })
                    )}
                  </div>
                )}
              </div>
            </aside>

            {/* Detail inspector */}
            <div className="min-h-0 min-w-0 flex-1 px-5 py-4 md:overflow-y-auto scrollbar-overlay">
              {selectedActiveRun != null ? (
                <IqActiveRunDetailView
                  run={selectedActiveRun}
                  casePromptByUuid={casePromptByUuid}
                />
              ) : selectedRunId == null ? (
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
                <IqRunDetailView
                  detail={activeRunDetail}
                  casePromptByUuid={casePromptByUuid}
                  protectPending={
                    protectRunMutation.isPending &&
                    pendingProtectRunId === activeRunDetail.summary.id
                  }
                  retestPending={retestMutation.isPending}
                  retestDisabled={unretestableRunIds.has(activeRunDetail.summary.id)}
                  retestProgress={iqProgressSlot === "retest" ? iqRunProgress.state : null}
                  showRetestBanner={iqProgressSlot === "retest"}
                  retestError={retestError}
                  onToggleProtected={(summary) => void handleToggleRunProtected(summary)}
                  onRetest={(runId) => void handleRetestRun(runId)}
                  onJumpToGallery={jumpToGallery}
                />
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
