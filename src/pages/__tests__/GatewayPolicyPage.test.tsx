import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { toast } from "sonner";
import type { AppSettings, SettingsMutationResult } from "../../services/settings/settings";
import { createTestAppSettings } from "../../test/fixtures/settings";
import { createTestQueryClient } from "../../test/utils/reactQuery";
import { GatewayPolicyPage } from "../GatewayPolicyPage";
import type { GatewayPolicyGeneralTabProps } from "../../components/cli-manager/tabs/GeneralTab";
import { logToConsole } from "../../services/consoleLog";
import { copyText } from "../../services/clipboard";
import {
  gatewayBearerTokenAcknowledge,
  gatewayBearerTokenReveal,
  gatewayBearerTokenRotate,
} from "../../services/gateway/gateway";
import { createDeferred } from "../../test/utils/deferred";
import {
  useSettingsCircuitBreakerNoticeSetMutation,
  useSettingsCodexSessionIdCompletionSetMutation,
  useSettingsGatewayRectifierSetMutation,
  useSettingsPatchMutation,
  useSettingsQuery,
  useSettingsSessionReuseSetMutation,
} from "../../query/settings";
import type { GatewayMeta } from "../../hooks/useGatewayMeta";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/consoleLog", () => ({ logToConsole: vi.fn() }));
vi.mock("../../services/clipboard", () => ({ copyText: vi.fn() }));
vi.mock("../../services/gateway/gateway", async () => {
  const actual = await vi.importActual<typeof import("../../services/gateway/gateway")>(
    "../../services/gateway/gateway"
  );
  return {
    ...actual,
    gatewayBearerTokenReveal: vi.fn(),
    gatewayBearerTokenRotate: vi.fn(),
    gatewayBearerTokenAcknowledge: vi.fn(),
  };
});

let renderActualGeneralTab = false;
let gatewayMeta: GatewayMeta;
const persist = vi.fn();

vi.mock("../../hooks/useGatewayMeta", () => ({ useGatewayMeta: () => gatewayMeta }));
vi.mock("../../components/cli-manager/tabs/GeneralTab", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/cli-manager/tabs/GeneralTab")>();
  return {
    GatewayPolicyGeneralTab: (props: GatewayPolicyGeneralTabProps) =>
      renderActualGeneralTab ? <actual.GatewayPolicyGeneralTab {...props} /> : <GeneralTabActions {...props} />,
  };
});
vi.mock("../../components/cli-manager/tabs/ProxyManagementTab", () => ({
  GatewayPolicyProxyTab: () => <div data-testid="gateway-policy-proxy-tab">proxy-tab</div>,
}));

function GeneralTabActions({
    rectifier: { persist: onPersistRectifier },
    toggles: {
      circuitBreakerNotice: { persist: onPersistCircuitBreakerNotice },
      sessionReuse: { persist: onPersistSessionReuse },
      codexSessionIdCompletion: { persist: onPersistCodexSessionIdCompletion },
      cacheAnomalyMonitor: { persist: onPersistCacheAnomalyMonitor },
    },
    commonSettings: { persist: onPersistCommonSettings },
    gatewayToken: { onGatewayListenSaved, onRotateGatewayToken },
    blurOnEnter,
}: GatewayPolicyGeneralTabProps) {
  return (
    <div>
      <input aria-label="enter-blur" onKeyDown={blurOnEnter} />
      <button type="button" onClick={() => onPersistRectifier({ enable_response_fixer: false })}>
        persist-rectifier
      </button>
      <button type="button" onClick={() => onPersistCircuitBreakerNotice(true)}>
        persist-circuit-notice
      </button>
      <button type="button" onClick={() => onPersistCircuitBreakerNotice(false)}>
        disable-circuit-notice
      </button>
      <button type="button" onClick={() => onPersistSessionReuse(false)}>
        persist-session-reuse
      </button>
      <button type="button" onClick={() => onPersistCodexSessionIdCompletion(false)}>
        persist-codex-completion
      </button>
      <button type="button" onClick={() => onPersistCodexSessionIdCompletion(true)}>
        enable-codex-completion
      </button>
      <button type="button" onClick={() => onPersistCacheAnomalyMonitor(true)}>
        enable-cache-monitor
      </button>
      <button type="button" onClick={() => onPersistCacheAnomalyMonitor(false)}>
        disable-cache-monitor
      </button>
      <button
        type="button"
        onClick={() => onPersistCommonSettings({ provider_cooldown_seconds: 99 })}
      >
        persist-common
      </button>
      <button type="button" onClick={() => void onGatewayListenSaved()}>
        reveal-gateway-token
      </button>
      <button
        type="button"
        onClick={async () => {
          const updated = await onPersistCommonSettings({ gateway_listen_mode: "lan" });
          if (updated && updated.gateway_listen_mode !== "localhost") {
            await onGatewayListenSaved();
          }
        }}
      >
        save-lan-listener
      </button>
      <button type="button" onClick={() => void onRotateGatewayToken()}>
        rotate-gateway-token
      </button>
    </div>
  );
}

