import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  useActiveIqRunsQuery,
  useGlobalIqArtifactsQuery,
  useGlobalIqRunsQuery,
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useIqGlobalSettingsSetMutation,
  useIqTestCaseDeleteMutation,
  useIqTestCaseSetReferenceMutation,
  useIqTestCaseUpsertMutation,
  useIqTestCasesQuery,
  useIqTestEventsInvalidation,
  useProviderIqArtifactSetProtectedMutation,
  useProviderIqRunDetailQuery,
  useProviderIqRunRetestMutation,
  useProviderIqRunSetProtectedMutation,
} from "../../query/iqTest";
import {
  providerIqArtifactPreviewUrlGet,
  type ActiveIqRunSnapshot,
  type GlobalIqArtifactView,
  type GlobalIqRunSummary,
  type IqFingerprintBankStatus,
  type IqGlobalSettings,
  type IqRunProgressEvent,
  type IqTestCase,
  type ProviderIqRunDetail,
} from "../../services/providers/iqTest";
import type { ActiveRequest } from "../../services/gateway/activeRequests";
import { tauriInvoke } from "../../test/mocks/tauri";
import { providersList, type ProviderSummary } from "../../services/providers/providers";
import { createTestQueryClient } from "../../test/utils/reactQuery";
import { IqTestsPage } from "../IqTestsPage";

const progressListenerRef = vi.hoisted<{
  current: ((payload: IqRunProgressEvent) => void | Promise<void>) | null;
}>(() => ({ current: null }));

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../query/iqTest", () => ({
  useActiveIqRunsQuery: vi.fn(),
  useGlobalIqRunsQuery: vi.fn(),
  useGlobalIqArtifactsQuery: vi.fn(),
  useProviderIqRunDetailQuery: vi.fn(),
  useProviderIqRunRetestMutation: vi.fn(),
  useProviderIqRunSetProtectedMutation: vi.fn(),
  useProviderIqArtifactSetProtectedMutation: vi.fn(),
  useIqTestCasesQuery: vi.fn(),
  useIqTestCaseUpsertMutation: vi.fn(),
  useIqTestCaseDeleteMutation: vi.fn(),
  useIqTestCaseSetReferenceMutation: vi.fn(),
  useIqGlobalSettingsQuery: vi.fn(),
  useIqGlobalSettingsSetMutation: vi.fn(),
  useIqFingerprintBankStatusQuery: vi.fn(),
  useIqFingerprintBankSyncMutation: vi.fn(),
  useIqTestEventsInvalidation: vi.fn(),
}));
vi.mock("../../services/providers/providers", () => ({
  providersList: vi.fn(),
}));
vi.mock("../../services/providers/iqTest", () => ({
  providerIqArtifactPreviewUrlGet: vi.fn(),
  listenIqRunProgress: vi.fn(
    async (handler: (payload: IqRunProgressEvent) => void | Promise<void>) => {
      progressListenerRef.current = handler;
      return () => {
        if (progressListenerRef.current === handler) {
          progressListenerRef.current = null;
        }
      };
    }
  ),
}));

const CLAUDE_PROVIDER: ProviderSummary = {
  id: 1,
  provider_uuid: "uuid-claude-1",
  cli_key: "claude",
  name: "官方直连",
  base_urls: ["https://api.anthropic.com"],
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
};

const CODEX_PROVIDER: ProviderSummary = {
  ...CLAUDE_PROVIDER,
  id: 2,
  provider_uuid: "uuid-codex-2",
  cli_key: "codex",
  name: "中转站 A",
};

const GLOBAL_RUN_ONE: GlobalIqRunSummary = {
  providerName: "官方直连",
  cliKey: "claude",
  summary: {
    id: 101,
    providerId: 1,
    traceId: "trace-101",
    triggerSource: "manual",
    startedAtMs: Date.UTC(2026, 11, 24, 3, 0, 0),
    finishedAtMs: Date.UTC(2026, 11, 24, 3, 0, 4, 200),
    testedModel: "claude-sonnet-4",
    overallVerdict: "pass",
    overallScore: 95,
    summary: "全部题项通过",
    hasVisualArtifact: true,
    inputTokens: 120,
    outputTokens: 80,
    reasoningTokens: 20,
    cacheReadTokens: 0,
    totalTokens: 200,
    isProtected: false,
  },
};

