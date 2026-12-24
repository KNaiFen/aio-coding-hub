// Usage: Dashboard / overview page. Backend commands: `request_logs_*`, `request_attempt_logs_*`, `usage_*`, `gateway_*`, `providers_*`, `provider_limit_usage_*`.

import { lazy, Suspense, useReducer, type ReactNode } from "react";
import {
  HomeOverviewPanel,
  type HomeOverviewPanelProps,
} from "../components/home/HomeOverviewPanel";
import { useDevPreviewData } from "../hooks/useDevPreviewData";
import { useDocumentVisibility } from "../hooks/useDocumentVisibility";
import { useShowInternalProbeLogs } from "../hooks/useShowInternalProbeLogs";
import { useGatewaySessionsListQuery } from "../query/gateway";
import { useSettingsQuery } from "../query/settings";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { PageHeader } from "../ui/PageHeader";
import { Spinner } from "../ui/Spinner";
import { TabList } from "../ui/TabList";
import { normalizeCliPriorityOrder } from "../services/cli/cliPriorityOrder";
import { DEFAULT_HOME_USAGE_PERIOD, resolveHomeUsageWindowDays } from "../utils/homeUsagePeriod";
import { useHomeCircuitState } from "./home/hooks/useHomeCircuitState";
import { useHomeOverviewFeed } from "./home/hooks/useHomeOverviewFeed";
import { useHomeOverviewStats } from "./home/hooks/useHomeOverviewStats";
import { useHomeOAuthQuota } from "./home/hooks/useHomeOAuthQuota";

type HomeTabKey = "overview" | "tokenCost";

type HomeTabItem = {
  key: HomeTabKey;
  label: string;
};

const HOME_TABS: HomeTabItem[] = [
  { key: "overview", label: "概览" },
  { key: "tokenCost", label: "用量" },
];

type HomeUiState = {
  tab: HomeTabKey;
  selectedLogId: number | null;
};

type HomeUiAction =
  | { type: "setTab"; tab: HomeTabKey }
  | { type: "setSelectedLogId"; selectedLogId: number | null };

const initialHomeUiState: HomeUiState = {
  tab: "overview",
  selectedLogId: null,
};

function homeUiReducer(state: HomeUiState, action: HomeUiAction): HomeUiState {
  switch (action.type) {
    case "setTab":
      return { ...state, tab: action.tab };
    case "setSelectedLogId":
      return { ...state, selectedLogId: action.selectedLogId };
  }
}

const LazyHomeTokenCostPanel = lazy(() =>
  import("../components/home/HomeTokenCostPanel").then((m) => ({
    default: m.HomeTokenCostPanel,
  }))
);

const LazyRequestLogDetailDialog = lazy(() =>
  import("../components/home/RequestLogDetailDialog").then((m) => ({
    default: m.RequestLogDetailDialog,
  }))
);

function HomePageHeaderActions({
  devPreviewEnabled,
  isDevMode,
  tab,
  tabs,
  onTabChange,
  onToggleDevPreview,
}: {
  devPreviewEnabled: boolean;
  isDevMode: boolean;
  tab: HomeTabKey;
  tabs: HomeTabItem[];
  onTabChange: (tab: HomeTabKey) => void;
  onToggleDevPreview: () => void;
}) {
  return (
    <>
      <TabList
        ariaLabel="首页视图切换"
        items={tabs}
        value={tab}
        onChange={onTabChange}
        variant="underline"
        className="h-full border-b-0"
        buttonClassName="h-full py-0 after:bottom-0"
      />
      {isDevMode ? (
        <Button
          variant={devPreviewEnabled ? "primary" : "ghost"}
          size="sm"
          className="h-6 px-2 text-[11px]"
          onClick={onToggleDevPreview}
        >
          {devPreviewEnabled ? "Dev关闭预览数据" : "Dev开启预览数据"}
        </Button>
      ) : null}
    </>
  );
}

function HomeTabLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex h-full items-center justify-center border-t border-line-subtle bg-background">
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <Spinner />
        <span>{label}</span>
      </div>
    </div>
  );
}

function HomePageTabContent({
  devPreviewEnabled,
  overviewPanel,
  tab,
}: {
  devPreviewEnabled: boolean;
  overviewPanel: ReactNode;
  tab: HomeTabKey;
}) {
  if (tab === "overview") return overviewPanel;

  return (
    <Suspense fallback={<HomeTabLoadingFallback label="加载用量面板中…" />}>
      <LazyHomeTokenCostPanel devPreviewEnabled={devPreviewEnabled} />
    </Suspense>
  );
}

function RequestLogDetailDialogSlot({
  selectedLogId,
  onSelectLogId,
}: {
  selectedLogId: number | null;
  onSelectLogId: (id: number | null) => void;
}) {
  if (selectedLogId == null) return null;

  return (
    <Suspense
      fallback={
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) onSelectLogId(null);
          }}
          title="代理记录详情"
          description="先看关键指标，再看为什么会重试、跳过或切换供应商。"
          className="max-w-3xl"
        >
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <Spinner />
            <span>加载代理记录详情中…</span>
          </div>
        </Dialog>
      }
    >
      <LazyRequestLogDetailDialog selectedLogId={selectedLogId} onSelectLogId={onSelectLogId} />
    </Suspense>
  );
}

function HomePageFrame({
  headerActions,
  tabContent,
  selectedLogId,
  onSelectLogId,
}: {
  headerActions: ReactNode;
  tabContent: ReactNode;
  selectedLogId: number | null;
  onSelectLogId: (id: number | null) => void;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader title="首页" actions={headerActions} />

      <div className="min-h-0 flex-1">{tabContent}</div>

      <RequestLogDetailDialogSlot selectedLogId={selectedLogId} onSelectLogId={onSelectLogId} />
    </div>
  );
}

