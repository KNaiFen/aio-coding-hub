import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIO_RELEASES_URL, AIO_REPO_URL } from "../../constants/urls";
import type { GatewayMeta } from "../../hooks/useGatewayMeta";
import { TitleBarActiveProviderChip } from "../../components/app/TitleBarActiveProviderChip";
import { providerAccountUsageKeys } from "../../query/keys";
import type {
  OAuthLimitsResult,
  ProviderAccountUsageResult,
  ProviderSummary,
} from "../../services/providers/providers";
import { tauriInvoke, tauriOpenUrl } from "../../test/mocks/tauri";
import { createTestQueryClient } from "../../test/utils/reactQuery";
import { TitleBar } from "../TitleBar";

const gatewayMetaRef = vi.hoisted<{ current: GatewayMeta }>(() => ({
  current: { gatewayAvailable: "checking", gateway: null, preferredPort: 37123 },
}));

const updateMetaRef = vi.hoisted(() => ({
  current: {
    about: null,
    updateCandidate: null,
    checkingUpdate: false,
    dialogOpen: false,
    installingUpdate: false,
    installError: null,
    installTotalBytes: null,
    installDownloadedBytes: 0,
  } as any,
}));

const updateDialogSetOpenMock = vi.hoisted(() => vi.fn());
const devPreviewRef = vi.hoisted(() => ({
  current: { enabled: false, setEnabled: vi.fn(), toggle: vi.fn() } as any,
}));
const themeRef = vi.hoisted(() => ({
  current: { theme: "system", resolvedTheme: "light", setTheme: vi.fn() } as any,
}));

const windowControlMocks = vi.hoisted(() => ({
  minimize: vi.fn().mockResolvedValue(undefined),
  toggleMaximize: vi.fn().mockResolvedValue(undefined),
  close: vi.fn().mockResolvedValue(undefined),
  isMaximized: vi.fn().mockResolvedValue(false),
  subscribeMaximized: vi.fn().mockResolvedValue(() => {}),
}));

const platformMocks = vi.hoisted(() => ({
  isWindows: false,
  isMac: false,
}));

vi.mock("../../hooks/useGatewayMeta", () => ({
  useGatewayMeta: () => gatewayMetaRef.current,
}));

vi.mock("../../hooks/useUpdateMeta", () => ({
  useUpdateMeta: () => updateMetaRef.current,
  updateDialogSetOpen: updateDialogSetOpenMock,
}));

vi.mock("../../hooks/useDevPreviewData", () => ({
  useDevPreviewData: () => devPreviewRef.current,
}));

vi.mock("../../hooks/useTheme", () => ({
  useTheme: () => themeRef.current,
}));

vi.mock("../../services/desktop/windowControls", () => ({
  minimizeDesktopWindow: windowControlMocks.minimize,
  toggleMaximizeDesktopWindow: windowControlMocks.toggleMaximize,
  closeDesktopWindow: windowControlMocks.close,
  isDesktopWindowMaximized: windowControlMocks.isMaximized,
  subscribeDesktopWindowMaximized: windowControlMocks.subscribeMaximized,
}));

vi.mock("../../utils/platform", () => ({
  isWindowsRuntime: () => platformMocks.isWindows,
  isMacRuntime: () => platformMocks.isMac,
}));

