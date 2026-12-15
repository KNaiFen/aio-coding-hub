import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Library,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  useProviderModelCatalogQuery,
  useProviderModelCapabilitiesUpdateMutation,
  useProviderModelManualDeleteMutation,
  useProviderModelManualUpsertMutation,
  useProviderModelsRefreshMutation,
} from "../../query/providerModels";
import {
  formatProviderModelFeatureError,
  formatProviderModelDiscoveryError,
  MODEL_CONTEXT_WINDOW_MAX_TOKENS,
  MODEL_CONTEXT_WINDOW_MIN_TOKENS,
  PROVIDER_MODEL_REASONING_EFFORTS,
  type ProviderModel,
  type ProviderModelReasoningEffort,
} from "../../services/providers/providerModels";
import type { ProviderSummary } from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { EmptyState } from "../../ui/EmptyState";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { cn } from "../../utils/cn";
import { formatUnixSeconds } from "../../utils/formatters";

type ProviderModelCatalogDialogProps = {
  open: boolean;
  provider: ProviderSummary | null;
  onOpenChange: (open: boolean) => void;
};

function formatContextWindow(contextWindow: number | null) {
  return contextWindow == null ? "未知上下文" : `上下文 ${contextWindow.toLocaleString()} tokens`;
}

function modelCapabilitySummary(model: ProviderModel) {
  if (!model.capabilitiesConfigured) return "能力未配置";
  const reasoning =
    model.supportedReasoningEfforts.length > 0
      ? `推理 ${model.supportedReasoningEfforts.join(" / ")} · 默认 ${model.defaultReasoningEffort}`
      : "不发送推理强度";
  return `${formatContextWindow(model.contextWindow)} · ${reasoning}`;
}

