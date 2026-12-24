import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RequestAttemptLog, RequestLogDetail } from "../../../services/gateway/requestLogs";
import { createRequestLogDetail } from "../../../services/gateway/requestLogFixtures";
import type { TraceSession } from "../../../services/gateway/traceStore";
import { RequestLogDetailDialog } from "../RequestLogDetailDialog";

const requestLogQueryState = vi.hoisted(() => ({
  selectedLog: null as RequestLogDetail | null,
  selectedLogLoading: false,
  selectedLogRefetch: (() => Promise.resolve(null)) as () => Promise<unknown>,
  attemptLogs: [] as RequestAttemptLog[],
  attemptLogsLoading: false,
  attemptLogsRefetch: (() => Promise.resolve(null)) as () => Promise<unknown>,
}));

const traceStoreState = vi.hoisted(() => ({
  traces: [] as TraceSession[],
}));

const gatewayEventState = vi.hoisted(() => ({
  requestSignalHandler: null as ((payload: unknown) => void) | null,
  unsubscribe: (() => undefined) as () => void,
}));

vi.mock("../../../query/requestLogs", () => ({
  useRequestLogDetailQuery: () => ({
    data: requestLogQueryState.selectedLog,
    isFetching: requestLogQueryState.selectedLogLoading,
    refetch: requestLogQueryState.selectedLogRefetch,
  }),
  useRequestAttemptLogsByTraceIdQuery: () => ({
    data: requestLogQueryState.attemptLogs,
    isFetching: requestLogQueryState.attemptLogsLoading,
    refetch: requestLogQueryState.attemptLogsRefetch,
  }),
}));

vi.mock("../../../services/gateway/gatewayEventBus", () => ({
  subscribeGatewayEvent: vi.fn((event: string, handler: (payload: unknown) => void) => {
    if (event === "gateway:request_signal") {
      gatewayEventState.requestSignalHandler = handler;
    }
    return {
      ready: Promise.resolve(),
      unsubscribe: () => {
        if (gatewayEventState.requestSignalHandler === handler) {
          gatewayEventState.requestSignalHandler = null;
        }
        gatewayEventState.unsubscribe();
      },
    };
  }),
}));

vi.mock("../../../services/gateway/traceStore", () => ({
  useTraceStore: () => ({
    traces: traceStoreState.traces,
  }),
}));

function createSelectedLog(overrides: Partial<RequestLogDetail> = {}): RequestLogDetail {
  const hasTimestampOverride = "created_at" in overrides || "created_at_ms" in overrides;
  return createRequestLogDetail({
    method: "post",
    query: "hello",
    status: 499,
    error_code: "GW_STREAM_ABORTED",
    duration_ms: 1234,
    ttfb_ms: 100,
    input_tokens: 10,
    effective_input_tokens: 10,
    output_tokens: 20,
    total_tokens: 30,
    cache_read_input_tokens: 5,
    cache_creation_input_tokens: 2,
    cache_creation_5m_input_tokens: 1,
    cache_creation_1h_input_tokens: null,
    usage_json: JSON.stringify({ input_tokens: 10, cache_creation_1h_input_tokens: 999 }),
    requested_model: "claude-3",
    final_provider_id: 12,
    final_provider_name: "Claude Bridge",
    final_provider_source_id: 7,
    final_provider_source_name: "OpenAI Primary",
    cost_usd: 0.12,
    cost_multiplier: 1.25,
    ...(hasTimestampOverride ? {} : { created_at_ms: 1_000_000, created_at: 1000 }),
    ...overrides,
  });
}

function setRequestLogQueryState(overrides: Partial<typeof requestLogQueryState> = {}) {
  requestLogQueryState.selectedLog = overrides.selectedLog ?? null;
  requestLogQueryState.selectedLogLoading = overrides.selectedLogLoading ?? false;
  requestLogQueryState.selectedLogRefetch =
    overrides.selectedLogRefetch ?? (() => Promise.resolve(null));
  requestLogQueryState.attemptLogs = overrides.attemptLogs ?? [];
  requestLogQueryState.attemptLogsLoading = overrides.attemptLogsLoading ?? false;
  requestLogQueryState.attemptLogsRefetch =
    overrides.attemptLogsRefetch ?? (() => Promise.resolve(null));
}