describe("ui/TitleBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    platformMocks.isWindows = false;
    platformMocks.isMac = false;
    windowControlMocks.isMaximized.mockResolvedValue(false);
    windowControlMocks.subscribeMaximized.mockResolvedValue(() => {});
    devPreviewRef.current = { enabled: false, setEnabled: vi.fn(), toggle: vi.fn() };
    themeRef.current = { theme: "system", resolvedTheme: "light", setTheme: vi.fn() };
    gatewayMetaRef.current = { gatewayAvailable: "checking", gateway: null, preferredPort: 37123 };
    updateMetaRef.current = {
      about: null,
      updateCandidate: null,
      checkingUpdate: false,
      dialogOpen: false,
      installingUpdate: false,
      installError: null,
      installTotalBytes: null,
      installDownloadedBytes: 0,
    };
  });

  it("renders gateway checking, stopped, running, and unavailable states", () => {
    const { rerender } = render(<TitleBar />);

    let gatewayStatus = screen.getByLabelText("网关状态：检查中，端口 —");
    expect(gatewayStatus.tagName).toBe("DIV");
    expect(gatewayStatus).toHaveAttribute("title", "网关状态：检查中，端口 —");
    expect(within(gatewayStatus).getByText("网关检查中")).toBeInTheDocument();
    expect(screen.getByText("Port: —")).toBeInTheDocument();
    expect(screen.queryByText("NEW")).not.toBeInTheDocument();

    gatewayMetaRef.current = {
      gatewayAvailable: "available",
      gateway: { running: false, port: null, listen_addr: null, base_url: null },
      preferredPort: 37123,
    };
    rerender(<TitleBar />);
    gatewayStatus = screen.getByLabelText("网关状态：已停止，端口 37123");
    expect(within(gatewayStatus).getByText("网关已关闭")).toBeInTheDocument();
    expect(screen.getByText("Port: 37123")).toBeInTheDocument();

    gatewayMetaRef.current = {
      gatewayAvailable: "available",
      gateway: { running: true, port: 37124, listen_addr: "0.0.0.0:37124", base_url: null },
      preferredPort: 37123,
    };
    rerender(<TitleBar />);
    gatewayStatus = screen.getByLabelText("网关状态：运行中，端口 37124");
    expect(gatewayStatus).toHaveAttribute("title", "网关状态：运行中（0.0.0.0:37124）");
    expect(within(gatewayStatus).getByText("网关已开启")).toBeInTheDocument();
    expect(screen.getByText("Port: 37124")).toBeInTheDocument();

    gatewayMetaRef.current = {
      gatewayAvailable: "unavailable",
      gateway: null,
      preferredPort: 37123,
    };
    rerender(<TitleBar />);
    gatewayStatus = screen.getByLabelText("网关状态：不可用，端口 —");
    expect(within(gatewayStatus).getByText("网关不可用")).toBeInTheDocument();
  });

  it("opens gateway policy when the status pill is actionable", () => {
    gatewayMetaRef.current = {
      gatewayAvailable: "available",
      gateway: { running: true, port: 37124, listen_addr: "[::]:37124", base_url: null },
      preferredPort: 37123,
    };
    const onGatewayStatusClick = vi.fn();
    render(<TitleBar onGatewayStatusClick={onGatewayStatusClick} />);

    const button = screen.getByRole("button", { name: "网关状态：运行中，端口 37124" });
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("title", "网关状态：运行中（[::]:37124），点击打开网关策略");
    fireEvent.click(button);
    expect(onGatewayStatusClick).toHaveBeenCalledOnce();
  });

  it("switches theme across light, dark, and system modes", () => {
    const setTheme = vi.fn();
    themeRef.current = { theme: "system", resolvedTheme: "light", setTheme };

    render(<TitleBar />);

    const themeSwitcher = screen.getByLabelText("主题切换");
    const icons = themeSwitcher.querySelectorAll("svg");

    expect(screen.getByRole("button", { name: /切换到 System 主题/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(within(themeSwitcher).queryByText("Light")).not.toBeInTheDocument();
    expect(within(themeSwitcher).queryByText("Dark")).not.toBeInTheDocument();
    expect(within(themeSwitcher).queryByText("System")).not.toBeInTheDocument();
    expect(Array.from(icons).every((icon) => icon.getAttribute("aria-hidden") === "true")).toBe(
      true
    );

    fireEvent.click(screen.getByRole("button", { name: /切换到 Light 主题/ }));
    expect(setTheme).toHaveBeenCalledWith("light");

    fireEvent.click(screen.getByRole("button", { name: /切换到 Dark 主题/ }));
    expect(setTheme).toHaveBeenCalledWith("dark");

    fireEvent.click(screen.getByRole("button", { name: /切换到 System 主题/ }));
    expect(setTheme).toHaveBeenCalledWith("system");
  });

  it("handles GitHub repo link and desktop vs portable update behavior", async () => {
    vi.mocked(tauriOpenUrl).mockResolvedValue(undefined as never);

    const { rerender } = render(<TitleBar />);

    const repoLink = screen.getByRole("link", { name: "AIO Coding Hub GitHub 仓库" });
    expect(repoLink).toHaveAttribute("href", AIO_REPO_URL);

    fireEvent.click(repoLink);
    await waitFor(() => {
      expect(tauriOpenUrl).toHaveBeenCalledWith(AIO_REPO_URL);
    });

    updateMetaRef.current = {
      ...updateMetaRef.current,
      about: { run_mode: "desktop" },
      updateCandidate: { version: "1.0.0" },
    };
    rerender(<TitleBar />);

    const desktopUpdateLink = screen.getByRole("link", {
      name: "AIO Coding Hub GitHub：发现新版本，打开更新对话框",
    });
    expect(screen.getByText("NEW")).toBeInTheDocument();
    fireEvent.click(desktopUpdateLink);
    expect(updateDialogSetOpenMock).toHaveBeenCalledWith(true);

    updateMetaRef.current = {
      ...updateMetaRef.current,
      about: { run_mode: "portable" },
      updateCandidate: { version: "1.0.0" },
    };
    vi.mocked(tauriOpenUrl).mockRejectedValueOnce(new Error("boom"));
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null as any);
    rerender(<TitleBar />);

    const portableUpdateLink = screen.getByRole("link", {
      name: "AIO Coding Hub GitHub：发现新版本，打开下载页",
    });
    fireEvent.click(portableUpdateLink);

    await waitFor(() => {
      expect(tauriOpenUrl).toHaveBeenCalledWith(AIO_RELEASES_URL);
      expect(windowOpen).toHaveBeenCalledWith(AIO_RELEASES_URL, "_blank", "noopener,noreferrer");
    });

    devPreviewRef.current = { enabled: true, setEnabled: vi.fn(), toggle: vi.fn() };
    rerender(<TitleBar />);
    fireEvent.click(
      screen.getByRole("link", { name: "AIO Coding Hub GitHub：发现新版本，打开更新对话框" })
    );
    expect(updateDialogSetOpenMock).toHaveBeenCalledTimes(2);
    windowOpen.mockRestore();
  });

  it("toggles sidebar collapse state and updates aria attributes", () => {
    const onToggleSidebar = vi.fn();
    const { rerender } = render(
      <TitleBar sidebarCollapsed={false} onToggleSidebar={onToggleSidebar} />
    );

    const collapseBtn = screen.getByRole("button", { name: "折叠侧边栏" });
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(collapseBtn);
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);

    rerender(<TitleBar sidebarCollapsed={true} onToggleSidebar={onToggleSidebar} />);
    const expandBtn = screen.getByRole("button", { name: "展开侧边栏" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
  });

  it("reserves macOS traffic-light safe area and hides Windows controls on macOS", () => {
    platformMocks.isMac = true;
    render(<TitleBar />);

    expect(screen.queryByRole("button", { name: "最小化窗口" })).not.toBeInTheDocument();
    expect(
      screen.getByText("AIO Coding Hub").closest("div[data-tauri-drag-region]")?.parentElement
    ).toHaveClass("pl-[76px]");
  });

  it("renders Windows controls, triggers window actions, and syncs maximize/restore icon", async () => {
    platformMocks.isWindows = true;
    let resizeListener: ((maximized: boolean) => void) | undefined;
    windowControlMocks.isMaximized.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    windowControlMocks.subscribeMaximized.mockImplementationOnce(async (listener) => {
      resizeListener = listener;
      return vi.fn();
    });

    render(<TitleBar />);

    const minimizeBtn = screen.getByRole("button", { name: "最小化窗口" });
    const maximizeBtn = screen.getByRole("button", { name: "最大化窗口" });
    const closeBtn = screen.getByRole("button", { name: "关闭窗口" });

    expect(maximizeBtn.querySelector('[data-window-icon="maximize"]')).toBeInTheDocument();

    fireEvent.click(minimizeBtn);
    expect(windowControlMocks.minimize).toHaveBeenCalledTimes(1);

    fireEvent.click(closeBtn);
    expect(windowControlMocks.close).toHaveBeenCalledTimes(1);

    fireEvent.click(maximizeBtn);
    await waitFor(() => {
      expect(windowControlMocks.toggleMaximize).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "还原窗口" })).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: "还原窗口" }).querySelector('[data-window-icon="restore"]')
    ).toBeInTheDocument();

    resizeListener?.(false);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "最大化窗口" })).toBeInTheDocument();
    });
  });
});