vi.mock("../../query/settings", async () => {
  const actual =
    await vi.importActual<typeof import("../../query/settings")>("../../query/settings");
  return {
    ...actual,
    useSettingsQuery: vi.fn(),
    useSettingsGatewayRectifierSetMutation: vi.fn(),
    useSettingsCircuitBreakerNoticeSetMutation: vi.fn(),
    useSettingsSessionReuseSetMutation: vi.fn(),
    useSettingsCodexSessionIdCompletionSetMutation: vi.fn(),
    useSettingsPatchMutation: vi.fn(),
  };
});

function renderWithProviders(element: ReactElement, entry = "/gateway") {
  const client = createTestQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>{element}</MemoryRouter>
    </QueryClientProvider>
  );
  return { ...view, client };
}

function createSettingsMutationResult(
  settingsOverrides: Partial<AppSettings> = {}
): SettingsMutationResult {
  return {
    settings: createTestAppSettings(settingsOverrides),
    runtime: {
      gateway_rebound: false,
      gateway_status: {
        running: false,
        port: null,
        base_url: null,
        listen_addr: null,
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  persist.mockReset();
  renderActualGeneralTab = false;
  gatewayMeta = {
    gatewayAvailable: "available",
    gateway: { running: false, port: null, base_url: null, listen_addr: null },
    preferredPort: 37123,
  };
  vi.mocked(gatewayBearerTokenReveal).mockReset().mockResolvedValue(null);
  vi.mocked(gatewayBearerTokenRotate).mockReset();
  vi.mocked(gatewayBearerTokenAcknowledge).mockReset().mockResolvedValue(true);
  vi.mocked(copyText).mockReset().mockResolvedValue(undefined);

  vi.mocked(useSettingsQuery).mockReturnValue({
    data: createTestAppSettings(),
    isLoading: false,
  } as unknown as ReturnType<typeof useSettingsQuery>);
  vi.mocked(useSettingsGatewayRectifierSetMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useSettingsGatewayRectifierSetMutation>);
  vi.mocked(useSettingsCircuitBreakerNoticeSetMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useSettingsCircuitBreakerNoticeSetMutation>);
  vi.mocked(useSettingsSessionReuseSetMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useSettingsSessionReuseSetMutation>);
  vi.mocked(useSettingsCodexSessionIdCompletionSetMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useSettingsCodexSessionIdCompletionSetMutation>);
  vi.mocked(useSettingsPatchMutation).mockReturnValue({
    isPending: false,
    mutateAsync: persist,
  } as unknown as ReturnType<typeof useSettingsPatchMutation>);

});

describe("pages/GatewayPolicyPage", () => {
  it("keeps all left-rail tabs accessible in a narrow window", () => {
    renderWithProviders(<GatewayPolicyPage />);

    const tabList = screen.getByRole("tablist", { name: "网关策略视图切换" });
    expect(tabList).toHaveClass("overflow-x-auto", "scrollbar-none");
    for (const tab of within(tabList).getAllByRole("tab")) {
      expect(tab).toHaveClass("shrink-0", "whitespace-nowrap");
    }
    expect(within(tabList).getAllByRole("tab")).toHaveLength(8);
  });

  it("reads the proxy tab from the URL and renders ProxyManagementTab", async () => {
    renderWithProviders(<GatewayPolicyPage />, "/gateway?tab=proxy");

    expect(screen.getByRole("tab", { name: "代理管理" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByTestId("gateway-policy-proxy-tab")).toBeInTheDocument();
  });

  it("reads the bridge tab from the URL and persists its settings", async () => {
    persist.mockResolvedValue(createSettingsMutationResult({ cx2cc_service_tier: "fast" }));
    renderWithProviders(<GatewayPolicyPage />, "/gateway?tab=cx2cc");

    expect(screen.getByRole("tab", { name: "CX2CC 桥接" })).toHaveAttribute("aria-selected", "true");
    const tier = await screen.findByPlaceholderText("例如: fast");
    fireEvent.change(tier, { target: { value: "fast" } });
    fireEvent.blur(tier);
    await waitFor(() =>
      expect(persist).toHaveBeenCalledWith(expect.objectContaining({ cx2cc_service_tier: "fast" }))
    );
    expect(screen.getAllByRole("tab")).toHaveLength(8);
  });

  it("opens local client endpoints dialog and copies addresses in normalized CLI priority order", async () => {
    renderActualGeneralTab = true;
    gatewayMeta.gateway = {
      running: true,
      base_url: "http://127.0.0.1:38380/",
      listen_addr: "0.0.0.0:38380",
      port: 38380,
    };
    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings({ cli_priority_order: ["grok", "codex", "grok", "unknown"] }),
      isLoading: false,
    } as unknown as ReturnType<typeof useSettingsQuery>);
    renderWithProviders(<GatewayPolicyPage />, "/gateway?tab=invalid");

    expect(screen.getByRole("tab", { name: "整流与兼容" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("list", { name: "网关接入地址" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /本地接入端点/ }));
    const dialog = screen.getByRole("dialog");
    const endpoints = within(dialog).getByRole("list", { name: "网关接入地址" });
    expect(within(endpoints).getAllByRole("listitem").map((row) => row.querySelector("code")?.textContent))
      .toEqual(["grok", "codex", "claude", "gemini", "v1"].map((path) => `http://127.0.0.1:38380/${path}`));
    expect(within(dialog).getByText("OpenAI 兼容入口（固定路由至 Codex）")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "复制 /v1 接入地址" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("http://127.0.0.1:38380/v1"));
  });

  it("shows a non-loopback listener, preserves token rotation and lets the user switch to localhost", async () => {
    renderActualGeneralTab = true;
    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings({ gateway_listen_mode: "lan" }),
      isLoading: false,
    } as unknown as ReturnType<typeof useSettingsQuery>);
    persist.mockResolvedValue(createSettingsMutationResult({ gateway_listen_mode: "localhost" }));
    renderWithProviders(<GatewayPolicyPage />, "/gateway?tab=network");

    const select = screen.getByRole("combobox", { name: "监听模式" });
    expect(select).toHaveValue("lan");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "轮换访问令牌" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: /本地接入端点/ }));
    const endpointsDialog = screen.getByRole("dialog");
    expect(within(endpointsDialog).getByText("网关未运行，启动后可查看并复制接入地址")).toBeInTheDocument();
    for (const copyButton of within(endpointsDialog).getAllByRole("button", { name: /复制 \/.+ 接入地址/ })) {
      expect(copyButton).toBeDisabled();
    }
    fireEvent.click(within(endpointsDialog).getByRole("button", { name: "关闭" }));

    fireEvent.change(select, { target: { value: "localhost" } });
    await waitFor(() => expect(select).toBeEnabled());
    expect(select).toHaveValue("localhost");
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ gateway_listen_mode: "localhost" }));
    expect(screen.queryByRole("button", { name: "轮换访问令牌" })).not.toBeInTheDocument();
  });

  it("persists Codex compatibility switches and validates and rolls back the probe model draft", async () => {
    renderActualGeneralTab = true;
    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings({ codex_provider_test_model: "previous-model" }),
      isLoading: false,
    } as unknown as ReturnType<typeof useSettingsQuery>);
    persist
      .mockResolvedValueOnce(createSettingsMutationResult({ forward_codex_model_catalog: false }))
      .mockResolvedValueOnce(createSettingsMutationResult({ enable_codex_responses_overload_error_rewrite: true }))
      .mockResolvedValueOnce(
        createSettingsMutationResult({ enable_codex_responses_max_output_tokens_retry_rewrite: true })
      )
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(createSettingsMutationResult({ codex_provider_test_model: "gpt-5.4-mini" }));
    renderWithProviders(<GatewayPolicyPage />);

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "转发 Codex 模型目录" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "Responses 过载错误自动重试" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "Responses 假触顶自动重试" }));
    });
    expect(persist).toHaveBeenNthCalledWith(1, expect.objectContaining({ forward_codex_model_catalog: false }));
    expect(persist).toHaveBeenNthCalledWith(2, expect.objectContaining({ enable_codex_responses_overload_error_rewrite: true }));
    expect(persist).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ enable_codex_responses_max_output_tokens_retry_rewrite: true })
    );

    const model = screen.getByRole("textbox", { name: "Codex 默认探活模型" });
    fireEvent.change(model, { target: { value: "  candidate-model  " } });
    fireEvent.blur(model);
    expect(persist).toHaveBeenNthCalledWith(4, expect.objectContaining({ codex_provider_test_model: "candidate-model" }));
    await waitFor(() => expect(model).toHaveValue("previous-model"));

    model.focus();
    fireEvent.change(model, { target: { value: "  " } });
    fireEvent.keyDown(model, { key: "Enter" });
    expect(persist).toHaveBeenNthCalledWith(5, expect.objectContaining({ codex_provider_test_model: "gpt-5.4-mini" }));
    await waitFor(() => expect(model).toHaveValue("gpt-5.4-mini"));
  });

  it("queues one post-save reveal after an empty initial flight across tab unmount", async () => {
    const firstToken = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const rotatedToken = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
    const initialReveal = createDeferred<{ token: string } | null>();
    const savedReveal = createDeferred<{ token: string } | null>();
    vi.mocked(gatewayBearerTokenReveal)
      .mockReturnValueOnce(initialReveal.promise)
      .mockReturnValueOnce(savedReveal.promise);
    vi.mocked(gatewayBearerTokenRotate).mockResolvedValue({
      token: rotatedToken,
    });
    vi.mocked(useSettingsPatchMutation).mockReturnValue({
      isPending: false,
      mutateAsync: vi
        .fn()
        .mockResolvedValue(createSettingsMutationResult({ gateway_listen_mode: "lan" })),
    } as unknown as ReturnType<typeof useSettingsPatchMutation>);

    renderWithProviders(<GatewayPolicyPage />);
    await waitFor(() => expect(gatewayBearerTokenReveal).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "save-lan-listener" }));
    fireEvent.click(screen.getByRole("button", { name: "save-lan-listener" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("已保存"));
    expect(gatewayBearerTokenReveal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("tab", { name: "CX2CC 桥接" }));
    await screen.findByText("Opus 默认模型");
    await act(async () => {
      initialReveal.resolve(null);
      await initialReveal.promise;
    });
    await waitFor(() => expect(gatewayBearerTokenReveal).toHaveBeenCalledTimes(2));

    await act(async () => {
      savedReveal.resolve({ token: firstToken });
      await savedReveal.promise;
    });

    expect(await screen.findByText(firstToken)).toBeInTheDocument();
    expect(gatewayBearerTokenReveal).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith(firstToken));

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(gatewayBearerTokenAcknowledge).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "整流与兼容" }));
    fireEvent.click(screen.getByRole("button", { name: "rotate-gateway-token" }));
    expect(await screen.findByText(rotatedToken)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "已保存" }));
    await waitFor(() => expect(gatewayBearerTokenAcknowledge).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(rotatedToken)).not.toBeInTheDocument());
  });

  it("does not repeat a queued post-save reveal when the preceding flight found a token", async () => {
    const initialToken = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
    const initialReveal = createDeferred<{ token: string } | null>();
    vi.mocked(gatewayBearerTokenReveal).mockReturnValueOnce(initialReveal.promise);
    vi.mocked(useSettingsPatchMutation).mockReturnValue({
      isPending: false,
      mutateAsync: vi
        .fn()
        .mockResolvedValue(createSettingsMutationResult({ gateway_listen_mode: "lan" })),
    } as unknown as ReturnType<typeof useSettingsPatchMutation>);

    renderWithProviders(<GatewayPolicyPage />);
    await waitFor(() => expect(gatewayBearerTokenReveal).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "save-lan-listener" }));
    fireEvent.click(screen.getByRole("button", { name: "save-lan-listener" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("已保存"));
    await act(async () => {
      initialReveal.resolve({ token: initialToken });
      await initialReveal.promise;
    });

    expect(await screen.findByText(initialToken)).toBeInTheDocument();
    expect(gatewayBearerTokenReveal).toHaveBeenCalledTimes(1);
  });

  it("loads, saves and reconciles the three dedicated rectifier switches", async () => {
    renderActualGeneralTab = true;
    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings({
        enable_thinking_effort_conflict_rectifier: false,
        enable_response_input_rectifier: false,
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof useSettingsQuery>);
    const mutateAsync = vi.fn().mockResolvedValue(createTestAppSettings());
    vi.mocked(useSettingsGatewayRectifierSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync,
    } as unknown as ReturnType<typeof useSettingsGatewayRectifierSetMutation>);

    renderWithProviders(<GatewayPolicyPage />);

    const thinking = screen.getByRole("switch", { name: "Thinking Effort 冲突整流器" });
    const gemini = screen.getByRole("switch", { name: "Gemini Function ID 整流器" });
    const responses = screen.getByRole("switch", { name: "Responses Input 整流器" });
    expect(thinking).not.toBeChecked();
    expect(gemini).toBeChecked();
    expect(responses).not.toBeChecked();

    fireEvent.click(gemini);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        enable_thinking_effort_conflict_rectifier: false,
        enable_gemini_function_id_rectifier: false,
        enable_response_input_rectifier: false,
      })
    );
    expect(persist).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(thinking).toBeChecked();
      expect(gemini).toBeChecked();
      expect(responses).toBeChecked();
    });
  });

  it("drives general tab persistence and handles tauri unavailable/errors", async () => {
    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings(),
      isLoading: false,
    } as unknown as ReturnType<typeof useSettingsQuery>);

    const rectifierMutation = { isPending: false, mutateAsync: vi.fn() };
    rectifierMutation.mutateAsync
      .mockResolvedValueOnce(createTestAppSettings({ enable_response_fixer: false }))
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("rectifier boom"));
    vi.mocked(useSettingsGatewayRectifierSetMutation).mockReturnValue(rectifierMutation as unknown as ReturnType<typeof useSettingsGatewayRectifierSetMutation>);

    const noticeMutation = { isPending: false, mutateAsync: vi.fn() };
    noticeMutation.mutateAsync
      .mockResolvedValueOnce(createTestAppSettings({ enable_circuit_breaker_notice: true }))
      .mockResolvedValueOnce(null);
    vi.mocked(useSettingsCircuitBreakerNoticeSetMutation).mockReturnValue(noticeMutation as unknown as ReturnType<typeof useSettingsCircuitBreakerNoticeSetMutation>);

    const sessionReuseMutation = { isPending: false, mutateAsync: vi.fn() };
    sessionReuseMutation.mutateAsync.mockResolvedValueOnce(
      createTestAppSettings({ enable_session_reuse: false })
    );
    vi.mocked(useSettingsSessionReuseSetMutation).mockReturnValue(sessionReuseMutation as unknown as ReturnType<typeof useSettingsSessionReuseSetMutation>);

    const completionMutation = { isPending: false, mutateAsync: vi.fn() };
    completionMutation.mutateAsync
      .mockResolvedValueOnce(createTestAppSettings({ enable_codex_session_id_completion: false }))
      .mockResolvedValueOnce(null);
    vi.mocked(useSettingsCodexSessionIdCompletionSetMutation).mockReturnValue(
      completionMutation as unknown as ReturnType<typeof useSettingsCodexSessionIdCompletionSetMutation>
    );

    const commonMutation = { isPending: false, mutateAsync: vi.fn() };
    commonMutation.mutateAsync
      .mockResolvedValueOnce(createSettingsMutationResult({ provider_cooldown_seconds: 99 }))
      .mockRejectedValueOnce(new Error("common boom"));
    vi.mocked(useSettingsPatchMutation).mockReturnValue(commonMutation as unknown as ReturnType<typeof useSettingsPatchMutation>);

    renderWithProviders(<GatewayPolicyPage />);

    fireEvent.keyDown(screen.getByLabelText("enter-blur"), { key: "Enter" });

    fireEvent.click(screen.getByRole("button", { name: "persist-rectifier" }));
    await waitFor(() => expect(rectifierMutation.mutateAsync).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "persist-rectifier" }));
    await waitFor(() => expect(rectifierMutation.mutateAsync).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("button", { name: "persist-rectifier" }));
    await waitFor(() =>
      expect(logToConsole).toHaveBeenCalledWith("error", "更新网关整流配置失败", {
        error: "Error: rectifier boom",
      })
    );

    fireEvent.click(screen.getByRole("button", { name: "persist-circuit-notice" }));
    await waitFor(() => expect(noticeMutation.mutateAsync).toHaveBeenCalledWith(true));
    expect(toast).toHaveBeenCalledWith("已开启熔断通知");

    fireEvent.click(screen.getByRole("button", { name: "persist-circuit-notice" }));
    await waitFor(() => expect(noticeMutation.mutateAsync).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("button", { name: "persist-session-reuse" }));
    await waitFor(() => expect(sessionReuseMutation.mutateAsync).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith("已关闭会话复用");

    fireEvent.click(screen.getByRole("button", { name: "persist-codex-completion" }));
    await waitFor(() => expect(completionMutation.mutateAsync).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith("已关闭 Codex Session ID 补全");

    fireEvent.click(screen.getByRole("button", { name: "persist-codex-completion" }));
    await waitFor(() => expect(completionMutation.mutateAsync).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("button", { name: "persist-common" }));
    await waitFor(() => expect(commonMutation.mutateAsync).toHaveBeenCalled());
    expect(toast).toHaveBeenCalledWith("已保存");

    fireEvent.click(screen.getByRole("button", { name: "persist-common" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("更新通用网关参数失败：common boom"));
  });

  it("blocks app settings writes when settings query is readonly", () => {
    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings(),
      isLoading: false,
      isError: true,
      error: new Error("boom"),
    } as unknown as ReturnType<typeof useSettingsQuery>);

    const rectifierMutation = { isPending: false, mutateAsync: vi.fn() };
    const noticeMutation = { isPending: false, mutateAsync: vi.fn() };
    const sessionReuseMutation = { isPending: false, mutateAsync: vi.fn() };
    const completionMutation = { isPending: false, mutateAsync: vi.fn() };
    const commonMutation = { isPending: false, mutateAsync: vi.fn() };
    vi.mocked(useSettingsGatewayRectifierSetMutation).mockReturnValue(rectifierMutation as unknown as ReturnType<typeof useSettingsGatewayRectifierSetMutation>);
    vi.mocked(useSettingsCircuitBreakerNoticeSetMutation).mockReturnValue(noticeMutation as unknown as ReturnType<typeof useSettingsCircuitBreakerNoticeSetMutation>);
    vi.mocked(useSettingsSessionReuseSetMutation).mockReturnValue(sessionReuseMutation as unknown as ReturnType<typeof useSettingsSessionReuseSetMutation>);
    vi.mocked(useSettingsCodexSessionIdCompletionSetMutation).mockReturnValue(
      completionMutation as unknown as ReturnType<typeof useSettingsCodexSessionIdCompletionSetMutation>
    );
    vi.mocked(useSettingsPatchMutation).mockReturnValue(commonMutation as unknown as ReturnType<typeof useSettingsPatchMutation>);

    renderWithProviders(<GatewayPolicyPage />);

    fireEvent.click(screen.getByRole("button", { name: "persist-rectifier" }));
    fireEvent.click(screen.getByRole("button", { name: "persist-circuit-notice" }));
    fireEvent.click(screen.getByRole("button", { name: "persist-session-reuse" }));
    fireEvent.click(screen.getByRole("button", { name: "persist-codex-completion" }));
    fireEvent.click(screen.getByRole("button", { name: "persist-common" }));

    expect(rectifierMutation.mutateAsync).not.toHaveBeenCalled();
    expect(noticeMutation.mutateAsync).not.toHaveBeenCalled();
    expect(sessionReuseMutation.mutateAsync).not.toHaveBeenCalled();
    expect(completionMutation.mutateAsync).not.toHaveBeenCalled();
    expect(commonMutation.mutateAsync).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      "设置文件读取失败，已进入只读保护。请先修复或恢复 settings.json 后刷新页面。"
    );
  });

  it("skips persisting when mutations are pending", () => {
    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings(),
      isLoading: false,
    } as unknown as ReturnType<typeof useSettingsQuery>);

    const rectifierMutation = { isPending: true, mutateAsync: vi.fn() };
    const noticeMutation = { isPending: true, mutateAsync: vi.fn() };
    const completionMutation = { isPending: true, mutateAsync: vi.fn() };
    const commonMutation = { isPending: true, mutateAsync: vi.fn() };

    vi.mocked(useSettingsGatewayRectifierSetMutation).mockReturnValue(rectifierMutation as unknown as ReturnType<typeof useSettingsGatewayRectifierSetMutation>);
    vi.mocked(useSettingsCircuitBreakerNoticeSetMutation).mockReturnValue(noticeMutation as unknown as ReturnType<typeof useSettingsCircuitBreakerNoticeSetMutation>);
    vi.mocked(useSettingsCodexSessionIdCompletionSetMutation).mockReturnValue(
      completionMutation as unknown as ReturnType<typeof useSettingsCodexSessionIdCompletionSetMutation>
    );
    vi.mocked(useSettingsPatchMutation).mockReturnValue(commonMutation as unknown as ReturnType<typeof useSettingsPatchMutation>);

    renderWithProviders(<GatewayPolicyPage />);

    fireEvent.click(screen.getByRole("button", { name: "persist-rectifier" }));
    fireEvent.click(screen.getByRole("button", { name: "persist-circuit-notice" }));
    fireEvent.click(screen.getByRole("button", { name: "persist-codex-completion" }));
    fireEvent.click(screen.getByRole("button", { name: "persist-common" }));

    expect(rectifierMutation.mutateAsync).not.toHaveBeenCalled();
    expect(noticeMutation.mutateAsync).not.toHaveBeenCalled();
    expect(completionMutation.mutateAsync).not.toHaveBeenCalled();
    expect(commonMutation.mutateAsync).not.toHaveBeenCalled();

  });

  it("skips persisting when settings are loading", () => {
    vi.mocked(toast).mockClear();

    const mutateRectifier = vi.fn();
    vi.mocked(useSettingsQuery).mockReturnValue({ data: null, isLoading: true } as unknown as ReturnType<typeof useSettingsQuery>);
    vi.mocked(useSettingsGatewayRectifierSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync: mutateRectifier,
    } as unknown as ReturnType<typeof useSettingsGatewayRectifierSetMutation>);
    vi.mocked(useSettingsCircuitBreakerNoticeSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn(),
    } as unknown as ReturnType<typeof useSettingsCircuitBreakerNoticeSetMutation>);
    vi.mocked(useSettingsCodexSessionIdCompletionSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn(),
    } as unknown as ReturnType<typeof useSettingsCodexSessionIdCompletionSetMutation>);
    vi.mocked(useSettingsPatchMutation).mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn(),
    } as unknown as ReturnType<typeof useSettingsPatchMutation>);

    renderWithProviders(<GatewayPolicyPage />);

    fireEvent.click(screen.getByRole("button", { name: "persist-rectifier" }));
    expect(mutateRectifier).not.toHaveBeenCalled();
  });

  it("covers toggle fallbacks, errors, and null common settings results", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(logToConsole).mockClear();

    vi.mocked(useSettingsQuery).mockReturnValue({
      data: createTestAppSettings({
        enable_circuit_breaker_notice: undefined,
        enable_codex_session_id_completion: undefined,
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof useSettingsQuery>);

    const noticeMutation = { isPending: false, mutateAsync: vi.fn() };
    noticeMutation.mutateAsync
      .mockResolvedValueOnce(createTestAppSettings({ enable_circuit_breaker_notice: undefined }))
      .mockRejectedValueOnce(new Error("notice boom"));
    vi.mocked(useSettingsCircuitBreakerNoticeSetMutation).mockReturnValue(noticeMutation as unknown as ReturnType<typeof useSettingsCircuitBreakerNoticeSetMutation>);

    const completionMutation = { isPending: false, mutateAsync: vi.fn() };
    completionMutation.mutateAsync
      .mockResolvedValueOnce(
        createTestAppSettings({ enable_codex_session_id_completion: undefined })
      )
      .mockRejectedValueOnce(new Error("completion boom"));
    vi.mocked(useSettingsCodexSessionIdCompletionSetMutation).mockReturnValue(
      completionMutation as unknown as ReturnType<typeof useSettingsCodexSessionIdCompletionSetMutation>
    );

    vi.mocked(useSettingsGatewayRectifierSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn(),
    } as unknown as ReturnType<typeof useSettingsGatewayRectifierSetMutation>);

    const commonMutation = { isPending: false, mutateAsync: vi.fn() };
    commonMutation.mutateAsync.mockResolvedValueOnce(null);
    vi.mocked(useSettingsPatchMutation).mockReturnValue(commonMutation as unknown as ReturnType<typeof useSettingsPatchMutation>);

    renderWithProviders(<GatewayPolicyPage />);

    // circuit notice: enable then disable (catch)
    fireEvent.click(screen.getByRole("button", { name: "persist-circuit-notice" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("已开启熔断通知"));
    fireEvent.click(screen.getByRole("button", { name: "disable-circuit-notice" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("更新熔断通知配置失败：请稍后重试"));

    // codex completion: enable then disable (catch)
    fireEvent.click(screen.getByRole("button", { name: "enable-codex-completion" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("已开启 Codex Session ID 补全"));
    fireEvent.click(screen.getByRole("button", { name: "persist-codex-completion" }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("更新 Codex Session ID 补全配置失败：请稍后重试")
    );

    // common settings: null -> tauri-only toast
    fireEvent.click(screen.getByRole("button", { name: "persist-common" }));
    await waitFor(() => expect(commonMutation.mutateAsync).toHaveBeenCalledTimes(1));

  });
});
