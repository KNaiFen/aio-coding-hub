import type { ReactElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ProviderEditorDialog,
  type ProviderEditorDialogProps,
  type ProviderEditorRouteMode,
} from "../ProviderEditorDialog";
import {
  providerModelRoutingPolicyGet,
  providerModelRoutingPolicySave,
  routingProviderCandidatesList,
  type ProviderModelRoutingPolicyView,
  type RoutingProviderCandidate,
} from "../../../services/providers/sortModes";
import { providerModelsGet } from "../../../services/providers/providerModels";
import {
  iqGlobalSettingsGet,
  iqTestCasesList,
  providerIqConfigGet,
  providerIqConfigSet,
} from "../../../services/providers/iqTest";
import {
  providerUpsert,
  type ProviderSummary,
} from "../../../services/providers/providers";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { providerRoutingPolicyQueryKey } from "../../../query/sortModes";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../services/providers/sortModes", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/sortModes")>(
    "../../../services/providers/sortModes"
  );
  return {
    ...actual,
    providerModelRoutingPolicyGet: vi.fn(),
    providerModelRoutingPolicySave: vi.fn(),
    routingProviderCandidatesList: vi.fn(),
  };
});
vi.mock("../../../services/providers/providerModels", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providerModels")>(
    "../../../services/providers/providerModels"
  );
  return { ...actual, providerModelsGet: vi.fn() };
});
vi.mock("../../../services/providers/providers", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providers")>(
    "../../../services/providers/providers"
  );
  return {
    ...actual,
    providerUpsert: vi.fn(),
    providerOAuthGetCachedLimits: vi.fn().mockResolvedValue(null),
  };
});
vi.mock("../../../services/providers/iqTest", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/iqTest")>(
    "../../../services/providers/iqTest"
  );
  return {
    ...actual,
    providerIqConfigGet: vi.fn(),
    providerIqConfigSet: vi.fn(),
    iqTestCasesList: vi.fn(),
    iqGlobalSettingsGet: vi.fn(),
  };
});

const SOURCE_UUID = "11111111-1111-4111-8111-111111111111";
const TARGET_UUID = "22222222-2222-4222-8222-222222222222";
const MISSING_UUID = "33333333-3333-4333-8333-333333333333";
const MODE_ONE: ProviderEditorRouteMode = {
  modeId: 11,
  modeUuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "工作日",
};
const MODE_TWO: ProviderEditorRouteMode = {
  modeId: 12,
  modeUuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  name: "备用",
};
const REVISION = "a".repeat(64);

function provider(partial: Partial<ProviderSummary> = {}): ProviderSummary {
  return {
    id: 1,
    provider_uuid: SOURCE_UUID,
    cli_key: "grok",
    name: "Source",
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
    model_routing_policy_override: null,
    oauth_min_remaining_percent: null,
    oauth_use_credits: false,
    ...partial,
  };
}

function policyView(
  input: {
    mode?: ProviderEditorRouteMode | null;
    memberPresent?: boolean;
    memberEnabled?: boolean;
    sourceModel?: string;
    ordinaryRevision?: string;
    crossTarget?: string | null;
    crossSourceModel?: string;
    crossRevision?: string;
  } = {}
): ProviderModelRoutingPolicyView {
  const mode = input.mode === undefined ? MODE_ONE : input.mode;
  const memberPresent = mode != null && (input.memberPresent ?? true);
  return {
    provider_id: 1,
    provider_uuid: SOURCE_UUID,
    cli_key: "grok",
    provider_override_enabled: true,
    ordinary_policy: {
      enabled: true,
      rules: [
        {
          source_model: input.sourceModel ?? "grok-source",
          source_reasoning_effort: null,
          target_model: "grok-target",
          reasoning_effort: null,
        },
      ],
    },
    ordinary_policy_revision: input.ordinaryRevision ?? REVISION,
    selected_mode:
      mode == null
        ? null
        : { mode_id: mode.modeId, mode_uuid: mode.modeUuid, name: mode.name },
    cross_policy:
      memberPresent && input.crossTarget
        ? {
            enabled: true,
            rules: [
              {
                source_model: input.crossSourceModel ?? "cross-source",
                source_reasoning_effort: "high",
                target_provider_uuid: input.crossTarget,
                target_model: null,
                target_reasoning_effort: null,
              },
            ],
          }
        : null,
    cross_policy_revision: memberPresent ? (input.crossRevision ?? "b".repeat(64)) : null,
    source_member_enabled: memberPresent && (input.memberEnabled ?? true),
    source_member_present: memberPresent,
  };
}