function createProviderFixture(
  overrides: Partial<ProviderSummary> & Pick<ProviderSummary, "id" | "cli_key" | "name">
): ProviderSummary {
  return {
    provider_uuid: `00000000-0000-4000-8000-${String(overrides.id).padStart(12, "0")}`,
    base_urls: ["https://example.test/v1"],
    base_url_mode: "order",
    claude_models: {},
    enabled: true,
    priority: 0,
    cost_multiplier: 1,
    limit_5h_usd: null,
    limit_daily_usd: null,
    daily_reset_mode: "fixed",
    daily_reset_time: "00:00:00",
    limit_weekly_usd: null,
    limit_monthly_usd: null,
    limit_total_usd: null,
    tags: [],
    note: "",
    created_at: 0,
    updated_at: 0,
    auth_mode: "api_key",
    oauth_provider_type: null,
    oauth_email: null,
    oauth_expires_at: null,
    oauth_last_error: null,
    source_provider_id: null,
    bridge_type: null,
    availability_test_model: null,
    availability_probe_enabled: false,
    availability_probe_interval_minutes: 10,
    custom_headers: [],
    proxy_mode: "follow_default",
    proxy_preset_uuid: null,
    upstream_http_protocol: "auto",
    upstream_request_compression: "none",
    api_key_configured: true,
    newapi_account_user_id: null,
    newapi_account_access_token_configured: false,
    model_mapping: { default_model: null, exact: {} },
    stream_idle_timeout_seconds: null,
    extension_values: [],
    upstream_retry_policy_override: null,
    model_routing_policy_override: null,
    oauth_min_remaining_percent: null,
    oauth_use_credits: false,
    ...overrides,
  };
}

