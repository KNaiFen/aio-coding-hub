import { fireEvent, render, screen, within } from "@testing-library/react";
import { type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeOverviewPanel } from "../HomeOverviewPanel";
import type { HomeRequestLogsPanelProps } from "../HomeRequestLogsPanel";
import { PREVIEW_OAUTH_QUOTA_ROWS } from "../previewOverviewData";

const { homeRequestLogsPanelMock } = vi.hoisted(() => ({
  homeRequestLogsPanelMock: vi.fn((_props: HomeRequestLogsPanelProps) => <div>request-logs</div>),
}));

vi.mock("../HomeUsageSection", () => ({
  HomeUsageSection: ({ usageWindowDays }: { usageWindowDays?: number }) => (
    <div>{`usage-section:${String(usageWindowDays)}`}</div>
  ),
}));

vi.mock("../HomeActiveSessionsCard", () => ({
  HomeActiveSessionsCardContent: ({
    activeSessions,
  }: {
    activeSessions: Array<{ session_id: string }>;
  }) => <div>active-sessions:{activeSessions.length}</div>,
}));

vi.mock("../HomeProviderLimitPanel", () => ({
  HomeProviderLimitPanelContent: ({ rows }: { rows: Array<{ provider_id: number }> }) => (
    <div>provider-limit:{rows.length}</div>
  ),
}));

vi.mock("../HomeOAuthQuotaPanel", () => ({
  HomeOAuthQuotaPanelContent: ({
    rows,
    hasProviders,
    hasRefreshed,
    refreshing,
    onRefresh,
    onRefreshRow,
  }: {
    rows: Array<{ providerId: number }>;
    hasProviders: boolean;
    hasRefreshed: boolean;
    refreshing: boolean;
    onRefresh?: () => void;
    onRefreshRow?: (providerId: number) => void;
  }) => (
    <div>
      <div>{`oauth-quota:${rows.length}:${String(hasProviders)}:${String(hasRefreshed)}:${String(refreshing)}`}</div>
      <button type="button" onClick={() => onRefresh?.()}>
        refresh-oauth-quota
      </button>
      <button type="button" onClick={() => onRefreshRow?.(rows[0]?.providerId ?? 0)}>
        refresh-oauth-quota-row
      </button>
    </div>
  ),
}));

vi.mock("../HomeRequestLogsPanel", () => ({
  HomeRequestLogsPanel: homeRequestLogsPanelMock,
}));

type PanelProps = ComponentProps<typeof HomeOverviewPanel>;
type PanelOverrides = Omit<Partial<PanelProps>, "displayOptions"> & {
  displayOptions?: Partial<PanelProps["displayOptions"]>;
};

function makePanelProps(overrides: PanelOverrides = {}): PanelProps {
  const { displayOptions, ...rest } = overrides;
  return {
    displayOptions: {
      customTooltip: false,
      usage: true,
      ...displayOptions,
    },
    stats: {
      todayCostUsd: 0,
      allTimeCostUsd: 0,
      todayCacheHitRate: NaN,
      allTimeCacheHitRate: NaN,
      todayCacheRead: 0,
      todayRequestsTotal: 0,
      todayRequestsFailed: 0,
      todayAvgTtfbMs: undefined,
      rpm: 0,
      tpm: 0,
      detail: {
        requests_total: 0,
        requests_failed: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        total_tokens: 0,
        costUsd: 0,
      },
      detailLoading: false,
      detailPeriod: "daily",
      setDetailPeriod: vi.fn(),
      platformRows: [],
      refreshStats: vi.fn(),
    },
    usageWindowDays: 15,
    usageHeatmapRows: [],
    usageHeatmapLoading: false,
    activeSessions: [],
    activeSessionsLoading: false,
    activeSessionsAvailable: true,
    providerLimitRows: [],
    providerLimitLoading: false,
    providerLimitAvailable: true,
    providerLimitRefreshing: false,
    onRefreshProviderLimit: vi.fn(),
    oauthQuotaRows: [],
    oauthQuotaVisible: false,
    oauthQuotaRefreshing: false,
    oauthQuotaHasRefreshed: false,
    onRefreshOAuthQuota: vi.fn().mockResolvedValue(undefined),
    onRefreshOAuthQuotaRow: vi.fn().mockResolvedValue(undefined),
    openCircuits: [],
    onResetCircuitProvider: vi.fn(),
    resettingCircuitProviderIds: new Set(),
    traces: [],
    requestLogs: [],
    activeRequestsAvailable: true,
    requestLogsLoading: false,
    requestLogsRefreshing: false,
    requestLogsAvailable: true,
    onRefreshRequestLogs: vi.fn(),
    selectedLogId: null,
    onSelectLogId: vi.fn(),
    ...rest,
  };
}

function renderPanel(overrides: PanelOverrides = {}) {
  const props = makePanelProps(overrides);
  return {
    props,
    ...render(<HomeOverviewPanel {...props} />),
  };
}

