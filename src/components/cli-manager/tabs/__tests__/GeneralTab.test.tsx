import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { toast } from "sonner";
import { CACHE_ANOMALY_MONITOR_GUIDE_COPY } from "../../../../services/gateway/cacheAnomalyMonitorConfig";
import { DEFAULT_UPSTREAM_RETRY_POLICY } from "../../../../services/gateway/upstreamRetryPolicy";
import { DEFAULT_MODEL_ROUTING_POLICY } from "../../../../services/gateway/modelRoutingPolicy";
import {
  createTestAppSettings,
  createTestGatewayRectifierSettingsPatch,
} from "../../../../test/fixtures/settings";
import { GatewayPolicyGeneralTab, type GatewayPolicyGeneralTabProps } from "../GeneralTab";

vi.mock("../../../../hooks/useGatewayMeta", () => ({
  useGatewayMeta: () => ({ gatewayAvailable: "available", gateway: null, preferredPort: 37123 }),
}));

const navigateMock = vi.fn();

const mockGatewayUpstreamProxyTest = vi.fn();
const mockGatewayUpstreamProxyDetectIp = vi.fn();
const mockProvidersList = vi.fn();
const networkSettingsCardMock = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

vi.mock("../../../../services/gateway/gateway", () => ({
  gatewayUpstreamProxyDetectIp: (...args: unknown[]) => mockGatewayUpstreamProxyDetectIp(...args),
  gatewayUpstreamProxyTest: (...args: unknown[]) => mockGatewayUpstreamProxyTest(...args),
}));

vi.mock("../../../../services/consoleLog", () => ({ logToConsole: vi.fn() }));
vi.mock("../../../../services/providers/providers", () => ({
  providerOAuthGetCachedLimits: vi.fn().mockResolvedValue(null),
  providersList: (...args: unknown[]) => mockProvidersList(...args),
}));

vi.mock("../../NetworkSettingsCard", () => ({
  NetworkSettingsCard: (props: unknown) => {
    networkSettingsCardMock(props);
    return <div>network-card</div>;
  },
}));
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => navigateMock };
});

beforeEach(() => {
  vi.clearAllMocks();
  mockGatewayUpstreamProxyTest.mockResolvedValue(undefined);
  mockGatewayUpstreamProxyDetectIp.mockResolvedValue("203.0.113.42");
  mockProvidersList.mockResolvedValue([]);
});

function renderTab(element: ReactElement) {
  return render(<MemoryRouter>{element}</MemoryRouter>);
}

type DefaultPropsOverrides = {
  appSettings?: ReturnType<typeof createTestAppSettings> | null;
  onPersistCommonSettings?: GatewayPolicyGeneralTabProps["commonSettings"]["persist"];
  onGatewayListenSaved?: GatewayPolicyGeneralTabProps["gatewayToken"]["onGatewayListenSaved"];
  onRotateGatewayToken?: GatewayPolicyGeneralTabProps["gatewayToken"]["onRotateGatewayToken"];
  gatewayTokenActionPending?: boolean;
  policies?: GatewayPolicyGeneralTabProps["policies"];
};

