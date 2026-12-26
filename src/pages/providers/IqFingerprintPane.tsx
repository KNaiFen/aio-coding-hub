import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Fingerprint,
  Lock,
  LockOpen,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import {
  IQ_CLIENT_SIMULATION_MODE_LABELS,
  IQ_FINGERPRINT_DECISION_LABELS,
  IQ_REASONING_EFFORT_LABELS,
  IQ_TEST_LIMITS,
} from "../../constants/iqTest";
import {
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useProviderIqConfigQuery,
  useProviderIqFingerprintRunMutation,
  useProviderIqFingerprintRunsQuery,
  useProviderIqFingerprintRunSetProtectedMutation,
} from "../../query/iqTest";
import type {
  IqTokenUsage,
  ProviderIqFingerprintCandidate,
  ProviderIqFingerprintDecision,
  ProviderIqFingerprintRunDetail,
  ProviderIqFingerprintSample,
} from "../../services/providers/iqTest";
import type { ProviderSummary } from "../../services/providers/providers";
import { ProviderModelCombobox } from "../../components/providers/ProviderModelCombobox";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { FormField } from "../../ui/FormField";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import { useIqRunProgress } from "../../hooks/useIqRunProgress";
import { IqLiveProgressBanner } from "./IqLiveProgressBanner";
import { formatIqReasoningEffort } from "./iqPresentation";
import { getConfiguredProbeModel, validateProbeOverride } from "./providerProbeDefaults";

const FINGERPRINT_HISTORY_LIMIT = 50;
const FINGERPRINT_KINDS = ["fingerprint"] as const;

const RUN_TIME_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatTokenCount(count: number): string {
  return Number.isFinite(count) ? count.toLocaleString("zh-CN") : "0";
}

function formatShortSha(sha: string | null | undefined): string {
  const trimmed = sha?.trim() ?? "";
  if (!trimmed) return "—";
  return trimmed.length > 12 ? `${trimmed.slice(0, 12)}…` : trimmed;
}

function formatRunTime(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return "—";
  return RUN_TIME_FORMATTER.format(new Date(timestampMs));
}

function formatProbability(probability: number | null | undefined): string | null {
  if (probability == null || !Number.isFinite(probability)) return null;
  const clamped = Math.max(0, Math.min(1, probability));
  return `${(clamped * 100).toFixed(1)}%`;
}

