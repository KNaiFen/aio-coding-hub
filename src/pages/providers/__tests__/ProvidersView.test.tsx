import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { toast } from "sonner";
import { ProvidersView } from "../ProvidersView";
import { useProvidersViewDataModel } from "../hooks/useProvidersViewDataModel";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { createDeferred } from "../../../test/utils/deferred";
import { logToConsole } from "../../../services/consoleLog";
import {
  providerDuplicate,
  type CliKey,
  type ProviderSummary,
} from "../../../services/providers/providers";
import {
  useGatewayCircuitResetCliMutation,
  useGatewayCircuitResetProviderMutation,
  useGatewayCircuitStatusQuery,
  useGatewaySessionsListQuery,
} from "../../../query/gateway";
import { useProxyConfigQuery } from "../../../query/proxyPresets";
import {
  useDefaultRouteProviderSetSessionReusePriorityMutation,
  useDefaultRouteProvidersQuery,
  useDefaultRouteProvidersSetOrderMutation,
  useProviderAvailabilityTimelinesQuery,
  useProviderDeleteMutation,
  useProviderSetEnabledMutation,
  useProviderTestAvailabilityMutation,
  useProvidersListQuery,
  useProvidersReorderMutation,
} from "../../../query/providers";
import {
  useActiveIqRunsQuery,
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useIqGlobalSettingsSetMutation,
  useIqTestCaseDeleteMutation,
  useIqTestCaseSetReferenceMutation,
  useIqTestCaseUpsertMutation,
  useIqTestCasesQuery,
  useProviderIqArtifactsQuery,
  useProviderIqArtifactSetProtectedMutation,
  useProviderIqConfigQuery,
  useProviderIqFingerprintRunMutation,
  useProviderIqFingerprintRunsQuery,
  useProviderIqFingerprintRunSetProtectedMutation,
  useProviderIqQuarantineClearMutation,
  useProviderIqRunDetailQuery,
  useProviderIqRunNowMutation,
  useProviderIqRunRetestMutation,
  useProviderIqRunSetProtectedMutation,
  useProviderIqRunsQuery,
  useProviderIqTimelinesQuery,
  useProviderIqUsageSummaryQuery,
} from "../../../query/iqTest";
import {
  useSortModeActiveListQuery,
  useSortModeActiveSetMutation,
  useSortModeCreateMutation,
  useSortModeDeleteMutation,
  useSortModeProviderSetEnabledMutation,
  useSortModeProvidersListQuery,
  useSortModeProvidersSetOrderMutation,
  useSortModeRenameMutation,
  useSortModesListQuery,
} from "../../../query/sortModes";

let dndContextDragHandlers: Array<((event: any) => void) | null> = [];
let sortableIsDragging = false;

vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children, onDragEnd }: any) => {
    dndContextDragHandlers.push(onDragEnd ?? null);
    return <div data-testid="dnd">{children}</div>;
  },
  PointerSensor: function PointerSensor() {},
  closestCenter: () => null,
  useSensor: () => null,
  useSensors: () => [],
}));

vi.mock("@dnd-kit/sortable", () => ({
  SortableContext: ({ children }: any) => <div data-testid="sortable">{children}</div>,
  arrayMove: (array: any[], from: number, to: number) => {
    const next = array.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
  },
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: () => {},
    transform: null,
    transition: undefined,
    isDragging: sortableIsDragging,
  }),
  verticalListSortingStrategy: {},
}));

vi.mock("@dnd-kit/utilities", () => ({
  CSS: { Transform: { toString: () => "" } },
}));

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../services/consoleLog", () => ({ logToConsole: vi.fn() }));
vi.mock("../../../services/providers/providers", async () => {
  const actual = await vi.importActual<typeof import("../../../services/providers/providers")>(
    "../../../services/providers/providers"
  );
  return {
    ...actual,
    providerOAuthGetCachedLimits: vi.fn().mockResolvedValue(null),
    providerDuplicate: vi.fn(),
    providersList: vi.fn().mockResolvedValue([]),
  };
});

vi.mock("../ProviderEditorDialog", () => ({
  ProviderEditorDialog: ({
    mode,
    cliKey,
    provider,
    initialValues,
    onSaved,
    onOpenChange,
    onModelFetchFailedAfterSave,
  }: any) => (
    <div
      data-testid="provider-editor"
      data-provider-id={provider?.id ?? ""}
      data-initial-name={initialValues?.name ?? ""}
      data-api-key={initialValues?.api_key ?? ""}
      data-auth-mode={initialValues?.auth_mode ?? ""}
    >
      {mode}
      <button type="button" onClick={() => onSaved?.(cliKey ?? provider?.cli_key)}>
        saved
      </button>
      <button type="button" onClick={() => onOpenChange?.(false)}>
        close-editor
      </button>
      <button
        type="button"
        onClick={() =>
          onModelFetchFailedAfterSave?.({
            id: 77,
            custom_headers: [],
            provider_uuid: "77777777-7777-4777-8777-777777777777",
            cli_key: cliKey ?? provider?.cli_key ?? "codex",
            name: "Saved Provider",
            api_key_configured: true,
          })
        }
      >
        model-fetch-failed
      </button>
    </div>
  ),
}));

vi.mock("../ProviderShareDialog", () => ({
  ProviderShareDialog: ({ open, provider }: any) =>
    open ? <div data-testid="provider-share-dialog">{provider?.name}</div> : null,
}));

vi.mock("../ProviderImportDialog", () => ({
  ProviderImportDialog: ({ open, onImported }: any) =>
    open ? (
      <button
        type="button"
        onClick={() =>
          onImported({ id: 99, cli_key: "codex", name: "Imported", enabled: false, custom_headers: [] })
        }
      >
        complete-provider-import
      </button>
    ) : null,
}));

vi.mock("../../../query/gateway", async () => {
  const actual =
    await vi.importActual<typeof import("../../../query/gateway")>("../../../query/gateway");
  return {
    ...actual,
    useGatewayCircuitStatusQuery: vi.fn(),
    useGatewayCircuitResetProviderMutation: vi.fn(),
    useGatewayCircuitResetCliMutation: vi.fn(),
    useGatewaySessionsListQuery: vi.fn(),
  };
});

vi.mock("../../../query/proxyPresets", async () => {
  const actual = await vi.importActual<typeof import("../../../query/proxyPresets")>(
    "../../../query/proxyPresets"
  );
  return {
    ...actual,
    useProxyConfigQuery: vi.fn(),
  };
});

vi.mock("../../../query/providers", async () => {
  const actual = await vi.importActual<typeof import("../../../query/providers")>(
    "../../../query/providers"
  );
  return {
    ...actual,
    useProvidersListQuery: vi.fn(),
    useDefaultRouteProvidersQuery: vi.fn(),
    useDefaultRouteProvidersSetOrderMutation: vi.fn(),
    useDefaultRouteProviderSetSessionReusePriorityMutation: vi.fn(),
    useProviderAvailabilityTimelinesQuery: vi.fn(),
    useProviderSetEnabledMutation: vi.fn(),
    useProviderDeleteMutation: vi.fn(),
    useProvidersReorderMutation: vi.fn(),
    useProviderTestAvailabilityMutation: vi.fn(),
  };
});

vi.mock("../../../query/sortModes", async () => {
  const actual = await vi.importActual<typeof import("../../../query/sortModes")>(
    "../../../query/sortModes"
  );
  return {
    ...actual,
    useSortModesListQuery: vi.fn(),
    useSortModeActiveListQuery: vi.fn(),
    useSortModeProvidersListQuery: vi.fn(),
    useSortModeCreateMutation: vi.fn(),
    useSortModeRenameMutation: vi.fn(),
    useSortModeDeleteMutation: vi.fn(),
    useSortModeActiveSetMutation: vi.fn(),
    useSortModeProvidersSetOrderMutation: vi.fn(),
    useSortModeProviderSetEnabledMutation: vi.fn(),
  };
});

vi.mock("../../../query/iqTest", () => ({
  useActiveIqRunsQuery: vi.fn(),
  useIqFingerprintBankStatusQuery: vi.fn(),
  useIqFingerprintBankSyncMutation: vi.fn(),
  useIqTestCasesQuery: vi.fn(),
  useIqGlobalSettingsQuery: vi.fn(),
  useIqGlobalSettingsSetMutation: vi.fn(),
  useIqTestCaseUpsertMutation: vi.fn(),
  useIqTestCaseDeleteMutation: vi.fn(),
  useIqTestCaseSetReferenceMutation: vi.fn(),
  useProviderIqConfigQuery: vi.fn(),
  useProviderIqFingerprintRunsQuery: vi.fn(),
  useProviderIqFingerprintRunMutation: vi.fn(),
  useProviderIqFingerprintRunSetProtectedMutation: vi.fn(),
  useProviderIqTimelinesQuery: vi.fn(),
  useProviderIqRunsQuery: vi.fn(),
  useProviderIqRunDetailQuery: vi.fn(),
  useProviderIqArtifactsQuery: vi.fn(),
  useProviderIqRunNowMutation: vi.fn(),
  useProviderIqRunRetestMutation: vi.fn(),
  useProviderIqRunSetProtectedMutation: vi.fn(),
  useProviderIqArtifactSetProtectedMutation: vi.fn(),
  useProviderIqUsageSummaryQuery: vi.fn(),
  useProviderIqQuarantineClearMutation: vi.fn(),
}));

function renderWithQuery(element: ReactElement) {
  const client = createTestQueryClient();
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

function queryWrapper() {
  const client = createTestQueryClient();
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function dragProviderPool(event: any) {
  dndContextDragHandlers[0]?.(event);
}

function renderAlphaProviders() {
  const provider: ProviderSummary = {
    id: 1,
    provider_uuid: "11111111-1111-4111-8111-111111111111",
    cli_key: "claude",
    name: "Alpha 1",
    tags: ["core"],
    enabled: true,
    base_urls: ["https://example.test"],
    base_url_mode: "order",
    priority: 0,
    cost_multiplier: 1,
    claude_models: {},
    model_mapping: { default_model: null, exact: {} },
    availability_test_model: null,
    availability_probe_enabled: false,
    availability_probe_interval_minutes: 10,
    limit_5h_usd: null,
    limit_daily_usd: null,
    daily_reset_mode: "fixed",
    daily_reset_time: "00:00:00",
    limit_weekly_usd: null,
    limit_monthly_usd: null,
    limit_total_usd: null,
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
    stream_idle_timeout_seconds: null,
    extension_values: [],
    upstream_retry_policy_override: null,
    model_routing_policy_override: null,
    oauth_min_remaining_percent: null,
    oauth_use_credits: false,
    api_key_configured: true,
    newapi_account_user_id: null,
    newapi_account_access_token_configured: false,
    custom_headers: [],
    proxy_mode: "follow_default",
    proxy_preset_uuid: null,
    upstream_http_protocol: "auto",
    upstream_request_compression: "none",
  };
  vi.mocked(useProvidersListQuery).mockReturnValue({
    data: [
      provider,
      {
        ...provider,
        id: 2,
        provider_uuid: "22222222-2222-4222-8222-222222222222",
        name: "Alpha 2",
        tags: ["other"],
      },
    ],
    isFetching: false,
  } as ReturnType<typeof useProvidersListQuery>);
  vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
    data: [{ provider_id: 1, session_reuse_priority: 0 }],
    isFetching: false,
  } as ReturnType<typeof useDefaultRouteProvidersQuery>);
  vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
    data: [],
    isFetching: false,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof useGatewayCircuitStatusQuery>);
  return renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);
}

