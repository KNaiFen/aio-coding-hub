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

const mockProvidersList = vi.fn();
const networkSettingsCardMock = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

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
  onOpenProxyTab?: () => void;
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
        overrides.appSettings === undefined ? createTestAppSettings() : overrides.appSettings,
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
      streamReasoningBuffer: { value: 0, setValue: vi.fn() },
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
    onOpenProxyTab: overrides.onOpenProxyTab,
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
        section="network"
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

  it("creates an upstream error response rule in dedicated error_rules section", async () => {
    const appSettings = createTestAppSettings();
    const onPersistCommonSettings = vi.fn().mockImplementation(async (patch) =>
      createTestAppSettings({
        ...patch,
        upstream_error_response_rules: patch.upstream_error_response_rules ?? [],
      })
    );
    renderTab(
      <GatewayPolicyGeneralTab
        section="error_rules"
        {...createDefaultTabProps({ appSettings, onPersistCommonSettings })}
      />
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
    renderTab(
      <GatewayPolicyGeneralTab section="error_rules" {...createDefaultTabProps({ appSettings })} />
    );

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

  it("wires switches, inputs and navigation actions across sections when available", () => {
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
    const setStreamInternalErrorReasoningBufferSeconds = vi.fn();
    const setUpstreamRequestTimeoutNonStreamingSeconds = vi.fn();
    const setProviderCooldownSeconds = vi.fn();
    const setProviderBaseUrlPingCacheTtlSeconds = vi.fn();
    const setCircuitBreakerFailureThreshold = vi.fn();
    const setCircuitBreakerOpenDurationMinutes = vi.fn();
    const blurOnEnter = vi.fn();

    const baseProps = createDefaultTabProps({
      appSettings: createTestAppSettings(),
      onPersistCommonSettings,
    });
    const fullProps: GatewayPolicyGeneralTabProps = {
      ...baseProps,
      rectifier: { draft: rectifier, saving: false, persist: onPersistRectifier },
      toggles: {
        ...baseProps.toggles,
        circuitBreakerNotice: {
          ...baseProps.toggles.circuitBreakerNotice,
          persist: onPersistCircuitBreakerNotice,
        },
        sessionReuse: {
          ...baseProps.toggles.sessionReuse,
          persist: onPersistSessionReuse,
        },
        codexSessionIdCompletion: {
          ...baseProps.toggles.codexSessionIdCompletion,
          persist: onPersistCodexSessionIdCompletion,
        },
        cacheAnomalyMonitor: {
          ...baseProps.toggles.cacheAnomalyMonitor,
          persist: onPersistCacheAnomalyMonitor,
        },
      },
      timeouts: {
        firstByte: {
          ...baseProps.timeouts.firstByte,
          setValue: setUpstreamFirstByteTimeoutSeconds,
        },
        streamErrorGuard: {
          ...baseProps.timeouts.streamErrorGuard,
          setValue: setStreamInternalErrorGuardMs,
        },
        streamReasoningBuffer: {
          ...baseProps.timeouts.streamReasoningBuffer,
          setValue: setStreamInternalErrorReasoningBufferSeconds,
        },
        streamIdle: {
          ...baseProps.timeouts.streamIdle,
          setValue: setUpstreamStreamIdleTimeoutSeconds,
        },
        nonStreaming: {
          ...baseProps.timeouts.nonStreaming,
          setValue: setUpstreamRequestTimeoutNonStreamingSeconds,
        },
      },
      circuitBreaker: {
        cooldown: {
          ...baseProps.circuitBreaker.cooldown,
          setValue: setProviderCooldownSeconds,
        },
        pingCacheTtl: {
          ...baseProps.circuitBreaker.pingCacheTtl,
          setValue: setProviderBaseUrlPingCacheTtlSeconds,
        },
        failureThreshold: {
          ...baseProps.circuitBreaker.failureThreshold,
          setValue: setCircuitBreakerFailureThreshold,
        },
        openDuration: {
          ...baseProps.circuitBreaker.openDuration,
          setValue: setCircuitBreakerOpenDurationMinutes,
        },
      },
      blurOnEnter,
    };

    // Rectifier section
    const { rerender } = renderTab(<GatewayPolicyGeneralTab section="rectifier" {...fullProps} />);
    const rectifierSwitches = screen.getAllByRole("switch");
    expect(rectifierSwitches.length).toBeGreaterThan(5);
    for (const el of rectifierSwitches) {
      fireEvent.click(el);
    }
    expect(onPersistRectifier).toHaveBeenCalled();
    expect(onPersistCodexSessionIdCompletion).toHaveBeenCalled();
    expect(
      screen.getByText(/仅为使用第三方 API Key.*官方 Anthropic 和 OAuth 请求会保留/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/独立搜索（alpha\/search）不参与补全，其兼容处理始终生效/)
    ).toBeInTheDocument();

    // Session & notifications section
    rerender(
      <MemoryRouter>
        <GatewayPolicyGeneralTab section="session" {...fullProps} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "打开控制台" }));
    expect(navigateMock).toHaveBeenCalledWith("/console");
    for (const el of screen.getAllByRole("switch")) {
      fireEvent.click(el);
    }
    expect(onPersistSessionReuse).toHaveBeenCalledWith(false);
    expect(onPersistCircuitBreakerNotice).toHaveBeenCalled();
    expect(onPersistCacheAnomalyMonitor).toHaveBeenCalled();
    expect(screen.getByText(CACHE_ANOMALY_MONITOR_GUIDE_COPY.overview)).toBeInTheDocument();
    expect(screen.getByText(CACHE_ANOMALY_MONITOR_GUIDE_COPY.thresholds)).toBeInTheDocument();

    // Network & timeouts section
    rerender(
      <MemoryRouter>
        <GatewayPolicyGeneralTab section="network" {...fullProps} />
      </MemoryRouter>
    );
    expect(
      screen.getByText(/Codex Responses SSE.*心跳和空状态事件不会延长等待/)
    ).toBeInTheDocument();
    expect(screen.getByText("思考期错误缓冲上限（0=禁用）")).toBeInTheDocument();
    expect(
      screen.getByText(/1 MiB 缓存上限.*0 表示禁用（不增加首字延迟）/)
    ).toBeInTheDocument();
    const timeoutInputs = screen.getAllByRole("spinbutton");
    expect(timeoutInputs).toHaveLength(5);

    fireEvent.keyDown(timeoutInputs[0], { key: "Enter" });
    expect(blurOnEnter).toHaveBeenCalled();

    fireEvent.change(timeoutInputs[0], { target: { value: "5" } });
    fireEvent.blur(timeoutInputs[0], { target: { value: "5" } });
    expect(setUpstreamFirstByteTimeoutSeconds).toHaveBeenCalled();
    expect(onPersistCommonSettings).toHaveBeenCalledWith({
      upstream_first_byte_timeout_seconds: 5,
    });

    fireEvent.change(timeoutInputs[1], { target: { value: "750" } });
    fireEvent.blur(timeoutInputs[1], { target: { value: "750" } });
    expect(setStreamInternalErrorGuardMs).toHaveBeenCalledWith(750);
    expect(onPersistCommonSettings).toHaveBeenCalledWith({
      stream_internal_error_guard_ms: 750,
    });
    fireEvent.change(timeoutInputs[1], { target: { value: "5001" } });
    fireEvent.blur(timeoutInputs[1], { target: { value: "5001" } });
    expect(toast).toHaveBeenCalledWith("流内部错误观察窗口必须为 0-5000 毫秒");
    expect(setStreamInternalErrorGuardMs).toHaveBeenCalledWith(500);

    fireEvent.change(timeoutInputs[2], { target: { value: "15" } });
    fireEvent.blur(timeoutInputs[2], { target: { value: "15" } });
    expect(setStreamInternalErrorReasoningBufferSeconds).toHaveBeenCalledWith(15);
    expect(onPersistCommonSettings).toHaveBeenCalledWith({
      stream_internal_error_reasoning_buffer_seconds: 15,
    });
    setStreamInternalErrorReasoningBufferSeconds.mockClear();
    fireEvent.change(timeoutInputs[2], { target: { value: "61" } });
    fireEvent.blur(timeoutInputs[2], { target: { value: "61" } });
    expect(toast).toHaveBeenCalledWith("思考期错误缓冲上限必须为 0-60 秒");
    expect(setStreamInternalErrorReasoningBufferSeconds).toHaveBeenLastCalledWith(0);
    expect(onPersistCommonSettings).not.toHaveBeenCalledWith({
      stream_internal_error_reasoning_buffer_seconds: 61,
    });
    setStreamInternalErrorReasoningBufferSeconds.mockClear();
    vi.mocked(toast).mockClear();
    fireEvent.change(timeoutInputs[2], { target: { value: "-1" } });
    fireEvent.blur(timeoutInputs[2], { target: { value: "-1" } });
    expect(toast).toHaveBeenCalledWith("思考期错误缓冲上限必须为 0-60 秒");
    expect(setStreamInternalErrorReasoningBufferSeconds).toHaveBeenLastCalledWith(0);
    expect(onPersistCommonSettings).not.toHaveBeenCalledWith({
      stream_internal_error_reasoning_buffer_seconds: -1,
    });

    fireEvent.change(timeoutInputs[3], { target: { value: "-1" } });
    fireEvent.blur(timeoutInputs[3], { target: { value: "-1" } });
    expect(toast).toHaveBeenCalledWith("上游流式空闲超时必须为 0（禁用）或 60-3600 秒");
    expect(setUpstreamStreamIdleTimeoutSeconds).toHaveBeenCalled();

    fireEvent.change(timeoutInputs[4], { target: { value: "10" } });
    fireEvent.blur(timeoutInputs[4], { target: { value: "10" } });
    expect(setUpstreamRequestTimeoutNonStreamingSeconds).toHaveBeenCalled();
    expect(onPersistCommonSettings).toHaveBeenCalledWith({
      upstream_request_timeout_non_streaming_seconds: 10,
    });

    // Retry & circuit breaker section
    rerender(
      <MemoryRouter>
        <GatewayPolicyGeneralTab section="retry" {...fullProps} />
      </MemoryRouter>
    );
    const cbInputs = screen.getAllByRole("spinbutton");
    expect(cbInputs.length).toBeGreaterThanOrEqual(4);

    fireEvent.change(cbInputs[0], { target: { value: "12" } });
    fireEvent.blur(cbInputs[0], { target: { value: "12" } });
    expect(setProviderCooldownSeconds).toHaveBeenCalled();
    expect(onPersistCommonSettings).toHaveBeenCalledWith({ provider_cooldown_seconds: 12 });

    fireEvent.change(cbInputs[1], { target: { value: "120" } });
    fireEvent.blur(cbInputs[1], { target: { value: "120" } });
    expect(setProviderBaseUrlPingCacheTtlSeconds).toHaveBeenCalled();

    fireEvent.change(cbInputs[2], { target: { value: "6" } });
    fireEvent.blur(cbInputs[2], { target: { value: "6" } });
    expect(setCircuitBreakerFailureThreshold).toHaveBeenCalled();

    fireEvent.change(cbInputs[3], { target: { value: "31" } });
    fireEvent.blur(cbInputs[3], { target: { value: "31" } });
    expect(setCircuitBreakerOpenDurationMinutes).toHaveBeenCalled();
  });

  it("renders retry policy directly in dedicated retry section and persists the global policy", async () => {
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
        section="retry"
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
    const { rerender } = renderTab(
      <GatewayPolicyGeneralTab
        section="rectifier"
        {...createDefaultTabProps({ appSettings: createTestAppSettings() })}
        settingsReadErrorMessage="设置文件读取失败"
        settingsWriteBlocked
      />
    );

    expect(screen.getByText("设置文件读取失败")).toBeInTheDocument();
    expect(screen.getAllByRole("switch")[0]).toBeDisabled();

    rerender(
      <MemoryRouter>
        <GatewayPolicyGeneralTab
          section="network"
          {...createDefaultTabProps({ appSettings: createTestAppSettings() })}
          settingsReadErrorMessage="设置文件读取失败"
          settingsWriteBlocked
        />
      </MemoryRouter>
    );
    expect(screen.getAllByRole("spinbutton")[0]).toBeDisabled();
  });

  it("routes users from the outbound proxy hint row to the proxy management tab", () => {
    const onOpenProxyTab = vi.fn();
    renderTab(
      <GatewayPolicyGeneralTab section="network" {...createDefaultTabProps({ onOpenProxyTab })} />
    );

    expect(screen.getByText("出站代理")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前往代理管理" }));

    expect(onOpenProxyTab).toHaveBeenCalledTimes(1);
  });
});
