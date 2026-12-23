// Usage: Rendered by ProvidersPage when `view === "providers"`.

import { useEffect, useMemo, useRef, useState } from "react";
import { ListChecks, LocateFixed, Search, Upload } from "lucide-react";
import { DndContext, closestCenter } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CLIS } from "../../constants/clis";
import type { CliKey, ProviderSummary } from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { EmptyState } from "../../ui/EmptyState";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { ProviderEditorDialog } from "./ProviderEditorDialog";
import { ProviderImportDialog } from "./ProviderImportDialog";
import { ProviderShareDialog } from "./ProviderShareDialog";
import {
  ProviderTestPanelDialog,
  type ProviderTestPanelTab,
} from "./ProviderTestPanelDialog";
import { IqTestSuiteDialog } from "./IqTestSuiteDialog";
import { ProviderModelCatalogDialog } from "./ProviderModelCatalogDialog";
import { SortableProviderCard } from "./SortableProviderCard";
import { SortableProviderOrderItem } from "./SortableProviderOrderItem";
import { SessionReusePriorityInput } from "./SessionReusePriorityInput";
import { useProvidersViewDataModel } from "./hooks/useProvidersViewDataModel";
import { isCodexDirectProvider } from "../../services/providers/providerModels";
import { useProxyConfigQuery } from "../../query/proxyPresets";
import type { ProxyPresetView } from "../../services/gateway/proxyPresets";

export type ProvidersViewProps = {
  activeCli: CliKey;
  setActiveCli: (cliKey: CliKey) => void;
  availabilityHours?: number;
};

type PendingProvidersScrollRestore = {
  cliKey: CliKey;
  scrollTop: number;
  outerScrollTop: number;
  observedRefresh: boolean;
};

type ProviderCardTarget = { cliKey: CliKey; providerId: number };
type TestPanelState = {
  cliKey: CliKey;
  providerId: number;
  initialTab: ProviderTestPanelTab;
  initialRunId: number | null;
};

function getRouteRowEnabled(row: unknown) {
  if (!row || typeof row !== "object" || !("enabled" in row)) return true;
  return typeof row.enabled === "boolean" ? row.enabled : true;
}