const GLOBAL_RUN_TWO: GlobalIqRunSummary = {
  providerName: "中转站 A",
  cliKey: "codex",
  summary: {
    id: 102,
    providerId: 2,
    traceId: "trace-102",
    triggerSource: "scheduled",
    startedAtMs: Date.UTC(2026, 11, 24, 2, 30, 0),
    finishedAtMs: Date.UTC(2026, 11, 24, 2, 30, 6),
    testedModel: "gpt-5",
    overallVerdict: "degraded",
    overallScore: 58,
    summary: "疑似降智",
    hasVisualArtifact: false,
    inputTokens: 200,
    outputTokens: 100,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 300,
    isProtected: true,
  },
};

const RUN_DETAIL_101: ProviderIqRunDetail = {
  summary: GLOBAL_RUN_ONE.summary,
  caseResults: [
    {
      caseUuid: "builtin-model-fingerprint",
      caseName: "模型指纹验真（3 采样）",
      verdict: "pass",
      score: 100,
      reason: "匹配预期家族",
      responseText: "3/3 valid",
      extractedArtifact: null,
      judgeMode: "none",
      fingerprint: {
        decision: "scored",
        expectedTarget: "family:claude",
        minConfidence: 85,
        matchedExpected: true,
        predictedModelId: "claude-sonnet-4",
        predictedModelName: "Claude Sonnet 4",
        predictedFamilyId: "claude",
        predictedFamilyName: "Claude",
        confidence: 0.935,
        validSamples: 3,
        totalSamples: 3,
        bankVersion: "2026-04-12",
        topK: [
          {
            modelId: "claude-sonnet-4",
            modelName: "Claude Sonnet 4",
            familyId: "claude",
            familyName: "Claude",
            score: 0.94,
            probability: 0.935,
          },
        ],
      },
    },
  ],
  artifacts: [],
};

const ARTIFACT_ENTRY_A: GlobalIqArtifactView = {
  providerName: "官方直连",
  cliKey: "claude",
  artifact: {
    id: 701,
    runId: 101,
    providerId: 1,
    caseUuid: "builtin-pelican-bicycle",
    caseName: "鹈鹕骑自行车",
    createdAtMs: Date.UTC(2026, 11, 24, 3, 0, 0),
    artifactKind: "html",
    contentText: "<html><body><svg id='official'></svg></body></html>",
    previewFramePngBase64: null,
    judgeMode: "visual",
    judgeVerdict: "pass",
    judgeScore: 95,
    judgeReason: "动作流畅",
    runtimeErrors: [],
    isProtected: false,
  },
};

const ARTIFACT_ENTRY_B: GlobalIqArtifactView = {
  providerName: "中转站 A",
  cliKey: "codex",
  artifact: {
    id: 702,
    runId: 102,
    providerId: 2,
    caseUuid: "builtin-pelican-bicycle",
    caseName: "鹈鹕骑自行车",
    createdAtMs: Date.UTC(2026, 11, 24, 2, 30, 0),
    artifactKind: "html",
    contentText: "<html><body><svg id='relay'></svg></body></html>",
    previewFramePngBase64: null,
    judgeMode: "source_fallback",
    judgeVerdict: "degraded",
    judgeScore: 58,
    judgeReason: "缺少踏板动画",
    runtimeErrors: ["ReferenceError: pedal is not defined"],
    isProtected: true,
  },
};

const BUILTIN_FP_CASE: IqTestCase = {
  caseUuid: "builtin-model-fingerprint",
  name: "模型指纹验真（3 采样）",
  description: "3 采样离线指纹核验",
  caseKind: "fingerprint",
  prompt: "random sequence prompt",
  evalMode: "fingerprint",
  evalConfigJson: "{}",
  maxTokens: 512,
  timeoutSecs: 90,
  temperature: null,
  isBuiltin: true,
  enabled: true,
  sortOrder: 6,
  referenceArtifactHtml: null,
  referenceScore: null,
  captureFrameCount: 6,
  hasDefaultReference: false,
  createdAt: 1,
  updatedAt: 1,
};

const READY_BANK: IqFingerprintBankStatus = {
  ready: true,
  modelCount: 3,
  builtAt: "2026-04-12",
  sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  models: [
    {
      id: "claude-sonnet-4",
      displayName: "Claude Sonnet 4",
      family: "claude",
      familyName: "Claude",
    },
    {
      id: "claude-opus-4",
      displayName: "Claude Opus 4",
      family: "claude",
      familyName: "Claude",
    },
    {
      id: "gpt-5",
      displayName: "GPT-5",
      family: "openai",
      familyName: "OpenAI",
    },
  ],
};