export function ProviderModelCatalogDialog({
  open,
  provider,
  onOpenChange,
}: ProviderModelCatalogDialogProps) {
  const providerId = provider?.id ?? null;
  const providerUuid = provider?.provider_uuid ?? null;
  const catalogQuery = useProviderModelCatalogQuery(providerId, providerUuid, { enabled: open });
  const refreshMutation = useProviderModelsRefreshMutation();
  const manualUpsertMutation = useProviderModelManualUpsertMutation();
  const manualDeleteMutation = useProviderModelManualDeleteMutation();
  const capabilitiesUpdateMutation = useProviderModelCapabilitiesUpdateMutation();
  const [search, setSearch] = useState("");
  const [manualModelId, setManualModelId] = useState("");
  const [capabilityModel, setCapabilityModel] = useState<ProviderModel | null>(null);
  const [reasoningEnabled, setReasoningEnabled] = useState(false);
  const [selectedReasoningEfforts, setSelectedReasoningEfforts] = useState<
    ProviderModelReasoningEffort[]
  >([]);
  const [defaultReasoningEffort, setDefaultReasoningEffort] =
    useState<ProviderModelReasoningEffort | null>(null);
  const [contextWindowText, setContextWindowText] = useState("");

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setManualModelId("");
    setCapabilityModel(null);
  }, [open, providerId, providerUuid]);

  const catalog = catalogQuery.data ?? null;
  const visibleModels = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    const rows = catalog?.models ?? [];
    return rows
      .filter((model) =>
        normalizedSearch ? model.remoteModelId.toLowerCase().includes(normalizedSearch) : true
      )
      .slice()
      .sort((left, right) => {
        if (left.source !== right.source) return left.source === "manual" ? -1 : 1;
        return left.remoteModelId.localeCompare(right.remoteModelId);
      });
  }, [catalog?.models, search]);

  const busy =
    refreshMutation.isPending ||
    manualUpsertMutation.isPending ||
    manualDeleteMutation.isPending ||
    capabilitiesUpdateMutation.isPending;

  const parsedContextWindow = useMemo(() => {
    const value = contextWindowText.trim();
    if (!value) return null;
    const parsed = Number(value);
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < MODEL_CONTEXT_WINDOW_MIN_TOKENS ||
      parsed > MODEL_CONTEXT_WINDOW_MAX_TOKENS
    ) {
      return undefined;
    }
    return parsed;
  }, [contextWindowText]);
  const capabilityFormValid =
    parsedContextWindow !== undefined &&
    (!reasoningEnabled || (selectedReasoningEfforts.length > 0 && defaultReasoningEffort != null));

  function openCapabilityConfig(model: ProviderModel) {
    const supported = model.capabilitiesConfigured ? model.supportedReasoningEfforts : [];
    setCapabilityModel(model);
    setReasoningEnabled(supported.length > 0);
    setSelectedReasoningEfforts(supported);
    setDefaultReasoningEffort(model.capabilitiesConfigured ? model.defaultReasoningEffort : null);
    setContextWindowText(
      model.capabilitiesConfigured && model.contextWindow != null ? String(model.contextWindow) : ""
    );
  }

  function setReasoningConfigurationEnabled(enabled: boolean) {
    setReasoningEnabled(enabled);
    if (enabled) {
      setSelectedReasoningEfforts(["medium"]);
      setDefaultReasoningEffort("medium");
    } else {
      setSelectedReasoningEfforts([]);
      setDefaultReasoningEffort(null);
    }
  }

  function toggleReasoningEffort(effort: ProviderModelReasoningEffort, checked: boolean) {
    const selected = checked
      ? PROVIDER_MODEL_REASONING_EFFORTS.filter(
          (candidate) => candidate === effort || selectedReasoningEfforts.includes(candidate)
        )
      : selectedReasoningEfforts.filter((candidate) => candidate !== effort);
    setSelectedReasoningEfforts(selected);
    if (selected.length === 0) {
      setDefaultReasoningEffort(null);
    } else if (defaultReasoningEffort == null || !selected.includes(defaultReasoningEffort)) {
      setDefaultReasoningEffort(selected[0]);
    }
  }

  async function refreshModels() {
    if (providerId == null || providerUuid == null) return;
    try {
      const next = await refreshMutation.mutateAsync({ providerId, providerUuid });
      const errorMessage = formatProviderModelDiscoveryError(next.lastErrorCode);
      if (errorMessage) {
        toast(`模型获取失败：${errorMessage}，已保留历史目录`);
      } else {
        toast(`已获取 ${next.models.length} 个模型`);
      }
    } catch (error) {
      await catalogQuery.refetch();
      toast(`模型获取失败：${formatProviderModelFeatureError(error)}`);
    }
  }

  async function addManualModel() {
    if (providerId == null || providerUuid == null || !manualModelId.trim()) return;
    try {
      await manualUpsertMutation.mutateAsync({
        providerId,
        providerUuid,
        remoteModelId: manualModelId,
      });
      setManualModelId("");
      toast("手工模型已保存");
    } catch (error) {
      toast(`添加模型失败：${formatProviderModelFeatureError(error)}`);
    }
  }

  async function deleteManualModel(model: ProviderModel) {
    if (providerId == null || providerUuid == null) return;
    try {
      await manualDeleteMutation.mutateAsync({
        providerId,
        providerUuid,
        modelUuid: model.modelUuid,
      });
      toast("手工模型已删除");
    } catch (error) {
      toast(`删除模型失败：${formatProviderModelFeatureError(error)}`);
    }
  }

  async function saveCapabilities() {
    if (
      !capabilityModel ||
      providerId == null ||
      providerUuid == null ||
      !capabilityFormValid ||
      parsedContextWindow === undefined
    ) {
      return;
    }
    try {
      await capabilitiesUpdateMutation.mutateAsync({
        providerId,
        providerUuid,
        modelUuid: capabilityModel.modelUuid,
        supportedReasoningEfforts: reasoningEnabled ? selectedReasoningEfforts : [],
        defaultReasoningEffort: reasoningEnabled ? defaultReasoningEffort : null,
        contextWindow: parsedContextWindow,
      });
      setCapabilityModel(null);
      toast("模型能力已保存");
    } catch (error) {
      toast(`保存模型能力失败：${formatProviderModelFeatureError(error)}`);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && busy) return;
          onOpenChange(nextOpen);
        }}
        title={provider ? `${provider.name} · 模型目录` : "模型目录"}
        className="h-[min(88vh,760px)] max-w-5xl"
      >
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-3">
            <div className="min-w-0 font-mono text-xs tabular-nums text-muted-foreground">
              {catalog?.lastSuccessAt != null
                ? `上次成功：${formatUnixSeconds(catalog.lastSuccessAt)}`
                : "尚未成功获取远端模型"}
              {catalog ? ` · ${catalog.models.length} 个模型` : ""}
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refreshModels()}
              disabled={providerId == null || providerUuid == null || busy}
              title="刷新模型"
            >
              <RefreshCw
                className={cn("h-4 w-4", refreshMutation.isPending && "animate-spin")}
                aria-hidden="true"
              />
              {refreshMutation.isPending ? "获取中…" : "刷新模型"}
            </Button>
          </div>

          {catalog?.stale || catalog?.lastErrorCode ? (
            <div className="flex items-start gap-2 border-l-2 border-amber-400 bg-amber-50/70 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {formatProviderModelDiscoveryError(catalog.lastErrorCode) ??
                  "供应商连接信息已变化，当前发现结果可能已过期"}
                ；历史目录和手工模型仍可使用。
              </span>
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <label className="relative block min-w-0">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(event) => setSearch(event.currentTarget.value)}
                placeholder="搜索模型"
                aria-label="搜索模型"
                className="pl-9"
              />
            </label>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
              <Input
                value={manualModelId}
                onChange={(event) => setManualModelId(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void addManualModel();
                }}
                placeholder="手工输入远端模型 ID"
                aria-label="手工输入远端模型 ID"
                maxLength={256}
                disabled={busy}
                className="min-w-0 flex-1"
              />
              <Button
                variant="secondary"
                onClick={() => void addManualModel()}
                disabled={!manualModelId.trim() || busy}
                className="w-full shrink-0 sm:w-auto"
                title="添加手工模型"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                添加
              </Button>
            </div>
          </div>

          {catalogQuery.isLoading ? (
            <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Spinner size="sm" />
              加载模型目录…
            </div>
          ) : catalogQuery.error ? (
            <div className="border-l-2 border-rose-500 bg-rose-50/70 px-3 py-3 text-sm text-rose-800 dark:bg-rose-900/20 dark:text-rose-200">
              <div className="font-medium">读取模型目录失败</div>
              <div className="mt-1 break-words">
                {formatProviderModelFeatureError(catalogQuery.error)}
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => void catalogQuery.refetch()}
              >
                重试
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleModels.length === 0 ? (
                <EmptyState
                  variant="dashed"
                  icon={<Library className="h-7 w-7" aria-hidden="true" />}
                  title={search.trim() ? "没有匹配的模型" : "模型目录为空"}
                />
              ) : (
                <div className="max-h-[46vh] divide-y divide-line-subtle overflow-y-auto border-y border-line-subtle scrollbar-overlay">
                  {visibleModels.map((model) => (
                    <ModelRow
                      key={model.modelUuid}
                      model={model}
                      disabled={busy}
                      onConfigureCapabilities={() => openCapabilityConfig(model)}
                      onDeleteManual={() => void deleteManualModel(model)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Dialog>

      <Dialog
        open={capabilityModel != null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && capabilitiesUpdateMutation.isPending) return;
          if (!nextOpen) setCapabilityModel(null);
        }}
        title="配置模型能力"
        description={capabilityModel ? `模型：${capabilityModel.remoteModelId}` : undefined}
        className="max-w-xl"
      >
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4 border-b border-line-subtle pb-3.5">
            <label htmlFor="provider-model-reasoning-enabled" className="text-sm font-medium">
              推理强度
            </label>
            <Switch
              id="provider-model-reasoning-enabled"
              checked={reasoningEnabled}
              onCheckedChange={setReasoningConfigurationEnabled}
              disabled={capabilitiesUpdateMutation.isPending}
              aria-label="启用推理强度"
            />
          </div>

          {reasoningEnabled ? (
            <div className="space-y-3">
              <div className="text-sm font-medium">支持档位</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {PROVIDER_MODEL_REASONING_EFFORTS.map((effort) => (
                  <label
                    key={effort}
                    className={cn(
                      "flex h-9 min-w-0 items-center gap-2 rounded-md border px-2.5 text-sm transition",
                      selectedReasoningEfforts.includes(effort)
                        ? "border-state-selected-border bg-state-selected text-state-selected-foreground"
                        : "border-line bg-surface-inset text-muted-foreground hover:border-line-strong"
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={selectedReasoningEfforts.includes(effort)}
                      onChange={(event) =>
                        toggleReasoningEffort(effort, event.currentTarget.checked)
                      }
                      disabled={capabilitiesUpdateMutation.isPending}
                      className="h-4 w-4 shrink-0 accent-primary"
                    />
                    <span className="min-w-0 truncate font-mono">{effort}</span>
                  </label>
                ))}
              </div>

              <label className="block space-y-1.5 text-sm font-medium">
                <span>默认档位</span>
                <Select
                  value={defaultReasoningEffort ?? ""}
                  onChange={(event) =>
                    setDefaultReasoningEffort(
                      event.currentTarget.value as ProviderModelReasoningEffort
                    )
                  }
                  disabled={
                    selectedReasoningEfforts.length === 0 || capabilitiesUpdateMutation.isPending
                  }
                  aria-label="默认推理强度"
                  className="w-full"
                  mono
                >
                  <option value="">请选择</option>
                  {selectedReasoningEfforts.map((effort) => (
                    <option key={effort} value={effort}>
                      {effort}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          ) : null}

          <label className="block space-y-1.5 text-sm font-medium">
            <span>上下文窗口（tokens）</span>
            <Input
              type="number"
              inputMode="numeric"
              min={MODEL_CONTEXT_WINDOW_MIN_TOKENS}
              max={MODEL_CONTEXT_WINDOW_MAX_TOKENS}
              step={1}
              value={contextWindowText}
              onChange={(event) => setContextWindowText(event.currentTarget.value)}
              placeholder="未知"
              aria-label="上下文窗口"
              disabled={capabilitiesUpdateMutation.isPending}
            />
          </label>

          {parsedContextWindow === undefined ? (
            <div className="text-sm text-rose-600 dark:text-rose-300">
              上下文窗口需为 {MODEL_CONTEXT_WINDOW_MIN_TOKENS.toLocaleString()} 至{" "}
              {MODEL_CONTEXT_WINDOW_MAX_TOKENS.toLocaleString()} 的整数
            </div>
          ) : reasoningEnabled && selectedReasoningEfforts.length === 0 ? (
            <div className="text-sm text-rose-600 dark:text-rose-300">至少选择一个推理档位</div>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setCapabilityModel(null)}
              disabled={capabilitiesUpdateMutation.isPending}
            >
              取消
            </Button>
            <Button
              variant="primary"
              onClick={() => void saveCapabilities()}
              disabled={!capabilityFormValid || capabilitiesUpdateMutation.isPending}
            >
              <Settings2 className="h-4 w-4" aria-hidden="true" />
              {capabilitiesUpdateMutation.isPending ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </Dialog>

    </>
  );
}

function ModelRow({
  model,
  disabled,
  onConfigureCapabilities,
  onDeleteManual,
}: {
  model: ProviderModel;
  disabled: boolean;
  onConfigureCapabilities: () => void;
  onDeleteManual: () => void;
}) {
  return (
    <div className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="break-all font-mono text-sm font-medium text-foreground">
            {model.remoteModelId}
          </span>
          <span className="rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-muted-foreground">
            {model.source === "manual" ? "手工" : "发现"}
          </span>
          {model.stale ? (
            <span className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-amber-700 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300">
              已过期
            </span>
          ) : null}
        </div>
        <div
          className={cn(
            "mt-1.5 text-xs",
            model.capabilitiesConfigured
              ? "text-muted-foreground"
              : "text-amber-700 dark:text-amber-300"
          )}
        >
          {modelCapabilitySummary(model)}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={onConfigureCapabilities}
          disabled={disabled}
          className="h-8 w-8 p-0"
          title="配置模型能力"
          aria-label={`配置模型能力 ${model.remoteModelId}`}
        >
          <Settings2 className="h-4 w-4" aria-hidden="true" />
        </Button>
        {model.source === "manual" ? (
          <Button
            variant="danger"
            size="sm"
            onClick={onDeleteManual}
            disabled={disabled}
            title="删除手工模型"
            aria-label={`删除手工模型 ${model.remoteModelId}`}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
