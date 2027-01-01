import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tauriOpenUrl } from "../../../test/mocks/tauri";
import { EMPTY_OAUTH_LIMITS_FIXTURE } from "../../../test/fixtures/oauthLimits";
import { SortableProviderCard, type SortableProviderCardProps } from "../SortableProviderCard";
import {
  providerAccountUsageFetch,
  providerOAuthFetchLimits,
  providerOAuthGetCachedLimits,
  providerOAuthResetCodexQuota,
  type ProviderSummary,
} from "../../../services/providers/providers";
import { gatewayCircuitResetProvider } from "../../../services/gateway/gateway";
import { createTestQueryClient, createQueryWrapper } from "../../../test/utils/reactQuery";

const sortablePointerDownMock = vi.hoisted(() => vi.fn());

vi.mock("../../../services/consoleLog", () => ({ logToConsole: vi.fn() }));
vi.mock("../../../services/providers/providers", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providers")>(
    "../../../services/providers/providers"
  );
  return {
    ...actual,
    providerOAuthGetCachedLimits: vi.fn().mockResolvedValue(null),
    providerAccountUsageFetch: vi.fn(),
    providerOAuthFetchLimits: vi.fn(),
    providerOAuthResetCodexQuota: vi.fn(),
  };
});

vi.mock("../../../services/gateway/gateway", async () => {
  const actual = await vi.importActual<typeof import("../../../services/gateway/gateway")>(
    "../../../services/gateway/gateway"
  );
  return { ...actual, gatewayCircuitResetProvider: vi.fn() };
});

