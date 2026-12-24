import { useState } from "react";
import { useNowUnix } from "../../hooks/useNowUnix";
import type { HomeOverviewStats } from "../../pages/home/hooks/useHomeOverviewStats";
import { countActiveInferenceRequests } from "../../services/gateway/activeRequests";
import type { GatewayActiveSession } from "../../services/gateway/gateway";
import type { ActiveRequestSnapshotItem } from "../../services/gateway/requestActivityProjection";
import type { RequestLogSummary } from "../../services/gateway/requestLogs";
import { useTraceStore, type TraceSession } from "../../services/gateway/traceStore";
import type { ProviderLimitUsageRow } from "../../services/providers/providerLimitUsage";
import type { UsageHourlyRow } from "../../services/usage/usage";
import { Button } from "../../ui/Button";
import { cn } from "../../utils/cn";
import { formatCountdownSeconds } from "../../utils/formatters";
import { CIRCUIT_ROW_STATUS, type OpenCircuitRow } from "../ProviderCircuitBadge";
import { CliBrandIcon } from "./CliBrandIcon";
import type { HomeOAuthQuotaRow } from "./homeOAuthQuotaTypes";
import {
  HomeOverviewKpis,
  HomeOverviewPlatforms,
  HomeOverviewUsageDetails,
} from "./HomeOverviewStatsCards";
import { HomeRequestLogsPanel, type HomeRequestLogsPanelProps } from "./HomeRequestLogsPanel";
import { HomeRuntimeStatusBar } from "./HomeRuntimeStatusBar";
import { HomeUsageSection } from "./HomeUsageSection";
import {
  PREVIEW_ACTIVE_SESSIONS,
  PREVIEW_CIRCUITS,
  PREVIEW_OAUTH_QUOTA_ROWS,
  PREVIEW_PROVIDER_LIMIT_ROWS,
} from "./previewOverviewData";

function LiveOverviewRequestLogs(props: Omit<HomeRequestLogsPanelProps, "traces">) {
  const { traces } = useTraceStore();
  return <HomeRequestLogsPanel {...props} traces={traces} />;
}

