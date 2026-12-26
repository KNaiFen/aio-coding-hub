import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/shadcn/popover";
import { providersKeys } from "../../query/keys";
import {
  useProviderModelCatalogQuery,
  useProviderModelsRefreshMutation,
} from "../../query/providerModels";
import {
  formatProviderModelDiscoveryError,
  formatProviderModelFeatureError,
  isCodexDirectProvider,
} from "../../services/providers/providerModels";
import { providersList, type ProviderSummary } from "../../services/providers/providers";
import { isCanonicalUuidV4 } from "../../services/providers/uuid";
import { Button } from "../../ui/Button";
import { Input } from "../../ui/Input";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";

type ModelOption = {
  modelId: string;
  tag: string;
  stale?: boolean;
};

export type ProviderModelComboboxProps = {
  id?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  ariaInvalid?: boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  provider: ProviderSummary | null;
  allProviders?: readonly ProviderSummary[];
  extraSuggestedModels?: readonly (string | null | undefined)[];
  className?: string;
};

function isCatalogIdentifiable(provider: ProviderSummary | null): provider is ProviderSummary {
  return (
    provider != null &&
    isCodexDirectProvider(provider) &&
    Number.isSafeInteger(provider.id) &&
    provider.id > 0 &&
    isCanonicalUuidV4(provider.provider_uuid)
  );
}

function collectProviderConfiguredModels(provider: ProviderSummary | null): ModelOption[] {
  if (!provider) return [];
  const options: ModelOption[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown, tag: string) => {
    if (typeof raw !== "string") return;
    const modelId = raw.trim();
    if (!modelId || seen.has(modelId)) return;
    seen.add(modelId);
    options.push({ modelId, tag });
  };

  push(provider.availability_test_model, "探测默认");
  const claude = provider.claude_models;
  if (claude) {
    push(claude.main_model, "主模型");
    push(claude.reasoning_model, "推理模型");
    push(claude.sonnet_model, "Sonnet");
    push(claude.opus_model, "Opus");
    push(claude.haiku_model, "Haiku");
  }
  const mapping = provider.model_mapping;
  if (mapping) {
    push(mapping.default_model, "映射默认");
    if (mapping.exact && typeof mapping.exact === "object") {
      for (const [alias, target] of Object.entries(mapping.exact)) {
        push(target, "映射目标");
        push(alias, "映射别名");
      }
    }
  }
  return options;
}