function createDefaultTabProps(overrides: DefaultPropsOverrides = {}): GatewayPolicyGeneralTabProps {
  return {
    availability: "available",
    settingsReadErrorMessage: null,
    settingsWriteBlocked: false,
    rectifier: {
      draft: createTestGatewayRectifierSettingsPatch(),
      saving: false,
      persist: vi.fn(),
    },
    toggles: {
      circuitBreakerNotice: {
        enabled: false,
        saving: false,
        persist: vi.fn(),
      },
      sessionReuse: {
        enabled: true,
        saving: false,
        persist: vi.fn(),
      },
      codexSessionIdCompletion: {
        enabled: true,
        saving: false,
        persist: vi.fn(),
      },
      cacheAnomalyMonitor: {
        enabled: false,
        saving: false,
        persist: vi.fn(),
      },
      taskCompleteNotify: {
        enabled: true,
        saving: false,
        persist: vi.fn(),
      },
      notificationSound: {
        enabled: true,
        saving: false,
        persist: vi.fn(),
      },
    },
    commonSettings: {
      appSettings:
        overrides.appSettings === undefined
          ? createTestAppSettings({ upstream_proxy_enabled: false, upstream_proxy_url: "" })
          : overrides.appSettings,
      saving: false,
      persist: overrides.onPersistCommonSettings ?? vi.fn(),
    },
    gatewayToken: {
      onGatewayListenSaved: overrides.onGatewayListenSaved ?? vi.fn(),
      onRotateGatewayToken: overrides.onRotateGatewayToken ?? vi.fn(),
      gatewayTokenActionPending: overrides.gatewayTokenActionPending ?? false,
    },
    timeouts: {
      firstByte: { value: 0, setValue: vi.fn() },
      streamErrorGuard: { value: 500, setValue: vi.fn() },
      streamIdle: { value: 0, setValue: vi.fn() },
      nonStreaming: { value: 0, setValue: vi.fn() },
    },
    circuitBreaker: {
      cooldown: { value: 30, setValue: vi.fn() },
      pingCacheTtl: { value: 60, setValue: vi.fn() },
      failureThreshold: { value: 5, setValue: vi.fn() },
      openDuration: { value: 30, setValue: vi.fn() },
    },
    policies: overrides.policies ?? {
      upstreamRetryPolicy: DEFAULT_UPSTREAM_RETRY_POLICY,
      setUpstreamRetryPolicy: vi.fn(),
      modelRoutingPolicy: DEFAULT_MODEL_ROUTING_POLICY,
      setModelRoutingPolicy: vi.fn(),
    },
    blurOnEnter: vi.fn(),
  };
}