beforeEach(() => {
  dndContextDragHandlers = [];
  vi.mocked(providerDuplicate).mockResolvedValue({
    id: 999,
    cli_key: "claude",
    name: "P1 副本",
    custom_headers: [],
  } as any);
  vi.mocked(useProviderTestAvailabilityMutation).mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({ ok: true, latency_ms: 100, status: 200, error: null }),
  } as any);
  vi.mocked(useProviderAvailabilityTimelinesQuery).mockReturnValue({
    data: [],
    isFetching: false,
  } as any);
  vi.mocked(useProviderIqTimelinesQuery).mockReturnValue({
    data: [],
    isFetching: false,
  } as any);
  vi.mocked(useProviderIqQuarantineClearMutation).mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as any);
  vi.mocked(useIqTestCasesQuery).mockReturnValue({
    data: [],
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
  vi.mocked(useIqGlobalSettingsSetMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as any);
  vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as any);
  vi.mocked(useIqTestCaseDeleteMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as any);
  vi.mocked(useIqTestCaseSetReferenceMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as any);
  vi.mocked(useProviderIqConfigQuery).mockReturnValue({
    data: {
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
    },
    isLoading: false,
    isError: false,
    error: null,
  } as any);
  vi.mocked(useActiveIqRunsQuery).mockReturnValue({
    data: [],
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
  } as any);
  vi.mocked(useProviderIqRunDetailQuery).mockReturnValue({
    data: null,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useProviderIqArtifactsQuery).mockReturnValue({
    data: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useProviderIqRunNowMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as any);
  vi.mocked(useProviderIqRunRetestMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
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
    data: null,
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
    data: null,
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
  vi.mocked(useGatewaySessionsListQuery).mockReturnValue({
    data: [],
    isFetching: false,
  } as any);
  vi.mocked(useProxyConfigQuery).mockReturnValue({
    data: {
      presets: [],
      routingDefaults: {
        defaultUpstreamProxyUuid: null,
        appSelfProxyMode: "direct",
        appSelfProxyPresetUuid: null,
      },
      migrationWarning: null,
      defaultBypassRules: [],
    },
    isLoading: false,
  } as any);
  vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
    data: [],
    isFetching: false,
  } as any);
  vi.mocked(useDefaultRouteProvidersSetOrderMutation).mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue([]),
  } as any);
  vi.mocked(useDefaultRouteProviderSetSessionReusePriorityMutation).mockReturnValue({
    mutateAsync: vi.fn(),
  } as any);
  vi.mocked(useSortModesListQuery).mockReturnValue({
    data: [],
    isLoading: false,
  } as any);
  vi.mocked(useSortModeActiveListQuery).mockReturnValue({
    data: [],
    isLoading: false,
  } as any);
  vi.mocked(useSortModeProvidersListQuery).mockReturnValue({
    data: null,
    isFetching: false,
  } as any);
  vi.mocked(useSortModeCreateMutation).mockReturnValue({
    mutateAsync: vi
      .fn()
      .mockResolvedValue({
        id: 10,
        mode_uuid: "11111111-1111-4111-8111-111111111111",
        name: "新模板",
        created_at: 1,
        updated_at: 1,
      }),
  } as any);
  vi.mocked(useSortModeRenameMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
  vi.mocked(useSortModeDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
  vi.mocked(useSortModeActiveSetMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
  vi.mocked(useSortModeProvidersSetOrderMutation).mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue([]),
  } as any);
  vi.mocked(useSortModeProviderSetEnabledMutation).mockReturnValue({
    mutateAsync: vi.fn(),
  } as any);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sortableIsDragging = false;
});

