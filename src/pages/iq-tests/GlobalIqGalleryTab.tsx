import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookmarkCheck,
  Code2,
  Columns2,
  Eye,
  Film,
  Image as ImageIcon,
  Lock,
  LockOpen,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { CLI_FILTER_ITEMS, CLI_KEYS, cliShortLabel, type CliFilterKey } from "../../constants/clis";
import { IQ_VERDICT_LABELS } from "../../constants/iqTest";
import {
  useGlobalIqArtifactsQuery,
  useIqTestCaseSetReferenceMutation,
  useProviderIqArtifactSetProtectedMutation,
  type GlobalIqArtifactView,
} from "../../query/iqTest";
import { providersKeys } from "../../query/keys";
import type { ProviderIqArtifactView } from "../../services/providers/iqTest";
import { providersList } from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import {
  IqArtifactStage,
  safeThumbnailDataUrl,
  type IqArtifactStageViewMode,
} from "../providers/IqArtifactStage";
import { formatIqRunTime, verdictDotClass, verdictTextClass } from "../providers/iqPresentation";

function formatEntryBadge(entry: GlobalIqArtifactView): string {
  return `[${cliShortLabel(entry.cliKey)}] ${entry.providerName}`;
}

function formatEntryOptionLabel(entry: GlobalIqArtifactView): string {
  const scorePart =
    entry.artifact.judgeScore != null
      ? `${entry.artifact.judgeScore}分`
      : IQ_VERDICT_LABELS[entry.artifact.judgeVerdict];
  return `[${cliShortLabel(entry.cliKey)}] ${entry.providerName} · ${entry.artifact.caseName} · ${scorePart} · ${formatIqRunTime(entry.artifact.createdAtMs)}`;
}