describe("cli-manager/GeneralTab", () => {
  it.each([
    ["Thinking Effort 冲突整流器", "enable_thinking_effort_conflict_rectifier", true],
    ["Gemini Function ID 整流器", "enable_gemini_function_id_rectifier", false],
    ["Responses Input 整流器", "enable_response_input_rectifier", true],
  ] as const)("saves the %s switch independently", (label, field, enabled) => {
    const props = createDefaultTabProps();
    props.rectifier.draft[field] = enabled;
    renderTab(<GatewayPolicyGeneralTab {...props} />);

    const toggle = screen.getByRole("switch", { name: label, checked: enabled });
    fireEvent.click(toggle);

    expect(props.rectifier.persist).toHaveBeenCalledTimes(1);
    expect(props.rectifier.persist).toHaveBeenCalledWith({ [field]: !enabled });
  });

  it("forwards the page-level Gateway token controller to network settings", () => {
    const onGatewayListenSaved = vi.fn();
    const onRotateGatewayToken = vi.fn();
    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          onGatewayListenSaved,
          onRotateGatewayToken,
          gatewayTokenActionPending: true,
        })}
      />
    );

    expect(networkSettingsCardMock).toHaveBeenCalledWith(
      expect.objectContaining({
        onGatewayListenSaved,
        onRotateGatewayToken,
        gatewayTokenActionPending: true,
      })
    );
  });

  it("creates an upstream error response rule below circuit and retry settings", async () => {
    const appSettings = createTestAppSettings();
    const onPersistCommonSettings = vi.fn().mockImplementation(async (patch) =>
      createTestAppSettings({
        ...patch,
        upstream_error_response_rules: patch.upstream_error_response_rules ?? [],
      })
    );
    renderTab(
      <GatewayPolicyGeneralTab {...createDefaultTabProps({ appSettings, onPersistCommonSettings })} />
    );

    expect(screen.getByText("上游错误响应规则")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "新建上游错误响应规则" }));
    fireEvent.change(screen.getByLabelText("规则名称"), { target: { value: "限额响应" } });
    fireEvent.change(screen.getByLabelText("匹配上游状态码"), {
      target: { value: "429" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存规则" }));

    await waitFor(() => {
      expect(onPersistCommonSettings).toHaveBeenCalledWith({
        upstream_error_response_rules: [
          expect.objectContaining({
            name: "限额响应",
            status_codes: [429],
            enabled: true,
          }),
        ],
      });
    });
  });

  it("does not label scoped providers as deleted when provider data is unavailable", async () => {
    mockProvidersList.mockRejectedValue(new Error("provider list unavailable"));
    const appSettings = createTestAppSettings({
      upstream_error_response_rules: [
        {
          id: "8ca12e7b-4f19-45f7-9185-cc6fbd951c51",
          name: "限额响应",
          description: "",
          enabled: true,
          priority: 10,
          status_codes: [429],
          keywords: [],
          match_mode: "any",
          cli_keys: ["codex"],
          provider_ids: [7],
          status_behavior: { mode: "passthrough" },
          message_behavior: { mode: "passthrough" },
        },
      ],
    });
    renderTab(<GatewayPolicyGeneralTab {...createDefaultTabProps({ appSettings })} />);

    fireEvent.click(screen.getByRole("button", { name: "展开上游错误响应规则" }));
    expect(screen.getByText(/供应商 #7$/u)).toBeInTheDocument();
    expect(screen.queryByText(/已删除供应商/u)).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/供应商 #7（数据不可用）/u)).toBeInTheDocument();
    });
    expect(screen.queryByText(/已删除供应商/u)).not.toBeInTheDocument();
  });

  it("renders unavailable state", () => {
    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({ appSettings: null })}
        availability="unavailable"
      />
    );

    expect(screen.getAllByText("数据不可用").length).toBeGreaterThan(0);
  });

  it("wires switches, inputs and navigation actions when available", () => {
    navigateMock.mockClear();

    const rectifier = createTestGatewayRectifierSettingsPatch();
    const onPersistRectifier = vi.fn();
    const onPersistCircuitBreakerNotice = vi.fn();
    const onPersistSessionReuse = vi.fn();
    const onPersistCodexSessionIdCompletion = vi.fn();
    const onPersistCacheAnomalyMonitor = vi.fn();
    const onPersistCommonSettings = vi
      .fn()
      .mockResolvedValue(
        createTestAppSettings()
      );

    const setUpstreamFirstByteTimeoutSeconds = vi.fn();
    const setUpstreamStreamIdleTimeoutSeconds = vi.fn();
    const setStreamInternalErrorGuardMs = vi.fn();
    const setUpstreamRequestTimeoutNonStreamingSeconds = vi.fn();
    const setProviderCooldownSeconds = vi.fn();
    const setProviderBaseUrlPingCacheTtlSeconds = vi.fn();
    const setCircuitBreakerFailureThreshold = vi.fn();
    const setCircuitBreakerOpenDurationMinutes = vi.fn();
    const blurOnEnter = vi.fn();

    const props = createDefaultTabProps({
      appSettings: createTestAppSettings(),
      onPersistCommonSettings,
    });
    renderTab(
      <GatewayPolicyGeneralTab
        {...props}
        rectifier={{ draft: rectifier, saving: false, persist: onPersistRectifier }}
        toggles={{
          ...props.toggles,
          circuitBreakerNotice: {
            ...props.toggles.circuitBreakerNotice,
            persist: onPersistCircuitBreakerNotice,
          },
          sessionReuse: {
            ...props.toggles.sessionReuse,
            persist: onPersistSessionReuse,
          },
          codexSessionIdCompletion: {
            ...props.toggles.codexSessionIdCompletion,
            persist: onPersistCodexSessionIdCompletion,
          },
          cacheAnomalyMonitor: {
            ...props.toggles.cacheAnomalyMonitor,
            persist: onPersistCacheAnomalyMonitor,
          },
        }}
        timeouts={{
          firstByte: {
            ...props.timeouts.firstByte,
            setValue: setUpstreamFirstByteTimeoutSeconds,
          },
          streamErrorGuard: {
            ...props.timeouts.streamErrorGuard,
            setValue: setStreamInternalErrorGuardMs,
          },
          streamIdle: {
            ...props.timeouts.streamIdle,
            setValue: setUpstreamStreamIdleTimeoutSeconds,
          },
          nonStreaming: {
            ...props.timeouts.nonStreaming,
            setValue: setUpstreamRequestTimeoutNonStreamingSeconds,
          },
        }}
        circuitBreaker={{
          cooldown: {
            ...props.circuitBreaker.cooldown,
            setValue: setProviderCooldownSeconds,
          },
          pingCacheTtl: {
            ...props.circuitBreaker.pingCacheTtl,
            setValue: setProviderBaseUrlPingCacheTtlSeconds,
          },
          failureThreshold: {
            ...props.circuitBreaker.failureThreshold,
            setValue: setCircuitBreakerFailureThreshold,
          },
          openDuration: {
            ...props.circuitBreaker.openDuration,
            setValue: setCircuitBreakerOpenDurationMinutes,
          },
        }}
        blurOnEnter={blurOnEnter}
      />
    );

    // Navigation
    fireEvent.click(screen.getByRole("button", { name: "打开控制台" }));
    expect(navigateMock).toHaveBeenCalledWith("/console");

    // Toggle a few switches to execute handler paths.
    const switches = screen.getAllByRole("switch");
    expect(switches.length).toBeGreaterThan(5);
    for (const el of switches) {
      fireEvent.click(el);
    }
    expect(onPersistRectifier).toHaveBeenCalled();
    expect(onPersistCircuitBreakerNotice).toHaveBeenCalled();
    expect(onPersistSessionReuse).toHaveBeenCalledWith(false);
    expect(onPersistCodexSessionIdCompletion).toHaveBeenCalled();
    expect(onPersistCacheAnomalyMonitor).toHaveBeenCalled();
    expect(
      screen.getByText(/仅为使用第三方 API Key.*官方 Anthropic 和 OAuth 请求会保留/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/独立搜索（alpha\/search）不参与补全，其兼容处理始终生效/)
    ).toBeInTheDocument();

    // Copy is sourced from central config.
    expect(screen.getByText(CACHE_ANOMALY_MONITOR_GUIDE_COPY.overview)).toBeInTheDocument();
    expect(screen.getByText(CACHE_ANOMALY_MONITOR_GUIDE_COPY.thresholds)).toBeInTheDocument();

    // Inputs: change + blur should validate and persist (or toast on invalid)
    fireEvent.click(screen.getByRole("button", { name: /熔断与重试/ }));
    expect(
      screen.getByText(/Codex Responses SSE.*心跳和空状态事件不会延长等待/)
    ).toBeInTheDocument();
    const inputs = screen.getAllByRole("spinbutton");
    expect(inputs.length).toBeGreaterThan(6);

    fireEvent.keyDown(inputs[0], { key: "Enter" });
    expect(blurOnEnter).toHaveBeenCalled();

    fireEvent.change(inputs[0], { target: { value: "5" } });
    fireEvent.blur(inputs[0], { target: { value: "5" } });
    expect(setUpstreamFirstByteTimeoutSeconds).toHaveBeenCalled();
    expect(onPersistCommonSettings).toHaveBeenCalledWith({
      upstream_first_byte_timeout_seconds: 5,
    });

    fireEvent.change(inputs[1], { target: { value: "750" } });
    fireEvent.blur(inputs[1], { target: { value: "750" } });
    expect(setStreamInternalErrorGuardMs).toHaveBeenCalledWith(750);
    expect(onPersistCommonSettings).toHaveBeenCalledWith({
      stream_internal_error_guard_ms: 750,
    });
    fireEvent.change(inputs[1], { target: { value: "5001" } });
    fireEvent.blur(inputs[1], { target: { value: "5001" } });
    expect(toast).toHaveBeenCalledWith("流内部错误观察窗口必须为 0-5000 毫秒");
    expect(setStreamInternalErrorGuardMs).toHaveBeenCalledWith(500);

    fireEvent.change(inputs[2], { target: { value: "-1" } });
    fireEvent.blur(inputs[2], { target: { value: "-1" } });
    expect(toast).toHaveBeenCalledWith("上游流式空闲超时必须为 0（禁用）或 60-3600 秒");
    expect(setUpstreamStreamIdleTimeoutSeconds).toHaveBeenCalled();

    fireEvent.change(inputs[3], { target: { value: "10" } });
    fireEvent.blur(inputs[3], { target: { value: "10" } });
    expect(setUpstreamRequestTimeoutNonStreamingSeconds).toHaveBeenCalled();
    expect(onPersistCommonSettings).toHaveBeenCalledWith({
      upstream_request_timeout_non_streaming_seconds: 10,
    });

    fireEvent.change(inputs[4], { target: { value: "12" } });
    fireEvent.blur(inputs[4], { target: { value: "12" } });
    expect(setProviderCooldownSeconds).toHaveBeenCalled();
    expect(onPersistCommonSettings).toHaveBeenCalledWith({ provider_cooldown_seconds: 12 });

    fireEvent.change(inputs[5], { target: { value: "120" } });
    fireEvent.blur(inputs[5], { target: { value: "120" } });
    expect(setProviderBaseUrlPingCacheTtlSeconds).toHaveBeenCalled();

    fireEvent.change(inputs[6], { target: { value: "6" } });
    fireEvent.blur(inputs[6], { target: { value: "6" } });
    expect(setCircuitBreakerFailureThreshold).toHaveBeenCalled();

    fireEvent.change(inputs[7], { target: { value: "31" } });
    fireEvent.blur(inputs[7], { target: { value: "31" } });
    expect(setCircuitBreakerOpenDurationMinutes).toHaveBeenCalled();
  });

  it("keeps retry policy details collapsed until opened and persists the global policy", async () => {
    const upstreamRetryPolicy = {
      ...DEFAULT_UPSTREAM_RETRY_POLICY,
      max_retries: 2,
      backoff_ms: 250,
    };
    const onPersistCommonSettings = vi
      .fn()
      .mockResolvedValue(createTestAppSettings({ upstream_retry_policy: upstreamRetryPolicy }));
    const setUpstreamRetryPolicy = vi.fn();

    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({ upstream_retry_policy: upstreamRetryPolicy }),
          onPersistCommonSettings,
          policies: {
            upstreamRetryPolicy,
            setUpstreamRetryPolicy,
            modelRoutingPolicy: DEFAULT_MODEL_ROUTING_POLICY,
            setModelRoutingPolicy: vi.fn(),
          },
        })}
      />
    );

    expect(screen.queryByText("HTTP 规则")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /熔断与重试/ }));
    expect(screen.getByText("HTTP 规则")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存重试策略" }));

    await waitFor(() =>
      expect(onPersistCommonSettings).toHaveBeenCalledWith({
        upstream_retry_policy: upstreamRetryPolicy,
      })
    );
    expect(setUpstreamRetryPolicy).toHaveBeenCalledWith(upstreamRetryPolicy);
  });

  it("shows readonly banner and disables settings controls", () => {
    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({ appSettings: createTestAppSettings() })}
        settingsReadErrorMessage="设置文件读取失败"
        settingsWriteBlocked
      />
    );

    expect(screen.getByText("设置文件读取失败")).toBeInTheDocument();
    expect(screen.getAllByRole("switch")[0]).toBeDisabled();
    expect(screen.getAllByRole("spinbutton")[0]).toBeDisabled();
  });

  it("tests proxy connectivity with the backend command", async () => {
    renderTab(<GatewayPolicyGeneralTab {...createDefaultTabProps()} />);

    expect(screen.getByText("上游代理")).toBeInTheDocument();

    const proxyUrlInput = screen.getByPlaceholderText("http://127.0.0.1:7890");
    expect(proxyUrlInput).toBeInTheDocument();

    fireEvent.change(proxyUrlInput, { target: { value: "http://127.0.0.1:7890" } });
    fireEvent.change(screen.getByPlaceholderText("proxy-user"), {
      target: { value: "proxy-user" },
    });
    fireEvent.change(screen.getByPlaceholderText("proxy-password"), {
      target: { value: "secret" },
    });

    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));

    await waitFor(() => {
      expect(mockGatewayUpstreamProxyTest).toHaveBeenCalledWith({
        proxyUrl: "http://127.0.0.1:7890",
        proxyUsername: "proxy-user",
        proxyPassword: "secret",
      });
    });
    expect(toast.success).toHaveBeenCalledWith("代理连接测试成功");
  });

  it("detects proxy exit ip with the backend command", async () => {
    renderTab(<GatewayPolicyGeneralTab {...createDefaultTabProps()} />);

    fireEvent.change(screen.getByPlaceholderText("http://127.0.0.1:7890"), {
      target: { value: "socks5://192.168.31.41:6153" },
    });
    fireEvent.change(screen.getByPlaceholderText("proxy-user"), {
      target: { value: "proxy-user" },
    });
    fireEvent.change(screen.getByPlaceholderText("proxy-password"), {
      target: { value: "secret" },
    });

    fireEvent.click(screen.getByRole("button", { name: "检测出口 IP" }));

    await waitFor(() => {
      expect(mockGatewayUpstreamProxyDetectIp).toHaveBeenCalledWith({
        proxyUrl: "socks5://192.168.31.41:6153",
        proxyUsername: "proxy-user",
        proxyPassword: "secret",
      });
    });
    expect(toast.success).toHaveBeenCalledWith("代理出口 IP: 203.0.113.42");
  });

  it("shows error when enabling proxy without URL", async () => {
    renderTab(<GatewayPolicyGeneralTab {...createDefaultTabProps()} />);

    const switches = screen.getAllByRole("switch");
    const proxySwitch =
      switches.find((s) => s.closest("[data-testid]")?.textContent?.includes("上游代理")) ??
      switches[switches.length - 1];
    fireEvent.click(proxySwitch);

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith("请先输入代理地址");
    });
  });

  it("rejects invalid proxy protocol before enabling", async () => {
    const onPersistCommonSettings = vi.fn();

    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({
            upstream_proxy_enabled: false,
            upstream_proxy_url: "ftp://proxy.example.com:21",
          }),
          onPersistCommonSettings,
        })}
      />
    );

    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[switches.length - 1]);

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith("代理地址协议仅支持 http/https/socks5/socks5h");
    });
    expect(onPersistCommonSettings).not.toHaveBeenCalled();
  });

  it("rejects invalid proxy protocol before running test command", async () => {
    renderTab(<GatewayPolicyGeneralTab {...createDefaultTabProps()} />);

    fireEvent.change(screen.getByPlaceholderText("http://127.0.0.1:7890"), {
      target: { value: "ftp://proxy.example.com:21" },
    });

    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith("代理地址协议仅支持 http/https/socks5/socks5h");
    });
    expect(mockGatewayUpstreamProxyTest).not.toHaveBeenCalled();
  });

  it("handles proxy connectivity failure on test", async () => {
    mockGatewayUpstreamProxyTest.mockRejectedValue(new Error("connection refused"));

    renderTab(<GatewayPolicyGeneralTab {...createDefaultTabProps()} />);

    fireEvent.change(screen.getByPlaceholderText("http://127.0.0.1:7890"), {
      target: { value: "socks5://bad-proxy:1080" },
    });

    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("代理连接测试失败"));
    });
  });

  it("handles proxy exit ip detection failure", async () => {
    mockGatewayUpstreamProxyDetectIp.mockRejectedValue(new Error("request timed out"));

    renderTab(<GatewayPolicyGeneralTab {...createDefaultTabProps()} />);

    fireEvent.change(screen.getByPlaceholderText("http://127.0.0.1:7890"), {
      target: { value: "socks5://bad-proxy:1080" },
    });

    fireEvent.click(screen.getByRole("button", { name: "检测出口 IP" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("代理出口 IP 检测失败"));
    });
  });

  it("handles proxy URL blur update through persisted settings", async () => {
    const onPersistCommonSettings = vi.fn().mockResolvedValue(
      createTestAppSettings({
        upstream_proxy_enabled: true,
        upstream_proxy_url: "http://127.0.0.1:7890",
      })
    );

    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({
            upstream_proxy_enabled: true,
            upstream_proxy_url: "socks5://old-proxy:1080",
          }),
          onPersistCommonSettings,
        })}
      />
    );

    const proxyUrlInput = screen.getByDisplayValue("socks5://old-proxy:1080");
    fireEvent.change(proxyUrlInput, { target: { value: "http://127.0.0.1:7890" } });
    fireEvent.blur(proxyUrlInput);

    await waitFor(() => {
      expect(onPersistCommonSettings).toHaveBeenCalledWith({
        upstream_proxy_url: "http://127.0.0.1:7890",
        upstream_proxy_username: "",
        upstream_proxy_password: { mode: "preserve" },
      });
    });
    expect(toast.success).toHaveBeenCalledWith("代理地址已更新");
  });

  it("persists proxy credentials through common settings", async () => {
    const onPersistCommonSettings = vi.fn().mockResolvedValue(
      createTestAppSettings({
        upstream_proxy_enabled: true,
        upstream_proxy_url: "http://127.0.0.1:7890",
        upstream_proxy_username: "proxy-user",
        upstream_proxy_password_configured: true,
      })
    );

    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({
            upstream_proxy_enabled: true,
            upstream_proxy_url: "http://127.0.0.1:7890",
            upstream_proxy_username: "",
            upstream_proxy_password_configured: true,
          }),
          onPersistCommonSettings,
        })}
      />
    );

    fireEvent.change(screen.getByPlaceholderText("proxy-user"), {
      target: { value: " proxy-user " },
    });
    fireEvent.change(screen.getByPlaceholderText("留空表示保留已保存密码"), {
      target: { value: "secret" },
    });
    fireEvent.blur(screen.getByPlaceholderText("留空表示保留已保存密码"));

    await waitFor(() => {
      expect(onPersistCommonSettings).toHaveBeenCalledWith({
        upstream_proxy_url: "http://127.0.0.1:7890",
        upstream_proxy_username: "proxy-user",
        upstream_proxy_password: { mode: "replace", value: "secret" },
      });
    });
    expect(toast.success).toHaveBeenCalledWith("代理认证信息已更新");
  });

  it("rejects oversized proxy username before persisting", async () => {
    const onPersistCommonSettings = vi.fn();

    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({
            upstream_proxy_enabled: true,
            upstream_proxy_url: "http://127.0.0.1:7890",
          }),
          onPersistCommonSettings,
        })}
      />
    );

    const usernameInput = screen.getByPlaceholderText("proxy-user");
    fireEvent.change(usernameInput, { target: { value: "x".repeat(257) } });
    fireEvent.blur(usernameInput);

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith("代理用户名必须 <= 256 字符");
    });
    expect(onPersistCommonSettings).not.toHaveBeenCalled();
  });

  it("prevents clearing proxy URL when proxy is enabled", async () => {
    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({
            upstream_proxy_enabled: true,
            upstream_proxy_url: "http://127.0.0.1:7890",
          }),
        })}
      />
    );

    const proxyUrlInput = screen.getByDisplayValue("http://127.0.0.1:7890");
    fireEvent.change(proxyUrlInput, { target: { value: "" } });
    fireEvent.blur(proxyUrlInput);

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith("代理已启用时地址不能为空");
    });
  });

  it("successfully enables proxy with valid URL", async () => {
    const onPersistCommonSettings = vi.fn().mockResolvedValue(
      createTestAppSettings({
        upstream_proxy_enabled: true,
        upstream_proxy_url: "http://127.0.0.1:7890",
      })
    );

    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({
            upstream_proxy_enabled: false,
            upstream_proxy_url: "http://127.0.0.1:7890",
          }),
          onPersistCommonSettings,
        })}
      />
    );

    const switches = screen.getAllByRole("switch");
    const proxySwitch = switches[switches.length - 1];
    fireEvent.click(proxySwitch);

    await waitFor(() => {
      expect(onPersistCommonSettings).toHaveBeenCalledWith({
        upstream_proxy_enabled: true,
        upstream_proxy_url: "http://127.0.0.1:7890",
        upstream_proxy_username: "",
        upstream_proxy_password: { mode: "preserve" },
      });
    });
    expect(toast.success).toHaveBeenCalledWith("代理已启用");
  });

  it("disables proxy successfully", async () => {
    const onPersistCommonSettings = vi.fn().mockResolvedValue(
      createTestAppSettings({
        upstream_proxy_enabled: false,
        upstream_proxy_url: "http://127.0.0.1:7890",
      })
    );

    renderTab(
      <GatewayPolicyGeneralTab
        {...createDefaultTabProps({
          appSettings: createTestAppSettings({
            upstream_proxy_enabled: true,
            upstream_proxy_url: "http://127.0.0.1:7890",
          }),
          onPersistCommonSettings,
        })}
      />
    );

    const switches = screen.getAllByRole("switch");
    const proxySwitch = switches[switches.length - 1];
    fireEvent.click(proxySwitch);

    await waitFor(() => {
      expect(onPersistCommonSettings).toHaveBeenCalledWith({
        upstream_proxy_enabled: false,
        upstream_proxy_url: "http://127.0.0.1:7890",
        upstream_proxy_username: "",
        upstream_proxy_password: { mode: "preserve" },
      });
    });
    expect(toast.success).toHaveBeenCalledWith("代理已禁用");
  });
});
