import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  useActiveIqRunsQuery,
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useIqTestCaseSetReferenceMutation,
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
  type ActiveIqRunSnapshot,
  type IqRunProgressEvent,
  type ProviderIqArtifactView,
  type ProviderIqRunDetail,
  type ProviderIqRunSummary,
  type ProviderIqUsageSummary,
} from "../../../services/providers/iqTest";
import type { ActiveRequest } from "../../../services/gateway/activeRequests";
import { tauriInvoke } from "../../../test/mocks/tauri";
import type { ProviderSummary } from "../../../services/providers/providers";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { ProviderTestPanelDialog } from "../ProviderTestPanelDialog";

const progressListenerRef = vi.hoisted<{
  current: ((payload: IqRunProgressEvent) => void | Promise<void>) | null;
}>(() => ({ current: null }));

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../query/iqTest", () => ({
  useActiveIqRunsQuery: vi.fn(),
  useIqFingerprintBankStatusQuery: vi.fn(),
  useIqFingerprintBankSyncMutation: vi.fn(),
  useIqGlobalSettingsQuery: vi.fn(),
  useIqTestCaseSetReferenceMutation: vi.fn(),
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
  progressListenerRef.current = null;
  tauriInvoke.mockImplementation(async () => null);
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
        referenceArtifactHtml: null,
        referenceScore: null,
        captureFrameCount: 6,
        hasDefaultReference: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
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
  } as any);
  vi.mocked(useIqTestCaseSetReferenceMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as any);
  vi.mocked(useProviderIqConfigQuery).mockReturnValue({
    data: {
      providerId: 7,
      enabled: true,
      normalIntervalMinutes: 60,
      abnormalIntervalMinutes: 10,
      testModel: null,
      fingerprintExpectedTarget: null,
      fingerprintMinConfidence: 85,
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
    data: { ready: false, modelCount: 0, builtAt: null, sha256: null, models: [] },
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
  vi.mocked(useActiveIqRunsQuery).mockReturnValue({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useActiveIqRunsQuery>);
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
        reasoningEffortOverride: null,
      })
    );
    expect(await screen.findByText("智商测试通过")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "查看画作" }));
    await waitFor(() => expect(screen.getByTitle("鹈鹕骑自行车 沙箱预览")).toBeInTheDocument());
  });

  it("locates initialRunId in history and displays inline visual artifact preview, prompt, and collapsed raw output", async () => {
    renderPanel({ initialTab: "history", initialRunId: 91 });

    expect(useProviderIqRunDetailQuery).toHaveBeenCalledWith(91, { enabled: true });
    expect(screen.getByText("画一只鹈鹕骑自行车")).toBeInTheDocument();
    expect(screen.getByText(/```html/)).toBeInTheDocument();
    expect(screen.getByText("视觉评判")).toBeInTheDocument();

    const iframe = await screen.findByTitle("鹈鹕骑自行车 沙箱预览");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe).toHaveAttribute("src", "http://127.0.0.1:43210/render/tok_501_abcdefgh");

    fireEvent.click(screen.getByRole("button", { name: "原始源码" }));
    expect(screen.queryByTitle("鹈鹕骑自行车 沙箱预览")).not.toBeInTheDocument();
    expect(screen.getByText(/svg id='a'/)).toBeInTheDocument();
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

  it("shows live progress banner stopwatch, step transitions, activeTraceId stream telemetry, and completion settle", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-24T04:00:00.000Z").getTime();
    vi.setSystemTime(baseTime);

    let activeSnapshot: ActiveRequest[] = [
      {
        trace_id: "trace-iq-live",
        cli_key: "claude",
        session_id: null,
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "claude-sonnet-4",
        special_settings_json: null,
        internal_source: "iq_test",
        created_at_ms: baseTime,
        last_activity_ms: baseTime,
        current_attempt: null,
        live_phase: "uploading",
        upload_sent_bytes: 1229,
        upload_total_bytes: 2458,
        stream_chunks: null,
        stream_received_bytes: null,
        live_output_tokens: null,
      },
    ];
    tauriInvoke.mockImplementation(async (command) => {
      if (command === "active_request_logs_snapshot") {
        return activeSnapshot;
      }
      return null;
    });

    let resolveRun: ((value: ProviderIqRunDetail) => void) | null = null;
    const runMutate = vi.fn().mockImplementation(
      () =>
        new Promise<ProviderIqRunDetail>((resolve) => {
          resolveRun = resolve;
        })
    );
    vi.mocked(useProviderIqRunNowMutation).mockReturnValue({
      isPending: false,
      mutateAsync: runMutate,
    } as unknown as ReturnType<typeof useProviderIqRunNowMutation>);

    try {
      focusManager.setFocused(true);
      renderPanel();

      await act(async () => {
        await Promise.resolve();
      });

      fireEvent.click(screen.getByRole("button", { name: "立即运行智商测试" }));
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("准备中");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("已耗时 0.0s");

      await act(async () => {
        await progressListenerRef.current?.({
          providerId: 7,
          kind: "iq_run",
          phase: "running_case",
          stepIndex: 1,
          stepTotal: 2,
          stepLabel: "第 1/2 题 · 鹈鹕骑自行车",
          startedAtMs: baseTime,
          activeTraceId: "trace-iq-live",
          completedTokens: 0,
          done: false,
        });
      });

      await act(async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent(
        "第 1/2 题 · 鹈鹕骑自行车"
      );
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent(
        "上传中 1.2 KB / 2.4 KB"
      );

      activeSnapshot = [
        {
          ...activeSnapshot[0],
          live_phase: "waiting_first_byte",
          upload_sent_bytes: null,
          upload_total_bytes: null,
        },
      ];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("等待首字");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("已耗时 0.5s");

      activeSnapshot = [
        {
          ...activeSnapshot[0],
          live_phase: "streaming",
          stream_chunks: 12,
          stream_received_bytes: 3072,
          live_output_tokens: 1180,
        },
      ];
      await act(async () => {
        await progressListenerRef.current?.({
          providerId: 7,
          kind: "iq_run",
          phase: "judging",
          stepIndex: 1,
          stepTotal: 2,
          stepLabel: "等待 AI 裁判评分",
          startedAtMs: baseTime,
          activeTraceId: "trace-iq-live",
          completedTokens: 640,
          done: false,
        });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("等待 AI 裁判评分");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("接收流中");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("12 分片");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("3.0 KB");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent(/1,?180 tok/);
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("已耗 640 tok");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("已耗时 1.0s");

      await act(async () => {
        await progressListenerRef.current?.({
          providerId: 7,
          kind: "iq_run",
          phase: "done",
          stepIndex: 2,
          stepTotal: 2,
          stepLabel: "测试完成",
          startedAtMs: baseTime,
          activeTraceId: null,
          completedTokens: 900,
          done: true,
        });
        resolveRun?.(RUN_DETAIL);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("测试完成");
      expect(screen.getByTestId("iq-live-progress-banner")).toHaveTextContent("耗时 1.0s");
    } finally {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });

  it("supports selecting manual reasoning effort override, hints fingerprint auto-alignment, and displays detail reasoning effort", async () => {
    const runMutate = vi.fn().mockResolvedValue({
      ...RUN_DETAIL,
      reasoningEffort: "xhigh",
    });
    vi.mocked(useProviderIqRunNowMutation).mockReturnValue({
      isPending: false,
      mutateAsync: runMutate,
    } as unknown as ReturnType<typeof useProviderIqRunNowMutation>);
    vi.mocked(useIqTestCasesQuery).mockReturnValue({
      data: [
        {
          caseUuid: "builtin-model-fingerprint",
          name: "模型指纹验真",
          description: "fingerprint",
          caseKind: "fingerprint",
          prompt: "sample",
          evalMode: "fingerprint",
          evalConfigJson: "{}",
          maxTokens: 16384,
          timeoutSecs: 120,
          temperature: null,
          isBuiltin: true,
          enabled: true,
          sortOrder: 1,
          referenceArtifactHtml: null,
          referenceScore: null,
          captureFrameCount: 6,
          hasDefaultReference: false,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useIqTestCasesQuery>);
    vi.mocked(useProviderIqConfigQuery).mockReturnValue({
      data: {
        providerId: 7,
        enabled: true,
        normalIntervalMinutes: 60,
        abnormalIntervalMinutes: 10,
        testModel: "gpt-6.2-sol",
        fingerprintExpectedTarget: "model:gpt-6.2-sol",
        fingerprintMinConfidence: 85,
        suiteMode: "all",
        caseUuids: ["builtin-model-fingerprint"],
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
        reasoningEffort: "medium",
        clientSimulationMode: "standard",
        updatedAt: 1,
      },
      isLoading: false,
      isError: false,
      error: null,
    } as unknown as ReturnType<typeof useProviderIqConfigQuery>);
    vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
      data: {
        ...RUN_DETAIL,
        reasoningEffort: "high",
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    renderPanel();

    const effortSelect = screen.getByLabelText("智商测试思考强度");
    expect(effortSelect).toHaveTextContent("沿用配置（中）");

    fireEvent.change(screen.getByLabelText("临时覆盖模型"), {
      target: { value: "gpt-6.3-astra" },
    });
    expect(screen.getByText("含指纹题，将自动按覆盖模型对齐预期目标")).toBeInTheDocument();

    fireEvent.change(effortSelect, { target: { value: "xhigh" } });
    fireEvent.click(screen.getByRole("button", { name: "立即运行智商测试" }));

    await waitFor(() =>
      expect(runMutate).toHaveBeenCalledWith({
        providerId: 7,
        caseUuids: null,
        modelOverride: "gpt-6.3-astra",
        reasoningEffortOverride: "xhigh",
      })
    );
    expect(await screen.findByText(/思考 xhigh（极高）/)).toBeInTheDocument();

    const tabs = within(screen.getByRole("tablist", { name: "测试与智商面板标签" }));
    fireEvent.click(tabs.getByRole("tab", { name: "智商历史" }));
    expect(await screen.findByText("思考 high（高）")).toBeInTheDocument();
  });

  it("renders caseResult.fingerprint details across matched, mismatched, and observation states", () => {
    const fingerprintDetail: ProviderIqRunDetail = {
      summary: { ...RUN_SUMMARY, testedModel: "claude-sonnet-4" },
      caseResults: [
        {
          caseUuid: "fp-match",
          caseName: "指纹验真-匹配",
          verdict: "pass",
          score: 100,
          reason: "匹配预期家族",
          responseText: "3/3 samples ok",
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
            confidence: 0.942,
            validSamples: 3,
            totalSamples: 3,
            bankVersion: "2026-04-12",
            topK: [
              {
                modelId: "claude-sonnet-4",
                modelName: "Claude Sonnet 4",
                familyId: "claude",
                familyName: "Claude",
                score: 0.95,
                probability: 0.942,
              },
              {
                modelId: "claude-opus-4",
                modelName: "Claude Opus 4",
                familyId: "claude",
                familyName: "Claude",
                score: 0.51,
                probability: 0.041,
              },
              {
                modelId: "gpt-4o",
                modelName: "GPT-4o",
                familyId: "openai",
                familyName: "OpenAI",
                score: 0.12,
                probability: 0.017,
              },
            ],
          },
        },
        {
          caseUuid: "fp-mismatch",
          caseName: "指纹验真-不符",
          verdict: "fail",
          score: 0,
          reason: "与预期不符",
          responseText: "3/3 samples ok",
          extractedArtifact: null,
          judgeMode: "none",
          fingerprint: {
            decision: "scored",
            expectedTarget: "model:claude-sonnet-4",
            minConfidence: 85,
            matchedExpected: false,
            predictedModelId: "gpt-4o-mini",
            predictedModelName: "GPT-4o mini",
            predictedFamilyId: "openai",
            predictedFamilyName: "OpenAI",
            confidence: 0.91,
            validSamples: 3,
            totalSamples: 3,
            bankVersion: "2026-04-12",
            topK: [],
          },
        },
        {
          caseUuid: "fp-observe",
          caseName: "指纹验真-仅观测",
          verdict: "review",
          score: null,
          reason: "未配置预期",
          responseText: "2/3 samples ok",
          extractedArtifact: null,
          judgeMode: "none",
          fingerprint: {
            decision: "partial",
            expectedTarget: null,
            minConfidence: 90,
            matchedExpected: null,
            predictedModelId: "gemini-2.5-pro",
            predictedModelName: "Gemini 2.5 Pro",
            predictedFamilyId: "gemini",
            predictedFamilyName: "Gemini",
            confidence: 0.72,
            validSamples: 2,
            totalSamples: 3,
            bankVersion: "2026-04-12",
            topK: [],
          },
        },
      ],
      artifacts: [],
    };
    vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
      data: fingerprintDetail,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    renderPanel({ initialTab: "history", initialRunId: 91 });

    const blocks = screen.getAllByTestId("case-fingerprint-detail");
    expect(blocks).toHaveLength(3);

    expect(blocks[0]).toHaveTextContent("匹配预期");
    expect(blocks[0]).toHaveTextContent("3/3 有效采样");
    expect(blocks[0]).toHaveTextContent("family:claude");
    expect(blocks[0]).toHaveTextContent("Claude Sonnet 4");
    expect(blocks[0]).toHaveTextContent("94.2%");
    expect(blocks[0]).toHaveTextContent("门槛 85%");
    expect(blocks[0]).toHaveTextContent("Top-3 候选");
    expect(blocks[0]).toHaveTextContent("Claude Opus 4");
    expect(blocks[0]).toHaveTextContent("GPT-4o");
    expect(blocks[0]).toHaveTextContent("参考库 2026-04-12");

    expect(blocks[1]).toHaveTextContent("与预期不符");
    expect(blocks[1]).toHaveTextContent("model:claude-sonnet-4");
    expect(blocks[1]).toHaveTextContent("GPT-4o mini");
    expect(blocks[1]).toHaveTextContent("91.0%");

    expect(blocks[2]).toHaveTextContent("仅观测待复核");
    expect(blocks[2]).toHaveTextContent("部分采样有效");
    expect(blocks[2]).toHaveTextContent("2/3 有效采样");
    expect(blocks[2]).toHaveTextContent("未配置（仅观测）");
    expect(blocks[2]).toHaveTextContent("72.0%");
    expect(blocks[2]).toHaveTextContent("门槛 90%");
  });

  it("pins matching active run in history tab without empty state, shows live stream telemetry and completed cases, and transitions seamlessly when persisted", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-24T04:00:00.000Z").getTime();
    vi.setSystemTime(baseTime);

    const activeSnapshot: ActiveRequest[] = [
      {
        trace_id: "trace-panel-live",
        cli_key: "claude",
        session_id: null,
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "claude-sonnet-4",
        special_settings_json: null,
        internal_source: "iq_test",
        created_at_ms: baseTime,
        last_activity_ms: baseTime,
        current_attempt: null,
        live_phase: "waiting_first_byte",
        upload_sent_bytes: null,
        upload_total_bytes: null,
        stream_chunks: null,
        stream_received_bytes: null,
        live_output_tokens: null,
      },
    ];
    tauriInvoke.mockImplementation(async (command) => {
      if (command === "active_request_logs_snapshot") {
        return activeSnapshot;
      }
      return null;
    });

    const otherProviderRun: ActiveIqRunSnapshot = {
      providerId: 99,
      providerName: "Other Provider",
      cliKey: "codex",
      triggerSource: "manual",
      testedModel: "gpt-5",
      startedAtMs: baseTime - 2000,
      phase: "running_case",
      stepIndex: 1,
      stepTotal: 1,
      stepLabel: "其他供应商题项",
      activeTraceId: null,
      completedTokens: 0,
      completedCases: [],
    };
    const matchingActiveRun: ActiveIqRunSnapshot = {
      providerId: 7,
      providerName: "Test IQ Provider",
      cliKey: "claude",
      triggerSource: "scheduled",
      testedModel: "claude-sonnet-4",
      startedAtMs: baseTime - 5000,
      phase: "running_case",
      stepIndex: 2,
      stepTotal: 2,
      stepLabel: "第 2/2 题 · 鹈鹕骑自行车",
      activeTraceId: "trace-panel-live",
      completedTokens: 320,
      completedCases: [
        {
          caseUuid: "fp-case",
          caseName: "指纹前置核验",
          verdict: "pass",
          score: 100,
          reason: "符合预期",
          responseText: "3/3 ok",
          extractedArtifact: null,
          judgeMode: "none",
          reasoningChars: 96,
          reasoningPreview: null,
          finishReason: "completed",
          responseModel: "claude-sonnet-4",
          usage: {
            inputTokens: 80,
            outputTokens: 40,
            reasoningTokens: 20,
            cacheReadTokens: 0,
            totalTokens: 120,
          },
          fingerprint: {
            decision: "scored",
            expectedTarget: "family:claude",
            minConfidence: 85,
            matchedExpected: true,
            predictedModelId: "claude-sonnet-4",
            predictedModelName: "Claude Sonnet 4",
            predictedFamilyId: "claude",
            predictedFamilyName: "Claude",
            confidence: 0.91,
            validSamples: 3,
            totalSamples: 3,
            bankVersion: "2026-04-12",
            topK: [],
          },
        },
      ],
    };

    const newlyFinishedSummary: ProviderIqRunSummary = {
      ...RUN_SUMMARY,
      id: 120,
      triggerSource: "scheduled",
      startedAtMs: baseTime - 5000,
      finishedAtMs: baseTime + 1000,
      summary: "定时检测已入库",
    };
    const newlyFinishedDetail: ProviderIqRunDetail = {
      summary: newlyFinishedSummary,
      caseResults: [],
      artifacts: [],
    };

    vi.mocked(useActiveIqRunsQuery).mockReturnValue({
      data: [otherProviderRun, matchingActiveRun],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useActiveIqRunsQuery>);
    vi.mocked(useProviderIqRunsQuery).mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useProviderIqRunsQuery>);
    vi.mocked(useProviderIqRunDetailQuery).mockImplementation((runId) => ({
      data: runId === 120 ? newlyFinishedDetail : null,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    }) as unknown as ReturnType<typeof useProviderIqRunDetailQuery>);

    const client = createTestQueryClient();
    const onClose = vi.fn();
    const onTestAvailability = vi.fn();
    const renderTree = () => (
      <QueryClientProvider client={client}>
        <ProviderTestPanelDialog
          open={true}
          provider={PROVIDER}
          initialTab="history"
          onClose={onClose}
          onTestAvailability={onTestAvailability}
        />
      </QueryClientProvider>
    );

    try {
      focusManager.setFocused(true);
      const { rerender } = render(renderTree());

      await act(async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      // Only provider 7 active run is shown; no empty state
      expect(screen.queryByText("暂无匹配的智商测试记录")).not.toBeInTheDocument();
      expect(screen.queryByTestId("active-iq-run-item-99")).not.toBeInTheDocument();

      const activeItem = screen.getByTestId("active-iq-run-item-7");
      expect(activeItem).toHaveTextContent("测试中");
      expect(activeItem).toHaveTextContent("定时");
      expect(activeItem).toHaveTextContent("第 2/2 题");
      expect(activeItem).toHaveTextContent("5s");

      // Automatically selected and displays live telemetry + completed case
      const detail = screen.getByTestId("iq-active-run-detail");
      expect(detail).toHaveTextContent("第 2/2 题 · 鹈鹕骑自行车");
      expect(detail).toHaveTextContent("等待首字");
      expect(detail).toHaveTextContent("已耗 320 tok");
      expect(detail).toHaveTextContent("已完成 1 题");
      expect(detail).toHaveTextContent("思考 96 字");
      expect(within(detail).getByTestId("case-fingerprint-detail")).toHaveTextContent(
        "Claude Sonnet 4"
      );

      // Heartbeat ticks elapsed time
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(screen.getByTestId("active-iq-run-item-7")).toHaveTextContent("6s");

      // Active run disappears and persisted run enters -> transitions smoothly
      vi.mocked(useActiveIqRunsQuery).mockReturnValue({
        data: [otherProviderRun],
        isLoading: false,
        isFetching: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof useActiveIqRunsQuery>);
      vi.mocked(useProviderIqRunsQuery).mockReturnValue({
        data: [newlyFinishedSummary],
        isLoading: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof useProviderIqRunsQuery>);

      rerender(renderTree());
      await act(async () => {
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(screen.queryByTestId("iq-active-run-detail")).not.toBeInTheDocument();
      expect(screen.getByText("定时检测已入库")).toBeInTheDocument();
      expect(useProviderIqRunDetailQuery).toHaveBeenLastCalledWith(120, { enabled: true });
    } finally {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });
});
