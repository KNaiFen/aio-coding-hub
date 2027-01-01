import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { IQ_TEST_PROGRESS_EVENT_NAME } from "../../../constants/iqTest";
import {
  clearTauriEventListeners,
  emitTauriEvent,
  tauriInvoke,
} from "../../../test/mocks/tauri";
import { clearTauriRuntime, setTauriRuntime } from "../../../test/utils/tauriRuntime";
import {
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useProviderIqConfigQuery,
  useProviderIqFingerprintRunMutation,
  useProviderIqFingerprintRunsQuery,
  useProviderIqFingerprintRunSetProtectedMutation,
} from "../../../query/iqTest";
import type {
  IqFingerprintBankStatus,
  ProviderIqConfig,
  ProviderIqFingerprintRunDetail,
} from "../../../services/providers/iqTest";
import type { ProviderSummary } from "../../../services/providers/providers";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { IqFingerprintPane } from "../IqFingerprintPane";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../query/iqTest", () => ({
  useIqFingerprintBankStatusQuery: vi.fn(),
  useIqFingerprintBankSyncMutation: vi.fn(),
  useIqGlobalSettingsQuery: vi.fn(),
  useProviderIqConfigQuery: vi.fn(),
  useProviderIqFingerprintRunsQuery: vi.fn(),
  useProviderIqFingerprintRunMutation: vi.fn(),
  useProviderIqFingerprintRunSetProtectedMutation: vi.fn(),
}));

const PROVIDER: ProviderSummary = {
  id: 7,
  provider_uuid: "77777777-7777-4777-8777-777777777777",
  cli_key: "claude",
  name: "Test Fingerprint Provider",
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
  availability_test_model: "claude-sonnet-4",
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
};

const BANK_SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const READY_BANK: IqFingerprintBankStatus = {
  ready: true,
  modelCount: 48,
  models: [],
  builtAt: "2026-04-12",
  sha256: BANK_SHA,
};

const NOT_READY_BANK: IqFingerprintBankStatus = {
  ready: false,
  modelCount: 0,
  models: [],
  builtAt: null,
  sha256: null,
};

const DEFAULT_CONFIG: ProviderIqConfig = {
  providerId: 7,
  enabled: true,
  normalIntervalMinutes: 60,
  abnormalIntervalMinutes: 10,
  testModel: "claude-sonnet-4.5",
  fingerprintExpectedTarget: null,
  fingerprintMinConfidence: 85,
  suiteMode: "all",
  caseUuids: [],
  roundRobinCursor: 0,
  judgeProviderUuid: null,
  judgeModel: null,
  quarantineEnabled: false,
  quarantineTriggerLevel: "fail_only",
  quarantineConsecutiveFailures: 1,
  quarantineMaxDurationMinutes: 0,
  dailyMaxRuns: 24,
  quietHoursStart: null,
  quietHoursEnd: null,
  reasoningEffort: "xhigh",
  clientSimulationMode: "match_cli",
  updatedAt: 1,
};

const SCORED_RUN: ProviderIqFingerprintRunDetail = {
  id: 301,
  providerId: 7,
  createdAtMs: Date.UTC(2026, 3, 12, 10, 30, 0),
  testedModel: "claude-sonnet-4.5",
  responseModel: "claude-haiku-4.5-alias",
  predictedModel: "claude-haiku-4.5",
  confidence: 0.842,
  decision: "scored",
  error: null,
  topK: [
    {
      modelId: "claude-haiku-4.5",
      modelName: "Claude Haiku 4.5",
      familyId: "claude",
      familyName: "Anthropic Claude",
      score: 4.12,
      probability: 0.842,
    },
    {
      modelId: "claude-sonnet-4.5",
      modelName: "Claude Sonnet 4.5",
      familyId: "claude",
      familyName: "Anthropic Claude",
      score: 2.05,
      probability: 0.114,
    },
  ],
  samples: [
    {
      challengeId: "chal-alpha",
      expectedCount: 300,
      parsedCount: 298,
      outOfRangeCount: 0,
      accepted: true,
      responseModel: "claude-haiku-4.5-alias",
      finishReason: "stop",
      usage: {
        inputTokens: 120,
        outputTokens: 640,
        reasoningTokens: 0,
        cacheReadTokens: 0,
        totalTokens: 760,
      },
      error: null,
    },
    {
      challengeId: "chal-beta",
      expectedCount: 310,
      parsedCount: 120,
      outOfRangeCount: 4,
      accepted: false,
      responseModel: "claude-haiku-4.5-alias",
      finishReason: "max_tokens",
      usage: {
        inputTokens: 120,
        outputTokens: 280,
        reasoningTokens: 12,
        cacheReadTokens: 0,
        totalTokens: 400,
      },
      error: null,
    },
    {
      challengeId: "chal-gamma",
      expectedCount: 320,
      parsedCount: 0,
      outOfRangeCount: 0,
      accepted: false,
      responseModel: null,
      finishReason: null,
      usage: null,
      error: "上游连接超时",
    },
  ],
  bankVersion: "2026-04-12",
  bankSha256: BANK_SHA,
  totalTokens: 1160,
  isProtected: false,
};

