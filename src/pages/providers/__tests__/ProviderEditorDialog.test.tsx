import type { ReactElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { ProviderEditorDialog } from "../ProviderEditorDialog";
import { copyText } from "../../../services/clipboard";
import { openDesktopUrl } from "../../../services/desktop/opener";
import { gatewayStatus } from "../../../services/gateway/gateway";
import {
  DEFAULT_PROXY_BYPASS_RULES,
  proxyConfigGet,
} from "../../../services/gateway/proxyPresets";
import { DEFAULT_UPSTREAM_RETRY_POLICY } from "../../../services/gateway/upstreamRetryPolicy";
import { providerModelsRefresh } from "../../../services/providers/providerModels";
import {
  iqFingerprintBankStatusGet,
  iqFingerprintBankSync,
  iqGlobalSettingsGet,
  iqTestCasesList,
  providerIqConfigGet,
  providerIqConfigSet,
  type IqTestCase,
  type ProviderIqConfig,
} from "../../../services/providers/iqTest";
import {
  baseUrlPingMs,
  providerAccountUsageTestCustomScript,
  providerCopyApiKeyToClipboard,
  providerDelete,
  providerOAuthCancelDeviceFlow,
  providerOAuthDisconnect,
  providerOAuthFetchLimits,
  providerOAuthPollDeviceFlow,
  providerOAuthRefresh,
  providerOAuthStartDeviceFlow,
  providerOAuthStartFlow,
  providerOAuthStatus,
  providersList,
  providerUpsert,
  type ProviderAccountUsageResult,
  type ProviderOAuthDeviceCodeStartResult,
  type ProviderOAuthStartFlowResult,
  type ProviderOAuthStatusResult,
  type ProviderSummary,
} from "../../../services/providers/providers";
import { settingsGet, type UpstreamRetryPolicy } from "../../../services/settings/settings";
import { createTestAppSettings } from "../../../test/fixtures/settings";
import { EMPTY_OAUTH_LIMITS_FIXTURE } from "../../../test/fixtures/oauthLimits";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import type { ProviderEditorInitialValues } from "../providerDuplicate";
import { providerLimitReset, providerLimitUsageV1, type ProviderLimitUsageRow } from "../../../services/providers/providerLimitUsage";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../services/consoleLog", () => ({ logToConsole: vi.fn() }));
vi.mock("../../../services/clipboard", () => ({ copyText: vi.fn() }));
vi.mock("../../../services/desktop/opener", () => ({ openDesktopUrl: vi.fn() }));
vi.mock(import("../../../services/settings/settings"), async (importOriginal) => ({
  ...(await importOriginal()),
  settingsGet: vi.fn(),
}));
vi.mock(import("../../../services/gateway/gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  gatewayStatus: vi.fn(),
}));
vi.mock(import("../../../services/gateway/proxyPresets"), async (importOriginal) => ({
  ...(await importOriginal()),
  proxyConfigGet: vi.fn(),
}));
vi.mock("../../../services/providers/providerLimitUsage", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providerLimitUsage")>("../../../services/providers/providerLimitUsage");
  return { ...actual, providerLimitReset: vi.fn(), providerLimitUsageV1: vi.fn() };
});

vi.mock("../../../services/providers/providerModels", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providerModels")>(
    "../../../services/providers/providerModels"
  );
  return { ...actual, providerModelsRefresh: vi.fn() };
});

vi.mock("../../../services/providers/providers", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providers")>(
    "../../../services/providers/providers"
  );
  return {
    ...actual,
    providerOAuthGetCachedLimits: vi.fn().mockResolvedValue(null),
    providerAccountUsageTestCustomScript: vi.fn(),
    providerUpsert: vi.fn(),
    providerDelete: vi.fn(),
    baseUrlPingMs: vi.fn(),
    providerCopyApiKeyToClipboard: vi.fn(),
    providerOAuthStartFlow: vi.fn(),
    providerOAuthStartDeviceFlow: vi.fn(),
    providerOAuthPollDeviceFlow: vi.fn(),
    providerOAuthCancelDeviceFlow: vi.fn(),
    providerOAuthRefresh: vi.fn(),
    providerOAuthDisconnect: vi.fn(),
    providerOAuthStatus: vi.fn(),
    providerOAuthFetchLimits: vi.fn(),
    providersList: vi.fn(),
  };
});

vi.mock("../../../services/providers/iqTest", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/iqTest")>(
    "../../../services/providers/iqTest"
  );
  return {
    ...actual,
    iqFingerprintBankStatusGet: vi.fn(),
    iqFingerprintBankSync: vi.fn(),
    providerIqConfigGet: vi.fn(),
    providerIqConfigSet: vi.fn(),
    iqTestCasesList: vi.fn(),
    iqGlobalSettingsGet: vi.fn(),
  };
});

function makeProvider(partial: Partial<ProviderSummary> = {}): ProviderSummary {
  return {
    id: 1,
    provider_uuid: partial.provider_uuid ?? "11111111-1111-4111-8111-111111111111",
    cli_key: "claude",
    name: "Existing",
    base_urls: ["https://example.com/v1"],
    base_url_mode: "order",
    claude_models: {},
    model_mapping: { default_model: null, exact: {} },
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
    stream_idle_timeout_seconds: partial.stream_idle_timeout_seconds ?? null,
    extension_values: partial.extension_values ?? [],
    upstream_retry_policy_override: partial.upstream_retry_policy_override ?? null,
    model_routing_policy_override: partial.model_routing_policy_override ?? null,
    oauth_min_remaining_percent: partial.oauth_min_remaining_percent ?? null,
    oauth_use_credits: partial.oauth_use_credits ?? false,
  };
}

function makeCustomAccountUsageProvider(partial: Partial<ProviderSummary> = {}): ProviderSummary {
  return makeProvider({
    cli_key: "codex",
    api_key_configured: true,
    extension_values: [
      {
        pluginId: "core.provider-account-usage",
        namespace: "accountUsage",
        values: {
          adapterKind: "custom",
          newApiQueryMode: "billing",
          timedRefreshEnabled: true,
          refreshIntervalSeconds: 300,
          customScript: "({ request: () => ({}), parse: () => ({ status: 'available' }) })",
          customAllowedOrigins: [],
          customTimeoutSeconds: 10,
          customEnabled: true,
          customPermissionFingerprint:
            "6b6bb2347137328ff61abe105fc83f2ac6edca047b0480aadb70f09f60ab61ff",
          customPermissionBaseOrigin: "https://example.com",
        },
        updatedAt: 1,
      },
    ],
    ...partial,
  });
}

function makeInitialValues(
  partial: Partial<ProviderEditorInitialValues> = {}
): ProviderEditorInitialValues {
  return {
    name: "Existing 副本",
    api_key: "sk-copy",
    auth_mode: "api_key",
    base_urls: ["https://example.com/v1"],
    base_url_mode: "order",
    claude_models: { main_model: "claude-copy" },
    model_mapping: { default_model: null, exact: {} },
    availability_test_model: "",
    availability_probe_enabled: false,
    availability_probe_interval_minutes: 10,
    enabled: true,
    cost_multiplier: 1.5,
    limit_5h_usd: 5,
    limit_daily_usd: 10,
    daily_reset_mode: "fixed",
    daily_reset_time: "01:02:03",
    limit_weekly_usd: 15,
    limit_monthly_usd: 20,
    limit_total_usd: 25,
    tags: ["prod"],
    note: "copied",
    source_provider_id: null,
    bridge_type: null,
    ...partial,
    stream_idle_timeout_seconds: partial.stream_idle_timeout_seconds ?? null,
    upstream_retry_policy_override: partial.upstream_retry_policy_override ?? null,
    model_routing_policy_override: partial.model_routing_policy_override ?? null,
    oauth_min_remaining_percent: partial.oauth_min_remaining_percent ?? null,
    oauth_use_credits: partial.oauth_use_credits ?? false,
  };
}

function makeOAuthStartFlowResult(
  partial: Partial<ProviderOAuthStartFlowResult> = {}
): ProviderOAuthStartFlowResult {
  return {
    success: partial.success ?? true,
    provider_id: partial.provider_id ?? 1,
    provider_type: partial.provider_type ?? "google",
    expires_at: partial.expires_at ?? null,
  };
}

function makeOAuthStatus(
  partial: Partial<ProviderOAuthStatusResult> = {}
): ProviderOAuthStatusResult {
  return {
    connected: partial.connected ?? false,
    provider_type: partial.provider_type ?? null,
    email: partial.email ?? null,
    expires_at: partial.expires_at ?? null,
    has_refresh_token: partial.has_refresh_token ?? null,
  };
}

function makeOAuthDeviceStartResult(
  partial: Partial<ProviderOAuthDeviceCodeStartResult> = {}
): ProviderOAuthDeviceCodeStartResult {
  return {
    provider_id: partial.provider_id ?? 1,
    provider_type: partial.provider_type ?? "codex_oauth",
    flow_id: partial.flow_id ?? "flow_123",
    device_code: partial.device_code ?? "device_123",
    user_code: partial.user_code ?? "ABCD-EFGH",
    verification_uri: partial.verification_uri ?? "https://auth.openai.com/codex/device",
    expires_in: partial.expires_in ?? 900,
    interval: partial.interval ?? 0,
  };
}

