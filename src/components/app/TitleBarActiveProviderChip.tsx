import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { QueryClientContext, useQueries, type QueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { cliShortLabel } from "../../constants/clis";
import { gatewayEventNames } from "../../constants/gatewayEvents";
import { useAsyncListener } from "../../hooks/useAsyncListener";
import { providerAccountUsageKeys, providersKeys } from "../../query/keys";
import {
  oauthLimitsQueryOptions,
  readProviderAccountUsageCache,
  useProviderAccountUsageQuery,
  useProvidersListQuery,
  useProvidersPreferredOverviewQuery,
} from "../../query/providers";
import { listenDesktopEvent } from "../../services/desktop/event";
import {
  isProviderAccountUsageAccountCredentialsRequired,
  isProviderAccountUsageConfigured,
} from "../../services/providers/providerAccountUsageConfig";
import type {
  CliKey,
  OAuthLimitsResult,
  PreferredProviderCliEntry,
  PreferredProviderState,
  ProviderAccountUsageResult,
  ProviderSummary,
} from "../../services/providers/providers";
import { Popover } from "../../ui/Popover";
import { cn } from "../../utils/cn";
import { CliBrandIcon } from "../CliBrandIcon";

const CHIP_CLI_KEYS = ["claude", "codex", "gemini"] as const;
type ChipCliKey = (typeof CHIP_CLI_KEYS)[number];

type QuotaTone = "default" | "warning" | "danger";

type CompactQuotaDisplay = {
  text: string;
  tone: QuotaTone;
};

type CliChipEntry = {
  cliKey: ChipCliKey;
  routeName: string;
  state: PreferredProviderState;
  providerId: number | null;
  providerName: string | null;
  limitedReason: string | null;
  provider: ProviderSummary | null;
  quota: CompactQuotaDisplay | null;
};

function isChipCliKey(value: string): value is ChipCliKey {
  return value === "claude" || value === "codex" || value === "gemini";
}

function isDirectOAuthProvider(provider: ProviderSummary): boolean {
  return (
    provider.auth_mode === "oauth" &&
    provider.bridge_type == null &&
    provider.source_provider_id == null
  );
}

function formatCompactNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 100) return value.toFixed(0);
  return value.toFixed(2);
}

function formatApiKeyCachedBalance(
  usage: ProviderAccountUsageResult | null
): CompactQuotaDisplay | null {
  if (!usage) return null;
  if (
    usage.status !== "available" &&
    usage.status !== "zero_balance" &&
    usage.status !== "expired"
  ) {
    return null;
  }

  const rawValue =
    typeof usage.balance === "number" && Number.isFinite(usage.balance)
      ? usage.balance
      : typeof usage.plan_remaining === "number" && Number.isFinite(usage.plan_remaining)
        ? usage.plan_remaining
        : usage.status === "zero_balance"
          ? 0
          : null;
  if (rawValue == null) return null;

  const formattedNumber = formatCompactNumber(rawValue);
  const unit = usage.unit?.trim() ?? "";
  const lowerUnit = unit.toLowerCase();

  let text: string;
  if (lowerUnit === "usd" || unit === "$") {
    text = rawValue < 0 ? `-$${formatCompactNumber(Math.abs(rawValue))}` : `$${formattedNumber}`;
  } else if (lowerUnit === "cny" || lowerUnit === "rmb" || unit === "¥" || unit === "￥") {
    text = rawValue < 0 ? `-¥${formatCompactNumber(Math.abs(rawValue))}` : `¥${formattedNumber}`;
  } else if (lowerUnit === "eur" || unit === "€") {
    text = rawValue < 0 ? `-€${formatCompactNumber(Math.abs(rawValue))}` : `€${formattedNumber}`;
  } else if (unit) {
    text = `${formattedNumber} ${unit}`;
  } else {
    text = formattedNumber;
  }

  const tone: QuotaTone =
    usage.status === "zero_balance" || usage.status === "expired" || rawValue <= 0
      ? "danger"
      : "default";

  return { text, tone };
}

function formatOAuthCachedQuota(
  cliKey: ChipCliKey,
  limits: OAuthLimitsResult | null
): CompactQuotaDisplay | null {
  if (!limits) return null;

  let label: string;
  let percent: number;

  if (
    typeof limits.limit_5h_remaining_percent === "number" &&
    Number.isFinite(limits.limit_5h_remaining_percent)
  ) {
    label = limits.limit_short_label?.trim() || (cliKey === "gemini" ? "短窗" : "5h");
    percent = Math.max(0, Math.min(100, Math.round(limits.limit_5h_remaining_percent)));
  } else if (
    typeof limits.limit_weekly_remaining_percent === "number" &&
    Number.isFinite(limits.limit_weekly_remaining_percent)
  ) {
    label = "7d";
    percent = Math.max(0, Math.min(100, Math.round(limits.limit_weekly_remaining_percent)));
  } else {
    return null;
  }

  const tone: QuotaTone =
    limits.hard_unavailable || limits.usage_limit_reached || percent <= 10
      ? "danger"
      : percent <= 25
        ? "warning"
        : "default";

  return { text: `${label} ${percent}%`, tone };
}