function CircuitAlert({
  rows,
  previewActive,
  resettingProviderIds,
  onResetProvider,
}: {
  rows: OpenCircuitRow[];
  previewActive: boolean;
  resettingProviderIds: Set<number>;
  onResetProvider: (providerId: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const nowUnix = useNowUnix(true);
  return (
    <section
      aria-label="熔断告警"
      className="shrink-0 space-y-1 border-b border-rose-500/25 bg-rose-500/[0.04] px-5 py-1.5"
    >
      {(expanded ? rows : rows.slice(0, 2)).map((row) => {
        const status = CIRCUIT_ROW_STATUS[row.displayState];
        const remaining =
          row.displayState !== "half_open" && row.open_until != null
            ? formatCountdownSeconds(row.open_until - nowUnix)
            : null;
        const resetting = resettingProviderIds.has(row.provider_id);
        return (
          <div
            key={`${row.cli_key}:${row.provider_id}`}
            className="flex min-w-0 items-center gap-2 text-xs"
          >
            <CliBrandIcon cliKey={row.cli_key} className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate font-medium" title={row.provider_name}>
              {row.provider_name || "未知"}
            </span>
            <span className={`shrink-0 ${status.className}`}>{status.label}</span>
            {remaining != null ? (
              <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                {remaining}
              </span>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              className="h-6 shrink-0 px-1.5 text-[11px]"
              disabled={resetting || previewActive}
              onClick={() => onResetProvider(row.provider_id)}
            >
              {resetting ? "解除中..." : "解除熔断"}
            </Button>
          </div>
        );
      })}
      {rows.length > 2 ? (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-[11px]"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            "收起"
          ) : (
            <span>
              展开其余 <span className="font-mono tabular-nums">{rows.length - 2}</span> 项
            </span>
          )}
        </Button>
      ) : null}
    </section>
  );
}

export type HomeOverviewDisplayOptions = {
  customTooltip: boolean;
  usage: boolean;
};

export type HomeOverviewPanelProps = {
  displayOptions: HomeOverviewDisplayOptions;
  devPreviewEnabled?: boolean;
  stats: HomeOverviewStats;
  usageWindowDays: number;
  usageHeatmapRows: UsageHourlyRow[];
  usageHeatmapLoading: boolean;

  activeSessions: GatewayActiveSession[];
  activeSessionsLoading: boolean;
  activeSessionsAvailable: boolean | null;

  providerLimitRows: ProviderLimitUsageRow[];
  providerLimitLoading: boolean;
  providerLimitAvailable: boolean | null;
  providerLimitRefreshing: boolean;
  onRefreshProviderLimit: () => void;
  oauthQuotaRows: HomeOAuthQuotaRow[];
  oauthQuotaVisible: boolean;
  oauthQuotaRefreshing: boolean;
  oauthQuotaHasRefreshed: boolean;
  onRefreshOAuthQuota: () => Promise<void>;
  onRefreshOAuthQuotaRow: (providerId: number) => Promise<void>;
  onResetOAuthQuotaRow?: (providerId: number) => Promise<void>;

  openCircuits: OpenCircuitRow[];
  onResetCircuitProvider: (providerId: number) => void;
  resettingCircuitProviderIds: Set<number>;

  traces?: TraceSession[];
  requestLogs: RequestLogSummary[];
  activeRequests?: ActiveRequestSnapshotItem[];
  activeRequestsAvailable: boolean | null;
  requestLogsLoading: boolean;
  requestLogsRefreshing: boolean;
  requestLogsAvailable: boolean | null;
  onRefreshRequestLogs: () => void;
  showInternalProbes?: boolean;
  onShowInternalProbesChange?: (next: boolean) => void;
  selectedLogId: number | null;
  onSelectLogId: (id: number | null) => void;
};

export function HomeOverviewPanel({
  displayOptions,
  devPreviewEnabled = false,
  stats,
  usageWindowDays,
  usageHeatmapRows,
  usageHeatmapLoading,
  activeSessions,
  activeSessionsLoading,
  activeSessionsAvailable,
  providerLimitRows,
  providerLimitLoading,
  providerLimitAvailable,
  providerLimitRefreshing,
  onRefreshProviderLimit,
  oauthQuotaRows,
  oauthQuotaVisible,
  oauthQuotaRefreshing,
  oauthQuotaHasRefreshed,
  onRefreshOAuthQuota,
  onRefreshOAuthQuotaRow,
  onResetOAuthQuotaRow,
  openCircuits,
  onResetCircuitProvider,
  resettingCircuitProviderIds,
  traces,
  requestLogs,
  activeRequests = [],
  activeRequestsAvailable,
  requestLogsLoading,
  requestLogsRefreshing,
  requestLogsAvailable,
  onRefreshRequestLogs,
  showInternalProbes,
  onShowInternalProbesChange,
  selectedLogId,
  onSelectLogId,
}: HomeOverviewPanelProps) {
  const [runtimeTriggersSlot, setRuntimeTriggersSlot] = useState<HTMLDivElement | null>(null);
  const [runtimeOverlaySlot, setRuntimeOverlaySlot] = useState<HTMLDivElement | null>(null);
  const circuitPreviewActive = openCircuits.length === 0 && devPreviewEnabled;
  const displayedCircuits = circuitPreviewActive ? PREVIEW_CIRCUITS : openCircuits;
  const displayedActiveSessions =
    devPreviewEnabled && activeSessions.length === 0 ? PREVIEW_ACTIVE_SESSIONS : activeSessions;
  const displayedProviderLimitRows =
    devPreviewEnabled && providerLimitRows.length === 0
      ? PREVIEW_PROVIDER_LIMIT_ROWS
      : providerLimitRows;
  const displayedOAuthQuotaRows = devPreviewEnabled ? PREVIEW_OAUTH_QUOTA_ROWS : oauthQuotaRows;
  const currentConcurrency =
    activeRequestsAvailable === true ? countActiveInferenceRequests(activeRequests) : null;
  const configuredProviderLimitCount = displayedProviderLimitRows.filter(
    (row) =>
      row.limit_5h_usd != null ||
      row.limit_daily_usd != null ||
      row.limit_weekly_usd != null ||
      row.limit_monthly_usd != null ||
      row.limit_total_usd != null
  ).length;

  const requestLogsProps: Omit<HomeRequestLogsPanelProps, "traces"> = {
    displayOptions: {
      customTooltip: displayOptions.customTooltip,
      summaryText: false,
      openLogsPageButton: false,
      refreshButton: true,
      compactModeToggle: true,
      internalProbeToggle: true,
      quickFilters: true,
    },
    devPreviewEnabled,
    requestLogs,
    activeRequests,
    activeRequestsAvailable,
    showCurrentConcurrency: false,
    requestLogsLoading,
    requestLogsRefreshing,
    requestLogsAvailable,
    onRefreshRequestLogs,
    showInternalProbes,
    onShowInternalProbesChange,
    headerRightSlotRef: setRuntimeTriggersSlot,
    overlaySlotRef: setRuntimeOverlaySlot,
    selectedLogId,
    onSelectLogId,
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto scrollbar-overlay lg:overflow-hidden">
      {displayedCircuits.length > 0 ? (
        <CircuitAlert
          rows={displayedCircuits}
          previewActive={circuitPreviewActive}
          resettingProviderIds={resettingCircuitProviderIds}
          onResetProvider={onResetCircuitProvider}
        />
      ) : null}

      <HomeOverviewKpis
        stats={stats}
        runtimeSummary={{
          concurrency: currentConcurrency,
          activeSessionCount: displayedActiveSessions.length,
          providerLimitCount: configuredProviderLimitCount,
          oauthQuotaCount: displayedOAuthQuotaRows.length,
        }}
      />

      <div
        className={cn(
          "grid shrink-0 border-b border-line-subtle",
          displayOptions.usage
            ? "grid-cols-1 divide-y divide-line-subtle lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:divide-x lg:divide-y-0"
            : "grid-cols-1"
        )}
      >
        {displayOptions.usage ? (
          <HomeUsageSection
            devPreviewEnabled={devPreviewEnabled}
            usageWindowDays={usageWindowDays}
            usageHeatmapRows={usageHeatmapRows}
            usageHeatmapLoading={usageHeatmapLoading}
          />
        ) : null}
        <div className="flex min-w-0 flex-col divide-y divide-line-subtle">
          <HomeOverviewPlatforms rows={stats.platformRows} />
          <HomeOverviewUsageDetails stats={stats} />
        </div>
      </div>

      <div className="flex min-h-[280px] flex-1 flex-col lg:min-h-0">
        {traces ? (
          <HomeRequestLogsPanel {...requestLogsProps} traces={traces} />
        ) : (
          <LiveOverviewRequestLogs {...requestLogsProps} />
        )}
      </div>

      <HomeRuntimeStatusBar
        triggersSlot={runtimeTriggersSlot}
        overlaySlot={runtimeOverlaySlot}
        sessions={{
          activeSessions: displayedActiveSessions,
          activeSessionsLoading,
          activeSessionsAvailable,
        }}
        providerLimit={{
          rows: displayedProviderLimitRows,
          loading: providerLimitLoading,
          available: providerLimitAvailable,
          refreshing: providerLimitRefreshing,
          onRefresh: onRefreshProviderLimit,
        }}
        oauthQuota={{
          rows: displayedOAuthQuotaRows,
          hasProviders: devPreviewEnabled || oauthQuotaVisible,
          hasRefreshed: devPreviewEnabled || oauthQuotaHasRefreshed,
          refreshing: !devPreviewEnabled && oauthQuotaRefreshing,
          onRefresh: () => {
            if (!devPreviewEnabled) void onRefreshOAuthQuota();
          },
          onRefreshRow: (providerId) => {
            if (!devPreviewEnabled) void onRefreshOAuthQuotaRow(providerId);
          },
          onResetRow: (providerId) => {
            if (!devPreviewEnabled) return onResetOAuthQuotaRow?.(providerId);
          },
        }}
      />
    </div>
  );
}