const GLOBAL_SETTINGS: IqGlobalSettings = {
  defaultJudgeProviderUuid: "uuid-claude-1",
  defaultJudgeModel: "claude-sonnet-4",
  retentionDays: 14,
  maxArtifactsPerProvider: 40,
  fingerprintAutoSyncEnabled: true,
  fingerprintLastSyncCheckAt: 1766545200,
  fingerprintConcurrency: 3,
  updatedAt: 10,
};

function renderPage(initialEntry = "/iq-tests") {
  const client = createTestQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/iq-tests" element={<IqTestsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  progressListenerRef.current = null;
  tauriInvoke.mockImplementation(async () => null);
  vi.mocked(useIqTestEventsInvalidation).mockImplementation(() => {});
  vi.mocked(providersList).mockImplementation(async (cliKey) => {
    if (cliKey === "claude") return [CLAUDE_PROVIDER];
    if (cliKey === "codex") return [CODEX_PROVIDER];
    return [];
  });
  vi.mocked(useActiveIqRunsQuery).mockReturnValue({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useActiveIqRunsQuery>);
  vi.mocked(useGlobalIqRunsQuery).mockReturnValue({
    data: [GLOBAL_RUN_ONE, GLOBAL_RUN_TWO],
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useGlobalIqRunsQuery>);
  vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
    data: RUN_DETAIL_101,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);
  vi.mocked(useGlobalIqArtifactsQuery).mockReturnValue({
    data: [ARTIFACT_ENTRY_A, ARTIFACT_ENTRY_B],
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useGlobalIqArtifactsQuery>);
  vi.mocked(useIqTestCasesQuery).mockReturnValue({
    data: [BUILTIN_FP_CASE],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useIqTestCasesQuery>);
  vi.mocked(useIqGlobalSettingsQuery).mockReturnValue({
    data: GLOBAL_SETTINGS,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useIqGlobalSettingsQuery>);
  vi.mocked(useIqGlobalSettingsSetMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockImplementation(async (input) => ({
      ...input,
      fingerprintLastSyncCheckAt: GLOBAL_SETTINGS.fingerprintLastSyncCheckAt,
      updatedAt: 11,
    })),
  } as unknown as ReturnType<typeof useIqGlobalSettingsSetMutation>);
  vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockImplementation(async (input) => ({
      ...input,
      caseUuid: input.caseUuid ?? "created-case",
      isBuiltin: false,
      createdAt: 1,
      updatedAt: 2,
    })),
  } as unknown as ReturnType<typeof useIqTestCaseUpsertMutation>);
  vi.mocked(useIqTestCaseDeleteMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as unknown as ReturnType<typeof useIqTestCaseDeleteMutation>);
  vi.mocked(useIqTestCaseSetReferenceMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useIqTestCaseSetReferenceMutation>);
  vi.mocked(useProviderIqRunRetestMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(RUN_DETAIL_101),
  } as unknown as ReturnType<typeof useProviderIqRunRetestMutation>);
  vi.mocked(useProviderIqRunSetProtectedMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as unknown as ReturnType<typeof useProviderIqRunSetProtectedMutation>);
  vi.mocked(useProviderIqArtifactSetProtectedMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as unknown as ReturnType<typeof useProviderIqArtifactSetProtectedMutation>);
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
  vi.mocked(providerIqArtifactPreviewUrlGet).mockImplementation(
    async (artifactId: number) => `http://127.0.0.1:43210/render/tok_${artifactId}_abcdefgh`
  );
});