vi.mock("@dnd-kit/sortable", () => ({
  useSortable: () => ({
    attributes: {},
    listeners: { onPointerDown: sortablePointerDownMock },
    setNodeRef: () => {},
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}));

vi.mock("@dnd-kit/utilities", () => ({
  CSS: { Transform: { toString: () => null } },
}));

function makeProvider(partial: Partial<ProviderSummary> = {}): ProviderSummary {
  return {
    id: 1,
    provider_uuid: partial.provider_uuid ?? "11111111-1111-4111-8111-111111111111",
    cli_key: "claude",
    name: "Test Provider",
    base_urls: ["https://example.com/v1"],
    base_url_mode: "order",
    claude_models: {},
    enabled: true,
    priority: 0,
    cost_multiplier: 1.0,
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
    availability_probe_enabled: partial.availability_probe_enabled ?? false,
    custom_headers: partial.custom_headers ?? [],
    proxy_mode: partial.proxy_mode ?? "follow_default",
    proxy_preset_uuid: partial.proxy_preset_uuid ?? null,
    upstream_http_protocol: partial.upstream_http_protocol ?? "auto",
    upstream_request_compression: partial.upstream_request_compression ?? "none",
    availability_probe_interval_minutes: partial.availability_probe_interval_minutes ?? 10,
    api_key_configured: partial.api_key_configured ?? false,
    ...partial,
    newapi_account_user_id: partial.newapi_account_user_id ?? null,
    newapi_account_access_token_configured: partial.newapi_account_access_token_configured ?? false,
    model_mapping: partial.model_mapping ?? { default_model: null, exact: {} },
    stream_idle_timeout_seconds: partial.stream_idle_timeout_seconds ?? null,
    extension_values: partial.extension_values ?? [],
    upstream_retry_policy_override: partial.upstream_retry_policy_override ?? null,
    model_routing_policy_override: partial.model_routing_policy_override ?? null,
    oauth_min_remaining_percent: partial.oauth_min_remaining_percent ?? null,
    oauth_use_credits: partial.oauth_use_credits ?? false,
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function renderCard(
  partialProvider: Partial<ProviderSummary> = {},
  extraProps: Partial<SortableProviderCardProps> = {}
) {
  const provider = makeProvider(partialProvider);
  const defaultProps: SortableProviderCardProps = {
    provider,
    circuit: null,
    circuitResetting: false,
    onToggleEnabled: vi.fn(),
    onResetCircuit: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    ...extraProps,
  };
  const queryClient = createTestQueryClient();
  return render(<SortableProviderCard {...defaultProps} />, {
    wrapper: createQueryWrapper(queryClient),
  });
}

describe("pages/providers/SortableProviderCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(providerOAuthGetCachedLimits).mockResolvedValue(null);
  });

  it("binds sortable listeners to the provider name drag handle", () => {
    renderCard();

    const dragHandle = screen.getByRole("button", {
      name: "拖拽调整 Test Provider 顺序",
    });
    expect(dragHandle).toHaveAttribute("title", "拖拽排序");

    fireEvent.pointerDown(dragHandle);

    expect(sortablePointerDownMock).toHaveBeenCalledTimes(1);
  });

  it("renders the availability timeline as the final full-width card section", () => {
    const startAt = Date.UTC(2026, 7, 2, 8);
    renderCard(
      {},
      {
        availability: {
          provider_id: 1,
          hours: 6,
          bucket_count: 36,
          bucket_minutes: 10,
          success_count: 0,
          failure_count: 0,
          buckets: Array.from({ length: 36 }, (_, index) => ({
            start_at_ms: startAt + index * 600_000,
            end_at_ms: startAt + (index + 1) * 600_000,
            success_count: 0,
            failure_count: 0,
            state: "no_data" as const,
          })),
        },
      }
    );

    const section = screen.getByLabelText("Test Provider 过去 6 小时可用性");
    expect(screen.getAllByRole("img")).toHaveLength(36);
    expect(section.parentElement?.lastElementChild).toBe(section);
    expect(section).toHaveClass("w-full", "sm:basis-full");
  });

  it("auto-fetches configured account usage without resetting gateway circuit", async () => {
    vi.mocked(providerAccountUsageFetch).mockResolvedValueOnce({
      adapter_kind: "sub2api",
      status: "available",
      freshness: "fresh",
      plan_name: "Pro",
      balance: 12.5,
      plan_remaining: null,
      used: null,
      total: null,
      unit: "USD",
      unit_note: null,
      daily_used: 1,
      daily_total: 10,
      weekly_used: null,
      weekly_total: null,
      monthly_used: null,
      monthly_total: null,
      expires_at: null,
      last_fetched_at: 1_700_000_000,
      message: null,
    });

    renderCard({
      id: 9,
      auth_mode: "api_key",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "sub2api" },
          updatedAt: 1,
        },
      ],
    });

    await waitFor(() => expect(providerAccountUsageFetch).toHaveBeenCalledWith(9, false));
    expect(await screen.findByText(/账户: 可用 · Pro · 余额 12.5 USD/)).toBeInTheDocument();
    expect(screen.getByText("日 1.00/10.0 USD")).toBeInTheDocument();
    expect(gatewayCircuitResetProvider).not.toHaveBeenCalled();
    expect(providerOAuthFetchLimits).not.toHaveBeenCalled();
  });

  it("keeps manual refresh loading and error presentation on the account query lifecycle", async () => {
    const manualRefresh = deferred<Awaited<ReturnType<typeof providerAccountUsageFetch>>>();
    const usage = {
      adapter_kind: "newapi" as const,
      status: "available" as const,
      freshness: "fresh" as const,
      plan_name: null,
      balance: 1,
      plan_remaining: null,
      used: 2,
      total: 3,
      unit: "USD",
      unit_note: null,
      daily_used: null,
      daily_total: null,
      weekly_used: null,
      weekly_total: null,
      monthly_used: null,
      monthly_total: null,
      expires_at: null,
      last_fetched_at: 1_700_000_000,
      message: null,
    };
    vi.mocked(providerAccountUsageFetch)
      .mockResolvedValueOnce(usage)
      .mockImplementationOnce(() => manualRefresh.promise);

    renderCard({
      id: 14,
      auth_mode: "api_key",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "newapi" },
          updatedAt: 1,
        },
      ],
    });

    const refreshButton = await screen.findByRole("button", {
      name: /刷新账户用量，账户: 可用 · 余额 1.00 USD/,
    });
    fireEvent.click(refreshButton);

    await waitFor(() => {
      expect(providerAccountUsageFetch).toHaveBeenCalledTimes(2);
      expect(refreshButton).toBeDisabled();
      expect(refreshButton).toHaveAccessibleName(
        "刷新账户用量，正在刷新，账户: 可用 · 余额 1.00 USD，已用 2.00/3.00 USD"
      );
      expect(refreshButton).toHaveTextContent("账户: 可用 · 余额 1.00 USD");
      expect(refreshButton).toHaveTextContent("已用 2.00/3.00 USD");
    });

    manualRefresh.resolve({ ...usage, balance: 8 });
    await waitFor(() => {
      expect(refreshButton).toBeEnabled();
      expect(refreshButton).toHaveAccessibleName(/刷新账户用量，账户: 可用 · 余额 8.00 USD/);
    });

    vi.mocked(providerAccountUsageFetch).mockRejectedValueOnce(new Error("manual refresh failed"));
    fireEvent.click(refreshButton);
    await waitFor(() => {
      expect(refreshButton).toBeEnabled();
      expect(refreshButton).toHaveTextContent("manual refresh failed");
    });
  });

  it("renders subscription account usage as a summary with daily weekly and monthly chips", async () => {
    vi.mocked(providerAccountUsageFetch).mockResolvedValueOnce({
      adapter_kind: "sub2api",
      status: "available",
      freshness: "fresh",
      plan_name: "CodeX Air 订阅",
      balance: 130,
      plan_remaining: null,
      used: null,
      total: null,
      unit: "USD",
      unit_note: null,
      daily_used: 170,
      daily_total: 300,
      weekly_used: 20,
      weekly_total: 70,
      monthly_used: 771,
      monthly_total: 0,
      expires_at: null,
      last_fetched_at: 1_700_000_000,
      message: null,
    });

    renderCard({
      id: 10,
      auth_mode: "api_key",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "sub2api" },
          updatedAt: 1,
        },
      ],
    });

    expect(
      await screen.findByText("账户: 可用 · CodeX Air 订阅 · 余额 130 USD")
    ).toBeInTheDocument();
    expect(screen.getByText("日 170/300 USD")).toBeInTheDocument();
    expect(screen.getByText("周 20.0/70.0 USD")).toBeInTheDocument();
    expect(screen.getByText("月已用 771 USD")).toBeInTheDocument();
    expect(screen.queryByText(/月 771 USD\/0/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /刷新账户用量，账户: 可用 · CodeX Air 订阅 · 余额 130 USD/,
      })
    ).toHaveAttribute(
      "title",
      "账户: 可用 · CodeX Air 订阅 · 余额 130 USD\n日 170/300 USD\n周 20.0/70.0 USD\n月已用 771 USD"
    );
  });

  it("renders mixed package and balance account usage without flattening plan allowance", async () => {
    vi.mocked(providerAccountUsageFetch).mockResolvedValueOnce({
      adapter_kind: "sub2api",
      status: "available",
      freshness: "fresh",
      plan_name: "Super Ultra",
      balance: 0,
      plan_remaining: 42,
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
      last_fetched_at: 1_700_000_000,
      message: null,
    });

    renderCard({
      id: 12,
      auth_mode: "api_key",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "sub2api" },
          updatedAt: 1,
        },
      ],
    });

    expect(
      await screen.findByText("账户: 可用 · Super Ultra · 套餐剩余 42.0 USD · 余额 0.00 USD")
    ).toBeInTheDocument();
    expect(screen.queryByText(/账户: 可用 · Super Ultra · 余额 42.0 USD/)).not.toBeInTheDocument();
  });

  it("renders zero balance status as no available quota", async () => {
    vi.mocked(providerAccountUsageFetch).mockResolvedValueOnce({
      adapter_kind: "sub2api",
      status: "zero_balance",
      freshness: "fresh",
      plan_name: null,
      balance: 0,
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
      last_fetched_at: 1_700_000_000,
      message: null,
    });

    renderCard({
      id: 13,
      auth_mode: "api_key",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "sub2api" },
          updatedAt: 1,
        },
      ],
    });

    expect(await screen.findByText("账户: 无可用额度 · 余额 0.00 USD")).toBeInTheDocument();
    expect(screen.queryByText(/账户: 余额 0/)).not.toBeInTheDocument();
  });

  it("renders balance-only account usage without a subscription label", async () => {
    vi.mocked(providerAccountUsageFetch).mockResolvedValueOnce({
      adapter_kind: "newapi",
      status: "available",
      freshness: "fresh",
      plan_name: null,
      balance: 1,
      plan_remaining: null,
      used: 2,
      total: 3,
      unit: "USD",
      unit_note: null,
      daily_used: null,
      daily_total: null,
      weekly_used: null,
      weekly_total: null,
      monthly_used: null,
      monthly_total: null,
      expires_at: null,
      last_fetched_at: 1_700_000_000,
      message: null,
    });

    renderCard({
      id: 11,
      auth_mode: "api_key",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "newapi" },
          updatedAt: 1,
        },
      ],
    });

    expect(await screen.findByText("账户: 可用 · 余额 1.00 USD")).toBeInTheDocument();
    expect(screen.getByText("已用 2.00/3.00 USD")).toBeInTheDocument();
  });

  it("labels NewAPI account consumption as historical usage", async () => {
    vi.mocked(providerAccountUsageFetch).mockResolvedValueOnce({
      adapter_kind: "newapi",
      status: "available",
      freshness: "fresh",
      plan_name: null,
      balance: 5,
      plan_remaining: null,
      used: 1.25,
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
      last_fetched_at: 1_700_000_000,
      message: null,
    });

    renderCard({
      id: 15,
      auth_mode: "api_key",
      newapi_account_user_id: "42",
      newapi_account_access_token_configured: true,
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "newapi", newApiQueryMode: "account" },
          updatedAt: 1,
        },
      ],
    });

    expect(await screen.findByText("账户: 可用 · 余额 5.00 USD")).toBeInTheDocument();
    expect(screen.getByText("历史已用 1.25 USD")).toBeInTheDocument();
  });

  it("shows missing NewAPI account credentials without starting the query", () => {
    renderCard({
      id: 16,
      auth_mode: "api_key",
      newapi_account_user_id: "42",
      newapi_account_access_token_configured: false,
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "newapi", newApiQueryMode: "account" },
          updatedAt: 1,
        },
      ],
    });

    expect(screen.getByText("账户: 需配置账户凭据")).toBeInTheDocument();
    expect(providerAccountUsageFetch).not.toHaveBeenCalled();
  });

  it("renders the exact unlimited model-token status without amount chips", async () => {
    vi.mocked(providerAccountUsageFetch).mockResolvedValueOnce({
      adapter_kind: "newapi",
      status: "available",
      freshness: "fresh",
      plan_name: null,
      balance: null,
      plan_remaining: null,
      used: null,
      total: null,
      unit: null,
      unit_note: null,
      daily_used: null,
      daily_total: null,
      weekly_used: null,
      weekly_total: null,
      monthly_used: null,
      monthly_total: null,
      expires_at: null,
      last_fetched_at: 1_700_000_000,
      message: "模型令牌无限额度",
    });

    renderCard({
      id: 17,
      auth_mode: "api_key",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "newapi", newApiQueryMode: "billing" },
          updatedAt: 1,
        },
      ],
    });

    expect(await screen.findByText("账户: 可用 · 模型令牌无限额度")).toBeInTheDocument();
    expect(screen.queryByText(/已用/)).not.toBeInTheDocument();
  });

  it("does not render account usage for unsupported provider config", () => {
    renderCard({
      auth_mode: "oauth",
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: { adapterKind: "newapi" },
          updatedAt: 1,
        },
      ],
    });

    expect(screen.queryByText(/账户:/)).not.toBeInTheDocument();
  });

  it("renders OAuth badge with email", () => {
    renderCard({
      auth_mode: "oauth",
      oauth_email: "user@example.com",
    });

    // OAuth badge is a button; email is rendered in a separate span
    expect(screen.getByText("OAuth")).toBeInTheDocument();
    expect(screen.getByText("user@example.com")).toBeInTheDocument();
  });

  it("renders OAuth badge with error styling", () => {
    renderCard({
      auth_mode: "oauth",
      oauth_last_error: "Token expired",
    });

    const badge = screen.getByText("OAuth");
    expect(badge).toBeInTheDocument();
    expect(badge.getAttribute("title")).toContain("OAuth 错误: Token expired");
  });

  it("renders OAuth badge without email", () => {
    renderCard({
      auth_mode: "oauth",
      oauth_email: null,
    });

    const badge = screen.getByText("OAuth");
    expect(badge.getAttribute("title")).toContain("OAuth 已连接");
  });

  it("renders OAuth button that triggers limits fetch", () => {
    renderCard({
      auth_mode: "oauth",
    });

    // OAuth button renders with "OAuth" text and acts as the fetch trigger
    const oauthButton = screen.getByText("OAuth");
    expect(oauthButton).toBeInTheDocument();
    expect(oauthButton.tagName).toBe("BUTTON");
  });

  it("reads limits locally on mount and calls upstream on an OAuth click", async () => {
    vi.mocked(providerOAuthFetchLimits).mockResolvedValue({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: null,
      limit_5h_text: "auto",
      limit_weekly_text: "200",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: null,
    });

    renderCard({
      auth_mode: "oauth",
    });

    await waitFor(() => expect(providerOAuthGetCachedLimits).toHaveBeenCalled());
    expect(providerOAuthFetchLimits).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "OAuth" }));

    await waitFor(() => expect(screen.getByText("5h: auto")).toBeInTheDocument());
    expect(providerOAuthFetchLimits).toHaveBeenCalledTimes(1);
  });

  it.each(["estimated", "partial", "sampling"] as const)(
    "shows the Codex routing policy and handles %s window estimates",
    async (status) => {
      vi.mocked(providerOAuthGetCachedLimits).mockResolvedValueOnce({
        ...EMPTY_OAUTH_LIMITS_FIXTURE,
        limit_5h_text: "75%",
        limit_weekly_text: "90%",
        credits: { has_credits: true, unlimited: false, balance: "4.25" },
        quota_estimates: {
          short: {
            status,
            used_percent: 30,
            remaining_percent: 70,
            window_end: 1_800_000_000,
            sample_count: 8,
            unpriced_count: status === "partial" ? 2 : 0,
          },
          weekly: null,
        },
      });
      renderCard({
        cli_key: "codex",
        auth_mode: "oauth",
        oauth_min_remaining_percent: 15,
        oauth_use_credits: true,
      });

      expect(screen.getByText("阈值 <15%")).toBeInTheDocument();
      expect(screen.getByText("Credits")).toHaveAttribute(
        "title",
        "套餐耗尽且存在可用 Credits 时允许继续路由"
      );
      expect(await screen.findByText("Credits: 4.25")).toBeInTheDocument();
      expect(screen.getByText("5h: 75%")).toBeInTheDocument();
      expect(screen.getByText("周: 90%")).toBeInTheDocument();

      if (status === "sampling") {
        expect(screen.queryByText(/预估 ~/)).not.toBeInTheDocument();
        return;
      }
      const estimate = screen.getByText("预估 ~70%");
      expect(estimate).toHaveAttribute("title", expect.stringContaining("采样 8 次"));
      expect(estimate).toHaveAttribute("title", expect.stringContaining("不参与路由判定"));
      if (status === "partial") {
        expect(estimate).toHaveAttribute("title", expect.stringContaining("含未定价请求（2 次）"));
      }
    }
  );

  it("renders provider-specific short-window labels for Gemini OAuth limits", async () => {
    vi.mocked(providerOAuthFetchLimits).mockResolvedValue({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: "短窗",
      limit_5h_text: "88",
      limit_weekly_text: "300",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: null,
    });

    renderCard({
      id: 77,
      cli_key: "gemini",
      auth_mode: "oauth",
    });

    fireEvent.click(screen.getByText("OAuth"));

    await waitFor(() => expect(screen.getByText("短窗: 88")).toBeInTheDocument());
  });

  it("forces Gemini OAuth limits to render with a generic short-window label", async () => {
    vi.mocked(providerOAuthFetchLimits).mockResolvedValue({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: "1h",
      limit_5h_text: "88",
      limit_weekly_text: "300",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: null,
    });

    renderCard({
      id: 78,
      cli_key: "gemini",
      auth_mode: "oauth",
    });

    fireEvent.click(screen.getByText("OAuth"));

    await waitFor(() => expect(screen.getByText("短窗: 88")).toBeInTheDocument());
  });

  it("handles null result from fetchLimits", async () => {
    vi.mocked(providerOAuthFetchLimits).mockResolvedValue(null);

    renderCard({
      auth_mode: "oauth",
    });

    fireEvent.click(screen.getByText("OAuth"));

    await waitFor(() => expect(vi.mocked(providerOAuthFetchLimits)).toHaveBeenCalled());
    // A missing result has no quota display.
    expect(screen.queryByText(/5h:/)).not.toBeInTheDocument();
  });

  it("renders Codex OAuth reset count and confirms before resetting", async () => {
    vi.mocked(providerOAuthGetCachedLimits).mockResolvedValue({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: "5h",
      limit_5h_text: "0%",
      limit_weekly_text: "50%",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: 3,
    });
    vi.mocked(providerOAuthResetCodexQuota).mockResolvedValue({
      success: true,
      code: "ok",
      windows_reset: 2,
      refreshed_limits: {
        ...EMPTY_OAUTH_LIMITS_FIXTURE,
        limit_short_label: "5h",
        limit_5h_text: "100%",
        limit_weekly_text: "100%",
        limit_5h_reset_at: null,
        limit_weekly_reset_at: null,
        reset_credit_available_count: 2,
      },
      refresh_error: null,
    });

    renderCard({
      id: 88,
      cli_key: "codex",
      auth_mode: "oauth",
      oauth_email: "codex@example.com",
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "可重置次数: 3(点击重置)" })).toBeInTheDocument()
    );
    expect(providerOAuthResetCodexQuota).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "可重置次数: 3(点击重置)" }));

    expect(screen.getByText("使用 1 次 Codex 重置次数刷新该账号额度？")).toBeInTheDocument();
    expect(providerOAuthResetCodexQuota).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "确认重置" }));

    await waitFor(() => expect(providerOAuthResetCodexQuota).toHaveBeenCalledWith(88));
    await waitFor(() => expect(screen.getByText("5h: 100%")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "可重置次数: 2(点击重置)" })).toBeInTheDocument();
  });

  it("does not render reset action for non-Codex OAuth providers", async () => {
    vi.mocked(providerOAuthGetCachedLimits).mockResolvedValue({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: "短窗",
      limit_5h_text: "88",
      limit_weekly_text: "300",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: 3,
    });

    renderCard({
      id: 89,
      cli_key: "gemini",
      auth_mode: "oauth",
    });

    await waitFor(() => expect(screen.getByText("短窗: 88")).toBeInTheDocument());
    expect(screen.queryByText(/可重置次数/)).not.toBeInTheDocument();
  });

  it("handles fetchLimits error", async () => {
    vi.mocked(providerOAuthFetchLimits).mockRejectedValue(new Error("fetch error"));

    renderCard({
      auth_mode: "oauth",
    });

    fireEvent.click(screen.getByText("OAuth"));

    await waitFor(() => expect(vi.mocked(providerOAuthFetchLimits)).toHaveBeenCalled());
    // React Query absorbs the error; no toast is shown
    expect(screen.queryByText(/5h:/)).not.toBeInTheDocument();
  });

  it("renders note when present", () => {
    renderCard({ note: "My custom note" });

    const note = screen.getByTitle("My custom note");
    expect(note).toBeInTheDocument();
    expect(note).toHaveTextContent("My custom note");
  });

  it("renders http links in note as clickable anchors", () => {
    renderCard({ note: "文档 https://example.com/docs?q=1, 备用说明" });

    const link = screen.getByRole("link", { name: "https://example.com/docs?q=1" });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute("href", "https://example.com/docs?q=1");
  });

  it("opens http links in note through the desktop opener", async () => {
    vi.mocked(tauriOpenUrl).mockResolvedValue(undefined as never);

    renderCard({ note: "文档 https://example.com/docs?q=1, 备用说明" });

    fireEvent.click(screen.getByRole("link", { name: "https://example.com/docs?q=1" }));

    await waitFor(() => {
      expect(tauriOpenUrl).toHaveBeenCalledWith("https://example.com/docs?q=1");
    });
  });

  it("falls back to window.open when the desktop opener fails", async () => {
    vi.mocked(tauriOpenUrl).mockRejectedValue(new Error("blocked"));
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);

    renderCard({ note: "文档 https://example.com/docs?q=1, 备用说明" });

    fireEvent.click(screen.getByRole("link", { name: "https://example.com/docs?q=1" }));

    await waitFor(() => {
      expect(windowOpen).toHaveBeenCalledWith(
        "https://example.com/docs?q=1",
        "_blank",
        "noopener,noreferrer"
      );
    });
  });

  it("ignores window.open errors after the desktop opener fails", async () => {
    vi.mocked(tauriOpenUrl).mockRejectedValue(new Error("blocked"));
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => {
      throw new Error("popup blocked");
    });

    renderCard({ note: "文档 https://example.com/docs?q=1, 备用说明" });

    fireEvent.click(screen.getByRole("link", { name: "https://example.com/docs?q=1" }));

    await waitFor(() => {
      expect(windowOpen).toHaveBeenCalledWith(
        "https://example.com/docs?q=1",
        "_blank",
        "noopener,noreferrer"
      );
    });
  });

  it("renders limit chips", () => {
    renderCard({
      limit_5h_usd: 10,
      limit_daily_usd: 100,
      daily_reset_mode: "rolling",
      limit_weekly_usd: 500,
      limit_monthly_usd: 2000,
      limit_total_usd: 10000,
    });

    expect(screen.getByText("限额")).toBeInTheDocument();
  });

  it("renders Claude models badge", () => {
    renderCard({
      cli_key: "claude",
      claude_models: {
        main_model: " claude-3 ",
        reasoning_model: "claude-thinking",
        haiku_model: null as any,
      },
    });

    const badge = screen.getByText("模型映射 2/5");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveAttribute(
      "title",
      "已配置 Claude 模型映射（2/5）\n主模型: claude-3\n推理模型(Thinking): claude-thinking"
    );
  });

  it("renders tags at the end of the second row", () => {
    renderCard({ tags: ["prod", "cn"] });

    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("cn")).toBeInTheDocument();
  });

  it("renders 免费 tag with emerald styling", () => {
    renderCard({ tags: ["免费"] });

    const freeTag = screen.getByText("免费");
    expect(freeTag.className).toContain("bg-emerald-100");
    expect(freeTag.className).toContain("text-emerald-700");
  });

  it("renders cx2cc source summary for a concrete codex provider", () => {
    renderCard(
      {
        bridge_type: "cx2cc",
        source_provider_id: 7,
        cost_multiplier: 1.8,
      },
      {
        sourceProviderName: "Lisa",
        sourceProvider: makeProvider({
          id: 7,
          cli_key: "codex",
          name: "Lisa",
          auth_mode: "oauth",
          base_urls: ["https://codex.example.com/v1"],
        }),
      }
    );

    expect(screen.getByText("CX2CC")).toBeInTheDocument();
    expect(screen.getByText("x1.80")).toBeInTheDocument();
    expect(screen.getAllByText((_, el) => el?.textContent === "来源: Lisa").length).toBeGreaterThan(
      0
    );
    expect(screen.getByText("https://codex.example.com/v1")).toBeInTheDocument();
    expect(screen.queryByText("CX2CC 转译")).not.toBeInTheDocument();
  });

  it("renders cx2cc summary for the current aio codex gateway", () => {
    renderCard({
      bridge_type: "cx2cc",
      source_provider_id: null,
      cost_multiplier: 0,
      tags: ["免费"],
    });

    expect(screen.getByText("CX2CC")).toBeInTheDocument();
    expect(screen.getByText("免费")).toBeInTheDocument();
    expect(
      screen.getAllByText((_, el) => el?.textContent === "来源: 当前 AIO 服务 Codex 网关").length
    ).toBeGreaterThan(0);
    expect(screen.getByText("跟随当前 Codex 分流")).toBeInTheDocument();
  });

  it("renders codex responses bridge badge and title", () => {
    renderCard(
      {
        cli_key: "codex",
        bridge_type: "codex_to_openai_responses",
        source_provider_id: 9,
        base_urls: [],
      },
      {
        sourceProviderName: "Gemini Responses Source",
        sourceProvider: makeProvider({
          id: 9,
          cli_key: "gemini",
          name: "Gemini Responses Source",
          base_urls: ["https://gemini.example/v1"],
        }),
      }
    );

    expect(screen.getByText("Responses")).toBeInTheDocument();
    expect(screen.getByText("Responses")).toHaveAttribute("title", "Codex → Responses");
    expect(
      screen.getAllByText((_, el) => el?.textContent === "来源: Gemini Responses Source").length
    ).toBeGreaterThan(0);
    expect(screen.getByText("https://gemini.example/v1")).toBeInTheDocument();
  });

  it("shows only one 免费 label for zero-cost cx2cc cards", () => {
    renderCard({
      bridge_type: "cx2cc",
      source_provider_id: null,
      cost_multiplier: 0,
      tags: ["免费", "bridge"],
    });

    expect(screen.getAllByText("免费")).toHaveLength(1);
    expect(screen.getByText("bridge")).toBeInTheDocument();
  });

  it("does not render a separate cx2cc free price badge", () => {
    renderCard({
      bridge_type: "cx2cc",
      source_provider_id: null,
      cost_multiplier: 0,
      tags: [],
    });

    expect(screen.queryByText("免费")).not.toBeInTheDocument();
  });

  it("renders ping mode label", () => {
    renderCard({ base_url_mode: "ping" });

    expect(screen.getByText("Ping")).toBeInTheDocument();
  });

  it("shows api key base url summary only after clicking the api key badge", () => {
    renderCard({ auth_mode: "api_key" });

    expect(screen.queryByText("https://example.com/v1")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "API Key" }));

    expect(screen.getByText("https://example.com/v1")).toBeInTheDocument();
  });

  it("hides base url mode label for oauth providers", () => {
    renderCard({ auth_mode: "oauth", base_url_mode: "ping" });

    expect(screen.queryByText("Ping")).not.toBeInTheDocument();
    expect(screen.queryByText("顺序")).not.toBeInTheDocument();
  });

  it("does not render cost multiplier label when cost multiplier is zero", () => {
    renderCard({ cost_multiplier: 0 });

    expect(screen.queryByText("免费")).not.toBeInTheDocument();
  });

  it("renders circuit breaker state", () => {
    renderCard(
      {},
      {
        circuit: {
          provider_id: 1,
          state: "OPEN",
          open_until: null,
          cooldown_until: null,
        } as any,
      }
    );

    expect(screen.getByTitle("熔断")).toBeInTheDocument();
    expect(screen.getByText("解除熔断")).toBeInTheDocument();
  });

  it("renders amber probe badge with reset control for HALF_OPEN state", () => {
    renderCard(
      {},
      {
        circuit: {
          provider_id: 1,
          state: "HALF_OPEN",
          open_until: null,
          cooldown_until: null,
        } as any,
      }
    );

    // 半开：琥珀“试探恢复中”，无倒计时；解除按钮可见（跳过试探直接恢复）。
    const badge = screen.getByText("试探恢复中");
    expect(badge.className).toContain("amber");
    expect(badge).not.toHaveTextContent(/\d{2}:\d{2}/);
    expect(screen.queryByText(/^熔断/)).not.toBeInTheDocument();
    expect(screen.getByText("解除熔断")).toBeInTheDocument();
  });

  it("does not render a circuit badge when circuit is null", () => {
    renderCard();

    expect(screen.queryByText(/^熔断/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^冷却中/)).not.toBeInTheDocument();
    expect(screen.queryByText("试探恢复中")).not.toBeInTheDocument();
    expect(screen.queryByText("解除熔断")).not.toBeInTheDocument();
  });

  it("computes unavailableUntil as max of open_until and cooldown_until", () => {
    const futureTs = Math.floor(Date.now() / 1000) + 600;
    renderCard(
      {},
      {
        circuit: {
          provider_id: 1,
          state: "OPEN",
          open_until: futureTs,
          cooldown_until: futureTs + 100,
        } as any,
      }
    );

    // The title should contain the formatted timestamp
    const badge = screen.getByTitle(/熔断至/);
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent(/^熔断/);
  });

  it("renders cooldown badge instead of 熔断 when not OPEN", () => {
    const futureTs = Math.floor(Date.now() / 1000) + 600;
    renderCard(
      {},
      {
        circuit: {
          provider_id: 1,
          state: "CLOSED",
          open_until: null,
          cooldown_until: futureTs,
        } as any,
      }
    );

    // 冷却正名：显示“冷却中”而非“熔断”，且解除按钮可见。
    const badge = screen.getByTitle(/冷却至/);
    expect(badge).toHaveTextContent(/^冷却中/);
    expect(screen.queryByText(/^熔断/)).not.toBeInTheDocument();
    expect(screen.getByText("解除熔断")).toBeInTheDocument();
  });

  it("invokes the share action for an independent provider", () => {
    const onShare = vi.fn();
    renderCard({}, { onShare });

    fireEvent.click(screen.getByRole("button", { name: "分享" }));

    expect(onShare).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });

  it("opens model management for the current provider", () => {
    const onManageModels = vi.fn();
    renderCard({ id: 17, cli_key: "codex" }, { onManageModels });

    fireEvent.click(screen.getByRole("button", { name: "模型" }));

    expect(onManageModels).toHaveBeenCalledWith(
      expect.objectContaining({ id: 17, cli_key: "codex" })
    );
  });

  it("disables sharing when the provider references another provider", () => {
    const onShare = vi.fn();
    renderCard({ source_provider_id: 7, bridge_type: "cx2cc" }, { onShare });

    const shareButton = screen.getByRole("button", { name: "分享" });
    expect(shareButton).toBeDisabled();
    expect(shareButton).toHaveAttribute("title", "该转译供应商引用了另一个供应商，无法独立分享");
    fireEvent.click(shareButton);
    expect(onShare).not.toHaveBeenCalled();
  });

  it("renders limit chips with fixed daily reset", () => {
    renderCard({
      limit_daily_usd: 50,
      daily_reset_mode: "fixed",
      daily_reset_time: "08:00:00",
    });

    expect(screen.getByText("限额")).toBeInTheDocument();
  });

  it("renders proxy metadata badge only for explicit direct or preset overrides", () => {
    const { rerender } = renderCard({ proxy_mode: "follow_default", proxy_preset_uuid: null });
    expect(screen.queryByText(/^代理:/)).not.toBeInTheDocument();

    rerender(
      <SortableProviderCard
        provider={makeProvider({ proxy_mode: "direct", proxy_preset_uuid: null })}
        circuit={null}
        circuitResetting={false}
        onResetCircuit={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getByText("代理: 直连")).toBeInTheDocument();

    rerender(
      <SortableProviderCard
        provider={makeProvider({ proxy_mode: "preset", proxy_preset_uuid: "preset-jp" })}
        proxyPreset={{
          presetUuid: "preset-jp",
          name: "日本节点",
          proxyUrl: "socks5h://127.0.0.1:7890",
          username: "",
          passwordConfigured: false,
          bypassRules: [],
          blockedSelfLoop: "代理地址指向本地 AIO 网关",
          createdAt: 1,
          updatedAt: 1,
        }}
        circuit={null}
        circuitResetting={false}
        onResetCircuit={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    const presetBadge = screen.getByText("代理: 日本节点");
    expect(presetBadge).toBeInTheDocument();
    expect(presetBadge.className).toContain("text-rose-600");
  });

  it("renders HTTP/1.1 and compression badges only for non-default direct providers", () => {
    const { rerender } = renderCard({
      upstream_http_protocol: "auto",
      upstream_request_compression: "none",
    });
    expect(screen.queryByText("HTTP/1.1")).not.toBeInTheDocument();
    expect(screen.queryByText(/^压缩:/)).not.toBeInTheDocument();

    rerender(
      <SortableProviderCard
        provider={makeProvider({
          upstream_http_protocol: "http1_only",
          upstream_request_compression: "zstd",
        })}
        circuit={null}
        circuitResetting={false}
        onResetCircuit={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getByText("HTTP/1.1")).toBeInTheDocument();
    expect(screen.getByText("压缩: zstd")).toBeInTheDocument();
  });

  it("renders purple IQ quarantine badge and triggers clear handler", () => {
    const onClearIqQuarantine = vi.fn();
    const startAt = Date.UTC(2026, 7, 2, 8);
    const iqTimeline = {
      providerId: 1,
      hours: 6,
      bucketCount: 36,
      bucketMinutes: 10,
      activeIntervalMinutes: 10,
      isQuarantined: true,
      quarantineExpiresAtUnix: null,
      buckets: Array.from({ length: 36 }, (_, index) => ({
        startAtMs: startAt + index * 600_000,
        endAtMs: startAt + (index + 1) * 600_000,
        sampleVerdict: index === 0 ? ("fail" as const) : null,
        effectiveVerdict: index === 0 ? ("fail" as const) : ("no_data" as const),
        isCarryForward: false,
        latestRunId: index === 0 ? 55 : null,
        latestScore: index === 0 ? 20 : null,
        latestSummary: index === 0 ? "严重答错" : null,
        hasVisualArtifact: false,
      })),
    };

    const { rerender } = renderCard(
      {},
      {
        iqTimeline,
        iqQuarantineClearing: false,
        onClearIqQuarantine,
      }
    );

    const badge = screen.getByText("智商熔断");
    expect(badge).toHaveAttribute("title", expect.stringContaining("触发结论：确认降智"));
    expect(badge).toHaveAttribute("title", expect.stringContaining("严重答错"));
    expect(badge).toHaveAttribute("title", expect.stringContaining("持续至下次智商恢复"));

    fireEvent.click(screen.getByRole("button", { name: "解除智商熔断" }));
    expect(onClearIqQuarantine).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));

    rerender(
      <SortableProviderCard
        provider={makeProvider()}
        iqTimeline={iqTimeline}
        iqQuarantineClearing={true}
        onClearIqQuarantine={onClearIqQuarantine}
        circuit={null}
        circuitResetting={false}
        onResetCircuit={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getByRole("button", { name: "处理中…" })).toBeDisabled();
  });
});