function createAccountUsageResult(
  overrides: Partial<ProviderAccountUsageResult> = {}
): ProviderAccountUsageResult {
  return {
    adapter_kind: "newapi",
    status: "available",
    freshness: "fresh",
    plan_name: null,
    balance: 12.4,
    plan_remaining: null,
    used: null,
    total: null,
    unit: "USD",
    unit_note: null,
    daily_used: null,
    daily_total: null,
    weekly_used: null,
    weekly_total: null,
    monthly_used: null,
    monthly_total: null,
    expires_at: null,
    last_fetched_at: 1_764_000_000,
    message: null,
    ...overrides,
  };
}

function createOAuthLimitsFixture(
  overrides: Partial<OAuthLimitsResult> = {}
): OAuthLimitsResult {
  return {
    limit_short_label: "5h",
    limit_5h_text: "82% remaining",
    limit_weekly_text: "64% remaining",
    limit_5h_remaining_percent: 82,
    limit_weekly_remaining_percent: 64,
    limit_5h_reset_at: null,
    limit_weekly_reset_at: null,
    limit_5h_duration_seconds: null,
    limit_weekly_duration_seconds: null,
    reset_credit_available_count: null,
    credits: null,
    usage_limit_reached: false,
    hard_unavailable: false,
    quota_recheck_at: null,
    checked_at: 1_764_000_000,
    quota_estimates: { short: null, weekly: null },
    ...overrides,
  };
}

