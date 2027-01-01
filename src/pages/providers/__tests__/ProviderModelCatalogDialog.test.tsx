import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  providerModelCapabilitiesUpdate,
  providerModelManualDelete,
  providerModelManualUpsert,
  providerModelsGet,
  providerModelsRefresh,
  type ProviderModel,
  type ProviderModelCatalog,
} from "../../../services/providers/providerModels";
import type { ProviderSummary } from "../../../services/providers/providers";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { ProviderModelCatalogDialog } from "../ProviderModelCatalogDialog";

vi.mock("sonner", () => ({ toast: vi.fn() }));

vi.mock("../../../services/providers/providerModels", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providerModels")>(
    "../../../services/providers/providerModels"
  );
  return {
    ...actual,
    providerModelsGet: vi.fn(),
    providerModelsRefresh: vi.fn(),
    providerModelManualUpsert: vi.fn(),
    providerModelManualDelete: vi.fn(),
    providerModelCapabilitiesUpdate: vi.fn(),
  };
});

const PROVIDER_UUID = "11111111-1111-4111-8111-111111111111";
const MODEL_UUID = "22222222-2222-4222-8222-222222222222";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function makeProvider(partial: Partial<ProviderSummary> = {}): ProviderSummary {
  return {
    id: 7,
    provider_uuid: partial.provider_uuid ?? PROVIDER_UUID,
    cli_key: "codex",
    name: "Grok Provider",
    base_urls: ["https://example.com/v1"],
    base_url_mode: "order",
    claude_models: {},
    model_mapping: { default_model: null, exact: {} },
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
    custom_headers: [],
    proxy_mode: "follow_default",
    proxy_preset_uuid: null,
    upstream_http_protocol: "auto",
    upstream_request_compression: "none",
    availability_probe_interval_minutes: 10,
    api_key_configured: true,
    newapi_account_user_id: null,
    newapi_account_access_token_configured: false,
    stream_idle_timeout_seconds: null,
    extension_values: [],
    upstream_retry_policy_override: null,
    ...partial,
    model_routing_policy_override: partial.model_routing_policy_override ?? null,
    oauth_min_remaining_percent: null,
    oauth_use_credits: false,
  };
}

function makeCatalog(overrides: Partial<ProviderModelCatalog> = {}): ProviderModelCatalog {
  return {
    providerId: 7,
    providerUuid: PROVIDER_UUID,
    protocol: "openai_compatible",
    stale: false,
    lastAttemptAt: 100,
    lastSuccessAt: 100,
    lastErrorCode: null,
    models: [makeModel()],
    ...overrides,
  };
}

function makeModel(overrides: Partial<ProviderModel> = {}): ProviderModel {
  return {
    modelUuid: MODEL_UUID,
    providerId: 7,
    remoteModelId: "same-model",
    source: "discovered",
    stale: false,
    lastSeenAt: 100,
    createdAt: 90,
    updatedAt: 100,
    capabilitiesConfigured: true,
    supportedReasoningEfforts: ["low", "medium", "high"],
    defaultReasoningEffort: "medium",
    contextWindow: 128_000,
    ...overrides,
  };
}

function renderDialog(provider = makeProvider()) {
  const client = createTestQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ProviderModelCatalogDialog open provider={provider} onOpenChange={vi.fn()} />
    </QueryClientProvider>
  );
}

