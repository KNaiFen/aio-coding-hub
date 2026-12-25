import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { RequestLogSummary } from "../../../services/gateway/requestLogs";
import type {
  ActiveRequestSnapshotItem,
  RequestLogProjectionOrder,
} from "../../../services/gateway/requestActivityProjection";
import {
  createRequestLogRouteHop,
  createRequestLogSummary,
} from "../../../services/gateway/requestLogFixtures";
import type { TraceSession } from "../../../services/gateway/traceStore";
import { HomeRequestLogsPanel } from "../HomeRequestLogsPanel";
import {
  REQUEST_LOG_COLUMN_WIDTHS_STORAGE_KEY,
  setStoredRequestLogColumnWidths,
} from "../requestLogColumnWidths";


const TEST_CREATED_AT_SECONDS = 1_764_000_000;

function makeRequestLogs(
  items: Array<Parameters<typeof createRequestLogSummary>[0]>
): RequestLogSummary[] {
  return items.map((item) => createRequestLogSummary(item));
}

function activeRequest(
  overrides: Partial<ActiveRequestSnapshotItem> = {}
): ActiveRequestSnapshotItem {
  return {
    trace_id: "trace-active",
    cli_key: "claude",
    session_id: null,
    method: "POST",
    path: "/v1/messages",
    query: null,
    requested_model: "claude-3-opus",
    special_settings_json: null,
    created_at_ms: Date.now(),
    last_activity_ms: Date.now(),
    ...overrides,
    current_attempt: overrides.current_attempt ?? null,
    live_phase: overrides.live_phase ?? null,
    upload_sent_bytes: overrides.upload_sent_bytes ?? null,
    upload_total_bytes: overrides.upload_total_bytes ?? null,
    stream_chunks: overrides.stream_chunks ?? null,
    stream_received_bytes: overrides.stream_received_bytes ?? null,
    live_output_tokens: overrides.live_output_tokens ?? null,
    internal_source: overrides.internal_source ?? null,
  };
}