describe("ui/TitleBar active provider chip", () => {
  beforeEach(() => {
    platformMocks.isWindows = false;
    platformMocks.isMac = false;
  });

  afterEach(() => {
    tauriInvoke.mockImplementation(async () => null);
  });

  it("hides the chip cleanly when no providers are enabled across Claude, Codex, and Gemini", async () => {
    tauriInvoke.mockImplementation(async (command) => {
      if (command === "providers_list") return [];
      if (command === "providers_preferred_overview_get") {
        return {
          primaryCliKey: null,
          entries: [
            {
              cliKey: "claude",
              routeName: "默认",
              state: "none",
              providerId: null,
              providerName: null,
              limitedReason: null,
            },
            {
              cliKey: "codex",
              routeName: "默认",
              state: "none",
              providerId: null,
              providerName: null,
              limitedReason: null,
            },
            {
              cliKey: "gemini",
              routeName: "默认",
              state: "none",
              providerId: null,
              providerName: null,
              limitedReason: null,
            },
          ],
        };
      }
      return null;
    });

    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <TitleBar
          activeProviderSlot={<TitleBarActiveProviderChip onNavigateProvider={vi.fn()} />}
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(tauriInvoke).toHaveBeenCalledWith("providers_preferred_overview_get");
    });
    expect(screen.queryByTestId("titlebar-active-provider")).not.toBeInTheDocument();
    expect(tauriInvoke).not.toHaveBeenCalledWith("provider_account_usage_fetch", expect.anything());
  });

  it("renders backend preferred overview, reads local caches only, and opens popover navigation", async () => {
    const claudeApi = createProviderFixture({ id: 101, cli_key: "claude", name: "Claude Relay" });
    const codexOAuth = createProviderFixture({
      id: 202,
      cli_key: "codex",
      name: "Codex Team",
      auth_mode: "oauth",
    });
    const geminiApi = createProviderFixture({ id: 303, cli_key: "gemini", name: "Gemini Main" });

    tauriInvoke.mockImplementation(async (command, payload) => {
      if (command === "providers_list") {
        const cliKey = payload?.cliKey;
        if (cliKey === "claude") return [claudeApi];
        if (cliKey === "codex") return [codexOAuth];
        if (cliKey === "gemini") return [geminiApi];
        return [];
      }
      if (command === "providers_preferred_overview_get") {
        return {
          primaryCliKey: "codex",
          entries: [
            {
              cliKey: "claude",
              routeName: "高速路由",
              state: "preferred",
              providerId: 101,
              providerName: "Claude Relay",
              limitedReason: null,
            },
            {
              cliKey: "codex",
              routeName: "默认",
              state: "active",
              providerId: 202,
              providerName: "Codex Team",
              limitedReason: null,
            },
            {
              cliKey: "gemini",
              routeName: "默认",
              state: "all_limited",
              providerId: null,
              providerName: null,
              limitedReason: "熔断中",
            },
          ],
        };
      }
      if (command === "provider_oauth_get_cached_limits") {
        return createOAuthLimitsFixture({ limit_5h_remaining_percent: 82 });
      }
      return null;
    });

    const onNavigateProvider = vi.fn();
    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <TitleBar
          activeProviderSlot={
            <TitleBarActiveProviderChip onNavigateProvider={onNavigateProvider} />
          }
        />
      </QueryClientProvider>
    );

    const chipContainer = await screen.findByTestId("titlebar-active-provider");
    expect(await within(chipContainer).findByText("Codex Team")).toBeInTheDocument();
    expect(within(chipContainer).getByText("Codex")).toBeInTheDocument();
    expect(await within(chipContainer).findByText("5h 82%")).toBeInTheDocument();

    // Update API key balance cache externally; chip popover must pick it up without remote fetch.
    act(() => {
      client.setQueryData<ProviderAccountUsageResult>(
        providerAccountUsageKeys.detail(101),
        createAccountUsageResult({ balance: 12.4, unit: "USD" })
      );
    });

    fireEvent.click(within(chipContainer).getByRole("button"));
    const popoverGroup = await screen.findByRole("group", { name: "当前首选供应商概览" });
    expect(within(popoverGroup).getByText("Claude Relay")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("高速路由")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("$12.40")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("首选")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("Codex Team")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("5h 82%")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("活跃")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("全部受限")).toBeInTheDocument();
    expect(within(popoverGroup).getByText("全部受限 · 熔断中")).toBeInTheDocument();

    fireEvent.click(within(popoverGroup).getByRole("button", { name: /Claude/ }));
    expect(onNavigateProvider).toHaveBeenCalledWith("claude", 101);
    expect(screen.queryByRole("group", { name: "当前首选供应商概览" })).not.toBeInTheDocument();

    // Strictly zero proactive remote fetches for unconfigured API key providers or OAuth limits.
    expect(tauriInvoke).not.toHaveBeenCalledWith(
      "provider_account_usage_fetch",
      expect.anything()
    );
    expect(tauriInvoke).not.toHaveBeenCalledWith(
      "provider_oauth_fetch_limits",
      expect.anything()
    );
  });

  it("auto-refreshes configured preferred API key balance while visible, pauses when hidden, and clears stale balance on error", async () => {
    const codexApi = createProviderFixture({
      id: 404,
      cli_key: "codex",
      name: "Codex Relay",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: {
            adapterKind: "newapi",
            timedRefreshEnabled: true,
            refreshIntervalSeconds: 60,
          },
          updatedAt: 1,
        },
      ],
    });
    const claudeAccountMissingCreds = createProviderFixture({
      id: 505,
      cli_key: "claude",
      name: "Claude Account Incomplete",
      newapi_account_user_id: null,
      newapi_account_access_token_configured: false,
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: {
            adapterKind: "newapi",
            newApiQueryMode: "account",
            timedRefreshEnabled: true,
            refreshIntervalSeconds: 60,
          },
          updatedAt: 1,
        },
      ],
    });

    let accountFetchCount = 0;
    let nextUsageResponse: ProviderAccountUsageResult | Error = createAccountUsageResult({
      balance: 25.5,
      unit: "USD",
    });

    tauriInvoke.mockImplementation(async (command, payload) => {
      if (command === "providers_list") {
        const cliKey = payload?.cliKey;
        if (cliKey === "codex") return [codexApi];
        if (cliKey === "claude") return [claudeAccountMissingCreds];
        return [];
      }
      if (command === "providers_preferred_overview_get") {
        return {
          primaryCliKey: "codex",
          entries: [
            {
              cliKey: "claude",
              routeName: "默认",
              state: "preferred",
              providerId: 505,
              providerName: "Claude Account Incomplete",
              limitedReason: null,
            },
            {
              cliKey: "codex",
              routeName: "默认",
              state: "preferred",
              providerId: 404,
              providerName: "Codex Relay",
              limitedReason: null,
            },
            {
              cliKey: "gemini",
              routeName: "默认",
              state: "none",
              providerId: null,
              providerName: null,
              limitedReason: null,
            },
          ],
        };
      }
      if (command === "provider_account_usage_fetch") {
        accountFetchCount += 1;
        if (nextUsageResponse instanceof Error) {
          throw nextUsageResponse;
        }
        return nextUsageResponse;
      }
      return null;
    });

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const client = createTestQueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <TitleBar
          activeProviderSlot={<TitleBarActiveProviderChip onNavigateProvider={vi.fn()} />}
        />
      </QueryClientProvider>
    );

    try {
      const chipContainer = await screen.findByTestId("titlebar-active-provider");
      expect(await within(chipContainer).findByText("$25.50")).toBeInTheDocument();
      expect(tauriInvoke).toHaveBeenCalledWith("provider_account_usage_fetch", {
        providerId: 404,
        force: false,
      });
      // Missing NewAPI account credentials must not issue any fetch.
      expect(tauriInvoke).not.toHaveBeenCalledWith("provider_account_usage_fetch", {
        providerId: 505,
        force: false,
      });

      const query = client.getQueryCache().find({ queryKey: providerAccountUsageKeys.detail(404) });
      expect((query?.options as { refetchInterval?: unknown }).refetchInterval).toBe(5_000);

      // Hide window: heartbeat pauses cleanly.
      const countBeforeHide = accountFetchCount;
      await act(async () => {
        visibility.mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect((query?.options as { enabled?: unknown }).enabled).toBe(false);
      expect((query?.options as { refetchInterval?: unknown }).refetchInterval).toBe(false);
      expect(accountFetchCount).toBe(countBeforeHide);

      // Restore visibility with a newer balance -> ordinary cached read (force: false).
      nextUsageResponse = createAccountUsageResult({ balance: 18.75, unit: "USD" });
      await act(async () => {
        visibility.mockReturnValue("visible");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(await within(chipContainer).findByText("$18.75")).toBeInTheDocument();
      expect(accountFetchCount).toBe(countBeforeHide + 1);

      // Failed refresh clears the stale balance instead of leaving $18.75 visible.
      nextUsageResponse = new Error("query failed");
      await act(async () => {
        visibility.mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await act(async () => {
        visibility.mockReturnValue("visible");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => {
        expect(within(chipContainer).queryByText("$18.75")).not.toBeInTheDocument();
      });
    } finally {
      view.unmount();
      visibility.mockRestore();
    }
  });
});