function candidates(): RoutingProviderCandidate[] {
  return [
    {
      provider_id: 1,
      provider_uuid: SOURCE_UUID,
      cli_key: "grok",
      name: "Source",
      enabled: true,
      source_provider_id: null,
      bridge_type: null,
      model_catalog_supported: false,
    },
    {
      provider_id: 2,
      provider_uuid: TARGET_UUID,
      cli_key: "grok",
      name: "Target",
      enabled: true,
      source_provider_id: null,
      bridge_type: null,
      model_catalog_supported: true,
    },
  ];
}

function renderDialog(ui: ReactElement) {
  const client = createTestQueryClient();
  const view = render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return {
    ...view,
    client,
    rerender: (nextUi: ReactElement) =>
      view.rerender(<QueryClientProvider client={client}>{nextUi}</QueryClientProvider>),
  };
}

function editor(
  overrides: Partial<Extract<ProviderEditorDialogProps, { mode: "edit" }>> = {}
) {
  return (
    <ProviderEditorDialog
      mode="edit"
      open={true}
      provider={provider()}
      routeMode={MODE_ONE}
      routeModes={[MODE_ONE, MODE_TWO]}
      onRouteModeChange={vi.fn()}
      onSaved={vi.fn()}
      onOpenChange={vi.fn()}
      {...overrides}
    />
  );
}

function openRoutingSection() {
  fireEvent.click(screen.getByRole("tab", { name: "路由与重试" }));
}

