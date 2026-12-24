import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Image as ImageIcon, Lock, LockOpen, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { CLI_FILTER_ITEMS, CLI_KEYS, cliShortLabel, type CliFilterKey } from "../../constants/clis";
import { IQ_VERDICT_LABELS } from "../../constants/iqTest";
import { useIqRunProgress } from "../../hooks/useIqRunProgress";
import {
  useActiveIqRunsQuery,
  useGlobalIqRunsQuery,
  useIqTestCasesQuery,
  useProviderIqRunDetailQuery,
  useProviderIqRunRetestMutation,
  useProviderIqRunSetProtectedMutation,
  type ActiveIqRunSnapshot,
  type GlobalIqRunSummary,
} from "../../query/iqTest";
import { providersKeys } from "../../query/keys";
import { providersList } from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import { formatDurationMs } from "../../utils/formatters";
import { IqActiveRunDetailView } from "../providers/IqActiveRunDetailView";
import { IqRunDetailView } from "../providers/IqRunDetailView";
import {
  IQ_TRIGGER_LABELS,
  findCompletedRunAfterActive,
  formatIqActiveElapsed,
  formatIqActiveStepCounter,
  formatIqRunTime,
  formatIqTokenCount,
  verdictDotClass,
  verdictTextClass,
  type PendingCompletedActiveRun,
} from "../providers/iqPresentation";

type VerdictFilterOption =
  | "all"
  | "pass"
  | "abnormal"
  | "needs_review"
  | "judge_error"
  | "transport_error";

const VERDICT_FILTER_OPTIONS: Array<{ value: VerdictFilterOption; label: string }> = [
  { value: "all", label: "全部结论" },
  { value: "pass", label: "通过" },
  { value: "abnormal", label: "降智异常" },
  { value: "needs_review", label: "截断复核" },
  { value: "judge_error", label: "裁判异常" },
  { value: "transport_error", label: "传输错误" },
];

const IQ_RUN_KINDS = ["iq_run", "fingerprint"] as const;
const ACTIVE_LIST_TICK_MS = 1000;
const COMPLETED_RUN_MATCH_WINDOW_MS = 10_000;