function quotaToneClass(tone: QuotaTone): string {
  switch (tone) {
    case "danger":
      return "text-rose-600 dark:text-rose-400";
    case "warning":
      return "text-amber-600 dark:text-amber-400";
    default:
      return "text-muted-foreground";
  }
}

function stateDotClass(state: PreferredProviderState): string {
  switch (state) {
    case "active":
      return "bg-[#16875B] dark:bg-[#49B086]";
    case "preferred":
      return "bg-primary";
    case "all_limited":
      return "bg-amber-500";
    default:
      return "bg-muted-foreground/45";
  }
}

function stateBadgeLabel(state: PreferredProviderState): string | null {
  switch (state) {
    case "active":
      return "活跃";
    case "preferred":
      return "首选";
    case "all_limited":
      return "全部受限";
    default:
      return null;
  }
}

function stateBadgeTextClass(state: PreferredProviderState): string {
  switch (state) {
    case "active":
      return "text-[#16875B] dark:text-[#49B086]";
    case "preferred":
      return "text-primary";
    case "all_limited":
      return "text-amber-600 dark:text-amber-400";
    default:
      return "text-muted-foreground";
  }
}

export type TitleBarActiveProviderChipProps = {
  onNavigateProvider?: (cliKey: CliKey, providerId: number | null) => void;
};

function PreferredProviderAccountUsageConsumer({ provider }: { provider: ProviderSummary }) {
  useProviderAccountUsageQuery(provider, true);
  return null;
}

