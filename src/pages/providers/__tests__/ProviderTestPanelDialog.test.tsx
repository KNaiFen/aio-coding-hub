import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqTestCasesQuery,
  useProviderIqArtifactsQuery,
  useProviderIqArtifactSetProtectedMutation,
  useProviderIqConfigQuery,
  useProviderIqFingerprintRunMutation,
  useProviderIqFingerprintRunsQuery,
  useProviderIqFingerprintRunSetProtectedMutation,
  useProviderIqRunDetailQuery,
  useProviderIqRunNowMutation,
  useProviderIqRunRetestMutation,
  useProviderIqRunSetProtectedMutation,
  useProviderIqRunsQuery,
  useProviderIqUsageSummaryQuery,
} from "../../../query/iqTest";
import {
  providerIqArtifactPreviewUrlGet,
  type ProviderIqArtifactView,
  type ProviderIqRunDetail,
  type ProviderIqRunSummary,
  type ProviderIqUsageSummary,
} from "../../../services/providers/iqTest";
import type { ProviderSummary } from "../../../services/providers/providers";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { ProviderTestPanelDialog } from "../ProviderTestPanelDialog";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../query/iqTest", () => ({
  useIqFingerprintBankStatusQuery: vi.fn(),
  useIqFingerprintBankSyncMutation: vi.fn(),
  useIqTestCasesQuery: vi.fn(),
  useProviderIqConfigQuery: vi.fn(),
  useProviderIqFingerprintRunsQuery: vi.fn(),
  useProviderIqFingerprintRunMutation: vi.fn(),
  useProviderIqFingerprintRunSetProtectedMutation: vi.fn(),
  useProviderIqRunNowMutation: vi.fn(),
  useProviderIqRunRetestMutation: vi.fn(),
  useProviderIqRunSetProtectedMutation: vi.fn(),
  useProviderIqArtifactSetProtectedMutation: vi.fn(),
  useProviderIqRunsQuery: vi.fn(),
  useProviderIqRunDetailQuery: vi.fn(),
  useProviderIqArtifactsQuery: vi.fn(),
  useProviderIqUsageSummaryQuery: vi.fn(),
}));

vi.mock("../../../services/providers/iqTest", () => ({
  providerIqArtifactPreviewUrlGet: vi.fn(),
}));