export function GlobalIqHistoryTab({
  onJumpToGallery,
}: {
  onJumpToGallery: (runId: number) => void;
}) {
  const [cliFilter, setCliFilter] = useState<CliFilterKey>("all");
  const [providerFilter, setProviderFilter] = useState<number | null>(null);
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilterOption>("all");
  const [selectedActiveProviderId, setSelectedActiveProviderId] = useState<number | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [activeNowMs, setActiveNowMs] = useState(() => Date.now());
  const [pendingProtectRunId, setPendingProtectRunId] = useState<number | null>(null);
  const [retestError, setRetestError] = useState<string | null>(null);
  const [unretestableRunIds, setUnretestableRunIds] = useState<Set<number>>(() => new Set());
  const [retestActiveProviderId, setRetestActiveProviderId] = useState<number | null>(null);
  const justCreatedRunIdRef = useRef<number | null>(null);
  const selectedActiveSnapshotRef = useRef<{ providerId: number; startedAtMs: number } | null>(
    null
  );
  const pendingCompletedRunRef = useRef<PendingCompletedActiveRun | null>(null);

  const crossCliQueries = useQueries({
    queries: CLI_KEYS.map((cliKey) => ({
      queryKey: providersKeys.list(cliKey),
      queryFn: () => providersList(cliKey),
    })),
  });

  const apiVerdictFilter =
    verdictFilter === "pass" || verdictFilter === "judge_error" || verdictFilter === "transport_error"
      ? verdictFilter
      : null;
  const apiLimit = verdictFilter === "abnormal" || verdictFilter === "needs_review" ? 200 : 100;

  const activeRunsQuery = useActiveIqRunsQuery({ enabled: true });
  const runsQuery = useGlobalIqRunsQuery({
    cliKey: cliFilter === "all" ? null : cliFilter,
    providerId: providerFilter,
    verdictFilter: apiVerdictFilter,
    limit: apiLimit,
  });
  const casesQuery = useIqTestCasesQuery();
  const retestMutation = useProviderIqRunRetestMutation();
  const protectMutation = useProviderIqRunSetProtectedMutation();

  const allProviders = useMemo(() => {
    const items = crossCliQueries.flatMap((query) => query.data ?? []);
    return items.sort((a, b) => {
      const cliCompare = a.cli_key.localeCompare(b.cli_key);
      if (cliCompare !== 0) return cliCompare;
      return a.name.localeCompare(b.name, "zh-CN");
    });
  }, [crossCliQueries]);

  const rawActiveRuns = useMemo(() => activeRunsQuery.data ?? [], [activeRunsQuery.data]);
  const visibleActiveRuns = useMemo(() => {
    if (verdictFilter !== "all") return [];
    return rawActiveRuns.filter((run) => {
      if (cliFilter !== "all" && run.cliKey !== cliFilter) return false;
      if (providerFilter != null && run.providerId !== providerFilter) return false;
      return true;
    });
  }, [cliFilter, providerFilter, rawActiveRuns, verdictFilter]);

  const rawRuns = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);

  const providerOptions = useMemo(() => {
    const map = new Map<number, { id: number; cliKey: string; name: string }>();
    for (const provider of allProviders) {
      if (cliFilter !== "all" && provider.cli_key !== cliFilter) continue;
      map.set(provider.id, {
        id: provider.id,
        cliKey: provider.cli_key,
        name: provider.name,
      });
    }
    for (const run of rawActiveRuns) {
      if (cliFilter !== "all" && run.cliKey !== cliFilter) continue;
      if (!map.has(run.providerId)) {
        map.set(run.providerId, {
          id: run.providerId,
          cliKey: run.cliKey,
          name: run.providerName,
        });
      }
    }
    for (const entry of rawRuns) {
      if (cliFilter !== "all" && entry.cliKey !== cliFilter) continue;
      if (!map.has(entry.summary.providerId)) {
        map.set(entry.summary.providerId, {
          id: entry.summary.providerId,
          cliKey: entry.cliKey,
          name: entry.providerName,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const cliCompare = a.cliKey.localeCompare(b.cliKey);
      if (cliCompare !== 0) return cliCompare;
      return a.name.localeCompare(b.name, "zh-CN");
    });
  }, [allProviders, cliFilter, rawActiveRuns, rawRuns]);

  const filteredRuns = useMemo(() => {
    if (verdictFilter === "abnormal") {
      return rawRuns.filter(
        (entry) =>
          entry.summary.overallVerdict === "degraded" || entry.summary.overallVerdict === "fail"
      );
    }
    if (verdictFilter === "needs_review") {
      return rawRuns.filter(
        (entry) =>
          entry.summary.overallVerdict === "truncated" || entry.summary.overallVerdict === "review"
      );
    }
    return rawRuns;
  }, [rawRuns, verdictFilter]);

  const hasVisibleActiveRuns = visibleActiveRuns.length > 0;
  useEffect(() => {
    if (!hasVisibleActiveRuns) return;
    setActiveNowMs(Date.now());
    const timer = window.setInterval(() => {
      setActiveNowMs(Date.now());
    }, ACTIVE_LIST_TICK_MS);
    return () => window.clearInterval(timer);
  }, [hasVisibleActiveRuns]);

  useEffect(() => {
    const runSummaries = filteredRuns.map((entry) => entry.summary);

    if (justCreatedRunIdRef.current != null) {
      const targetId = justCreatedRunIdRef.current;
      if (filteredRuns.some((entry) => entry.summary.id === targetId)) {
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

      const stillRunningGlobally = rawActiveRuns.some(
        (run) => run.providerId === selectedActiveProviderId
      );
      const snapshot = selectedActiveSnapshotRef.current;
      selectedActiveSnapshotRef.current = null;
      setSelectedActiveProviderId(null);

      if (!stillRunningGlobally) {
        const pending: PendingCompletedActiveRun = {
          providerId: selectedActiveProviderId,
          startedAtMs:
            snapshot?.providerId === selectedActiveProviderId ? snapshot.startedAtMs : 0,
          droppedAtMs: Date.now(),
        };
        const { fresh, fallback } = findCompletedRunAfterActive(runSummaries, pending);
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
          setSelectedRunId(filteredRuns[0].summary.id);
        } else {
          setSelectedRunId(null);
        }
        return;
      }
      pendingCompletedRunRef.current = null;
    }

    const pending = pendingCompletedRunRef.current;
    if (pending != null) {
      if (Date.now() - pending.droppedAtMs <= COMPLETED_RUN_MATCH_WINDOW_MS) {
        const { fresh, fallback } = findCompletedRunAfterActive(runSummaries, pending);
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
      setSelectedRunId(null);
      if (visibleActiveRuns.length > 0) {
        const firstActive = visibleActiveRuns[0];
        selectedActiveSnapshotRef.current = {
          providerId: firstActive.providerId,
          startedAtMs: firstActive.startedAtMs,
        };
        setSelectedActiveProviderId(firstActive.providerId);
      }
      return;
    }

    setSelectedRunId((current) =>
      current != null && filteredRuns.some((entry) => entry.summary.id === current)
        ? current
        : filteredRuns[0].summary.id
    );
  }, [filteredRuns, rawActiveRuns, selectedActiveProviderId, selectedRunId, visibleActiveRuns]);

  useEffect(() => {
    setRetestError(null);
  }, [selectedActiveProviderId, selectedRunId]);

  const selectedActiveRun: ActiveIqRunSnapshot | null = useMemo(
    () =>
      selectedActiveProviderId != null
        ? (visibleActiveRuns.find((run) => run.providerId === selectedActiveProviderId) ?? null)
        : null,
    [selectedActiveProviderId, visibleActiveRuns]
  );

  const selectedEntry: GlobalIqRunSummary | null = useMemo(
    () =>
      selectedActiveRun != null
        ? null
        : (filteredRuns.find((entry) => entry.summary.id === selectedRunId) ??
          filteredRuns[0] ??
          null),
    [filteredRuns, selectedActiveRun, selectedRunId]
  );

  const selectedProviderId = selectedEntry?.summary.providerId ?? null;
  useEffect(() => {
    if (
      !retestMutation.isPending &&
      retestActiveProviderId != null &&
      selectedProviderId != null &&
      selectedProviderId !== retestActiveProviderId
    ) {
      setRetestActiveProviderId(null);
    }
  }, [retestActiveProviderId, retestMutation.isPending, selectedProviderId]);

  const runDetailQuery = useProviderIqRunDetailQuery(
    selectedActiveRun == null ? (selectedEntry?.summary.id ?? null) : null,
    { enabled: selectedActiveRun == null && selectedEntry != null }
  );

  const progressProviderId = retestActiveProviderId ?? selectedEntry?.summary.providerId ?? 0;
  const retestProgress = useIqRunProgress({
    providerId: progressProviderId,
    kinds: IQ_RUN_KINDS,
    enabled: progressProviderId > 0,
  });

  const casePromptByUuid = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of casesQuery.data ?? []) {
      map.set(item.caseUuid, item.prompt);
    }
    return map;
  }, [casesQuery.data]);

  const handleToggleProtected = async (target: {
    providerId: number;
    id: number;
    isProtected: boolean;
  }) => {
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
    const targetProviderId = selectedEntry?.summary.providerId ?? 0;
    setRetestError(null);
    setRetestActiveProviderId(targetProviderId > 0 ? targetProviderId : null);
    const epoch = retestProgress.startOptimistic({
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
      setVerdictFilter("all");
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
      retestProgress.finishRun(succeeded, epoch);
    }
  };

  const handleRefresh = () => {
    void activeRunsQuery.refetch();
    void runsQuery.refetch();
    if (selectedActiveRun == null && selectedEntry != null) {
      void runDetailQuery.refetch();
    }
  };

  const activeDetail = runDetailQuery.data ?? null;
  const activeSourceLabel = selectedEntry
    ? `[${cliShortLabel(selectedEntry.cliKey)}] ${selectedEntry.providerName}`
    : undefined;
  const selectedActiveSourceLabel = selectedActiveRun
    ? `[${cliShortLabel(selectedActiveRun.cliKey)}] ${selectedActiveRun.providerName}`
    : undefined;
  const showRetestBanner =
    retestMutation.isPending ||
    (retestActiveProviderId != null &&
      selectedEntry != null &&
      retestActiveProviderId === selectedEntry.summary.providerId &&
      retestProgress.state != null);
  const isRefreshing = runsQuery.isFetching || activeRunsQuery.isFetching;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Compact filter bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-subtle bg-surface-inset/35 px-5 py-2.5">
        <Select
          aria-label="CLI 筛选"
          value={cliFilter}
          onChange={(event) => {
            const nextCli = event.currentTarget.value as CliFilterKey;
            justCreatedRunIdRef.current = null;
            pendingCompletedRunRef.current = null;
            setCliFilter(nextCli);
            if (nextCli !== "all" && providerFilter != null) {
              const matched = allProviders.find((item) => item.id === providerFilter);
              if (matched && matched.cli_key !== nextCli) {
                setProviderFilter(null);
              }
            }
          }}
          className="h-8 w-auto min-w-[116px] text-xs"
        >
          {CLI_FILTER_ITEMS.map((item) => (
            <option key={item.key} value={item.key}>
              {item.key === "all" ? "全部 CLI" : item.label}
            </option>
          ))}
        </Select>

        <Select
          aria-label="供应商筛选"
          value={providerFilter != null ? String(providerFilter) : ""}
          onChange={(event) => {
            const value = event.currentTarget.value;
            justCreatedRunIdRef.current = null;
            pendingCompletedRunRef.current = null;
            setProviderFilter(value ? Number(value) : null);
          }}
          className="h-8 w-auto min-w-[168px] max-w-[260px] text-xs"
        >
          <option value="">全部供应商</option>
          {providerOptions.map((item) => (
            <option key={item.id} value={item.id}>
              [{cliShortLabel(item.cliKey)}] {item.name}
            </option>
          ))}
        </Select>

        <Select
          aria-label="结论筛选"
          value={verdictFilter}
          onChange={(event) => {
            justCreatedRunIdRef.current = null;
            pendingCompletedRunRef.current = null;
            setVerdictFilter(event.currentTarget.value as VerdictFilterOption);
          }}
          className="h-8 w-auto min-w-[128px] text-xs"
        >
          {VERDICT_FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>

        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
            {visibleActiveRuns.length > 0
              ? `${visibleActiveRuns.length} 项测试中 · 共 ${filteredRuns.length} 条`
              : `共 ${filteredRuns.length} 条`}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="whitespace-nowrap"
            disabled={isRefreshing}
            onClick={handleRefresh}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin motion-reduce:animate-none")}
              aria-hidden="true"
            />
            刷新
          </Button>
        </div>
      </div>

      {/* Split pane: global history list + single-run detail */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[348px_minmax(0,1fr)] lg:overflow-hidden">
        <aside
          aria-label="全站智商测试历史列表"
          className="shrink-0 border-b border-line-subtle bg-surface-inset/25 lg:min-h-0 lg:overflow-y-auto lg:border-b-0 lg:border-r scrollbar-overlay"
        >
          {visibleActiveRuns.length === 0 && runsQuery.isLoading ? (
            <div className="flex items-center gap-2 px-5 py-6 text-xs text-muted-foreground">
              <Spinner size="sm" />
              <span>正在加载全站历史…</span>
            </div>
          ) : visibleActiveRuns.length === 0 && runsQuery.isError ? (
            <div className="space-y-2 px-5 py-6 text-xs">
              <div role="alert" className="text-rose-700 dark:text-rose-300">
                读取全站历史失败：{formatUnknownError(runsQuery.error)}
              </div>
              <Button variant="secondary" size="sm" onClick={() => void runsQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : visibleActiveRuns.length === 0 && filteredRuns.length === 0 ? (
            <div className="px-5 py-8">
              <EmptyState
                title="暂无匹配的历史记录"
                description="调整上方筛选条件，或在供应商面板运行智商测试。"
              />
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
                      "flex w-full min-w-0 flex-col gap-1 px-4 py-3 text-left transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35",
                      active
                        ? "bg-state-selected text-state-selected-foreground"
                        : "bg-primary/5 hover:bg-state-hover/70"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
                        />
                        <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] text-muted-foreground">
                          [{cliShortLabel(run.cliKey)}]
                        </span>
                        <span className="truncate">{run.providerName}</span>
                      </span>
                      <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-medium tabular-nums text-primary">
                        {formatIqActiveElapsed(run.startedAtMs, activeNowMs)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 whitespace-nowrap font-medium text-primary">
                          测试中
                        </span>
                        {stepCounter ? (
                          <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted-foreground">
                            {stepCounter}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                        {IQ_TRIGGER_LABELS[run.triggerSource]}
                      </span>
                    </div>

                    {run.testedModel ? (
                      <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                        {run.testedModel}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                      <span className="min-w-0 truncate">{stepSummary}</span>
                      <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">
                        {formatIqRunTime(run.startedAtMs)}
                      </span>
                    </div>
                  </button>
                );
              })}

              {runsQuery.isLoading ? (
                <div className="flex items-center gap-2 px-4 py-4 text-xs text-muted-foreground">
                  <Spinner size="sm" />
                  <span>正在加载全站历史…</span>
                </div>
              ) : runsQuery.isError ? (
                <div className="space-y-2 px-4 py-4 text-xs">
                  <div role="alert" className="text-rose-700 dark:text-rose-300">
                    读取全站历史失败：{formatUnknownError(runsQuery.error)}
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => void runsQuery.refetch()}>
                    重试
                  </Button>
                </div>
              ) : (
                filteredRuns.map((entry) => {
                  const { summary } = entry;
                  const active = selectedActiveRun == null && selectedEntry?.summary.id === summary.id;
                  const protectBusy =
                    protectMutation.isPending && pendingProtectRunId === summary.id;
                  const durationMs =
                    Number.isFinite(summary.finishedAtMs) && Number.isFinite(summary.startedAtMs)
                      ? Math.max(0, summary.finishedAtMs - summary.startedAtMs)
                      : null;

                  return (
                    <div
                      key={summary.id}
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
                          setSelectedRunId(summary.id);
                        }}
                        className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-3 pr-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                            <span
                              aria-hidden="true"
                              className={cn(
                                "h-1.5 w-1.5 shrink-0 rounded-full",
                                verdictDotClass(summary.overallVerdict)
                              )}
                            />
                            <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] text-muted-foreground">
                              [{cliShortLabel(entry.cliKey)}]
                            </span>
                            <span className="truncate">{entry.providerName}</span>
                            {summary.hasVisualArtifact ? (
                              <ImageIcon
                                className="h-3 w-3 shrink-0 text-muted-foreground"
                                aria-label="包含画图作品"
                              />
                            ) : null}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-foreground">
                            {summary.overallScore != null ? `${summary.overallScore} 分` : "—"}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span
                            className={cn(
                              "truncate font-medium",
                              verdictTextClass(summary.overallVerdict)
                            )}
                          >
                            {IQ_VERDICT_LABELS[summary.overallVerdict]}
                          </span>
                          <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                            {IQ_TRIGGER_LABELS[summary.triggerSource]}
                          </span>
                        </div>

                        {summary.testedModel ? (
                          <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                            {summary.testedModel}
                          </div>
                        ) : null}

                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                          <span>{formatIqRunTime(summary.finishedAtMs)}</span>
                          <span>
                            {durationMs != null ? formatDurationMs(durationMs) : "—"}
                            {summary.totalTokens > 0
                              ? ` · ${formatIqTokenCount(summary.totalTokens)} tok`
                              : ""}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        aria-label={summary.isProtected ? "取消保护该记录" : "保护锁定该记录"}
                        aria-pressed={summary.isProtected}
                        title={summary.isProtected ? "已保护锁定，点击取消" : "保护锁定，避免自动清理"}
                        disabled={protectBusy}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleToggleProtected(summary);
                        }}
                        className={cn(
                          "flex w-9 shrink-0 items-center justify-center transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35",
                          summary.isProtected
                            ? "text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300"
                            : "text-muted-foreground/55 hover:text-foreground",
                          protectBusy ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                        )}
                      >
                        {summary.isProtected ? (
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
        </aside>

        {/* Detail view */}
        <div className="min-h-0 min-w-0 flex-1 px-5 py-4 lg:overflow-y-auto scrollbar-overlay">
          {selectedActiveRun != null ? (
            <IqActiveRunDetailView
              run={selectedActiveRun}
              sourceLabel={selectedActiveSourceLabel}
              casePromptByUuid={casePromptByUuid}
            />
          ) : selectedEntry == null ? (
            <EmptyState
              title="未选择运行记录"
              description="从左侧列表选择任意供应商的测试记录查看详情。"
            />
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
              <Button variant="secondary" size="sm" onClick={() => void runDetailQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : activeDetail ? (
            <IqRunDetailView
              detail={activeDetail}
              casePromptByUuid={casePromptByUuid}
              sourceLabel={activeSourceLabel}
              showDuration
              protectPending={
                protectMutation.isPending && pendingProtectRunId === activeDetail.summary.id
              }
              retestPending={retestMutation.isPending}
              retestDisabled={unretestableRunIds.has(activeDetail.summary.id)}
              retestProgress={showRetestBanner ? retestProgress.state : null}
              showRetestBanner={showRetestBanner}
              retestError={retestError}
              onToggleProtected={(summary) => void handleToggleProtected(summary)}
              onRetest={(runId) => void handleRetestRun(runId)}
              onJumpToGallery={onJumpToGallery}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