describe("components/home/HomeRequestLogsPanel", () => {
  afterEach(() => {
    window.localStorage?.removeItem("home_request_logs_compact");
    setStoredRequestLogColumnWidths(null);
    vi.useRealTimers();
  });

  it("shows truncation on Home and adds request diagnostics only in wide Logs", () => {
    const data = createRequestLogSummary({
      cli_key: "claude",
      requested_model: "sonnet",
      special_settings_json: JSON.stringify([{ type: "request_reasoning_effort", effort: "high" }]),
      effective_input_tokens: 30,
      cache_creation_input_tokens: 10,
      cache_read_input_tokens: 60,
      request_telemetry_json: JSON.stringify({
        v: 1,
        timing: {
          gateway_prepare_ms: 8,
          final_attempt_send_offset_ms: 8,
          upload_ms: 2410,
          response_headers_ms: 3200,
        },
        payload: {
          image_count: 2,
          image_bytes: 2_516_582,
          request_wire_bytes: 2_516_582,
          request_encoding: "gzip",
          response_bytes: 18_432,
          tool_count: 32,
        },
        network: { http_version: "h2", proxy_mode: "explicit" },
        response: { stop_reason: "max_tokens", reasoning_tokens: 18, tool_call_count: 3, max_chunk_gap_ms: 3000 },
      }),
      duration_ms: 4000,
      ttfb_ms: 3300,
    });
    const renderPanel = (richMetricsRow = false, compactModeOverride = false, log = data) => (
      <MemoryRouter>
        <HomeRequestLogsPanel
          traces={[]}
          requestLogs={[log]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable
          compactModeOverride={compactModeOverride}
          richMetricsRow={richMetricsRow}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );
    const view = render(renderPanel());
    expect(screen.getByText("图×2 · 2.4 MB")).toBeInTheDocument();
    expect(screen.getByText("(传 2.4s)")).toBeInTheDocument();
    expect(screen.getByText("截断")).toHaveAttribute("title", "max_tokens");
    expect(screen.getByText(/sonnet-high/)).toBeInTheDocument();
    expect(screen.queryByText(/载荷 ↑/)).not.toBeInTheDocument();

    view.rerender(renderPanel(true));
    expect(screen.getByText(/载荷 ↑2\.4 MB \(gzip\) ↓18\.0 KB.*工具 32/)).toBeInTheDocument();
    expect(screen.getByText(/命中 60%.*思考 18.*调工具 3.*HTTP\/2 \/ 显式代理/)).toBeInTheDocument();
    expect(screen.getByText("停顿 3.00s")).toBeInTheDocument();

    view.rerender(renderPanel(true, true));
    expect(screen.queryByText(/载荷 ↑/)).not.toBeInTheDocument();
    expect(screen.queryByText(/停顿/)).not.toBeInTheDocument();
    expect(screen.getByText("截断")).toBeInTheDocument();
    view.rerender(renderPanel(true, false, createRequestLogSummary()));
    expect(screen.queryByText(/载荷 ↑|图×/)).not.toBeInTheDocument();
    expect(screen.queryByText("截断")).not.toBeInTheDocument();
  });

  it("hides the inline upload badge for a fast loopback sample over 200 ms", () => {
    const log = createRequestLogSummary({
      duration_ms: 1000,
      ttfb_ms: 800,
      request_telemetry_json: JSON.stringify({
        v: 1,
        timing: {
          final_attempt_send_offset_ms: 20,
          connect_wait_ms: 30,
          upload_ms: 250,
          response_headers_ms: 700,
        },
        payload: { request_wire_bytes: 32 * 1024 * 1024 },
        network: { proxy_mode: "explicit", proxy_label: "socks5h://[::1]:1080" },
      }),
    });

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          traces={[]}
          requestLogs={[log]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable
          compactModeOverride={false}
          richMetricsRow
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.queryByText(/^\(传 /)).not.toBeInTheDocument();
    expect(screen.getByText(/上传 未单独测得（回环代理）/)).toBeInTheDocument();
    expect(screen.getByText("800ms").closest("[title]")).toHaveAttribute(
      "title",
      expect.stringMatching(/上传与等待响应头 670ms[\s\S]*上传 未单独测得（回环代理）/)
    );
  });

  it("renders each live inference request as concurrency when explicitly enabled", () => {
    const renderPanel = (
      activeRequests: ActiveRequestSnapshotItem[],
      activeRequestsAvailable: boolean | null,
      showCurrentConcurrency = true
    ) => (
      <MemoryRouter>
        <HomeRequestLogsPanel
          traces={[]}
          activeRequests={activeRequests}
          activeRequestsAvailable={activeRequestsAvailable}
          showCurrentConcurrency={showCurrentConcurrency}
          requestLogs={[]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );
    const parents = Array.from({ length: 3 }, (_, index) =>
      activeRequest({
        trace_id: `parent-${index + 1}`,
        session_id: `parent-session-${index + 1}`,
      })
    );
    const subagents = Array.from({ length: 10 }, (_, index) =>
      activeRequest({
        trace_id: `subagent-${index + 1}`,
        session_id: `subagent-session-${index + 1}`,
      })
    );
    const auxiliary = activeRequest({
      trace_id: "search",
      path: "/v1/alpha/search",
      session_id: "search",
    });
    const view = render(renderPanel([...parents, ...subagents, auxiliary], true));

    const exactCount = screen.getByLabelText("当前并发 13");
    expect(exactCount).toHaveAccessibleDescription(
      "按活跃模型推理请求统计；同一会话与子代理的每个请求均计 1"
    );
    expect(within(exactCount).getByText("13")).toHaveClass(
      "font-mono",
      "tabular-nums",
      "text-primary"
    );

    view.rerender(renderPanel([...parents, ...subagents.slice(0, -2), auxiliary], true));
    expect(within(screen.getByLabelText("当前并发 11")).getByText("11")).toBeInTheDocument();

    view.rerender(renderPanel([], true));
    expect(screen.getByLabelText("当前并发 0")).toBeInTheDocument();

    view.rerender(renderPanel([], false));
    expect(within(screen.getByLabelText("当前并发 不可用")).getByText("--")).toBeInTheDocument();

    view.rerender(renderPanel([], true, false));
    expect(screen.queryByText("当前并发")).not.toBeInTheDocument();
  });

  it("reports scroll metrics and preserves reading position controls without the list header", () => {
    const onRequestLogsTopChange = vi.fn();
    const onRequestLogsScrollMetrics = vi.fn();
    const onShowNewRequestLogs = vi.fn();
    const virtualizedRequestLogs = makeRequestLogs(
      Array.from({ length: 35 }, (_, index) => ({
        id: 35 - index,
        trace_id: `trace-${35 - index}`,
        requested_model: `model-${35 - index}`,
      }))
    );
    const renderPanel = (presentationResetKey = 0) => (
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ header: false }}
          showCurrentConcurrency
          traces={[]}
          activeRequests={[]}
          requestLogs={virtualizedRequestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          pendingNewRequestCount={3}
          onRequestLogsTopChange={onRequestLogsTopChange}
          onRequestLogsScrollMetrics={onRequestLogsScrollMetrics}
          onShowNewRequestLogs={onShowNewRequestLogs}
          presentationResetKey={presentationResetKey}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );
    const view = render(renderPanel());
    expect(screen.queryByText("最近代理记录")).not.toBeInTheDocument();
    expect(screen.queryByText("当前并发")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "刷新" })).not.toBeInTheDocument();
    const scrollContainer = screen.getByTestId("request-logs-scroll-container");
    Object.defineProperties(scrollContainer, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 500 },
    });
    onRequestLogsTopChange.mockClear();

    scrollContainer.scrollTop = 5;
    fireEvent.scroll(scrollContainer);
    expect(onRequestLogsTopChange).toHaveBeenLastCalledWith(false);
    expect(onRequestLogsScrollMetrics).toHaveBeenLastCalledWith({ scrollTop: 5, maxScrollTop: 400 });

    scrollContainer.scrollTop = 4;
    fireEvent.scroll(scrollContainer);
    expect(onRequestLogsTopChange).toHaveBeenLastCalledWith(true);
    expect(onRequestLogsScrollMetrics).toHaveBeenLastCalledWith({ scrollTop: 4, maxScrollTop: 400 });

    scrollContainer.scrollTop = 12;
    fireEvent.scroll(scrollContainer);
    onRequestLogsTopChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "有 3 条新请求" }));
    expect(scrollContainer.scrollTop).toBe(0);
    expect(onRequestLogsTopChange).toHaveBeenCalledWith(true);
    expect(onShowNewRequestLogs).toHaveBeenCalledTimes(1);

    scrollContainer.scrollTop = 12;
    fireEvent.scroll(scrollContainer);
    onRequestLogsTopChange.mockClear();
    view.rerender(renderPanel(1));
    expect(scrollContainer.scrollTop).toBe(0);
    expect(onRequestLogsTopChange).toHaveBeenCalledWith(true);
  });

  it("shows the Codex system request badge only for a valid structured marker", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 1,
              trace_id: "codex-system",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-5.4-mini",
              special_settings_json: JSON.stringify([
                { type: "codex_system_request", threadSource: "system" },
              ]),
            },
            {
              id: 2,
              trace_id: "codex-user",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-5.4-mini",
              special_settings_json: null,
            },
            {
              id: 3,
              trace_id: "codex-malformed",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-5.4-mini",
              special_settings_json: "bad-json",
            },
            {
              id: 4,
              trace_id: "claude-spoofed-marker",
              cli_key: "claude",
              special_settings_json: JSON.stringify([
                { type: "codex_system_request", threadSource: "system" },
              ]),
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getAllByText("Codex 系统请求")).toHaveLength(1);

    fireEvent.click(screen.getByRole("switch", { name: "最近使用记录简洁模式" }));
    expect(screen.getAllByText("Codex 系统请求")).toHaveLength(1);
  });

  it("keeps Codex model names and renders validated context compaction badges", () => {
    const compactionMarker = (
      mode: "local" | "remote" | "unknown",
      implementation: "responses" | "responses_compact" | "responses_compaction_v2" | "unknown"
    ) => ({
      type: "codex_context_compaction",
      mode,
      implementation,
      trigger: implementation === "responses" ? "manual" : "auto",
      reason: implementation === "responses" ? "user_requested" : "context_limit",
      phase: implementation === "responses" ? "standalone_turn" : "pre_turn",
      strategy: implementation === "responses" ? "memento" : "prefix_compaction",
    });

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 11,
              trace_id: "codex-local-compaction",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-local-marker",
              special_settings_json: JSON.stringify([compactionMarker("local", "responses")]),
            },
            {
              id: 12,
              trace_id: "codex-remote-v1-compaction",
              cli_key: "codex",
              path: "/v1/responses/compact",
              requested_model: "gpt-remote-v1-marker",
              special_settings_json: JSON.stringify([
                compactionMarker("remote", "responses_compact"),
              ]),
            },
            {
              id: 13,
              trace_id: "codex-remote-v2-compaction",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-remote-v2-marker",
              special_settings_json: JSON.stringify([
                compactionMarker("remote", "responses_compaction_v2"),
              ]),
            },
            {
              id: 14,
              trace_id: "codex-unknown-compaction",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-unknown-marker",
              special_settings_json: JSON.stringify([
                {
                  ...compactionMarker("unknown", "unknown"),
                  trigger: "unknown",
                  reason: "unknown",
                  phase: "unknown",
                  strategy: "unknown",
                },
              ]),
            },
            {
              id: 15,
              trace_id: "codex-future-compaction",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-future-marker",
              special_settings_json: JSON.stringify([
                {
                  ...compactionMarker("remote", "responses_compact"),
                  strategy: "future_strategy",
                },
              ]),
            },
            {
              id: 16,
              trace_id: "claude-spoofed-compaction",
              cli_key: "claude",
              requested_model: "claude-marker",
              special_settings_json: JSON.stringify([compactionMarker("local", "responses")]),
            },
            {
              id: 17,
              trace_id: "response-rule-hit",
              cli_key: "claude",
              requested_model: "claude-rule-marker",
              special_settings_json: JSON.stringify([
                {
                  type: "upstream_error_response_rule",
                  ruleId: "8ca12e7b-4f19-45f7-9185-cc6fbd951c51",
                  ruleName: "限额响应",
                  providerId: 7,
                  providerName: "中转站",
                  upstreamStatus: 429,
                  clientStatus: 503,
                  statusMode: "override",
                  messageMode: "passthrough",
                },
              ]),
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("gpt-local-marker-unknown")).toBeInTheDocument();
    expect(screen.getByText("gpt-remote-v1-marker-unknown")).toBeInTheDocument();
    expect(screen.getByText("gpt-remote-v2-marker-unknown")).toBeInTheDocument();

    const localBadge = screen.getByText("上下文压缩 · 本地");
    expect(localBadge).toHaveAttribute("title", expect.stringContaining("实现：本地（responses）"));

    const remoteTitles = screen
      .getAllByText("上下文压缩 · 远程")
      .map((badge) => badge.getAttribute("title"));
    expect(remoteTitles).toEqual(
      expect.arrayContaining([
        expect.stringContaining("实现：远程 v1（responses_compact）"),
        expect.stringContaining("实现：远程 v2（responses_compaction_v2）"),
      ])
    );
    expect(screen.getByText("上下文压缩 · 未知")).toHaveAttribute(
      "title",
      expect.stringContaining("实现：未知")
    );
    expect(screen.queryAllByText(/上下文压缩 ·/)).toHaveLength(4);
    expect(screen.getByText("响应规则 · 限额响应").parentElement).toHaveAttribute(
      "title",
      expect.stringContaining("状态码：429 → 503")
    );
  });

  it("renders traces + logs and supports refresh/select", () => {

    const traces: TraceSession[] = [
      {
        trace_id: "t-live",
        cli_key: "claude",
        session_id: "claude-live-session",
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "claude-3-opus",
        first_seen_ms: Date.now() - 1000,
        last_seen_ms: Date.now() - 200,
        attempts: [
          {
            trace_id: "t-live",
            cli_key: "claude",
            method: "POST",
            path: "/v1/messages",
            query: null,
            attempt_index: 1,
            provider_id: 1,
            provider_name: "P1",
            base_url: "https://p1",
            outcome: "started",
            status: null,
            attempt_started_ms: 0,
            attempt_duration_ms: 0,
            session_reuse: false,
          } as any,
        ],
      },
    ];

    const requestLogs = makeRequestLogs([
      {
        id: 1,
        trace_id: "t1",
        cli_key: "claude",
        session_id: "claude-log-session",
        method: "POST",
        path: "/v1/messages",
        requested_model: "claude-3-opus",
        status: 200,
        error_code: null,
        duration_ms: 1234,
        ttfb_ms: 120,
        attempt_count: 1,
        has_failover: false,
        start_provider_id: 1,
        start_provider_name: "P1",
        final_provider_id: 1,
        final_provider_name: "P1",
        final_provider_source_id: 7,
        final_provider_source_name: "OpenAI Primary",
        route: [
          createRequestLogRouteHop({
            provider_id: 1,
            provider_name: "P1",
            ok: true,
            status: 200,
          }),
        ],
        session_reuse: false,
        input_tokens: 10,
        output_tokens: 20,
        total_tokens: 30,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_creation_5m_input_tokens: 0,
        cache_creation_1h_input_tokens: 0,
        cost_usd: 0.123456,
        cost_multiplier: 1,
        created_at: Math.floor(Date.now() / 1000),
      },
    ]);

    const onRefreshRequestLogs = vi.fn();
    const onSelectLogId = vi.fn();

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          compactModeOverride={false}
          traces={traces}
          activeRequests={[
            activeRequest({
              trace_id: "t-live",
              session_id: "claude-live-session",
              requested_model: "claude-3-opus",
            }),
            activeRequest({ trace_id: "t-log-claude", requested_model: "claude-3-opus" }),
            activeRequest({
              trace_id: "t-live-codex",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-5",
            }),
          ]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={onRefreshRequestLogs}
          selectedLogId={null}
          onSelectLogId={onSelectLogId}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("最近代理记录")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /claude-3-opus.*P1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "最近使用记录简洁模式" }));
    expect(screen.getByRole("button", { name: /claude-3-opus.*P1/ })).toBeInTheDocument();
    expect(screen.getByText("$0.123456")).toBeInTheDocument();
    expect(screen.getByText("$0.123456").closest("div")?.getAttribute("title")).toBe("$0.123456");
    expect(screen.queryByText("source: OpenAI Primary")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    expect(onRefreshRequestLogs).toHaveBeenCalled();

    const historicalLogButton = screen.getByText("$0.123456").closest("button");
    expect(historicalLogButton).not.toBeNull();
    fireEvent.click(historicalLogButton!);
    expect(historicalLogButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("request-log-inline-detail-1")).toBeInTheDocument();
    expect(onSelectLogId).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "完整详情 / 原始数据" }));
    expect(onSelectLogId).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.queryByTestId("request-log-inline-detail-1")).not.toBeInTheDocument();
  });

  it.each([
    { scenario: "measured upload", durationMs: 1600, loopback: false },
    { scenario: "unmeasured loopback upload without headers", durationMs: 1600, loopback: true },
    { scenario: "invalid total duration", durationMs: -1, loopback: false },
  ])("labels positive inline waterfall stages and marks matching metrics: $scenario", ({ durationMs, loopback }) => {
    const log = createRequestLogSummary({
      requested_model: "waterfall-model",
      duration_ms: durationMs,
      ttfb_ms: 200,
      upstream_stream_duration_ms: 1000,
      upstream_stream_timing_version: 1,
      request_telemetry_json: JSON.stringify({
        v: 1,
        timing: {
          gateway_prepare_ms: 8,
          final_attempt_send_offset_ms: 16,
          connect_wait_ms: 0,
          upload_ms: 1,
          ...(loopback ? {} : { response_headers_ms: 150 }),
          first_output_ms: 300,
        },
        payload: { request_wire_bytes: 1024 },
        network: loopback ? { proxy_mode: "explicit", proxy_label: "http://127.0.0.1:7890" } : undefined,
      }),
    });

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          traces={[]}
          requestLogs={[log]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: /waterfall-model/ }));
    const inlineDetail = within(screen.getByTestId(`request-log-inline-detail-${log.id}`));
    const segmentTitles = ["准备 8ms", "请求体上传 1ms", "流式吐字 1.00s"];
    const findDot = (label: string) => inlineDetail.getByText(label).querySelector('[aria-hidden="true"]');
    if (durationMs === -1) {
      for (const title of segmentTitles) {
        expect(inlineDetail.queryByTitle(title)).not.toBeInTheDocument();
      }
      expect(findDot("切换损耗")).not.toBeInTheDocument();
      expect(findDot("上传耗时")).not.toBeInTheDocument();
      expect(findDot("纯吐字")).not.toBeInTheDocument();
      return;
    }

    for (const title of segmentTitles) {
      expect(inlineDetail.getByTitle(title)).toBeInTheDocument();
    }
    expect(inlineDetail.queryByTitle("建连等待 0ms")).not.toBeInTheDocument();

    expect(findDot("切换损耗")).toBeInTheDocument();
    expect(findDot("纯吐字")).toBeInTheDocument();
    expect(findDot("建连等待")).not.toBeInTheDocument();
    expect(findDot("首包 TTFB")).not.toBeInTheDocument();
    expect(findDot("真首字 TTFT")).not.toBeInTheDocument();
    if (loopback) {
      expect(inlineDetail.getByText("未单独测得（回环代理）")).toBeInTheDocument();
      expect(findDot("上传耗时")).not.toBeInTheDocument();
    } else {
      expect(findDot("上传耗时")).toBeInTheDocument();
    }
  });

  it("shows canonical cache buckets, preserves zero, and hides missing cache creation", () => {
    const renderPanel = (requestLog: RequestLogSummary) => (
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={[requestLog]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );
    const baseLog = createRequestLogSummary({
      id: 51,
      trace_id: "trace-cache-creation",
      cli_key: "codex",
      path: "/v1/responses",
      requested_model: "gpt-5.6-sol",
      input_tokens: 1000,
      effective_input_tokens: 700,
      output_tokens: 50,
      total_tokens: 1050,
      cache_read_input_tokens: 100,
      cache_creation_input_tokens: 200,
    });
    const view = render(renderPanel(baseLog));

    const expectMetric = (label: string, value: string) => {
      const card = screen.getByRole("button", { name: /gpt-5\.6-sol/ });
      const metric = within(card).getByText(label).parentElement;
      expect(metric).not.toBeNull();
      expect(within(metric as HTMLElement).getByText(value)).toBeInTheDocument();
      return metric as HTMLElement;
    };

    expectMetric("未缓存输入", "700");
    expectMetric("缓存写入", "200");
    expectMetric("缓存读取", "100");

    view.rerender(
      renderPanel(
        createRequestLogSummary({
          ...baseLog,
          cache_creation_5m_input_tokens: 25,
          cache_creation_1h_input_tokens: 50,
        })
      )
    );
    expect(within(expectMetric("缓存写入", "25")).getByText("(5m)")).toBeInTheDocument();

    view.rerender(
      renderPanel(
        createRequestLogSummary({
          ...baseLog,
          cache_creation_input_tokens: 0,
          cache_creation_5m_input_tokens: null,
          cache_creation_1h_input_tokens: null,
        })
      )
    );
    expectMetric("缓存写入", "0");

    view.rerender(
      renderPanel(
        createRequestLogSummary({
          ...baseLog,
          cache_creation_input_tokens: null,
          cache_creation_5m_input_tokens: 0,
          cache_creation_1h_input_tokens: null,
        })
      )
    );
    expect(within(expectMetric("缓存写入", "0")).queryByText("(5m)")).not.toBeInTheDocument();

    view.rerender(
      renderPanel(
        createRequestLogSummary({
          ...baseLog,
          output_tokens: null,
          cache_creation_input_tokens: null,
          cache_creation_5m_input_tokens: null,
          cache_creation_1h_input_tokens: null,
        })
      )
    );
    const inputMetric = expectMetric("未缓存输入", "700");
    const outputMetric = expectMetric("输出", "—");
    expect(outputMetric.parentElement).toBe(inputMetric.parentElement);
    expect(inputMetric.nextElementSibling).toBe(outputMetric);
    const cacheReadMetric = expectMetric("缓存读取", "100");
    const cacheWriteMetric = expectMetric("缓存写入", "—");
    expect(cacheWriteMetric.parentElement).toBe(cacheReadMetric.parentElement);
    expect(cacheReadMetric.nextElementSibling).toBe(cacheWriteMetric);
  });

  it("renders Claude model mapping from historical request logs", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 41,
              trace_id: "t-mapped-log",
              cli_key: "claude",
              method: "POST",
              path: "/v1/messages",
              requested_model: "claude-sonnet",
              status: 200,
              error_code: null,
              special_settings_json: JSON.stringify([
                {
                  type: "claude_model_mapping",
                  scope: "attempt",
                  applied: true,
                  providerId: 1,
                  providerName: "Provider A",
                  requestedModel: "claude-sonnet",
                  effectiveModel: "gpt-5.4",
                  mappingKind: "sonnet",
                },
              ]),
              duration_ms: 1234,
              ttfb_ms: 120,
              attempt_count: 1,
              has_failover: false,
              start_provider_id: 1,
              start_provider_name: "Provider A",
              final_provider_id: 1,
              final_provider_name: "Provider A",
              route: [
                createRequestLogRouteHop({
                  provider_id: 1,
                  provider_name: "Provider A",
                  ok: true,
                  status: 200,
                }),
              ],
              session_reuse: false,
              created_at: TEST_CREATED_AT_SECONDS,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("claude-sonnet → gpt-5.4")).toBeInTheDocument();
  });

  it("renders Codex model with reasoning effort from explicit settings or unknown fallback", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 43,
              trace_id: "t-codex-effort-explicit",
              cli_key: "codex",
              method: "POST",
              path: "/v1/responses",
              requested_model: "gpt-5.5",
              status: 200,
              special_settings_json: JSON.stringify([
                { type: "codex_reasoning_effort", source: "request", effort: "high" },
              ]),
              final_provider_name: "Provider A",
              created_at: Math.floor(Date.now() / 1000),
            },
            {
              id: 44,
              trace_id: "t-codex-effort-unknown",
              cli_key: "codex",
              method: "POST",
              path: "/v1/responses",
              requested_model: "gpt-future",
              status: 200,
              final_provider_name: "Provider B",
              created_at: Math.floor(Date.now() / 1000),
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByTitle("Codex / gpt-5.5-high")).toBeInTheDocument();
    expect(screen.getByTitle("Codex / gpt-future-unknown")).toBeInTheDocument();
  });

  it("renders Codex model route mismatch and system request signals together", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 45,
              trace_id: "t-codex-route-mismatch",
              cli_key: "codex",
              method: "POST",
              path: "/v1/responses",
              requested_model: "gpt-5.5",
              status: 200,
              special_settings_json: JSON.stringify([
                { type: "codex_system_request", threadSource: "system" },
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
              final_provider_id: 2,
              final_provider_name: "Provider B",
              created_at: TEST_CREATED_AT_SECONDS,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    const routeText = screen.getByText("gpt-5.5-high -> gpt-5.4-mini-low");
    expect(routeText).toBeInTheDocument();
    expect(routeText).toHaveClass("text-rose-600");
    expect(screen.getByText("模型路由")).toBeInTheDocument();
    expect(screen.getByText("Codex 系统请求")).toBeInTheDocument();
    expect(screen.getAllByTitle(/模型\/思考等级不一致/).length).toBeGreaterThanOrEqual(1);
  });

  it("renders codex-auto-review route mappings with neutral styling", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 46,
              trace_id: "t-codex-auto-review-route",
              cli_key: "codex",
              method: "POST",
              path: "/v1/responses",
              requested_model: "codex-auto-review",
              status: 200,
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
              final_provider_id: 34,
              final_provider_name: "AI INPUT-Air",
              created_at: TEST_CREATED_AT_SECONDS,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    const routeText = screen.getByText("codex-auto-review-low -> gpt-5.4-low");
    expect(routeText).toBeInTheDocument();
    expect(routeText).toHaveClass("text-sky-700");
    expect(routeText).not.toHaveClass("text-rose-600");
    expect(screen.getByText("自动审核映射")).toBeInTheDocument();
    expect(screen.getAllByTitle(/自动审核模型映射/).length).toBeGreaterThanOrEqual(1);
  });

  it("prefers the final provider mapping from historical request logs", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 42,
              trace_id: "t-mapped-failover-log",
              cli_key: "claude",
              method: "POST",
              path: "/v1/messages",
              requested_model: "claude-sonnet",
              status: 200,
              error_code: null,
              special_settings_json: JSON.stringify([
                {
                  type: "claude_model_mapping",
                  scope: "attempt",
                  applied: true,
                  providerId: 1,
                  providerName: "Provider A",
                  requestedModel: "claude-sonnet",
                  effectiveModel: "gpt-4.1",
                  mappingKind: "sonnet",
                },
                {
                  type: "claude_model_mapping",
                  scope: "attempt",
                  applied: true,
                  providerId: 2,
                  providerName: "Provider B",
                  requestedModel: "claude-sonnet",
                  effectiveModel: "gpt-5.4",
                  mappingKind: "sonnet",
                },
                {
                  type: "claude_model_mapping",
                  scope: "attempt",
                  applied: true,
                  providerId: 1,
                  providerName: "Provider A",
                  requestedModel: "claude-sonnet",
                  effectiveModel: "gpt-4.1-mini",
                  mappingKind: "sonnet",
                },
              ]),
              duration_ms: 1234,
              ttfb_ms: 120,
              attempt_count: 3,
              has_failover: true,
              start_provider_id: 1,
              start_provider_name: "Provider A",
              final_provider_id: 2,
              final_provider_name: "Provider B",
              route: [
                createRequestLogRouteHop({
                  provider_id: 1,
                  provider_name: "Provider A",
                  ok: false,
                  status: 500,
                }),
                createRequestLogRouteHop({
                  provider_id: 2,
                  provider_name: "Provider B",
                  ok: true,
                  status: 200,
                }),
              ],
              session_reuse: false,
              created_at: TEST_CREATED_AT_SECONDS,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("claude-sonnet → gpt-5.4")).toBeInTheDocument();
    expect(screen.queryByText("claude-sonnet → gpt-4.1-mini")).not.toBeInTheDocument();
  });

  it("keeps Claude realtime traces visible when the persisted request log already exists", () => {
    const traces: TraceSession[] = [
      {
        trace_id: "t-log-claude",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "claude-3-opus",
        first_seen_ms: Date.now() - 1000,
        last_seen_ms: Date.now() - 200,
        attempts: [],
      },
      {
        trace_id: "t-live-codex",
        cli_key: "codex",
        method: "POST",
        path: "/v1/responses",
        query: null,
        requested_model: "gpt-5",
        first_seen_ms: Date.now() - 1000,
        last_seen_ms: Date.now() - 200,
        attempts: [],
      },
    ];

    const requestLogs = makeRequestLogs([
      {
        id: 1,
        trace_id: "t-log-claude",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "claude-3-opus",
        status: null,
        error_code: null,
        duration_ms: 0,
        ttfb_ms: null,
        attempt_count: 0,
        has_failover: false,
        start_provider_id: 0,
        start_provider_name: "Unknown",
        final_provider_id: 0,
        final_provider_name: "Unknown",
        route: [],
        session_reuse: false,
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cost_usd: null,
        cost_multiplier: 1,
        created_at: Math.floor(Date.now() / 1000),
      },
    ]);

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          compactModeOverride={false}
          traces={traces}
          activeRequests={[
            activeRequest({ trace_id: "t-log-claude", requested_model: "claude-3-opus" }),
            activeRequest({
              trace_id: "t-live-codex",
              cli_key: "codex",
              path: "/v1/responses",
              requested_model: "gpt-5",
            }),
          ]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getAllByText("claude-3-opus")).toHaveLength(1);
    expect(screen.getByText("gpt-5-unknown")).toBeInTheDocument();
    expect(screen.getAllByText("进行中")).toHaveLength(2);
    expect(screen.queryByText("当前没有最近使用记录")).not.toBeInTheDocument();
  });

  it("shows status-null logs without active registry entry as interrupted history rows", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-29T12:00:00.000Z"));
    const setIntervalSpy = vi.spyOn(window, "setInterval");


    const requestLogs = makeRequestLogs([
      {
        id: 11,
        trace_id: "t-pending-claude",
        cli_key: "claude",
        session_id: "claude-session-missing-live-event",
        method: "POST",
        path: "/v1/messages",
        requested_model: "claude-3-opus",
        status: null,
        error_code: null,
        duration_ms: 0,
        ttfb_ms: null,
        attempt_count: 0,
        has_failover: false,
        start_provider_id: 0,
        start_provider_name: "Unknown",
        final_provider_id: 0,
        final_provider_name: "Unknown",
        route: [],
        session_reuse: false,
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cost_usd: null,
        cost_multiplier: 1,
        created_at_ms: Date.now() - 11 * 60 * 1000,
        created_at: Math.floor((Date.now() - 11 * 60 * 1000) / 1000),
      },
    ]);

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          traces={[]}
          activeRequests={[]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    // A persisted placeholder alone is historical/incomplete, not a live request.
    expect(screen.queryByText("进行中")).not.toBeInTheDocument();
    expect(screen.getByText("未完成")).toBeInTheDocument();
    expect(screen.queryByText("当前阶段")).not.toBeInTheDocument();
    // The log renders as a clickable card in the list.
    expect(screen.getByRole("button", { name: /claude-3-opus/ })).toBeInTheDocument();
    expect(setIntervalSpy).not.toHaveBeenCalled();
    setIntervalSpy.mockRestore();
  });

  it("uses wall-clock time when an already-expired terminal trace arrives while idle", () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-03-29T12:00:00.000Z").getTime();
    vi.setSystemTime(baseTime);
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    const commonProps = {
      requestLogsLoading: false,
      requestLogsRefreshing: false,
      requestLogsAvailable: true,
      onRefreshRequestLogs: vi.fn(),
      selectedLogId: null,
      onSelectLogId: vi.fn(),
    };
    const view = render(
      <MemoryRouter>
        <HomeRequestLogsPanel traces={[]} activeRequests={[]} requestLogs={[]} {...commonProps} />
      </MemoryRouter>
    );

    vi.setSystemTime(baseTime + 10_000);
    const expiredTrace: TraceSession = {
      trace_id: "expired-terminal",
      cli_key: "claude",
      session_id: null,
      method: "POST",
      path: "/v1/messages",
      query: null,
      requested_model: "expired-model",
      first_seen_ms: baseTime - 500,
      last_seen_ms: baseTime,
      attempts: [],
    };
    const completedLog = makeRequestLogs([
      {
        id: 12,
        trace_id: "expired-terminal",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "expired-model",
        status: 200,
        error_code: null,
        duration_ms: 500,
        created_at_ms: baseTime,
        created_at: Math.floor(baseTime / 1000),
      },
    ]);

    view.rerender(
      <MemoryRouter>
        <HomeRequestLogsPanel
          traces={[expiredTrace]}
          activeRequests={[]}
          requestLogs={completedLog}
          {...commonProps}
        />
      </MemoryRouter>
    );

    expect(screen.getByRole("button", { name: /expired-model/ })).toBeInTheDocument();
    expect(setIntervalSpy).not.toHaveBeenCalled();
    setIntervalSpy.mockRestore();
  });

  it("shows active registry requests before a persisted request log row exists", () => {
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          traces={[]}
          activeRequests={[
            activeRequest({
              trace_id: "t-active-only",
              cli_key: "codex",
              method: "POST",
              path: "/v1/responses",
              requested_model: "gpt-5",
            }),
          ]}
          requestLogs={[]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("进行中")).toBeInTheDocument();
    expect(screen.getByText("当前阶段")).toBeInTheDocument();
    expect(screen.getByText("等待首个尝试")).toBeInTheDocument();
    expect(screen.getByTitle("Codex / gpt-5-unknown")).toBeInTheDocument();
    expect(setIntervalSpy).toHaveBeenCalled();
    setIntervalSpy.mockRestore();
    expect(screen.queryByRole("button", { name: /gpt-5/ })).not.toBeInTheDocument();
    expect(screen.queryByText("当前没有最近使用记录")).not.toBeInTheDocument();
  });

  it("keeps Home activity order by default and supports preserving source order", () => {
    const nowMs = Date.now();
    const requestLogs = makeRequestLogs([
      {
        id: 61,
        trace_id: "t-interrupted-newer",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "interrupted-newer-model",
        status: null,
        error_code: null,
        created_at_ms: nowMs,
        created_at: Math.floor(nowMs / 1000),
      },
      {
        id: 62,
        trace_id: "t-completed-older",
        cli_key: "codex",
        method: "POST",
        path: "/v1/responses",
        requested_model: "completed-older-model",
        status: 200,
        error_code: null,
        created_at_ms: nowMs - 60_000,
        created_at: Math.floor((nowMs - 60_000) / 1000),
      },
    ]);

    const renderPanel = (requestLogOrder?: RequestLogProjectionOrder) => (
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          traces={[]}
          activeRequests={[]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          requestLogOrder={requestLogOrder}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );
    const view = render(renderPanel());

    const completedButton = screen.getByRole("button", { name: /completed-older-model/ });
    const interruptedButton = screen.getByRole("button", { name: /interrupted-newer-model/ });
    expect(screen.queryByText("进行中")).not.toBeInTheDocument();
    expect(screen.getByText("未完成")).toBeInTheDocument();
    expect(completedButton.compareDocumentPosition(interruptedButton)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );

    view.rerender(renderPanel("source"));
    const sourceCompletedButton = screen.getByRole("button", { name: /completed-older-model/ });
    const sourceInterruptedButton = screen.getByRole("button", {
      name: /interrupted-newer-model/,
    });
    expect(sourceInterruptedButton.compareDocumentPosition(sourceCompletedButton)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it("keeps in-progress request logs at the top while preserving time order for the rest", () => {
    const nowMs = Date.now();
    const requestLogs = makeRequestLogs([
      {
        id: 21,
        trace_id: "t-completed-newer",
        cli_key: "codex",
        method: "POST",
        path: "/v1/responses",
        requested_model: "done-newer-model",
        status: 200,
        error_code: null,
        duration_ms: 1200,
        ttfb_ms: 200,
        attempt_count: 1,
        has_failover: false,
        start_provider_id: 1,
        start_provider_name: "P1",
        final_provider_id: 1,
        final_provider_name: "P1",
        route: [],
        session_reuse: false,
        input_tokens: 10,
        output_tokens: 20,
        total_tokens: 30,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_creation_5m_input_tokens: 0,
        cache_creation_1h_input_tokens: 0,
        cost_usd: 0.01,
        cost_multiplier: 1,
        created_at_ms: nowMs,
        created_at: Math.floor(nowMs / 1000),
      },
      {
        id: 22,
        trace_id: "t-pending-older",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "pending-model",
        status: null,
        error_code: null,
        duration_ms: 0,
        ttfb_ms: null,
        attempt_count: 0,
        has_failover: false,
        start_provider_id: 0,
        start_provider_name: "Unknown",
        final_provider_id: 0,
        final_provider_name: "Unknown",
        route: [],
        session_reuse: false,
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cost_usd: null,
        cost_multiplier: 1,
        created_at_ms: nowMs - 10_000,
        created_at: Math.floor((nowMs - 10_000) / 1000),
      },
      {
        id: 23,
        trace_id: "t-completed-older",
        cli_key: "gemini",
        method: "POST",
        path: "/v1/chat/completions",
        requested_model: "done-older-model",
        status: 500,
        error_code: "GW_UPSTREAM_5XX",
        duration_ms: 2200,
        ttfb_ms: 400,
        attempt_count: 1,
        has_failover: false,
        start_provider_id: 2,
        start_provider_name: "P2",
        final_provider_id: 2,
        final_provider_name: "P2",
        route: [],
        session_reuse: false,
        input_tokens: 5,
        output_tokens: 6,
        total_tokens: 11,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_creation_5m_input_tokens: 0,
        cache_creation_1h_input_tokens: 0,
        cost_usd: 0.02,
        cost_multiplier: 1,
        created_at_ms: nowMs - 20_000,
        created_at: Math.floor((nowMs - 20_000) / 1000),
      },
    ]);

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          traces={[]}
          activeRequests={[
            activeRequest({
              trace_id: "t-pending-older",
              created_at_ms: nowMs - 10_000,
              last_activity_ms: nowMs - 500,
              requested_model: "pending-model",
            }),
          ]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    // Active registry membership synthesizes a realtime card even when the
    // trace store has not seen the request yet.
    expect(screen.getByText("pending-model")).toBeInTheDocument();
    expect(screen.getByText("当前阶段")).toBeInTheDocument();
    expect(screen.getByText("等待首个尝试")).toBeInTheDocument();
    expect(screen.getByText("进行中")).toBeInTheDocument();
    const completedNewerButton = screen.getByRole("button", { name: /done-newer-model/ });
    const completedOlderButton = screen.getByRole("button", { name: /done-older-model/ });

    // The remaining historical rows preserve time order below realtime cards.
    expect(completedNewerButton.compareDocumentPosition(completedOlderButton)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it("shows idle duration for silent in-progress request logs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-29T12:00:00.000Z"));

    const requestLogs = makeRequestLogs([
      {
        id: 91,
        trace_id: "t-idle-pending",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "idle-model",
        status: null,
        error_code: null,
        duration_ms: 0,
        last_activity_ms: Date.now() - 12 * 60 * 1000,
        created_at_ms: Date.now() - 20 * 60 * 1000,
        created_at: Math.floor((Date.now() - 20 * 60 * 1000) / 1000),
      },
    ]);

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          compactModeOverride={false}
          traces={[]}
          activeRequests={[
            activeRequest({
              trace_id: "t-idle-pending",
              created_at_ms: Date.now() - 20 * 60 * 1000,
              last_activity_ms: Date.now() - 12 * 60 * 1000,
              requested_model: "idle-model",
            }),
          ]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("进行中")).toBeInTheDocument();
    expect(screen.getByText("当前阶段")).toBeInTheDocument();
    expect(screen.getByText("已静默 12 分钟")).toBeInTheDocument();
    expect(screen.queryByText("等待首个尝试")).not.toBeInTheDocument();
    expect(screen.getByText("20m0.0s")).toBeInTheDocument();
    expect(screen.queryByText("进行中 · 已静默 12 分钟")).not.toBeInTheDocument();
  });

  it("uses live trace data to show current provider and elapsed duration for in-progress logs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-29T12:00:00.000Z"));

    const traces: TraceSession[] = [
      {
        trace_id: "t-live-provider",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "claude-3-opus",
        first_seen_ms: Date.now() - 6500,
        last_seen_ms: Date.now() - 100,
        attempts: [
          {
            trace_id: "t-live-provider",
            cli_key: "claude",
            session_id: null,
            method: "POST",
            path: "/v1/messages",
            query: null,
            requested_model: "claude-3-opus",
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
    ];

    const requestLogs = makeRequestLogs([
      {
        id: 12,
        trace_id: "t-live-provider",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "claude-3-opus",
        status: null,
        error_code: null,
        duration_ms: 0,
        ttfb_ms: null,
        attempt_count: 0,
        has_failover: false,
        start_provider_id: 0,
        start_provider_name: "Unknown",
        final_provider_id: 0,
        final_provider_name: "Unknown",
        route: [],
        session_reuse: false,
        input_tokens: null,
        output_tokens: null,
        total_tokens: null,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cost_usd: null,
        cost_multiplier: 1,
        created_at: Math.floor(Date.now() / 1000),
      },
    ]);

    const renderPanel = (activityClockNowMs?: number) => (
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          compactModeOverride={false}
          traces={traces}
          activeRequests={[
            activeRequest({
              trace_id: "t-live-provider",
              created_at_ms: traces[0].first_seen_ms,
              last_activity_ms: traces[0].last_seen_ms,
              requested_model: "claude-3-opus",
            }),
          ]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          activityClockNowMs={activityClockNowMs}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );
    const view = render(renderPanel());

    expect(screen.getAllByText("Provider Live").length).toBeGreaterThan(0);
    expect(screen.getByText("6.50s")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.getByText("7.50s")).toBeInTheDocument();

    view.rerender(renderPanel(Date.now()));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText("7.50s")).toBeInTheDocument();
  });

  it("covers status text branches + logs page navigation + rich log row variants", () => {
    const nowMs = Date.now();
    const traces: TraceSession[] = [
      {
        trace_id: "t-old",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "old",
        first_seen_ms: nowMs - 16 * 60 * 1000,
        last_seen_ms: nowMs - 16 * 60 * 1000,
        attempts: [],
      } as any,
      {
        trace_id: "t-live",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "claude-3-opus",
        first_seen_ms: nowMs - 1000,
        last_seen_ms: nowMs - 200,
        attempts: [],
      } as any,
    ];

    const requestLogs = makeRequestLogs([
      {
        id: 1,
        trace_id: "t1",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "claude-3-opus",
        status: 500,
        error_code: "GW_STREAM_ABORTED",
        duration_ms: 1000,
        ttfb_ms: 9000,
        attempt_count: 2,
        has_failover: true,
        start_provider_id: 1,
        start_provider_name: "P1",
        final_provider_id: 0,
        final_provider_name: "Unknown",
        route: [
          createRequestLogRouteHop({ provider_id: 1, provider_name: "P1", ok: true, status: 200 }),
          createRequestLogRouteHop({
            provider_id: 2,
            provider_name: "Unknown",
            ok: false,
            status: null,
            error_code: "GW_UPSTREAM_TIMEOUT",
          }),
        ],
        session_reuse: true,
        input_tokens: 123,
        output_tokens: 1000,
        total_tokens: 1123,
        cache_read_input_tokens: 50,
        cache_creation_input_tokens: null,
        cache_creation_5m_input_tokens: 10,
        cache_creation_1h_input_tokens: 0,
        cost_usd: 9.99,
        cost_multiplier: 1.5,
        created_at: Math.floor(nowMs / 1000),
      },
      {
        id: 2,
        trace_id: "t2",
        cli_key: "codex",
        method: "POST",
        path: "/v1/responses",
        requested_model: " ",
        status: 200,
        error_code: null,
        duration_ms: 500,
        ttfb_ms: 100,
        attempt_count: 1,
        has_failover: false,
        start_provider_id: 1,
        start_provider_name: "P1",
        final_provider_id: 2,
        final_provider_name: "P2",
        route: [],
        session_reuse: false,
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 30,
        cache_creation_5m_input_tokens: null,
        cache_creation_1h_input_tokens: null,
        cost_usd: 0,
        cost_multiplier: 1,
        created_at: Math.floor(nowMs / 1000),
      },
    ]);

    const onRefreshRequestLogs = vi.fn();
    const onSelectLogId = vi.fn();

    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route
            path="/"
            element={
              <HomeRequestLogsPanel
                displayOptions={{ customTooltip: true }}
                traces={traces}
                requestLogs={requestLogs}
                requestLogsLoading={false}
                requestLogsRefreshing={false}
                requestLogsAvailable={true}
                onRefreshRequestLogs={onRefreshRequestLogs}
                selectedLogId={1}
                onSelectLogId={onSelectLogId}
              />
            }
          />
          <Route path="/logs" element={<div>LOGS_PAGE</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("共 2 条")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "最近使用记录简洁模式" }));

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    expect(onRefreshRequestLogs).toHaveBeenCalled();

    // row click expands inline detail; action button opens the full detail dialog
    const claudeRowButton = screen.getByRole("button", { name: /claude-3-opus/ });
    fireEvent.click(claudeRowButton);
    expect(claudeRowButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("request-log-inline-detail-1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "完整详情 / 原始数据" }));
    expect(onSelectLogId).toHaveBeenCalledWith(1);

    // spot-check some conditional text rendering paths
    expect(screen.getAllByText("未知").length).toBeGreaterThan(0);
    expect(screen.getByText("切1·请2")).toBeInTheDocument();
    expect(screen.getByText("会话复用")).toBeInTheDocument();
    expect(screen.getByText("x1.50")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /500 已中断/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "代理记录" }));
    expect(screen.getByText("LOGS_PAGE")).toBeInTheDocument();
  });

  it("shows free when cost multiplier is zero", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 9,
              trace_id: "t-free",
              cli_key: "gemini",
              method: "POST",
              path: "/v1/chat/completions",
              requested_model: "gemini-2.5-pro",
              status: 200,
              error_code: null,
              duration_ms: 800,
              ttfb_ms: 200,
              attempt_count: 1,
              has_failover: false,
              start_provider_id: 1,
              start_provider_name: "P1",
              final_provider_id: 1,
              final_provider_name: "P1",
              route: [],
              session_reuse: false,
              input_tokens: 10,
              output_tokens: 20,
              total_tokens: 30,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
              cache_creation_5m_input_tokens: 0,
              cache_creation_1h_input_tokens: 0,
              cost_usd: 0,
              cost_multiplier: 0,
              created_at: TEST_CREATED_AT_SECONDS,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getAllByText("免费").length).toBeGreaterThan(0);
  });

  it("handles requestLogsAvailable=false (tauri-only) states", () => {
    const onRefreshRequestLogs = vi.fn();
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          traces={[]}
          requestLogs={[]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={false}
          onRefreshRequestLogs={onRefreshRequestLogs}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getAllByText("数据不可用").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "刷新" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "代理记录" })).toBeDisabled();
  });

  it("shows plain 链路 when route exists without failover", () => {
    const onRefreshRequestLogs = vi.fn();
    const requestLogs = makeRequestLogs([
      {
        id: 11,
        trace_id: "t11",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "claude-3-5-sonnet",
        status: 200,
        error_code: null,
        duration_ms: 123,
        ttfb_ms: 12,
        attempt_count: 1,
        has_failover: false,
        start_provider_id: 1,
        start_provider_name: "P1",
        final_provider_id: 1,
        final_provider_name: "P1",
        route: [
          createRequestLogRouteHop({ provider_id: 1, provider_name: "P1", ok: true, status: 200 }),
        ],
        session_reuse: false,
        input_tokens: 1,
        output_tokens: 2,
        total_tokens: 3,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_creation_5m_input_tokens: 0,
        cache_creation_1h_input_tokens: 0,
        cost_usd: 0.01,
        cost_multiplier: 1,
        created_at: Math.floor(Date.now() / 1000),
      },
    ]);

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          traces={[]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={onRefreshRequestLogs}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("switch", { name: "最近使用记录简洁模式" }));
    expect(screen.getByText("直连")).toBeInTheDocument();
    expect(screen.queryByText(/切换 \d+ 次/)).not.toBeInTheDocument();
  });

  it("renders loading/refreshing empty state variants", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          traces={[]}
          requestLogs={[]}
          requestLogsLoading={true}
          requestLogsRefreshing={true}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getAllByText("加载中…").length).toBeGreaterThan(0);
  });

  it("supports page-specific summary and empty state copy", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          title="代理记录列表"
          summaryTextOverride="共 0 / 3 条"
          emptyStateTitle="没有符合筛选条件的代理记录"
          traces={[]}
          requestLogs={[]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("代理记录列表")).toBeInTheDocument();
    expect(screen.getByText("共 0 / 3 条")).toBeInTheDocument();
    expect(screen.getByText("没有符合筛选条件的代理记录")).toBeInTheDocument();
  });

  it("renders preview rows when dev preview is enabled in empty state", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          devPreviewEnabled={true}
          traces={[]}
          requestLogs={[]}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getAllByTitle("Codex / gpt-5.4-none").length).toBeGreaterThan(0);
    expect(screen.getAllByTitle("Claude / claude-sonnet-4").length).toBeGreaterThan(0);
    expect(screen.getAllByTitle("Gemini / gemini-2.5-pro").length).toBeGreaterThan(0);
    expect(screen.getAllByText("claude-sonnet-4 → gpt-5.4").length).toBeGreaterThan(0);
    expect(screen.getAllByText("免费").length).toBeGreaterThan(0);
    expect(screen.getAllByText("进行中").length).toBeGreaterThan(0);
    expect(screen.getByText("切换处理中")).toBeInTheDocument();
    expect(screen.getByText("等待首个尝试")).toBeInTheDocument();
    expect(screen.getByText("Claude Main → Claude Backup")).toBeInTheDocument();
    expect(screen.queryByText("当前没有最近使用记录")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "关闭预览" })).not.toBeInTheDocument();
  });

  it("renders rich tooltip with attempt counts for failover routes", async () => {
    const user = userEvent.setup();
    const nowMs = Date.now();
    const requestLogs = makeRequestLogs([
      {
        id: 20,
        trace_id: "t20",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        requested_model: "claude-3-opus",
        status: 200,
        error_code: null,
        duration_ms: 3000,
        ttfb_ms: 200,
        attempt_count: 4,
        has_failover: true,
        start_provider_id: 1,
        start_provider_name: "ProvA",
        final_provider_id: 2,
        final_provider_name: "ProvB",
        route: [
          createRequestLogRouteHop({
            provider_id: 1,
            provider_name: "ProvA",
            ok: false,
            attempts: 3,
            status: 500,
            error_code: "GW_UPSTREAM_5XX",
            decision: "failover",
            reason: "status=500",
          }),
          createRequestLogRouteHop({
            provider_id: 2,
            provider_name: "ProvB",
            ok: true,
            attempts: 1,
            status: 200,
          }),
        ],
        session_reuse: false,
        input_tokens: 100,
        output_tokens: 200,
        total_tokens: 300,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_creation_5m_input_tokens: 0,
        cache_creation_1h_input_tokens: 0,
        cost_usd: 0.05,
        cost_multiplier: 1,
        created_at: Math.floor(nowMs / 1000),
      },
    ]);

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          traces={[]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("switch", { name: "最近使用记录简洁模式" }));

    // 标签文本应包含切换摘要
    expect(screen.getByText("切1·重2·请4")).toBeInTheDocument();

    // 鼠标悬停触发 tooltip 显示富文本内容
    const routeLabel = screen.getByText("切1·重2·请4");
    expect(routeLabel).toHaveClass("whitespace-nowrap", "tabular-nums");
    expect(routeLabel).toHaveAccessibleName(
      "2 家供应商，切换 1 次，实际请求 4 次，额外重试 2 次后成功"
    );
    await user.hover(routeLabel);

    const tooltip = await screen.findByRole("tooltip");
    const tooltipPanel = tooltip.closest("[data-side]");
    expect(tooltipPanel).toHaveClass(
      "bg-popover",
      "text-popover-foreground",
      "border-border",
      "overflow-y-auto",
      "max-h-[min(32rem,var(--radix-tooltip-content-available-height,calc(100vh-1.5rem)))]"
    );

    // tooltip 路径概览中应显示 provider 名称
    // ProvA 出现在 tooltip 路径概览 + tooltip 详情行（卡片中 final_provider 是 ProvB）
    await waitFor(() => expect(screen.getAllByText("ProvA").length).toBeGreaterThanOrEqual(2));
    // ProvB 同时出现在卡片 provider 区域和 tooltip 中
    await waitFor(() => expect(screen.getAllByText("ProvB").length).toBeGreaterThanOrEqual(2));
    // 同一供应商失败后额外重试 2 次
    await waitFor(() => expect(screen.getAllByText("失败（重试 2 次）").length).toBeGreaterThan(0));
    // 成功的标签
    await waitFor(() => expect(screen.getAllByText("成功").length).toBeGreaterThan(0));
  });

  it("supports compact mode to show only the first-row fields", async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 31,
              trace_id: "t31",
              cli_key: "codex",
              method: "POST",
              path: "/v1/responses",
              requested_model: "gpt-5.4",
              status: 200,
              error_code: "GW_STREAM_ABORTED",
              special_settings_json: JSON.stringify([
                { type: "client_abort", scope: "stream" },
                {
                  type: "codex_service_tier_result",
                  requestedServiceTier: "priority",
                  actualServiceTier: "priority",
                  billingSourcePreference: "actual",
                  resolvedFrom: "actual",
                  effectivePriority: true,
                },
              ]),
              duration_ms: 3200,
              ttfb_ms: 600,
              attempt_count: 1,
              has_failover: false,
              start_provider_id: 1,
              start_provider_name: "P1",
              final_provider_id: 1,
              final_provider_name: "P1",
              route: [
                createRequestLogRouteHop({
                  provider_id: 1,
                  provider_name: "P1",
                  ok: true,
                  status: 200,
                }),
              ],
              session_reuse: true,
              input_tokens: 100,
              output_tokens: 200,
              total_tokens: 300,
              cache_read_input_tokens: 50,
              cache_creation_input_tokens: 25,
              cache_creation_5m_input_tokens: 0,
              cache_creation_1h_input_tokens: 0,
              cost_usd: 0.01,
              cost_multiplier: 1.5,
              created_at: TEST_CREATED_AT_SECONDS,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByTitle("Codex / gpt-5.4-none")).toBeInTheDocument();
    expect(screen.getAllByText("P1").length).toBeGreaterThan(0);
    expect(screen.getByText("流中断")).toBeInTheDocument();
    expect(screen.queryByText("3.20s")).not.toBeInTheDocument();
    expect(screen.queryByText("未缓存输入")).not.toBeInTheDocument();
    expect(screen.getByText("会话复用")).toBeInTheDocument();
    expect(screen.queryByText("客户端中断")).not.toBeInTheDocument();
    expect(screen.queryByText("fast")).not.toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "最近使用记录简洁模式" }));

    expect(screen.getByText("未缓存输入")).toBeInTheDocument();
    expect(screen.getAllByText("P1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("fast")).toHaveLength(1);
  });

  it("labels all-provider-unavailable logs without blaming the skipped provider", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: true }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 77,
              trace_id: "t-unavailable",
              cli_key: "claude",
              method: "POST",
              path: "/v1/messages",
              requested_model: "claude-sonnet-4",
              status: 503,
              error_code: "GW_ALL_PROVIDERS_UNAVAILABLE",
              duration_ms: 12,
              ttfb_ms: null,
              attempt_count: 1,
              has_failover: false,
              start_provider_id: 0,
              start_provider_name: "Unknown",
              final_provider_id: 0,
              final_provider_name: "Unknown",
              route: [],
              session_reuse: false,
              created_at: TEST_CREATED_AT_SECONDS,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText("无可用供应商")).toBeInTheDocument();
    expect(screen.getAllByText("全部不可用").length).toBeGreaterThan(0);
    expect(screen.getByText(/网关未继续发起上游请求/)).toBeInTheDocument();
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  it("filters failover/retry and model route anomalies via quick filters without CLI tabs", () => {
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false, quickFilters: true }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 1,
              trace_id: "t-normal",
              cli_key: "codex",
              requested_model: "gpt-5.4-high",
              status: 200,
              attempt_count: 1,
              has_failover: false,
              route: [{ provider_id: 1, provider_name: "Direct", ok: true, attempts: 1 }],
              created_at: TEST_CREATED_AT_SECONDS,
            },
            {
              id: 2,
              trace_id: "t-failover",
              cli_key: "claude",
              requested_model: "claude-opus-4",
              status: 200,
              attempt_count: 2,
              has_failover: true,
              route: [
                { provider_id: 1, provider_name: "Main", ok: false, attempts: 1, status: 500 },
                { provider_id: 2, provider_name: "Backup", ok: true, attempts: 1, status: 200 },
              ],
              created_at: TEST_CREATED_AT_SECONDS - 10,
            },
            {
              id: 3,
              trace_id: "t-anomaly",
              cli_key: "codex",
              requested_model: "gpt-6.2-sol",
              status: 200,
              attempt_count: 1,
              has_failover: false,
              special_settings_json: JSON.stringify([
                {
                  type: "model_route_mapping",
                  cliKey: "codex",
                  requestedModel: "gpt-6.2-sol",
                  requestedReasoningEffort: "low",
                  requestedReasoningEffortSource: "request",
                  actualModel: "gpt-6.2-sol",
                  actualReasoningEffort: "medium",
                  actualReasoningEffortSource: "response",
                  modelMismatch: false,
                  effortMismatch: true,
                  mismatch: true,
                  providerId: 3,
                  providerName: "AIHub",
                },
              ]),
              final_provider_id: 3,
              final_provider_name: "AIHub",
              route: [{ provider_id: 3, provider_name: "AIHub", ok: true, attempts: 1 }],
              created_at: TEST_CREATED_AT_SECONDS - 20,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    const filterTabs = screen.getByRole("tablist", { name: "代理记录快捷筛选" });
    expect(within(filterTabs).queryByRole("tab", { name: "Claude" })).not.toBeInTheDocument();
    expect(within(filterTabs).queryByRole("tab", { name: "Codex" })).not.toBeInTheDocument();

    fireEvent.click(within(filterTabs).getByRole("tab", { name: "切换 / 重试" }));
    expect(screen.getByText(/claude-opus-4/)).toBeInTheDocument();
    expect(screen.queryByText(/gpt-5\.4-high/)).not.toBeInTheDocument();

    fireEvent.click(within(filterTabs).getByRole("tab", { name: "模型路由异常" }));
    expect(screen.getByText(/gpt-6\.2-sol-low/)).toBeInTheDocument();
    expect(screen.queryByText(/claude-opus-4/)).not.toBeInTheDocument();
  });

  it("opens the full detail dialog on double-clicking a request log row without leaving it expanded", async () => {
    const user = userEvent.setup();
    const onSelectLogId = vi.fn();
    render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          displayOptions={{ customTooltip: false }}
          compactModeOverride={false}
          traces={[]}
          requestLogs={makeRequestLogs([
            {
              id: 42,
              trace_id: "t-dblclick",
              cli_key: "claude",
              requested_model: "claude-sonnet-4",
              status: 200,
              created_at: TEST_CREATED_AT_SECONDS,
            },
            {
              id: 0,
              trace_id: "t-synthetic",
              cli_key: "codex",
              requested_model: "gpt-5.4-high",
              status: 200,
              created_at: TEST_CREATED_AT_SECONDS - 10,
            },
          ])}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={onSelectLogId}
        />
      </MemoryRouter>
    );

    const validRowButton = screen.getByText(/claude-sonnet-4/).closest("button");
    expect(validRowButton).not.toBeNull();

    await user.dblClick(validRowButton!);
    expect(onSelectLogId).toHaveBeenCalledWith(42);
    expect(validRowButton).toHaveAttribute("aria-expanded", "false");

    onSelectLogId.mockClear();
    const syntheticRowButton = screen.getByText(/gpt-5\.4-high/).closest("button");
    expect(syntheticRowButton).not.toBeNull();

    await user.dblClick(syntheticRowButton!);
    expect(onSelectLogId).not.toHaveBeenCalled();
  });

  it("renders restrained internal source badges and filters all three sources when disabled", () => {
    window.localStorage.removeItem("aio-show-internal-probe-logs");
    const now = Date.now();
    const requestLogs = makeRequestLogs([
      {
        id: 1,
        trace_id: "normal-log",
        cli_key: "claude",
        requested_model: "normal-model",
        internal_source: null,
        created_at: TEST_CREATED_AT_SECONDS,
      },
      {
        id: 2,
        trace_id: "probe-log",
        cli_key: "claude",
        requested_model: "probe-model",
        internal_source: "availability_probe",
        created_at: TEST_CREATED_AT_SECONDS - 1,
      },
      {
        id: 3,
        trace_id: "iq-log",
        cli_key: "codex",
        requested_model: "iq-model",
        internal_source: "iq_test",
        created_at: TEST_CREATED_AT_SECONDS - 2,
      },
      {
        id: 4,
        trace_id: "judge-log",
        cli_key: "gemini",
        requested_model: "judge-model",
        internal_source: "iq_judge",
        created_at: TEST_CREATED_AT_SECONDS - 3,
      },
      {
        id: 5,
        trace_id: "fp-log",
        cli_key: "claude",
        requested_model: "fp-model",
        internal_source: "iq_fingerprint",
        created_at: TEST_CREATED_AT_SECONDS - 4,
      },
      {
        id: 6,
        trace_id: "unknown-log",
        cli_key: "claude",
        requested_model: "unknown-model",
        internal_source: "custom_probe",
        created_at: TEST_CREATED_AT_SECONDS - 5,
      },
    ]);
    const activeRequests: ActiveRequestSnapshotItem[] = [
      activeRequest({
        trace_id: "active-probe",
        requested_model: "active-probe-model",
        internal_source: "iq_fingerprint",
        created_at_ms: now,
        last_activity_ms: now,
      }),
      activeRequest({
        trace_id: "active-normal",
        requested_model: "active-normal-model",
        internal_source: null,
        created_at_ms: now - 10,
        last_activity_ms: now - 10,
      }),
    ];
    const traces: TraceSession[] = [
      {
        trace_id: "active-probe",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "active-probe-model",
        internal_source: "iq_fingerprint",
        first_seen_ms: now,
        last_seen_ms: now,
        attempts: [],
      },
      {
        trace_id: "trace-only-internal",
        cli_key: "claude",
        method: "POST",
        path: "/v1/messages",
        query: null,
        requested_model: "trace-internal-model",
        internal_source: "iq_test",
        first_seen_ms: now - 5,
        last_seen_ms: now - 5,
        attempts: [],
      },
    ];

    try {
      render(
        <MemoryRouter>
          <HomeRequestLogsPanel
            displayOptions={{ internalProbeToggle: true, customTooltip: false }}
            compactModeOverride={false}
            traces={traces}
            activeRequests={activeRequests}
            requestLogs={requestLogs}
            requestLogsLoading={false}
            requestLogsRefreshing={false}
            requestLogsAvailable={true}
            onRefreshRequestLogs={vi.fn()}
            selectedLogId={null}
            onSelectLogId={vi.fn()}
          />
        </MemoryRouter>
      );

      const toggle = screen.getByRole("switch", { name: "显示探测与测试" });
      expect(toggle).toBeChecked();
      expect(screen.getByText("探测")).toBeInTheDocument();
      expect(screen.getByText("智商")).toBeInTheDocument();
      expect(screen.getByText("裁判")).toBeInTheDocument();
      expect(screen.getAllByText("指纹")).toHaveLength(2);
      expect(screen.getByText("内部")).toBeInTheDocument();
      expect(screen.getByText(/active-probe-model/)).toBeInTheDocument();
      expect(screen.getByText(/active-normal-model/)).toBeInTheDocument();

      fireEvent.click(toggle);
      expect(toggle).not.toBeChecked();
      expect(screen.getByText("normal-model")).toBeInTheDocument();
      expect(screen.getByText(/active-normal-model/)).toBeInTheDocument();
      expect(screen.queryByText(/probe-model/)).not.toBeInTheDocument();
      expect(screen.queryByText(/iq-model/)).not.toBeInTheDocument();
      expect(screen.queryByText(/judge-model/)).not.toBeInTheDocument();
      expect(screen.queryByText(/fp-model/)).not.toBeInTheDocument();
      expect(screen.queryByText(/unknown-model/)).not.toBeInTheDocument();
      expect(screen.queryByText(/active-probe-model/)).not.toBeInTheDocument();
      expect(screen.queryByText(/trace-internal-model/)).not.toBeInTheDocument();
    } finally {
      window.localStorage.removeItem("aio-show-internal-probe-logs");
    }
  });

  it("supports dragging, keyboard resizing, persisting, and double-click resetting column widths", () => {
    const requestLogs = makeRequestLogs([
      {
        id: 1,
        cli_key: "codex",
        requested_model: "gpt-6.2-sol",
        final_provider_name: "Primary Relay",
        status: 200,
      },
    ]);

    const { container } = render(
      <MemoryRouter>
        <HomeRequestLogsPanel
          compactModeOverride={false}
          traces={[]}
          requestLogs={requestLogs}
          requestLogsLoading={false}
          requestLogsRefreshing={false}
          requestLogsAvailable={true}
          onRefreshRequestLogs={vi.fn()}
          selectedLogId={null}
          onSelectLogId={vi.fn()}
        />
      </MemoryRouter>
    );

    const gridContainer = container.querySelector(".aio-log-container") as HTMLElement;
    expect(gridContainer).not.toBeNull();
    expect(gridContainer.style.getPropertyValue("--aio-log-grid-columns")).toBe("");
    expect(screen.getAllByRole("separator")).toHaveLength(7);

    // Drag status | model divider +24px right -> status grows from 96px to 120px.
    const statusHandle = screen.getByTestId("log-col-resize-status");
    fireEvent(
      statusHandle,
      new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 100 })
    );
    fireEvent(
      window,
      new MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: 124 })
    );
    expect(gridContainer.style.getPropertyValue("--aio-log-grid-columns")).toBe(
      "120px minmax(0, 1fr) 148px 78px 98px 78px 86px 44px"
    );
    fireEvent(
      window,
      new MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: 124 })
    );
    expect(
      JSON.parse(window.localStorage.getItem(REQUEST_LOG_COLUMN_WIDTHS_STORAGE_KEY) || "{}")
    ).toMatchObject({ status: 120, provider: 148 });

    // Keyboard ArrowLeft on model | provider divider widens provider by +8px.
    const modelHandle = screen.getByTestId("log-col-resize-model");
    fireEvent.keyDown(modelHandle, { key: "ArrowLeft" });
    expect(gridContainer.style.getPropertyValue("--aio-log-grid-columns")).toBe(
      "120px minmax(0, 1fr) 156px 78px 98px 78px 86px 44px"
    );

    // Double-click any handle restores default CSS column widths and clears storage.
    fireEvent.doubleClick(modelHandle);
    expect(gridContainer.style.getPropertyValue("--aio-log-grid-columns")).toBe("");
    expect(window.localStorage.getItem(REQUEST_LOG_COLUMN_WIDTHS_STORAGE_KEY)).toBeNull();
  });
});
