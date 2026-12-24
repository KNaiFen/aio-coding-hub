import { useContext, useEffect, useMemo, useState } from "react";
import { QueryClientContext, useQueries, type QueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { cliShortLabel } from "../../constants/clis";
import { isInternalProbeSource } from "../../hooks/useShowInternalProbeLogs";
import { useGatewaySessionsListQuery } from "../../query/gateway";
import { providerAccountUsageKeys } from "../../query/keys";
import {
  oauthLimitsQueryOptions,
  readProviderAccountUsageCache,
  useProvidersListQuery,
} from "../../query/providers";
import { useActiveRequestLogsSnapshotQuery } from "../../query/requestLogs";
import type {
  CliKey,
  OAuthLimitsResult,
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
  provider: ProviderSummary | null;
  isLiveActive: boolean;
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

export type TitleBarActiveProviderChipProps = {
  onNavigateProvider?: (cliKey: CliKey, providerId: number | null) => void;
};

function TitleBarActiveProviderChipContent({
  queryClient,
  onNavigateProvider,
}: TitleBarActiveProviderChipProps & { queryClient: QueryClient }) {
  const [open, setOpen] = useState(false);
  const [usageCacheVersion, setUsageCacheVersion] = useState(0);

  const claudeQuery = useProvidersListQuery("claude");
  const codexQuery = useProvidersListQuery("codex");
  const geminiQuery = useProvidersListQuery("gemini");
  const activeRequestsQuery = useActiveRequestLogsSnapshotQuery({ enabled: true });
  const sessionsQuery = useGatewaySessionsListQuery(50, { enabled: true });

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    return cache.subscribe((event) => {
      const rootKey = event.query.queryKey[0];
      if (rootKey === providerAccountUsageKeys.all[0]) {
        setUsageCacheVersion((current) => current + 1);
      }
    });
  }, [queryClient]);

  const enabledByCli = useMemo<Record<ChipCliKey, ProviderSummary[]>>(
    () => ({
      claude: (claudeQuery.data ?? []).filter((row) => row.enabled),
      codex: (codexQuery.data ?? []).filter((row) => row.enabled),
      gemini: (geminiQuery.data ?? []).filter((row) => row.enabled),
    }),
    [claudeQuery.data, codexQuery.data, geminiQuery.data]
  );

  const resolvedSelection = useMemo(() => {
    const enabledMaps: Record<ChipCliKey, Map<number, ProviderSummary>> = {
      claude: new Map(enabledByCli.claude.map((item) => [item.id, item])),
      codex: new Map(enabledByCli.codex.map((item) => [item.id, item])),
      gemini: new Map(enabledByCli.gemini.map((item) => [item.id, item])),
    };

    const liveMatchByCli = new Map<ChipCliKey, ProviderSummary>();
    let globalActive: { cliKey: ChipCliKey; provider: ProviderSummary; isLiveActive: boolean } | null =
      null;

    // Priority 1: in-flight non-internal active requests.
    for (const request of activeRequestsQuery.data ?? []) {
      if (isInternalProbeSource(request.internal_source)) continue;
      if (!isChipCliKey(request.cli_key)) continue;
      const providerId = request.current_attempt?.provider_id;
      if (typeof providerId !== "number" || providerId <= 0) continue;
      const provider = enabledMaps[request.cli_key].get(providerId);
      if (!provider) continue;
      if (!liveMatchByCli.has(request.cli_key)) {
        liveMatchByCli.set(request.cli_key, provider);
      }
      if (!globalActive) {
        globalActive = { cliKey: request.cli_key, provider, isLiveActive: true };
      }
    }

    // Priority 2: most recently active gateway session matching an enabled provider.
    const sortedSessions = [...(sessionsQuery.data ?? [])].sort(
      (left, right) => right.expires_at - left.expires_at
    );
    for (const session of sortedSessions) {
      if (!isChipCliKey(session.cli_key)) continue;
      const provider = enabledMaps[session.cli_key].get(session.provider_id);
      if (!provider) continue;
      if (!liveMatchByCli.has(session.cli_key)) {
        liveMatchByCli.set(session.cli_key, provider);
      }
      if (!globalActive) {
        globalActive = { cliKey: session.cli_key, provider, isLiveActive: true };
      }
    }

    // Priority 3: first CLI with an enabled provider.
    if (!globalActive) {
      for (const cliKey of CHIP_CLI_KEYS) {
        const firstEnabled = enabledByCli[cliKey][0] ?? null;
        if (firstEnabled) {
          globalActive = { cliKey, provider: firstEnabled, isLiveActive: false };
          break;
        }
      }
    }

    const candidates: Array<{
      cliKey: ChipCliKey;
      provider: ProviderSummary | null;
      isLiveActive: boolean;
    }> = CHIP_CLI_KEYS.map((cliKey) => {
      const liveProvider = liveMatchByCli.get(cliKey) ?? null;
      if (liveProvider) {
        return { cliKey, provider: liveProvider, isLiveActive: true };
      }
      return {
        cliKey,
        provider: enabledByCli[cliKey][0] ?? null,
        isLiveActive: false,
      };
    });

    return { globalActive, candidates };
  }, [activeRequestsQuery.data, enabledByCli, sessionsQuery.data]);

  const oauthProviderIds = useMemo(() => {
    const ids = new Set<number>();
    for (const entry of resolvedSelection.candidates) {
      if (entry.provider && isDirectOAuthProvider(entry.provider)) {
        ids.add(entry.provider.id);
      }
    }
    return [...ids].sort((left, right) => left - right);
  }, [resolvedSelection.candidates]);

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
    // usageCacheVersion intentionally busts memoization when external account-usage queries update.
    void usageCacheVersion;
    return resolvedSelection.candidates.map((candidate) => {
      const provider = candidate.provider;
      if (!provider) {
        return { ...candidate, quota: null };
      }
      const quota = isDirectOAuthProvider(provider)
        ? formatOAuthCachedQuota(
            candidate.cliKey,
            oauthLimitsByProviderId.get(provider.id) ?? null
          )
        : formatApiKeyCachedBalance(readProviderAccountUsageCache(queryClient, provider.id));
      return { ...candidate, quota };
    });
  }, [oauthLimitsByProviderId, queryClient, resolvedSelection.candidates, usageCacheVersion]);

  const active = resolvedSelection.globalActive;
  if (!active) return null;

  const activeEntry = entries.find((item) => item.cliKey === active.cliKey) ?? null;
  const activeQuota = activeEntry?.quota ?? null;
  const activeCliLabel = cliShortLabel(active.cliKey);
  const chipTitle = [
    `${activeCliLabel} · ${active.provider.name}`,
    activeQuota ? activeQuota.text : null,
    active.isLiveActive ? "活跃" : "默认启用",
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
        contentClassName="w-[300px] origin-[var(--radix-popover-content-transform-origin)] border-line bg-popover/95 p-1.5 backdrop-blur-md shadow-panel"
        trigger={
          <>
            <span
              aria-hidden="true"
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                active.isLiveActive
                  ? "bg-[#16875B] dark:bg-[#49B086]"
                  : "bg-muted-foreground/50"
              )}
            />
            <span className="shrink-0 whitespace-nowrap rounded-[3px] border border-line-subtle bg-surface-inset px-1 py-px text-[10px] font-medium leading-3 text-muted-foreground">
              {activeCliLabel}
            </span>
            <span
              className="max-w-[120px] truncate font-medium text-foreground/90 xl:max-w-[160px]"
              title={chipTitle}
            >
              {active.provider.name}
            </span>
            {activeQuota ? (
              <span className="hidden items-center gap-1.5 xl:inline-flex">
                <span aria-hidden="true" className="text-muted-foreground/45">
                  ·
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap font-mono text-[11px] tabular-nums",
                    quotaToneClass(activeQuota.tone)
                  )}
                >
                  {activeQuota.text}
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
          aria-label="活跃供应商概览"
          className="divide-y divide-line-subtle/70"
        >
          {entries.map((entry) => {
            const label = cliShortLabel(entry.cliKey);
            return (
              <button
                key={entry.cliKey}
                type="button"
                onClick={() => handleSelectCli(entry.cliKey, entry.provider?.id ?? null)}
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
                    {entry.isLiveActive ? (
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10.5px] font-medium text-[#16875B] dark:text-[#49B086]">
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full bg-[#16875B] dark:bg-[#49B086]"
                        />
                        活跃
                      </span>
                    ) : null}
                  </div>
                  <div
                    className={cn(
                      "truncate text-[11px]",
                      entry.provider ? "text-muted-foreground" : "text-muted-foreground/65"
                    )}
                    title={entry.provider?.name}
                  >
                    {entry.provider ? entry.provider.name : "未启用"}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                  {entry.quota ? (
                    <span className={cn("whitespace-nowrap", quotaToneClass(entry.quota.tone))}>
                      {entry.quota.text}
                    </span>
                  ) : (
                    <span className="whitespace-nowrap font-sans text-[10.5px] text-muted-foreground/60">
                      {entry.provider ? "未缓存" : "—"}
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