describe("pages/providers/ProvidersView", () => {
  it.each([
    { visible: true, search: "Alpha", tag: "core(1)" },
    { visible: false, search: "Alpha 2", tag: "other(1)" },
  ])(
    "locates the provider once and clears filters only when hidden (visible=$visible)",
    ({ visible, search, tag }) => {
      const { container } = renderAlphaProviders();
      const searchInput = screen.getByRole("textbox", { name: "搜索供应商名称" });
      const scrollIntoView = vi.fn();
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
        configurable: true,
        value: scrollIntoView,
      });

      try {
        fireEvent.change(searchInput, { target: { value: search } });
        fireEvent.click(screen.getByRole("button", { name: tag }));
        expect(Boolean(container.querySelector('[data-provider-id="1"]'))).toBe(visible);

        fireEvent.click(screen.getByRole("button", { name: "定位 Alpha 1 到供应商卡片" }));

        expect(searchInput).toHaveValue(visible ? search : "");
        expect(Boolean(container.querySelector('[data-provider-id="2"]'))).toBe(!visible);
        expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
        expect(scrollIntoView.mock.contexts[0]).toBe(container.querySelector('[data-provider-id="1"]'));

        fireEvent.change(searchInput, { target: { value: "Alpha 1" } });
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
      } finally {
        if (original) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original);
        else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      }
    }
  );

  it("opens the test panel before probing, cancels cleanly and forwards explicit or blank overrides", async () => {
    const mutateAsync = vi.fn().mockResolvedValue(null);
    vi.mocked(useProviderTestAvailabilityMutation).mockReturnValue({
      mutateAsync,
    } as unknown as ReturnType<typeof useProviderTestAvailabilityMutation>);
    const { container } = renderAlphaProviders();
    const card = within(container.querySelector<HTMLElement>('[data-provider-id="1"]')!);
    const test = card.getByRole("button", { name: "测试" });

    fireEvent.click(test);
    const dialog = () => within(screen.getByRole("dialog", { name: "Alpha 1 · 测试与智商" }));
    expect(mutateAsync).not.toHaveBeenCalled();
    fireEvent.change(dialog().getByLabelText("模型"), { target: { value: "discarded-model" } });
    fireEvent.click(dialog().getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();

    fireEvent.click(test);
    expect(dialog().getByLabelText("模型")).toHaveValue("");
    fireEvent.change(dialog().getByLabelText("模型"), { target: { value: " custom-model " } });
    fireEvent.change(dialog().getByLabelText("提示词"), { target: { value: " Say hello. " } });
    await act(async () => {
      fireEvent.click(dialog().getByRole("button", { name: "开始探测" }));
    });
    expect(mutateAsync).toHaveBeenNthCalledWith(1, {
      providerId: 1,
      model: "custom-model",
      prompt: "Say hello.",
    });

    fireEvent.click(dialog().getByRole("button", { name: "取消" }));
    fireEvent.click(test);
    await act(async () => {
      fireEvent.click(dialog().getByRole("button", { name: "开始探测" }));
    });
    expect(mutateAsync).toHaveBeenNthCalledWith(2, { providerId: 1, model: null, prompt: null });
  });

  it("opens the global IQ suite dialog from the toolbar and clears IQ quarantine from a card", async () => {
    const clearMutate = vi.fn().mockResolvedValue(true);
    const startAt = Date.UTC(2026, 7, 2, 8);
    vi.mocked(useProviderIqQuarantineClearMutation).mockReturnValue({
      mutateAsync: clearMutate,
    } as any);
    vi.mocked(useProviderIqTimelinesQuery).mockReturnValue({
      data: [
        {
          providerId: 1,
          hours: 6,
          bucketCount: 36,
          bucketMinutes: 10,
          activeIntervalMinutes: 10,
          isQuarantined: true,
          quarantineExpiresAtUnix: null,
          buckets: Array.from({ length: 36 }, (_, index) => ({
            startAtMs: startAt + index * 600_000,
            endAtMs: startAt + (index + 1) * 600_000,
            sampleVerdict: index === 0 ? "fail" : null,
            effectiveVerdict: index === 0 ? "fail" : "no_data",
            isCarryForward: false,
            latestRunId: index === 0 ? 77 : null,
            latestScore: index === 0 ? 18 : null,
            latestSummary: index === 0 ? "逻辑错误" : null,
            hasVisualArtifact: false,
          })),
        },
      ],
      isFetching: false,
    } as any);

    const { container } = renderAlphaProviders();
    const card = within(container.querySelector<HTMLElement>('[data-provider-id="1"]')!);
    expect(card.getByText("智商熔断")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(card.getByRole("button", { name: "解除智商熔断" }));
    });
    expect(clearMutate).toHaveBeenCalledWith(1);
    expect(toast).toHaveBeenCalledWith("已解除智商熔断");

    fireEvent.click(screen.getByRole("button", { name: "智商题库" }));
    expect(await screen.findByRole("dialog", { name: "智商题库与默认裁判" })).toBeInTheDocument();
  });

  it("opens IQ history on the clicked run even when the bucket has a visual artifact", () => {
    const startAt = Date.UTC(2026, 7, 2, 8);
    vi.mocked(useProviderAvailabilityTimelinesQuery).mockReturnValue({
      data: [
        {
          provider_id: 1,
          hours: 6,
          bucket_count: 36,
          bucket_minutes: 10,
          success_count: 3,
          failure_count: 0,
          buckets: Array.from({ length: 36 }, (_, index) => ({
            start_at_ms: startAt + index * 600_000,
            end_at_ms: startAt + (index + 1) * 600_000,
            success_count: index === 0 ? 3 : 0,
            failure_count: 0,
            state: index === 0 ? "healthy" : "no_data",
          })),
        },
      ],
      isFetching: false,
    } as any);
    vi.mocked(useProviderIqTimelinesQuery).mockReturnValue({
      data: [
        {
          providerId: 1,
          hours: 6,
          bucketCount: 36,
          bucketMinutes: 10,
          activeIntervalMinutes: 60,
          isQuarantined: false,
          quarantineExpiresAtUnix: null,
          buckets: Array.from({ length: 36 }, (_, index) => ({
            startAtMs: startAt + index * 600_000,
            endAtMs: startAt + (index + 1) * 600_000,
            sampleVerdict: index === 0 ? "pass" : null,
            effectiveVerdict: index === 0 ? "pass" : "no_data",
            isCarryForward: false,
            latestRunId: index === 0 ? 91 : null,
            latestScore: index === 0 ? 95 : null,
            latestSummary: index === 0 ? "通过" : null,
            hasVisualArtifact: index === 0,
          })),
        },
      ],
      isFetching: false,
    } as any);

    const { container } = renderAlphaProviders();
    const iqButton = container.querySelector<HTMLButtonElement>(
      '[data-provider-id="1"] button[data-iq-state="pass"]'
    );
    expect(iqButton).not.toBeNull();

    fireEvent.click(iqButton!);
    const dialog = within(screen.getByRole("dialog", { name: "Alpha 1 · 测试与智商" }));
    expect(dialog.getByRole("tab", { name: "智商历史" })).toHaveAttribute("aria-selected", "true");
    expect(dialog.getByRole("tab", { name: "画图画廊" })).toHaveAttribute("aria-selected", "false");
    expect(useProviderIqRunDetailQuery).toHaveBeenCalledWith(91, { enabled: true });
  });

  it("switches a saved create flow to edit mode when model discovery fails", async () => {
    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="codex" setActiveCli={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    const createEditor = screen.getByTestId("provider-editor");
    expect(createEditor).toHaveTextContent("create");

    fireEvent.click(within(createEditor).getByRole("button", { name: "model-fetch-failed" }));

    await waitFor(() => expect(screen.getByTestId("provider-editor")).toHaveTextContent("edit"));
    expect(screen.getAllByTestId("provider-editor")).toHaveLength(1);
    expect(screen.getByTestId("provider-editor")).toHaveAttribute("data-provider-id", "77");
  });

  it("opens card sharing and switches CLI after a provider import", () => {
    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [
        {
          id: 1,
          cli_key: "claude",
          name: "P1",
          enabled: true,
          base_urls: ["https://a"],
          base_url_mode: "order",
          cost_multiplier: 1,
          claude_models: {},
          custom_headers: [],
          source_provider_id: null,
        },
      ],
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    const setActiveCli = vi.fn();

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={setActiveCli} />);

    fireEvent.click(screen.getByRole("button", { name: "分享" }));
    expect(screen.getByTestId("provider-share-dialog")).toHaveTextContent("P1");

    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    fireEvent.click(screen.getByRole("button", { name: "complete-provider-import" }));
    expect(setActiveCli).toHaveBeenCalledWith("codex");
  });

  it("treats cooldown-only circuits as unavailable for reset-all visibility", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [
        {
          id: 1,
          cli_key: "claude",
          name: "P1",
          enabled: true,
          base_urls: ["https://a"],
          base_url_mode: "order",
          cost_multiplier: 1,
          claude_models: {},
          custom_headers: [],
        },
      ],
      isFetching: false,
      error: null,
    } as any);

    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [
        {
          provider_id: 1,
          state: "CLOSED",
          open_until: null,
          cooldown_until: Math.floor(Date.now() / 1000) + 30,
        },
      ],
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    expect(screen.getByRole("button", { name: "解除熔断（全部）" })).toBeInTheDocument();
    // 冷却正名：卡片显示“冷却中”而非“熔断”。
    expect(screen.getByText(/^冷却中\s*00:30$/)).toBeInTheDocument();
    expect(screen.queryByText(/^熔断\s*00:30$/)).not.toBeInTheDocument();
  });

  it("does not show reset-all visibility for HALF_OPEN probe state", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [
        {
          id: 1,
          cli_key: "claude",
          name: "P1",
          enabled: true,
          base_urls: ["https://a"],
          base_url_mode: "order",
          cost_multiplier: 1,
          claude_models: {},
          custom_headers: [],
        },
      ],
      isFetching: false,
      error: null,
    } as any);

    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [
        {
          provider_id: 1,
          state: "HALF_OPEN",
          open_until: null,
          cooldown_until: null,
        },
      ],
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    // 仅半开：全局“解除熔断（全部）”不显示，但卡片级徽章与解除按钮可见。
    expect(screen.queryByRole("button", { name: "解除熔断（全部）" })).not.toBeInTheDocument();
    expect(screen.getByText("试探恢复中")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "解除熔断" })).toBeInTheDocument();
  });

  it("shows cx2cc source provider name on claude cards", () => {
    vi.mocked(useProvidersListQuery).mockImplementation((cliKey: any) => {
      if (cliKey === "codex") {
        return {
          data: [
            {
              id: 7,
              cli_key: "codex",
              name: "OpenAI Primary",
              enabled: true,
              base_urls: ["https://codex.example.com"],
              base_url_mode: "order",
              cost_multiplier: 1,
              claude_models: {},
              custom_headers: [],
            },
          ],
          isFetching: false,
          error: null,
        } as any;
      }

      return {
        data: [
          {
            id: 2,
            cli_key: "claude",
            name: "Claude Bridge",
            enabled: true,
            base_urls: [],
            base_url_mode: "order",
            cost_multiplier: 1,
            claude_models: { main_model: "claude-sonnet-4-5" },
            custom_headers: [],
            source_provider_id: 7,
            bridge_type: "cx2cc",
          },
        ],
        isFetching: false,
        error: null,
      } as any;
    });

    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    expect(
      screen.getAllByText((_, el) => el?.textContent === "来源: OpenAI Primary").length
    ).toBeGreaterThan(0);
    expect(screen.getByText("x1.00")).toBeInTheDocument();
  });

  it("supports toggling, circuit reset, create/edit/delete, and drag reorder", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: { main_model: "claude-3" },
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: false,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 3,
        cli_key: "claude",
        name: "P3",
        enabled: true,
        base_urls: ["https://c"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: providers,
      isFetching: false,
      error: null,
    } as any);

    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [
        { provider_id: 1, state: "OPEN", open_until: null, cooldown_until: null },
        { provider_id: 2, state: "CLOSED", open_until: null, cooldown_until: null },
        { provider_id: 3, state: "CLOSED", open_until: null, cooldown_until: null },
      ],
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);

    const toggleMutation = { isPending: false, mutateAsync: vi.fn() };
    toggleMutation.mutateAsync.mockResolvedValue({ ...providers[0], enabled: false });
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue(toggleMutation as any);

    const deleteMutation = { isPending: false, mutateAsync: vi.fn() };
    deleteMutation.mutateAsync.mockResolvedValue(true);
    vi.mocked(useProviderDeleteMutation).mockReturnValue(deleteMutation as any);

    const reorderMutation = { isPending: false, mutateAsync: vi.fn() };
    reorderMutation.mutateAsync.mockResolvedValue([providers[2], providers[1], providers[0]]);
    vi.mocked(useProvidersReorderMutation).mockReturnValue(reorderMutation as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }, { provider_id: 3 }],
      isFetching: false,
    } as any);

    const resetProviderMutation = { isPending: false, mutateAsync: vi.fn(), variables: null };
    resetProviderMutation.mutateAsync.mockResolvedValue(true);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue(resetProviderMutation as any);

    const resetCliMutation = { isPending: false, mutateAsync: vi.fn(), variables: null };
    resetCliMutation.mutateAsync.mockResolvedValue(1);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue(resetCliMutation as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    expect(screen.getByText("调用顺序")).toBeInTheDocument();
    expect(screen.getByText("Default 按照从上到下依次调用")).toBeInTheDocument();
    const orderPanel = within(screen.getByRole("complementary", { name: "供应商调用顺序" }));
    expect(orderPanel.getByText("P1")).toBeInTheDocument();
    expect(orderPanel.getByText("P3")).toBeInTheDocument();
    expect(orderPanel.queryByText("P2")).not.toBeInTheDocument();

    // Toggle provider 1 from the Default route order switch.
    fireEvent.click(orderPanel.getByRole("switch", { name: "P1 在调用顺序中启用" }));
    await waitFor(() =>
      expect(toggleMutation.mutateAsync).toHaveBeenCalledWith({ providerId: 1, enabled: false })
    );

    // Reset circuit for provider 1 (OPEN).
    fireEvent.click(screen.getByRole("button", { name: "解除熔断" }));
    await waitFor(() =>
      expect(resetProviderMutation.mutateAsync).toHaveBeenCalledWith({
        cliKey: "claude",
        providerId: 1,
      })
    );

    // Reset circuit all.
    fireEvent.click(screen.getByRole("button", { name: "解除熔断（全部）" }));
    await waitFor(() =>
      expect(resetCliMutation.mutateAsync).toHaveBeenCalledWith({ cliKey: "claude" })
    );

    // Open create dialog (mocked ProviderEditorDialog).
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(
      screen.getAllByTestId("provider-editor").some((el) => el.textContent?.includes("create"))
    ).toBe(true);

    // Open edit dialog.
    fireEvent.click(screen.getAllByTitle("编辑")[0]!);
    expect(
      screen.getAllByTestId("provider-editor").some((el) => el.textContent?.includes("edit"))
    ).toBe(true);

    // Delete provider 1.
    fireEvent.click(screen.getAllByTitle("删除")[0]!);
    expect(
      screen.getByRole("checkbox", { name: "同时删除该 Provider 的用量统计和请求日志" })
    ).not.toBeChecked();
    expect(
      screen.getByText("删除后该 Provider 的历史请求日志和用量统计都将移除。")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() =>
      expect(deleteMutation.mutateAsync).toHaveBeenCalledWith({
        cliKey: "claude",
        providerId: 1,
        clearUsageStats: false,
      })
    );

    // Drag reorder resource-pool providers (1 -> 3) across the full provider list.
    dragProviderPool({ active: { id: 1 }, over: { id: 3 } });
    await waitFor(() =>
      expect(reorderMutation.mutateAsync).toHaveBeenCalledWith({
        cliKey: "claude",
        orderedProviderIds: [2, 3, 1],
        optimisticProviders: [
          expect.objectContaining({ id: 2, name: "P2", enabled: false }),
          expect.objectContaining({ id: 3, name: "P3", enabled: true }),
          expect.objectContaining({ id: 1, name: "P1", enabled: true }),
        ],
      })
    );
  });

  it("passes usage stats cleanup when checked in provider delete dialog", async () => {
    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [
        {
          id: 1,
          cli_key: "claude",
          name: "P1",
          enabled: true,
          base_urls: ["https://a"],
          base_url_mode: "order",
          cost_multiplier: 1,
          claude_models: {},
          custom_headers: [],
        },
      ],
      isFetching: false,
      error: null,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);

    const deleteMutation = { isPending: false, mutateAsync: vi.fn().mockResolvedValue(true) };
    vi.mocked(useProviderDeleteMutation).mockReturnValue(deleteMutation as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
      variables: null,
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({
      mutateAsync: vi.fn(),
      variables: null,
    } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    fireEvent.click(screen.getByTitle("删除"));
    const cleanupCheckbox = screen.getByRole("checkbox", {
      name: "同时删除该 Provider 的用量统计和请求日志",
    });
    fireEvent.click(cleanupCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() =>
      expect(deleteMutation.mutateAsync).toHaveBeenCalledWith({
        cliKey: "claude",
        providerId: 1,
        clearUsageStats: true,
      })
    );
  });

  it("keeps rapid provider reorders behind one in-flight mutation per CLI", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 3,
        cli_key: "claude",
        name: "P3",
        enabled: true,
        base_urls: ["https://c"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: providers,
      isFetching: false,
      error: null,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    let resolveReorder: (rows: any[]) => void = () => {
      throw new Error("resolveReorder not set");
    };
    const reorderPromise = new Promise<any[]>((resolve) => {
      resolveReorder = resolve;
    });
    const reorderMutation = { mutateAsync: vi.fn().mockReturnValue(reorderPromise) };
    vi.mocked(useProvidersReorderMutation).mockReturnValue(reorderMutation as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    dragProviderPool({ active: { id: 1 }, over: { id: 2 } });
    dragProviderPool({ active: { id: 2 }, over: { id: 3 } });

    expect(reorderMutation.mutateAsync).toHaveBeenCalledTimes(1);
    expect(reorderMutation.mutateAsync).toHaveBeenCalledWith({
      cliKey: "claude",
      orderedProviderIds: [2, 1, 3],
      optimisticProviders: [
        expect.objectContaining({ id: 2, name: "P2" }),
        expect.objectContaining({ id: 1, name: "P1" }),
        expect.objectContaining({ id: 3, name: "P3" }),
      ],
    });

    resolveReorder([providers[1], providers[0], providers[2]]);
    await reorderPromise;
  });

  it("reorders visible provider cards including disabled providers", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: false,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 3,
        cli_key: "claude",
        name: "P3",
        enabled: true,
        base_urls: ["https://c"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: providers,
      isFetching: false,
      error: null,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const reorderMutation = {
      mutateAsync: vi.fn().mockResolvedValue([providers[0], providers[2], providers[1]]),
    };
    vi.mocked(useProvidersReorderMutation).mockReturnValue(reorderMutation as any);

    const { result } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    act(() => {
      result.current.handleProviderCardDragEnd({
        active: { id: 2, data: { current: undefined }, rect: { current: {} } },
        over: { id: 3, rect: {}, disabled: false, data: { current: undefined } },
      } as Parameters<typeof result.current.handleProviderCardDragEnd>[0]);
    });

    await waitFor(() =>
      expect(reorderMutation.mutateAsync).toHaveBeenCalledWith({
        cliKey: "claude",
        orderedProviderIds: [1, 3, 2],
        optimisticProviders: [
          expect.objectContaining({ id: 1, name: "P1", enabled: true }),
          expect.objectContaining({ id: 3, name: "P3", enabled: true }),
          expect.objectContaining({ id: 2, name: "P2", enabled: false }),
        ],
      })
    );
  });

  it("loads codex bridge source providers across supported upstream CLIs", () => {
    vi.mocked(useProvidersListQuery).mockImplementation((cliKey: any, options?: any) => {
      if (cliKey === "codex" && !options) {
        return {
          data: [
            {
              id: 1,
              cli_key: "codex",
              name: "Codex Source",
              enabled: true,
              base_urls: ["https://codex.example/v1"],
              base_url_mode: "order",
              cost_multiplier: 1,
              claude_models: {},
              custom_headers: [],
            },
          ],
          isFetching: false,
          refetch: vi.fn(),
        } as any;
      }
      if (cliKey === "claude" && options?.enabled) {
        return {
          data: [
            {
              id: 2,
              cli_key: "claude",
              name: "Claude Source",
              enabled: true,
              base_urls: ["https://claude.example/v1"],
              base_url_mode: "order",
              cost_multiplier: 1,
              claude_models: {},
              custom_headers: [],
            },
          ],
          isFetching: false,
          refetch: vi.fn(),
        } as any;
      }
      if (cliKey === "gemini" && options?.enabled) {
        return {
          data: [
            {
              id: 3,
              cli_key: "gemini",
              name: "Gemini Source",
              enabled: true,
              base_urls: ["https://gemini.example/v1"],
              base_url_mode: "order",
              cost_multiplier: 1,
              claude_models: {},
              custom_headers: [],
            },
          ],
          isFetching: false,
          refetch: vi.fn(),
        } as any;
      }

      return { data: [], isFetching: false, refetch: vi.fn() } as any;
    });
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const { result } = renderHook(() => useProvidersViewDataModel("codex"), {
      wrapper: queryWrapper(),
    });

    expect(result.current.sourceProviderNamesById).toMatchObject({
      1: "Codex Source",
      2: "Claude Source",
      3: "Gemini Source",
    });
    expect(result.current.sourceProvidersById[3]?.cli_key).toBe("gemini");
  });

  it("duplicates a provider directly through backend mutation", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: { main_model: "claude-3" },
        custom_headers: [],
        limit_5h_usd: 5,
        limit_daily_usd: 10,
        daily_reset_mode: "fixed",
        daily_reset_time: "01:02:03",
        limit_weekly_usd: 15,
        limit_monthly_usd: 20,
        limit_total_usd: 25,
        tags: ["prod"],
        note: "copied",
        auth_mode: "api_key",
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P1 副本",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
        auth_mode: "api_key",
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: providers,
      isFetching: false,
      error: null,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    fireEvent.click(screen.getAllByRole("button", { name: "复制" })[0]!);

    await waitFor(() => expect(providerDuplicate).toHaveBeenCalledWith(1));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("已复制 Provider：P1 副本"));
    expect(screen.queryByTestId("provider-editor")).not.toBeInTheDocument();
  });

  it("shows an explicit toast when duplicating a provider fails", async () => {
    vi.mocked(providerDuplicate).mockRejectedValueOnce(new Error("boom"));

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
        auth_mode: "api_key",
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: providers,
      isFetching: false,
      error: null,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "复制" }));

    await waitFor(() => expect(providerDuplicate).toHaveBeenCalledWith(1));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("复制失败：Error: boom"));
    expect(screen.queryByTestId("provider-editor")).not.toBeInTheDocument();
  });

  it("filters providers by name and restores the list after clearing search", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "Alpha Relay",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
        tags: ["prod"],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "Beta Gateway",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "ping",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
        tags: ["prod"],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [
        { provider_id: 1, session_reuse_priority: 0 },
        { provider_id: 2, session_reuse_priority: 0 },
      ],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    expect(screen.getByText("共 2 / 2 条")).toBeInTheDocument();
    expect(screen.getByText("Default 按照从上到下依次调用")).toBeInTheDocument();

    const searchInput = screen.getByRole("textbox", { name: "搜索供应商名称" });
    fireEvent.change(searchInput, { target: { value: "beta" } });

    expect(screen.getAllByText("Beta Gateway").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Alpha Relay")).toHaveLength(1);
    const orderPanel = within(screen.getByRole("complementary", { name: "供应商调用顺序" }));
    expect(orderPanel.queryByLabelText("第 1 位")).not.toBeInTheDocument();
    expect(orderPanel.queryByLabelText("第 2 位")).not.toBeInTheDocument();
    expect(screen.getByText("共 1 / 2 条")).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "" } });

    expect(screen.getAllByText("Alpha Relay").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Beta Gateway").length).toBeGreaterThan(0);
    expect(screen.getByText("共 2 / 2 条")).toBeInTheDocument();
  });

  it("defaults the route draft and members to the persisted active template", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "Default Provider",
        enabled: true,
        base_urls: ["https://default.example.test"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "Active Template Provider",
        enabled: true,
        base_urls: ["https://active.example.test"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];
    const activeSet = vi.fn();

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useSortModesListQuery).mockReturnValue({
      data: [
        {
          id: 10,
          mode_uuid: "11111111-1111-4111-8111-111111111111",
          name: "Review Mode",
          created_at: 1,
          updated_at: 1,
        },
      ],
      isLoading: false,
    } as any);
    vi.mocked(useSortModeActiveListQuery).mockReturnValue({
      data: [{ cli_key: "claude", mode_id: 10 }],
      isLoading: false,
    } as any);
    vi.mocked(useSortModeProvidersListQuery).mockReturnValue({
      data: [{ provider_id: 2, enabled: true }],
      isFetching: false,
    } as any);
    vi.mocked(useSortModeActiveSetMutation).mockReturnValue({ mutateAsync: activeSet } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    const routeSelect = screen.getByRole("combobox", { name: "选择调用顺序" });
    await waitFor(() => expect(routeSelect).toHaveValue("mode:10"));
    expect(
      (screen.getByRole("option", { name: "Review Mode（当前）" }) as HTMLOptionElement).selected
    ).toBe(true);
    expect(screen.getByText("Review Mode 按照从上到下依次调用")).toBeInTheDocument();
    const orderPanel = within(screen.getByRole("complementary", { name: "供应商调用顺序" }));
    expect(
      orderPanel.getByRole("switch", { name: "Active Template Provider 在调用顺序中启用" })
    ).toBeInTheDocument();
    expect(
      orderPanel.queryByRole("switch", { name: "Default Provider 在调用顺序中启用" })
    ).not.toBeInTheDocument();
    expect(activeSet).not.toHaveBeenCalled();
  });

  it("initializes each CLI once without overwriting an explicit route draft", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://one.example.test"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://two.example.test"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];
    let sortModesResult: any = { data: undefined, isLoading: true };
    let activeModesResult: any = { data: undefined, isLoading: true };
    const activeSet = vi.fn();

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useSortModesListQuery).mockImplementation(() => sortModesResult);
    vi.mocked(useSortModeActiveListQuery).mockImplementation(() => activeModesResult);
    vi.mocked(useSortModeProvidersListQuery).mockImplementation(
      ({ modeId }) =>
        ({
          data:
            modeId === 10
              ? [{ provider_id: 2, enabled: true }]
              : modeId === 20
                ? [
                    { provider_id: 1, enabled: true },
                    { provider_id: 2, enabled: true },
                  ]
                : null,
          isFetching: false,
        }) as any
    );
    vi.mocked(useSortModeActiveSetMutation).mockReturnValue({ mutateAsync: activeSet } as any);

    const { result, rerender } = renderHook(
      ({ activeCli }: { activeCli: "claude" | "codex" | "gemini" }) =>
        useProvidersViewDataModel(activeCli),
      {
        initialProps: { activeCli: "claude" as "claude" | "codex" | "gemini" },
        wrapper: queryWrapper(),
      }
    );

    expect(result.current.routeDraftSelection).toEqual({ kind: "default", modeId: null });

    sortModesResult = {
      data: [
        { id: 10, mode_uuid: "11111111-1111-4111-8111-111111111111", name: "Review", created_at: 1, updated_at: 1 },
        { id: 20, mode_uuid: "22222222-2222-4222-8222-222222222222", name: "Fallback", created_at: 1, updated_at: 1 },
      ],
      isLoading: false,
    };
    activeModesResult = {
      data: [
        { cli_key: "claude", mode_id: 10 },
        { cli_key: "codex", mode_id: null },
        { cli_key: "gemini", mode_id: 99 },
      ],
      isLoading: false,
    };
    rerender({ activeCli: "claude" });

    await waitFor(() =>
      expect(result.current.routeDraftSelection).toEqual({ kind: "mode", modeId: 10 })
    );
    expect(result.current.selectedRouteLabel).toBe("Review");
    expect(result.current.routeRows).toEqual([{ provider_id: 2, enabled: true }]);

    act(() => result.current.selectRouteDraft("default"));
    activeModesResult = {
      ...activeModesResult,
      data: activeModesResult.data.map((row: any) =>
        row.cli_key === "claude" ? { ...row, mode_id: 20 } : row
      ),
    };
    rerender({ activeCli: "claude" });
    expect(result.current.routeDraftSelection).toEqual({ kind: "default", modeId: null });

    rerender({ activeCli: "codex" });
    await waitFor(() =>
      expect(result.current.routeDraftSelection).toEqual({ kind: "default", modeId: null })
    );
    expect(result.current.routeRows).toEqual([{ provider_id: 1 }]);

    rerender({ activeCli: "gemini" });
    await waitFor(() =>
      expect(result.current.routeDraftSelection).toEqual({ kind: "default", modeId: null })
    );

    rerender({ activeCli: "claude" });
    await waitFor(() =>
      expect(result.current.routeDraftSelection).toEqual({ kind: "mode", modeId: 20 })
    );
    expect(result.current.routeRows).toEqual([
      { provider_id: 1, enabled: true },
      { provider_id: 2, enabled: true },
    ]);
    expect(activeSet).not.toHaveBeenCalled();
  });

  it("lets sort mode providers be re-enabled from the route order switch", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }, { provider_id: 2 }],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useSortModesListQuery).mockReturnValue({
      data: [{ id: 10, mode_uuid: "11111111-1111-4111-8111-111111111111", name: "Review Mode", created_at: 1, updated_at: 1 }],
      isLoading: false,
    } as any);
    vi.mocked(useSortModeProvidersListQuery).mockReturnValue({
      data: [
        { provider_id: 1, enabled: false },
        { provider_id: 2, enabled: true },
      ],
      isFetching: false,
    } as any);
    const setModeProviderEnabled = vi.fn().mockResolvedValue({ provider_id: 1, enabled: true });
    vi.mocked(useSortModeProviderSetEnabledMutation).mockReturnValue({
      mutateAsync: setModeProviderEnabled,
    } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    fireEvent.change(screen.getByRole("combobox", { name: "选择调用顺序" }), {
      target: { value: "mode:10" },
    });

    await waitFor(() =>
      expect(screen.getByText("Review Mode 按照从上到下依次调用")).toBeInTheDocument()
    );
    const orderPanel = within(screen.getByRole("complementary", { name: "供应商调用顺序" }));
    expect(orderPanel.queryByLabelText("第 1 位")).not.toBeInTheDocument();
    expect(orderPanel.queryByLabelText("第 2 位")).not.toBeInTheDocument();
    expect(orderPanel.getByText("1/2")).toBeInTheDocument();

    expect(orderPanel.queryByText("关闭")).not.toBeInTheDocument();
    const p1Switch = orderPanel.getByRole("switch", { name: "P1 在调用顺序中启用" });
    expect(p1Switch).not.toBeChecked();
    fireEvent.click(p1Switch);

    await waitFor(() =>
      expect(setModeProviderEnabled).toHaveBeenCalledWith({
        modeId: 10,
        modeUuid: "11111111-1111-4111-8111-111111111111",
        cliKey: "claude",
        providerId: 1,
        enabled: true,
      })
    );
    expect(orderPanel.getByText("2/2")).toBeInTheDocument();
  });

  it("keeps globally disabled providers off inside a sort mode", async () => {
    const provider = {
      id: 1,
      cli_key: "claude",
      name: "P1",
      enabled: false,
      base_urls: ["https://a"],
      base_url_mode: "order",
      cost_multiplier: 1,
      claude_models: {},
      custom_headers: [],
    } as any;

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [provider],
      isFetching: false,
    } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useSortModesListQuery).mockReturnValue({
      data: [{ id: 10, mode_uuid: "11111111-1111-4111-8111-111111111111", name: "Review Mode", created_at: 1, updated_at: 1 }],
      isLoading: false,
    } as any);
    vi.mocked(useSortModeProvidersListQuery).mockReturnValue({
      data: [{ provider_id: 1, enabled: true }],
      isFetching: false,
    } as any);
    const setModeProviderEnabled = vi.fn();
    vi.mocked(useSortModeProviderSetEnabledMutation).mockReturnValue({
      mutateAsync: setModeProviderEnabled,
    } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "选择调用顺序" }), {
      target: { value: "mode:10" },
    });

    const orderPanel = within(screen.getByRole("complementary", { name: "供应商调用顺序" }));
    const providerSwitch = await orderPanel.findByRole("switch", {
      name: "P1 在调用顺序中启用",
    });
    expect(orderPanel.getByText("关闭")).toBeInTheDocument();
    expect(providerSwitch).not.toBeChecked();
    expect(providerSwitch).toBeDisabled();

    fireEvent.click(providerSwitch);
    expect(setModeProviderEnabled).not.toHaveBeenCalled();
  });

  it("always shows the 全部 tag even when providers have no custom tags", () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "Alpha Relay",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
        tags: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    expect(screen.getByRole("button", { name: "全部(1)" })).toBeInTheDocument();
  });

  it("refreshes the current providers list from the toolbar", async () => {
    const refetchClaudeProviders = vi.fn().mockResolvedValue({ data: [], error: null });
    const refetchCodexProviders = vi.fn().mockResolvedValue({ data: [], error: null });

    vi.mocked(useProvidersListQuery).mockImplementation((cliKey: any) => {
      if (cliKey === "codex") {
        return {
          data: [],
          isFetching: false,
          refetch: refetchCodexProviders,
        } as any;
      }

      return {
        data: [],
        isFetching: false,
        refetch: refetchClaudeProviders,
      } as any;
    });
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));

    await waitFor(() => expect(refetchClaudeProviders).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refetchCodexProviders).toHaveBeenCalledTimes(1));
  });

  it("serializes provider refreshes per CLI and ignores stale refresh failures", async () => {
    vi.mocked(toast).mockClear();

    let resolveClaudeProviders: (result: { data: any[]; error: unknown | null }) => void = () => {
      throw new Error("resolveClaudeProviders not set");
    };
    let rejectCodexSourceProviders: (error: Error) => void = () => {
      throw new Error("rejectCodexSourceProviders not set");
    };
    const claudeRefreshPromise = new Promise<{ data: any[]; error: unknown | null }>((resolve) => {
      resolveClaudeProviders = resolve;
    });
    const codexSourceRefreshPromise = new Promise<{ data: any[]; error: unknown | null }>(
      (_resolve, reject) => {
        rejectCodexSourceProviders = reject;
      }
    );
    const refetchClaudeProviders = vi.fn().mockReturnValue(claudeRefreshPromise);
    const refetchCodexSourceProviders = vi.fn().mockReturnValue(codexSourceRefreshPromise);
    const refetchCodexProviders = vi.fn().mockResolvedValue({ data: [], error: null });

    vi.mocked(useProvidersListQuery).mockImplementation((cliKey: any, options?: any) => {
      if (cliKey === "claude") {
        return {
          data: [],
          isFetching: false,
          refetch: refetchClaudeProviders,
        } as any;
      }
      if (options?.enabled) {
        return {
          data: [],
          isFetching: false,
          refetch: refetchCodexSourceProviders,
        } as any;
      }

      return {
        data: [],
        isFetching: false,
        refetch: refetchCodexProviders,
      } as any;
    });
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const client = createTestQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    expect(screen.getByRole("button", { name: "刷新中…" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "刷新中…" }));

    expect(refetchClaudeProviders).toHaveBeenCalledTimes(1);
    expect(refetchCodexSourceProviders).toHaveBeenCalledTimes(1);

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="codex" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    expect(screen.getByRole("button", { name: "刷新" })).toBeEnabled();

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    expect(screen.getByRole("button", { name: "刷新中…" })).toBeDisabled();

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="codex" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    await act(async () => {
      resolveClaudeProviders({ data: [], error: null });
      rejectCodexSourceProviders(new Error("stale boom"));
      await claudeRefreshPromise;
      await codexSourceRefreshPromise.catch(() => undefined);
    });
    expect(toast).not.toHaveBeenCalledWith("刷新供应商列表失败：请查看控制台日志");

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(refetchCodexProviders).toHaveBeenCalledTimes(1));
  });

  it("suppresses refresh failure feedback after the providers view unmounts", async () => {
    vi.mocked(toast).mockClear();

    let resolveClaudeProviders: (result: { data: any[]; error: unknown | null }) => void = () => {
      throw new Error("resolveClaudeProviders not set");
    };
    let rejectCodexSourceProviders: (error: Error) => void = () => {
      throw new Error("rejectCodexSourceProviders not set");
    };
    const claudeRefreshPromise = new Promise<{ data: any[]; error: unknown | null }>((resolve) => {
      resolveClaudeProviders = resolve;
    });
    const codexSourceRefreshPromise = new Promise<{ data: any[]; error: unknown | null }>(
      (_resolve, reject) => {
        rejectCodexSourceProviders = reject;
      }
    );

    vi.mocked(useProvidersListQuery).mockImplementation((cliKey: any, options?: any) => {
      if (cliKey === "claude") {
        return {
          data: [],
          isFetching: false,
          refetch: vi.fn().mockReturnValue(claudeRefreshPromise),
        } as any;
      }
      if (options?.enabled) {
        return {
          data: [],
          isFetching: false,
          refetch: vi.fn().mockReturnValue(codexSourceRefreshPromise),
        } as any;
      }

      return {
        data: [],
        isFetching: false,
        refetch: vi.fn().mockResolvedValue({ data: [], error: null }),
      } as any;
    });
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const { result, unmount } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    let refreshPromise: Promise<void> | undefined;
    act(() => {
      refreshPromise = result.current.refreshProviders();
    });
    expect(result.current.providersRefreshing).toBe(true);

    unmount();

    await act(async () => {
      resolveClaudeProviders({ data: [], error: null });
      rejectCodexSourceProviders(new Error("unmounted boom"));
      await refreshPromise;
    });

    expect(toast).not.toHaveBeenCalledWith("刷新供应商列表失败：请查看控制台日志");
  });

  it("clears create, edit, and delete dialogs when switching activeCli", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: providers,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const client = createTestQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(screen.getByTestId("provider-editor")).toHaveTextContent("create");

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="codex" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.queryByTestId("provider-editor")).not.toBeInTheDocument());

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getAllByTitle("编辑")[0]!);
    expect(screen.getByTestId("provider-editor")).toHaveTextContent("edit");

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="gemini" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.queryByTestId("provider-editor")).not.toBeInTheDocument());

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByTitle("删除"));
    expect(screen.getByRole("dialog")).toHaveTextContent("将删除：P1");

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="codex" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("covers dialog onOpenChange/onSaved callbacks and delete dialog close gating", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);

    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    let resolveDelete: (v: boolean) => void = () => {
      throw new Error("resolveDelete not set");
    };
    const deleteMutation = {
      mutateAsync: vi.fn().mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            resolveDelete = resolve;
          })
      ),
    };
    vi.mocked(useProviderDeleteMutation).mockReturnValue(deleteMutation as any);

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    const setActiveCli = vi.fn();

    render(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={setActiveCli} />
      </QueryClientProvider>
    );
    expect(setActiveCli).not.toHaveBeenCalled();

    // create dialog onSaved + onOpenChange
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    const createEditor = screen
      .getAllByTestId("provider-editor")
      .find((el) => el.textContent?.includes("create"));
    expect(createEditor).toBeTruthy();
    fireEvent.click(within(createEditor as HTMLElement).getByRole("button", { name: "saved" }));
    expect(invalidateSpy).not.toHaveBeenCalled();

    fireEvent.click(
      within(createEditor as HTMLElement).getByRole("button", { name: "close-editor" })
    );
    await waitFor(() => expect(screen.queryByTestId("provider-editor")).not.toBeInTheDocument());

    // edit dialog onSaved + onOpenChange
    fireEvent.click(screen.getAllByTitle("编辑")[0]!);
    const editEditor = screen
      .getAllByTestId("provider-editor")
      .find((el) => el.textContent?.includes("edit"));
    expect(editEditor).toBeTruthy();
    fireEvent.click(within(editEditor as HTMLElement).getByRole("button", { name: "saved" }));
    expect(invalidateSpy).not.toHaveBeenCalled();

    fireEvent.click(
      within(editEditor as HTMLElement).getByRole("button", { name: "close-editor" })
    );
    await waitFor(() => expect(screen.queryByTestId("provider-editor")).not.toBeInTheDocument());

    // delete dialog close gating while deleting
    fireEvent.click(screen.getByTitle("删除"));
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(deleteMutation.mutateAsync).toHaveBeenCalled());
    // try close via overlay while deleting -> should stay open
    fireEvent.click(document.querySelector(".bg-black\\/30") as HTMLElement);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    resolveDelete(true);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // delete dialog cancel button
    fireEvent.click(screen.getByTitle("删除"));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("restores providers list scroll position after editing saves and background refresh completes", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    let providersFetching = false;
    vi.mocked(useProvidersListQuery).mockImplementation(() => {
      return { data: providers, isFetching: providersFetching } as any;
    });
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const client = createTestQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    const providersScrollContainer = document.querySelectorAll(".scrollbar-overlay")[0] as
      | HTMLElement
      | undefined;
    expect(providersScrollContainer).toBeTruthy();

    providersScrollContainer!.scrollTop = 180;

    fireEvent.click(screen.getAllByTitle("编辑")[0]!);
    const editEditor = screen
      .getAllByTestId("provider-editor")
      .find((el) => el.textContent?.includes("edit"));
    expect(editEditor).toBeTruthy();

    fireEvent.click(within(editEditor as HTMLElement).getByRole("button", { name: "saved" }));

    // 模拟后台刷新临时替换列表内容，导致浏览器滚动位置被重置。
    providersFetching = true;
    providersScrollContainer!.scrollTop = 0;
    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    providersFetching = false;
    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    await waitFor(() => expect(providersScrollContainer!.scrollTop).toBe(180));
  });

  it("covers providers loading and empty branches", () => {
    vi.mocked(useProvidersListQuery).mockReturnValue({ data: [], isFetching: true } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const { rerender } = renderWithQuery(
      <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
    );
    expect(screen.getByText("加载中…")).toBeInTheDocument();

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: [], isFetching: false } as any);
    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    expect(screen.getByText("暂无供应商")).toBeInTheDocument();
  });

  it("covers mutation null/error branches and drag end edge cases", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "ping",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 2,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 3,
        cli_key: "claude",
        name: "P3",
        enabled: true,
        base_urls: ["https://c"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);

    const refetchCircuits = vi.fn().mockResolvedValue({ data: [] });
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [
        // OPEN with no open_until/cooldown_until => until=null branch (auto refresh immediately)
        { provider_id: 1, state: "OPEN", open_until: null, cooldown_until: null },
        { provider_id: 2, state: "OPEN", open_until: null, cooldown_until: null },
        { provider_id: 3, state: "OPEN", open_until: null, cooldown_until: null },
      ],
      isFetching: false,
      refetch: refetchCircuits,
    } as any);

    const toggleMutation = { mutateAsync: vi.fn() };
    toggleMutation.mutateAsync.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("boom"));
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue(toggleMutation as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 2 }],
      isFetching: false,
    } as any);

    const resetProviderMutation = { mutateAsync: vi.fn() };
    resetProviderMutation.mutateAsync
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("boom"));
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue(resetProviderMutation as any);

    const resetCliMutation = { mutateAsync: vi.fn() };
    resetCliMutation.mutateAsync
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(0)
      .mockRejectedValueOnce(new Error("boom"));
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue(resetCliMutation as any);

    const deleteMutation = { mutateAsync: vi.fn() };
    deleteMutation.mutateAsync.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("boom"));
    vi.mocked(useProviderDeleteMutation).mockReturnValue(deleteMutation as any);

    const reorderMutation = { mutateAsync: vi.fn() };
    reorderMutation.mutateAsync
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("boom"));
    vi.mocked(useProvidersReorderMutation).mockReturnValue(reorderMutation as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    // toggle enabled: null branch, then error branch after the per-provider gate releases
    const orderPanel = within(screen.getByRole("complementary", { name: "供应商调用顺序" }));
    fireEvent.click(orderPanel.getByRole("switch", { name: "P2 在调用顺序中启用" }));
    await waitFor(() => expect(toggleMutation.mutateAsync).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    fireEvent.click(orderPanel.getByRole("switch", { name: "P2 在调用顺序中启用" }));
    await waitFor(() => expect(toggleMutation.mutateAsync).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("更新失败：Error: boom"));

    // reset circuit provider: ok false branch, then error branch after the action gate releases
    fireEvent.click(screen.getAllByRole("button", { name: "解除熔断" })[0]!);
    await waitFor(() => expect(resetProviderMutation.mutateAsync).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "解除熔断" })[0]!).toBeEnabled()
    );
    fireEvent.click(screen.getAllByRole("button", { name: "解除熔断" })[0]!);
    await waitFor(() => expect(resetProviderMutation.mutateAsync).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("解除熔断失败：Error: boom"));

    // reset circuit all: null + 0 + error branches
    fireEvent.click(screen.getByRole("button", { name: "解除熔断（全部）" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "解除熔断（全部）" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "解除熔断（全部）" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "解除熔断（全部）" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "解除熔断（全部）" }));
    await waitFor(() => expect(resetCliMutation.mutateAsync).toHaveBeenCalledTimes(3));

    // delete: success + error branches
    fireEvent.click(screen.getAllByTitle("删除")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(deleteMutation.mutateAsync).toHaveBeenCalledTimes(1));

    // re-open delete dialog for error branch
    fireEvent.click(screen.getAllByTitle("删除")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(deleteMutation.mutateAsync).toHaveBeenCalledTimes(2));

    // drag end edge cases
    dragProviderPool({ active: { id: 1 }, over: null });
    dragProviderPool({ active: { id: 1 }, over: { id: 1 } });
    dragProviderPool({ active: { id: 999 }, over: { id: 2 } });
    dragProviderPool({ active: { id: 1 }, over: { id: 3 } });
    await waitFor(() => expect(reorderMutation.mutateAsync).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    dragProviderPool({ active: { id: 1 }, over: { id: 3 } });
    await waitFor(() => expect(reorderMutation.mutateAsync).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("顺序更新失败：Error: boom"));

    // circuit auto refresh (until=null -> now)
    await waitFor(() => expect(refetchCircuits).toHaveBeenCalled(), { timeout: 1000 });
  });

  it("renders unavailable countdown, Claude models badge, and dragging class", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    sortableIsDragging = true;

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {
          main_model: " claude-3 ",
          ignored: "   ",
          non_string: 123,
        },
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }],
      isFetching: false,
    } as any);

    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [
        {
          provider_id: 1,
          state: "OPEN",
          open_until: Math.floor(Date.now() / 1000) + 10,
          cooldown_until: null,
        },
      ],
      isFetching: false,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);

    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    expect(screen.getByText("模型映射 1/5")).toBeInTheDocument();
    expect(screen.getByText(/^熔断\s*00:10$/)).toBeInTheDocument();
    expect(
      screen.getByText("调用顺序").closest("aside")?.querySelector(".cursor-grab")
    ).toBeTruthy();
  });

  it("clears circuit auto-refresh timer when circuits recover", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);

    const refetchCircuits = vi.fn().mockResolvedValue({ data: [] });
    let circuits: any[] = [
      {
        provider_id: 1,
        state: "OPEN",
        open_until: Math.floor(Date.now() / 1000) + 60,
        cooldown_until: null,
      },
    ];
    vi.mocked(useGatewayCircuitStatusQuery).mockImplementation(() => {
      return { data: circuits, isFetching: false, refetch: refetchCircuits } as any;
    });

    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const client = createTestQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    circuits = [];
    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    vi.advanceTimersByTime(90_000);
    expect(refetchCircuits).not.toHaveBeenCalled();
  });

  it("closes delete dialog via overlay when not deleting", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(true),
    } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    fireEvent.click(screen.getByTitle("删除"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.click(document.querySelector(".bg-black\\/30") as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows circuit-loading label for reset-all button", () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [{ provider_id: 1, state: "OPEN", open_until: null, cooldown_until: null }],
      isFetching: true,
      refetch: vi.fn().mockResolvedValue({ data: [] }),
    } as any);

    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);
    expect(screen.getByRole("button", { name: "熔断加载中…" })).toBeInTheDocument();
  });

  it("skips reorder side effects when cli switches before mutation resolves", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(logToConsole).mockClear();

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: false,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 3,
        cli_key: "claude",
        name: "P3",
        enabled: true,
        base_urls: ["https://c"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    let resolveReorder: (rows: any) => void = () => {
      throw new Error("resolveReorder not set");
    };
    const reorderPromise = new Promise<any>((resolve) => {
      resolveReorder = resolve;
    });
    const reorderMutation = { mutateAsync: vi.fn().mockReturnValue(reorderPromise) };
    vi.mocked(useProvidersReorderMutation).mockReturnValue(reorderMutation as any);

    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const client = createTestQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="claude" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );

    dragProviderPool({ active: { id: 1 }, over: { id: 3 } });
    await waitFor(() => expect(reorderMutation.mutateAsync).toHaveBeenCalled());

    rerender(
      <QueryClientProvider client={client}>
        <ProvidersView activeCli="codex" setActiveCli={vi.fn()} />
      </QueryClientProvider>
    );
    await Promise.resolve();

    resolveReorder([providers[2], providers[1], providers[0]]);
    await Promise.resolve();
    await Promise.resolve();

    expect(vi.mocked(toast)).not.toHaveBeenCalledWith("顺序已更新");
  });

  it("resets the circuit action on CLI switches and ignores completion from a previous visit", async () => {
    const previousReset = createDeferred<number>();
    const currentReset = createDeferred<number>();
    const mutateAsync = vi
      .fn()
      .mockReturnValueOnce(previousReset.promise)
      .mockReturnValueOnce(currentReset.promise);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({
      mutateAsync,
    } as unknown as ReturnType<typeof useGatewayCircuitResetCliMutation>);
    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [],
      isFetching: false,
    } as unknown as ReturnType<typeof useProvidersListQuery>);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useGatewayCircuitStatusQuery>);

    const initialProps: { cli: CliKey } = { cli: "claude" };
    const { result, rerender } = renderHook(({ cli }) => useProvidersViewDataModel(cli), {
      initialProps,
      wrapper: queryWrapper(),
    });

    act(() => {
      void result.current.resetCircuitAll("claude");
    });
    expect(result.current.circuitResettingAll).toBe(true);

    rerender({ cli: "codex" });
    expect(result.current.circuitResettingAll).toBe(false);
    rerender({ cli: "claude" });
    act(() => {
      void result.current.resetCircuitAll("claude");
    });
    expect(mutateAsync).toHaveBeenCalledTimes(2);
    expect(result.current.circuitResettingAll).toBe(true);

    await act(async () => {
      previousReset.resolve(1);
    });
    expect(result.current.circuitResettingAll).toBe(true);
    act(() => {
      void result.current.resetCircuitAll("claude");
    });
    expect(mutateAsync).toHaveBeenCalledTimes(2);

    await act(async () => {
      currentReset.resolve(1);
    });
    expect(result.current.circuitResettingAll).toBe(false);
  });

  it("covers provider availability test success, failure, null, thrown error, and in-flight guard", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(logToConsole).mockClear();

    const provider = {
      id: 1,
      cli_key: "claude",
      name: "P1",
      enabled: true,
      base_urls: ["https://a"],
      base_url_mode: "order",
      cost_multiplier: 1,
      claude_models: {},
      custom_headers: [],
    } as any;

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [provider],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    let resolveFirst: (value: any) => void = () => {
      throw new Error("resolveFirst not set");
    };
    const firstPromise = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const testMutation = {
      mutateAsync: vi
        .fn()
        .mockReturnValueOnce(firstPromise)
        .mockResolvedValueOnce({ ok: false, latency_ms: null, status: 503, error: null, tested_model: "wire-model" })
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error("probe down")),
    };
    vi.mocked(useProviderTestAvailabilityMutation).mockReturnValue(testMutation as any);

    const { result } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    let first: Promise<void> | undefined;
    let guarded: Promise<void> | undefined;
    act(() => {
      first = result.current.testProviderAvailability(provider);
      guarded = result.current.testProviderAvailability(provider);
    });
    expect(testMutation.mutateAsync).toHaveBeenCalledTimes(1);
    await guarded;

    await act(async () => {
      resolveFirst({ ok: true, latency_ms: 42, status: 200, error: null, requested_model: "source-model", tested_model: "wire-model" });
      await first;
    });
    expect(toast).toHaveBeenCalledWith("P1: 可用 [source-model -> wire-model] (42ms)");
    expect(logToConsole).toHaveBeenCalledWith(
      "info",
      "供应商可用性测试",
      expect.objectContaining({ provider_id: 1, ok: true })
    );
    await waitFor(() => expect(result.current.testingByProviderId[1]).toBeUndefined());

    await act(async () => {
      await result.current.testProviderAvailability(provider);
      await result.current.testProviderAvailability(provider);
      await result.current.testProviderAvailability(provider);
    });

    expect(toast).toHaveBeenCalledWith("P1: 不可用 [wire-model] — 未知错误");
    expect(toast).toHaveBeenCalledWith("测试失败：Error: probe down");
    expect(testMutation.mutateAsync).toHaveBeenCalledTimes(4);
  });

  it("persists default route add, remove, drag, and error branches", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(logToConsole).mockClear();

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 3,
        cli_key: "claude",
        name: "P3",
        enabled: true,
        base_urls: ["https://c"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }, { provider_id: 2 }],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const defaultRouteMutation = {
      mutateAsync: vi
        .fn()
        .mockResolvedValueOnce([
          { provider_id: 1, session_reuse_priority: 0 },
          { provider_id: 2, session_reuse_priority: 0 },
          { provider_id: 3, session_reuse_priority: 0 },
        ])
        .mockResolvedValueOnce([{ provider_id: 2, session_reuse_priority: 0 }])
        .mockRejectedValueOnce(new Error("route down")),
    };
    vi.mocked(useDefaultRouteProvidersSetOrderMutation).mockReturnValue(
      defaultRouteMutation as any
    );

    const { result } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    act(() => {
      result.current.addProviderToCurrentRoute(1);
      result.current.addProviderToCurrentRoute(3);
    });
    await waitFor(() => expect(defaultRouteMutation.mutateAsync).toHaveBeenCalledTimes(1));
    expect(defaultRouteMutation.mutateAsync).toHaveBeenNthCalledWith(1, {
      cliKey: "claude",
      orderedProviderIds: [1, 2, 3],
      optimisticRows: [
        { provider_id: 1, session_reuse_priority: 0 },
        { provider_id: 2, session_reuse_priority: 0 },
        { provider_id: 3, session_reuse_priority: 0 },
      ],
    });
    expect(toast).toHaveBeenCalledWith("Default 调用顺序已更新");

    act(() => {
      result.current.removeProviderFromCurrentRoute(3);
      result.current.removeProviderFromCurrentRoute(1);
    });
    await waitFor(() => expect(defaultRouteMutation.mutateAsync).toHaveBeenCalledTimes(2));
    expect(defaultRouteMutation.mutateAsync).toHaveBeenNthCalledWith(2, {
      cliKey: "claude",
      orderedProviderIds: [2],
      optimisticRows: [{ provider_id: 2, session_reuse_priority: 0 }],
    });

    act(() => {
      result.current.handleRouteDragEnd({ active: { id: 1 }, over: { id: 2 } } as any);
      result.current.handleRouteDragEnd({ active: { id: 1 }, over: { id: 1 } } as any);
      result.current.handleRouteDragEnd({ active: { id: 99 }, over: { id: 2 } } as any);
      result.current.handleRouteDragEnd({ active: { id: 1 }, over: null } as any);
    });
    await waitFor(() => expect(defaultRouteMutation.mutateAsync).toHaveBeenCalledTimes(3));
    expect(defaultRouteMutation.mutateAsync).toHaveBeenNthCalledWith(3, {
      cliKey: "claude",
      orderedProviderIds: [2, 1],
      optimisticRows: [
        { provider_id: 2, session_reuse_priority: 0 },
        { provider_id: 1, session_reuse_priority: 0 },
      ],
    });
    await waitFor(() => expect(toast).toHaveBeenCalledWith("调用顺序更新失败：Error: route down"));
    expect(logToConsole).toHaveBeenCalledWith(
      "error",
      "更新调用顺序失败",
      expect.objectContaining({ route: "default" })
    );
  });

  it("persists a route member session reuse priority on blur", async () => {
    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];
    const priorityMutation = {
      mutateAsync: vi.fn().mockResolvedValue({ provider_id: 1, session_reuse_priority: 75 }),
    };

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1, session_reuse_priority: 0 }],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useDefaultRouteProviderSetSessionReusePriorityMutation).mockReturnValue(
      priorityMutation as any
    );

    renderWithQuery(<ProvidersView activeCli="claude" setActiveCli={vi.fn()} />);

    const input = screen.getByRole("spinbutton", { name: "P1 的会话复用优先级" });
    fireEvent.change(input, { target: { value: "75" } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(priorityMutation.mutateAsync).toHaveBeenCalledWith({
        cliKey: "claude",
        providerId: 1,
        sessionReusePriority: 75,
      });
    });
    expect(toast).toHaveBeenCalledWith("会话复用优先级已更新");
  });

  it("manages sort mode CRUD, member changes, route persistence, and activation confirmation", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(logToConsole).mockClear();

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewaySessionsListQuery).mockReturnValue({
      data: [{ id: 1, cli_key: "claude" }],
      isFetching: false,
    } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }],
      isFetching: false,
    } as any);
    vi.mocked(useSortModesListQuery).mockReturnValue({
      data: [{ id: 10, mode_uuid: "11111111-1111-4111-8111-111111111111", name: "Review", created_at: 1, updated_at: 1 }],
      isLoading: false,
    } as any);
    vi.mocked(useSortModeActiveListQuery).mockReturnValue({
      data: [{ cli_key: "claude", mode_id: null }],
      isLoading: false,
    } as any);
    vi.mocked(useSortModeProvidersListQuery).mockReturnValue({
      data: [{ provider_id: 1, enabled: true }],
      isFetching: false,
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const createMode = vi.fn().mockResolvedValue({ id: 20, name: "New Mode" });
    const renameMode = vi.fn().mockResolvedValue({ id: 10, name: "Renamed" });
    const deleteMode = vi.fn().mockResolvedValue(true);
    const activeSet = vi.fn().mockResolvedValue({ cli_key: "claude", mode_id: 10 });
    const modeSetOrder = vi
      .fn()
      .mockResolvedValueOnce([
        { provider_id: 1, enabled: true },
        { provider_id: 2, enabled: true },
      ])
      .mockRejectedValueOnce(new Error("mode order down"));
    const modeSetEnabled = vi
      .fn()
      .mockRejectedValueOnce(new Error("member down"))
      .mockResolvedValueOnce({ provider_id: 1, enabled: false });
    vi.mocked(useSortModeCreateMutation).mockReturnValue({ mutateAsync: createMode } as any);
    vi.mocked(useSortModeRenameMutation).mockReturnValue({ mutateAsync: renameMode } as any);
    vi.mocked(useSortModeDeleteMutation).mockReturnValue({ mutateAsync: deleteMode } as any);
    vi.mocked(useSortModeActiveSetMutation).mockReturnValue({ mutateAsync: activeSet } as any);
    vi.mocked(useSortModeProvidersSetOrderMutation).mockReturnValue({
      mutateAsync: modeSetOrder,
    } as any);
    vi.mocked(useSortModeProviderSetEnabledMutation).mockReturnValue({
      mutateAsync: modeSetEnabled,
    } as any);

    const { result } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    act(() => {
      result.current.setCreateModeDialogOpen(true);
      result.current.setCreateModeName("  New Mode  ");
    });
    await act(async () => {
      await result.current.createSortMode();
    });
    expect(createMode).toHaveBeenCalledWith({ name: "New Mode" });
    expect(toast).toHaveBeenCalledWith("排序模板已创建");

    act(() => {
      result.current.selectRouteDraft("mode:10");
    });
    await waitFor(() => expect(result.current.selectedSortMode?.id).toBe(10));

    act(() => {
      result.current.setRenameModeDialogOpen(true);
      result.current.setRenameModeName("  Renamed  ");
    });
    await act(async () => {
      await result.current.renameSortMode();
    });
    expect(renameMode).toHaveBeenCalledWith({ modeId: 10, name: "Renamed" });
    expect(toast).toHaveBeenCalledWith("排序模板已更新");

    act(() => {
      result.current.addProviderToCurrentRoute(2);
    });
    await waitFor(() => expect(modeSetOrder).toHaveBeenCalledTimes(1));
    expect(modeSetOrder).toHaveBeenNthCalledWith(1, {
      modeId: 10,
      modeUuid: "11111111-1111-4111-8111-111111111111",
      cliKey: "claude",
      orderedProviderIds: [1, 2],
    });
    expect(toast).toHaveBeenCalledWith("模板调用顺序已更新");

    await act(async () => {
      await result.current.setRouteProviderEnabled(1, false);
    });
    expect(modeSetEnabled).toHaveBeenNthCalledWith(1, {
      modeId: 10,
      modeUuid: "11111111-1111-4111-8111-111111111111",
      cliKey: "claude",
      providerId: 1,
      enabled: false,
    });
    expect(toast).toHaveBeenCalledWith("模板成员状态更新失败：Error: member down");

    await act(async () => {
      await result.current.setRouteProviderEnabled(1, false);
    });
    expect(modeSetEnabled).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledWith("模板成员已关闭");

    act(() => {
      result.current.removeProviderFromCurrentRoute(1);
    });
    await waitFor(() => expect(modeSetOrder).toHaveBeenCalledTimes(2));
    expect(toast).toHaveBeenCalledWith("调用顺序更新失败：Error: mode order down");

    act(() => {
      result.current.setCurrentRouteActive();
    });
    await waitFor(() =>
      expect(result.current.pendingRouteActivation).toEqual(
        expect.objectContaining({ cliKey: "claude", modeId: 10, activeSessionCount: 1 })
      )
    );
    act(() => {
      result.current.confirmPendingRouteActivation();
    });
    await waitFor(() => expect(activeSet).toHaveBeenCalledWith({ cliKey: "claude", modeId: 10 }));
    expect(toast).toHaveBeenCalledWith("已激活：Review");

    act(() => {
      result.current.setDeleteModeTarget({ id: 10, mode_uuid: "11111111-1111-4111-8111-111111111111", name: "Review", created_at: 1, updated_at: 1 });
    });
    await act(async () => {
      await result.current.deleteSortMode();
    });
    expect(deleteMode).toHaveBeenCalledWith({
      modeId: 10,
      modeUuid: "11111111-1111-4111-8111-111111111111",
    });
    expect(toast).toHaveBeenCalledWith("排序模板已删除");
  });

  it("covers hook setter callbacks, empty guards, and provider filters", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(providerDuplicate).mockResolvedValueOnce(null as any);

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "Alpha Relay",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
        tags: ["prod"],
      },
      {
        id: 2,
        cli_key: "codex",
        name: "Beta Gateway",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
        tags: ["stage"],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: providers,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }, { provider_id: 99 }],
      isFetching: false,
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const { result } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    expect(result.current.callableRouteCount).toBe(1);

    act(() => {
      result.current.setProviderSearch((current) => `${current}alpha`);
      result.current.setSelectedTags((current) => new Set([...current, "prod"]));
      result.current.setCreateDialogState(
        (current) => current ?? { cliKey: "claude", initialValues: null }
      );
      result.current.setEditTarget((current) => current ?? providers[0]);
      result.current.setDeleteTarget((current) => current ?? providers[0]);
      result.current.setCreateModeDialogOpen((open) => open);
      result.current.setCreateModeName((name) => `${name}   `);
      result.current.setRenameModeDialogOpen((open) => open);
      result.current.setRenameModeName((name) => `${name}   `);
      result.current.selectRouteDraft("mode:not-a-number");
      result.current.selectRouteDraft("default");
      result.current.handleDragEnd({ active: { id: 2 }, over: { id: 1 } } as any);
      result.current.confirmPendingRouteActivation();
      result.current.removeProviderFromCurrentRoute(3);
    });

    expect(result.current.filteredProviders.map((provider) => provider.name)).toEqual([
      "Alpha Relay",
    ]);

    await act(async () => {
      await result.current.createSortMode();
      await result.current.renameSortMode();
      await result.current.deleteSortMode();
      await result.current.duplicateProvider(providers[0]);
    });

    expect(providerDuplicate).toHaveBeenCalledWith(1);
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining("已复制 Provider"));
  });

  it("activates the default route directly and guards duplicate activation attempts", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(logToConsole).mockClear();

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewaySessionsListQuery).mockReturnValue({
      data: [],
      isFetching: false,
    } as any);
    vi.mocked(useSortModeActiveListQuery).mockReturnValue({
      data: [{ cli_key: "claude", mode_id: 10 }],
      isLoading: false,
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    let resolveActivation: (value: unknown) => void = () => {
      throw new Error("resolveActivation not set");
    };
    const activationPromise = new Promise((resolve) => {
      resolveActivation = resolve;
    });
    const activeSet = vi.fn().mockReturnValueOnce(activationPromise);
    vi.mocked(useSortModeActiveSetMutation).mockReturnValue({ mutateAsync: activeSet } as any);

    const { result, rerender } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    act(() => {
      result.current.setCurrentRouteActive();
      result.current.setCurrentRouteActive();
    });

    expect(activeSet).toHaveBeenCalledTimes(1);
    expect(activeSet).toHaveBeenCalledWith({ cliKey: "claude", modeId: null });

    await act(async () => {
      resolveActivation({ cli_key: "claude", mode_id: null });
      await activationPromise;
    });
    expect(toast).toHaveBeenCalledWith("已切回：Default");

    vi.mocked(useSortModeActiveListQuery).mockReturnValue({
      data: [{ cli_key: "claude", mode_id: null }],
      isLoading: false,
    } as any);
    rerender();

    act(() => {
      result.current.setCurrentRouteActive();
    });
    expect(activeSet).toHaveBeenCalledTimes(1);
  });

  it("reports direct route activation failures", async () => {
    vi.mocked(toast).mockClear();
    vi.mocked(logToConsole).mockClear();

    vi.mocked(useProvidersListQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewaySessionsListQuery).mockReturnValue({
      data: [],
      isFetching: false,
    } as any);
    vi.mocked(useSortModeActiveListQuery).mockReturnValue({
      data: [{ cli_key: "claude", mode_id: 10 }],
      isLoading: false,
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    const activeSet = vi.fn().mockRejectedValue(new Error("activation down"));
    vi.mocked(useSortModeActiveSetMutation).mockReturnValue({ mutateAsync: activeSet } as any);

    const { result } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    act(() => {
      result.current.setCurrentRouteActive();
    });

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("切换排序模板失败：Error: activation down")
    );
    expect(logToConsole).toHaveBeenCalledWith(
      "error",
      "切换排序模板失败",
      expect.objectContaining({ cli: "claude", mode_id: null })
    );
  });

  it("guards mode route persistence while a save is already running", async () => {
    vi.mocked(toast).mockClear();

    const providers = [
      {
        id: 1,
        cli_key: "claude",
        name: "P1",
        enabled: true,
        base_urls: ["https://a"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
      {
        id: 2,
        cli_key: "claude",
        name: "P2",
        enabled: true,
        base_urls: ["https://b"],
        base_url_mode: "order",
        cost_multiplier: 1,
        claude_models: {},
        custom_headers: [],
      },
    ] as any[];

    vi.mocked(useProvidersListQuery).mockReturnValue({ data: providers, isFetching: false } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useDefaultRouteProvidersQuery).mockReturnValue({
      data: [{ provider_id: 1 }],
      isFetching: false,
    } as any);
    vi.mocked(useSortModesListQuery).mockReturnValue({
      data: [{ id: 10, mode_uuid: "11111111-1111-4111-8111-111111111111", name: "Review", created_at: 1, updated_at: 1 }],
      isLoading: false,
    } as any);
    vi.mocked(useSortModeProvidersListQuery).mockReturnValue({
      data: [{ provider_id: 1, enabled: true }],
      isFetching: false,
    } as any);
    vi.mocked(useProviderSetEnabledMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProviderDeleteMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useProvidersReorderMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitResetCliMutation).mockReturnValue({ mutateAsync: vi.fn() } as any);

    let resolveModeOrder: (rows: any[]) => void = () => {
      throw new Error("resolveModeOrder not set");
    };
    const modeOrderPromise = new Promise<any[]>((resolve) => {
      resolveModeOrder = resolve;
    });
    const modeSetOrder = vi.fn().mockReturnValue(modeOrderPromise);
    const modeSetEnabled = vi.fn();
    vi.mocked(useSortModeProvidersSetOrderMutation).mockReturnValue({
      mutateAsync: modeSetOrder,
    } as any);
    vi.mocked(useSortModeProviderSetEnabledMutation).mockReturnValue({
      mutateAsync: modeSetEnabled,
    } as any);

    const { result } = renderHook(() => useProvidersViewDataModel("claude"), {
      wrapper: queryWrapper(),
    });

    act(() => {
      result.current.selectRouteDraft("mode:10");
    });
    await waitFor(() =>
      expect(result.current.routeDraftSelection).toEqual({ kind: "mode", modeId: 10 })
    );

    act(() => {
      result.current.addProviderToCurrentRoute(2);
      result.current.removeProviderFromCurrentRoute(1);
    });
    await waitFor(() => expect(modeSetOrder).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.setRouteProviderEnabled(1, false);
    });
    expect(modeSetEnabled).not.toHaveBeenCalled();

    await act(async () => {
      resolveModeOrder([
        { provider_id: 1, enabled: true },
        { provider_id: 2, enabled: true },
      ]);
      await modeOrderPromise;
    });
    expect(toast).toHaveBeenCalledWith("模板调用顺序已更新");
  });
});