export function ProviderModelCombobox({
  id,
  ariaLabel,
  ariaDescribedBy,
  ariaInvalid,
  value,
  onChange,
  placeholder,
  disabled = false,
  provider,
  allProviders,
  extraSuggestedModels,
  className,
}: ProviderModelComboboxProps) {
  const [open, setOpen] = useState(false);
  const [filterActive, setFilterActive] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const sourceId = provider?.source_provider_id ?? null;
  const sourceFromAll = useMemo(
    () => (sourceId != null ? (allProviders?.find((item) => item.id === sourceId) ?? null) : null),
    [allProviders, sourceId]
  );
  const needCodexLookup = open && sourceId != null && sourceFromAll == null;
  const codexProvidersQuery = useQuery({
    queryKey: providersKeys.list("codex"),
    queryFn: () => providersList("codex"),
    enabled: needCodexLookup,
  });

  const resolvedSourceProvider = useMemo(() => {
    if (sourceId == null) return null;
    if (sourceFromAll) return sourceFromAll;
    return codexProvidersQuery.data?.find((item) => item.id === sourceId) ?? null;
  }, [codexProvidersQuery.data, sourceFromAll, sourceId]);

  const catalogProvider = useMemo(() => {
    if (isCatalogIdentifiable(provider)) return provider;
    if (isCatalogIdentifiable(resolvedSourceProvider)) return resolvedSourceProvider;
    return null;
  }, [provider, resolvedSourceProvider]);

  const catalogQuery = useProviderModelCatalogQuery(
    open && catalogProvider ? catalogProvider.id : null,
    open && catalogProvider ? catalogProvider.provider_uuid : null,
    { enabled: open && catalogProvider != null }
  );
  const refreshMutation = useProviderModelsRefreshMutation();

  const allOptions = useMemo(() => {
    const merged: ModelOption[] = [];
    const seen = new Set<string>();
    const push = (option: ModelOption) => {
      const modelId = option.modelId.trim();
      if (!modelId || seen.has(modelId)) return;
      seen.add(modelId);
      merged.push({ ...option, modelId });
    };

    const catalogModels = catalogQuery.data?.models ?? [];
    const activeCatalog = catalogModels.filter((item) => !item.stale);
    const staleCatalog = catalogModels.filter((item) => item.stale);
    for (const item of activeCatalog) {
      push({
        modelId: item.remoteModelId,
        tag: item.source === "manual" ? "手工" : "目录",
      });
    }
    for (const item of staleCatalog) {
      push({
        modelId: item.remoteModelId,
        tag: "已失效",
        stale: true,
      });
    }
    for (const item of collectProviderConfiguredModels(provider)) {
      push(item);
    }
    if (resolvedSourceProvider && resolvedSourceProvider.id !== provider?.id) {
      for (const item of collectProviderConfiguredModels(resolvedSourceProvider)) {
        push({ ...item, tag: `源·${item.tag}` });
      }
    }
    for (const raw of extraSuggestedModels ?? []) {
      if (raw?.trim()) {
        push({ modelId: raw.trim(), tag: "默认" });
      }
    }
    return merged;
  }, [catalogQuery.data?.models, extraSuggestedModels, provider, resolvedSourceProvider]);

  const normalizedQuery = filterActive ? value.trim().toLowerCase() : "";
  const filteredOptions = useMemo(() => {
    if (!normalizedQuery) return allOptions;
    return allOptions.filter((option) => option.modelId.toLowerCase().includes(normalizedQuery));
  }, [allOptions, normalizedQuery]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    const option = listboxRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[
      highlightedIndex
    ];
    if (option && typeof option.scrollIntoView === "function") {
      option.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex, open]);

  const handleSelect = (modelId: string) => {
    onChange(modelId);
    setFilterActive(false);
    setHighlightedIndex(-1);
    setOpen(false);
  };

  const handleRefreshCatalog = async () => {
    if (!catalogProvider || refreshMutation.isPending) return;
    try {
      const next = await refreshMutation.mutateAsync({
        providerId: catalogProvider.id,
        providerUuid: catalogProvider.provider_uuid,
      });
      if (next.lastErrorCode) {
        toast(formatProviderModelDiscoveryError(next.lastErrorCode) ?? "获取供应商模型失败");
      } else {
        toast(`已获取 ${next.models.length} 个供应商模型`);
      }
    } catch (error) {
      toast(`刷新模型列表失败：${formatProviderModelFeatureError(error)}`);
    }
  };

  const canRefresh = catalogProvider != null;
  const discoveryError = formatProviderModelDiscoveryError(catalogQuery.data?.lastErrorCode);

  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setFilterActive(false);
          setHighlightedIndex(-1);
        }
      }}
    >
      <PopoverAnchor asChild>
        <div ref={containerRef} className={cn("relative flex w-full items-center", className)}>
          <Input
            ref={inputRef}
            id={id}
            role="combobox"
            aria-label={ariaLabel}
            aria-describedby={ariaDescribedBy}
            aria-invalid={ariaInvalid}
            aria-expanded={open && !disabled}
            aria-controls={listboxId}
            aria-autocomplete="list"
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            autoComplete="off"
            className="pr-8"
            onClick={() => {
              if (!disabled && !open) {
                setFilterActive(false);
                setHighlightedIndex(-1);
                setOpen(true);
              }
            }}
            onChange={(event) => {
              onChange(event.currentTarget.value);
              setFilterActive(true);
              setHighlightedIndex(-1);
              if (!open) setOpen(true);
            }}
            onKeyDown={(event) => {
              if (disabled) return;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (!open) {
                  setOpen(true);
                  setFilterActive(false);
                  setHighlightedIndex(filteredOptions.length > 0 ? 0 : -1);
                } else if (filteredOptions.length > 0) {
                  setHighlightedIndex((prev) => (prev + 1) % filteredOptions.length);
                }
              } else if (event.key === "ArrowUp") {
                if (!open || filteredOptions.length === 0) return;
                event.preventDefault();
                setHighlightedIndex((prev) =>
                  prev <= 0 ? filteredOptions.length - 1 : prev - 1
                );
              } else if (event.key === "Enter" && open && highlightedIndex >= 0) {
                const chosen = filteredOptions[highlightedIndex];
                if (chosen) {
                  event.preventDefault();
                  handleSelect(chosen.modelId);
                }
              } else if (event.key === "Escape" && open) {
                event.preventDefault();
                setOpen(false);
              }
            }}
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label={ariaLabel ? `展开${ariaLabel}候选列表` : "展开模型候选列表"}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (disabled) return;
              const nextOpen = !open;
              setFilterActive(false);
              setHighlightedIndex(-1);
              setOpen(nextOpen);
              if (nextOpen) inputRef.current?.focus();
            }}
            className="absolute right-1 inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            <ChevronDown
              className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
              aria-hidden="true"
            />
          </button>
        </div>
      </PopoverAnchor>

      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (containerRef.current?.contains(event.target as Node)) {
            event.preventDefault();
          }
        }}
        className="w-[var(--radix-popover-trigger-width)] min-w-[240px] max-w-[min(420px,90vw)] p-1.5"
      >
        {canRefresh ? (
          <div className="mb-1 flex items-center justify-between gap-2 border-b border-line-subtle px-1.5 pb-1.5 text-[11px] text-muted-foreground">
            <span className="truncate">
              {catalogProvider.id !== provider?.id
                ? `源供应商目录 · ${catalogProvider.name}`
                : "供应商模型目录"}
              {catalogQuery.data ? ` (${catalogQuery.data.models.length})` : ""}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 shrink-0 whitespace-nowrap px-1.5 text-[11px]"
              disabled={refreshMutation.isPending}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void handleRefreshCatalog()}
            >
              <RefreshCw
                className={cn(
                  "h-3 w-3",
                  refreshMutation.isPending && "animate-spin motion-reduce:animate-none"
                )}
                aria-hidden="true"
              />
              {refreshMutation.isPending ? "刷新中…" : "刷新模型列表"}
            </Button>
          </div>
        ) : null}

        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ? `${ariaLabel}候选` : "模型候选"}
          className="max-h-56 overflow-y-auto overscroll-contain scrollbar-overlay"
        >
          {catalogQuery.isLoading || codexProvidersQuery.isLoading ? (
            <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
              <Spinner size="sm" />
              <span>正在读取模型目录…</span>
            </div>
          ) : filteredOptions.length > 0 ? (
            filteredOptions.map((option, index) => {
              const selected = value.trim() === option.modelId;
              const highlighted = index === highlightedIndex;
              return (
                <button
                  key={option.modelId}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  onClick={() => handleSelect(option.modelId)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors",
                    highlighted
                      ? "bg-state-hover text-foreground"
                      : selected
                        ? "bg-state-selected/70 text-foreground"
                        : "text-foreground hover:bg-state-hover/70",
                    option.stale && "opacity-65"
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Check
                      className={cn("h-3 w-3 shrink-0", selected ? "opacity-100" : "opacity-0")}
                      aria-hidden="true"
                    />
                    <span className="truncate font-mono text-[11.5px]">{option.modelId}</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1 py-px text-[10px] text-muted-foreground">
                    {option.tag}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="space-y-1.5 px-2 py-2.5 text-xs text-muted-foreground">
              {normalizedQuery ? (
                <div>无匹配候选，可直接保留手输模型「{value.trim()}」</div>
              ) : canRefresh ? (
                <div>暂无已缓存模型，可点击上方「刷新模型列表」获取或直接手输。</div>
              ) : (
                <div>当前供应商暂无预设模型候选，可直接手动输入模型 ID。</div>
              )}
              {discoveryError ? (
                <div className="text-[11px] text-amber-700 dark:text-amber-300">
                  {discoveryError}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