describe("components/home/HomeOverviewPanel", () => {
  beforeEach(() => {
    window.localStorage.clear();
    homeRequestLogsPanelMock.mockClear();
  });

  it("shows overview statistics without reserving a circuit alert when healthy", () => {
    renderPanel();

    expect(screen.getByText("usage-section:15")).toBeInTheDocument();
    expect(screen.getByText("request-logs")).toBeInTheDocument();
    expect(screen.getByText("今日消费")).toBeInTheDocument();
    expect(screen.getByText("暂无平台用量记录")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "熔断告警" })).not.toBeInTheDocument();
    expect(screen.queryByText("路由策略")).not.toBeInTheDocument();
  });

  it("keeps request log controls available in the unified layout", () => {
    renderPanel({ activeRequestsAvailable: false });

    const latestCall =
      homeRequestLogsPanelMock.mock.calls[homeRequestLogsPanelMock.mock.calls.length - 1]?.[0];
    expect(latestCall).toMatchObject({
      activeRequestsAvailable: false,
      showCurrentConcurrency: false,
      displayOptions: {
        compactModeToggle: true,
        refreshButton: true,
        quickFilters: true,
      },
    });
    expect(latestCall).not.toHaveProperty("compactModeOverride");
    expect(screen.getByText("实时并发")).toBeInTheDocument();
  });

  it("hides the trend without affecting the runtime tray or request logs", () => {
    renderPanel({ displayOptions: { usage: false } });

    expect(screen.queryByText(/usage-section:/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /活跃会话/ })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.getByText("request-logs")).toBeInTheDocument();
  });

  it("shows loading marks across the detail card when the requested period is pending", () => {
    const { stats } = makePanelProps();
    renderPanel({
      stats: { ...stats, detailPeriod: "monthly", detailLoading: true },
    });

    expect(screen.getByRole("tab", { name: "本月" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByText("…")).toHaveLength(6);
    expect(screen.getByText("总计 …")).toBeInTheDocument();
  });

  it("shows two preview circuits, expands the rest and disables resets", () => {
    const onResetCircuitProvider = vi.fn();
    renderPanel({ devPreviewEnabled: true, onResetCircuitProvider });

    const alert = within(screen.getByRole("region", { name: "熔断告警" }));
    expect(alert.getByText("Claude Main")).toBeInTheDocument();
    expect(alert.queryByText("Gemini Mirror")).not.toBeInTheDocument();
    const reset = alert.getAllByRole("button", { name: "解除熔断" })[0];
    expect(reset).toBeDisabled();
    fireEvent.click(reset);
    expect(onResetCircuitProvider).not.toHaveBeenCalled();
    fireEvent.click(alert.getByRole("button", { name: "展开其余 1 项" }));
    const halfOpen = alert.getByText("Gemini Mirror").parentElement!;
    expect(halfOpen).toHaveTextContent("Gemini Mirror试探恢复中解除熔断");
    fireEvent.click(alert.getByRole("button", { name: "收起" }));
    expect(alert.queryByText("Gemini Mirror")).not.toBeInTheDocument();
  });

  it("uses real circuit rows and forwards reset actions", () => {
    const onResetCircuitProvider = vi.fn();
    renderPanel({
      openCircuits: [
        {
          cli_key: "claude",
          provider_id: 7,
          provider_name: "Real Claude Provider",
          displayState: "open",
          open_until: Math.floor(Date.now() / 1000) + 60,
        },
      ],
      onResetCircuitProvider,
    });

    fireEvent.click(screen.getByRole("button", { name: "解除熔断" }));
    expect(onResetCircuitProvider).toHaveBeenCalledWith(7);
  });

  it("surfaces new circuit alerts without closing an open runtime tray", async () => {
    const props = makePanelProps();
    const view = render(<HomeOverviewPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /供应商限额/ }));

    view.rerender(
      <HomeOverviewPanel
        {...props}
        openCircuits={[
          {
            cli_key: "codex",
            provider_id: 9,
            provider_name: "Codex Circuit",
            displayState: "open",
            open_until: Math.floor(Date.now() / 1000) + 60,
          },
        ]}
      />
    );

    expect(await screen.findByText("Codex Circuit")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /供应商限额/ })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("renders preview active sessions and provider limits", async () => {
    renderPanel({ devPreviewEnabled: true });

    const sessions = screen.getByRole("button", { name: "活跃会话 3" });
    fireEvent.click(sessions);
    expect(await screen.findByText("active-sessions:3")).toBeInTheDocument();

    const limit = screen.getByRole("button", { name: "供应商限额 3" });
    expect(within(limit).getByTitle("有供应商限额已使用至少 80%")).toBeInTheDocument();
    fireEvent.click(limit);
    expect(await screen.findByText("provider-limit:3")).toBeInTheDocument();
    expect(sessions).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(limit);
    expect(screen.queryByText("provider-limit:3")).not.toBeInTheDocument();
  });

  it("forwards OAuth quota refresh actions for real data", async () => {
    const onRefreshOAuthQuota = vi.fn().mockResolvedValue(undefined);
    const onRefreshOAuthQuotaRow = vi.fn().mockResolvedValue(undefined);
    renderPanel({
      oauthQuotaVisible: true,
      oauthQuotaRows: [{ ...PREVIEW_OAUTH_QUOTA_ROWS[0], providerId: 9 }],
      oauthQuotaHasRefreshed: true,
      onRefreshOAuthQuota,
      onRefreshOAuthQuotaRow,
    });

    fireEvent.click(screen.getByRole("button", { name: "OAuth 配额 1" }));
    expect(await screen.findByText("oauth-quota:1:true:true:false")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "refresh-oauth-quota" }));
    fireEvent.click(screen.getByRole("button", { name: "refresh-oauth-quota-row" }));
    expect(onRefreshOAuthQuota).toHaveBeenCalledTimes(1);
    expect(onRefreshOAuthQuotaRow).toHaveBeenCalledWith(9);
  });

});