function TitleBarActiveProviderChipContent({
  queryClient,
  onNavigateProvider,
}: TitleBarActiveProviderChipProps & { queryClient: QueryClient }) {
  const [open, setOpen] = useState(false);
  const [usageCacheVersion, setUsageCacheVersion] = useState(0);
  const invalidateTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const overviewQuery = useProvidersPreferredOverviewQuery({ enabled: true });
  const claudeQuery = useProvidersListQuery("claude");
  const codexQuery = useProvidersListQuery("codex");
  const geminiQuery = useProvidersListQuery("gemini");

  const scheduleOverviewInvalidate = useCallback(() => {
    if (invalidateTimerRef.current != null) return;
    invalidateTimerRef.current = globalThis.setTimeout(() => {
      invalidateTimerRef.current = null;
      void queryClient.invalidateQueries({ queryKey: providersKeys.preferredOverview() });
    }, 250);
  }, [queryClient]);

  useEffect(() => {
    return () => {
      if (invalidateTimerRef.current != null) {
        globalThis.clearTimeout(invalidateTimerRef.current);
        invalidateTimerRef.current = null;
      }
    };
  }, []);

  const subscribeCircuitEvents = useCallback(async () => {
    if (!("__TAURI_INTERNALS__" in globalThis)) return () => {};
    const unlistenCircuit = await listenDesktopEvent(
      gatewayEventNames.circuit,
      scheduleOverviewInvalidate
    );
    const unlistenStart = await listenDesktopEvent(
      gatewayEventNames.requestStart,
      scheduleOverviewInvalidate
    );
    const unlistenLog = await listenDesktopEvent(
      gatewayEventNames.log,
      scheduleOverviewInvalidate
    );
    return () => {
      unlistenCircuit();
      unlistenStart();
      unlistenLog();
    };
  }, [scheduleOverviewInvalidate]);

  useAsyncListener(subscribeCircuitEvents, "titlebarPreferredOverview", "标题栏首选供应商监听失败");

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    return cache.subscribe((event) => {
      if (event.type !== "added" && event.type !== "removed" && event.type !== "updated") return;
      const rootKey = event.query.queryKey[0];
      if (rootKey === providerAccountUsageKeys.all[0]) {
        setUsageCacheVersion((current) => current + 1);
      }
    });
  }, [queryClient]);

  const providersByCliMap = useMemo<Record<ChipCliKey, Map<number, ProviderSummary>>>(
    () => ({
      claude: new Map((claudeQuery.data ?? []).map((item) => [item.id, item])),
      codex: new Map((codexQuery.data ?? []).map((item) => [item.id, item])),
      gemini: new Map((geminiQuery.data ?? []).map((item) => [item.id, item])),
    }),
    [claudeQuery.data, codexQuery.data, geminiQuery.data]
  );

  const overviewEntries = useMemo<PreferredProviderCliEntry[]>(() => {
    const raw = overviewQuery.data?.entries ?? [];
    const byCli = new Map<ChipCliKey, PreferredProviderCliEntry>();
    for (const item of raw) {
      if (isChipCliKey(item.cliKey)) {
        byCli.set(item.cliKey, item);
      }
    }
    return CHIP_CLI_KEYS.map(
      (cliKey) =>
        byCli.get(cliKey) ?? {
          cliKey,
          routeName: "默认",
          state: "none" as const,
          providerId: null,
          providerName: null,
          limitedReason: null,
        }
    );
  }, [overviewQuery.data?.entries]);

  const oauthProviderIds = useMemo(() => {
    const ids = new Set<number>();
    for (const entry of overviewEntries) {
      if (!isChipCliKey(entry.cliKey) || entry.providerId == null) continue;
      if (entry.state !== "active" && entry.state !== "preferred") continue;
      const provider = providersByCliMap[entry.cliKey].get(entry.providerId);
      if (provider && isDirectOAuthProvider(provider)) {
        ids.add(provider.id);
      }
    }
    return [...ids].sort((left, right) => left - right);
  }, [overviewEntries, providersByCliMap]);

  const accountUsageProviders = useMemo(() => {
    const byId = new Map<number, ProviderSummary>();
    for (const entry of overviewEntries) {
      if (!isChipCliKey(entry.cliKey) || entry.providerId == null) continue;
      if (entry.state !== "active" && entry.state !== "preferred") continue;
      const provider = providersByCliMap[entry.cliKey].get(entry.providerId);
      if (
        provider &&
        !isDirectOAuthProvider(provider) &&
        isProviderAccountUsageConfigured(provider) &&
        !isProviderAccountUsageAccountCredentialsRequired(provider)
      ) {
        byId.set(provider.id, provider);
      }
    }
    return [...byId.values()].sort((left, right) => left.id - right.id);
  }, [overviewEntries, providersByCliMap]);

  const oauthQueries = useQueries({
    queries: oauthProviderIds.map((providerId) => ({
      ...oauthLimitsQueryOptions(providerId),
      enabled: true,
    })),
  });

  const oauthLimitsByProviderId = useMemo(() => {
    const map = new Map<number, OAuthLimitsResult | null>();
    oauthProviderIds.forEach((providerId, index) => {
      map.set(providerId, oauthQueries[index]?.data ?? null);
    });
    return map;
  }, [oauthProviderIds, oauthQueries]);

  const entries = useMemo<CliChipEntry[]>(() => {
    void usageCacheVersion;
    return overviewEntries.map((item) => {
      const cliKey = item.cliKey as ChipCliKey;
      const provider =
        item.providerId != null ? (providersByCliMap[cliKey].get(item.providerId) ?? null) : null;
      const showQuota =
        provider != null && (item.state === "active" || item.state === "preferred");
      const quota = !showQuota
        ? null
        : isDirectOAuthProvider(provider)
          ? formatOAuthCachedQuota(cliKey, oauthLimitsByProviderId.get(provider.id) ?? null)
          : formatApiKeyCachedBalance(readProviderAccountUsageCache(queryClient, provider.id));
      return {
        cliKey,
        routeName: item.routeName || "默认",
        state: item.state,
        providerId: item.providerId,
        providerName: item.providerName ?? provider?.name ?? null,
        limitedReason: item.limitedReason,
        provider,
        quota,
      };
    });
  }, [oauthLimitsByProviderId, overviewEntries, providersByCliMap, queryClient, usageCacheVersion]);

  const primaryCliKey = overviewQuery.data?.primaryCliKey;
  const primaryEntry = useMemo(() => {
    if (primaryCliKey && isChipCliKey(primaryCliKey)) {
      const matched = entries.find((entry) => entry.cliKey === primaryCliKey);
      if (matched && matched.state !== "none") return matched;
    }
    return entries.find((entry) => entry.state !== "none") ?? null;
  }, [entries, primaryCliKey]);

  if (!primaryEntry) return null;

  const activeCliLabel = cliShortLabel(primaryEntry.cliKey);
  const primaryDisplayName =
    primaryEntry.state === "all_limited"
      ? primaryEntry.limitedReason
        ? `全部受限（${primaryEntry.limitedReason}）`
        : "全部受限"
      : (primaryEntry.providerName ?? "未启用");
  const primaryStateLabel = stateBadgeLabel(primaryEntry.state);
  const chipTitle = [
    `${activeCliLabel} · 路由：${primaryEntry.routeName}`,
    primaryDisplayName,
    primaryEntry.quota ? primaryEntry.quota.text : null,
    primaryStateLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const handleSelectCli = (cliKey: CliKey, providerId: number | null) => {
    setOpen(false);
    onNavigateProvider?.(cliKey, providerId);
  };

  return (
    <div
      data-testid="titlebar-active-provider"
      className="hidden h-full items-center gap-2 lg:flex"
    >
      {accountUsageProviders.map((provider) => (
        <PreferredProviderAccountUsageConsumer key={provider.id} provider={provider} />
      ))}
      <Popover
        open={open}
        onOpenChange={setOpen}
        align="end"
        placement="bottom"
        className={cn(
          "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] leading-4 text-foreground/90",
          "transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
          "hover:bg-state-hover active:scale-[0.98]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        )}
        contentClassName="w-[324px] origin-[var(--radix-popover-content-transform-origin)] border-line bg-popover/95 p-1.5 backdrop-blur-md shadow-panel"
        trigger={
          <>
            <span
              aria-hidden="true"
              className={cn("h-1.5 w-1.5 shrink-0 rounded-full", stateDotClass(primaryEntry.state))}
            />
            <span className="shrink-0 whitespace-nowrap rounded-[3px] border border-line-subtle bg-surface-inset px-1 py-px text-[10px] font-medium leading-3 text-muted-foreground">
              {activeCliLabel}
            </span>
            <span
              className={cn(
                "max-w-[128px] truncate font-medium xl:max-w-[168px]",
                primaryEntry.state === "all_limited"
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-foreground/90"
              )}
              title={chipTitle}
            >
              {primaryDisplayName}
            </span>
            {primaryEntry.quota ? (
              <span className="hidden items-center gap-1.5 xl:inline-flex">
                <span aria-hidden="true" className="text-muted-foreground/45">
                  ·
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap font-mono text-[11px] tabular-nums",
                    quotaToneClass(primaryEntry.quota.tone)
                  )}
                >
                  {primaryEntry.quota.text}
                </span>
              </span>
            ) : null}
            <ChevronDown
              className="h-3 w-3 shrink-0 text-muted-foreground/80"
              aria-hidden="true"
            />
          </>
        }
      >
        <div
          role="group"
          aria-label="当前首选供应商概览"
          className="divide-y divide-line-subtle/70"
        >
          {entries.map((entry) => {
            const label = cliShortLabel(entry.cliKey);
            const badge = stateBadgeLabel(entry.state);
            const subtitle =
              entry.state === "all_limited"
                ? entry.limitedReason
                  ? `全部受限 · ${entry.limitedReason}`
                  : "全部受限"
                : entry.providerName || "未启用";
            return (
              <button
                key={entry.cliKey}
                type="button"
                onClick={() => handleSelectCli(entry.cliKey, entry.providerId)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[4px] px-2.5 py-2 text-left text-xs",
                  "transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
                  "hover:bg-state-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35"
                )}
              >
                <CliBrandIcon
                  cliKey={entry.cliKey}
                  className="h-4 w-4 shrink-0 rounded-[3px] object-contain"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="whitespace-nowrap font-medium text-foreground">{label}</span>
                    <span className="truncate rounded-[3px] border border-line-subtle bg-surface-inset px-1 py-px text-[10px] text-muted-foreground">
                      {entry.routeName}
                    </span>
                    {badge ? (
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10.5px] font-medium",
                          stateBadgeTextClass(entry.state)
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn("h-1.5 w-1.5 rounded-full", stateDotClass(entry.state))}
                        />
                        {badge}
                      </span>
                    ) : null}
                  </div>
                  <div
                    className={cn(
                      "truncate text-[11px]",
                      entry.state === "all_limited"
                        ? "text-amber-600 dark:text-amber-400"
                        : entry.providerName
                          ? "text-muted-foreground"
                          : "text-muted-foreground/65"
                    )}
                    title={subtitle}
                  >
                    {subtitle}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                  {entry.quota ? (
                    <span className={cn("whitespace-nowrap", quotaToneClass(entry.quota.tone))}>
                      {entry.quota.text}
                    </span>
                  ) : (
                    <span className="whitespace-nowrap font-sans text-[10.5px] text-muted-foreground/60">
                      {entry.state === "active" || entry.state === "preferred" ? "未缓存" : "—"}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </Popover>
      <span className="h-3 w-px bg-line-subtle" aria-hidden="true" />
    </div>
  );
}

export function TitleBarActiveProviderChip(props: TitleBarActiveProviderChipProps) {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) return null;
  return <TitleBarActiveProviderChipContent {...props} queryClient={queryClient} />;
}