describe("pages/providers/ProviderModelCatalogDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(providerModelsGet).mockResolvedValue(makeCatalog());
    vi.mocked(providerModelsRefresh).mockRejectedValue(new Error("unused"));
    vi.mocked(providerModelManualUpsert).mockRejectedValue(new Error("unused"));
    vi.mocked(providerModelManualDelete).mockRejectedValue(new Error("unused"));
    vi.mocked(providerModelCapabilitiesUpdate).mockRejectedValue(new Error("unused"));
  });

  it("shows stale discovery state and keeps manual models usable", async () => {
    vi.mocked(providerModelsGet).mockResolvedValueOnce(
      makeCatalog({
        stale: true,
        lastErrorCode: "timeout",
        models: [
          makeModel({
            remoteModelId: "manual-model",
            source: "manual",
            stale: true,
            lastSeenAt: null,
          }),
        ],
      })
    );

    renderDialog();

    expect(await screen.findByText("manual-model")).toBeInTheDocument();
    expect(screen.getByText("手工")).toBeInTheDocument();
    expect(screen.getByText("已过期")).toBeInTheDocument();
    expect(screen.getByText(/模型接口请求超时/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "删除手工模型 manual-model" })).toBeEnabled();
  });

  it("can configure an unconfigured model with no reasoning", async () => {
    const unconfiguredModel = makeModel({
      capabilitiesConfigured: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      contextWindow: null,
    });
    vi.mocked(providerModelsGet).mockResolvedValueOnce(
      makeCatalog({ models: [unconfiguredModel] })
    );
    vi.mocked(providerModelCapabilitiesUpdate).mockResolvedValueOnce(
      makeCatalog({
        models: [
          makeModel({
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            contextWindow: null,
          }),
        ],
      })
    );

    renderDialog();

    expect(await screen.findByText("能力未配置")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "配置模型能力 same-model" }));

    const capabilityDialog = screen
      .getByRole("heading", { name: "配置模型能力" })
      .closest('[role="dialog"]') as HTMLElement | null;
    if (!capabilityDialog) throw new Error("模型能力对话框不存在");
    expect(
      within(capabilityDialog).getByRole("switch", { name: "启用推理强度" })
    ).not.toBeChecked();
    expect(within(capabilityDialog).getByRole("spinbutton", { name: "上下文窗口" })).toHaveValue(
      null
    );
    fireEvent.click(within(capabilityDialog).getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(providerModelCapabilitiesUpdate).toHaveBeenCalledWith(7, PROVIDER_UUID, MODEL_UUID, {
        supportedReasoningEfforts: [],
        defaultReasoningEffort: null,
        contextWindow: null,
      })
    );
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("模型能力已保存"));
  });

  it("saves reasoning efforts and context", async () => {
    vi.mocked(providerModelCapabilitiesUpdate).mockResolvedValueOnce(
      makeCatalog({
        models: [
          makeModel({
            supportedReasoningEfforts: ["low", "medium", "high", "max"],
            defaultReasoningEffort: "max",
            contextWindow: 1_000_000,
          }),
        ],
      })
    );

    renderDialog();

    expect(await screen.findByText("same-model")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "配置模型能力 same-model" }));
    const capabilityDialog = screen
      .getByRole("heading", { name: "配置模型能力" })
      .closest('[role="dialog"]') as HTMLElement | null;
    if (!capabilityDialog) throw new Error("模型能力对话框不存在");
    expect(within(capabilityDialog).getByRole("switch", { name: "启用推理强度" })).toBeChecked();
    fireEvent.click(within(capabilityDialog).getByRole("checkbox", { name: "max" }));
    fireEvent.change(within(capabilityDialog).getByRole("combobox", { name: "默认推理强度" }), {
      target: { value: "max" },
    });
    fireEvent.change(within(capabilityDialog).getByRole("spinbutton", { name: "上下文窗口" }), {
      target: { value: "1000000" },
    });
    fireEvent.click(within(capabilityDialog).getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(providerModelCapabilitiesUpdate).toHaveBeenCalledWith(7, PROVIDER_UUID, MODEL_UUID, {
        supportedReasoningEfforts: ["low", "medium", "high", "max"],
        defaultReasoningEffort: "max",
        contextWindow: 1_000_000,
      })
    );
    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith("模型能力已保存")
    );
  });

  it("disables every write entry while a catalog refresh is pending", async () => {
    const refresh = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsGet).mockResolvedValueOnce(
      makeCatalog({
        models: [
          makeModel({
            remoteModelId: "manual-model",
            source: "manual",
            lastSeenAt: null,
          }),
        ],
      })
    );
    vi.mocked(providerModelsRefresh).mockReturnValueOnce(refresh.promise);

    renderDialog();

    expect(await screen.findByText("manual-model")).toBeInTheDocument();
    const manualInput = screen.getByRole("textbox", { name: "手工输入远端模型 ID" });
    fireEvent.change(manualInput, { target: { value: "another-model" } });
    fireEvent.click(screen.getByRole("button", { name: "刷新模型" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "获取中…" })).toBeDisabled());
    expect(manualInput).toBeDisabled();
    expect(screen.getByRole("button", { name: "添加" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "配置模型能力 manual-model" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "删除手工模型 manual-model" })).toBeDisabled();

    refresh.resolve(makeCatalog());
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新模型" })).toBeEnabled());
  });

});