function setTraceStoreState(overrides: Partial<typeof traceStoreState> = {}) {
  traceStoreState.traces = overrides.traces ?? [];
}

function createLiveTrace(traceId = "trace-1"): TraceSession {
  return {
    trace_id: traceId,
    cli_key: "claude",
    method: "POST",
    path: "/v1/messages",
    query: null,
    requested_model: "claude-3",
    first_seen_ms: Date.now() - 1000,
    last_seen_ms: Date.now(),
    attempts: [],
  };
}

function expectMetricValue(label: string, value: string) {
  const labelNodes = screen.getAllByText(label);
  const card = labelNodes
    .map((labelNode) => labelNode.parentElement as HTMLElement | null)
    .find((candidate): candidate is HTMLElement => {
      if (!candidate) return false;
      return within(candidate).queryByText(value) != null;
    });
  expect(card).toBeDefined();
  expect(within(card as HTMLElement).getByText(value)).toBeInTheDocument();
}

function switchToTab(label: string) {
  fireEvent.click(screen.getByRole("tab", { name: label }));
}

describe("home/RequestLogDetailDialog", () => {
  afterEach(() => {
    setRequestLogQueryState();
    setTraceStoreState();
    gatewayEventState.requestSignalHandler = null;
    gatewayEventState.unsubscribe = () => undefined;
    vi.useRealTimers();
  });

  it("renders loading state and closes via dialog close button", async () => {
    const onSelectLogId = vi.fn();
    setRequestLogQueryState({ selectedLogLoading: true });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={onSelectLogId} />);

    expect(screen.getByText("加载中…")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("关闭"));
    await waitFor(() => {
      expect(onSelectLogId).toHaveBeenCalledWith(null);
    });
  });

  it("renders metrics on the summary tab", () => {
    setRequestLogQueryState({ selectedLog: createSelectedLog() });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("代理记录详情")).toBeInTheDocument();
    // Summary tab should be active by default
    expect(screen.getByText("关键指标")).toBeInTheDocument();
    expect(screen.getByText("未缓存输入 Token")).toBeInTheDocument();
    expect(screen.getByText("输出 Token")).toBeInTheDocument();
    expect(screen.getByText("缓存写入")).toBeInTheDocument();
    expect(screen.getByText("缓存读取")).toBeInTheDocument();
    expect(screen.getByText("总耗时")).toBeInTheDocument();
    expect(screen.getByText("TTFB")).toBeInTheDocument();
    expect(screen.getByText("速率")).toBeInTheDocument();
    expect(screen.getByText("花费")).toBeInTheDocument();
    expectMetricValue("费用系数", "x1.25");
    expect(screen.queryByText("耗时拆解")).not.toBeInTheDocument();
    expect(screen.queryByText("上游请求体积")).not.toBeInTheDocument();
    expect(screen.queryByText("网络与响应语义")).not.toBeInTheDocument();

    // Raw data not visible on summary tab
    expect(screen.queryByText(/usage_json/)).not.toBeInTheDocument();
  });

  it("presents the timing waterfall, payload and raw telemetry with the attempt phases", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: 200,
        error_code: null,
        trace_id: "trace-telemetry",
        session_id: "session-telemetry",
        query: "beta=true&key=SYNTHETIC_SECRET",
        duration_ms: 1800,
        ttfb_ms: 1000,
        cli_key: "claude",
        usage_json: '{"completion_tokens_details":{"reasoning_tokens":2}}',
        special_settings_json: JSON.stringify([{ type: "request_reasoning_effort", effort: "high" }]),
        effective_input_tokens: 30,
        cache_creation_input_tokens: 10,
        cache_read_input_tokens: 60,
        request_telemetry_json: JSON.stringify({
          v: 1,
          timing: {
            gateway_prepare_ms: 8,
            final_attempt_send_offset_ms: 20,
            connect_wait_ms: 120,
            upload_ms: 450,
            response_headers_ms: 700,
            first_output_ms: 1000,
          },
          payload: { request_wire_bytes: 1024, response_bytes: 128, message_count: 2, stream: true },
          network: {
            upstream_request_id: "upstream-123",
            http_version: "h2",
            proxy_mode: "explicit",
            proxy_label: "http://proxy.example",
            cf_ray: "ray-123",
            upstream_processing_ms: 42,
            ratelimit: { requests_remaining: 0, retry_after_secs: 3 },
          },
          response: {
            stop_reason: "max_output_tokens",
            reasoning_tokens: 12,
            tool_call_count: 2,
            chunk_count: 6,
            max_chunk_gap_ms: 3000,
          },
        }),
        attempts_json: JSON.stringify([{
          provider_id: 12,
          provider_name: "Claude Bridge",
          base_url: "https://example.invalid",
          outcome: "success",
          status: 200,
          connect_wait_ms: 120,
          upload_ms: 450,
          response_headers_ms: 700,
          upstream_request_id: "upstream-123",
        }]),
      }),
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);
    expect(screen.getByText("耗时拆解")).toBeInTheDocument();
    expect(screen.getByTitle("准备 8ms")).toBeInTheDocument();
    expect(screen.queryByTitle("等待真首字 0ms")).not.toBeInTheDocument();
    expect(screen.getByText("等待真首字 0ms", { selector: "li" })).toBeInTheDocument();
    expect(screen.getByText("请求与载荷")).toBeInTheDocument();
    expectMetricValue("真首字 TTFT", "1.00s");
    expectMetricValue("上游响应体积", "128 B");
    expect(screen.getByText("网络与响应语义")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "复制 上游请求 ID" })).toHaveTextContent("upstream-123");
    expect(screen.getByText("CF-Ray：ray-123")).toBeInTheDocument();
    expectMetricValue("HTTP 协议", "HTTP/2");
    expectMetricValue("出口代理", "显式代理 (http://proxy.example)");
    expectMetricValue("上游处理耗时", "42ms");
    expectMetricValue("结束原因", "截断 (max_output_tokens)");
    expectMetricValue("模型调用工具", "2");
    expectMetricValue("流分片数", "6");
    expectMetricValue("最大分片间隔", "3.00s");
    expectMetricValue("限流余量", "请求 0 · 3s 后可重试");
    expectMetricValue("缓存命中率", "60.0%");
    expectMetricValue("思考 Token", "12");
    expectMetricValue("请求等级", "high");
    expect(screen.getByText(/beta=true&key=\*\*\*/)).toBeInTheDocument();
    expect(screen.queryByText(/SYNTHETIC_SECRET/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "复制 Trace ID" })).toHaveTextContent("trace-telemetry");
    expect(screen.getByRole("button", { name: "复制 Session ID" })).toHaveTextContent("session-telemetry");
    switchToTab("决策链");
    expect(screen.getByText("建连 120ms · 上传 450ms · 响应头 700ms")).toBeInTheDocument();
    expect(screen.getByText("Req ID: upstream-123")).toHaveAttribute("title", "upstream-123");
    switchToTab("原始数据");
    expect(screen.getByText("request_telemetry_json")).toBeInTheDocument();
  });

  it("combines loopback upload with header wait and omits the apparent upload rate", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: 200,
        error_code: null,
        ttfb_ms: 800,
        request_telemetry_json: JSON.stringify({
          v: 1,
          timing: {
            final_attempt_send_offset_ms: 20,
            connect_wait_ms: 30,
            upload_ms: 1,
            response_headers_ms: 700,
          },
          payload: { request_wire_bytes: 3 * 1024 * 1024 },
          network: { proxy_mode: "explicit", proxy_label: "http://127.0.0.1:7890", http_version: "h1" },
        }),
      }),
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("上传与等待响应头 670ms")).toBeInTheDocument();
    expect(screen.queryByText(/^(请求体上传|上游等待响应头) /)).not.toBeInTheDocument();
    expectMetricValue("上传耗时", "未单独测得（回环代理）");
    expect(screen.queryByText(/\b[KMGT]?B\/s\b/)).not.toBeInTheDocument();
  });

  it("shows Codex fast mode badge on the summary tab", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        special_settings_json: JSON.stringify([
          {
            type: "codex_service_tier_result",
            requestedServiceTier: "priority",
            actualServiceTier: "priority",
            billingSourcePreference: "actual",
            resolvedFrom: "actual",
            effectivePriority: true,
          },
        ]),
        cost_multiplier: 1.5,
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("fast")).toBeInTheDocument();
    expectMetricValue("费用系数", "x1.50");
  });

  it("shows Codex reasoning effort and source on the summary tab", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        requested_model: "gpt-5.5",
        status: 200,
        error_code: null,
        special_settings_json: JSON.stringify([
          { type: "codex_reasoning_effort", source: "request", effort: "max" },
        ]),
        usage_json: JSON.stringify({
          output_tokens_details: {
            reasoning_tokens: 256,
          },
        }),
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expectMetricValue("请求等级", "max");
    expectMetricValue("等级来源", "请求显式");
  });

  it("shows Codex reasoning effort from raw effort on the summary tab", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        requested_model: "gpt-5.5",
        status: 200,
        error_code: null,
        special_settings_json: JSON.stringify([
          { type: "codex_reasoning_effort", source: "request", rawEffort: "Ultra" },
        ]),
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expectMetricValue("请求等级", "ultra");
    expectMetricValue("等级来源", "请求显式");
  });

  it("shows Codex model route mismatch on the summary tab", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        requested_model: "gpt-5.5",
        status: 200,
        error_code: null,
        final_provider_id: 2,
        special_settings_json: JSON.stringify([
          {
            type: "model_route_mapping",
            cliKey: "codex",
            requestedModel: "gpt-5.5",
            requestedReasoningEffort: "high",
            requestedReasoningEffortSource: "request",
            actualModel: "gpt-5.4-mini",
            actualReasoningEffort: "low",
            actualReasoningEffortSource: "response",
            modelMismatch: true,
            effortMismatch: true,
            mismatch: true,
            providerId: 2,
            providerName: "Provider B",
          },
        ]),
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expectMetricValue("模型路由", "gpt-5.5-high -> gpt-5.4-mini-low");
    expect(screen.getAllByTitle(/模型\/思考等级不一致/).length).toBeGreaterThanOrEqual(1);
    const severeMetric = screen.getByText("gpt-5.5-high -> gpt-5.4-mini-low");
    expect(severeMetric).toHaveClass("text-rose-700");
  });

  it("shows codex-auto-review model routes with neutral styling on the summary tab", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        requested_model: "codex-auto-review",
        status: 200,
        error_code: null,
        final_provider_id: 34,
        special_settings_json: JSON.stringify([
          {
            type: "model_route_mapping",
            cliKey: "codex",
            requestedModel: "codex-auto-review",
            requestedReasoningEffort: "low",
            requestedReasoningEffortSource: "request",
            actualModel: "gpt-5.4",
            actualReasoningEffort: "low",
            actualReasoningEffortSource: "response",
            modelMismatch: true,
            effortMismatch: false,
            mismatch: true,
            providerId: 34,
            providerName: "AI INPUT-Air",
          },
        ]),
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expectMetricValue("模型路由", "codex-auto-review-low -> gpt-5.4-low");
    expect(screen.getAllByTitle(/自动审核模型映射/).length).toBeGreaterThanOrEqual(1);
    const neutralMetric = screen.getByText("codex-auto-review-low -> gpt-5.4-low");
    expect(neutralMetric).toHaveClass("text-sky-700");
    expect(neutralMetric).not.toHaveClass("text-rose-700");
    expect(screen.getByText("自动审核映射")).toBeInTheDocument();
  });

  it("shows unknown Codex reasoning effort when no explicit or known default exists", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        requested_model: "gpt-future",
        status: 200,
        error_code: null,
        special_settings_json: null,
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expectMetricValue("请求等级", "unknown");
    expectMetricValue("等级来源", "未知");
  });

  it("shows Codex reasoning effort even when token metrics are absent", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        requested_model: "gpt-5.5",
        status: 200,
        error_code: null,
        duration_ms: undefined,
        ttfb_ms: null,
        visible_ttfb_ms: null,
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        usage_json: null,
        cost_usd: null,
        special_settings_json: null,
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("关键指标")).toBeInTheDocument();
    expectMetricValue("请求等级", "medium");
    expectMetricValue("等级来源", "默认推断");
  });

  it("does not promote the Codex system marker into request details", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cli_key: "codex",
        special_settings_json: JSON.stringify([
          { type: "codex_system_request", threadSource: "system" },
        ]),
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.queryByText("Codex 系统请求")).not.toBeInTheDocument();
  });

  it("falls back to raw usage_json when JSON parsing fails without rendering raw json section", () => {
    setRequestLogQueryState({ selectedLog: createSelectedLog({ usage_json: "not-json" }) });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.queryByText("not-json")).not.toBeInTheDocument();
    expect(screen.getByText("关键指标")).toBeInTheDocument();
  });

  it("shows audit semantics for excluded warmup-style records", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        excluded_from_stats: true,
        special_settings_json: JSON.stringify({ type: "warmup_intercept" }),
        final_provider_id: 0,
        final_provider_name: "Unknown",
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("审计语义")).toBeInTheDocument();
    expect(screen.getByText("Warmup")).toBeInTheDocument();
    expect(screen.getByText("不计统计")).toBeInTheDocument();
    expect(
      screen.getByText("Warmup 命中后由网关直接应答，仅保留审计记录，不进入统计。")
    ).toBeInTheDocument();
  });

  it("renders not-found state when the selected log detail is unavailable", () => {
    setRequestLogQueryState({ selectedLog: null, selectedLogLoading: false });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("未找到记录详情（可能已过期被留存策略清理）。")).toBeInTheDocument();
  });

  it("hides metrics when no token or timing fields exist", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: null,
        error_code: null,
        created_at: Math.floor(Date.now() / 1000),
        duration_ms: undefined,
        ttfb_ms: null,
        visible_ttfb_ms: null,
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cost_usd: null,
        final_provider_id: 0,
        final_provider_name: "Unknown",
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.queryByText("关键指标")).not.toBeInTheDocument();

    // Switch to chain tab to check provider fallback
    switchToTab("决策链");
    expect(screen.getByText("最终供应商：未知")).toBeInTheDocument();
  });

  it("shows final usage reasoning token when it is the only token metric available", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cost_usd: null,
        duration_ms: undefined,
        ttfb_ms: null,
        visible_ttfb_ms: null,
        usage_json: JSON.stringify({
          output_tokens_details: {
            reasoning_tokens: 516,
          },
        }),
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("关键指标")).toBeInTheDocument();
    expectMetricValue("思考 Token", "516");
  });

  it("shows failover success and prefers the 1h cache creation metric when present", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: 200,
        error_code: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: 8,
      }),
      attemptLogs: [
        {
          id: 1,
          trace_id: "trace-1",
          cli_key: "claude",
          attempt_index: 0,
          provider_id: 11,
          provider_name: "Alpha",
          base_url: "https://alpha.example.com",
          outcome: "failed",
          status: 502,
          attempt_started_ms: 100,
          attempt_duration_ms: 50,
          created_at: 1000,
        },
        {
          id: 2,
          trace_id: "trace-1",
          cli_key: "claude",
          attempt_index: 1,
          provider_id: 12,
          provider_name: "Beta",
          base_url: "https://beta.example.com",
          outcome: "succeeded",
          status: 200,
          attempt_started_ms: 200,
          attempt_duration_ms: 80,
          created_at: 1001,
        },
      ],
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("200 切换后成功")).toBeInTheDocument();
    expectMetricValue("缓存写入", "8 (1h)");
  });

  it("hides error observation for 200 success even when error_details_json exists", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: 200,
        error_code: null,
        error_details_json: JSON.stringify({
          error_code: "GW_UPSTREAM_5XX",
          error_category: "PROVIDER_ERROR",
          upstream_status: 502,
          decision: "switch",
        }),
      }),
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    // For 200 success, error observation should not produce a visible card
    // because resolveRequestLogErrorObservation returns null when status is OK and no error_code
    expect(screen.queryByText("上游服务返回服务端错误")).not.toBeInTheDocument();
    expect(screen.queryByText("HTTP 502 响应异常")).not.toBeInTheDocument();
  });

  it("renders error observation card on summary tab for failed requests", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: 502,
        error_code: "GW_UPSTREAM_ALL_FAILED",
        error_details_json: JSON.stringify({
          gateway_error_code: "GW_UPSTREAM_ALL_FAILED",
          error_code: "GW_UPSTREAM_5XX",
          error_category: "PROVIDER_ERROR",
          upstream_status: 502,
        }),
      }),
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    // Error observation card visible on summary tab with displayErrorCode = GW_UPSTREAM_5XX
    // (parsedJson.errorCode takes priority over gatewayErrorCode)
    expect(screen.getByText("上游服务返回服务端错误 (5xx)")).toBeInTheDocument();
    // The suggestion text should be present
    expect(screen.getByText(/Provider 内部错误/)).toBeInTheDocument();
  });

  it("uses live trace provider and elapsed duration for in-progress logs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-29T12:00:00.000Z"));

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: null,
        error_code: null,
        created_at: Math.floor(Date.now() / 1000),
        duration_ms: 0,
        final_provider_id: 0,
        final_provider_name: "Unknown",
      }),
    });
    setTraceStoreState({
      traces: [
        {
          trace_id: "trace-1",
          cli_key: "claude",
          method: "POST",
          path: "/v1/messages",
          query: null,
          requested_model: "claude-3",
          first_seen_ms: Date.now() - 6500,
          last_seen_ms: Date.now() - 100,
          attempts: [
            {
              trace_id: "trace-1",
              cli_key: "claude",
              session_id: null,
              method: "POST",
              path: "/v1/messages",
              query: null,
              requested_model: "claude-3",
              requested_upstream_model: null,
              special_settings_json: null,
              attempt_index: 0,
              provider_id: 42,
              session_reuse: false,
              provider_name: "Provider Live",
              base_url: "https://provider-live.example.com",
              outcome: "started",
              status: null,
              attempt_started_ms: 0,
              attempt_duration_ms: 0,
              circuit_state_before: null,
              circuit_state_after: null,
              circuit_failure_count: null,
              circuit_failure_threshold: null,
              claude_model_mapping: null,
            },
          ],
        },
      ],
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    // Live duration is on the summary tab
    expectMetricValue("总耗时", "6.50s");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expectMetricValue("总耗时", "7.50s");

    // Switch to chain tab to see live provider
    switchToTab("决策链");
    expect(screen.getByText("当前供应商：Provider Live")).toBeInTheDocument();
  });

  it.each([
    {
      label: "fake-200",
      status: 502,
      errorCode: "GW_FAKE_200",
      expectedBadge: "502 失败",
    },
    {
      label: "stream-abort",
      status: 499,
      errorCode: "GW_STREAM_ABORTED",
      expectedBadge: "499 已中断",
    },
  ])(
    "refreshes the selected in-progress detail when a $label terminal signal arrives",
    async ({ status, errorCode, expectedBadge }) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-29T12:00:00.000Z"));
      const traceId = "trace-terminal";
      const terminalLog = createSelectedLog({
        trace_id: traceId,
        status,
        error_code: errorCode,
        duration_ms: 777,
      });
      const selectedLogRefetch = vi.fn(async () => {
        requestLogQueryState.selectedLog = terminalLog;
        return { data: terminalLog };
      });
      const attemptLogsRefetch = vi.fn(async () => ({ data: [] }));

      setRequestLogQueryState({
        selectedLog: createSelectedLog({
          trace_id: traceId,
          status: null,
          error_code: null,
          created_at: Math.floor(Date.now() / 1000),
          created_at_ms: Date.now(),
          duration_ms: 0,
        }),
        selectedLogRefetch,
        attemptLogsRefetch,
      });
      setTraceStoreState({ traces: [createLiveTrace(traceId)] });

      const view = render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);
      expect(screen.getByText("进行中")).toBeInTheDocument();

      act(() => {
        gatewayEventState.requestSignalHandler?.({
          trace_id: "other-trace",
          cli_key: "claude",
          phase: "complete",
          ts: Date.now(),
        });
        gatewayEventState.requestSignalHandler?.({
          trace_id: traceId,
          cli_key: "claude",
          phase: "start",
          ts: Date.now(),
        });
        gatewayEventState.requestSignalHandler?.({
          trace_id: traceId,
          cli_key: "claude",
          phase: "complete",
          status,
          error_code: errorCode,
          ts: Date.now(),
        });
        gatewayEventState.requestSignalHandler?.({
          trace_id: traceId,
          cli_key: "claude",
          phase: "complete",
          status,
          error_code: errorCode,
          ts: Date.now() + 1,
        });
      });

      expect(selectedLogRefetch).not.toHaveBeenCalled();
      expect(attemptLogsRefetch).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
        await Promise.resolve();
      });

      expect(selectedLogRefetch).toHaveBeenCalledTimes(1);
      expect(attemptLogsRefetch).toHaveBeenCalledTimes(1);

      view.rerender(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);
      expect(screen.queryByText("进行中")).not.toBeInTheDocument();
      expect(screen.getByText(expectedBadge)).toBeInTheDocument();
    }
  );

  it("cancels a queued terminal-signal refresh when the selected trace changes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-29T12:00:00.000Z"));
    const traceA = "trace-a";
    const traceB = "trace-b";
    const refetchA = vi.fn(async () => ({ data: requestLogQueryState.selectedLog }));
    const refetchB = vi.fn(async () => ({ data: requestLogQueryState.selectedLog }));

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        id: 1,
        trace_id: traceA,
        status: null,
        error_code: null,
        created_at: Math.floor(Date.now() / 1000),
        created_at_ms: Date.now(),
      }),
      selectedLogRefetch: refetchA,
      attemptLogsRefetch: vi.fn(async () => ({ data: [] })),
    });
    setTraceStoreState({ traces: [createLiveTrace(traceA), createLiveTrace(traceB)] });

    const view = render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    act(() => {
      gatewayEventState.requestSignalHandler?.({
        trace_id: traceA,
        cli_key: "claude",
        phase: "complete",
        ts: Date.now(),
      });
    });

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        id: 2,
        trace_id: traceB,
        status: null,
        error_code: null,
        created_at: Math.floor(Date.now() / 1000),
        created_at_ms: Date.now(),
      }),
      selectedLogRefetch: refetchB,
      attemptLogsRefetch: vi.fn(async () => ({ data: [] })),
    });
    view.rerender(<RequestLogDetailDialog selectedLogId={2} onSelectLogId={vi.fn()} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      await Promise.resolve();
    });

    expect(refetchA).not.toHaveBeenCalled();
    expect(refetchB).not.toHaveBeenCalled();

    act(() => {
      gatewayEventState.requestSignalHandler?.({
        trace_id: traceB,
        cli_key: "claude",
        phase: "complete",
        ts: Date.now(),
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      await Promise.resolve();
    });

    expect(refetchA).not.toHaveBeenCalled();
    expect(refetchB).toHaveBeenCalledTimes(1);
  });

  it("does not subscribe to a placeholder detail trace after selection changes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-29T12:00:00.000Z"));
    const traceA = "trace-placeholder-a";
    const traceB = "trace-placeholder-b";
    const refetchA = vi.fn(async () => ({ data: requestLogQueryState.selectedLog }));
    const refetchB = vi.fn(async () => ({ data: requestLogQueryState.selectedLog }));

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        id: 1,
        trace_id: traceA,
        status: null,
        error_code: null,
        created_at: Math.floor(Date.now() / 1000),
        created_at_ms: Date.now(),
      }),
      selectedLogRefetch: refetchA,
      attemptLogsRefetch: vi.fn(async () => ({ data: [] })),
    });
    setTraceStoreState({ traces: [createLiveTrace(traceA), createLiveTrace(traceB)] });

    const view = render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);
    expect(gatewayEventState.requestSignalHandler).not.toBeNull();

    setRequestLogQueryState({
      // React Query's keepPreviousData can expose the old detail while the new id is fetching.
      selectedLog: createSelectedLog({
        id: 1,
        trace_id: traceA,
        status: null,
        error_code: null,
        created_at: Math.floor(Date.now() / 1000),
        created_at_ms: Date.now(),
      }),
      selectedLogLoading: true,
      selectedLogRefetch: refetchB,
      attemptLogsRefetch: vi.fn(async () => ({ data: [] })),
    });
    view.rerender(<RequestLogDetailDialog selectedLogId={2} onSelectLogId={vi.fn()} />);

    expect(gatewayEventState.requestSignalHandler).toBeNull();
    expect(screen.getByText("加载中…")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      await Promise.resolve();
    });
    expect(refetchA).not.toHaveBeenCalled();
    expect(refetchB).not.toHaveBeenCalled();

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        id: 2,
        trace_id: traceB,
        status: null,
        error_code: null,
        created_at: Math.floor(Date.now() / 1000),
        created_at_ms: Date.now(),
      }),
      selectedLogRefetch: refetchB,
      attemptLogsRefetch: vi.fn(async () => ({ data: [] })),
    });
    view.rerender(<RequestLogDetailDialog selectedLogId={2} onSelectLogId={vi.fn()} />);
    expect(gatewayEventState.requestSignalHandler).not.toBeNull();

    act(() => {
      gatewayEventState.requestSignalHandler?.({
        trace_id: traceB,
        cli_key: "claude",
        phase: "complete",
        ts: Date.now(),
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
      await Promise.resolve();
    });

    expect(refetchA).not.toHaveBeenCalled();
    expect(refetchB).toHaveBeenCalledTimes(1);
  });

  it("uses base cache creation tokens and falls back to dash for missing timing metrics", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        duration_ms: undefined,
        ttfb_ms: null,
        visible_ttfb_ms: null,
        cache_creation_input_tokens: 2,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
      }),
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expectMetricValue("缓存写入", "2");
    expectMetricValue("TTFB", "—");
    expectMetricValue("速率", "—");
  });

  it("uses effective input and displays canonical cache buckets", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        input_tokens: 1000,
        effective_input_tokens: 700,
        cache_creation_input_tokens: 200,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cache_read_input_tokens: 100,
      }),
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expectMetricValue("未缓存输入 Token", "700");
    expectMetricValue("缓存写入", "200");
    expectMetricValue("缓存读取", "100");
  });

  it("keeps zero-valued cache metrics visible and hides entirely missing metrics", () => {
    const view = render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: 0,
        cache_creation_1h_input_tokens: null,
      }),
    });
    view.rerender(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);
    expectMetricValue("缓存写入", "0");

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: 0,
      }),
    });
    view.rerender(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);
    expectMetricValue("缓存写入", "0");

    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
      }),
    });
    view.rerender(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);
    expectMetricValue("缓存写入", "—");
  });

  // --- Tab switching tests ---

  it("switches between tabs and shows correct content", () => {
    setRequestLogQueryState({ selectedLog: createSelectedLog() });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    // Summary tab active by default
    expect(screen.getByText("关键指标")).toBeInTheDocument();

    // Switch to chain tab
    switchToTab("决策链");
    expect(screen.queryByText("关键指标")).not.toBeInTheDocument();

    // Switch to raw tab
    switchToTab("原始数据");
    expect(screen.getByText("attempts_json")).toBeInTheDocument();

    // Switch back to summary
    switchToTab("概览");
    expect(screen.getByText("关键指标")).toBeInTheDocument();
  });

  it("shows raw error_details_json on raw tab when available", () => {
    const errorJson = { gateway_error_code: "GW_UPSTREAM_ALL_FAILED", upstream_status: 502 };
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        error_details_json: JSON.stringify(errorJson),
      }),
    });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    switchToTab("原始数据");
    expect(screen.getByText("error_details_json")).toBeInTheDocument();
    expect(screen.getByText(/GW_UPSTREAM_ALL_FAILED/)).toBeInTheDocument();
  });

  it("uses unavailable terminal state as the final provider label", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({
        status: 503,
        error_code: "GW_ALL_PROVIDERS_UNAVAILABLE",
        final_provider_id: 0,
        final_provider_name: "Unknown",
        attempts_json: JSON.stringify([
          {
            provider_id: 48,
            provider_name: "Burned Provider",
            outcome: "skipped",
            status: null,
            error_code: "GW_PROVIDER_CIRCUIT_OPEN",
            decision: "skip",
            reason: "provider skipped by circuit breaker",
          },
        ]),
      }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    expect(screen.getByText("全部不可用")).toBeInTheDocument();
    switchToTab("决策链");
    expect(screen.getByText("最终供应商：无可用供应商")).toBeInTheDocument();
    expect(screen.queryByText("最终供应商：Burned Provider")).not.toBeInTheDocument();
  });

  it("renders a restrained internal source badge when internal_source is present", () => {
    setRequestLogQueryState({
      selectedLog: createSelectedLog({ internal_source: "iq_judge" }),
    });
    setTraceStoreState({ traces: [] });

    render(<RequestLogDetailDialog selectedLogId={1} onSelectLogId={vi.fn()} />);

    const badge = screen.getByText("裁判");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveAttribute("title", "内部来源：iq_judge");
  });
});