export function HomePage() {
  const showCustomTooltip = true;
  const foregroundActive = useDocumentVisibility();
  const [showInternalProbes, setShowInternalProbes] = useShowInternalProbeLogs();
  const settingsQuery = useSettingsQuery();
  const showHomeUsage = settingsQuery.data?.show_home_usage ?? true;
  const homeUsagePeriod = settingsQuery.data?.home_usage_period ?? DEFAULT_HOME_USAGE_PERIOD;
  const homeUsageWindowDays = resolveHomeUsageWindowDays(homeUsagePeriod);
  const cliPriorityOrder = normalizeCliPriorityOrder(settingsQuery.data?.cli_priority_order);
  const isDevMode = import.meta.env.DEV;
  const devPreview = useDevPreviewData();
  const [homeUiState, dispatchHomeUi] = useReducer(homeUiReducer, initialHomeUiState);
  const tab = homeUiState.tab;
  const { selectedLogId } = homeUiState;
  const setSelectedLogId = (selectedLogId: number | null) =>
    dispatchHomeUi({ type: "setSelectedLogId", selectedLogId });
  const overviewUsageSeriesEnabled = tab === "overview" && showHomeUsage;
  const shouldRefetchOverviewUsageSeries = showHomeUsage;

  // --- Delegated state hooks ---
  const circuit = useHomeCircuitState();

  const overviewForegroundPollingEnabled = tab === "overview" && foregroundActive;

  const sessionsQuery = useGatewaySessionsListQuery(50, {
    enabled: overviewForegroundPollingEnabled,
    refetchIntervalMs: overviewForegroundPollingEnabled ? 5000 : false,
  });
  const activeSessions = sessionsQuery.data ?? [];
  const activeSessionsLoading = sessionsQuery.isLoading;
  const activeSessionsAvailable: boolean | null = sessionsQuery.isLoading
    ? null
    : sessionsQuery.data != null;
  const {
    usageHeatmapRows,
    usageHeatmapLoading,
    providerLimitRows,
    providerLimitLoading,
    providerLimitRefreshing,
    providerLimitAvailable,
    requestLogs,
    activeRequests,
    activeRequestsAvailable,
    requestLogsLoading,
    requestLogsRefreshing,
    requestLogsAvailable,
    refreshProviderLimit,
    refreshRequestLogs,
  } = useHomeOverviewFeed({
    overviewActive: tab === "overview",
    foregroundActive,
    overviewUsageSeriesEnabled,
    shouldRefetchOverviewUsageSeries,
    homeUsageWindowDays,
    providerLimitEnabled: true,
    excludeInternalProbes: !showInternalProbes,
  });
  const stats = useHomeOverviewStats({
    overviewActive: tab === "overview",
    foregroundActive,
    requestLogs,
    cliPriorityOrder,
    devPreviewEnabled: devPreview.enabled,
  });
  const oauthQuota = useHomeOAuthQuota({
    cliPriorityOrder,
    requestLogs,
    enabled: tab === "overview",
  });

  const overviewPanelProps: HomeOverviewPanelProps = {
    displayOptions: {
      customTooltip: showCustomTooltip,
      usage: showHomeUsage,
    },
    devPreviewEnabled: devPreview.enabled,
    stats,
    usageWindowDays: homeUsageWindowDays,
    usageHeatmapRows,
    usageHeatmapLoading,
    activeSessions,
    activeSessionsLoading,
    activeSessionsAvailable,
    providerLimitRows,
    providerLimitLoading,
    providerLimitAvailable,
    providerLimitRefreshing,
    onRefreshProviderLimit: refreshProviderLimit,
    oauthQuotaRows: oauthQuota.oauthQuotaRows,
    oauthQuotaVisible: oauthQuota.oauthQuotaVisible,
    oauthQuotaRefreshing: oauthQuota.oauthQuotaRefreshing,
    oauthQuotaHasRefreshed: oauthQuota.oauthQuotaHasRefreshed,
    onRefreshOAuthQuota: oauthQuota.refreshOAuthQuota,
    onRefreshOAuthQuotaRow: oauthQuota.refreshOAuthQuotaRow,
    onResetOAuthQuotaRow: oauthQuota.resetOAuthQuotaRow,
    openCircuits: circuit.openCircuits,
    onResetCircuitProvider: circuit.handleResetProvider,
    resettingCircuitProviderIds: circuit.resettingProviderIds,
    requestLogs,
    activeRequests,
    activeRequestsAvailable,
    requestLogsLoading,
    requestLogsRefreshing,
    requestLogsAvailable,
    onRefreshRequestLogs: () => {
      refreshRequestLogs();
      stats.refreshStats();
    },
    showInternalProbes,
    onShowInternalProbesChange: setShowInternalProbes,
    selectedLogId,
    onSelectLogId: setSelectedLogId,
  };
  const headerActions = (
    <HomePageHeaderActions
      devPreviewEnabled={devPreview.enabled}
      isDevMode={isDevMode}
      tab={tab}
      tabs={HOME_TABS}
      onTabChange={(tab) => dispatchHomeUi({ type: "setTab", tab })}
      onToggleDevPreview={() => devPreview.toggle()}
    />
  );
  const tabContent = (
    <HomePageTabContent
      devPreviewEnabled={devPreview.enabled}
      overviewPanel={<HomeOverviewPanel {...overviewPanelProps} />}
      tab={tab}
    />
  );

  return (
    <HomePageFrame
      headerActions={headerActions}
      tabContent={tabContent}
      selectedLogId={selectedLogId}
      onSelectLogId={setSelectedLogId}
    />
  );
}