export function ProvidersView({
  activeCli,
  setActiveCli,
  availabilityHours = 6,
}: ProvidersViewProps) {
  const model = useProvidersViewDataModel(activeCli, availabilityHours);
  const proxyConfigQuery = useProxyConfigQuery();
  const proxyPresetsByUuid = useMemo(() => {
    const map: Record<string, ProxyPresetView> = {};
    for (const preset of proxyConfigQuery.data?.presets ?? []) {
      map[preset.presetUuid] = preset;
    }
    return map;
  }, [proxyConfigQuery.data?.presets]);
  const {
    providers,
    availabilityByProviderId,
    iqTimelineByProviderId,
    iqQuarantineClearing,
    clearIqQuarantine,
    codexProviders,
    bridgeSourceProviders,
    providersLoading,
    providersRefreshing,
    sortModes,
    sortModesLoading,
    activeModeId,
    routeDraftSelection,
    selectedSortMode,
    selectedRouteLabel,
    currentRouteActive,
    activatingRoute,
    pendingRouteActivation,
    setPendingRouteActivation,
    confirmPendingRouteActivation,
    providersById,
    routeRows,
    routeProviderIdSet,
    callableRouteCount,
    routeLoading,
    routeSaving,
    createModeDialogOpen,
    setCreateModeDialogOpen,
    createModeName,
    setCreateModeName,
    createModeSaving,
    renameModeDialogOpen,
    setRenameModeDialogOpen,
    renameModeName,
    setRenameModeName,
    renameModeSaving,
    deleteModeTarget,
    setDeleteModeTarget,
    deleteModeDeleting,
    selectRouteDraft,
    addProviderToCurrentRoute,
    removeProviderFromCurrentRoute,
    setRouteProviderEnabled,
    setRouteProviderSessionReusePriority,
    handleRouteDragEnd,
    createSortMode,
    renameSortMode,
    deleteSortMode,
    setCurrentRouteActive,
    filteredProviders,
    tagCounts,
    selectedTags,
    setSelectedTags,
    providerSearch,
    setProviderSearch,
    circuitSummary,
    circuitLoading,
    circuitByProviderId,
    circuitResetting,
    circuitResettingAll,
    refreshProviders,
    resetCircuitAll,
    openCreateDialog,
    toggleProviderEnabled,
    resetCircuit,
    duplicateProvider,
    handleProviderCardDragEnd,
    sensors,
    createDialogState,
    setCreateDialogState,
    editTarget,
    setEditTarget,
    deleteTarget,
    setDeleteTarget,
    deleting,
    confirmRemoveProvider,
    sourceProviderNamesById,
    sourceProvidersById,
    duplicatingByProviderId,
    runProviderProbe,
    testingByProviderId,
  } = model;
  const providersOuterScrollRef = useRef<HTMLDivElement | null>(null);
  const providersListScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingProvidersScrollRestoreRef = useRef<PendingProvidersScrollRestore | null>(null);
  const routeDraftValue =
    routeDraftSelection.kind === "default" ? "default" : `mode:${routeDraftSelection.modeId}`;
  const selectedCliName = CLIS.find((cli) => cli.key === activeCli)?.name ?? activeCli;
  const [clearUsageStatsOnDelete, setClearUsageStatsOnDelete] = useState(false);
  const [shareTarget, setShareTarget] = useState<(typeof providers)[number] | null>(null);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [iqSuiteDialogOpen, setIqSuiteDialogOpen] = useState(false);
  const [testPanelState, setTestPanelState] = useState<TestPanelState | null>(null);
  const [locateTarget, setLocateTarget] = useState<ProviderCardTarget | null>(null);
  const [highlightedTarget, setHighlightedTarget] = useState<ProviderCardTarget | null>(null);
  const [modelCatalogTarget, setModelCatalogTarget] = useState<(typeof providers)[number] | null>(
    null
  );

  useEffect(() => {
    const pendingRestore = pendingProvidersScrollRestoreRef.current;
    if (!pendingRestore) return;

    if (pendingRestore.cliKey !== activeCli) {
      pendingProvidersScrollRestoreRef.current = null;
      return;
    }

    if (providersLoading) {
      pendingProvidersScrollRestoreRef.current = {
        ...pendingRestore,
        observedRefresh: true,
      };
      return;
    }

    // 等待保存后的刷新确实开始并结束，再恢复位置，避免过早清掉待恢复记录。
    if (!pendingRestore.observedRefresh) return;

    const providersListElement = providersListScrollRef.current;
    const providersOuterElement = providersOuterScrollRef.current;
    if (!providersListElement && !providersOuterElement) return;

    if (providersListElement) {
      providersListElement.scrollTop = pendingRestore.scrollTop;
    }
    if (providersOuterElement && pendingRestore.outerScrollTop > 0) {
      providersOuterElement.scrollTop = pendingRestore.outerScrollTop;
    }
    pendingProvidersScrollRestoreRef.current = null;
  }, [activeCli, providersLoading, providers.length, filteredProviders.length]);

  function locateProvider(provider: ProviderSummary) {
    if (provider.cli_key !== activeCli) return;
    if (!filteredProviders.some(({ id }) => id === provider.id)) {
      setProviderSearch("");
      setSelectedTags(new Set());
    }
    pendingProvidersScrollRestoreRef.current = null;
    setLocateTarget({ cliKey: activeCli, providerId: provider.id });
  }

  useEffect(() => {
    if (!locateTarget) return;
    const { cliKey, providerId } = locateTarget;
    if (cliKey !== activeCli || !providersById[providerId]) {
      setLocateTarget(null);
      return;
    }
    if (providersLoading) return;

    const card = providersListScrollRef.current?.querySelector(`[data-provider-id="${providerId}"]`);
    setLocateTarget(null);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      setHighlightedTarget(locateTarget);
    }
  }, [activeCli, locateTarget, providersById, providersLoading]);

  useEffect(() => {
    if (!highlightedTarget) return;
    const timeout = globalThis.setTimeout(() => setHighlightedTarget(null), 1500);
    return () => globalThis.clearTimeout(timeout);
  }, [highlightedTarget]);

  useEffect(() => {
    if (
      testPanelState &&
      (testPanelState.cliKey !== activeCli || !providersById[testPanelState.providerId])
    ) {
      setTestPanelState(null);
    }
  }, [activeCli, providersById, testPanelState]);

  const activeTestPanelProvider =
    testPanelState && testPanelState.cliKey === activeCli
      ? (providersById[testPanelState.providerId] ?? null)
      : null;

  function openTestPanel(
    provider: ProviderSummary,
    initialTab: ProviderTestPanelTab = "probe",
    initialRunId: number | null = null
  ) {
    setTestPanelState({
      cliKey: activeCli,
      providerId: provider.id,
      initialTab,
      initialRunId,
    });
  }

  function captureProvidersListScrollPosition(cliKey: CliKey) {
    const providersListElement = providersListScrollRef.current;
    const providersOuterElement = providersOuterScrollRef.current;
    if (!providersListElement && !providersOuterElement) return;

    // 保存前先记录滚动位置，便于编辑成功后的后台刷新完成后恢复原视口。
    pendingProvidersScrollRestoreRef.current = {
      cliKey,
      scrollTop: providersListElement?.scrollTop ?? 0,
      outerScrollTop: providersOuterElement?.scrollTop ?? 0,
      observedRefresh: false,
    };
  }

  function openDeleteDialog(provider: (typeof providers)[number]) {
    setClearUsageStatsOnDelete(false);
    setDeleteTarget(provider);
  }

  function closeDeleteDialog() {
    setClearUsageStatsOnDelete(false);
    setDeleteTarget(null);
  }

  return (
    <>
      <div
        ref={providersOuterScrollRef}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-thin xl:overflow-hidden"
      >
        <div className="flex shrink-0 flex-col gap-2 border-b border-line-subtle bg-surface-inset/40 px-5 py-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="flex flex-wrap items-center gap-3.5" role="group" aria-label="标签筛选">
              <button
                type="button"
                onClick={() => setSelectedTags(new Set())}
                className={`relative inline-flex items-center whitespace-nowrap py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 ${
                  selectedTags.size === 0
                    ? "cursor-default font-semibold text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:bg-primary"
                    : "cursor-pointer font-medium text-muted-foreground hover:text-foreground"
                }`}
              >
                全部({providers.length})
              </button>
              {tagCounts.size > 0 && (
                <>
                  {Array.from(tagCounts.entries()).map(([tag, count]) => {
                    const isSelected = selectedTags.has(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          setSelectedTags((prev) => {
                            const next = new Set(prev);
                            if (next.has(tag)) {
                              next.delete(tag);
                            } else {
                              next.add(tag);
                            }
                            return next;
                          });
                        }}
                        className={`relative inline-flex items-center whitespace-nowrap py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 ${
                          isSelected
                            ? "font-semibold text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:bg-primary"
                            : "cursor-pointer font-medium text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {tag}({count})
                      </button>
                    );
                  })}
                </>
              )}
            </div>
            <span className="hidden h-3.5 w-px bg-line-subtle sm:inline-block" aria-hidden="true" />
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              共 {filteredProviders.length} / {providers.length} 条
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {circuitSummary.hasUnavailable ? (
              <Button
                onClick={() => void resetCircuitAll(activeCli)}
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                disabled={circuitResettingAll || circuitLoading || providers.length === 0}
              >
                {circuitResettingAll
                  ? "处理中…"
                  : circuitLoading
                    ? "熔断加载中…"
                    : "解除熔断（全部）"}
              </Button>
            ) : null}

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/80" />
              <Input
                value={providerSearch}
                onChange={(e) => setProviderSearch(e.currentTarget.value)}
                placeholder="搜索供应商名称…"
                className="h-7 border-line-subtle bg-transparent pl-8 text-xs hover:border-line focus:bg-surface-panel"
                aria-label="搜索供应商名称"
              />
            </div>

            <span className="hidden h-3.5 w-px bg-line-subtle sm:inline-block" aria-hidden="true" />

            <Button
              onClick={() => setIqSuiteDialogOpen(true)}
              variant="ghost"
              size="sm"
              className="h-7 gap-1 whitespace-nowrap px-2 text-xs"
            >
              <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
              智商题库
            </Button>

            <Button
              onClick={() => setImportDialogOpen(true)}
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              导入
            </Button>

            <Button
              onClick={() => void refreshProviders()}
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={providersRefreshing}
            >
              {providersRefreshing ? "刷新中…" : "刷新"}
            </Button>

            <Button
              onClick={() => {
                openCreateDialog(activeCli);
              }}
              variant="primary"
              size="sm"
              className="h-7 px-2.5 text-xs"
            >
              添加
            </Button>
          </div>
        </div>

        <div className="grid gap-0 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_384px]">
          <div className="flex min-w-0 flex-col xl:min-h-0">
            <div className="hidden shrink-0 items-center justify-between border-b border-line-subtle bg-surface-panel/50 px-5 py-1.5 text-[11px] font-medium text-muted-foreground sm:flex">
              <span>供应商 · 认证与配额</span>
              <span>操作 / 路由</span>
            </div>
            <div
              ref={providersListScrollRef}
              className="xl:min-h-0 xl:flex-1 xl:overflow-auto scrollbar-overlay"
            >
              {providersLoading ? (
                <div className="flex items-center gap-2 px-5 py-6 text-sm text-muted-foreground">
                  <Spinner size="sm" />
                  加载中…
                </div>
              ) : providers.length === 0 ? (
                <EmptyState title="暂无供应商" description="请点击「添加」新增。" />
              ) : filteredProviders.length === 0 ? (
                <EmptyState
                  title="无匹配的供应商"
                  description={
                    selectedTags.size > 0 || providerSearch.trim()
                      ? "当前名称搜索或标签筛选无结果，请调整筛选条件。"
                      : "当前列表无可展示的供应商。"
                  }
                />
              ) : (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleProviderCardDragEnd}
                >
                  <SortableContext
                    items={filteredProviders.map((provider) => provider.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="divide-y divide-line-subtle border-b border-line-subtle">
                      {filteredProviders.map((provider) => {
                        const joined = routeProviderIdSet.has(provider.id);
                        return (
                          <SortableProviderCard
                            key={provider.id}
                            provider={provider}
                            highlighted={
                              highlightedTarget?.cliKey === activeCli &&
                              highlightedTarget.providerId === provider.id
                            }
                            availability={availabilityByProviderId[provider.id] ?? null}
                            iqTimeline={iqTimelineByProviderId[provider.id] ?? null}
                            iqQuarantineClearing={Boolean(iqQuarantineClearing[provider.id])}
                            onClearIqQuarantine={clearIqQuarantine}
                            onSelectIqRun={(selected, runId, hasVisualArtifact) =>
                              openTestPanel(
                                selected,
                                hasVisualArtifact ? "gallery" : "history",
                                runId
                              )
                            }
                            trailing={
                              joined ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 px-1.5 text-[11px] font-normal text-muted-foreground"
                                  disabled
                                >
                                  已加入
                                </Button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 px-2 text-[11px] font-medium text-primary hover:bg-primary/10 hover:text-primary"
                                  disabled={routeSaving}
                                  onClick={() => addProviderToCurrentRoute(provider.id)}
                                >
                                  加入
                                </Button>
                              )
                            }
                            sourceProviderName={
                              provider.source_provider_id != null
                                ? (sourceProviderNamesById[provider.source_provider_id] ?? null)
                                : provider.bridge_type === "cx2cc"
                                  ? "当前 AIO 服务 Codex 网关"
                                  : null
                            }
                            sourceProvider={
                              provider.source_provider_id != null
                                ? (sourceProvidersById[provider.source_provider_id] ?? null)
                                : null
                            }
                            proxyPreset={
                              provider.proxy_mode === "preset" && provider.proxy_preset_uuid
                                ? (proxyPresetsByUuid[provider.proxy_preset_uuid] ?? null)
                                : null
                            }
                            circuit={circuitByProviderId[provider.id] ?? null}
                            circuitResetting={
                              Boolean(circuitResetting[provider.id]) || circuitLoading
                            }
                            onToggleEnabled={toggleProviderEnabled}
                            onResetCircuit={resetCircuit}
                            onTestAvailability={(selected) => openTestPanel(selected, "probe", null)}
                            testAvailabilityLoading={Boolean(testingByProviderId[provider.id])}
                            onManageModels={
                              isCodexDirectProvider(provider) ? setModelCatalogTarget : undefined
                            }
                            onDuplicate={duplicateProvider}
                            duplicateLoading={Boolean(duplicatingByProviderId[provider.id])}
                            onShare={setShareTarget}
                            onEdit={setEditTarget}
                            onDelete={openDeleteDialog}
                          />
                        );
                      })}
                    </div>
                  </SortableContext>
                </DndContext>
              )}
            </div>
          </div>

          {providers.length > 0 ? (
            <aside
              aria-label="供应商调用顺序"
              className="flex flex-col border-t border-line-subtle px-5 py-3 xl:min-h-0 xl:border-l xl:border-t-0 xl:px-4 xl:py-3"
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-line-subtle pb-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <div className="text-[13px] font-semibold tracking-tight text-foreground">
                      调用顺序
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {callableRouteCount}/{routeRows.length}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {selectedRouteLabel} 按照从上到下依次调用
                  </div>
                </div>
                <Button
                  variant={currentRouteActive ? "ghost" : "primary"}
                  size="sm"
                  className={
                    currentRouteActive
                      ? "h-6 shrink-0 px-2 text-[11px] text-muted-foreground"
                      : "h-6 shrink-0 px-2 text-[11px]"
                  }
                  disabled={currentRouteActive || activatingRoute || sortModesLoading}
                  onClick={setCurrentRouteActive}
                  title={currentRouteActive ? "当前路由策略" : "设为当前路由策略"}
                >
                  {activatingRoute ? "切换中…" : "设为当前路由策略"}
                </Button>
              </div>

              <div className="space-y-1.5 border-b border-line-subtle py-2">
                <Select
                  value={routeDraftValue}
                  onChange={(event) => selectRouteDraft(event.currentTarget.value)}
                  disabled={sortModesLoading || routeSaving}
                  aria-label="选择调用顺序"
                  className="h-7 border-line-subtle bg-transparent text-xs hover:border-line"
                >
                  <option value="default">Default{activeModeId == null ? "（当前）" : ""}</option>
                  {sortModes.map((mode) => (
                    <option key={mode.id} value={`mode:${mode.id}`}>
                      {mode.name}
                      {activeModeId === mode.id ? "（当前）" : ""}
                    </option>
                  ))}
                </Select>
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[11px]"
                    onClick={() => setCreateModeDialogOpen(true)}
                  >
                    新建模板
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[11px]"
                    disabled={!selectedSortMode}
                    onClick={() => setRenameModeDialogOpen(true)}
                  >
                    重命名
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[11px] text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                    disabled={!selectedSortMode}
                    onClick={() => {
                      if (selectedSortMode) setDeleteModeTarget(selectedSortMode);
                    }}
                  >
                    删除
                  </Button>
                </div>
              </div>

              <div className="lg:min-h-0 lg:flex-1 lg:overflow-auto scrollbar-overlay">
                {routeLoading ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                    <Spinner size="sm" />
                    加载调用顺序…
                  </div>
                ) : routeRows.length === 0 ? (
                  <div className="border-b border-line-subtle py-6 text-center text-xs text-muted-foreground">
                    当前方案没有供应商，请从左侧资源池加入。
                  </div>
                ) : (
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleRouteDragEnd}
                  >
                    <SortableContext
                      items={routeRows.map((row) => row.provider_id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="divide-y divide-line-subtle border-b border-line-subtle">
                        {routeRows.map((row, index) => {
                          const provider = providersById[row.provider_id] ?? null;
                          const providerLabel = provider?.name?.trim()
                            ? provider.name
                            : `未知 Provider #${provider?.id ?? row.provider_id}`;
                          const routeRowEnabled =
                            (provider?.enabled ?? false) &&
                            (routeDraftSelection.kind === "default" || getRouteRowEnabled(row));
                          const sessionReusePriority = row.session_reuse_priority ?? 0;
                          return (
                            <SortableProviderOrderItem
                              key={row.provider_id}
                              provider={provider}
                              providerId={row.provider_id}
                              index={index}
                              disabled={routeSaving || provider?.enabled === false}
                              trailing={
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {provider?.cli_key === activeCli ? (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-6 w-6"
                                      aria-label={`定位 ${providerLabel} 到供应商卡片`}
                                      title="定位到供应商卡片"
                                      onClick={() => locateProvider(provider)}
                                    >
                                      <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                                    </Button>
                                  ) : null}
                                  <SessionReusePriorityInput
                                    value={sessionReusePriority}
                                    providerLabel={providerLabel}
                                    disabled={routeSaving || provider == null || !provider.enabled}
                                    onCommit={(priority) =>
                                      void setRouteProviderSessionReusePriority(
                                        row.provider_id,
                                        priority
                                      )
                                    }
                                  />
                                  <div
                                    className="flex shrink-0 items-center"
                                    onPointerDown={(event) => event.stopPropagation()}
                                  >
                                    <Switch
                                      checked={routeRowEnabled}
                                      onCheckedChange={(checked) =>
                                        void setRouteProviderEnabled(row.provider_id, checked)
                                      }
                                      size="sm"
                                      disabled={
                                        routeSaving || provider == null || !provider.enabled
                                      }
                                      aria-label={`${providerLabel} 在调用顺序中启用`}
                                    />
                                  </div>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 px-1.5 text-[11px] text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                                    disabled={routeSaving}
                                    onPointerDown={(event) => event.stopPropagation()}
                                    onClick={() => removeProviderFromCurrentRoute(row.provider_id)}
                                  >
                                    移出
                                  </Button>
                                </div>
                              }
                            />
                          );
                        })}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
              </div>
            </aside>
          ) : null}
        </div>
      </div>

      {createDialogState ? (
        <ProviderEditorDialog
          mode="create"
          open={true}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setCreateDialogState(null);
          }}
          cliKey={createDialogState.cliKey}
          initialValues={createDialogState.initialValues}
          codexProviders={codexProviders}
          bridgeSourceProviders={bridgeSourceProviders}
          onSaved={(cliKey) => {
            captureProvidersListScrollPosition(cliKey);
          }}
          onModelFetchFailedAfterSave={(savedProvider) => {
            setCreateDialogState(null);
            setEditTarget(savedProvider);
          }}
          onOpenIqSuiteManager={() => setIqSuiteDialogOpen(true)}
          onOpenTestPanel={(provider, initialTab) => openTestPanel(provider, initialTab, null)}
        />
      ) : null}

      {editTarget ? (
        <ProviderEditorDialog
          mode="edit"
          open={true}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setEditTarget(null);
          }}
          provider={editTarget}
          routeMode={
            selectedSortMode
              ? {
                  modeId: selectedSortMode.id,
                  modeUuid: selectedSortMode.mode_uuid,
                  name: selectedSortMode.name,
                }
              : null
          }
          routeModes={sortModes.map((mode) => ({
            modeId: mode.id,
            modeUuid: mode.mode_uuid,
            name: mode.name,
          }))}
          onRouteModeChange={(modeId) =>
            selectRouteDraft(modeId == null ? "default" : `mode:${modeId}`)
          }
          codexProviders={codexProviders}
          bridgeSourceProviders={bridgeSourceProviders}
          onSaved={(cliKey) => {
            captureProvidersListScrollPosition(cliKey);
          }}
          onModelFetchFailedAfterSave={setEditTarget}
          onOpenIqSuiteManager={() => setIqSuiteDialogOpen(true)}
          onOpenTestPanel={(provider, initialTab) => openTestPanel(provider, initialTab, null)}
        />
      ) : null}

      {activeTestPanelProvider && testPanelState ? (
        <ProviderTestPanelDialog
          key={activeTestPanelProvider.id}
          open={true}
          provider={activeTestPanelProvider}
          iqTimeline={iqTimelineByProviderId[activeTestPanelProvider.id] ?? null}
          iqQuarantineClearing={Boolean(iqQuarantineClearing[activeTestPanelProvider.id])}
          onClearIqQuarantine={clearIqQuarantine}
          initialTab={testPanelState.initialTab}
          initialRunId={testPanelState.initialRunId}
          probeRunning={Boolean(testingByProviderId[activeTestPanelProvider.id])}
          onClose={() => setTestPanelState(null)}
          onTestAvailability={(overrides) => runProviderProbe(activeTestPanelProvider, overrides)}
        />
      ) : null}

      <IqTestSuiteDialog open={iqSuiteDialogOpen} onOpenChange={setIqSuiteDialogOpen} />

      <ProviderShareDialog
        open={shareTarget != null}
        provider={shareTarget}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setShareTarget(null);
        }}
      />

      <ProviderImportDialog
        open={importDialogOpen}
        onOpenChange={setImportDialogOpen}
        onImported={(provider) => {
          setActiveCli(provider.cli_key);
        }}
      />

      <ProviderModelCatalogDialog
        open={modelCatalogTarget != null}
        provider={modelCatalogTarget}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setModelCatalogTarget(null);
        }}
      />

      <Dialog
        open={!!deleteTarget}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && deleting) return;
          if (!nextOpen) closeDeleteDialog();
        }}
        title="确认删除 Provider"
        description={deleteTarget ? `将删除：${deleteTarget.name}` : undefined}
        className="max-w-lg"
      >
        <div className="space-y-3">
          <label className="flex items-start gap-2 rounded-md border border-line-subtle bg-surface-inset/40 p-3">
            <input
              type="checkbox"
              aria-label="同时删除该 Provider 的用量统计和请求日志"
              checked={clearUsageStatsOnDelete}
              onChange={(event) => setClearUsageStatsOnDelete(event.currentTarget.checked)}
              disabled={deleting}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-border bg-background text-primary accent-primary focus:ring-ring"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">
                同时删除该 Provider 的用量统计和请求日志
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                删除后该 Provider 的历史请求日志和用量统计都将移除。
              </span>
            </span>
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button onClick={closeDeleteDialog} variant="secondary" disabled={deleting}>
              取消
            </Button>
            <Button
              onClick={() =>
                void confirmRemoveProvider({ clearUsageStats: clearUsageStatsOnDelete })
              }
              variant="primary"
              disabled={deleting}
            >
              {deleting ? "删除中…" : "确认删除"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={createModeDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && createModeSaving) return;
          setCreateModeDialogOpen(nextOpen);
        }}
        title="新建排序模板"
        description={`为 ${selectedCliName} 新建一个可编辑调用顺序。`}
        className="max-w-lg"
      >
        <div className="space-y-4">
          <Input
            value={createModeName}
            onChange={(event) => setCreateModeName(event.currentTarget.value)}
            placeholder="模板名称"
            aria-label="模板名称"
            maxLength={32}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              onClick={() => setCreateModeDialogOpen(false)}
              variant="secondary"
              disabled={createModeSaving}
            >
              取消
            </Button>
            <Button onClick={createSortMode} variant="primary" disabled={createModeSaving}>
              {createModeSaving ? "创建中…" : "创建"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={renameModeDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && renameModeSaving) return;
          setRenameModeDialogOpen(nextOpen);
        }}
        title="重命名排序模板"
        description={selectedSortMode ? `当前模板：${selectedSortMode.name}` : undefined}
        className="max-w-lg"
      >
        <div className="space-y-4">
          <Input
            value={renameModeName}
            onChange={(event) => setRenameModeName(event.currentTarget.value)}
            placeholder="模板名称"
            aria-label="模板名称"
            maxLength={32}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              onClick={() => setRenameModeDialogOpen(false)}
              variant="secondary"
              disabled={renameModeSaving}
            >
              取消
            </Button>
            <Button onClick={renameSortMode} variant="primary" disabled={renameModeSaving}>
              {renameModeSaving ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={!!deleteModeTarget}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && deleteModeDeleting) return;
          if (!nextOpen) setDeleteModeTarget(null);
        }}
        title="确认删除排序模板"
        description={deleteModeTarget ? `将删除：${deleteModeTarget.name}` : undefined}
        className="max-w-lg"
      >
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            onClick={() => setDeleteModeTarget(null)}
            variant="secondary"
            disabled={deleteModeDeleting}
          >
            取消
          </Button>
          <Button onClick={deleteSortMode} variant="primary" disabled={deleteModeDeleting}>
            {deleteModeDeleting ? "删除中…" : "确认删除"}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={pendingRouteActivation != null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingRouteActivation(null);
        }}
        title={`确认切换 ${selectedCliName} 路由策略？`}
        description={
          pendingRouteActivation
            ? `目前还有 ${pendingRouteActivation.activeSessionCount} 个活跃 Session，切换策略可能导致会话中断，是否确认？`
            : undefined
        }
        className="max-w-lg"
      >
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            onClick={() => setPendingRouteActivation(null)}
            variant="secondary"
            disabled={activatingRoute}
          >
            取消
          </Button>
          <Button
            onClick={confirmPendingRouteActivation}
            variant="primary"
            disabled={activatingRoute}
          >
            {activatingRoute ? "切换中…" : "确认切换"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