describe("pages/providers/ProviderRoutingEditor", () => {
  beforeEach(() => {
    vi.mocked(toast).mockReset();
    vi.mocked(providerIqConfigGet).mockReset().mockImplementation(async (providerId) => ({
      providerId,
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
      updatedAt: 0,
    }));
    vi.mocked(providerIqConfigSet).mockReset();
    vi.mocked(iqTestCasesList).mockReset().mockResolvedValue([]);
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
    vi.mocked(providerModelRoutingPolicyGet).mockReset();
    vi.mocked(providerModelRoutingPolicyGet).mockImplementation(async (input) =>
      policyView({
        mode:
          input.mode_id == null
            ? null
            : input.mode_id === MODE_TWO.modeId
              ? MODE_TWO
              : MODE_ONE,
      })
    );
    vi.mocked(providerModelRoutingPolicySave).mockReset();
    vi.mocked(providerModelRoutingPolicySave).mockImplementation(async (input) => ({
      ...policyView({
        mode:
          input.mode_id == null
            ? null
            : input.mode_id === MODE_TWO.modeId
              ? MODE_TWO
              : MODE_ONE,
      }),
      provider_override_enabled: input.provider_override_enabled,
      ordinary_policy: input.ordinary_policy,
      cross_policy: input.cross_policy,
    }));
    vi.mocked(routingProviderCandidatesList).mockReset();
    vi.mocked(routingProviderCandidatesList).mockResolvedValue(candidates());
    vi.mocked(providerModelsGet).mockReset();
    vi.mocked(providerModelsGet).mockResolvedValue({
      providerId: 2,
      providerUuid: TARGET_UUID,
      protocol: "openai_compatible",
      stale: false,
      lastAttemptAt: 1,
      lastSuccessAt: 1,
      lastErrorCode: null,
      models: [
        {
          modelUuid: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          providerId: 2,
          remoteModelId: "target-catalog-model",
          source: "discovered",
          stale: false,
          lastSeenAt: 1,
          createdAt: 1,
          updatedAt: 1,
          capabilitiesConfigured: false,
          supportedReasoningEfforts: [],
          defaultReasoningEffort: null,
          contextWindow: null,
        },
      ],
    });
    vi.mocked(providerUpsert).mockReset();
    vi.mocked(providerUpsert).mockResolvedValue(provider());
  });

  it("uses strict source and target effort selects for ordinary rules", async () => {
    renderDialog(editor());
    openRoutingSection();

    const sourceEffort = await screen.findByLabelText("模型路由规则 1 来源思考强度");
    const targetEffort = screen.getByLabelText("模型路由规则 1 目标思考强度");
    const expected = ["", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

    expect(sourceEffort.tagName).toBe("SELECT");
    expect(targetEffort.tagName).toBe("SELECT");
    expect(screen.getByText("目标供应商：本供应商（Source）")).toBeInTheDocument();
    expect(
      within(sourceEffort)
        .getAllByRole("option")
        .map((option) => option.getAttribute("value"))
    ).toEqual(expected);
    expect(
      within(targetEffort)
        .getAllByRole("option")
        .map((option) => option.getAttribute("value"))
    ).toEqual(expected);
  });

  it("syncs a clean ordinary draft when another mode exposes a newer revision", async () => {
    vi.mocked(providerModelRoutingPolicyGet).mockImplementation(async (input) =>
      policyView({
        mode: input.mode_id === MODE_TWO.modeId ? MODE_TWO : MODE_ONE,
        sourceModel: input.mode_id === MODE_TWO.modeId ? "latest-source" : "grok-source",
        ordinaryRevision: input.mode_id === MODE_TWO.modeId ? "c".repeat(64) : REVISION,
      })
    );
    const view = renderDialog(editor());
    openRoutingSection();
    expect(await screen.findByDisplayValue("grok-source")).toBeInTheDocument();

    view.rerender(editor({ routeMode: MODE_TWO }));
    expect(await screen.findByDisplayValue("latest-source")).toBeInTheDocument();

    view.rerender(editor({ open: false, routeMode: MODE_TWO }));
    await waitFor(() =>
      expect(screen.queryByDisplayValue("latest-source")).not.toBeInTheDocument()
    );
    view.rerender(editor({ open: true, routeMode: MODE_TWO }));
    openRoutingSection();
    expect(await screen.findByDisplayValue("latest-source")).toBeInTheDocument();
  });

  it("keeps a dirty cross draft and its baseline revision across same-scope refetch", async () => {
    const firstRevision = "b".repeat(64);
    const secondRevision = "c".repeat(64);
    let serverView = policyView({
      crossTarget: TARGET_UUID,
      crossSourceModel: "server-r1",
      crossRevision: firstRevision,
    });
    vi.mocked(providerModelRoutingPolicyGet).mockImplementation(async () => serverView);
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const view = renderDialog(editor({ onSaved, onOpenChange }));
    openRoutingSection();

    const sourceInput = await screen.findByDisplayValue("server-r1");
    fireEvent.change(sourceInput, { target: { value: "local-draft" } });
    serverView = policyView({
      crossTarget: TARGET_UUID,
      crossSourceModel: "server-r2",
      crossRevision: secondRevision,
    });
    await act(async () => {
      await view.client.refetchQueries({
        queryKey: providerRoutingPolicyQueryKey({
          cliKey: "grok",
          providerId: 1,
          providerUuid: SOURCE_UUID,
          modeId: MODE_ONE.modeId,
          modeUuid: MODE_ONE.modeUuid,
        }),
        exact: true,
      });
    });

    expect(screen.getByDisplayValue("local-draft")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("server-r2")).not.toBeInTheDocument();

    vi.mocked(providerModelRoutingPolicySave).mockRejectedValueOnce(
      new Error("PROVIDER_ROUTING_CONCURRENT_UPDATE")
    );
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(providerModelRoutingPolicySave).toHaveBeenCalledOnce());
    expect(providerModelRoutingPolicySave).toHaveBeenCalledWith(
      expect.objectContaining({
        expected_cross_policy_revision: firstRevision,
        cross_policy: expect.objectContaining({
          rules: [expect.objectContaining({ source_model: "local-draft" })],
        }),
      })
    );
    expect(screen.getByDisplayValue("local-draft")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(toast).toHaveBeenCalledWith(
      "保存供应商模型路由失败：Error: PROVIDER_ROUTING_CONCURRENT_UPDATE"
    );
  });

  it("atomically adopts a clean cross policy and revision on same-scope refetch", async () => {
    const secondRevision = "c".repeat(64);
    let serverView = policyView({
      crossTarget: TARGET_UUID,
      crossSourceModel: "server-r1",
      crossRevision: "b".repeat(64),
    });
    vi.mocked(providerModelRoutingPolicyGet).mockImplementation(async () => serverView);
    const view = renderDialog(editor());
    openRoutingSection();
    expect(await screen.findByDisplayValue("server-r1")).toBeInTheDocument();

    serverView = policyView({
      crossTarget: TARGET_UUID,
      crossSourceModel: "server-r2",
      crossRevision: secondRevision,
    });
    await act(async () => {
      await view.client.refetchQueries({
        queryKey: providerRoutingPolicyQueryKey({
          cliKey: "grok",
          providerId: 1,
          providerUuid: SOURCE_UUID,
          modeId: MODE_ONE.modeId,
          modeUuid: MODE_ONE.modeUuid,
        }),
        exact: true,
      });
    });

    expect(await screen.findByDisplayValue("server-r2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(providerModelRoutingPolicySave).toHaveBeenCalledOnce());
    expect(providerModelRoutingPolicySave).toHaveBeenCalledWith(
      expect.objectContaining({
        expected_cross_policy_revision: secondRevision,
        cross_policy: expect.objectContaining({
          rules: [expect.objectContaining({ source_model: "server-r2" })],
        }),
      })
    );
  });

  it("adopts the cross baseline revision when the editor scope changes", async () => {
    const secondRevision = "d".repeat(64);
    vi.mocked(providerModelRoutingPolicyGet).mockImplementation(async (input) => {
      const secondMode = input.mode_id === MODE_TWO.modeId;
      return policyView({
        mode: secondMode ? MODE_TWO : MODE_ONE,
        crossTarget: TARGET_UUID,
        crossSourceModel: secondMode ? "mode-two-source" : "mode-one-source",
        crossRevision: secondMode ? secondRevision : "b".repeat(64),
      });
    });
    const view = renderDialog(editor());
    openRoutingSection();
    expect(await screen.findByDisplayValue("mode-one-source")).toBeInTheDocument();

    view.rerender(editor({ routeMode: MODE_TWO }));
    expect(await screen.findByDisplayValue("mode-two-source")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(providerModelRoutingPolicySave).toHaveBeenCalledOnce());
    expect(providerModelRoutingPolicySave).toHaveBeenCalledWith(
      expect.objectContaining({
        mode_id: MODE_TWO.modeId,
        mode_uuid: MODE_TWO.modeUuid,
        expected_cross_policy_revision: secondRevision,
      })
    );
  });

  it("disables cross rules for Default and a missing source member", async () => {
    const { rerender } = renderDialog(editor({ routeMode: null }));
    openRoutingSection();
    expect(await screen.findByText(/Default 不支持跨供应商目标/)).toBeInTheDocument();

    vi.mocked(providerModelRoutingPolicyGet).mockResolvedValueOnce(
      policyView({ mode: MODE_ONE, memberPresent: false })
    );
    rerender(editor({ routeMode: MODE_ONE }));
    expect(await screen.findByText(/当前供应商不在该方案中/)).toBeInTheDocument();
    expect(screen.getByLabelText("模型路由规则 1 来源思考强度")).toBeEnabled();
  });

  it("creates a cross rule with the first eligible target and offers catalog suggestions", async () => {
    renderDialog(editor());
    openRoutingSection();
    const addRule = await screen.findByRole("button", { name: "新增跨规则" });
    await waitFor(() => expect(addRule).toBeEnabled());
    fireEvent.click(addRule);

    const targetSelect = screen.getByLabelText("跨供应商模型路由规则 1 目标供应商");
    expect(targetSelect).toHaveValue(TARGET_UUID);
    await waitFor(() => expect(providerModelsGet).toHaveBeenCalledWith(2, TARGET_UUID));
    await waitFor(() =>
      expect(
        document.querySelector('datalist option[value="target-catalog-model"]')
      ).not.toBeNull()
    );
    fireEvent.click(
      screen.getByRole("button", { name: "删除跨供应商模型路由规则 1" })
    );
    expect(
      screen.queryByRole("group", { name: "跨供应商模型路由规则 1" })
    ).not.toBeInTheDocument();
  });

  it("keeps an invalid stored target visible without rewriting it", async () => {
    vi.mocked(providerModelRoutingPolicyGet).mockResolvedValue(
      policyView({ crossTarget: MISSING_UUID })
    );
    renderDialog(editor());
    openRoutingSection();

    const targetSelect = await screen.findByLabelText(
      "跨供应商模型路由规则 1 目标供应商"
    );
    expect(targetSelect).toHaveValue(MISSING_UUID);
    expect(screen.getByText(/该目标已失效/)).toBeInTheDocument();
  });

  it("saves provider fields before the revision-guarded combined routing policy", async () => {
    renderDialog(editor());
    openRoutingSection();
    const sourceInput = await screen.findByDisplayValue("grok-source");
    fireEvent.change(sourceInput, { target: { value: "changed-source" } });
    const save = screen.getByRole("button", { name: "保存" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    await waitFor(() => expect(providerModelRoutingPolicySave).toHaveBeenCalledOnce());
    expect(vi.mocked(providerUpsert).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(providerModelRoutingPolicySave).mock.invocationCallOrder[0]
    );
    expect(providerModelRoutingPolicySave).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_id: 1,
        provider_uuid: SOURCE_UUID,
        mode_id: MODE_ONE.modeId,
        mode_uuid: MODE_ONE.modeUuid,
        expected_ordinary_policy_revision: REVISION,
        expected_cross_policy_revision: "b".repeat(64),
        ordinary_policy: expect.objectContaining({
          rules: [expect.objectContaining({ source_model: "changed-source" })],
        }),
      })
    );
    expect(providerUpsert).toHaveBeenCalledWith(
      expect.not.objectContaining({ modelRoutingPolicyOverride: expect.anything() })
    );
  });

  it.each<[string, ProviderModelRoutingPolicyView]>([
    ["disabled null", policyView({ memberEnabled: false })],
    ["disabled empty", { ...policyView({ memberEnabled: false }), cross_policy: { enabled: false, rules: [] } }],
    ["disabled rules", policyView({ memberEnabled: false, crossTarget: TARGET_UUID })],
    ["enabled null", policyView()],
    ["Default", policyView({ mode: null })],
    ["non-member", policyView({ memberPresent: false })],
  ])("preserves the original cross policy on ordinary save: %s", async (_name, serverView) => {
    vi.mocked(providerModelRoutingPolicyGet).mockResolvedValue(serverView);
    vi.mocked(providerModelRoutingPolicySave).mockImplementation(async (input) => {
      expect(input.cross_policy).toEqual(serverView.cross_policy);
      return { ...serverView, ordinary_policy: input.ordinary_policy };
    });
    const onSaved = vi.fn();
    renderDialog(editor({ routeMode: serverView.selected_mode ? MODE_ONE : null, onSaved }));
    openRoutingSection();
    fireEvent.change(await screen.findByDisplayValue("grok-source"), {
      target: { value: "ordinary-edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(providerModelRoutingPolicySave).toHaveBeenCalledWith(
      expect.objectContaining({
        cross_policy: serverView.cross_policy,
        expected_cross_policy_revision: serverView.cross_policy_revision,
      })
    );
  });

  it("keeps a dirty cross draft when its source member becomes disabled", async () => {
    let serverView = policyView({ crossTarget: TARGET_UUID });
    vi.mocked(providerModelRoutingPolicyGet).mockImplementation(async () => serverView);
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const view = renderDialog(editor({ onSaved, onOpenChange }));
    openRoutingSection();
    const queryKey = providerRoutingPolicyQueryKey({
      cliKey: "grok",
      providerId: 1,
      providerUuid: SOURCE_UUID,
      modeId: MODE_ONE.modeId,
      modeUuid: MODE_ONE.modeUuid,
    });
    fireEvent.change(await screen.findByDisplayValue("cross-source"), {
      target: { value: "local-draft" },
    });
    serverView = { ...serverView, source_member_enabled: false };
    await act(async () => {
      await view.client.refetchQueries({ queryKey, exact: true });
    });
    expect(await screen.findByText(/当前供应商在该方案中已禁用/)).toBeInTheDocument();
    vi.mocked(providerModelRoutingPolicySave).mockRejectedValueOnce(
      new Error("SEC_INVALID_INPUT: disabled source member cannot change cross-provider routing policy")
    );
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(providerModelRoutingPolicySave).toHaveBeenCalledOnce());
    expect(providerModelRoutingPolicySave).toHaveBeenCalledWith(expect.objectContaining({
      expected_cross_policy_revision: serverView.cross_policy_revision,
      cross_policy: expect.objectContaining({
        rules: [expect.objectContaining({ source_model: "local-draft" })],
      }),
    }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(
      "保存供应商模型路由失败：Error: SEC_INVALID_INPUT: disabled source member cannot change cross-provider routing policy"
    ));
    await waitFor(() => expect(screen.getByRole("button", { name: "保存" })).toBeEnabled());
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(toast).not.toHaveBeenCalledWith("Provider 已更新");
    expect(screen.getByText(/当前供应商在该方案中已禁用/)).toBeInTheDocument();

    serverView = { ...serverView, source_member_enabled: true };
    await act(async () => {
      await view.client.refetchQueries({ queryKey, exact: true });
    });
    expect(await screen.findByDisplayValue("local-draft")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("cross-source")).not.toBeInTheDocument();
  });

  it("keeps ordinary edits across a mode change and confirms dirty cross drafts", async () => {
    vi.mocked(providerModelRoutingPolicyGet).mockImplementation(async (input) =>
      policyView({
        mode: input.mode_id === MODE_TWO.modeId ? MODE_TWO : MODE_ONE,
        sourceModel: input.mode_id === MODE_TWO.modeId ? "new-server-source" : "grok-source",
        ordinaryRevision: input.mode_id === MODE_TWO.modeId ? "c".repeat(64) : REVISION,
      })
    );
    const onRouteModeChange = vi.fn();
    const view = renderDialog(editor({ onRouteModeChange }));
    openRoutingSection();
    const ordinaryInput = await screen.findByDisplayValue("grok-source");
    fireEvent.change(ordinaryInput, { target: { value: "ordinary-draft" } });
    const addRule = screen.getByRole("button", { name: "新增跨规则" });
    await waitFor(() => expect(addRule).toBeEnabled());
    fireEvent.click(addRule);

    fireEvent.change(screen.getByLabelText("跨供应商模型路由方案"), {
      target: { value: String(MODE_TWO.modeId) },
    });
    const firstPrompt = screen.getByRole("dialog", { name: "保存跨供应商规则草稿？" });
    expect(firstPrompt).toBeInTheDocument();
    fireEvent.click(within(firstPrompt).getByRole("button", { name: "取消" }));
    expect(onRouteModeChange).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("ordinary-draft")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("跨供应商模型路由方案"), {
      target: { value: String(MODE_TWO.modeId) },
    });
    const discardPrompt = screen.getByRole("dialog", { name: "保存跨供应商规则草稿？" });
    fireEvent.click(within(discardPrompt).getByRole("button", { name: "放弃草稿" }));
    expect(onRouteModeChange).toHaveBeenCalledWith(MODE_TWO.modeId);

    view.rerender(editor({ routeMode: MODE_TWO, onRouteModeChange }));
    expect(await screen.findByDisplayValue("ordinary-draft")).toBeInTheDocument();
  });

  it("saves a dirty cross draft before switching modes", async () => {
    const onRouteModeChange = vi.fn();
    renderDialog(editor({ onRouteModeChange }));
    openRoutingSection();
    const addRule = await screen.findByRole("button", { name: "新增跨规则" });
    await waitFor(() => expect(addRule).toBeEnabled());
    fireEvent.click(addRule);

    fireEvent.change(screen.getByLabelText("跨供应商模型路由方案"), {
      target: { value: String(MODE_TWO.modeId) },
    });
    const prompt = screen.getByRole("dialog", { name: "保存跨供应商规则草稿？" });
    fireEvent.click(within(prompt).getByRole("button", { name: "保存并切换" }));

    await waitFor(() => expect(providerModelRoutingPolicySave).toHaveBeenCalledOnce());
    expect(providerModelRoutingPolicySave).toHaveBeenCalledWith(
      expect.objectContaining({
        mode_id: MODE_ONE.modeId,
        mode_uuid: MODE_ONE.modeUuid,
        cross_policy: expect.objectContaining({
          rules: [expect.objectContaining({ target_provider_uuid: TARGET_UUID })],
        }),
      })
    );
    expect(onRouteModeChange).toHaveBeenCalledWith(MODE_TWO.modeId);
  });
});