function formatScore(score: number): string {
  return Number.isFinite(score) ? score.toFixed(2) : "—";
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

function decisionDotClass(decision: ProviderIqFingerprintDecision): string {
  switch (decision) {
    case "scored":
      return "bg-emerald-500";
    case "partial":
      return "bg-amber-500";
    case "not_model":
      return "bg-indigo-500";
    case "error":
      return "bg-rose-500";
    default:
      return "bg-muted-foreground/60";
  }
}

function decisionTextClass(decision: ProviderIqFingerprintDecision): string {
  switch (decision) {
    case "scored":
      return "text-emerald-700 dark:text-emerald-300";
    case "partial":
      return "text-amber-700 dark:text-amber-300";
    case "not_model":
      return "text-indigo-700 dark:text-indigo-300";
    case "error":
      return "text-rose-700 dark:text-rose-300";
    default:
      return "text-muted-foreground";
  }
}

function decisionBadgeClass(decision: ProviderIqFingerprintDecision): string {
  switch (decision) {
    case "scored":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "partial":
      return "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "not_model":
      return "border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300";
    case "error":
      return "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300";
    default:
      return "border-line-subtle bg-surface-inset text-muted-foreground";
  }
}

function decisionGuidance(decision: ProviderIqFingerprintDecision): string | null {
  switch (decision) {
    case "partial":
      return "仅部分采样有效，当前仅展示未校准排序分，建议重新检测以获取校准概率。";
    case "unscorable":
      return "有效采样不足，未能完成离线匹配，请确认目标模型能完整输出随机整数序列后重试。";
    case "not_model":
      return "采样数列的统计分布不符合典型语言模型特征，可能受到固定规则、截断或异常响应影响。";
    default:
      return null;
  }
}

function finishReasonBadge(finishReason: string | null): { label: string; className: string } | null {
  const trimmed = finishReason?.trim() ?? "";
  if (!trimmed) return null;
  if (trimmed === "length" || trimmed === "max_tokens") {
    return {
      label: `截断 · ${trimmed}`,
      className:
        "rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-px text-amber-700 dark:text-amber-300",
    };
  }
  if (trimmed === "content_filter") {
    return {
      label: "安全拦截 · content_filter",
      className:
        "rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-px text-rose-700 dark:text-rose-300",
    };
  }
  return null;
}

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
  const finiteScores = candidates.map((item) => item.score).filter((value) => Number.isFinite(value));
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

function sampleStatusInfo(sample: ProviderIqFingerprintSample): {
  label: string;
  className: string;
} {
  if (sample.error) {
    return {
      label: "失败",
      className: "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    };
  }
  if (sample.accepted) {
    return {
      label: "有效",
      className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    };
  }
  return {
    label: "不足",
    className: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  };
}

export function IqFingerprintPane({ provider }: { provider: ProviderSummary }) {
  const [modelOverride, setModelOverride] = useState("");
  const [concurrencyOverride, setConcurrencyOverride] = useState<number | null>(null);
  const [reasoningEffortOverride, setReasoningEffortOverride] = useState("");
  const [runError, setRunError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [createdRunFallback, setCreatedRunFallback] =
    useState<ProviderIqFingerprintRunDetail | null>(null);
  const [pendingProtectRunId, setPendingProtectRunId] = useState<number | null>(null);

  const bankStatusQuery = useIqFingerprintBankStatusQuery();
  const globalSettingsQuery = useIqGlobalSettingsQuery();
  const configQuery = useProviderIqConfigQuery(provider.id);
  const runsQuery = useProviderIqFingerprintRunsQuery(provider.id, FINGERPRINT_HISTORY_LIMIT);

  const defaultConcurrency = Math.min(
    IQ_TEST_LIMITS.fingerprintConcurrency.max,
    Math.max(
      IQ_TEST_LIMITS.fingerprintConcurrency.min,
      globalSettingsQuery.data?.fingerprintConcurrency ?? 3
    )
  );
  const effectiveConcurrency = concurrencyOverride ?? defaultConcurrency;

  const syncMutation = useIqFingerprintBankSyncMutation();
  const runMutation = useProviderIqFingerprintRunMutation();
  const protectMutation = useProviderIqFingerprintRunSetProtectedMutation();
  const fingerprintProgress = useIqRunProgress({
    providerId: provider.id,
    kinds: FINGERPRINT_KINDS,
  });

  const modelOverrideError = validateProbeOverride(modelOverride, 256);
  const configuredProbeModel = getConfiguredProbeModel(provider);
  const effectiveDefaultModel =
    configQuery.data?.testModel?.trim() || configuredProbeModel || null;

  const isBankDesktopUnavailable = bankStatusQuery.isSuccess && bankStatusQuery.data === null;
  const isRunsDesktopUnavailable = runsQuery.isSuccess && runsQuery.data === null;
  const isDesktopUnavailable = isBankDesktopUnavailable || isRunsDesktopUnavailable;

  const bankStatus = bankStatusQuery.data ?? null;

  const displayRuns = useMemo(() => {
    const rows = runsQuery.data ?? [];
    if (
      createdRunFallback &&
      createdRunFallback.providerId === provider.id &&
      !rows.some((row) => row.id === createdRunFallback.id)
    ) {
      return [createdRunFallback, ...rows];
    }
    return rows;
  }, [createdRunFallback, provider.id, runsQuery.data]);

  useEffect(() => {
    setModelOverride("");
    setReasoningEffortOverride("");
    setRunError(null);
    setSelectedRunId(null);
    setCreatedRunFallback(null);
    setPendingProtectRunId(null);
  }, [provider.id]);

  useEffect(() => {
    if (!createdRunFallback) return;
    if (runsQuery.data?.some((row) => row.id === createdRunFallback.id)) {
      setCreatedRunFallback(null);
    }
  }, [createdRunFallback, runsQuery.data]);

  useEffect(() => {
    if (displayRuns.length === 0) {
      setSelectedRunId(null);
      return;
    }
    setSelectedRunId((current) =>
      current != null && displayRuns.some((row) => row.id === current) ? current : displayRuns[0].id
    );
  }, [displayRuns]);

  const activeRun = useMemo(
    () => displayRuns.find((row) => row.id === selectedRunId) ?? displayRuns[0] ?? null,
    [displayRuns, selectedRunId]
  );

  const handleSyncBank = async (force: boolean) => {
    if (isBankDesktopUnavailable || syncMutation.isPending || runMutation.isPending) return;
    try {
      const next = await syncMutation.mutateAsync(force);
      toast(next.ready ? (force ? "参考指纹库已强制更新" : "参考指纹库已同步") : "参考指纹库未就绪");
    } catch (error) {
      toast(`同步参考指纹库失败：${formatUnknownError(error)}`);
    }
  };

  const handleRunFingerprint = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      isDesktopUnavailable ||
      runMutation.isPending ||
      syncMutation.isPending ||
      Boolean(modelOverrideError)
    ) {
      return;
    }
    setRunError(null);
    const epoch = fingerprintProgress.startOptimistic({
      kind: "fingerprint",
      stepLabel: "准备中",
      stepTotal: 3,
    });
    let succeeded = false;
    try {
      const created = await runMutation.mutateAsync({
        providerId: provider.id,
        modelOverride: modelOverride.trim() || null,
        concurrencyOverride: effectiveConcurrency,
        reasoningEffortOverride: reasoningEffortOverride.trim() || null,
      });
      setCreatedRunFallback(created);
      setSelectedRunId(created.id);
      succeeded = true;
      toast("模型指纹 3 采样检测已完成");
    } catch (error) {
      const message = formatUnknownError(error);
      setRunError(message);
      toast(`模型指纹检测失败：${message}`);
    } finally {
      fingerprintProgress.finishRun(succeeded, epoch);
    }
  };

  const handleToggleProtected = async (target: ProviderIqFingerprintRunDetail) => {
    if (protectMutation.isPending) return;
    const nextProtected = !target.isProtected;
    setPendingProtectRunId(target.id);
    try {
      const updated = await protectMutation.mutateAsync({
        providerId: target.providerId,
        runId: target.id,
        isProtected: nextProtected,
      });
      if (!updated) {
        toast("指纹记录不存在或未更新");
        return;
      }
      setCreatedRunFallback((current) =>
        current && current.id === target.id ? { ...current, isProtected: nextProtected } : current
      );
      toast(nextProtected ? "已保护锁定该指纹记录" : "已取消指纹记录保护锁定");
    } catch (error) {
      toast(`更新保护状态失败：${formatUnknownError(error)}`);
    } finally {
      setPendingProtectRunId(null);
    }
  };

  const activeTopCandidates = activeRun ? activeRun.topK.slice(0, 5) : [];
  const topCandidate = activeTopCandidates[0] ?? null;
  const hasCalibratedProbabilities = activeTopCandidates.some((item) => item.probability != null);
  const candidateBarWidths = computeCandidateBarWidths(
    activeTopCandidates,
    hasCalibratedProbabilities
  );
  const acceptedSampleCount = activeRun
    ? activeRun.samples.filter((sample) => sample.accepted).length
    : 0;
  const totalSampleCount = activeRun ? activeRun.samples.length || 3 : 3;
  const isResponseModelMismatch = Boolean(
    activeRun?.responseModel?.trim() &&
      activeRun.testedModel.trim() &&
      activeRun.responseModel.trim() !== activeRun.testedModel.trim()
  );
  const guidanceText = activeRun ? decisionGuidance(activeRun.decision) : null;

  const clientModeLabel = configQuery.data
    ? IQ_CLIENT_SIMULATION_MODE_LABELS[configQuery.data.clientSimulationMode]
    : configQuery.isLoading
      ? "读取中…"
      : "标准 API";
  const reasoningLabel = configQuery.isLoading
    ? "读取中…"
    : formatIqReasoningEffort(configQuery.data?.reasoningEffort);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:overflow-hidden">
      {/* Bank status & sync strip */}
      <div
        data-testid="fingerprint-bank-strip"
        className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line-subtle bg-surface-inset/40 px-5 py-2.5 text-xs"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {bankStatusQuery.isLoading ? (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <Spinner size="sm" />
              正在读取参考指纹库状态…
            </span>
          ) : bankStatusQuery.isError ? (
            <span role="alert" className="inline-flex flex-wrap items-center gap-2 text-rose-700 dark:text-rose-300">
              <span>读取参考库失败：{formatUnknownError(bankStatusQuery.error)}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-6 whitespace-nowrap px-2 text-[11px]"
                onClick={() => void bankStatusQuery.refetch()}
              >
                重试
              </Button>
            </span>
          ) : isBankDesktopUnavailable ? (
            <span className="text-muted-foreground">仅桌面应用支持参考指纹库与离线检测</span>
          ) : bankStatus?.ready ? (
            <>
              <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                已就绪
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                模型 <span className="font-medium text-foreground">{bankStatus.modelCount}</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                构建 {bankStatus.builtAt ?? "—"}
              </span>
              <span
                title={bankStatus.sha256 ?? undefined}
                className="font-mono text-[11px] tabular-nums text-muted-foreground"
              >
                SHA {formatShortSha(bankStatus.sha256)}
              </span>
            </>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              未下载参考指纹库
            </span>
          )}
          <span className="text-[11px] text-muted-foreground">通过应用代理下载，不上传用户数据</span>
        </div>

        <Button
          type="button"
          variant={bankStatus?.ready ? "secondary" : "primary"}
          size="sm"
          className="h-7 shrink-0 whitespace-nowrap"
          disabled={
            isBankDesktopUnavailable ||
            bankStatusQuery.isLoading ||
            syncMutation.isPending ||
            runMutation.isPending
          }
          onClick={() => void handleSyncBank(Boolean(bankStatus?.ready))}
        >
          {syncMutation.isPending ? (
            <>
              <span aria-hidden="true" className="inline-flex">
                <Spinner size="sm" />
              </span>
              同步中…
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              {bankStatus?.ready ? "强制更新" : "同步参考库"}
            </>
          )}
        </Button>
      </div>

      {/* 3-sample run controls */}
      <form
        onSubmit={(event) => void handleRunFingerprint(event)}
        className="shrink-0 space-y-2 border-b border-line-subtle bg-surface-panel px-5 py-3"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <FormField
            label="被测模型"
            hint={modelOverrideError ?? "留空沿用供应商配置或默认模型"}
            className="min-w-0 flex-1"
          >
            {(id, hintId) => (
              <ProviderModelCombobox
                id={id}
                ariaDescribedBy={hintId}
                ariaInvalid={Boolean(modelOverrideError)}
                provider={provider}
                extraSuggestedModels={[effectiveDefaultModel]}
                value={modelOverride}
                onChange={setModelOverride}
                placeholder={effectiveDefaultModel ?? "留空沿用供应商默认模型"}
                disabled={isDesktopUnavailable || runMutation.isPending}
              />
            )}
          </FormField>

          <FormField label="并发数" hint="同时发出采样数" className="w-full sm:w-28">
            {(id, hintId) => (
              <Select
                id={id}
                aria-label="指纹采样并发数"
                aria-describedby={hintId}
                value={String(effectiveConcurrency)}
                disabled={isDesktopUnavailable || runMutation.isPending}
                onChange={(event) => setConcurrencyOverride(Number(event.currentTarget.value))}
              >
                <option value="1">1 并发（串行）</option>
                <option value="2">2 并发</option>
                <option value="3">3 并发（默认）</option>
              </Select>
            )}
          </FormField>

          <FormField label="思考强度" hint="留空沿用供应商配置" className="w-full sm:w-36">
            {(id, hintId) => (
              <Select
                id={id}
                aria-label="指纹检测思考强度"
                aria-describedby={hintId}
                value={reasoningEffortOverride}
                disabled={isDesktopUnavailable || runMutation.isPending}
                onChange={(event) => setReasoningEffortOverride(event.currentTarget.value)}
              >
                <option value="">
                  {configQuery.isLoading
                    ? "沿用配置（读取中…）"
                    : configQuery.data?.reasoningEffort?.trim()
                      ? `沿用配置（${reasoningLabel}）`
                      : "沿用配置（默认）"}
                </option>
                {IQ_TEST_LIMITS.reasoningEfforts.map((effort) => (
                  <option key={effort} value={effort}>
                    {effort}（{IQ_REASONING_EFFORT_LABELS[effort]}）
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:pb-0.5">
            <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
              <div className="inline-flex items-center gap-1 whitespace-nowrap">
                <dt>模拟</dt>
                <dd className="font-medium text-foreground">{clientModeLabel}</dd>
              </div>
            </dl>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={
                isDesktopUnavailable ||
                runMutation.isPending ||
                syncMutation.isPending ||
                Boolean(modelOverrideError)
              }
            >
              {runMutation.isPending ? (
                <>
                  <span aria-hidden="true" className="inline-flex">
                    <Spinner size="sm" />
                  </span>
                  采样检测中…
                </>
              ) : (
                <>
                  <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                  开始 3 采样检测
                </>
              )}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>
            基于 3 次低熵随机序列离线统计匹配，沿用供应商智商配置，仅供辅助鉴别底层模型，不入定时调度与熔断。
          </span>
        </div>

        <IqLiveProgressBanner
          progress={fingerprintProgress.state}
          externalRunning={runMutation.isPending}
          externalStepLabel="正在执行 3 次采样并离线分析，请稍候…"
        />

        {runError ? (
          <div role="alert" className="break-words text-xs text-rose-700 dark:text-rose-300">
            检测失败：{runError}
          </div>
        ) : null}
      </form>

      {/* Main split area: history list + selected detail stage */}
      <div className="flex flex-1 flex-col md:min-h-0 md:grid md:grid-cols-[288px_minmax(0,1fr)] md:overflow-hidden">
        <aside
          aria-label="指纹检测历史"
          className="flex shrink-0 flex-col border-b border-line-subtle bg-surface-inset/35 md:min-h-0 md:overflow-y-auto md:border-b-0 md:border-r scrollbar-overlay"
        >
          {runsQuery.isLoading ? (
            <div className="flex items-center gap-2 px-4 py-5 text-xs text-muted-foreground">
              <Spinner size="sm" />
              <span>正在加载检测历史…</span>
            </div>
          ) : runsQuery.isError ? (
            <div className="space-y-2 px-4 py-5 text-xs">
              <div role="alert" className="text-rose-700 dark:text-rose-300">
                读取历史失败：{formatUnknownError(runsQuery.error)}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="whitespace-nowrap"
                onClick={() => void runsQuery.refetch()}
              >
                重试
              </Button>
            </div>
          ) : isRunsDesktopUnavailable ? (
            <div className="px-4 py-6 text-center text-xs text-muted-foreground">
              仅桌面应用支持模型指纹检测历史
            </div>
          ) : displayRuns.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-muted-foreground">
              暂无指纹检测记录
            </div>
          ) : (
            <div className="divide-y divide-line-subtle/70">
              {displayRuns.map((run) => {
                const active = activeRun?.id === run.id;
                const rowTop = run.topK[0] ?? null;
                const rowModelLabel = rowTop?.modelName || run.predictedModel || run.testedModel;
                const rowProb = formatProbability(run.confidence);
                const protectBusy = protectMutation.isPending && pendingProtectRunId === run.id;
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
                      onClick={() => setSelectedRunId(run.id)}
                      className="flex min-w-0 flex-1 flex-col gap-1 px-3.5 py-2.5 pr-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "h-1.5 w-1.5 shrink-0 rounded-full",
                              decisionDotClass(run.decision)
                            )}
                          />
                          <span className={cn("truncate", decisionTextClass(run.decision))}>
                            {IQ_FINGERPRINT_DECISION_LABELS[run.decision]}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {rowProb ?? "—"}
                        </span>
                      </div>
                      <div className="truncate font-mono text-[11px] text-foreground">
                        {rowModelLabel || "—"}
                      </div>
                      <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                        <span>{formatRunTime(run.createdAtMs)}</span>
                        <span>{formatTokenCount(run.totalTokens)} Tok</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label={run.isProtected ? "取消保护该指纹记录" : "保护锁定该指纹记录"}
                      aria-pressed={run.isProtected}
                      title={run.isProtected ? "已保护锁定，点击取消" : "保护锁定，避免自动清理"}
                      disabled={protectMutation.isPending}
                      onClick={() => void handleToggleProtected(run)}
                      className={cn(
                        "flex w-9 shrink-0 items-center justify-center transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35",
                        run.isProtected
                          ? "text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300"
                          : "text-muted-foreground/55 hover:text-foreground",
                        protectMutation.isPending ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                        protectBusy && "opacity-40"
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
        </aside>

        {/* Detail stage */}
        <div className="min-w-0 flex-1 px-5 py-4 md:min-h-0 md:overflow-y-auto scrollbar-overlay">
          {isRunsDesktopUnavailable ? (
            <EmptyState
              title="桌面端专用功能"
              description="请在 AIO Coding Hub 桌面应用中执行模型指纹检测与查看历史记录。"
            />
          ) : runsQuery.isLoading && !activeRun ? (
            <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
              <Spinner size="sm" />
              <span>正在加载检测详情…</span>
            </div>
          ) : !activeRun ? (
            <EmptyState
              title="尚未进行模型指纹检测"
              description="点击上方「开始 3 采样检测」即可执行离线序列统计匹配并留存记录。"
            />
          ) : (
            <div className="space-y-5">
              {/* Result header */}
              <div className="space-y-2.5 border-b border-line-subtle pb-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium",
                          decisionBadgeClass(activeRun.decision)
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn("h-1.5 w-1.5 rounded-full", decisionDotClass(activeRun.decision))}
                        />
                        {IQ_FINGERPRINT_DECISION_LABELS[activeRun.decision]}
                      </span>
                      {formatProbability(activeRun.confidence) ? (
                        <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                          {formatProbability(activeRun.confidence)}
                        </span>
                      ) : null}
                      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatRunTime(activeRun.createdAtMs)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      <span>
                        有效采样 {acceptedSampleCount} / {totalSampleCount}
                      </span>
                      <span>总计 {formatTokenCount(activeRun.totalTokens)} Token</span>
                      <span>库版本 {activeRun.bankVersion || "—"}</span>
                      <span title={activeRun.bankSha256 || undefined}>
                        SHA {formatShortSha(activeRun.bankSha256)}
                      </span>
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="shrink-0 whitespace-nowrap"
                    aria-pressed={activeRun.isProtected}
                    disabled={protectMutation.isPending}
                    onClick={() => void handleToggleProtected(activeRun)}
                  >
                    {activeRun.isProtected ? (
                      <Lock
                        className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                        aria-hidden="true"
                      />
                    ) : (
                      <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {activeRun.isProtected ? "已保护" : "保护锁定"}
                  </Button>
                </div>

                {activeRun.error ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{activeRun.error}</span>
                  </div>
                ) : guidanceText ? (
                  <div className="text-xs text-muted-foreground">{guidanceText}</div>
                ) : null}
              </div>

              {/* Claimed vs Predicted comparison */}
              <section aria-label="声称模型与预测模型对照" className="space-y-2">
                <h4 className="text-xs font-semibold text-foreground">声称模型 vs 预测模型</h4>
                <div className="grid grid-cols-1 divide-y divide-line-subtle border-y border-line-subtle sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="min-w-0 py-2.5 sm:pr-4">
                    <div className="text-[11px] text-muted-foreground">请求模型</div>
                    <div
                      title={activeRun.testedModel}
                      className="mt-0.5 truncate font-mono text-xs font-medium text-foreground"
                    >
                      {activeRun.testedModel || "—"}
                    </div>
                  </div>
                  <div className="min-w-0 py-2.5 sm:px-4">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>上游声称</span>
                      {isResponseModelMismatch ? (
                        <span className="whitespace-nowrap rounded border border-amber-500/35 bg-amber-500/10 px-1 py-px text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          与请求不同
                        </span>
                      ) : null}
                    </div>
                    <div
                      title={activeRun.responseModel ?? undefined}
                      className="mt-0.5 truncate font-mono text-xs font-medium text-foreground"
                    >
                      {activeRun.responseModel || "未返回"}
                    </div>
                  </div>
                  <div className="min-w-0 py-2.5 sm:pl-4">
                    <div className="text-[11px] text-muted-foreground">指纹预测</div>
                    <div
                      title={activeRun.predictedModel ?? undefined}
                      className="mt-0.5 truncate text-xs font-semibold text-foreground"
                    >
                      {topCandidate?.modelName || activeRun.predictedModel || "无匹配"}
                    </div>
                    {topCandidate ? (
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
                        {topCandidate.familyName}
                        {activeRun.predictedModel &&
                        activeRun.predictedModel !== topCandidate.modelName
                          ? ` · ${activeRun.predictedModel}`
                          : ""}
                      </div>
                    ) : null}
                  </div>
                </div>
              </section>

              {/* Top-5 candidates */}
              <section aria-label="Top-5 候选相似度" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-foreground">Top-5 候选相似度</h4>
                  <span className="text-[11px] text-muted-foreground">
                    {activeTopCandidates.length === 0
                      ? "无匹配候选"
                      : hasCalibratedProbabilities
                        ? "校准概率"
                        : "未校准排序分"}
                  </span>
                </div>

                {activeTopCandidates.length === 0 ? (
                  <div className="border-y border-line-subtle py-3 text-xs text-muted-foreground">
                    本次检测未产生候选相似度结果。
                  </div>
                ) : (
                  <ol className="divide-y divide-line-subtle/70 border-y border-line-subtle">
                    {activeTopCandidates.map((candidate, index) => {
                      const barWidth = candidateBarWidths[index] ?? 0;
                      const probLabel = formatProbability(candidate.probability);
                      const scoreLabel = formatScore(candidate.score);
                      const isTop = index === 0;
                      return (
                        <li
                          key={`${candidate.modelId}-${index}`}
                          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-baseline gap-2">
                              <span
                                className={cn(
                                  "truncate text-xs",
                                  isTop ? "font-semibold text-foreground" : "font-medium text-foreground/90"
                                )}
                              >
                                {candidate.modelName}
                              </span>
                              <span className="shrink-0 truncate text-[11px] text-muted-foreground">
                                {candidate.familyName}
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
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
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <div
                              className={cn(
                                "text-xs",
                                isTop ? "font-semibold text-foreground" : "text-foreground/85"
                              )}
                            >
                              {hasCalibratedProbabilities ? (probLabel ?? scoreLabel) : scoreLabel}
                            </div>
                            <div className="text-[10.5px] text-muted-foreground">
                              {hasCalibratedProbabilities
                                ? `排序分 ${scoreLabel}`
                                : "排序分"}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>

              {/* 3-sample diagnostics */}
              <section aria-label="采样明细" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-foreground">采样明细</h4>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    有效 {acceptedSampleCount} / {totalSampleCount}
                  </span>
                </div>

                {activeRun.samples.length === 0 ? (
                  <div className="border-y border-line-subtle py-3 text-xs text-muted-foreground">
                    无采样明细数据。
                  </div>
                ) : (
                  <div className="divide-y divide-line-subtle/70 border-y border-line-subtle">
                    {activeRun.samples.map((sample, index) => {
                      const status = sampleStatusInfo(sample);
                      const finishBadge = finishReasonBadge(sample.finishReason);
                      return (
                        <div key={`${sample.challengeId}-${index}`} className="space-y-1 py-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  "shrink-0 whitespace-nowrap rounded border px-1.5 py-px text-[10.5px] font-medium",
                                  status.className
                                )}
                              >
                                {status.label}
                              </span>
                              <span className="truncate font-mono text-[11.5px] text-foreground">
                                {sample.challengeId}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                              <span>
                                整数{" "}
                                <span className="text-foreground">{sample.parsedCount}</span> /{" "}
                                {sample.expectedCount}
                              </span>
                              <span
                                className={cn(
                                  sample.outOfRangeCount > 0 &&
                                    "font-medium text-amber-700 dark:text-amber-300"
                                )}
                              >
                                越界 {sample.outOfRangeCount}
                              </span>
                              {hasTokenBreakdown(sample.usage) ? (
                                <span>{formatTokenCount(sample.usage.totalTokens)} Token</span>
                              ) : null}
                            </div>
                          </div>

                          {finishBadge || sample.responseModel || hasTokenBreakdown(sample.usage) ? (
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                              {finishBadge ? (
                                <span className={finishBadge.className}>{finishBadge.label}</span>
                              ) : null}
                              {sample.responseModel ? (
                                <span>响应模型：{sample.responseModel}</span>
                              ) : null}
                              {hasTokenBreakdown(sample.usage) ? (
                                <span>
                                  输入 {formatTokenCount(sample.usage.inputTokens)} · 输出{" "}
                                  {formatTokenCount(sample.usage.outputTokens)} · 思考{" "}
                                  {formatTokenCount(sample.usage.reasoningTokens)} · 缓存{" "}
                                  {formatTokenCount(sample.usage.cacheReadTokens)}
                                </span>
                              ) : null}
                            </div>
                          ) : null}

                          {sample.error ? (
                            <div
                              role="alert"
                              className="break-words text-[11.5px] text-rose-700 dark:text-rose-300"
                            >
                              {sample.error}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