const PROVIDER: ProviderSummary = {
  id: 7,
  provider_uuid: "77777777-7777-4777-8777-777777777777",
  cli_key: "claude",
  name: "Test IQ Provider",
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

const ARTIFACT_ONE: ProviderIqArtifactView = {
  id: 501,
  runId: 91,
  providerId: 7,
  caseUuid: "builtin-pelican-bicycle",
  caseName: "鹈鹕骑自行车",
  createdAtMs: Date.UTC(2026, 7, 2, 10, 0, 0),
  artifactKind: "html",
  contentText: "<!doctype html><html><body><svg id='a'></svg></body></html>",
  previewFramePngBase64: null,
  judgeMode: "visual",
  judgeVerdict: "pass",
  judgeScore: 92,
  judgeReason: "车轮转动流畅，鹈鹕轮廓清晰",
  runtimeErrors: [],
  isProtected: false,
};

const ARTIFACT_TWO: ProviderIqArtifactView = {
  id: 502,
  runId: 90,
  providerId: 7,
  caseUuid: "builtin-pelican-bicycle",
  caseName: "鹈鹕骑自行车",
  createdAtMs: Date.UTC(2026, 7, 2, 9, 0, 0),
  artifactKind: "html",
  contentText: "<!doctype html><html><body><svg id='b'></svg></body></html>",
  previewFramePngBase64: null,
  judgeMode: "source_fallback",
  judgeVerdict: "degraded",
  judgeScore: 61,
  judgeReason: "缺少脚踏板联动动画",
  runtimeErrors: [],
  isProtected: false,
};

const RUN_SUMMARY: ProviderIqRunSummary = {
  id: 91,
  providerId: 7,
  traceId: "trace-91",
  triggerSource: "manual",
  startedAtMs: Date.UTC(2026, 7, 2, 9, 59, 0),
  finishedAtMs: Date.UTC(2026, 7, 2, 10, 0, 0),
  testedModel: "claude-sonnet-4",
  overallVerdict: "pass",
  overallScore: 92,
  summary: "智商测试通过",
  hasVisualArtifact: true,
  inputTokens: 100,
  outputTokens: 50,
  reasoningTokens: 10,
  cacheReadTokens: 0,
  totalTokens: 150,
  isProtected: false,
};

const RUN_DETAIL: ProviderIqRunDetail = {
  summary: RUN_SUMMARY,
  caseResults: [
    {
      caseUuid: "builtin-pelican-bicycle",
      caseName: "鹈鹕骑自行车",
      verdict: "pass",
      score: 92,
      reason: "画面清晰",
      responseText: "```html\n<html></html>\n```",
      extractedArtifact: "<html></html>",
      judgeMode: "visual",
      reasoningChars: 20,
      reasoningPreview: null,
      finishReason: "completed",
      responseModel: "claude-sonnet-4",
      usage: { inputTokens: 100, outputTokens: 50, reasoningTokens: 10, cacheReadTokens: 0, totalTokens: 150 },
    },
  ],
  artifacts: [ARTIFACT_ONE],
};

function renderPanel(props?: Partial<Parameters<typeof ProviderTestPanelDialog>[0]>) {
  const client = createTestQueryClient();
  const onTestAvailability =
    props?.onTestAvailability ??
    vi.fn().mockResolvedValue({
      status: "completed" as const,
      result: {
        ok: true,
        provider_id: 7,
        provider_name: "Test IQ Provider",
        base_url: "https://example.test/v1",
        status: 200,
        latency_ms: 85,
        error: null,
        response_preview: "OK",
        requested_model: null,
        tested_model: "claude-sonnet-4",
      },
    });
  return render(
    <QueryClientProvider client={client}>
      <ProviderTestPanelDialog
        open={true}
        provider={PROVIDER}
        onClose={vi.fn()}
        onTestAvailability={onTestAvailability}
        {...props}
      />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useIqTestCasesQuery).mockReturnValue({
    data: [
      {
        caseUuid: "builtin-pelican-bicycle",
        name: "鹈鹕骑自行车",
        description: "desc",
        caseKind: "visual_html",
        prompt: "画一只鹈鹕骑自行车",
        evalMode: "llm_judge",
        evalConfigJson: "{}",
        maxTokens: 4096,
        timeoutSecs: 150,
        temperature: 0.7,
        isBuiltin: true,
        enabled: true,
        sortOrder: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useProviderIqConfigQuery).mockReturnValue({
    data: {
      providerId: 7,
      enabled: true,
      normalIntervalMinutes: 60,
      abnormalIntervalMinutes: 10,
      testModel: null,
      suiteMode: "all",
      caseUuids: ["builtin-pelican-bicycle"],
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
      reasoningEffort: null,
      clientSimulationMode: "standard",
      updatedAt: 1,
    },
    isLoading: false,
    isError: false,
    error: null,
  } as any);
  vi.mocked(useProviderIqRunNowMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(RUN_DETAIL),
  } as any);
  vi.mocked(useProviderIqRunRetestMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(RUN_DETAIL),
  } as unknown as ReturnType<typeof useProviderIqRunRetestMutation>);
  vi.mocked(useProviderIqRunSetProtectedMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as unknown as ReturnType<typeof useProviderIqRunSetProtectedMutation>);
  vi.mocked(useProviderIqArtifactSetProtectedMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as unknown as ReturnType<typeof useProviderIqArtifactSetProtectedMutation>);
  vi.mocked(useProviderIqUsageSummaryQuery).mockReturnValue({
    data: null,
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useProviderIqUsageSummaryQuery>);
  vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
    data: { ready: false, modelCount: 0, builtAt: null, sha256: null },
    isLoading: false,
    isSuccess: true,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useIqFingerprintBankStatusQuery>);
  vi.mocked(useIqFingerprintBankSyncMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useIqFingerprintBankSyncMutation>);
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
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useProviderIqFingerprintRunMutation>);
  vi.mocked(useProviderIqFingerprintRunSetProtectedMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as unknown as ReturnType<typeof useProviderIqFingerprintRunSetProtectedMutation>);
  vi.mocked(useProviderIqRunsQuery).mockReturnValue({
    data: [RUN_SUMMARY],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
    data: RUN_DETAIL,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useProviderIqArtifactsQuery).mockReturnValue({
    data: [ARTIFACT_ONE, ARTIFACT_TWO],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(providerIqArtifactPreviewUrlGet).mockImplementation(
    async (artifactId: number) =>
      `http://127.0.0.1:43210/render/tok_${artifactId}_abcdefgh`
  );
});

describe("pages/providers/ProviderTestPanelDialog", () => {
  it("runs inline probe and immediate IQ test with jump to gallery", async () => {
    const runMutate = vi.fn().mockResolvedValue(RUN_DETAIL);
    vi.mocked(useProviderIqRunNowMutation).mockReturnValue({
      isPending: false,
      mutateAsync: runMutate,
    } as any);

    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "开始探测" }));
    expect(await screen.findByText("探测可用")).toBeInTheDocument();
    expect(screen.getByText("85ms")).toBeInTheDocument();
    expect(screen.getByText("HTTP 200")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("临时覆盖模型"), {
      target: { value: "claude-opus-4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即运行智商测试" }));

    await waitFor(() =>
      expect(runMutate).toHaveBeenCalledWith({
        providerId: 7,
        caseUuids: null,
        modelOverride: "claude-opus-4",
      })
    );
    expect(await screen.findByText("智商测试通过")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "查看画作" }));
    await waitFor(() => expect(screen.getByTitle("鹈鹕骑自行车 沙箱预览")).toBeInTheDocument());
  });

  it("locates initialRunId in history and displays prompt and raw output", () => {
    renderPanel({ initialTab: "history", initialRunId: 91 });

    expect(useProviderIqRunDetailQuery).toHaveBeenCalledWith(91, { enabled: true });
    expect(screen.getByText("画一只鹈鹕骑自行车")).toBeInTheDocument();
    expect(screen.getByText(/```html/)).toBeInTheDocument();
    expect(screen.getByText("视觉评判")).toBeInTheDocument();
  });

  it("enforces loopback URL check and strict allow-scripts sandbox without allow-same-origin", async () => {
    renderPanel({ initialTab: "gallery" });

    const iframe = await screen.findByTitle("鹈鹕骑自行车 沙箱预览");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe).toHaveAttribute(
      "src",
      "http://127.0.0.1:43210/render/tok_501_abcdefgh"
    );

    // Enable comparison mode -> 2 sandboxed iframes rendered side by side
    fireEvent.click(screen.getByRole("button", { name: "双作品对比" }));
    await waitFor(() => {
      const frames = screen.getAllByTitle("鹈鹕骑自行车 沙箱预览");
      expect(frames).toHaveLength(2);
      for (const frame of frames) {
        expect(frame).toHaveAttribute("sandbox", "allow-scripts");
        expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
      }
    });

    // Switch to source view -> iframes unmounted immediately
    fireEvent.click(screen.getByRole("button", { name: "源码查看" }));
    expect(screen.queryByTitle("鹈鹕骑自行车 沙箱预览")).not.toBeInTheDocument();
    expect(screen.getByText(/svg id='a'/)).toBeInTheDocument();
  });

  it("blocks untrusted preview URLs and never mounts an iframe", async () => {
    vi.mocked(providerIqArtifactPreviewUrlGet).mockResolvedValueOnce(
      "https://evil.example/render/tok_501_abcdefgh"
    );

    renderPanel({ initialTab: "gallery" });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("已拦截非受信任的预览地址，未加载沙箱画面");
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("unmounts preview iframe when switching tabs and opens the fingerprint tab", async () => {
    renderPanel({ initialTab: "gallery" });

    await screen.findByTitle("鹈鹕骑自行车 沙箱预览");
    const tabs = within(screen.getByRole("tablist", { name: "测试与智商面板标签" }));
    expect(tabs.getAllByRole("tab")).toHaveLength(4);
    fireEvent.click(tabs.getByRole("tab", { name: "模型指纹" }));
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.getByTestId("fingerprint-bank-strip")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始 3 采样检测" })).toBeInTheDocument();
  });

  it("renders usage telemetry only when non-null and non-zero", () => {
    const { rerender } = renderPanel();
    expect(screen.queryByTestId("iq-usage-telemetry")).not.toBeInTheDocument();

    const zeroUsage: ProviderIqUsageSummary = {
      todayIqRuns: 0,
      todayIqUsage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, totalTokens: 0 },
      todayFingerprintRuns: 0,
      todayFingerprintTokens: 0,
      last7DaysIqRuns: 0,
      last7DaysIqUsage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, totalTokens: 0 },
      last7DaysFingerprintRuns: 0,
      last7DaysFingerprintTokens: 0,
    };
    vi.mocked(useProviderIqUsageSummaryQuery).mockReturnValue({
      data: zeroUsage,
      isLoading: false,
      isError: false,
      error: null,
    } as unknown as ReturnType<typeof useProviderIqUsageSummaryQuery>);
    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <ProviderTestPanelDialog
          open={true}
          provider={PROVIDER}
          onClose={vi.fn()}
          onTestAvailability={vi.fn()}
        />
      </QueryClientProvider>
    );
    expect(screen.queryByTestId("iq-usage-telemetry")).not.toBeInTheDocument();

    const activeUsage: ProviderIqUsageSummary = {
      todayIqRuns: 2,
      todayIqUsage: { inputTokens: 800, outputTokens: 400, reasoningTokens: 50, cacheReadTokens: 0, totalTokens: 1250 },
      todayFingerprintRuns: 1,
      todayFingerprintTokens: 300,
      last7DaysIqRuns: 9,
      last7DaysIqUsage: { inputTokens: 5000, outputTokens: 3000, reasoningTokens: 400, cacheReadTokens: 0, totalTokens: 8400 },
      last7DaysFingerprintRuns: 0,
      last7DaysFingerprintTokens: 0,
    };
    vi.mocked(useProviderIqUsageSummaryQuery).mockReturnValue({
      data: activeUsage,
      isLoading: false,
      isError: false,
      error: null,
    } as unknown as ReturnType<typeof useProviderIqUsageSummaryQuery>);
    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <ProviderTestPanelDialog
          open={true}
          provider={PROVIDER}
          onClose={vi.fn()}
          onTestAvailability={vi.fn()}
        />
      </QueryClientProvider>
    );
    const bar = screen.getByTestId("iq-usage-telemetry");
    expect(bar).toHaveTextContent("1,250");
    expect(bar).toHaveTextContent("8,400");
    expect(bar).toHaveTextContent("指纹 1 次");
  });

  it("filters history across all 5 categories, toggles run protection, and handles retest", async () => {
    const truncatedRun: ProviderIqRunSummary = {
      ...RUN_SUMMARY,
      id: 92,
      overallVerdict: "truncated",
      overallScore: null,
      hasVisualArtifact: false,
      isProtected: true,
    };
    const retestedDetail: ProviderIqRunDetail = {
      summary: { ...RUN_SUMMARY, id: 99, summary: "复测完成结果" },
      caseResults: [],
      artifacts: [],
    };
    const protectMutate = vi.fn().mockResolvedValue(true);
    const retestMutate = vi.fn().mockResolvedValueOnce(retestedDetail);

    vi.mocked(useProviderIqRunsQuery).mockReturnValue({
      data: [RUN_SUMMARY, truncatedRun],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqRunsQuery>);
    vi.mocked(useProviderIqRunSetProtectedMutation).mockReturnValue({
      isPending: false,
      mutateAsync: protectMutate,
    } as unknown as ReturnType<typeof useProviderIqRunSetProtectedMutation>);
    vi.mocked(useProviderIqRunRetestMutation).mockReturnValue({
      isPending: false,
      mutateAsync: retestMutate,
    } as unknown as ReturnType<typeof useProviderIqRunRetestMutation>);

    renderPanel({ initialTab: "history", initialRunId: 91 });

    const filters = within(screen.getByRole("radiogroup", { name: "历史记录筛选" }));
    expect(filters.getAllByRole("radio").map((node) => node.textContent)).toEqual([
      "全部",
      "降智异常",
      "截断/复核",
      "裁判异常",
      "已保护",
    ]);

    fireEvent.click(filters.getByRole("radio", { name: "截断/复核" }));
    expect(useProviderIqRunsQuery).toHaveBeenLastCalledWith(7, 200, null, { enabled: true });
    expect(screen.queryByRole("button", { name: /健康/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /输出截断（不计降智）/ })).toBeInTheDocument();

    fireEvent.click(filters.getByRole("radio", { name: "裁判异常" }));
    expect(useProviderIqRunsQuery).toHaveBeenLastCalledWith(7, 100, "judge_error", {
      enabled: true,
    });

    fireEvent.click(filters.getByRole("radio", { name: "已保护" }));
    expect(screen.getByRole("button", { name: "取消保护该记录" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "取消保护该记录" }));
    await waitFor(() =>
      expect(protectMutate).toHaveBeenCalledWith({
        providerId: 7,
        runId: 92,
        isProtected: false,
      })
    );
    expect(toast).toHaveBeenCalledWith("已取消运行记录保护锁定");

    // Retest succeeds and selects the newly created run
    fireEvent.click(filters.getByRole("radio", { name: "全部" }));
    vi.mocked(useProviderIqRunDetailQuery).mockImplementation((runId) => ({
      data: runId === 99 ? retestedDetail : RUN_DETAIL,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    }) as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    fireEvent.click(screen.getByRole("button", { name: "原条件复测" }));
    await waitFor(() => expect(retestMutate).toHaveBeenCalledWith(91));
    expect(await screen.findByText("复测完成结果")).toBeInTheDocument();

    // Legacy v59 record without stored run_conditions disables retest after rejection
    retestMutate.mockRejectedValueOnce(new Error("此历史记录没有原始运行条件，无法按原条件复测"));
    fireEvent.click(screen.getByRole("button", { name: "原条件复测" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("没有原始运行条件");
    expect(screen.getByRole("button", { name: "原条件复测" })).toBeDisabled();
  });

  it("handles legacy case results with omitted optional fields and renders modern observation metadata", () => {
    const mixedDetail: ProviderIqRunDetail = {
      summary: { ...RUN_SUMMARY, testedModel: "claude-sonnet-4" },
      caseResults: [
        {
          caseUuid: "legacy-case",
          caseName: "旧版历史题",
          verdict: "pass",
          score: 80,
          reason: "兼容旧数据",
          responseText: "legacy answer",
          extractedArtifact: null,
          judgeMode: "none",
        },
        {
          caseUuid: "modern-case",
          caseName: "新版观测题",
          verdict: "review",
          score: null,
          reason: "答案前后矛盾",
          responseText: "最终答案：21\n最终答案：22",
          extractedArtifact: null,
          judgeMode: "none",
          reasoningChars: 420,
          reasoningPreview: "先分析两种形状的分布…",
          finishReason: "max_tokens",
          responseModel: "claude-sonnet-4-alt",
          usage: {
            inputTokens: 120,
            outputTokens: 300,
            reasoningTokens: 200,
            cacheReadTokens: 16,
            totalTokens: 420,
          },
        },
      ],
      artifacts: [],
    };
    vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
      data: mixedDetail,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    renderPanel({ initialTab: "history", initialRunId: 91 });

    expect(screen.getByText("旧版历史题")).toBeInTheDocument();
    expect(screen.getByText("新版观测题")).toBeInTheDocument();
    expect(screen.getByText("截断 · max_tokens")).toBeInTheDocument();
    expect(screen.getByText(/响应模型：claude-sonnet-4-alt（与请求不同）/)).toBeInTheDocument();
    expect(screen.getByText("思考片段（420 字）")).toBeInTheDocument();
    expect(screen.getByText("先分析两种形状的分布…")).toBeInTheDocument();
    expect(screen.getByText(/缓存 16/)).toBeInTheDocument();
  });

  it("locks gallery artifacts, validates diagnostic message source/token, and resets live errors on replay", async () => {
    const protectedArtifact: ProviderIqArtifactView = {
      ...ARTIFACT_ONE,
      runtimeErrors: ["Persisted TypeError: x is undefined"],
      isProtected: true,
    };
    const protectArtifactMutate = vi.fn().mockResolvedValue(true);
    vi.mocked(useProviderIqArtifactsQuery).mockReturnValue({
      data: [protectedArtifact, ARTIFACT_TWO],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqArtifactsQuery>);
    vi.mocked(useProviderIqArtifactSetProtectedMutation).mockReturnValue({
      isPending: false,
      mutateAsync: protectArtifactMutate,
    } as unknown as ReturnType<typeof useProviderIqArtifactSetProtectedMutation>);

    renderPanel({ initialTab: "gallery" });

    const iframe = (await screen.findByTitle("鹈鹕骑自行车 沙箱预览")) as HTMLIFrameElement;
    expect(screen.getByRole("button", { name: "已保护" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "已保护" }));
    await waitFor(() =>
      expect(protectArtifactMutate).toHaveBeenCalledWith({
        providerId: 7,
        runId: 91,
        artifactId: 501,
        isProtected: false,
      })
    );

    const errorsBar = screen.getByTestId("artifact-runtime-errors");
    expect(errorsBar).toHaveTextContent("运行期报错（1）");
    expect(errorsBar).toHaveTextContent("Persisted TypeError: x is undefined");

    // Wrong source, wrong token, and ready message must be ignored
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: { type: "aio-iq-preview-diag", token: "tok_501_abcdefgh", kind: "error", message: "spoofed" },
        })
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          source: iframe.contentWindow,
          data: { type: "aio-iq-preview-diag", token: "wrong_token_1234", kind: "error", message: "bad token" },
        })
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          source: iframe.contentWindow,
          data: { type: "aio-iq-preview-diag", token: "tok_501_abcdefgh", kind: "ready", message: "" },
        })
      );
    });
    expect(screen.getByTestId("artifact-runtime-errors")).toHaveTextContent("运行期报错（1）");

    // Valid source + token error is captured live
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: iframe.contentWindow,
          origin: "null",
          data: {
            type: "aio-iq-preview-diag",
            token: "tok_501_abcdefgh",
            kind: "error",
            message: "ReferenceError: bikeWheel is not defined",
          },
        })
      );
    });
    expect(screen.getByTestId("artifact-runtime-errors")).toHaveTextContent("运行期报错（2）");
    expect(screen.getByTestId("artifact-runtime-errors")).toHaveTextContent("历史记录 + 实时捕获");
    expect(screen.getByTestId("artifact-runtime-errors")).toHaveTextContent(
      "ReferenceError: bikeWheel is not defined"
    );

    // Replay resets live errors immediately
    fireEvent.click(screen.getByRole("button", { name: "重播动画" }));
    await waitFor(() =>
      expect(screen.getByTestId("artifact-runtime-errors")).toHaveTextContent("运行期报错（1）")
    );
    expect(screen.getByTestId("artifact-runtime-errors")).not.toHaveTextContent(
      "ReferenceError: bikeWheel is not defined"
    );
  });
});