export function GlobalIqGalleryTab({
  focusRunId = null,
  onConsumeFocusRunId,
}: {
  focusRunId?: number | null;
  onConsumeFocusRunId?: () => void;
}) {
  const [cliFilter, setCliFilter] = useState<CliFilterKey>("all");
  const [providerFilter, setProviderFilter] = useState<number | null>(null);
  const [compareMode, setCompareMode] = useState(false);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [singleViewMode, setSingleViewMode] = useState<IqArtifactStageViewMode>("render");
  const [singleReplayVersion, setSingleReplayVersion] = useState(0);

  const [leftId, setLeftId] = useState<number | null>(null);
  const [rightId, setRightId] = useState<number | null>(null);
  const [leftViewMode, setLeftViewMode] = useState<IqArtifactStageViewMode>("render");
  const [rightViewMode, setRightViewMode] = useState<IqArtifactStageViewMode>("render");
  const [leftReplayVersion, setLeftReplayVersion] = useState(0);
  const [rightReplayVersion, setRightReplayVersion] = useState(0);
  const [pendingProtectId, setPendingProtectId] = useState<number | null>(null);
  const [pendingReferenceId, setPendingReferenceId] = useState<number | null>(null);
  const appliedFocusRunIdRef = useRef<number | null>(null);

  const crossCliQueries = useQueries({
    queries: CLI_KEYS.map((cliKey) => ({
      queryKey: providersKeys.list(cliKey),
      queryFn: () => providersList(cliKey),
    })),
  });

  const artifactsQuery = useGlobalIqArtifactsQuery({
    cliKey: cliFilter === "all" ? null : cliFilter,
    providerId: providerFilter,
    limit: 100,
  });
  const protectMutation = useProviderIqArtifactSetProtectedMutation();
  const setReferenceMutation = useIqTestCaseSetReferenceMutation();

  const entries = useMemo(() => artifactsQuery.data ?? [], [artifactsQuery.data]);

  const allProviders = useMemo(() => {
    const items = crossCliQueries.flatMap((query) => query.data ?? []);
    return items.sort((a, b) => {
      const cliCompare = a.cli_key.localeCompare(b.cli_key);
      if (cliCompare !== 0) return cliCompare;
      return a.name.localeCompare(b.name, "zh-CN");
    });
  }, [crossCliQueries]);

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
    for (const entry of entries) {
      if (cliFilter !== "all" && entry.cliKey !== cliFilter) continue;
      if (!map.has(entry.artifact.providerId)) {
        map.set(entry.artifact.providerId, {
          id: entry.artifact.providerId,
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
  }, [allProviders, cliFilter, entries]);

  useEffect(() => {
    if (focusRunId == null) {
      appliedFocusRunIdRef.current = null;
      return;
    }
    if (appliedFocusRunIdRef.current !== focusRunId) {
      appliedFocusRunIdRef.current = focusRunId;
      setCliFilter("all");
      setProviderFilter(null);
      setCompareMode(false);
    }
    if (artifactsQuery.isLoading || artifactsQuery.isFetching) return;
    const matched = entries.find((item) => item.artifact.runId === focusRunId);
    if (matched) {
      setSelectedId(matched.artifact.id);
    }
    onConsumeFocusRunId?.();
  }, [artifactsQuery.isFetching, artifactsQuery.isLoading, entries, focusRunId, onConsumeFocusRunId]);

  useEffect(() => {
    if (entries.length === 0) {
      setSelectedId(null);
      setLeftId(null);
      setRightId(null);
      setCompareMode(false);
      return;
    }

    setSelectedId((current) =>
      current != null && entries.some((item) => item.artifact.id === current)
        ? current
        : entries[0].artifact.id
    );

    if (entries.length < 2) {
      setCompareMode(false);
      return;
    }

    setLeftId((current) =>
      current != null && entries.some((item) => item.artifact.id === current)
        ? current
        : entries[0].artifact.id
    );
    setRightId((current) => {
      if (current != null && entries.some((item) => item.artifact.id === current)) {
        return current;
      }
      return entries[1].artifact.id;
    });
  }, [entries]);

  const selectedEntry = useMemo(
    () => entries.find((item) => item.artifact.id === selectedId) ?? entries[0] ?? null,
    [entries, selectedId]
  );

  const leftEntry = useMemo(
    () => entries.find((item) => item.artifact.id === leftId) ?? entries[0] ?? null,
    [entries, leftId]
  );

  const rightEntry = useMemo(() => {
    if (entries.length < 2) return null;
    if (rightId != null) {
      const matched = entries.find((item) => item.artifact.id === rightId);
      if (matched && matched.artifact.id !== leftEntry?.artifact.id) return matched;
    }
    return entries.find((item) => item.artifact.id !== leftEntry?.artifact.id) ?? entries[1] ?? null;
  }, [entries, leftEntry?.artifact.id, rightId]);

  const handleToggleProtected = async (artifact: ProviderIqArtifactView) => {
    if (protectMutation.isPending) return;
    const nextProtected = !artifact.isProtected;
    setPendingProtectId(artifact.id);
    try {
      const updated = await protectMutation.mutateAsync({
        providerId: artifact.providerId,
        runId: artifact.runId,
        artifactId: artifact.id,
        isProtected: nextProtected,
      });
      if (!updated) {
        toast("画作不存在或未更新");
        return;
      }
      toast(nextProtected ? "已保护锁定该画作" : "已取消画作保护锁定");
    } catch (error) {
      toast(`更新画作保护状态失败：${formatUnknownError(error)}`);
    } finally {
      setPendingProtectId(null);
    }
  };

  const handleSetAsReference = async (
    artifact: ProviderIqArtifactView,
    role: "high" | "low" = "high"
  ) => {
    if (setReferenceMutation.isPending) return;
    const referenceScore = artifact.judgeScore ?? (role === "low" ? 30 : 95);
    setPendingReferenceId(artifact.id);
    try {
      await setReferenceMutation.mutateAsync({
        caseUuid: artifact.caseUuid,
        referenceArtifactHtml: artifact.contentText,
        referenceScore,
        referenceRole: role,
      });
      toast(
        role === "low"
          ? `已设为「${artifact.caseName}」的低分反例（标杆分 ${referenceScore}）`
          : `已设为「${artifact.caseName}」的高分参考（标杆分 ${referenceScore}）`
      );
    } catch (error) {
      toast(
        `${role === "low" ? "设为低分反例" : "设为高分参考"}失败：${formatUnknownError(error)}`
      );
    } finally {
      setPendingReferenceId(null);
    }
  };

  const canCompare = entries.length >= 2;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-subtle bg-surface-inset/35 px-5 py-2.5">
        <Select
          aria-label="画廊 CLI 筛选"
          value={cliFilter}
          onChange={(event) => {
            const nextCli = event.currentTarget.value as CliFilterKey;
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
          aria-label="画廊供应商筛选"
          value={providerFilter != null ? String(providerFilter) : ""}
          onChange={(event) => {
            const value = event.currentTarget.value;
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

        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={compareMode ? "primary" : "secondary"}
            size="sm"
            className="whitespace-nowrap"
            aria-pressed={compareMode}
            disabled={!canCompare}
            title={canCompare ? "跨供应商并排同屏对比两份作品" : "至少需要 2 份作品才能开启对比"}
            onClick={() => {
              setCompareMode((prev) => {
                const next = !prev;
                if (next && selectedEntry) {
                  setLeftId(selectedEntry.artifact.id);
                  const fallback = entries.find((item) => item.artifact.id !== selectedEntry.artifact.id);
                  setRightId((current) =>
                    current != null && current !== selectedEntry.artifact.id
                      ? current
                      : (fallback?.artifact.id ?? null)
                  );
                }
                return next;
              });
            }}
          >
            <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
            同屏双作品对比
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="whitespace-nowrap"
            disabled={artifactsQuery.isFetching}
            onClick={() => void artifactsQuery.refetch()}
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5",
                artifactsQuery.isFetching && "animate-spin motion-reduce:animate-none"
              )}
              aria-hidden="true"
            />
            刷新
          </Button>
        </div>
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-overlay">
        {artifactsQuery.isLoading ? (
          <div className="flex items-center justify-center gap-2 px-5 py-12 text-xs text-muted-foreground">
            <Spinner size="sm" />
            <span>正在加载全站画图作品…</span>
          </div>
        ) : artifactsQuery.isError ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <div role="alert" className="text-xs text-rose-700 dark:text-rose-300">
              画作列表读取失败：{formatUnknownError(artifactsQuery.error)}
            </div>
            <Button variant="secondary" size="sm" onClick={() => void artifactsQuery.refetch()}>
              重试
            </Button>
          </div>
        ) : entries.length === 0 || !selectedEntry ? (
          <div className="px-6 py-16">
            <EmptyState
              title="暂无画图作品"
              description="运行包含画图动效题的智商测试后，跨供应商作品会集中展示在这里。"
            />
          </div>
        ) : compareMode && leftEntry && rightEntry ? (
          <div className="space-y-4 px-5 py-4">
            <div className="grid grid-cols-1 gap-3 border-b border-line-subtle pb-4 lg:grid-cols-2">
              <div className="space-y-1">
                <label
                  htmlFor="iq-gallery-compare-left"
                  className="block text-[11.5px] font-medium text-muted-foreground"
                >
                  左侧作品（A）
                </label>
                <Select
                  id="iq-gallery-compare-left"
                  aria-label="左侧作品（A）"
                  value={String(leftEntry.artifact.id)}
                  onChange={(event) => setLeftId(Number(event.currentTarget.value))}
                  className="h-8 w-full text-xs"
                >
                  {entries.map((entry) => (
                    <option key={entry.artifact.id} value={entry.artifact.id}>
                      {formatEntryOptionLabel(entry)}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="iq-gallery-compare-right"
                  className="block text-[11.5px] font-medium text-muted-foreground"
                >
                  右侧作品（B）
                </label>
                <Select
                  id="iq-gallery-compare-right"
                  aria-label="右侧作品（B）"
                  value={String(rightEntry.artifact.id)}
                  onChange={(event) => setRightId(Number(event.currentTarget.value))}
                  className="h-8 w-full text-xs"
                >
                  {entries.map((entry) => (
                    <option key={entry.artifact.id} value={entry.artifact.id}>
                      {formatEntryOptionLabel(entry)}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <IqArtifactStage
                artifact={leftEntry.artifact}
                label="左侧作品（A）"
                providerBadge={formatEntryBadge(leftEntry)}
                viewMode={leftViewMode}
                replayVersion={leftReplayVersion}
                showStageControls
                onReplayStage={() => setLeftReplayVersion((v) => v + 1)}
                onViewModeChange={setLeftViewMode}
                showProtectAction
                protectPending={
                  protectMutation.isPending && pendingProtectId === leftEntry.artifact.id
                }
                onToggleProtected={(artifact) => void handleToggleProtected(artifact)}
                showSetReferenceAction
                setReferencePending={
                  setReferenceMutation.isPending && pendingReferenceId === leftEntry.artifact.id
                }
                onSetAsReference={(artifact) => void handleSetAsReference(artifact, "high")}
                showSetLowReferenceAction
                setLowReferencePending={
                  setReferenceMutation.isPending && pendingReferenceId === leftEntry.artifact.id
                }
                onSetAsLowReference={(artifact) => void handleSetAsReference(artifact, "low")}
              />

              <IqArtifactStage
                artifact={rightEntry.artifact}
                label="右侧作品（B）"
                providerBadge={formatEntryBadge(rightEntry)}
                viewMode={rightViewMode}
                replayVersion={rightReplayVersion}
                showStageControls
                onReplayStage={() => setRightReplayVersion((v) => v + 1)}
                onViewModeChange={setRightViewMode}
                showProtectAction
                protectPending={
                  protectMutation.isPending && pendingProtectId === rightEntry.artifact.id
                }
                onToggleProtected={(artifact) => void handleToggleProtected(artifact)}
                showSetReferenceAction
                setReferencePending={
                  setReferenceMutation.isPending && pendingReferenceId === rightEntry.artifact.id
                }
                onSetAsReference={(artifact) => void handleSetAsReference(artifact, "high")}
                showSetLowReferenceAction
                setLowReferencePending={
                  setReferenceMutation.isPending && pendingReferenceId === rightEntry.artifact.id
                }
                onSetAsLowReference={(artifact) => void handleSetAsReference(artifact, "low")}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-5 px-5 py-4">
            {/* Active single-artifact stage */}
            <section className="space-y-3 border-b border-line-subtle pb-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="whitespace-nowrap"
                    disabled={singleViewMode !== "render"}
                    onClick={() => setSingleReplayVersion((v) => v + 1)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    重播动画
                  </Button>
                  <Button
                    type="button"
                    variant={singleViewMode === "render" ? "primary" : "secondary"}
                    size="sm"
                    className="whitespace-nowrap"
                    onClick={() => setSingleViewMode("render")}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    渲染预览
                  </Button>
                  <Button
                    type="button"
                    variant={singleViewMode === "sheet" ? "primary" : "secondary"}
                    size="sm"
                    className="whitespace-nowrap"
                    disabled={
                      !selectedEntry.artifact.previewSheetBase64 && singleViewMode !== "sheet"
                    }
                    title={
                      selectedEntry.artifact.previewSheetBase64
                        ? "查看裁判实际看到的连续多帧切片"
                        : "该历史作品未保存裁判实拍多帧切片"
                    }
                    onClick={() => setSingleViewMode("sheet")}
                  >
                    <Film className="h-3.5 w-3.5" aria-hidden="true" />
                    裁判切片
                  </Button>
                  <Button
                    type="button"
                    variant={singleViewMode === "source" ? "primary" : "secondary"}
                    size="sm"
                    className="whitespace-nowrap"
                    onClick={() => setSingleViewMode("source")}
                  >
                    <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                    源码查看
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="whitespace-nowrap"
                    disabled={
                      setReferenceMutation.isPending &&
                      pendingReferenceId === selectedEntry.artifact.id
                    }
                    onClick={() => void handleSetAsReference(selectedEntry.artifact, "high")}
                  >
                    <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    设为高分参考
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="whitespace-nowrap"
                    disabled={
                      setReferenceMutation.isPending &&
                      pendingReferenceId === selectedEntry.artifact.id
                    }
                    onClick={() => void handleSetAsReference(selectedEntry.artifact, "low")}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    设为低分反例
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="whitespace-nowrap"
                    aria-pressed={selectedEntry.artifact.isProtected}
                    disabled={
                      protectMutation.isPending && pendingProtectId === selectedEntry.artifact.id
                    }
                    onClick={() => void handleToggleProtected(selectedEntry.artifact)}
                  >
                    {selectedEntry.artifact.isProtected ? (
                      <Lock
                        className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                        aria-hidden="true"
                      />
                    ) : (
                      <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {selectedEntry.artifact.isProtected ? "已保护" : "保护锁定"}
                  </Button>
                </div>
              </div>

              <IqArtifactStage
                artifact={selectedEntry.artifact}
                providerBadge={formatEntryBadge(selectedEntry)}
                viewMode={singleViewMode}
                replayVersion={singleReplayVersion}
              />
            </section>

            {/* Fluid cross-provider artifact grid */}
            <section aria-label="全站画作列表" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-foreground">全部作品</h2>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {entries.length} 份
                </span>
              </div>

              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3">
                {entries.map((entry) => {
                  const active = entry.artifact.id === selectedEntry.artifact.id;
                  const thumbUrl = safeThumbnailDataUrl(entry.artifact.previewFramePngBase64);
                  return (
                    <button
                      key={entry.artifact.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedId(entry.artifact.id)}
                      className={cn(
                        "group relative aspect-[4/3] w-full min-w-0 overflow-hidden rounded-md border bg-surface-inset text-left transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                        active
                          ? "border-primary ring-1 ring-primary/30"
                          : "border-line-subtle hover:border-line"
                      )}
                    >
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={`${entry.providerName} ${entry.artifact.caseName} 缩略图`}
                          className="block h-full w-full bg-white object-contain"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center pb-10">
                          <ImageIcon
                            className="h-5 w-5 text-muted-foreground/50"
                            aria-hidden="true"
                          />
                        </div>
                      )}

                      {entry.artifact.isProtected ? (
                        <span
                          aria-label="已保护"
                          className="absolute right-2 top-2 inline-flex items-center rounded border border-amber-500/35 bg-background/80 px-1 py-0.5 text-amber-600 backdrop-blur-sm dark:text-amber-400"
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                        </span>
                      ) : null}

                      <div
                        className={cn(
                          "absolute inset-x-0 bottom-0 space-y-0.5 border-t border-line-subtle/60 px-2.5 py-1.5 backdrop-blur-md transition-colors",
                          active
                            ? "bg-state-selected/80 text-state-selected-foreground"
                            : "bg-surface-panel/72 group-hover:bg-surface-panel/82"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs leading-tight">
                          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                            <span
                              aria-hidden="true"
                              className={cn(
                                "h-1.5 w-1.5 shrink-0 rounded-full",
                                verdictDotClass(entry.artifact.judgeVerdict)
                              )}
                            />
                            <span className="truncate">{entry.artifact.caseName}</span>
                          </span>
                          <span
                            className={cn(
                              "shrink-0 whitespace-nowrap font-mono text-[11px] font-semibold tabular-nums",
                              verdictTextClass(entry.artifact.judgeVerdict)
                            )}
                          >
                            {entry.artifact.judgeScore != null
                              ? `${entry.artifact.judgeScore} 分`
                              : IQ_VERDICT_LABELS[entry.artifact.judgeVerdict]}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10.5px] leading-tight text-muted-foreground">
                          <span className="inline-flex min-w-0 items-center gap-1">
                            <span className="shrink-0 whitespace-nowrap font-mono">
                              [{cliShortLabel(entry.cliKey)}]
                            </span>
                            <span className="min-w-0 truncate">{entry.providerName}</span>
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">
                            {formatIqRunTime(entry.artifact.createdAtMs)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