const PARTIAL_RUN: ProviderIqFingerprintRunDetail = {
  ...SCORED_RUN,
  id: 302,
  createdAtMs: Date.UTC(2026, 3, 12, 9, 15, 0),
  responseModel: "claude-sonnet-4.5",
  predictedModel: "gpt-5",
  confidence: null,
  decision: "partial",
  topK: [
    {
      modelId: "gpt-5",
      modelName: "GPT-5",
      familyId: "openai",
      familyName: "OpenAI",
      score: 3.45,
      probability: null,
    },
    {
      modelId: "gpt-4.1",
      modelName: "GPT-4.1",
      familyId: "openai",
      familyName: "OpenAI",
      score: 1.95,
      probability: null,
    },
  ],
  isProtected: true,
};

function renderPane(provider: ProviderSummary = PROVIDER) {
  const client = createTestQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <IqFingerprintPane provider={provider} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
    data: READY_BANK,
    isLoading: false,
    isSuccess: true,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useIqFingerprintBankStatusQuery>);
  vi.mocked(useIqFingerprintBankSyncMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(READY_BANK),
  } as unknown as ReturnType<typeof useIqFingerprintBankSyncMutation>);
  vi.mocked(useIqGlobalSettingsQuery).mockReturnValue({
    data: {
      defaultJudgeProviderUuid: null,
      defaultJudgeModel: null,
      retentionDays: 7,
      maxArtifactsPerProvider: 30,
      fingerprintAutoSyncEnabled: true,
      fingerprintLastSyncCheckAt: null,
      fingerprintConcurrency: 3,
      updatedAt: 1,
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useIqGlobalSettingsQuery>);
  vi.mocked(useProviderIqConfigQuery).mockReturnValue({
    data: DEFAULT_CONFIG,
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useProviderIqConfigQuery>);
  vi.mocked(useProviderIqFingerprintRunsQuery).mockReturnValue({
    data: [],
    isLoading: false,
    isSuccess: true,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useProviderIqFingerprintRunsQuery>);
  vi.mocked(useProviderIqFingerprintRunMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(SCORED_RUN),
  } as unknown as ReturnType<typeof useProviderIqFingerprintRunMutation>);
  vi.mocked(useProviderIqFingerprintRunSetProtectedMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as unknown as ReturnType<typeof useProviderIqFingerprintRunSetProtectedMutation>);
});

describe("pages/providers/IqFingerprintPane", () => {
  it("renders undownloaded and ready bank states and calls sync with expected force flag", async () => {
    const syncMutate = vi.fn().mockResolvedValue(READY_BANK);
    vi.mocked(useIqFingerprintBankSyncMutation).mockReturnValue({
      isPending: false,
      mutateAsync: syncMutate,
    } as unknown as ReturnType<typeof useIqFingerprintBankSyncMutation>);
    vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
      data: NOT_READY_BANK,
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useIqFingerprintBankStatusQuery>);

    const { rerender } = renderPane();
    const strip = screen.getByTestId("fingerprint-bank-strip");
    expect(strip).toHaveTextContent("未下载参考指纹库");
    expect(strip).toHaveTextContent("通过应用代理下载，不上传用户数据");

    fireEvent.click(within(strip).getByRole("button", { name: "同步参考库" }));
    await waitFor(() => expect(syncMutate).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith("参考指纹库已同步");

    vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
      data: READY_BANK,
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useIqFingerprintBankStatusQuery>);

    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <IqFingerprintPane provider={PROVIDER} />
      </QueryClientProvider>
    );

    const readyStrip = screen.getByTestId("fingerprint-bank-strip");
    expect(readyStrip).toHaveTextContent("已就绪");
    expect(readyStrip).toHaveTextContent("48");
    expect(readyStrip).toHaveTextContent("2026-04-12");
    expect(readyStrip).toHaveTextContent("SHA 0123456789ab…");
    expect(within(readyStrip).getByTitle(BANK_SHA)).toBeInTheDocument();

    fireEvent.click(within(readyStrip).getByRole("button", { name: "强制更新" }));
    await waitFor(() => expect(syncMutate).toHaveBeenCalledWith(true));
    expect(toast).toHaveBeenCalledWith("参考指纹库已强制更新");
  });

  it("degrades gracefully when desktop runtime returns null", () => {
    vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
      data: null,
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useIqFingerprintBankStatusQuery>);
    vi.mocked(useProviderIqFingerprintRunsQuery).mockReturnValue({
      data: null,
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunsQuery>);

    renderPane();

    expect(screen.getByText("仅桌面应用支持参考指纹库与离线检测")).toBeInTheDocument();
    expect(screen.getByText("仅桌面应用支持模型指纹检测历史")).toBeInTheDocument();
    expect(screen.getByText("桌面端专用功能")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "同步参考库" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "开始 3 采样检测" })).toBeDisabled();
  });

  it("submits normalized modelOverride, reflects read-only provider config, and displays scored detail", async () => {
    const runMutate = vi.fn().mockResolvedValue(SCORED_RUN);
    vi.mocked(useProviderIqFingerprintRunMutation).mockReturnValue({
      isPending: false,
      mutateAsync: runMutate,
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunMutation>);

    renderPane();

    expect(screen.getByText("模拟 CLI")).toBeInTheDocument();
    expect(screen.getByLabelText("指纹检测思考强度")).toHaveTextContent("沿用配置（极高）");
    expect(screen.getByPlaceholderText("claude-sonnet-4.5")).toBeInTheDocument();

    // Empty input submits null modelOverride, default concurrencyOverride=3, and null reasoningEffortOverride
    fireEvent.click(screen.getByRole("button", { name: "开始 3 采样检测" }));
    await waitFor(() =>
      expect(runMutate).toHaveBeenCalledWith({
        providerId: 7,
        modelOverride: null,
        concurrencyOverride: 3,
        reasoningEffortOverride: null,
      })
    );

    // Newly created run is focused immediately with comparison, Top-5 bars, and 3 sample rows
    const comparison = within(
      await screen.findByRole("region", { name: "声称模型与预测模型对照" })
    );
    expect(screen.getAllByText("已评分")).toHaveLength(2);
    expect(screen.getByText("与请求不同")).toBeInTheDocument();
    expect(comparison.getByText("claude-sonnet-4.5")).toBeInTheDocument();
    expect(comparison.getByText("claude-haiku-4.5-alias")).toBeInTheDocument();
    expect(comparison.getByText("Claude Haiku 4.5")).toBeInTheDocument();

    const topSection = within(screen.getByRole("region", { name: "Top-5 候选相似度" }));
    expect(topSection.getByText("校准概率")).toBeInTheDocument();
    expect(topSection.getByText("84.2%")).toBeInTheDocument();
    expect(topSection.getByText("11.4%")).toBeInTheDocument();

    const sampleSection = within(screen.getByRole("region", { name: "采样明细" }));
    expect(sampleSection.getByText("有效 1 / 3")).toBeInTheDocument();
    expect(sampleSection.getByText("chal-alpha")).toBeInTheDocument();
    expect(sampleSection.getByText("chal-beta")).toBeInTheDocument();
    expect(sampleSection.getByText("越界 4")).toBeInTheDocument();
    expect(sampleSection.getByText("截断 · max_tokens")).toBeInTheDocument();
    expect(sampleSection.getByText("chal-gamma")).toBeInTheDocument();
    expect(sampleSection.getByRole("alert")).toHaveTextContent("上游连接超时");

    // Trimmed non-empty override, custom concurrency, and reasoning effort override are forwarded verbatim
    fireEvent.change(screen.getByLabelText("被测模型"), {
      target: { value: "  claude-opus-4  " },
    });
    fireEvent.change(screen.getByLabelText("指纹采样并发数"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("指纹检测思考强度"), {
      target: { value: "low" },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始 3 采样检测" }));
    await waitFor(() =>
      expect(runMutate).toHaveBeenLastCalledWith({
        providerId: 7,
        modelOverride: "claude-opus-4",
        concurrencyOverride: 2,
        reasoningEffortOverride: "low",
      })
    );
  });

  it("blocks invalid modelOverride control characters and surfaces run pending/error states", async () => {
    const runMutate = vi.fn().mockRejectedValue(new Error("上游返回 502"));
    vi.mocked(useProviderIqFingerprintRunMutation).mockReturnValue({
      isPending: false,
      mutateAsync: runMutate,
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunMutation>);

    const { rerender } = renderPane();
    const input = screen.getByLabelText("被测模型");
    fireEvent.change(input, { target: { value: "bad\u0000model" } });
    expect(screen.getByText("不能包含控制字符")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始 3 采样检测" })).toBeDisabled();

    fireEvent.change(input, { target: { value: "claude-opus-4" } });
    fireEvent.click(screen.getByRole("button", { name: "开始 3 采样检测" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("检测失败：上游返回 502");

    vi.mocked(useProviderIqFingerprintRunMutation).mockReturnValue({
      isPending: true,
      mutateAsync: runMutate,
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunMutation>);
    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <IqFingerprintPane provider={PROVIDER} />
      </QueryClientProvider>
    );
    expect(screen.getByRole("button", { name: "采样检测中…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "强制更新" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("正在执行 3 次采样并离线分析");
  });

  it("switches history runs without nested buttons and toggles protection locks", async () => {
    const protectMutate = vi.fn().mockResolvedValue(true);
    vi.mocked(useProviderIqFingerprintRunsQuery).mockReturnValue({
      data: [SCORED_RUN, PARTIAL_RUN],
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunsQuery>);
    vi.mocked(useProviderIqFingerprintRunSetProtectedMutation).mockReturnValue({
      isPending: false,
      mutateAsync: protectMutate,
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunSetProtectedMutation>);

    renderPane();

    const history = screen.getByLabelText("指纹检测历史");
    // Ensure no button is nested inside another button
    expect(history.querySelector("button button")).toBeNull();

    const historyScope = within(history);
    fireEvent.click(historyScope.getByRole("button", { name: /部分采样有效/ }));
    expect(screen.getByText("未校准排序分")).toBeInTheDocument();
    expect(screen.getByText("3.45")).toBeInTheDocument();
    expect(screen.getByText(/仅部分采样有效/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "已保护" }));
    await waitFor(() =>
      expect(protectMutate).toHaveBeenCalledWith({
        providerId: 7,
        runId: 302,
        isProtected: false,
      })
    );
    expect(toast).toHaveBeenCalledWith("已取消指纹记录保护锁定");

    fireEvent.click(historyScope.getByRole("button", { name: "保护锁定该指纹记录" }));
    await waitFor(() =>
      expect(protectMutate).toHaveBeenLastCalledWith({
        providerId: 7,
        runId: 301,
        isProtected: true,
      })
    );
    expect(toast).toHaveBeenCalledWith("已保护锁定该指纹记录");
  });

  it("renders unscorable, not_model, error guidance and query retry actions", () => {
    const bankRefetch = vi.fn();
    const runsRefetch = vi.fn();
    const unscorableRun: ProviderIqFingerprintRunDetail = {
      ...SCORED_RUN,
      id: 401,
      decision: "unscorable",
      confidence: null,
      predictedModel: null,
      topK: [],
    };
    const notModelRun: ProviderIqFingerprintRunDetail = {
      ...SCORED_RUN,
      id: 402,
      decision: "not_model",
      confidence: null,
      predictedModel: null,
      topK: [],
    };
    const errorRun: ProviderIqFingerprintRunDetail = {
      ...SCORED_RUN,
      id: 403,
      decision: "error",
      confidence: null,
      predictedModel: null,
      topK: [],
      error: "三次采样请求均失败",
    };

    vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
      data: undefined,
      isLoading: false,
      isSuccess: false,
      isError: true,
      error: new Error("参考库状态异常"),
      refetch: bankRefetch,
    } as unknown as ReturnType<typeof useIqFingerprintBankStatusQuery>);
    vi.mocked(useProviderIqFingerprintRunsQuery).mockReturnValue({
      data: [unscorableRun, notModelRun, errorRun],
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: runsRefetch,
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunsQuery>);

    const { rerender } = renderPane();
    expect(screen.getByText(/读取参考库失败：参考库状态异常/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("fingerprint-bank-strip")).getByRole("button", { name: "重试" }));
    expect(bankRefetch).toHaveBeenCalledOnce();
    expect(screen.getByText(/有效采样不足，未能完成离线匹配/)).toBeInTheDocument();

    const history = within(screen.getByLabelText("指纹检测历史"));
    fireEvent.click(history.getByRole("button", { name: /数列特征不符/ }));
    expect(screen.getByText(/不符合典型语言模型特征/)).toBeInTheDocument();

    fireEvent.click(history.getByRole("button", { name: /检测失败/ }));
    expect(screen.getByText("三次采样请求均失败")).toBeInTheDocument();

    vi.mocked(useProviderIqFingerprintRunsQuery).mockReturnValue({
      data: undefined,
      isLoading: false,
      isSuccess: false,
      isError: true,
      error: new Error("历史读取超时"),
      refetch: runsRefetch,
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunsQuery>);
    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <IqFingerprintPane provider={PROVIDER} />
      </QueryClientProvider>
    );
    expect(screen.getByText(/读取历史失败：历史读取超时/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByLabelText("指纹检测历史")).getByRole("button", { name: "重试" }));
    expect(runsRefetch).toHaveBeenCalledOnce();
  });

  it("displays live 3-sample progress events with streaming trace telemetry and settles on completion", async () => {
    vi.useFakeTimers();
    setTauriRuntime();
    const baseTime = new Date("2026-12-24T04:10:00.000Z").getTime();
    vi.setSystemTime(baseTime);

    tauriInvoke.mockImplementation(async (command) => {
      if (command === "active_request_logs_snapshot") {
        return [
          {
            trace_id: "trace-fp-sample-2",
            cli_key: "claude",
            session_id: null,
            method: "POST",
            path: "/v1/messages",
            query: null,
            requested_model: "claude-sonnet-4.5",
            special_settings_json: null,
            internal_source: "iq_fingerprint",
            created_at_ms: baseTime,
            last_activity_ms: baseTime,
            current_attempt: null,
            live_phase: "streaming",
            upload_sent_bytes: null,
            upload_total_bytes: null,
            stream_chunks: 8,
            stream_received_bytes: 2048,
            live_output_tokens: 512,
          },
        ];
      }
      return null;
    });

    let resolveRun: ((detail: ProviderIqFingerprintRunDetail) => void) | null = null;
    const runMutate = vi.fn().mockImplementation(
      () =>
        new Promise<ProviderIqFingerprintRunDetail>((resolve) => {
          resolveRun = resolve;
        })
    );
    vi.mocked(useProviderIqFingerprintRunMutation).mockReturnValue({
      isPending: false,
      mutateAsync: runMutate,
    } as unknown as ReturnType<typeof useProviderIqFingerprintRunMutation>);

    try {
      focusManager.setFocused(true);
      renderPane();
      await act(async () => {
        await Promise.resolve();
      });

      fireEvent.click(screen.getByRole("button", { name: "开始 3 采样检测" }));
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("准备中");

      await act(async () => {
        emitTauriEvent(IQ_TEST_PROGRESS_EVENT_NAME, {
          providerId: 7,
          kind: "fingerprint",
          phase: "sampling_fingerprint",
          stepIndex: 2,
          stepTotal: 3,
          stepLabel: "采样 2/3 · 模型指纹",
          startedAtMs: baseTime,
          activeTraceId: "trace-fp-sample-2",
          completedTokens: 320,
          done: false,
        });
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      const banner = screen.getByTestId("iq-live-progress-banner");
      expect(banner).toHaveTextContent("采样 2/3 · 模型指纹");
      expect(banner).toHaveTextContent("接收流中");
      expect(banner).toHaveTextContent("8 分片");
      expect(banner).toHaveTextContent("2.0 KB");
      expect(banner).toHaveTextContent("512 tok");
      expect(banner).toHaveTextContent("已耗 320 tok");
      expect(banner).toHaveTextContent("已耗时 0.2s");

      await act(async () => {
        emitTauriEvent(IQ_TEST_PROGRESS_EVENT_NAME, {
          providerId: 7,
          kind: "fingerprint",
          phase: "done",
          stepIndex: 3,
          stepTotal: 3,
          stepLabel: "模型指纹检测完成",
          startedAtMs: baseTime,
          activeTraceId: null,
          completedTokens: 1160,
          done: true,
        });
        resolveRun?.(SCORED_RUN);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("模型指纹检测完成");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("耗时 0.2s");
    } finally {
      focusManager.setFocused(undefined);
      clearTauriEventListeners();
      clearTauriRuntime();
      tauriInvoke.mockImplementation(async () => null);
      vi.useRealTimers();
    }
  });
});