describe("pages/IqTestsPage", () => {
  it("renders three tabs and filters global history with fingerprint detail, protection toggle, and retest", async () => {
    const protectMutate = vi.fn().mockResolvedValue(true);
    const retestMutate = vi.fn().mockResolvedValue(RUN_DETAIL_101);
    vi.mocked(useProviderIqRunSetProtectedMutation).mockReturnValue({
      isPending: false,
      mutateAsync: protectMutate,
    } as unknown as ReturnType<typeof useProviderIqRunSetProtectedMutation>);
    vi.mocked(useProviderIqRunRetestMutation).mockReturnValue({
      isPending: false,
      mutateAsync: retestMutate,
    } as unknown as ReturnType<typeof useProviderIqRunRetestMutation>);

    renderPage("/iq-tests");

    const tablist = within(screen.getByRole("tablist", { name: "智商测试中心视图切换" }));
    expect(tablist.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "历史记录",
      "画图画廊",
      "题库与裁判",
    ]);

    const historyList = within(screen.getByRole("complementary", { name: "全站智商测试历史列表" }));
    expect(historyList.getByText("官方直连")).toBeInTheDocument();
    expect(historyList.getByText("中转站 A")).toBeInTheDocument();

    // Fingerprint detail rendered for selected run 101
    const fpDetail = screen.getByTestId("case-fingerprint-detail");
    expect(fpDetail).toHaveTextContent("匹配预期");
    expect(fpDetail).toHaveTextContent("Claude Sonnet 4");
    expect(fpDetail).toHaveTextContent("93.5%");

    // Verdict filter checks
    fireEvent.change(screen.getByLabelText("结论筛选"), { target: { value: "abnormal" } });
    expect(useGlobalIqRunsQuery).toHaveBeenLastCalledWith({
      cliKey: null,
      providerId: null,
      verdictFilter: null,
      limit: 200,
    });
    expect(historyList.queryByText("官方直连")).not.toBeInTheDocument();
    expect(historyList.getByText("中转站 A")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("结论筛选"), { target: { value: "judge_error" } });
    expect(useGlobalIqRunsQuery).toHaveBeenLastCalledWith({
      cliKey: null,
      providerId: null,
      verdictFilter: "judge_error",
      limit: 100,
    });

    fireEvent.change(screen.getByLabelText("CLI 筛选"), { target: { value: "claude" } });
    expect(useGlobalIqRunsQuery).toHaveBeenLastCalledWith({
      cliKey: "claude",
      providerId: null,
      verdictFilter: "judge_error",
      limit: 100,
    });

    // Protection toggle
    fireEvent.change(screen.getByLabelText("CLI 筛选"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("结论筛选"), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("button", { name: "保护锁定" }));
    await waitFor(() =>
      expect(protectMutate).toHaveBeenCalledWith({
        providerId: 1,
        runId: 101,
        isProtected: true,
      })
    );
    expect(toast).toHaveBeenCalledWith("已保护锁定该运行记录");

    // Retest
    fireEvent.click(screen.getByRole("button", { name: "原条件复测" }));
    await waitFor(() => expect(retestMutate).toHaveBeenCalledWith(101));
    expect(toast).toHaveBeenCalledWith("已按原条件完成复测");
  });

  it("shows live progress banner during global history retest with fake timers", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-24T04:00:00.000Z").getTime();
    vi.setSystemTime(baseTime);

    let resolveRetest: ((value: ProviderIqRunDetail) => void) | null = null;
    vi.mocked(useProviderIqRunRetestMutation).mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn().mockImplementation(
        () =>
          new Promise<ProviderIqRunDetail>((resolve) => {
            resolveRetest = resolve;
          })
      ),
    } as unknown as ReturnType<typeof useProviderIqRunRetestMutation>);

    try {
      focusManager.setFocused(true);
      renderPage("/iq-tests?tab=history");

      await act(async () => {
        await Promise.resolve();
      });

      fireEvent.click(screen.getByRole("button", { name: "原条件复测" }));
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("准备复测");

      await act(async () => {
        await progressListenerRef.current?.({
          providerId: 1,
          kind: "iq_run",
          phase: "running_case",
          stepIndex: 1,
          stepTotal: 2,
          stepLabel: "第 1/2 题 · 复测中",
          startedAtMs: baseTime,
          activeTraceId: null,
          completedTokens: 120,
          done: false,
        });
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("第 1/2 题 · 复测中");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("已耗 120 tok");

      await act(async () => {
        resolveRetest?.(RUN_DETAIL_101);
        await Promise.resolve();
        await Promise.resolve();
      });
    } finally {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });

  it("supports cross-provider dual comparison and blocks untrusted preview URLs in gallery tab", async () => {
    const setReferenceMutate = vi.fn().mockResolvedValue(BUILTIN_FP_CASE);
    vi.mocked(useIqTestCaseSetReferenceMutation).mockReturnValue({
      isPending: false,
      mutateAsync: setReferenceMutate,
    } as unknown as ReturnType<typeof useIqTestCaseSetReferenceMutation>);

    renderPage("/iq-tests?tab=gallery");

    const singleFrame = await screen.findByTitle("鹈鹕骑自行车 沙箱预览");
    expect(singleFrame).toHaveAttribute("sandbox", "allow-scripts");
    expect(singleFrame.getAttribute("sandbox")).not.toContain("allow-same-origin");

    // Gallery single-view supports setting both high and low reference anchors
    fireEvent.click(screen.getByRole("button", { name: "设为高分参考" }));
    await waitFor(() =>
      expect(setReferenceMutate).toHaveBeenCalledWith({
        caseUuid: "builtin-pelican-bicycle",
        referenceArtifactHtml: ARTIFACT_ENTRY_A.artifact.contentText,
        referenceScore: 95,
        referenceRole: "high",
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "设为低分反例" }));
    await waitFor(() =>
      expect(setReferenceMutate).toHaveBeenCalledWith({
        caseUuid: "builtin-pelican-bicycle",
        referenceArtifactHtml: ARTIFACT_ENTRY_A.artifact.contentText,
        referenceScore: 95,
        referenceRole: "low",
      })
    );

    // Enable cross-provider side-by-side comparison
    fireEvent.click(screen.getByRole("button", { name: "同屏双作品对比" }));
    expect(screen.getByLabelText("左侧作品（A）")).toBeInTheDocument();
    expect(screen.getByLabelText("右侧作品（B）")).toBeInTheDocument();

    await waitFor(() => {
      const frames = screen.getAllByTitle("鹈鹕骑自行车 沙箱预览");
      expect(frames).toHaveLength(2);
      for (const frame of frames) {
        expect(frame).toHaveAttribute("sandbox", "allow-scripts");
        expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
      }
    });

    // Toggle source on side B independently without unmounting side A preview
    fireEvent.click(screen.getByRole("button", { name: "查看 右侧作品（B） 源码" }));
    expect(screen.getAllByTitle("鹈鹕骑自行车 沙箱预览")).toHaveLength(1);
    expect(screen.getByText(/svg id='relay'/)).toBeInTheDocument();
    expect(screen.getByTestId("artifact-runtime-errors")).toHaveTextContent(
      "ReferenceError: pedal is not defined"
    );

    // Untrusted URL check on single mode
    fireEvent.click(screen.getByRole("button", { name: "同屏双作品对比" }));
    await screen.findByTitle("鹈鹕骑自行车 沙箱预览");
    vi.mocked(providerIqArtifactPreviewUrlGet).mockResolvedValueOnce(
      "https://evil.example/render/tok_701_abcdefgh"
    );
    fireEvent.click(screen.getByRole("button", { name: "重播动画" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("已拦截非受信任的预览地址，未加载沙箱画面");
  });

  it("reuses IqTestSuiteContent in suite tab with fingerprint case pairing", () => {
    renderPage("/iq-tests?tab=suite");

    expect(screen.getByText("内置预设（核心题目只读）")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "指纹参考库自动更新" })).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "新建题目" }));
    fireEvent.change(screen.getByLabelText("题型"), { target: { value: "fingerprint" } });
    expect(screen.getByLabelText("校验方式")).toHaveValue("fingerprint");
    expect(screen.getByLabelText("校验方式")).toBeDisabled();
  });

  it("integrates fingerprint bank sync and catalog dialog inside suite tab and routes legacy fingerprint_bank tab to suite", async () => {
    const mutateGlobal = vi.fn().mockResolvedValue({
      ...GLOBAL_SETTINGS,
      fingerprintAutoSyncEnabled: false,
      updatedAt: 12,
    });
    const syncMutate = vi.fn().mockResolvedValue(READY_BANK);
    vi.mocked(useIqGlobalSettingsSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync: mutateGlobal,
    } as unknown as ReturnType<typeof useIqGlobalSettingsSetMutation>);
    vi.mocked(useIqFingerprintBankSyncMutation).mockReturnValue({
      isPending: false,
      mutateAsync: syncMutate,
    } as unknown as ReturnType<typeof useIqFingerprintBankSyncMutation>);

    const { unmount } = renderPage("/iq-tests?tab=fingerprint_bank");

    // Legacy tab query gracefully lands on suite tab with inline bank status + refresh + catalog
    expect(screen.getByText("参考库 3 模型")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "刷新指纹库" }));
    await waitFor(() => expect(syncMutate).toHaveBeenCalledWith(true));

    // Open catalog dialog and test search / auto-sync toggle inside catalog
    fireEvent.click(screen.getByRole("button", { name: "查看目录" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("已就绪")).toBeInTheDocument();
    expect(within(dialog).getByText("0123456789ab…")).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "Claude" })).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "OpenAI" })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("搜索指纹参考库模型"), {
      target: { value: "opus" },
    });
    expect(within(dialog).getByText("Claude Opus 4")).toBeInTheDocument();
    expect(within(dialog).queryByText("GPT-5")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "清空搜索" }));
    expect(within(dialog).getByText("GPT-5")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("switch", { name: "每 24 小时自动更新参考库" }));
    await waitFor(() =>
      expect(mutateGlobal).toHaveBeenCalledWith({
        defaultJudgeProviderUuid: "uuid-claude-1",
        defaultJudgeModel: "claude-sonnet-4",
        retentionDays: 14,
        maxArtifactsPerProvider: 40,
        fingerprintAutoSyncEnabled: false,
        fingerprintConcurrency: 3,
      })
    );

    unmount();

    // Unsynced state triggers force=false on inline refresh button
    syncMutate.mockClear();
    vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
      data: { ready: false, modelCount: 0, builtAt: null, sha256: null, models: [] },
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useIqFingerprintBankStatusQuery>);
    vi.mocked(useIqGlobalSettingsQuery).mockReturnValue({
      data: { ...GLOBAL_SETTINGS, fingerprintLastSyncCheckAt: null },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useIqGlobalSettingsQuery>);

    renderPage("/iq-tests?tab=suite");
    expect(screen.getByText("参考库未同步")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "刷新指纹库" }));
    await waitFor(() => expect(syncMutate).toHaveBeenCalledWith(false));
  });

  it("collapses long raw model responses by default and toggles expansion in history detail", () => {
    const longResponse = Array.from({ length: 12 }, (_, idx) => `line-${idx + 1}`).join("\n");
    vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
      data: {
        ...RUN_DETAIL_101,
        caseResults: [
          {
            ...RUN_DETAIL_101.caseResults[0],
            responseText: longResponse,
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    renderPage("/iq-tests?tab=history");

    const expandButton = screen.getByRole("button", { name: /展开全部回答（12 行）/ });
    expect(expandButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expandButton);
    const collapseButton = screen.getByRole("button", { name: /收起回答/ });
    expect(collapseButton).toHaveAttribute("aria-expanded", "true");
  });

  it("renders visual case artifacts inline in history detail with preview, judge contact sheet, source toggle, and loopback URL protection", async () => {
    const drawingDetail: ProviderIqRunDetail = {
      summary: GLOBAL_RUN_ONE.summary,
      caseResults: [
        {
          caseUuid: "builtin-pelican-bicycle",
          caseName: "鹈鹕骑自行车",
          verdict: "pass",
          score: 95,
          reason: "动作流畅",
          responseText: "以下是作品：\n```html\n<!-- raw response wrapper -->\n```",
          extractedArtifact: ARTIFACT_ENTRY_A.artifact.contentText,
          judgeMode: "visual",
        },
      ],
      artifacts: [
        {
          ...ARTIFACT_ENTRY_A.artifact,
          previewSheetBase64: "iVBORw0KGgo=",
        },
      ],
    };

    vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
      data: drawingDetail,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    renderPage("/iq-tests?tab=history");

    const iframe = await screen.findByTitle("鹈鹕骑自行车 沙箱预览");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe).toHaveAttribute("src", "http://127.0.0.1:43210/render/tok_701_abcdefgh");

    // Auto-fit stage viewport expands to measured content height instead of a short fixed scrollbox
    const stageViewport = screen.getByTestId("iq-artifact-stage-viewport");
    expect(stageViewport).toHaveStyle({ height: "480px" });
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "aio-iq-preview-diag",
            token: "tok_701_abcdefgh",
            kind: "resize",
            height: 612,
          },
          source: (iframe as HTMLIFrameElement).contentWindow,
        })
      );
    });
    expect(stageViewport).toHaveStyle({ height: "612px" });

    expect(screen.getByText("模型原始回答（4 行）")).toBeInTheDocument();
    expect(screen.getByText(/raw response wrapper/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "裁判切片" }));
    expect(screen.queryByTitle("鹈鹕骑自行车 沙箱预览")).not.toBeInTheDocument();
    const sheetImg = screen.getByAltText("鹈鹕骑自行车 裁判实拍多帧切片");
    expect(sheetImg).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo=");

    fireEvent.click(screen.getByRole("button", { name: "原始源码" }));
    expect(screen.getByText(/svg id='official'/)).toBeInTheDocument();

    vi.mocked(providerIqArtifactPreviewUrlGet).mockResolvedValueOnce(
      "https://evil.example/render/tok_701_abcdefgh"
    );
    fireEvent.click(screen.getByRole("button", { name: "渲染预览" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("已拦截非受信任的预览地址，未加载沙箱画面");
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("pins active runs at top without empty state, filters them by CLI/provider/verdict, shows live telemetry and completed cases, and transitions seamlessly on completion", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-24T04:00:00.000Z").getTime();
    vi.setSystemTime(baseTime);

    const activeSnapshot: ActiveRequest[] = [
      {
        trace_id: "trace-global-live",
        cli_key: "codex",
        session_id: null,
        method: "POST",
        path: "/v1/responses",
        query: null,
        requested_model: "gpt-5",
        special_settings_json: null,
        internal_source: "iq_test",
        created_at_ms: baseTime,
        last_activity_ms: baseTime,
        current_attempt: null,
        live_phase: "streaming",
        upload_sent_bytes: null,
        upload_total_bytes: null,
        stream_chunks: 12,
        stream_received_bytes: 3072,
        live_output_tokens: 1180,
      },
    ];
    tauriInvoke.mockImplementation(async (command) => {
      if (command === "active_request_logs_snapshot") {
        return activeSnapshot;
      }
      return null;
    });

    const scheduledActiveRun: ActiveIqRunSnapshot = {
      providerId: 2,
      providerName: "中转站 A",
      cliKey: "codex",
      triggerSource: "scheduled",
      testedModel: "gpt-5",
      startedAtMs: baseTime - 3000,
      phase: "running_case",
      stepIndex: 2,
      stepTotal: 2,
      stepLabel: "第 2/2 题 · 逻辑推理",
      activeTraceId: "trace-global-live",
      completedTokens: 540,
      completedCases: [
        {
          caseUuid: "builtin-model-fingerprint",
          caseName: "模型指纹验真（3 采样）",
          verdict: "pass",
          score: 100,
          reason: "匹配预期家族",
          responseText: "3/3 valid",
          extractedArtifact: null,
          judgeMode: "none",
          reasoningChars: 180,
          reasoningPreview: null,
          finishReason: "completed",
          responseModel: "gpt-5",
          usage: {
            inputTokens: 120,
            outputTokens: 60,
            reasoningTokens: 40,
            cacheReadTokens: 0,
            totalTokens: 180,
          },
          fingerprint: {
            decision: "scored",
            expectedTarget: "family:openai",
            minConfidence: 85,
            matchedExpected: true,
            predictedModelId: "gpt-5",
            predictedModelName: "GPT-5",
            predictedFamilyId: "openai",
            predictedFamilyName: "OpenAI",
            confidence: 0.96,
            validSamples: 3,
            totalSamples: 3,
            bankVersion: "2026-04-12",
            topK: [],
          },
        },
      ],
    };

    const manualActiveRun: ActiveIqRunSnapshot = {
      providerId: 1,
      providerName: "官方直连",
      cliKey: "claude",
      triggerSource: "manual",
      testedModel: "claude-sonnet-4",
      startedAtMs: baseTime - 1000,
      phase: "running_case",
      stepIndex: 1,
      stepTotal: 2,
      stepLabel: "第 1/2 题 · 准备请求",
      activeTraceId: null,
      completedTokens: 0,
      completedCases: [],
    };

    const finishedRun: GlobalIqRunSummary = {
      providerName: "中转站 A",
      cliKey: "codex",
      summary: {
        id: 205,
        providerId: 2,
        traceId: "trace-205",
        triggerSource: "scheduled",
        startedAtMs: baseTime - 3000,
        finishedAtMs: baseTime + 2000,
        testedModel: "gpt-5",
        overallVerdict: "pass",
        overallScore: 96,
        summary: "后台定时测试已完成",
        hasVisualArtifact: false,
        inputTokens: 240,
        outputTokens: 160,
        reasoningTokens: 80,
        cacheReadTokens: 0,
        totalTokens: 400,
        isProtected: false,
      },
    };
    const finishedDetail: ProviderIqRunDetail = {
      summary: finishedRun.summary,
      caseResults: [],
      artifacts: [],
    };

    vi.mocked(useActiveIqRunsQuery).mockReturnValue({
      data: [scheduledActiveRun, manualActiveRun],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useActiveIqRunsQuery>);
    vi.mocked(useGlobalIqRunsQuery).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useGlobalIqRunsQuery>);
    vi.mocked(useProviderIqRunDetailQuery).mockImplementation((runId) => ({
      data: runId === 205 ? finishedDetail : null,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    }) as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    const client = createTestQueryClient();
    const renderTree = () => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/iq-tests?tab=history"]}>
          <Routes>
            <Route path="/iq-tests" element={<IqTestsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    try {
      focusManager.setFocused(true);
      const { rerender } = render(renderTree());

      await act(async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      // No empty state when active runs exist without persisted history
      expect(screen.queryByText("暂无匹配的历史记录")).not.toBeInTheDocument();
      expect(screen.getByText("2 项测试中 · 共 0 条")).toBeInTheDocument();

      const historyList = within(screen.getByRole("complementary", { name: "全站智商测试历史列表" }));
      const scheduledItem = historyList.getByTestId("active-iq-run-item-2");
      const manualItem = historyList.getByTestId("active-iq-run-item-1");
      expect(scheduledItem).toHaveTextContent("定时");
      expect(scheduledItem).toHaveTextContent("第 2/2 题");
      expect(scheduledItem).toHaveTextContent("3s");
      expect(manualItem).toHaveTextContent("手动");
      expect(manualItem).toHaveTextContent("1s");

      // Default selects first active run and renders live telemetry + completed case
      const activeDetail = screen.getByTestId("iq-active-run-detail");
      expect(activeDetail).toHaveTextContent("测试中");
      expect(activeDetail).toHaveTextContent("[Codex] 中转站 A");
      expect(activeDetail).toHaveTextContent("第 2/2 题 · 逻辑推理");
      expect(activeDetail).toHaveTextContent("接收流中");
      expect(activeDetail).toHaveTextContent("12 分片");
      expect(activeDetail).toHaveTextContent("3.0 KB");
      expect(activeDetail).toHaveTextContent(/1,?180 tok/);
      expect(activeDetail).toHaveTextContent("已耗 540 tok");
      expect(activeDetail).toHaveTextContent("已完成 1 题");
      expect(activeDetail).toHaveTextContent("思考 180 字");
      expect(within(activeDetail).getByTestId("case-fingerprint-detail")).toHaveTextContent(
        "GPT-5"
      );

      // Heartbeat ticks elapsed time in list row
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(historyList.getByTestId("active-iq-run-item-2")).toHaveTextContent("4s");

      // Switching to the manual active run shows empty-completed-cases hint
      fireEvent.click(manualItem);
      expect(screen.getByTestId("iq-active-run-detail")).toHaveTextContent(
        "正在执行当前测试题，完成后将实时显示单题结果…"
      );

      // Filtering by CLI, provider, and verdict syncs with pinned active runs
      fireEvent.change(screen.getByLabelText("CLI 筛选"), { target: { value: "claude" } });
      expect(historyList.queryByTestId("active-iq-run-item-2")).not.toBeInTheDocument();
      expect(historyList.getByTestId("active-iq-run-item-1")).toBeInTheDocument();
      expect(screen.getByText("1 项测试中 · 共 0 条")).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("CLI 筛选"), { target: { value: "all" } });
      fireEvent.change(screen.getByLabelText("供应商筛选"), { target: { value: "2" } });
      expect(historyList.queryByTestId("active-iq-run-item-1")).not.toBeInTheDocument();
      expect(historyList.getByTestId("active-iq-run-item-2")).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("供应商筛选"), { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("结论筛选"), { target: { value: "abnormal" } });
      expect(historyList.queryByTestId("active-iq-run-item-2")).not.toBeInTheDocument();
      expect(screen.getByText("暂无匹配的历史记录")).toBeInTheDocument();
      expect(screen.getByText("共 0 条")).toBeInTheDocument();

      // Switch back to all and select scheduled active run again
      fireEvent.change(screen.getByLabelText("结论筛选"), { target: { value: "all" } });
      fireEvent.click(historyList.getByTestId("active-iq-run-item-2"));
      expect(screen.getByTestId("iq-active-run-detail")).toHaveTextContent("[Codex] 中转站 A");

      // Active run finishes and persisted record lands -> seamlessly transitions to formal detail
      vi.mocked(useActiveIqRunsQuery).mockReturnValue({
        data: [manualActiveRun],
        isLoading: false,
        isFetching: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof useActiveIqRunsQuery>);
      vi.mocked(useGlobalIqRunsQuery).mockReturnValue({
        data: [finishedRun],
        isLoading: false,
        isFetching: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof useGlobalIqRunsQuery>);

      rerender(renderTree());
      await act(async () => {
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(screen.queryByTestId("iq-active-run-detail")).not.toBeInTheDocument();
      expect(screen.getByText("后台定时测试已完成")).toBeInTheDocument();
      expect(useProviderIqRunDetailQuery).toHaveBeenLastCalledWith(205, { enabled: true });
    } finally {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });
});