function makeAccountUsageResult(
  partial: Partial<ProviderAccountUsageResult> = {}
): ProviderAccountUsageResult {
  return {
    adapter_kind: null,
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
    last_fetched_at: 1,
    message: null,
    ...partial,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function renderDialog(ui: ReactElement) {
  const client = createTestQueryClient();
  const view = rtlRender(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return {
    ...view,
    rerender: (nextUi: ReactElement) =>
      view.rerender(<QueryClientProvider client={client}>{nextUi}</QueryClientProvider>),
  };
}

const render = renderDialog;

type EditorSectionLabel =
  | "基础连接"
  | "网络与请求头"
  | "路由与重试"
  | "限额与用量"
  | "定时测试与智商";

function openSection(container: HTMLElement, label: EditorSectionLabel) {
  fireEvent.click(within(container).getByRole("tab", { name: label }));
}

function makeIqConfig(partial: Partial<ProviderIqConfig> = {}): ProviderIqConfig {
  return {
    providerId: 1,
    enabled: false,
    normalIntervalMinutes: 60,
    abnormalIntervalMinutes: 10,
    testModel: null,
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
    reasoningEffort: null,
    clientSimulationMode: "standard",
    updatedAt: 1,
    ...partial,
  };
}

function makeIqCase(partial: Partial<IqTestCase> = {}): IqTestCase {
  return {
    caseUuid: "case-1",
    name: "糖果分配逻辑",
    description: "",
    caseKind: "text",
    prompt: "prompt",
    evalMode: "exact",
    evalConfigJson: "{}",
    maxTokens: 1024,
    timeoutSecs: 90,
    temperature: null,
    isBuiltin: true,
    enabled: true,
    sortOrder: 0,
    referenceArtifactHtml: null,
    referenceScore: null,
    captureFrameCount: 6,
    hasDefaultReference: false,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

function getAccountUsageDisclosure(dialog: HTMLElement) {
  const summary = within(dialog)
    .getByText("账户用量", { selector: "summary span" })
    .closest("summary");
  const details = summary?.closest("details") as HTMLDetailsElement | null;
  if (!summary || !details) throw new Error("账户用量折叠面板不存在");
  return { details, summary };
}

function openAccountUsageDisclosure(dialog: HTMLElement) {
  const disclosure = getAccountUsageDisclosure(dialog);
  fireEvent.click(disclosure.summary);
  expect(disclosure.details.open).toBe(true);
  return disclosure;
}

describe("pages/providers/ProviderEditorDialog", () => {
  beforeEach(() => {
    vi.mocked(settingsGet).mockResolvedValue(createTestAppSettings());
    vi.mocked(gatewayStatus).mockResolvedValue({
      running: false,
      port: null,
      base_url: null,
      listen_addr: null,
    });
    vi.mocked(proxyConfigGet).mockReset().mockResolvedValue({
      presets: [],
      routingDefaults: {
        defaultUpstreamProxyUuid: null,
        appSelfProxyMode: "direct",
        appSelfProxyPresetUuid: null,
      },
      migrationWarning: null,
      defaultBypassRules: [...DEFAULT_PROXY_BYPASS_RULES],
    });
    vi.mocked(baseUrlPingMs).mockReset();
    vi.mocked(providerLimitReset).mockReset().mockResolvedValue(undefined);
    vi.mocked(providerLimitUsageV1).mockReset().mockResolvedValue([]);
    vi.mocked(providerAccountUsageTestCustomScript).mockReset();
    vi.mocked(providerUpsert).mockReset();
    vi.mocked(providerDelete).mockReset();
    vi.mocked(providerCopyApiKeyToClipboard).mockReset();
    vi.mocked(providerOAuthStartFlow).mockReset();
    vi.mocked(providerOAuthStartDeviceFlow).mockReset();
    vi.mocked(providerOAuthPollDeviceFlow).mockReset();
    vi.mocked(providerOAuthCancelDeviceFlow).mockReset();
    vi.mocked(providerOAuthCancelDeviceFlow).mockResolvedValue({ cancelled: true });
    vi.mocked(providerOAuthRefresh).mockReset();
    vi.mocked(providerOAuthDisconnect).mockReset();
    vi.mocked(providerOAuthStatus).mockReset();
    vi.mocked(providerOAuthFetchLimits).mockReset();
    vi.mocked(copyText).mockReset();
    vi.mocked(openDesktopUrl).mockReset();
    vi.mocked(toast).mockReset();
    vi.mocked(providerModelsRefresh).mockReset();
    vi.mocked(providersList).mockReset().mockResolvedValue([]);
    vi.mocked(providerIqConfigGet)
      .mockReset()
      .mockImplementation(async (providerId) => makeIqConfig({ providerId }));
    vi.mocked(providerIqConfigSet)
      .mockReset()
      .mockImplementation(async (input) => ({
        ...input,
        fingerprintMinConfidence: input.fingerprintMinConfidence ?? 70,
        updatedAt: 2,
      }));
    vi.mocked(iqTestCasesList).mockReset().mockResolvedValue([]);
    vi.mocked(iqFingerprintBankStatusGet).mockReset().mockResolvedValue(null);
    vi.mocked(iqFingerprintBankSync).mockReset();
    vi.mocked(iqGlobalSettingsGet).mockReset().mockResolvedValue({
      defaultJudgeProviderUuid: null,
      defaultJudgeModel: null,
      retentionDays: 7,
      maxArtifactsPerProvider: 30,
      fingerprintAutoSyncEnabled: true,
      fingerprintLastSyncCheckAt: null,
      fingerprintConcurrency: 3,
      updatedAt: 0,
    });
  });

  it.each([
    ["5 小时", "5h"], ["每日", "daily"], ["每周", "weekly"], ["每月", "monthly"],
  ] as const)("confirms only the selected %s period and preserves the unsaved form", async (label, period) => {
    const onOpenChange = vi.fn();
    render(<ProviderEditorDialog mode="edit" provider={makeProvider()} open onOpenChange={onOpenChange} onSaved={vi.fn()} />);
    const editor = screen.getByRole("dialog");
    openSection(editor, "限额与用量");
    await waitFor(() => expect(providerLimitUsageV1).toHaveBeenCalledTimes(1));
    fireEvent.click(within(editor).getByText("限流配置"));
    fireEvent.change(within(editor).getByPlaceholderText("例如: 500"), { target: { value: "777" } });
    expect(within(editor).getAllByRole("button", { name: /^重设/ })).toHaveLength(4);
    expect(within(editor).queryByRole("button", { name: /重设.*总|重设.*累计/ })).not.toBeInTheDocument();
    fireEvent.click(within(editor).getByRole("button", { name: `重设${label}周期` }));
    let confirmation = screen.getByRole("dialog", { name: `重设${label}周期` });
    expect(within(confirmation).getByText(/供应商「Existing」.*当前周期用量清零，周期从现在重新开始/)).toBeInTheDocument();
    fireEvent.click(within(confirmation).getByRole("button", { name: "取消" }));
    expect(providerLimitReset).not.toHaveBeenCalled();
    fireEvent.click(within(editor).getByRole("button", { name: `重设${label}周期` }));
    confirmation = screen.getByRole("dialog", { name: `重设${label}周期` });
    const write = deferred<void>();
    const refresh = deferred<ProviderLimitUsageRow[]>();
    vi.mocked(providerLimitReset).mockReturnValueOnce(write.promise);
    vi.mocked(providerLimitUsageV1).mockReturnValueOnce(refresh.promise);
    const confirm = within(confirmation).getByRole("button", { name: "确认重设" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(providerLimitReset).toHaveBeenCalledTimes(1));
    expect(providerLimitReset).toHaveBeenCalledWith(1, period);
    expect(within(editor).getByText("保存", { selector: "button" })).toBeDisabled();
    expect(within(editor).getByText("取消", { selector: "button" })).toBeDisabled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "取消" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => { write.resolve(); await write.promise; });
    expect(screen.getByRole("dialog", { name: `重设${label}周期` })).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalledWith(`${label}周期已重设`);
    await act(async () => { refresh.resolve([]); await refresh.promise; });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: `重设${label}周期` })).not.toBeInTheDocument());
    expect(within(editor).getByPlaceholderText("例如: 500")).toHaveValue(777);
    expect(providerUpsert).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(`${label}周期已重设`);
  });

  it.each([false, true])("does not expose period resets for a create or duplicate form (%s)", (duplicate) => {
    render(<ProviderEditorDialog mode="create" cliKey="codex" initialValues={duplicate ? makeInitialValues() : undefined} open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
    openSection(screen.getByRole("dialog"), "限额与用量");
    fireEvent.click(screen.getByText("限流配置"));
    expect(screen.queryByRole("button", { name: /^重设/ })).not.toBeInTheDocument();
    expect(providerLimitUsageV1).not.toHaveBeenCalled();
  });

  it("retries failed writes and retries only reads after a committed reset", async () => {
    render(<ProviderEditorDialog mode="edit" provider={makeProvider()} open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
    openSection(screen.getByRole("dialog"), "限额与用量");
    await waitFor(() => expect(providerLimitUsageV1).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("限流配置"));
    fireEvent.click(screen.getByRole("button", { name: "重设每周周期" }));
    vi.mocked(providerLimitReset).mockRejectedValueOnce(new Error("write failed"));
    fireEvent.click(screen.getByRole("button", { name: "确认重设" }));
    await waitFor(() => expect(screen.getByText("重设失败：write failed")).toBeInTheDocument());
    vi.mocked(providerLimitUsageV1).mockRejectedValueOnce(new Error("read failed"));
    fireEvent.click(screen.getByRole("button", { name: "确认重设" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "重试刷新用量" })).toBeEnabled());
    expect(screen.getByText(/周期已重设，用量刷新失败/)).toBeInTheDocument();
    expect(providerLimitReset).toHaveBeenCalledTimes(2);
    vi.mocked(providerLimitUsageV1).mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "重试刷新用量" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "重设每周周期" })).not.toBeInTheDocument());
    expect(providerLimitReset).toHaveBeenCalledTimes(2);
    expect(providerUpsert).not.toHaveBeenCalled();
  });

  it("renders refreshed usage and actual anchored dates without changing draft amounts", async () => {
    const start = new Date(2026, 8, 7, 13, 15).getTime() / 1000;
    const end = new Date(2026, 9, 7, 13, 15).getTime() / 1000;
    const row: ProviderLimitUsageRow = {
      cli_key: "claude", provider_id: 1, provider_name: "Existing", enabled: true,
      limit_5h_usd: null, limit_daily_usd: null, daily_reset_mode: "fixed", daily_reset_time: "00:00:00",
      limit_weekly_usd: null, limit_monthly_usd: 100, limit_total_usd: null,
      usage_5h_usd: 0, usage_daily_usd: 0, usage_weekly_usd: 0, usage_monthly_usd: 5, usage_total_usd: 5,
      window_5h_start_ts: start, window_5h_end_ts: start + 18_000,
      window_daily_start_ts: start, window_daily_end_ts: start + 86_400,
      window_weekly_start_ts: start, window_weekly_end_ts: start + 604_800,
      window_monthly_start_ts: start, window_monthly_end_ts: end, daily_manual_anchor: false,
    };
    vi.mocked(providerLimitUsageV1).mockResolvedValueOnce([row]);
    render(<ProviderEditorDialog mode="edit" provider={makeProvider({ limit_monthly_usd: 100 })} open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
    openSection(screen.getByRole("dialog"), "限额与用量");
    fireEvent.click(screen.getByText("限流配置"));
    await waitFor(() => expect(screen.getByText("本期用量 $5 USD")).toBeInTheDocument());
    const format = (ts: number) => new Date(ts * 1000).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    expect(screen.getByText(`${format(start)} → ${format(end)}`)).toBeInTheDocument();
    expect(screen.queryByText("自然月：每月 1 号 00:00:00")).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("例如: 2000"), { target: { value: "222" } });
    vi.mocked(providerLimitUsageV1).mockResolvedValueOnce([{ ...row, usage_monthly_usd: 0 }]);
    fireEvent.click(screen.getByRole("button", { name: "重设每月周期" }));
    fireEvent.click(screen.getByRole("button", { name: "确认重设" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "重设每月周期" })).not.toBeInTheDocument());
    expect(screen.queryByText("本期用量 $5 USD")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("例如: 2000")).toHaveValue(222);
    expect(providerUpsert).not.toHaveBeenCalled();
  });

  it("supports Grok API key and OAuth modes without CX2CC", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="grok"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    expect(dialog.getByPlaceholderText("sk-…")).toBeInTheDocument();
    // Auth mode tab label
    expect(dialog.getByText("OAuth 登录")).toBeInTheDocument();
    expect(dialog.queryByText("CX2CC 转译")).not.toBeInTheDocument();

    openSection(dialogElement, "限额与用量");
    const accountUsageDisclosure = getAccountUsageDisclosure(dialogElement);
    expect(accountUsageDisclosure.details.open).toBe(false);
    expect(within(accountUsageDisclosure.summary).getByText("关闭")).toBeInTheDocument();

    openSection(dialogElement, "路由与重试");
    expect(dialog.queryByText("Claude 模型映射")).not.toBeInTheDocument();

    openSection(dialogElement, "基础连接");
    fireEvent.click(dialog.getByText("OAuth 登录"));
    expect(dialog.getByText("未连接 OAuth")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "OAuth 登录" })).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "设备码登录" })).toBeInTheDocument();
    openSection(dialogElement, "限额与用量");
    expect(dialog.queryByText("账户用量", { selector: "summary span" })).not.toBeInTheDocument();
  });

  it("keeps account usage and limits disclosures independent", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "限额与用量");
    const accountUsageDisclosure = getAccountUsageDisclosure(dialogElement);
    const limitsSummary = dialog.getByText("限流配置").closest("summary");
    const limitsDetails = limitsSummary?.closest("details") as HTMLDetailsElement | null;
    expect(limitsSummary).not.toBeNull();
    expect(limitsDetails).not.toBeNull();
    expect(accountUsageDisclosure.details.open).toBe(false);
    expect(limitsDetails!.open).toBe(false);

    fireEvent.click(accountUsageDisclosure.summary);
    expect(accountUsageDisclosure.details.open).toBe(true);
    expect(limitsDetails!.open).toBe(false);

    fireEvent.click(limitsSummary!);
    expect(accountUsageDisclosure.details.open).toBe(true);
    expect(limitsDetails!.open).toBe(true);

    fireEvent.click(accountUsageDisclosure.summary);
    expect(accountUsageDisclosure.details.open).toBe(false);
    expect(limitsDetails!.open).toBe(true);
  });

  it("renders built-in advanced configuration in the intended order", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    const navTabs = [
      dialog.getByRole("tab", { name: "基础连接" }),
      dialog.getByRole("tab", { name: "网络与请求头" }),
      dialog.getByRole("tab", { name: "路由与重试" }),
      dialog.getByRole("tab", { name: "限额与用量" }),
      dialog.getByRole("tab", { name: "定时测试与智商" }),
    ];
    for (let index = 0; index < navTabs.length - 1; index += 1) {
      expect(
        navTabs[index].compareDocumentPosition(navTabs[index + 1]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }

    openSection(dialogElement, "网络与请求头");
    const networkItems = [
      dialog.getByLabelText("网络代理"),
      dialog.getByText("自定义请求头"),
      dialog.getByText("流式空闲超时覆盖（秒）"),
    ];
    for (let index = 0; index < networkItems.length - 1; index += 1) {
      expect(
        networkItems[index].compareDocumentPosition(networkItems[index + 1]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }

    openSection(dialogElement, "路由与重试");
    expect(
      dialog.getByText("覆盖全局模型路由").compareDocumentPosition(dialog.getByText("覆盖全局重试策略")) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    openSection(dialogElement, "限额与用量");
    expect(
      dialog.getByText("限流配置").compareDocumentPosition(
        dialog.getByText("账户用量", { selector: "summary span" })
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    openSection(dialogElement, "定时测试与智商");
    expect(
      dialog.getByText("定时可用性探测").compareDocumentPosition(dialog.getByText("定时智商测试与降智熔断")) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("validates create form and saves provider", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 1,
        cli_key: "claude",
        name: "My Provider",
        base_urls: ["https://example.com/v1"],
        base_url_mode: "order",
        enabled: true,
        cost_multiplier: 1.0,
        claude_models: {},
      })
    );

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    expect(vi.mocked(toast)).toHaveBeenCalledWith("名称不能为空");

    fireEvent.change(dialog.getByPlaceholderText("default"), { target: { value: "My Provider" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    expect(vi.mocked(toast)).toHaveBeenCalledWith("API Key 不能为空（新增 Provider 必填）");

    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText("1.0"), { target: { value: "-1" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    expect(vi.mocked(toast)).toHaveBeenCalledWith("价格倍率必须大于等于 0");

    fireEvent.change(dialog.getByPlaceholderText("1.0"), { target: { value: "1.0" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "ftp://x" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    expect(vi.mocked(toast)).toHaveBeenCalledWith(
      expect.stringContaining("Base URL 协议必须是 http/https")
    );

    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });

    openSection(dialogElement, "路由与重试");
    fireEvent.click(dialog.getByText("Claude 模型映射"));
    fireEvent.change(dialog.getByPlaceholderText(/minimax-text-01/), {
      target: { value: "x".repeat(201) },
    });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("主模型 过长"));

    fireEvent.change(dialog.getByPlaceholderText(/minimax-text-01/), { target: { value: "ok" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          cliKey: "claude",
          name: "My Provider",
          baseUrls: ["https://example.com/v1"],
          baseUrlMode: "order",
          apiKey: "sk-test",
          enabled: true,
          costMultiplier: 1.0,
        })
      )
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("claude"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("shows and saves the codex availability test model", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 8,
        cli_key: "codex",
        name: "Codex Provider",
        base_urls: ["https://example.com/v1"],
        availability_test_model: "gpt-5.4",
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));

    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Codex Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });
    fireEvent.change(dialog.getByPlaceholderText("例如：gpt-5.4-mini"), {
      target: { value: "gpt-5.4" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          cliKey: "codex",
          availabilityTestModel: "gpt-5.4",
        })
      )
    );
  });

  it("loads custom headers, validates edited rows and clears the saved list after deletion", async () => {
    const provider = makeProvider({
      api_key_configured: true,
      custom_headers: [{ name: "x-tenant", value: "synthetic-tenant" }],
    });
    vi.mocked(providerUpsert).mockResolvedValue(makeProvider());
    render(
      <ProviderEditorDialog
        mode="edit"
        open
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "网络与请求头");
    expect(dialog.getByLabelText("请求头名称 1")).toHaveValue("x-tenant");
    expect(dialog.getByLabelText("请求头值 1")).toHaveValue("synthetic-tenant");
    fireEvent.click(dialog.getByRole("button", { name: "添加请求头" }));
    fireEvent.change(dialog.getByLabelText("请求头名称 2"), { target: { value: "X-Tenant" } });
    fireEvent.change(dialog.getByLabelText("请求头值 2"), { target: { value: "other-tenant" } });
    const name = dialog.getByLabelText("请求头名称 2");
    expect(name).toHaveAccessibleDescription("请求头名称重复");
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    expect(providerUpsert).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole("button", { name: "删除请求头 1" }));
    fireEvent.click(dialog.getByRole("button", { name: "删除请求头 1" }));
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(providerUpsert).toHaveBeenCalledWith(expect.objectContaining({ custom_headers: [] }))
    );
  });

  it("hides custom headers after switching the draft to CX2CC", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    openSection(dialogElement, "网络与请求头");
    fireEvent.click(screen.getByRole("button", { name: "添加请求头" }));
    expect(screen.getByLabelText("请求头名称 1")).toBeInTheDocument();
    openSection(dialogElement, "基础连接");
    fireEvent.click(screen.getByRole("tab", { name: "CX2CC 转译" }));
    openSection(dialogElement, "网络与请求头");

    expect(screen.queryByRole("group", { name: "自定义请求头" })).not.toBeInTheDocument();
  });

  it("defaults scheduled availability probes off and saves enabled settings", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        availability_probe_enabled: true,
        availability_probe_interval_minutes: 30,
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Probe Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });

    openSection(dialogElement, "定时测试与智商");
    const enabled = dialog.getByRole("switch", { name: "启用定时可用性测试" });
    const interval = dialog.getByRole("spinbutton", { name: "定时可用性测试间隔" });
    expect(enabled).toHaveAttribute("aria-checked", "false");
    expect(interval).toBeDisabled();
    expect(interval).toHaveValue(10);

    fireEvent.click(enabled);
    fireEvent.change(interval, { target: { value: "30" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          availabilityProbeEnabled: true,
          availabilityProbeIntervalMinutes: 30,
        })
      )
    );
  });

  it("restores scheduled probe settings and rejects an out-of-range interval", async () => {
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({
          api_key_configured: true,
          availability_probe_enabled: true,
          availability_probe_interval_minutes: 60,
        })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "定时测试与智商");
    const enabled = dialog.getByRole("switch", { name: "启用定时可用性测试" });
    const interval = dialog.getByRole("spinbutton", { name: "定时可用性测试间隔" });
    expect(enabled).toHaveAttribute("aria-checked", "true");
    expect(interval).toHaveValue(60);

    fireEvent.change(interval, { target: { value: "1441" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    expect(vi.mocked(providerUpsert)).not.toHaveBeenCalled();
    expect(vi.mocked(toast)).toHaveBeenCalledWith(
      "定时可用性测试间隔必须为 1-1440 分钟"
    );
  });

  it("saves a direct Codex provider before fetching its models", async () => {
    const saved = makeProvider({
      id: 8,
      cli_key: "codex",
      name: "Codex Provider",
      base_urls: ["https://example.com/v1"],
    });
    vi.mocked(providerUpsert).mockResolvedValueOnce(saved);
    vi.mocked(providerModelsRefresh).mockResolvedValueOnce({
      providerId: 8,
      providerUuid: "11111111-1111-4111-8111-111111111111",
      protocol: "openai_compatible",
      stale: false,
      lastAttemptAt: 100,
      lastSuccessAt: 100,
      lastErrorCode: null,
      models: [],
    });
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Codex Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "保存并获取模型" }));

    await waitFor(() => expect(providerUpsert).toHaveBeenCalledOnce());
    await waitFor(() => expect(providerModelsRefresh).toHaveBeenCalledWith(8, saved.provider_uuid));
    expect(vi.mocked(providerUpsert).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(providerModelsRefresh).mock.invocationCallOrder[0]
    );
    expect(onSaved).toHaveBeenCalledWith("codex");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps the dialog open when provider upsert rejects during create save", async () => {
    vi.mocked(providerUpsert).mockRejectedValueOnce(new Error("save failed"));

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));

    fireEvent.change(dialog.getByPlaceholderText("default"), { target: { value: "My Provider" } });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(vi.mocked(providerUpsert)).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("保存失败"))
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("passes stream idle timeout override when saving", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 3,
        cli_key: "claude",
        name: "Timeout Provider",
        stream_idle_timeout_seconds: 120,
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);

    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Timeout Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });
    openSection(dialogElement, "网络与请求头");
    const streamIdleTimeout = dialog.getByRole("spinbutton", { name: "流式空闲超时覆盖（秒）" });
    expect(streamIdleTimeout).toHaveAccessibleDescription(
      /留空或 0 表示沿用全局设置.*Codex Responses SSE.*心跳和空状态事件不会延长等待/
    );
    fireEvent.change(streamIdleTimeout, {
      target: { value: "120" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          streamIdleTimeoutSeconds: 120,
        })
      )
    );
  });

  it("clears existing stream idle timeout override when input is emptied", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 1,
        cli_key: "claude",
        name: "Existing",
        stream_idle_timeout_seconds: null,
      })
    );

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({ api_key_configured: true, stream_idle_timeout_seconds: 90 })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "网络与请求头");
    fireEvent.change(dialog.getByPlaceholderText("0"), {
      target: { value: "" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: 1,
          streamIdleTimeoutSeconds: 0,
        })
      )
    );
  });

  it("blocks invalid stream idle timeout override", async () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);

    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Invalid Timeout Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });
    openSection(dialogElement, "网络与请求头");
    fireEvent.change(dialog.getByPlaceholderText("0"), {
      target: { value: "3601" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    expect(vi.mocked(providerUpsert)).not.toHaveBeenCalled();
    expect(vi.mocked(toast)).toHaveBeenCalledWith("流式空闲超时必须为 0-3600 秒");
  });

  it("keeps retry policy override details collapsed until enabled and saves the override", async () => {
    const providerRule = {
      enabled: true,
      status_code: 429,
      body_contains: ["quota exhausted"],
      description: "Quota retry",
    };
    const savedOverride: UpstreamRetryPolicy = {
      ...DEFAULT_UPSTREAM_RETRY_POLICY,
      enabled: false,
      http_rules: [...DEFAULT_UPSTREAM_RETRY_POLICY.http_rules, providerRule],
      max_retries: 2,
      backoff_ms: 250,
    };
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 4,
        cli_key: "claude",
        name: "Retry Provider",
        upstream_retry_policy_override: savedOverride,
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);

    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Retry Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });

    openSection(dialogElement, "路由与重试");
    expect(dialog.queryByText("HTTP 规则")).not.toBeInTheDocument();
    expect(dialog.getByRole("switch", { name: "覆盖全局重试策略" })).toBeInTheDocument();

    fireEvent.click(dialog.getByRole("button", { name: /覆盖全局重试策略/ }));
    expect(dialog.getByText("HTTP 规则")).toBeInTheDocument();

    const retryEnabledRow = dialog.getByText("启用瞬时错误重试").parentElement
      ?.parentElement as HTMLElement;
    fireEvent.click(within(retryEnabledRow).getByRole("switch"));

    fireEvent.click(dialog.getByRole("button", { name: "新增规则" }));
    fireEvent.change(dialog.getByLabelText("规则 5 · 错误码"), {
      target: { value: "429" },
    });
    fireEvent.change(dialog.getAllByLabelText("描述")[4], {
      target: { value: providerRule.description },
    });
    fireEvent.change(dialog.getAllByLabelText("匹配内容（每行一项）")[4], {
      target: { value: providerRule.body_contains[0] },
    });

    fireEvent.change(dialog.getByLabelText("同供应商重试次数"), {
      target: { value: "2" },
    });
    fireEvent.change(dialog.getByLabelText("重试间隔（毫秒）"), {
      target: { value: "250" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          upstreamRetryPolicyOverride: savedOverride,
        })
      )
    );
  });

  it("clears an existing retry policy override when the override section is disabled", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 1,
        cli_key: "claude",
        name: "Existing",
        upstream_retry_policy_override: null,
      })
    );

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({
          api_key_configured: true,
          upstream_retry_policy_override: DEFAULT_UPSTREAM_RETRY_POLICY,
        })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "路由与重试");
    expect(dialog.getByText("HTTP 规则")).toBeInTheDocument();

    fireEvent.click(dialog.getByRole("button", { name: /覆盖全局重试策略/ }));
    expect(dialog.queryByText("HTTP 规则")).not.toBeInTheDocument();

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: 1,
          upstreamRetryPolicyOverride: null,
        })
      )
    );
  });

  it("prefills create mode from initial values and saves as a new provider", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 2,
        cli_key: "claude",
        name: "Existing 副本",
        base_urls: ["https://example.com/v1"],
        base_url_mode: "order",
        enabled: true,
        cost_multiplier: 1.5,
        claude_models: { main_model: "claude-copy" },
        auth_mode: "api_key",
      })
    );

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        initialValues={makeInitialValues()}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByDisplayValue("Existing 副本")).toBeInTheDocument();
    expect(dialog.getByDisplayValue("https://example.com/v1")).toBeInTheDocument();
    expect(dialog.getByDisplayValue("copied")).toBeInTheDocument();

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          cliKey: "claude",
          name: "Existing 副本",
          apiKey: "sk-copy",
          baseUrls: ["https://example.com/v1"],
          baseUrlMode: "order",
          costMultiplier: 1.5,
          tags: ["prod"],
          note: "copied",
        })
      )
    );

    const allCalls = vi.mocked(providerUpsert).mock.calls;
    const lastCall = allCalls[allCalls.length - 1]?.[0];
    expect(lastCall).toBeDefined();
    expect(lastCall).not.toHaveProperty("providerId");

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("claude"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("inherits cost multiplier from selected codex source for cx2cc", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 12,
        cli_key: "claude",
        name: "Bridge Provider",
        base_urls: [],
        base_url_mode: "order",
        enabled: true,
        cost_multiplier: 1.8,
        claude_models: {},
        source_provider_id: 7,
        bridge_type: "cx2cc",
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        codexProviders={[
          makeProvider({
            id: 7,
            cli_key: "codex",
            name: "Codex Source",
            auth_mode: "api_key",
            cost_multiplier: 1.8,
            base_urls: ["https://codex.example.com/v1"],
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("tab", { name: "CX2CC 转译" }));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Bridge Provider" },
    });
    fireEvent.change(dialog.getByLabelText("源 Codex 来源"), { target: { value: "7" } });

    await waitFor(() => {
      expect(dialog.getByText("Codex Source")).toBeInTheDocument();
      expect(dialog.getByText("API Key")).toBeInTheDocument();
      expect(dialog.getByText("x1.80")).toBeInTheDocument();
      expect(dialog.getByText("https://codex.example.com/v1")).toBeInTheDocument();
      expect(dialog.getByText(/当前模型映射：/)).toBeInTheDocument();
      expect(dialog.getAllByText("gpt-5.5").length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Bridge Provider",
          costMultiplier: 1.8,
          sourceProviderId: 7,
          bridgeType: "cx2cc",
        })
      )
    );
  });

  it("shows all eligible codex bridge sources for responses and chat endpoints", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 21,
        cli_key: "codex",
        name: "Codex Responses Bridge",
        base_urls: [],
        cost_multiplier: 1.6,
        source_provider_id: 8,
        bridge_type: "codex_to_openai_responses",
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        bridgeSourceProviders={[
          makeProvider({
            id: 7,
            cli_key: "codex",
            name: "Codex Chat Source",
            cost_multiplier: 1.3,
          }),
          makeProvider({
            id: 8,
            cli_key: "claude",
            name: "Claude Messages Source",
            cost_multiplier: 1.6,
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("tab", { name: "转译" }));
    fireEvent.change(dialog.getByLabelText("名称"), {
      target: { value: "Codex Responses Bridge" },
    });

    const sourceSelect = dialog.getByLabelText("上游来源");
    expect(within(sourceSelect).getByText("Codex Chat Source")).toBeInTheDocument();
    expect(within(sourceSelect).getByText("Claude Messages Source")).toBeInTheDocument();
    expect(dialog.queryByRole("tab", { name: "Anthropic Messages" })).not.toBeInTheDocument();

    fireEvent.change(sourceSelect, { target: { value: "7" } });
    expect(sourceSelect).toHaveValue("7");

    fireEvent.click(dialog.getByRole("tab", { name: "Responses" }));
    await waitFor(() => expect(sourceSelect).toHaveValue("7"));
    expect(within(sourceSelect).getByText("Codex Chat Source")).toBeInTheDocument();
    expect(within(sourceSelect).getByText("Claude Messages Source")).toBeInTheDocument();

    fireEvent.change(sourceSelect, { target: { value: "8" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          cliKey: "codex",
          name: "Codex Responses Bridge",
          sourceProviderId: 8,
          bridgeType: "codex_to_openai_responses",
          costMultiplier: 1.6,
        })
      )
    );
  });

  it("saves chat completions codex bridge with a claude source", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 22,
        cli_key: "codex",
        name: "Codex Chat Bridge",
        base_urls: [],
        cost_multiplier: 1.6,
        source_provider_id: 8,
        bridge_type: "codex_to_openai_chat",
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        bridgeSourceProviders={[
          makeProvider({
            id: 7,
            cli_key: "codex",
            name: "Codex Chat Source",
            cost_multiplier: 1.3,
          }),
          makeProvider({
            id: 8,
            cli_key: "claude",
            name: "Claude Messages Source",
            cost_multiplier: 1.6,
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("tab", { name: "转译" }));
    fireEvent.change(dialog.getByLabelText("名称"), {
      target: { value: "Codex Chat Bridge" },
    });
    fireEvent.change(dialog.getByLabelText("上游来源"), { target: { value: "8" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          cliKey: "codex",
          name: "Codex Chat Bridge",
          sourceProviderId: 8,
          bridgeType: "codex_to_openai_chat",
          costMultiplier: 1.6,
        })
      )
    );
  });

  it("edits legacy codex anthropic bridge as responses endpoint", async () => {
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        provider={makeProvider({
          id: 21,
          cli_key: "codex",
          name: "Codex Anthropic Bridge",
          base_urls: [],
          source_provider_id: 8,
          bridge_type: "codex_to_anthropic_messages",
        })}
        bridgeSourceProviders={[
          makeProvider({
            id: 7,
            cli_key: "codex",
            name: "Codex Chat Source",
          }),
          makeProvider({
            id: 8,
            cli_key: "claude",
            name: "Claude Messages Source",
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("tab", { name: "转译" })).toHaveAttribute("aria-selected", "true");
    expect(dialog.queryByRole("tab", { name: "Anthropic Messages" })).not.toBeInTheDocument();
    expect(dialog.getByRole("tab", { name: "Responses" })).toHaveAttribute("aria-selected", "true");
    expect(dialog.getByLabelText("上游来源")).toHaveValue("8");
  });

  it("reloads existing codex responses bridge endpoint in edit mode", async () => {
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        provider={makeProvider({
          id: 23,
          cli_key: "codex",
          name: "Codex Responses Bridge",
          base_urls: [],
          source_provider_id: 9,
          bridge_type: "codex_to_openai_responses",
        })}
        bridgeSourceProviders={[
          makeProvider({
            id: 9,
            cli_key: "gemini",
            name: "Gemini Responses Source",
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("tab", { name: "转译" })).toHaveAttribute("aria-selected", "true");
    expect(dialog.getByRole("tab", { name: "Responses" })).toHaveAttribute("aria-selected", "true");
    expect(dialog.getByLabelText("上游来源")).toHaveValue("9");
  });

  it("saves responses codex bridge with a non-codex source", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 24,
        cli_key: "codex",
        name: "Codex Responses Bridge",
        base_urls: [],
        cost_multiplier: 1.4,
        source_provider_id: 9,
        bridge_type: "codex_to_openai_responses",
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        bridgeSourceProviders={[
          makeProvider({
            id: 9,
            cli_key: "gemini",
            name: "Gemini Responses Source",
            cost_multiplier: 1.4,
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("tab", { name: "转译" }));
    fireEvent.click(dialog.getByRole("tab", { name: "Responses" }));
    fireEvent.change(dialog.getByLabelText("名称"), {
      target: { value: "Codex Responses Bridge" },
    });
    fireEvent.change(dialog.getByLabelText("上游来源"), { target: { value: "9" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          cliKey: "codex",
          name: "Codex Responses Bridge",
          sourceProviderId: 9,
          bridgeType: "codex_to_openai_responses",
          costMultiplier: 1.4,
        })
      )
    );
  });

  it("restores editable transport fields when switching a codex bridge back to api key mode", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 21,
        cli_key: "codex",
        name: "Codex Restored Provider",
        base_urls: ["https://restored.example/v1"],
        auth_mode: "api_key",
        source_provider_id: null,
        bridge_type: null,
        api_key_configured: true,
      })
    );

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        provider={makeProvider({
          id: 21,
          cli_key: "codex",
          name: "Codex Restored Provider",
          base_urls: [],
          auth_mode: "api_key",
          source_provider_id: 8,
          bridge_type: "codex_to_anthropic_messages",
          api_key_configured: false,
        })}
        bridgeSourceProviders={[
          makeProvider({
            id: 8,
            cli_key: "claude",
            name: "Claude Messages Source",
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("tab", { name: "API 密钥" }));
    expect(dialog.getByRole("button", { name: "保存并获取模型" })).toBeInTheDocument();

    const baseUrlInput = dialog.getByPlaceholderText(/中转 endpoint/);
    fireEvent.change(baseUrlInput, {
      target: { value: "https://restored.example/v1" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), {
      target: { value: "sk-restored" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: 21,
          cliKey: "codex",
          name: "Codex Restored Provider",
          baseUrls: ["https://restored.example/v1"],
          apiKey: "sk-restored",
          sourceProviderId: null,
          bridgeType: null,
        })
      )
    );
  });

  it("supports using the whole codex gateway as cx2cc source", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(
      makeProvider({
        id: 13,
        cli_key: "claude",
        name: "Bridge Gateway Provider",
        base_urls: [],
        base_url_mode: "order",
        enabled: true,
        cost_multiplier: 0,
        claude_models: {},
        source_provider_id: null,
        bridge_type: "cx2cc",
      })
    );

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    const openThinkingInput = () => {
      openSection(dialogElement, "路由与重试");
      fireEvent.click(dialog.getByText("CX2CC 模型映射"));
      return dialog.getByPlaceholderText(/kimi-k2-thinking/);
    };
    fireEvent.click(dialog.getByRole("tab", { name: "CX2CC 转译" }));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Bridge Gateway Provider" },
    });
    fireEvent.change(dialog.getByLabelText("源 Codex 来源"), {
      target: { value: "__codex_gateway__" },
    });
    await waitFor(() => expect(dialog.getByLabelText("默认模型")).toHaveValue("gpt-5.5"));
    expect(openThinkingInput()).toHaveValue("gpt-5.5");

    openSection(dialogElement, "基础连接");
    const defaultModelSelect = dialog.getByLabelText("默认模型");
    fireEvent.change(defaultModelSelect, { target: { value: "__manual__" } });
    expect(defaultModelSelect).toHaveValue("__manual__");
    expect(openThinkingInput()).toHaveValue("gpt-5.5");

    openSection(dialogElement, "基础连接");
    fireEvent.change(dialog.getByLabelText("默认模型"), { target: { value: "gpt-5.4" } });
    const thinkingInput = openThinkingInput();
    expect(thinkingInput).toHaveValue("gpt-5.4");
    fireEvent.change(thinkingInput, { target: { value: "manual-thinking" } });

    openSection(dialogElement, "基础连接");
    const updatedDefaultModelSelect = dialog.getByLabelText("默认模型");
    expect(updatedDefaultModelSelect).toHaveValue("__manual__");
    fireEvent.change(updatedDefaultModelSelect, { target: { value: "gpt-5.5" } });
    expect(openThinkingInput()).toHaveValue("gpt-5.5");

    openSection(dialogElement, "基础连接");
    await waitFor(() => {
      expect(dialog.getByText("当前 AIO 服务 Codex 网关")).toBeInTheDocument();
      expect(dialog.getByText("App Token")).toBeInTheDocument();
      expect(dialog.getAllByText("免费").length).toBeGreaterThanOrEqual(1);
      expect(dialog.getByText("http://127.0.0.1:37123/v1")).toBeInTheDocument();
      expect(dialog.getByText("aio-coding-hub")).toBeInTheDocument();
      expect(dialog.getByText(/转译后的请求会进入当前 AIO 服务 Codex 网关/)).toBeInTheDocument();
      expect(dialog.getAllByText("gpt-5.5").length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Bridge Gateway Provider",
          costMultiplier: 0,
          sourceProviderId: null,
          bridgeType: "cx2cc",
          claudeModels: {
            main_model: "gpt-5.5",
            reasoning_model: "gpt-5.5",
            haiku_model: "gpt-5.5",
            sonnet_model: "gpt-5.5",
            opus_model: "gpt-5.5",
          },
        })
      )
    );
  });

  it("resets cost multiplier to default when cx2cc source is not selected", async () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        codexProviders={[
          makeProvider({
            id: 7,
            cli_key: "codex",
            name: "Codex Source",
            auth_mode: "api_key",
            cost_multiplier: 1.8,
          }),
        ]}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByPlaceholderText("1.0"), { target: { value: "2.5" } });
    fireEvent.click(dialog.getByRole("tab", { name: "CX2CC 转译" }));

    await waitFor(() => {
      expect(
        dialog.queryByText(/CX2CC 会复用该供应商的认证信息、Base URL 和价格倍率。/)
      ).not.toBeInTheDocument();
    });

    fireEvent.click(dialog.getByRole("tab", { name: "API 密钥" }));

    expect((dialog.getByPlaceholderText("1.0") as HTMLInputElement).value).toBe("1");
  });

  it("shows toast when saving cx2cc without selecting source", async () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("tab", { name: "CX2CC 转译" }));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Empty Source" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("请选择源 Codex 来源"));
    expect(vi.mocked(providerUpsert)).not.toHaveBeenCalled();
  });

  it("syncs haiku sonnet opus with main model by default", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "路由与重试");
    fireEvent.click(dialog.getByText("Claude 模型映射"));
    const mainInput = dialog.getByPlaceholderText(/minimax-text-01/);
    const haikuInput = dialog.getByPlaceholderText(/glm-4-plus-haiku/);
    const sonnetInput = dialog.getByPlaceholderText(/glm-4-plus-sonnet/);
    const opusInput = dialog.getByPlaceholderText(/glm-4-plus-opus/);

    fireEvent.change(dialog.getByPlaceholderText(/minimax-text-01/), {
      target: { value: "glm-main" },
    });

    expect(mainInput).toHaveValue("glm-main");
    expect(haikuInput).toHaveValue("glm-main");
    expect(sonnetInput).toHaveValue("glm-main");
    expect(opusInput).toHaveValue("glm-main");
  });

  it("preserves custom haiku value when main model changes again", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "路由与重试");
    fireEvent.click(dialog.getByText("Claude 模型映射"));

    const mainInput = dialog.getByPlaceholderText(/minimax-text-01/);
    const haikuInput = dialog.getByPlaceholderText(/glm-4-plus-haiku/);
    const sonnetInput = dialog.getByPlaceholderText(/glm-4-plus-sonnet/);
    const opusInput = dialog.getByPlaceholderText(/glm-4-plus-opus/);

    fireEvent.change(mainInput, { target: { value: "glm-main-a" } });
    fireEvent.change(haikuInput, { target: { value: "glm-haiku-custom" } });
    fireEvent.change(mainInput, { target: { value: "glm-main-b" } });

    // haiku was customized so it should NOT be overwritten
    expect(haikuInput).toHaveValue("glm-haiku-custom");
    // sonnet and opus still matched old main_model, so they sync
    expect(sonnetInput).toHaveValue("glm-main-b");
    expect(opusInput).toHaveValue("glm-main-b");
  });

  it("supports edit mode, drives UI handlers, and blocks close while saving", async () => {
    let resolveUpsert!: (value: ProviderSummary) => void;
    const upsertPromise = new Promise<ProviderSummary>((resolve) => {
      resolveUpsert = resolve;
    });
    vi.mocked(providerUpsert).mockReturnValue(upsertPromise);

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const provider = makeProvider();

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({ ...provider, api_key_configured: true })}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialogEl = screen.getByRole("dialog");
    const dialog = within(dialogEl);

    // Toggle base url mode (covers BaseUrlModeRadioGroup button handlers)
    fireEvent.click(dialog.getByRole("radio", { name: "按 Ping" }));
    fireEvent.click(dialog.getByRole("radio", { name: "按顺序" }));

    // Open limits details and toggle daily reset modes (covers DailyResetModeRadioGroup handlers)
    openSection(dialogEl, "限额与用量");
    fireEvent.click(dialog.getByText("限流配置"));
    fireEvent.click(dialog.getByRole("radio", { name: "滚动窗口 (24h)" }));

    const timeInput = dialogEl.querySelector('input[type="time"]') as HTMLInputElement | null;
    expect(timeInput).not.toBeNull();
    expect(timeInput!).toBeDisabled();

    fireEvent.click(dialog.getByRole("radio", { name: "固定时间" }));
    expect(timeInput!).toBeEnabled();

    // Drive limit card onChange handlers
    fireEvent.change(dialog.getByPlaceholderText("例如: 10"), { target: { value: "1" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 100"), { target: { value: "2" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 500"), { target: { value: "3" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 2000"), { target: { value: "4" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 1000"), { target: { value: "2" } });

    // Toggle enabled switch (covers Switch onCheckedChange handler)
    const enabledRow = dialog.getByText("启用", { selector: "span" }).parentElement as HTMLElement;
    fireEvent.click(within(enabledRow).getByRole("switch"));

    // Drive Claude models onChange handlers
    openSection(dialogEl, "路由与重试");
    fireEvent.click(dialog.getByText("Claude 模型映射"));
    fireEvent.change(dialog.getByPlaceholderText(/minimax-text-01/), { target: { value: "m" } });
    fireEvent.change(dialog.getByPlaceholderText(/kimi-k2-thinking/), { target: { value: "r" } });
    fireEvent.change(dialog.getByPlaceholderText(/glm-4-plus-haiku/), { target: { value: "h" } });
    fireEvent.change(dialog.getByPlaceholderText(/glm-4-plus-sonnet/), { target: { value: "s" } });
    fireEvent.change(dialog.getByPlaceholderText(/glm-4-plus-opus/), { target: { value: "o" } });

    // Start saving and block close while saving
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();

    resolveUpsert!(provider);

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: 1,
          cliKey: "claude",
          baseUrlMode: "order",
        })
      )
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("claude"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("keeps edit mode API key input empty and shows preserve hint when key is configured", async () => {
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({ api_key_configured: true })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByDisplayValue(/sk-|1234567890abcdef/)).not.toBeInTheDocument();
    expect(dialog.getByPlaceholderText("留空表示不改；输入新值表示替换")).toBeInTheDocument();
    expect(dialog.getByText("已配置。留空表示不改，输入新值表示替换。")).toBeInTheDocument();
  });

  it("keeps unchanged API key out of edit save payload", async () => {
    vi.mocked(providerUpsert).mockResolvedValue(makeProvider());

    const provider = makeProvider({ api_key_configured: true });
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: 1,
          apiKey: null,
        })
      )
    );
  });

  it("copies draft API key before save", async () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-draft-123" } });
    fireEvent.click(dialog.getByRole("button", { name: "复制" }));

    await waitFor(() => expect(vi.mocked(copyText)).toHaveBeenCalledWith("sk-draft-123"));
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("已复制草稿 API Key"));
    expect(vi.mocked(providerCopyApiKeyToClipboard)).not.toHaveBeenCalled();
  });

  it("copies saved API key in edit mode without loading plaintext into the form", async () => {
    vi.mocked(providerCopyApiKeyToClipboard).mockResolvedValueOnce(true);

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({ api_key_configured: true })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "复制" }));

    await waitFor(() => expect(vi.mocked(providerCopyApiKeyToClipboard)).toHaveBeenCalledWith(1));
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("已复制已保存的 API Key"));
  });

  it("sets cost multiplier to zero when clicking 免费", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    const freeButton = dialog.getByRole("button", { name: "免费" });
    expect(freeButton.className).not.toContain("emerald");

    fireEvent.change(dialog.getByPlaceholderText("1.0"), { target: { value: "1.5" } });
    fireEvent.click(freeButton);

    expect(dialog.getByDisplayValue("0")).toBeInTheDocument();
    expect(freeButton.className).toContain("emerald");
    const removeFreeTagButton = dialog.getByRole("button", { name: "移除标签 免费" });
    expect(removeFreeTagButton).toBeInTheDocument();
    expect(removeFreeTagButton.closest("span")?.className).toContain("bg-emerald-100");
  });

  it("removes 免费 tag when cost multiplier becomes non-zero", async () => {
    const provider = makeProvider({
      cost_multiplier: 0,
      tags: ["免费", "existing"],
    });

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "移除标签 免费" })).toBeInTheDocument();
    expect(dialog.getByText("existing")).toBeInTheDocument();

    fireEvent.change(dialog.getByDisplayValue("0"), { target: { value: "1.5" } });

    await waitFor(() =>
      expect(dialog.queryByRole("button", { name: "移除标签 免费" })).not.toBeInTheDocument()
    );
    expect(dialog.getByText("existing")).toBeInTheDocument();
  });

  it("keeps 免费 as the first tag when multiplier is zero", async () => {
    const provider = makeProvider({
      cost_multiplier: 0,
      tags: ["existing", "免费", "other"],
    });

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));

    await waitFor(() => {
      const tagRemoveButtons = dialog.getAllByRole("button", { name: /移除标签 / });
      expect(tagRemoveButtons[0]).toHaveAccessibleName("移除标签 免费");
    });
  });

  it("handles saved API key copy failure gracefully", async () => {
    vi.mocked(providerCopyApiKeyToClipboard).mockRejectedValue(new Error("copy failed"));

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({ api_key_configured: true })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    const copyButton = dialog.getByRole("button", { name: "复制" });
    await waitFor(() => expect(copyButton).not.toBeDisabled());
    fireEvent.click(copyButton);

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith("复制 API Key 失败：Error: copy failed")
    );
  });

  it("switches to OAuth mode and performs OAuth login in create mode", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 99,
        cli_key: "codex",
        name: "OAuth Provider",
      })
    );
    vi.mocked(providerOAuthStartFlow).mockResolvedValueOnce(
      makeOAuthStartFlowResult({ provider_id: 99, provider_type: "google", expires_at: 1700000000 })
    );
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce(
      makeOAuthStatus({
        connected: true,
        provider_type: "google",
        email: "test@example.com",
        expires_at: 1700000000,
        has_refresh_token: true,
      })
    );
    vi.mocked(providerOAuthFetchLimits).mockResolvedValueOnce({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: null,
      limit_5h_text: "100 req",
      limit_weekly_text: "1000 req",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: null,
    });

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);

    // Switch to OAuth mode
    fireEvent.click(dialog.getByText("OAuth 登录"));

    // Fill in name (required before OAuth login in create mode)
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "OAuth Provider" },
    });

    // Fill in some limits before OAuth login (covers limit parsing in handleOAuthLogin)
    openSection(dialogElement, "限额与用量");
    fireEvent.click(dialog.getByText("限流配置"));
    fireEvent.change(dialog.getByPlaceholderText("例如: 10"), { target: { value: "5" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 100"), { target: { value: "50" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 500"), { target: { value: "200" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 2000"), { target: { value: "800" } });
    fireEvent.change(dialog.getByPlaceholderText("例如: 1000"), { target: { value: "5000" } });

    // Click OAuth login button
    openSection(dialogElement, "基础连接");
    const oauthLoginButton = dialog.getByRole("button", { name: "OAuth 登录" });
    fireEvent.click(oauthLoginButton);

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          cliKey: "codex",
          name: "OAuth Provider",
          authMode: "oauth",
          limit5hUsd: 5,
          limitDailyUsd: 50,
          limitWeeklyUsd: 200,
          limitMonthlyUsd: 800,
          limitTotalUsd: 5000,
        })
      )
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("codex"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("keeps auto-saved provider when OAuth succeeds but status sync fails", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 109,
        cli_key: "codex",
        name: "OAuth Provider",
      })
    );
    vi.mocked(providerOAuthStartFlow).mockResolvedValueOnce(
      makeOAuthStartFlowResult({
        provider_id: 109,
        provider_type: "google",
        expires_at: 1700000000,
      })
    );
    vi.mocked(providerOAuthStatus).mockRejectedValueOnce(new Error("status sync failed"));
    vi.mocked(providerOAuthFetchLimits).mockResolvedValueOnce({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: null,
      limit_5h_text: "100 req",
      limit_weekly_text: "1000 req",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: null,
    });

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "OAuth Provider" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "OAuth 登录" }));

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(
        "OAuth 登录成功，但读取连接状态失败，可稍后重试"
      )
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("codex"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(vi.mocked(providerDelete)).not.toHaveBeenCalled();
  });

  it("ignores normal OAuth completion after the dialog closes", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 119,
        cli_key: "codex",
        name: "OAuth Provider",
      })
    );
    vi.mocked(providerDelete).mockResolvedValueOnce(true);
    let resolveOAuth!: (value: ReturnType<typeof makeOAuthStartFlowResult>) => void;
    vi.mocked(providerOAuthStartFlow).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOAuth = resolve;
        })
    );

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "OAuth Provider" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "OAuth 登录" }));

    await waitFor(() =>
      expect(vi.mocked(providerOAuthStartFlow)).toHaveBeenCalledWith("codex", 119)
    );

    rerender(
      <ProviderEditorDialog
        mode="create"
        open={false}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    resolveOAuth(
      makeOAuthStartFlowResult({
        provider_id: 119,
        provider_type: "google",
        expires_at: 1700000000,
      })
    );

    await waitFor(() =>
      expect(vi.mocked(providerDelete)).toHaveBeenCalledWith(119, { clearUsageStats: false })
    );
    expect(vi.mocked(providerOAuthStatus)).not.toHaveBeenCalled();
    expect(vi.mocked(providerOAuthFetchLimits)).not.toHaveBeenCalled();
    expect(vi.mocked(toast)).not.toHaveBeenCalledWith("OAuth 登录成功");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("does not carry OAuth connection state when create mode starts from duplicate values", async () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        initialValues={makeInitialValues({
          auth_mode: "oauth",
          api_key: "",
          base_urls: [],
          oauth_min_remaining_percent: 18,
          oauth_use_credits: true,
        })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("未连接 OAuth")).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "最低剩余额度阈值（%）" })).toHaveValue("18");
    expect(dialog.getByRole("switch", { name: "套餐耗尽时允许使用 Credits 路由" })).toBeChecked();

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("请先完成 OAuth 登录"));
  });

  it("supports Grok device code login in create mode", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 346,
        cli_key: "grok",
        name: "Grok Device OAuth",
      })
    );
    vi.mocked(providerOAuthStartDeviceFlow).mockResolvedValueOnce(
      makeOAuthDeviceStartResult({
        provider_id: 346,
        provider_type: "grok_oauth",
        device_code: "grok_device_123",
        user_code: "WXYZ-1234",
        verification_uri: "https://accounts.x.ai/device",
        expires_in: 900,
        interval: 0,
      })
    );
    vi.mocked(providerOAuthPollDeviceFlow).mockResolvedValueOnce({
      completed: true,
      slow_down: false,
      provider_id: 346,
      provider_type: "grok_oauth",
      expires_at: 1700000000,
    });
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce(
      makeOAuthStatus({
        connected: true,
        provider_type: "grok_oauth",
        email: "grok@example.com",
        expires_at: 1700000000,
        has_refresh_token: true,
      })
    );

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="grok"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Grok Device OAuth" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "设备码登录" }));

    await waitFor(() => expect(vi.mocked(providerOAuthStartDeviceFlow)).toHaveBeenCalledWith(346));
    await waitFor(() =>
      expect(vi.mocked(openDesktopUrl)).toHaveBeenCalledWith("https://accounts.x.ai/device")
    );
    await waitFor(() =>
      expect(vi.mocked(providerOAuthPollDeviceFlow)).toHaveBeenCalledWith("flow_123")
    );
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("设备码登录成功"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("grok"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("supports Codex device code login in create mode", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 299,
        cli_key: "codex",
        name: "Codex Device OAuth",
      })
    );
    vi.mocked(providerOAuthStartDeviceFlow).mockResolvedValueOnce(
      makeOAuthDeviceStartResult({
        provider_id: 299,
        device_code: "device_123",
        user_code: "ABCD-EFGH",
        expires_in: 900,
        interval: 0,
      })
    );
    vi.mocked(providerOAuthPollDeviceFlow).mockResolvedValueOnce({
      completed: true,
      slow_down: false,
      provider_id: 299,
      provider_type: "codex_oauth",
      expires_at: 1700000000,
    });
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce(
      makeOAuthStatus({
        connected: true,
        provider_type: "codex_oauth",
        email: "codex@example.com",
        expires_at: 1700000000,
        has_refresh_token: true,
      })
    );
    vi.mocked(providerOAuthFetchLimits).mockResolvedValueOnce({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: null,
      limit_5h_text: "100 req",
      limit_weekly_text: "1000 req",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: null,
    });

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Codex Device OAuth" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "设备码登录" }));

    await waitFor(() => expect(vi.mocked(providerOAuthStartDeviceFlow)).toHaveBeenCalledWith(299));
    await waitFor(() =>
      expect(vi.mocked(openDesktopUrl)).toHaveBeenCalledWith("https://auth.openai.com/codex/device")
    );
    await waitFor(() =>
      expect(vi.mocked(providerOAuthPollDeviceFlow)).toHaveBeenCalledWith("flow_123")
    );
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("设备码登录成功"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("codex"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("cancels Codex device code login when the dialog closes", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 301,
        cli_key: "codex",
        name: "Codex Device OAuth",
      })
    );
    vi.mocked(providerDelete).mockResolvedValueOnce(true);
    vi.mocked(providerOAuthStartDeviceFlow).mockResolvedValueOnce(
      makeOAuthDeviceStartResult({
        provider_id: 301,
        flow_id: "flow_close",
        device_code: "device_close",
        user_code: "CLOSE-1",
        interval: 30,
      })
    );
    let resolvePoll!: (value: {
      completed: boolean;
      slow_down: boolean;
      provider_id: number;
      provider_type: string;
      expires_at: number | null;
    }) => void;
    vi.mocked(providerOAuthPollDeviceFlow).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        })
    );

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Codex Device OAuth" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "设备码登录" }));

    await waitFor(() =>
      expect(vi.mocked(providerOAuthPollDeviceFlow)).toHaveBeenCalledWith("flow_close")
    );

    rerender(
      <ProviderEditorDialog
        mode="create"
        open={false}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    await waitFor(() =>
      expect(vi.mocked(providerOAuthCancelDeviceFlow)).toHaveBeenCalledWith("flow_close")
    );

    resolvePoll({
      completed: true,
      slow_down: false,
      provider_id: 301,
      provider_type: "codex_oauth",
      expires_at: 1700000000,
    });

    await waitFor(() =>
      expect(vi.mocked(providerDelete)).toHaveBeenCalledWith(301, { clearUsageStats: false })
    );
    expect(vi.mocked(providerOAuthStatus)).not.toHaveBeenCalled();
    expect(vi.mocked(providerOAuthFetchLimits)).not.toHaveBeenCalled();
    expect(vi.mocked(toast)).not.toHaveBeenCalledWith("设备码登录成功");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("ignores stale Codex device code completion after a newer attempt starts", async () => {
    const provider = makeProvider({
      id: 302,
      cli_key: "codex",
      name: "Codex OAuth",
      auth_mode: "oauth",
    });
    vi.mocked(providerOAuthStatus)
      .mockResolvedValueOnce(makeOAuthStatus())
      .mockResolvedValue(
        makeOAuthStatus({
          connected: true,
          provider_type: "codex_oauth",
          email: "new@example.com",
        })
      );
    vi.mocked(providerOAuthStartDeviceFlow)
      .mockResolvedValueOnce(
        makeOAuthDeviceStartResult({
          provider_id: 302,
          flow_id: "flow_old",
          device_code: "device_old",
          user_code: "OLD-1",
          interval: 30,
        })
      )
      .mockResolvedValueOnce(
        makeOAuthDeviceStartResult({
          provider_id: 302,
          flow_id: "flow_new",
          device_code: "device_new",
          user_code: "NEW-1",
          interval: 30,
        })
      );
    let resolveOldPoll!: (value: {
      completed: boolean;
      slow_down: boolean;
      provider_id: number;
      provider_type: string;
      expires_at: number | null;
    }) => void;
    let resolveNewPoll!: (value: {
      completed: boolean;
      slow_down: boolean;
      provider_id: number;
      provider_type: string;
      expires_at: number | null;
    }) => void;
    vi.mocked(providerOAuthPollDeviceFlow)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOldPoll = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveNewPoll = resolve;
          })
      );
    vi.mocked(providerOAuthFetchLimits).mockResolvedValue(null);

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "设备码登录" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "设备码登录" }));
    await waitFor(() =>
      expect(vi.mocked(providerOAuthPollDeviceFlow)).toHaveBeenCalledWith("flow_old")
    );

    fireEvent.click(screen.getByRole("button", { name: "设备码登录" }));
    await waitFor(() =>
      expect(vi.mocked(providerOAuthCancelDeviceFlow)).toHaveBeenCalledWith("flow_old")
    );
    await waitFor(() =>
      expect(vi.mocked(providerOAuthPollDeviceFlow)).toHaveBeenCalledWith("flow_new")
    );

    resolveOldPoll({
      completed: true,
      slow_down: false,
      provider_id: 302,
      provider_type: "codex_oauth",
      expires_at: 1700000000,
    });
    await Promise.resolve();
    expect(vi.mocked(toast)).not.toHaveBeenCalledWith("设备码登录成功");

    resolveNewPoll({
      completed: true,
      slow_down: false,
      provider_id: 302,
      provider_type: "codex_oauth",
      expires_at: 1700000000,
    });

    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("设备码登录成功"));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("shows OAuth mode for Gemini and reuses the same create-time login flow", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 199,
        cli_key: "gemini",
        name: "Gemini OAuth",
      })
    );
    vi.mocked(providerOAuthStartFlow).mockResolvedValueOnce(
      makeOAuthStartFlowResult({
        provider_id: 199,
        provider_type: "gemini_oauth",
        expires_at: 1700000000,
      })
    );
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce(
      makeOAuthStatus({
        connected: true,
        provider_type: "gemini_oauth",
        email: "gemini@example.com",
        expires_at: 1700000000,
        has_refresh_token: true,
      })
    );
    vi.mocked(providerOAuthFetchLimits).mockResolvedValueOnce({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
      limit_short_label: "1h",
      limit_5h_text: "60",
      limit_weekly_text: "300",
      limit_5h_reset_at: null,
      limit_weekly_reset_at: null,
      reset_credit_available_count: null,
    });

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="gemini"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    expect(dialog.queryByRole("button", { name: "设备码登录" })).not.toBeInTheDocument();
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Gemini OAuth" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "OAuth 登录" }));

    await waitFor(() =>
      expect(vi.mocked(providerOAuthStartFlow)).toHaveBeenCalledWith("gemini", 199)
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("gemini"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("shows toast when OAuth login is attempted without name in create mode", async () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));

    const oauthLoginButton = dialog.getByRole("button", { name: "OAuth 登录" });
    fireEvent.click(oauthLoginButton);

    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("请先填写 Provider 名称"));
  });

  it("handles OAuth login failure in edit mode", async () => {
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce(makeOAuthStatus());
    vi.mocked(providerOAuthStartFlow).mockResolvedValueOnce(
      makeOAuthStartFlowResult({ success: false })
    );

    const provider = makeProvider({ auth_mode: "oauth" });
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "OAuth 登录" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "OAuth 登录" }));

    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("OAuth 登录失败"));
    expect(vi.mocked(providerDelete)).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("handles OAuth refresh in edit mode", async () => {
    vi.mocked(providerOAuthStatus)
      .mockResolvedValueOnce({
        connected: true,
        provider_type: "google",
        email: "test@example.com",
        expires_at: 1700000000,
        has_refresh_token: true,
      })
      .mockResolvedValueOnce({
        connected: true,
        provider_type: "google",
        email: "test@example.com",
        expires_at: 1700001000,
        has_refresh_token: true,
      });

    vi.mocked(providerOAuthRefresh).mockResolvedValueOnce({
      success: true,
      expires_at: 1700001000,
    });

    const provider = makeProvider({ auth_mode: "oauth" });
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    // Wait for OAuth status to load and show the connected UI
    await waitFor(() => {
      expect(screen.getByText("刷新 Token")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("刷新 Token"));

    await waitFor(() => expect(vi.mocked(providerOAuthRefresh)).toHaveBeenCalledWith(1));
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("Token 刷新成功"));
  });

  it("handles OAuth disconnect in edit mode", async () => {
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce({
      connected: true,
      provider_type: "google",
      email: "test@example.com",
      expires_at: 1700000000,
      has_refresh_token: true,
    });

    vi.mocked(providerOAuthDisconnect).mockResolvedValueOnce({ success: true });

    const provider = makeProvider({ auth_mode: "oauth" });
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("断开连接")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("断开连接"));

    await waitFor(() => expect(vi.mocked(providerOAuthDisconnect)).toHaveBeenCalledWith(1));
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("已断开 OAuth 连接"));
  });

  it("validates OAuth connection before save in OAuth mode", async () => {
    vi.mocked(providerOAuthStatus)
      .mockResolvedValueOnce(makeOAuthStatus())
      .mockResolvedValueOnce(makeOAuthStatus());

    const provider = makeProvider({ auth_mode: "oauth" });
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));

    // Fill required fields
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "OAuth Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("1.0"), { target: { value: "1.0" } });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("请先完成 OAuth 登录"));
  });

  it("handles save error gracefully", async () => {
    vi.mocked(providerUpsert).mockRejectedValueOnce(new Error("network error"));

    const onSaved = vi.fn();
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));

    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "Test Provider" },
    });
    fireEvent.change(dialog.getByPlaceholderText("sk-…"), { target: { value: "sk-test" } });
    fireEvent.change(dialog.getByPlaceholderText(/中转 endpoint/), {
      target: { value: "https://example.com/v1" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("保存失败"))
    );
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("rolls back auto-saved provider when OAuth login throws in create mode", async () => {
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 101,
        cli_key: "codex",
        name: "OAuth Provider",
      })
    );
    vi.mocked(providerOAuthStartFlow).mockRejectedValueOnce(new Error("OAuth boom"));
    vi.mocked(providerDelete).mockResolvedValueOnce(true);

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "OAuth Provider" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "OAuth 登录" }));

    await waitFor(() =>
      expect(vi.mocked(providerDelete)).toHaveBeenCalledWith(101, { clearUsageStats: false })
    );
    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("OAuth 登录失败"))
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("OAuth login with null fetch limits shows warning", async () => {
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 99,
        cli_key: "codex",
        name: "OAuth Provider",
      })
    );
    vi.mocked(providerOAuthStartFlow).mockResolvedValueOnce(
      makeOAuthStartFlowResult({ provider_id: 99, provider_type: "google", expires_at: 1700000000 })
    );
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce(
      makeOAuthStatus({
        connected: true,
        provider_type: "google",
        email: "test@example.com",
      })
    );
    vi.mocked(providerOAuthFetchLimits).mockResolvedValueOnce(null);

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "OAuth Provider" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "OAuth 登录" }));

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("获取用量失败"))
    );
  });

  it("surfaces auto-save rejection during OAuth login in create mode", async () => {
    vi.mocked(providerUpsert).mockRejectedValueOnce(new Error("save boom"));

    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="codex"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByText("OAuth 登录"));
    fireEvent.change(dialog.getByPlaceholderText("default"), {
      target: { value: "OAuth Provider" },
    });

    fireEvent.click(dialog.getByRole("button", { name: "OAuth 登录" }));

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(
        expect.stringContaining("OAuth 登录失败：Error: save boom")
      )
    );
    expect(vi.mocked(providerOAuthStartFlow)).not.toHaveBeenCalled();
  });

  it("supports adding and removing tags via keyboard", async () => {
    const provider = makeProvider({ tags: ["existing"] });
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));

    // Existing tag should be rendered
    expect(dialog.getByText("existing")).toBeInTheDocument();

    // Type a new tag and press Enter
    const tagInput = dialog.getByRole("textbox", { name: "标签" });
    expect(tagInput).toHaveAttribute("autocapitalize", "off");
    expect(tagInput).toHaveAttribute("autocorrect", "off");
    expect(tagInput).toHaveAttribute("spellcheck", "false");
    fireEvent.change(tagInput, { target: { value: "newtag" } });
    fireEvent.keyDown(tagInput, { key: "Enter" });

    await waitFor(() => expect(dialog.getByText("newtag")).toBeInTheDocument());

    // Try adding duplicate tag
    fireEvent.change(tagInput, { target: { value: "newtag" } });
    fireEvent.keyDown(tagInput, { key: "Enter" });

    // Try pressing non-Enter key (should be ignored)
    fireEvent.change(tagInput, { target: { value: "other" } });
    fireEvent.keyDown(tagInput, { key: "a" });

    // Try adding empty tag
    fireEvent.change(tagInput, { target: { value: "  " } });
    fireEvent.keyDown(tagInput, { key: "Enter" });

    // Remove a tag
    const removeButton = dialog.getByRole("button", { name: "移除标签 existing" });
    fireEvent.click(removeButton);

    await waitFor(() => expect(dialog.queryByText("existing")).not.toBeInTheDocument());
  });

  it("renders OAuth status with email and expiry in edit mode", async () => {
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce({
      connected: true,
      provider_type: "google",
      email: "user@example.com",
      expires_at: 1700000000,
      has_refresh_token: true,
    });

    const provider = makeProvider({ auth_mode: "oauth" });
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("user@example.com")).toBeInTheDocument();
    });
  });

  it("ignores stale OAuth status responses after switching providers", async () => {
    let resolveFirst!: (value: any) => void;
    let resolveSecond!: (value: any) => void;
    vi.mocked(providerOAuthStatus)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    const { rerender } = render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({ id: 1, name: "First OAuth", auth_mode: "oauth" })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    await waitFor(() => expect(vi.mocked(providerOAuthStatus)).toHaveBeenCalledWith(1));

    rerender(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={makeProvider({ id: 2, name: "Second OAuth", auth_mode: "oauth" })}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    await waitFor(() => expect(vi.mocked(providerOAuthStatus)).toHaveBeenCalledWith(2));

    resolveSecond({
      connected: true,
      provider_type: "google",
      email: "second@example.com",
      expires_at: 1700000000,
      has_refresh_token: true,
    });
    await waitFor(() => expect(screen.getByText("second@example.com")).toBeInTheDocument());

    resolveFirst({
      connected: true,
      provider_type: "google",
      email: "first@example.com",
      expires_at: 1700000000,
      has_refresh_token: true,
    });
    await waitFor(() => expect(screen.queryByText("first@example.com")).not.toBeInTheDocument());
    expect(screen.getByText("second@example.com")).toBeInTheDocument();
  });

  it("loads OAuth status error in edit mode", async () => {
    vi.mocked(providerOAuthStatus).mockRejectedValueOnce(new Error("status error"));

    const provider = makeProvider({ auth_mode: "oauth" });
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("加载 OAuth 状态失败"))
    );
  });

  it("saves OAuth provider in edit mode with connected status", async () => {
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce(
      makeOAuthStatus({
        connected: true,
        provider_type: "google",
        email: "user@example.com",
      })
    );

    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({
        id: 1,
        cli_key: "claude",
        name: "OAuth Provider",
        base_urls: [],
        base_url_mode: "order",
        enabled: true,
        cost_multiplier: 1.0,
        claude_models: {},
        auth_mode: "oauth",
      })
    );

    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const provider = makeProvider({ auth_mode: "oauth", name: "OAuth Provider" });

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    // Wait for OAuth status to load
    await waitFor(() => {
      expect(screen.getByText("user@example.com")).toBeInTheDocument();
    });

    // Click save
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("textbox", { name: "最低剩余额度阈值（%）" })).toHaveValue("");
    expect(
      dialog.queryByRole("switch", { name: "套餐耗尽时允许使用 Credits 路由" })
    ).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          authMode: "oauth",
          apiKey: null,
          baseUrls: [],
        })
      )
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("claude"));
  });

  it("edits a Codex quota policy and validates the threshold before saving", async () => {
    const provider = makeProvider({
      cli_key: "codex",
      auth_mode: "oauth",
      oauth_min_remaining_percent: 12.5,
      oauth_use_credits: true,
    });
    vi.mocked(providerOAuthStatus).mockResolvedValue(makeOAuthStatus({ connected: true }));
    vi.mocked(providerUpsert).mockResolvedValueOnce(provider);
    render(
      <ProviderEditorDialog
        mode="edit"
        provider={provider}
        open
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    const threshold = dialog.getByRole("textbox", { name: "最低剩余额度阈值（%）" });
    const credits = dialog.getByRole("switch", { name: "套餐耗尽时允许使用 Credits 路由" });
    expect(threshold).toHaveValue("12.5");
    expect(credits).toBeChecked();

    fireEvent.change(threshold, { target: { value: "101" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    expect(toast).toHaveBeenCalledWith("最低剩余额度阈值必须在 0 到 100 之间");
    expect(providerUpsert).not.toHaveBeenCalled();

    fireEvent.change(threshold, { target: { value: "" } });
    fireEvent.click(credits);
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(providerUpsert).toHaveBeenCalledWith(
        expect.objectContaining({ oauthMinRemainingPercent: null, oauthUseCredits: false })
      )
    );
  });

  it("initializes edit form with all provider fields populated", () => {
    const provider = makeProvider({
      base_url_mode: "ping",
      claude_models: { main_model: "m", reasoning_model: "r" },
      tags: ["tag1", "tag2"],
      note: "test note",
      limit_5h_usd: 10,
      limit_daily_usd: 100,
      limit_weekly_usd: 500,
      limit_monthly_usd: 2000,
      limit_total_usd: 10000,
      daily_reset_mode: "rolling",
      daily_reset_time: "08:00:00",
      cost_multiplier: 2.5,
      enabled: false,
    });

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByDisplayValue("Existing")).toBeInTheDocument();
    expect(dialog.getByDisplayValue("2.5")).toBeInTheDocument();
  });

  it("does not reset form when dialog is closed (open=false)", () => {
    const { rerender } = render(
      <ProviderEditorDialog
        mode="create"
        open={false}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    // Just ensure it renders without error when open is false
    rerender(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "保存" })).toBeInTheDocument();
  });

  it("handles edit mode with generated-authority empty values", () => {
    const provider = makeProvider({
      claude_models: {
        main_model: null,
        reasoning_model: null,
        haiku_model: null,
        sonnet_model: null,
        opus_model: null,
      },
      tags: [],
      note: "",
      cost_multiplier: 0,
    });

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByDisplayValue("Existing")).toBeInTheDocument();
  });

  it("sends the normalized custom draft and saves script changes as unconfirmed", async () => {
    const provider = makeCustomAccountUsageProvider();
    const changedScript =
      "({ request: () => ({}), parse: () => ({ status: 'available', balance: 5 }) })";
    const allowedOrigins = Array.from(
      { length: 16 },
      (_, index) => `https://usage-${index + 1}.example.invalid`
    );
    const expectedAllowedOrigins = [...allowedOrigins].sort();
    vi.mocked(providerAccountUsageTestCustomScript).mockResolvedValueOnce(
      makeAccountUsageResult({ balance: 5, unit: "USD", message: "草稿测试成功" })
    );
    vi.mocked(providerUpsert).mockResolvedValueOnce(provider);

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "限额与用量");
    openAccountUsageDisclosure(dialogElement);
    const confirmation = dialog.getByRole("switch", {
      name: "启用自定义账户用量脚本",
    });
    expect(confirmation).toBeChecked();

    fireEvent.change(dialog.getByRole("textbox", { name: "账户用量 JavaScript" }), {
      target: { value: changedScript },
    });
    fireEvent.change(dialog.getByRole("textbox", { name: "额外 HTTPS Origin，每行一个" }), {
      target: {
        value: ["", ...allowedOrigins, "https://USAGE-1.example.invalid:443/"].join("\n"),
      },
    });
    fireEvent.change(dialog.getByRole("spinbutton", { name: "自定义账户用量请求超时" }), {
      target: { value: "12" },
    });
    expect(confirmation).not.toBeChecked();

    fireEvent.click(dialog.getByRole("button", { name: "测试脚本" }));

    await waitFor(() =>
      expect(vi.mocked(providerAccountUsageTestCustomScript)).toHaveBeenCalledWith(1, {
        customScript: changedScript,
        customAllowedOrigins: expectedAllowedOrigins,
        customTimeoutSeconds: 12,
      })
    );
    expect(await dialog.findByText("草稿测试成功")).toBeInTheDocument();

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          extensionValues: expect.arrayContaining([
            expect.objectContaining({
              pluginId: "core.provider-account-usage",
              namespace: "accountUsage",
              values: expect.objectContaining({
                adapterKind: "custom",
                customScript: changedScript,
                customAllowedOrigins: expectedAllowedOrigins,
                customTimeoutSeconds: 12,
                customEnabled: false,
              }),
            }),
          ]),
        })
      )
    );
  });

  it("revokes custom enablement when the primary HTTPS origin changes and ignores the stale test", async () => {
    const provider = makeCustomAccountUsageProvider();
    const pendingTest = deferred<ProviderAccountUsageResult | null>();
    vi.mocked(providerAccountUsageTestCustomScript).mockReturnValueOnce(pendingTest.promise);
    vi.mocked(providerUpsert).mockResolvedValueOnce({
      ...provider,
      base_urls: ["https://other.example.com/v1"],
    });

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "限额与用量");
    openAccountUsageDisclosure(dialogElement);
    let confirmation = dialog.getByRole("switch", {
      name: "启用自定义账户用量脚本",
    });
    let confirmationStatus = dialog.getByRole("status", {
      name: "自定义账户用量确认状态",
    });

    openSection(dialogElement, "基础连接");
    const baseUrl = dialog.getByPlaceholderText("中转 endpoint（例如：https://example.com/v1）");
    fireEvent.change(baseUrl, { target: { value: "https://EXAMPLE.com:443/v2" } });

    openSection(dialogElement, "限额与用量");
    openAccountUsageDisclosure(dialogElement);
    confirmation = dialog.getByRole("switch", { name: "启用自定义账户用量脚本" });
    confirmationStatus = dialog.getByRole("status", { name: "自定义账户用量确认状态" });
    expect(confirmation).toBeChecked();
    expect(confirmationStatus).toHaveTextContent("已启用");

    fireEvent.click(dialog.getByRole("button", { name: "测试脚本" }));
    await waitFor(() => expect(providerAccountUsageTestCustomScript).toHaveBeenCalledOnce());

    openSection(dialogElement, "基础连接");
    fireEvent.change(dialog.getByPlaceholderText("中转 endpoint（例如：https://example.com/v1）"), {
      target: { value: "https://other.example.com/v1" },
    });
    expect(dialog.getByRole("button", { name: "保存" })).toBeDisabled();

    openSection(dialogElement, "限额与用量");
    openAccountUsageDisclosure(dialogElement);
    confirmation = dialog.getByRole("switch", { name: "启用自定义账户用量脚本" });
    confirmationStatus = dialog.getByRole("status", { name: "自定义账户用量确认状态" });
    expect(confirmation).not.toBeChecked();
    expect(confirmationStatus).toHaveTextContent("未启用");
    expect(dialog.getByRole("button", { name: "测试中…" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "保存" })).toBeDisabled();

    await act(async () => {
      pendingTest.resolve(makeAccountUsageResult({ message: "旧 Base URL 测试" }));
      await pendingTest.promise;
    });

    expect(dialog.queryByText("旧 Base URL 测试")).not.toBeInTheDocument();
    await waitFor(() => expect(dialog.getByRole("button", { name: "保存" })).toBeEnabled());
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(providerUpsert).toHaveBeenCalledWith(
        expect.objectContaining({
          baseUrls: ["https://other.example.com/v1"],
          extensionValues: expect.arrayContaining([
            expect.objectContaining({
              pluginId: "core.provider-account-usage",
              namespace: "accountUsage",
              values: expect.objectContaining({ customEnabled: false }),
            }),
          ]),
        })
      )
    );
  });

  it("does not let a custom test from before close write into a reopened dialog", async () => {
    const provider = makeCustomAccountUsageProvider();
    const pendingTest = deferred<ProviderAccountUsageResult | null>();
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    vi.mocked(providerAccountUsageTestCustomScript).mockReturnValueOnce(pendingTest.promise);

    const { rerender } = render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );

    const firstDialog = screen.getByRole("dialog");
    openSection(firstDialog, "限额与用量");
    openAccountUsageDisclosure(firstDialog);
    fireEvent.click(screen.getByRole("button", { name: "测试脚本" }));
    await waitFor(() => expect(providerAccountUsageTestCustomScript).toHaveBeenCalledOnce());

    rerender(
      <ProviderEditorDialog
        mode="edit"
        open={false}
        provider={provider}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );
    rerender(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={onSaved}
        onOpenChange={onOpenChange}
      />
    );
    const reopenedDialogElement = screen.getByRole("dialog");
    const reopenedDialog = within(reopenedDialogElement);
    openSection(reopenedDialogElement, "限额与用量");
    openAccountUsageDisclosure(reopenedDialogElement);
    expect(reopenedDialog.getByRole("button", { name: "测试中…" })).toBeDisabled();

    await act(async () => {
      pendingTest.resolve(makeAccountUsageResult({ message: "旧请求不应回写" }));
      await pendingTest.promise;
    });

    expect(reopenedDialog.queryByText("旧请求不应回写")).not.toBeInTheDocument();
    expect(
      reopenedDialog.queryByRole("status", { name: "自定义账户用量测试结果" })
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(reopenedDialog.getByRole("button", { name: "测试脚本" })).toBeEnabled()
    );
  });

  for (const buttonName of ["保存", "保存并获取模型"] as const) {
    it(`${buttonName} stays blocked until the real custom test promise settles`, async () => {
      const provider = makeCustomAccountUsageProvider();
      const pendingTest = deferred<ProviderAccountUsageResult | null>();
      const pendingSave = deferred<ProviderSummary>();
      const onSaved = vi.fn();
      const onOpenChange = vi.fn();
      vi.mocked(providerAccountUsageTestCustomScript).mockReturnValueOnce(pendingTest.promise);
      vi.mocked(providerUpsert).mockReturnValueOnce(pendingSave.promise);
      vi.mocked(providerModelsRefresh).mockResolvedValueOnce({
        providerId: provider.id,
        providerUuid: provider.provider_uuid,
        protocol: "openai_compatible",
        stale: false,
        lastAttemptAt: 100,
        lastSuccessAt: 100,
        lastErrorCode: null,
        models: [],
      });

      render(
        <ProviderEditorDialog
          mode="edit"
          open={true}
          provider={provider}
          onSaved={onSaved}
          onOpenChange={onOpenChange}
        />
      );

      const dialogElement = screen.getByRole("dialog");
      const dialog = within(dialogElement);
      openSection(dialogElement, "限额与用量");
      openAccountUsageDisclosure(dialogElement);
      fireEvent.click(dialog.getByRole("button", { name: "测试脚本" }));
      await waitFor(() => expect(providerAccountUsageTestCustomScript).toHaveBeenCalledOnce());

      const saveButton = dialog.getByRole("button", { name: buttonName });
      const inFlightTestButton = dialog.getByRole("button", { name: "测试中…" });
      expect(saveButton).toBeDisabled();
      expect(inFlightTestButton).toBeDisabled();
      expect(dialog.getByRole("button", { name: "取消" })).toBeDisabled();
      inFlightTestButton.removeAttribute("disabled");
      fireEvent.click(inFlightTestButton);
      saveButton.removeAttribute("disabled");
      fireEvent.click(saveButton);
      fireEvent.click(dialog.getByRole("button", { name: "关闭" }));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(providerUpsert).not.toHaveBeenCalled();
      expect(providerAccountUsageTestCustomScript).toHaveBeenCalledOnce();
      expect(onOpenChange).not.toHaveBeenCalled();

      await act(async () => {
        pendingTest.resolve(makeAccountUsageResult({ message: `测试完成-${buttonName}` }));
        await pendingTest.promise;
      });
      expect(await dialog.findByText(`测试完成-${buttonName}`)).toBeInTheDocument();
      await waitFor(() => expect(dialog.getByRole("button", { name: "测试脚本" })).toBeEnabled());

      fireEvent.click(saveButton);
      await waitFor(() => expect(providerUpsert).toHaveBeenCalledOnce());
      expect(dialog.queryByText(`测试完成-${buttonName}`)).not.toBeInTheDocument();
      expect(
        dialog.queryByRole("status", { name: "自定义账户用量测试结果" })
      ).not.toBeInTheDocument();

      await act(async () => {
        pendingSave.resolve(provider);
        await pendingSave.promise;
      });
      await waitFor(() => expect(onSaved).toHaveBeenCalledWith("codex"));
      if (buttonName === "保存并获取模型") {
        expect(providerModelsRefresh).toHaveBeenCalledWith(provider.id, provider.provider_uuid);
      }
    });
  }

  it("preserves account credentials across mode switches and only clears them explicitly", async () => {
    const provider = makeProvider({
      cli_key: "codex",
      api_key_configured: true,
      newapi_account_user_id: "42",
      newapi_account_access_token_configured: true,
      extension_values: [
        {
          pluginId: "core.provider-account-usage",
          namespace: "accountUsage",
          values: {
            adapterKind: "newapi",
            newApiQueryMode: "account",
            timedRefreshEnabled: true,
            refreshIntervalSeconds: 120,
          },
          updatedAt: 1,
        },
      ],
    });
    vi.mocked(providerUpsert).mockResolvedValueOnce(provider);

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "限额与用量");
    const { details, summary } = openAccountUsageDisclosure(dialogElement);
    expect(within(summary).getByText("NewApi · 用户账户余额")).toBeInTheDocument();
    expect(dialog.getByPlaceholderText("正整数")).toHaveValue("42");
    fireEvent.change(dialog.getByPlaceholderText("留空表示不改"), {
      target: { value: "SYNTHETIC_ACCOUNT_DRAFT" },
    });
    fireEvent.click(dialog.getByRole("radio", { name: "模型令牌额度" }));
    expect(within(summary).getByText("NewApi · 模型令牌额度")).toBeInTheDocument();
    expect(dialog.queryByDisplayValue("SYNTHETIC_ACCOUNT_DRAFT")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("radio", { name: "用户账户余额" }));
    expect(within(summary).getByText("NewApi · 用户账户余额")).toBeInTheDocument();
    expect(dialog.getByDisplayValue("SYNTHETIC_ACCOUNT_DRAFT")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("radio", { name: "Sub2Api" }));
    expect(within(summary).getByText("Sub2Api")).toBeInTheDocument();
    expect(dialog.queryByPlaceholderText("正整数")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("radio", { name: "NewApi" }));
    expect(within(summary).getByText("NewApi · 用户账户余额")).toBeInTheDocument();
    expect(dialog.getByPlaceholderText("正整数")).toHaveValue("42");
    expect(dialog.getByDisplayValue("SYNTHETIC_ACCOUNT_DRAFT")).toBeInTheDocument();
    expect(dialog.getByRole("radio", { name: "用户账户余额" })).toHaveAttribute(
      "aria-checked",
      "true"
    );

    fireEvent.click(dialog.getByRole("button", { name: "清除账户凭据" }));
    expect(within(summary).getByText("需配置账户凭据")).toBeInTheDocument();
    fireEvent.click(summary);
    expect(details.open).toBe(false);
    expect(within(summary).getByText("需配置账户凭据")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(providerUpsert)).toHaveBeenCalledWith(
        expect.objectContaining({
          accountUsageCredentials: {
            newApiUserId: null,
            newApiAccessToken: null,
            clearNewApiAccessToken: true,
          },
          extensionValues: expect.arrayContaining([
            expect.objectContaining({
              pluginId: "core.provider-account-usage",
              namespace: "accountUsage",
              values: expect.objectContaining({
                adapterKind: "newapi",
                newApiQueryMode: "account",
              }),
            }),
          ]),
        })
      )
    );
  });

  it("lets direct providers pick a proxy preset, forwards draft override on ping, and hides selector for bridge mode", async () => {
    vi.mocked(proxyConfigGet).mockResolvedValueOnce({
      presets: [
        {
          presetUuid: "preset-jp",
          name: "日本节点",
          proxyUrl: "socks5h://127.0.0.1:7890",
          username: "",
          passwordConfigured: false,
          bypassRules: ["localhost"],
          blockedSelfLoop: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      routingDefaults: {
        defaultUpstreamProxyUuid: "preset-jp",
        appSelfProxyMode: "follow_default",
        appSelfProxyPresetUuid: null,
      },
      migrationWarning: null,
      defaultBypassRules: [...DEFAULT_PROXY_BYPASS_RULES],
    });
    vi.mocked(baseUrlPingMs).mockResolvedValueOnce(64);
    vi.mocked(providerUpsert).mockResolvedValueOnce(
      makeProvider({ proxy_mode: "preset", proxy_preset_uuid: "preset-jp" })
    );

    render(
      <ProviderEditorDialog
        mode="edit"
        provider={makeProvider({ api_key_configured: true })}
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "网络与请求头");
    const proxySelect = await dialog.findByLabelText("网络代理");
    await waitFor(() =>
      expect(within(proxySelect).getByText("跟随上游默认（当前：日本节点）")).toBeInTheDocument()
    );

    fireEvent.change(proxySelect, { target: { value: "preset:preset-jp" } });
    fireEvent.change(dialog.getByLabelText("HTTP 协议"), {
      target: { value: "http1_only" },
    });
    fireEvent.change(dialog.getByLabelText("上游请求体压缩"), {
      target: { value: "zstd" },
    });
    openSection(dialogElement, "基础连接");
    fireEvent.click(dialog.getByRole("button", { name: "Ping" }));
    await waitFor(() =>
      expect(baseUrlPingMs).toHaveBeenCalledWith("https://example.com/v1", {
        proxyMode: "preset",
        proxyPresetUuid: "preset-jp",
      })
    );

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(providerUpsert).toHaveBeenCalledWith(
        expect.objectContaining({
          proxyMode: "preset",
          proxyPresetUuid: "preset-jp",
          upstreamHttpProtocol: "http1_only",
          upstreamRequestCompression: "zstd",
        })
      )
    );

    fireEvent.click(dialog.getByRole("tab", { name: "CX2CC 转译" }));
    openSection(dialogElement, "网络与请求头");
    expect(dialog.getByText("桥接供应商自动复用源供应商的网络代理与传输配置。")).toBeInTheDocument();
    expect(dialog.queryByRole("combobox", { name: "网络代理" })).not.toBeInTheDocument();
    expect(dialog.queryByLabelText("HTTP 协议")).not.toBeInTheDocument();
    expect(dialog.queryByLabelText("上游请求体压缩")).not.toBeInTheDocument();
  });

  it("sends explicit follow_default proxy override when a saved bridge switches to OAuth before saving", async () => {
    vi.mocked(providerOAuthStartDeviceFlow).mockResolvedValueOnce({
      provider_id: 21,
      provider_type: "codex_oauth",
      flow_id: "flow-bridge-to-oauth",
      device_code: "dev-code",
      user_code: "ABCD-EFGH",
      verification_uri: "https://auth.openai.com/codex/device",
      expires_in: 600,
      interval: 5,
    });
    vi.mocked(providerOAuthPollDeviceFlow).mockResolvedValueOnce({
      completed: true,
      slow_down: false,
      provider_id: 21,
      provider_type: "codex_oauth",
      expires_at: 1700000000,
    });
    vi.mocked(providerOAuthStatus).mockResolvedValueOnce({
      connected: true,
      provider_type: "codex_oauth",
      email: "oauth@example.test",
      expires_at: 1700000000,
      has_refresh_token: true,
    });
    vi.mocked(providerOAuthFetchLimits).mockResolvedValueOnce({
      ...EMPTY_OAUTH_LIMITS_FIXTURE,
    });

    const sourceProvider = makeProvider({
      id: 7,
      cli_key: "codex",
      name: "Upstream Source",
      proxy_mode: "preset",
      proxy_preset_uuid: "preset-jp",
    });

    render(
      <ProviderEditorDialog
        mode="edit"
        provider={makeProvider({
          id: 21,
          cli_key: "codex",
          name: "Codex Bridge",
          source_provider_id: 7,
          bridge_type: "codex_to_openai_chat",
          proxy_mode: "follow_default",
          proxy_preset_uuid: null,
        })}
        bridgeSourceProviders={[sourceProvider]}
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("tab", { name: "OAuth 登录" }));
    fireEvent.click(await dialog.findByRole("button", { name: "设备码登录" }));

    await waitFor(() =>
      expect(providerOAuthStartDeviceFlow).toHaveBeenCalledWith(21, {
        proxyMode: "follow_default",
        proxyPresetUuid: null,
      })
    );
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("设备码登录成功"));
  });

  it("preserves drafts when switching across all 5 secondary navigation groups", () => {
    render(
      <ProviderEditorDialog
        mode="create"
        open={true}
        cliKey="claude"
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);

    fireEvent.change(dialog.getByPlaceholderText("default"), { target: { value: "Draft Relay" } });

    openSection(dialogElement, "网络与请求头");
    fireEvent.change(dialog.getByRole("spinbutton", { name: "流式空闲超时覆盖（秒）" }), {
      target: { value: "90" },
    });

    openSection(dialogElement, "路由与重试");
    fireEvent.click(dialog.getByText("Claude 模型映射"));
    fireEvent.change(dialog.getByPlaceholderText(/minimax-text-01/), {
      target: { value: "claude-sonnet-4" },
    });

    openSection(dialogElement, "限额与用量");
    fireEvent.click(dialog.getByText("限流配置"));
    fireEvent.change(dialog.getByPlaceholderText("例如: 500"), { target: { value: "123" } });

    openSection(dialogElement, "定时测试与智商");
    expect(
      dialog.getByText("先创建并保存供应商，即可开启定时智商测试与降智熔断。")
    ).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("switch", { name: "启用定时可用性测试" }));
    fireEvent.change(dialog.getByRole("spinbutton", { name: "定时可用性测试间隔" }), {
      target: { value: "25" },
    });

    openSection(dialogElement, "基础连接");
    expect(dialog.getByDisplayValue("Draft Relay")).toBeInTheDocument();
    expect(providerIqConfigGet).not.toHaveBeenCalled();

    openSection(dialogElement, "网络与请求头");
    expect(dialog.getByRole("spinbutton", { name: "流式空闲超时覆盖（秒）" })).toHaveValue(90);

    openSection(dialogElement, "路由与重试");
    fireEvent.click(dialog.getByText("Claude 模型映射"));
    expect(dialog.getByPlaceholderText(/minimax-text-01/)).toHaveValue("claude-sonnet-4");

    openSection(dialogElement, "限额与用量");
    fireEvent.click(dialog.getByText("限流配置"));
    expect(dialog.getByPlaceholderText("例如: 500")).toHaveValue(123);

    openSection(dialogElement, "定时测试与智商");
    expect(dialog.getByRole("spinbutton", { name: "定时可用性测试间隔" })).toHaveValue(25);
  });

  it("loads, edits, warns on self/missing judge, and saves IQ config after provider save", async () => {
    const selfProviderUuid = "11111111-1111-4111-8111-111111111111";
    const codexJudgeUuid = "22222222-2222-4222-8222-222222222222";
    const provider = makeProvider({
      id: 7,
      provider_uuid: selfProviderUuid,
      cli_key: "claude",
      name: "Self Provider",
      api_key_configured: true,
    });
    const codexJudge = makeProvider({
      id: 9,
      provider_uuid: codexJudgeUuid,
      cli_key: "codex",
      name: "Codex Judge",
      enabled: true,
    });
    const onOpenIqSuiteManager = vi.fn();
    const onOpenTestPanel = vi.fn();

    vi.mocked(providerIqConfigGet).mockResolvedValueOnce(
      makeIqConfig({
        providerId: 7,
        enabled: false,
        normalIntervalMinutes: 60,
        abnormalIntervalMinutes: 10,
        fingerprintExpectedTarget: "claude-sonnet-4",
        fingerprintMinConfidence: 92,
        roundRobinCursor: 4,
      })
    );
    vi.mocked(iqTestCasesList).mockResolvedValueOnce([
      makeIqCase({ caseUuid: "c-exact", name: "糖果逻辑", caseKind: "text", evalMode: "exact" }),
      makeIqCase({
        caseUuid: "c-visual",
        name: "鹈鹕骑车",
        caseKind: "visual_html",
        evalMode: "llm_judge",
      }),
    ]);
    vi.mocked(providersList).mockImplementation(async (cliKey) => {
      if (cliKey === "claude") return [provider];
      if (cliKey === "codex") return [codexJudge];
      return [];
    });
    vi.mocked(providerUpsert).mockResolvedValueOnce(provider);

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
        onOpenIqSuiteManager={onOpenIqSuiteManager}
        onOpenTestPanel={onOpenTestPanel}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "定时测试与智商");

    const iqSwitch = await dialog.findByRole("switch", { name: "启用定时智商测试" });
    fireEvent.click(iqSwitch);

    expect(await dialog.findByText("画图动效")).toBeInTheDocument();
    expect(dialog.getByText("AI 裁判")).toBeInTheDocument();
    expect(dialog.getByText("文本")).toBeInTheDocument();
    expect(dialog.getByText("精确")).toBeInTheDocument();

    fireEvent.click(dialog.getByRole("checkbox", { name: "鹈鹕骑车" }));
    expect(
      await dialog.findByText("已勾选需要 AI 裁判的题目，但当前未配置有效裁判。")
    ).toBeInTheDocument();

    fireEvent.click(dialog.getByRole("radio", { name: "指定裁判供应商" }));
    const judgeSelect = dialog.getByLabelText("智商裁判供应商");
    await within(judgeSelect).findByRole("option", { name: /Self Provider/ });
    await within(judgeSelect).findByRole("option", { name: /Codex Judge/ });
    fireEvent.change(judgeSelect, { target: { value: selfProviderUuid } });
    expect(
      dialog.getByText("已选中当前供应商自身作为裁判，降智时可能影响评判准确度。")
    ).toBeInTheDocument();

    fireEvent.change(judgeSelect, { target: { value: codexJudgeUuid } });
    expect(
      dialog.queryByText("已勾选需要 AI 裁判的题目，但当前未配置有效裁判。")
    ).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText("智商裁判模型"), { target: { value: "gpt-5.4" } });
    fireEvent.change(dialog.getByLabelText("智商测试正常间隔"), { target: { value: "45" } });
    fireEvent.change(dialog.getByLabelText("智商测试异常复测间隔"), { target: { value: "5" } });
    fireEvent.change(dialog.getByLabelText("智商测试目标模型"), {
      target: { value: "claude-sonnet-4" },
    });
    fireEvent.click(dialog.getByRole("radio", { name: "轮询抽一题" }));

    fireEvent.click(dialog.getByRole("switch", { name: "启用降智自动熔断" }));
    fireEvent.change(dialog.getByLabelText("降智熔断触发级别"), {
      target: { value: "degraded_or_fail" },
    });
    fireEvent.change(dialog.getByLabelText("连续异常次数"), { target: { value: "2" } });
    fireEvent.change(dialog.getByLabelText("熔断最长兜底时长"), { target: { value: "120" } });

    fireEvent.click(dialog.getByRole("button", { name: "管理题库与默认裁判" }));
    expect(onOpenIqSuiteManager).toHaveBeenCalledOnce();
    fireEvent.click(dialog.getByRole("button", { name: "打开测试与画廊" }));
    expect(onOpenTestPanel).toHaveBeenCalledWith(provider, "gallery");

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(providerIqConfigSet).toHaveBeenCalledOnce());
    expect(vi.mocked(providerUpsert).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(providerIqConfigSet).mock.invocationCallOrder[0]
    );
    expect(providerIqConfigSet).toHaveBeenCalledWith({
      providerId: 7,
      enabled: true,
      normalIntervalMinutes: 45,
      abnormalIntervalMinutes: 5,
      testModel: "claude-sonnet-4",
      fingerprintExpectedTarget: "claude-sonnet-4",
      fingerprintMinConfidence: 92,
      suiteMode: "round_robin",
      caseUuids: ["c-visual"],
      roundRobinCursor: 4,
      judgeProviderUuid: codexJudgeUuid,
      judgeModel: "gpt-5.4",
      quarantineEnabled: true,
      quarantineTriggerLevel: "degraded_or_fail",
      quarantineConsecutiveFailures: 2,
      quarantineMaxDurationMinutes: 120,
      dailyMaxRuns: 24,
      quietHoursStart: null,
      quietHoursEnd: null,
      reasoningEffort: null,
      clientSimulationMode: "standard",
    });
  });

  it("auto-jumps to the first error section and keeps dialog open when IQ config save fails", async () => {
    const provider = makeProvider({ id: 5, api_key_configured: true });
    vi.mocked(providerIqConfigGet).mockResolvedValueOnce(
      makeIqConfig({ providerId: 5, enabled: true, caseUuids: ["c-1"] })
    );
    vi.mocked(iqTestCasesList).mockResolvedValue([
      makeIqCase({ caseUuid: "c-1", name: "糖果逻辑" }),
    ]);

    const onOpenChange = vi.fn();
    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={onOpenChange}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "定时测试与智商");
    fireEvent.click(await dialog.findByRole("checkbox", { name: "糖果逻辑" }));

    // Switch back to basic tab and click Save: should auto-jump to scheduled tab & block save.
    openSection(dialogElement, "基础连接");
    expect(dialog.getByRole("tab", { name: "定时测试与智商" })).toHaveAccessibleDescription(
      "存在校验错误"
    );
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    expect(dialog.getByRole("tab", { name: "定时测试与智商" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(toast).toHaveBeenCalledWith("启用定时智商测试时至少选择 1 道测试题");
    expect(providerUpsert).not.toHaveBeenCalled();
    expect(providerIqConfigSet).not.toHaveBeenCalled();

    // Fix selection, make IQ save fail after provider save succeeds -> dialog stays open.
    fireEvent.click(await dialog.findByRole("checkbox", { name: "糖果逻辑" }));
    fireEvent.change(dialog.getByLabelText("智商测试正常间隔"), { target: { value: "30" } });
    vi.mocked(providerUpsert).mockResolvedValueOnce(provider);
    vi.mocked(providerIqConfigSet).mockRejectedValueOnce(new Error("iq db busy"));
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("供应商已保存，但智商测试配置保存失败：iq db busy")
    );
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("saves the last persisted IQ values when invalid numeric fields are hidden", async () => {
    const provider = makeProvider({ id: 5, api_key_configured: true });
    vi.mocked(providerIqConfigGet).mockResolvedValueOnce(
      makeIqConfig({
        providerId: provider.id,
        caseUuids: ["c-1"],
        normalIntervalMinutes: 75,
        abnormalIntervalMinutes: 15,
        quarantineConsecutiveFailures: 3,
        quarantineMaxDurationMinutes: 90,
      })
    );
    vi.mocked(iqTestCasesList).mockResolvedValue([makeIqCase({ caseUuid: "c-1" })]);
    vi.mocked(providerUpsert).mockResolvedValueOnce(provider);

    const onOpenChange = vi.fn();
    render(
      <ProviderEditorDialog
        mode="edit"
        open
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={onOpenChange}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "定时测试与智商");
    const scheduledTab = dialog.getByRole("tab", { name: "定时测试与智商" });
    const iqSwitch = await dialog.findByRole("switch", { name: "启用定时智商测试" });
    fireEvent.click(iqSwitch);

    const quarantineSwitch = dialog.getByRole("switch", { name: "启用降智自动熔断" });
    fireEvent.click(quarantineSwitch);
    fireEvent.change(dialog.getByLabelText("连续异常次数"), { target: { value: "" } });
    fireEvent.change(dialog.getByLabelText("熔断最长兜底时长"), { target: { value: "10081" } });
    expect(scheduledTab).toHaveAccessibleDescription("存在校验错误");
    fireEvent.click(quarantineSwitch);
    expect(scheduledTab).not.toHaveAccessibleDescription("存在校验错误");

    fireEvent.change(dialog.getByLabelText("智商测试正常间隔"), { target: { value: "" } });
    fireEvent.change(dialog.getByLabelText("智商测试异常复测间隔"), { target: { value: "1441" } });
    expect(scheduledTab).toHaveAccessibleDescription("存在校验错误");
    fireEvent.click(iqSwitch);
    expect(scheduledTab).not.toHaveAccessibleDescription("存在校验错误");

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(providerIqConfigSet).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: provider.id,
        enabled: false,
        normalIntervalMinutes: 75,
        abnormalIntervalMinutes: 15,
        quarantineEnabled: false,
        quarantineConsecutiveFailures: 3,
        quarantineMaxDurationMinutes: 90,
      })
    );
  });

  it("does not save IQ config when provider save fails", async () => {
    const provider = makeProvider({ id: 6, api_key_configured: true });
    vi.mocked(providerIqConfigGet).mockResolvedValueOnce(
      makeIqConfig({ providerId: 6, enabled: true, caseUuids: ["c-1"] })
    );
    vi.mocked(iqTestCasesList).mockResolvedValueOnce([
      makeIqCase({ caseUuid: "c-1", name: "糖果逻辑" }),
    ]);
    vi.mocked(providerUpsert).mockRejectedValueOnce(new Error("provider failed"));

    render(
      <ProviderEditorDialog
        mode="edit"
        open={true}
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "定时测试与智商");
    fireEvent.change(await dialog.findByLabelText("智商测试正常间隔"), { target: { value: "20" } });
    fireEvent.click(dialog.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(providerUpsert).toHaveBeenCalledOnce());
    expect(providerIqConfigSet).not.toHaveBeenCalled();
  });

  it("edits client simulation, reasoning effort, daily cap and quiet hours with validation rollback", async () => {
    const provider = makeProvider({ id: 12, api_key_configured: true });
    let storedIqConfig = makeIqConfig({
      providerId: 12,
      enabled: true,
      caseUuids: ["c-1"],
      dailyMaxRuns: 24,
      quietHoursStart: "23:00",
      quietHoursEnd: "07:00",
      reasoningEffort: "medium",
      clientSimulationMode: "standard",
      updatedAt: 1,
    });
    vi.mocked(providerIqConfigGet).mockImplementation(async (providerId) =>
      providerId === 12 ? { ...storedIqConfig } : makeIqConfig({ providerId })
    );
    vi.mocked(providerIqConfigSet).mockImplementation(async (input) => {
      storedIqConfig = {
        ...input,
        fingerprintMinConfidence:
          input.fingerprintMinConfidence ?? storedIqConfig.fingerprintMinConfidence,
        updatedAt: storedIqConfig.updatedAt + 1,
      };
      return { ...storedIqConfig };
    });
    vi.mocked(iqTestCasesList).mockResolvedValue([
      makeIqCase({ caseUuid: "c-1", name: "糖果逻辑" }),
    ]);
    vi.mocked(providerUpsert).mockResolvedValue(provider);

    const onOpenChange = vi.fn();
    render(
      <ProviderEditorDialog
        mode="edit"
        open
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={onOpenChange}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "定时测试与智商");
    const scheduledTab = dialog.getByRole("tab", { name: "定时测试与智商" });
    const iqSwitch = await dialog.findByRole("switch", { name: "启用定时智商测试" });

    // Edit valid new fields first
    fireEvent.click(dialog.getByRole("radio", { name: "模拟真实 CLI" }));
    fireEvent.change(dialog.getByLabelText("智商测试思考档位"), { target: { value: "xhigh" } });
    fireEvent.change(dialog.getByLabelText("每日自动测试上限"), { target: { value: "0" } });
    fireEvent.click(dialog.getByRole("button", { name: "清空夜间静音时段" }));
    expect(dialog.getByLabelText("静音时段开始时间")).toHaveValue("");
    expect(dialog.getByLabelText("静音时段结束时间")).toHaveValue("");
    expect(scheduledTab).not.toHaveAccessibleDescription("存在校验错误");

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(providerIqConfigSet).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: 12,
          enabled: true,
          dailyMaxRuns: 0,
          quietHoursStart: null,
          quietHoursEnd: null,
          reasoningEffort: "xhigh",
          clientSimulationMode: "match_cli",
        })
      )
    );

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "保存" })).toBeEnabled()
    );

    // Re-open with invalid single-sided quiet hours & out-of-range daily max runs
    vi.mocked(providerIqConfigSet).mockClear();
    fireEvent.change(dialog.getByLabelText("每日自动测试上限"), { target: { value: "289" } });
    expect(dialog.getByText(/每日自动上限必须为 0–288 次/)).toBeInTheDocument();
    expect(scheduledTab).toHaveAccessibleDescription("存在校验错误");

    fireEvent.change(dialog.getByLabelText("每日自动测试上限"), { target: { value: "12" } });
    fireEvent.change(dialog.getByLabelText("静音时段开始时间"), { target: { value: "22:30" } });
    expect(
      dialog.getByText("夜间静音时段需同时填写开始与结束时间，或全部留空")
    ).toBeInTheDocument();
    expect(scheduledTab).toHaveAccessibleDescription("存在校验错误");

    fireEvent.change(dialog.getByLabelText("静音时段结束时间"), { target: { value: "24:00" } });
    expect(
      dialog.getByText("夜间静音时段格式须为 24 小时制 HH:MM（如 23:00）")
    ).toBeInTheDocument();
    expect(scheduledTab).toHaveAccessibleDescription("存在校验错误");

    // Enter invalid daily cap again and turn the switch OFF -> must roll back to valid baseline
    fireEvent.change(dialog.getByLabelText("每日自动测试上限"), { target: { value: "500" } });
    fireEvent.click(iqSwitch);
    expect(scheduledTab).not.toHaveAccessibleDescription("存在校验错误");

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(providerIqConfigSet).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: 12,
          enabled: false,
          dailyMaxRuns: 0,
          quietHoursStart: null,
          quietHoursEnd: null,
          reasoningEffort: "xhigh",
          clientSimulationMode: "match_cli",
        })
      )
    );
  });

  it("expands fingerprint target config when selected and rolls back invalid hidden confidence", async () => {
    const provider = makeProvider({ id: 22, api_key_configured: true });
    vi.mocked(providerIqConfigGet).mockResolvedValue(
      makeIqConfig({
        providerId: 22,
        enabled: true,
        caseUuids: ["c-text"],
        fingerprintExpectedTarget: null,
        fingerprintMinConfidence: 88,
        updatedAt: 1,
      })
    );
    vi.mocked(iqTestCasesList).mockResolvedValue([
      makeIqCase({ caseUuid: "c-text", name: "糖果逻辑", caseKind: "text", evalMode: "exact" }),
      makeIqCase({
        caseUuid: "builtin-model-fingerprint",
        name: "模型指纹验真（3 采样）",
        caseKind: "fingerprint",
        evalMode: "fingerprint",
      }),
    ]);
    vi.mocked(iqFingerprintBankStatusGet).mockResolvedValue({
      ready: true,
      modelCount: 2,
      builtAt: "2026-04-12",
      sha256: "abcdef0123456789abcdef0123456789",
      models: [
        {
          id: "claude-sonnet-4",
          displayName: "Claude Sonnet 4",
          family: "claude",
          familyName: "Claude",
        },
        {
          id: "gpt-4o",
          displayName: "GPT-4o",
          family: "openai",
          familyName: "OpenAI",
        },
      ],
    });
    vi.mocked(iqFingerprintBankSync).mockResolvedValue({
      ready: true,
      modelCount: 2,
      builtAt: "2026-04-12",
      sha256: "abcdef0123456789abcdef0123456789",
      models: [],
    });
    vi.mocked(providerUpsert).mockResolvedValue(provider);

    const onOpenChange = vi.fn();
    render(
      <ProviderEditorDialog
        mode="edit"
        open
        provider={provider}
        onSaved={vi.fn()}
        onOpenChange={onOpenChange}
      />
    );

    const dialogElement = screen.getByRole("dialog");
    const dialog = within(dialogElement);
    openSection(dialogElement, "定时测试与智商");

    const scheduledTab = dialog.getByRole("tab", { name: "定时测试与智商" });
    const fpCheckbox = await dialog.findByRole("checkbox", { name: "模型指纹验真（3 采样）" });
    expect(dialog.queryByTestId("fingerprint-target-section")).not.toBeInTheDocument();

    // Checking fingerprint case expands target section with grouped bank options
    fireEvent.click(fpCheckbox);
    const targetSection = await dialog.findByTestId("fingerprint-target-section");
    const presetSelect = within(targetSection).getByLabelText("预期底层家族或模型预设");
    await within(presetSelect).findByRole("option", { name: "家族 · Claude" });
    expect(
      within(presetSelect).getByRole("option", { name: "Claude Sonnet 4 (claude-sonnet-4)" })
    ).toBeInTheDocument();

    fireEvent.change(presetSelect, { target: { value: "family:claude" } });
    expect(within(targetSection).getByLabelText("预期底层家族或模型")).toHaveValue("family:claude");

    // Confidence validation 50..=99
    const confidenceInput = within(targetSection).getByLabelText("指纹最低置信度门槛");
    fireEvent.change(confidenceInput, { target: { value: "49" } });
    expect(within(targetSection).getByText("最低置信度门槛必须为 50–99 的整数。")).toBeInTheDocument();
    expect(scheduledTab).toHaveAccessibleDescription("存在校验错误");

    fireEvent.change(confidenceInput, { target: { value: "100" } });
    expect(scheduledTab).toHaveAccessibleDescription("存在校验错误");

    // Unchecking fingerprint case hides section, clears blocking error, and rolls back confidence to baseline (88)
    fireEvent.click(fpCheckbox);
    expect(dialog.queryByTestId("fingerprint-target-section")).not.toBeInTheDocument();
    expect(scheduledTab).not.toHaveAccessibleDescription("存在校验错误");

    fireEvent.click(dialog.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(providerIqConfigSet).toHaveBeenCalledTimes(1));
    expect(providerIqConfigSet).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 22,
        enabled: true,
        caseUuids: ["c-text"],
        fingerprintExpectedTarget: "family:claude",
        fingerprintMinConfidence: 88,
      })
    );
  });
});
