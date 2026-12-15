import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { toast } from "sonner";
import { createTestAppSettings } from "../../test/fixtures/settings";
import { createTestQueryClient } from "../../test/utils/reactQuery";
import { setTauriRuntime } from "../../test/utils/tauriRuntime";
import type { HomeOverviewPanelProps } from "../../components/home/HomeOverviewPanel";
import { HomePage } from "../HomePage";
import { logToConsole } from "../../services/consoleLog";
import { gatewayKeys } from "../../query/keys";
import {
  useGatewayCircuitResetProviderMutation,
  useGatewayCircuitStatusQuery,
  useGatewaySessionsListQuery,
} from "../../query/gateway";
import { useProvidersListQuery } from "../../query/providers";
import {
  useRequestAttemptLogsByTraceIdQuery,
  useRequestLogDetailQuery,
  useRequestLogsListAllQuery,
} from "../../query/requestLogs";
import { useUsageHourlySeriesQuery } from "../../query/usage";
import { useProviderLimitUsageV1Query } from "../../query/providerLimitUsage";
import { settingsGet } from "../../services/settings/settings";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/consoleLog", () => ({ logToConsole: vi.fn() }));

const refreshStats = vi.hoisted(() => vi.fn());
vi.mock("../home/hooks/useHomeOverviewStats", () => ({
  useHomeOverviewStats: () => ({ refreshStats }),
}));

vi.mock(import("../../services/settings/settings"), async (importOriginal) => ({
  ...(await importOriginal()),
  settingsGet: vi.fn(),
}));

vi.mock(import("../../services/gateway/activeRequests"), async (importOriginal) => ({
  ...(await importOriginal()),
  activeRequestLogsSnapshot: async () => [],
}));

vi.mock("../../components/home/HomeOverviewPanel", () => ({
  HomeOverviewPanel: (props: HomeOverviewPanelProps) => {
    const {
      onRefreshRequestLogs,
      onSelectLogId,
      devPreviewEnabled,
      displayOptions,
      openCircuits,
      onResetCircuitProvider,
    } = props;

    return (
      <div>
        <div>dev-preview:{String(devPreviewEnabled)}</div>
        <div>show-usage:{String(displayOptions?.usage)}</div>
        <div>open-circuits:{openCircuits.length}</div>
        <button type="button" onClick={() => onResetCircuitProvider(1)}>
          reset-1
        </button>
        <button type="button" onClick={() => onResetCircuitProvider(2)}>
          reset-2
        </button>
        <button type="button" onClick={() => onResetCircuitProvider(3)}>
          reset-3
        </button>
        <button type="button" onClick={() => onRefreshRequestLogs()}>
          refresh-logs
        </button>
        <button type="button" onClick={() => onSelectLogId(123)}>
          select-log
        </button>
      </div>
    );
  },
}));

vi.mock("../../components/home/HomeTokenCostPanel", () => ({
  HomeTokenCostPanel: ({ devPreviewEnabled }: any) => (
    <div>
      <div>token-cost-panel</div>
      <div>token-preview:{String(devPreviewEnabled)}</div>
    </div>
  ),
}));

vi.mock("../../components/home/RequestLogDetailDialog", () => ({
  RequestLogDetailDialog: ({ selectedLogId, selectedLogLoading, attemptLogsLoading }: any) => (
    <div>
      <div>selected:{String(selectedLogId)}</div>
      <div>selLoading:{String(selectedLogLoading)}</div>
      <div>attemptLoading:{String(attemptLogsLoading)}</div>
    </div>
  ),
}));

vi.mock("../../hooks/useWindowForeground", () => ({
  useWindowForeground: ({ enabled, onForeground }: any) => {
    if (enabled) onForeground();
  },
}));

vi.mock("../../services/gateway/traceStore", () => ({ useTraceStore: () => ({ traces: [] }) }));

vi.mock("../../query/gateway", async () => {
  const actual = await vi.importActual<typeof import("../../query/gateway")>("../../query/gateway");
  return {
    ...actual,
    useGatewayCircuitResetProviderMutation: vi.fn(),
    useGatewayCircuitStatusQuery: vi.fn(),
    useGatewaySessionsListQuery: vi.fn(),
  };
});

vi.mock("../../query/providers", async () => {
  const actual =
    await vi.importActual<typeof import("../../query/providers")>("../../query/providers");
  return { ...actual, useProvidersListQuery: vi.fn() };
});

vi.mock("../../query/requestLogs", async () => {
  const actual =
    await vi.importActual<typeof import("../../query/requestLogs")>("../../query/requestLogs");
  return {
    ...actual,
    useRequestLogsListAllQuery: vi.fn(),
    useRequestLogDetailQuery: vi.fn(),
    useRequestAttemptLogsByTraceIdQuery: vi.fn(),
  };
});

vi.mock("../../query/usage", async () => {
  const actual = await vi.importActual<typeof import("../../query/usage")>("../../query/usage");
  return { ...actual, useUsageHourlySeriesQuery: vi.fn() };
});

vi.mock("../../query/providerLimitUsage", async () => {
  const actual = await vi.importActual<typeof import("../../query/providerLimitUsage")>(
    "../../query/providerLimitUsage"
  );
  return { ...actual, useProviderLimitUsageV1Query: vi.fn() };
});

function renderWithProviders(client: any, element: ReactElement) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>
  );
}

function mockHomePageBaseQueries() {
  vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
    mutateAsync: vi.fn(),
  } as any);
  vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({ data: null } as any);
  vi.mocked(useProvidersListQuery).mockReturnValue({ data: null } as any);

  vi.mocked(useUsageHourlySeriesQuery).mockReturnValue({
    data: null,
    isFetching: false,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useGatewaySessionsListQuery).mockReturnValue({ data: null, isLoading: false } as any);
  vi.mocked(useRequestLogsListAllQuery).mockReturnValue({
    data: [],
    isLoading: false,
    isFetching: false,
    refetch: vi.fn(),
  } as any);

  vi.mocked(useRequestLogDetailQuery).mockReturnValue({ data: null, isFetching: false } as any);
  vi.mocked(useRequestAttemptLogsByTraceIdQuery).mockReturnValue({
    data: [],
    isFetching: false,
  } as any);

  vi.mocked(useProviderLimitUsageV1Query).mockReturnValue({
    data: null,
    isLoading: false,
    isFetching: false,
    refetch: vi.fn(),
  } as any);

}

describe("pages/HomePage", () => {
  beforeEach(() => {
    localStorage.removeItem("devPreview.enabled");
    vi.mocked(settingsGet).mockResolvedValue(createTestAppSettings());
    vi.mocked(useProviderLimitUsageV1Query).mockReturnValue({
      data: null,
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
  });

  it("covers circuit auto refresh, provider reset, and manual log refresh", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-02-01T00:00:00Z"));
      setTauriRuntime();

      const client = createTestQueryClient();
      const invalidateSpy = vi.spyOn(client, "invalidateQueries");

      const resetMutation = { mutateAsync: vi.fn() };
      resetMutation.mutateAsync
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(new Error("reset boom"));
      vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue(resetMutation as any);

      const nowUnix = Math.floor(Date.now() / 1000);
      vi.mocked(useGatewayCircuitStatusQuery).mockImplementation((cliKey: any) => {
        if (cliKey === "claude") {
          return {
            data: [
              { provider_id: 1, state: "OPEN", open_until: nowUnix + 5, cooldown_until: null },
            ],
          } as any;
        }
        if (cliKey === "codex") {
          return {
            data: [
              { provider_id: 2, state: "CLOSED", open_until: null, cooldown_until: nowUnix + 10 },
            ],
          } as any;
        }
        if (cliKey === "grok") return { data: [] } as any;
        return {
          data: [
            { provider_id: 3, state: "OPEN", open_until: nowUnix + 1, cooldown_until: nowUnix + 2 },
          ],
        } as any;
      });

      vi.mocked(useProvidersListQuery).mockImplementation((cliKey: any) => {
        if (cliKey === "claude") return { data: [{ id: 1, name: " P1 " }] } as any;
        if (cliKey === "codex") return { data: [{ id: 2, name: "" }] } as any;
        if (cliKey === "grok") return { data: [] } as any;
        return { data: [{ id: 3, name: "P3" }] } as any;
      });

      vi.mocked(useUsageHourlySeriesQuery).mockReturnValue({
        data: [],
        isFetching: false,
        refetch: vi.fn().mockResolvedValue({ error: new Error("u") }),
      } as any);

      vi.mocked(useGatewaySessionsListQuery).mockReturnValue({
        data: [{ cli_key: "claude", session_id: "s1" }],
        isLoading: false,
      } as any);

      const requestLogsRefetch = vi.fn().mockResolvedValue({ error: new Error("r") });
      vi.mocked(useRequestLogsListAllQuery).mockReturnValue({
        data: [],
        isLoading: false,
        isFetching: false,
        refetch: requestLogsRefetch,
      } as any);

      vi.mocked(useRequestLogDetailQuery).mockReturnValue({
        data: { trace_id: "t1" },
        isFetching: true,
      } as any);
      vi.mocked(useRequestAttemptLogsByTraceIdQuery).mockReturnValue({
        data: [],
        isFetching: true,
      } as any);

      renderWithProviders(client, <HomePage />);

      // open circuits derived from mocked circuits
      expect(screen.getByText("open-circuits:3")).toBeInTheDocument();

      // auto refresh timer should invalidate circuits after earliest open_until
      act(() => {
        vi.advanceTimersByTime(2250);
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: gatewayKeys.circuitStatus("gemini"),
      });

      // reset provider success / fail / error
      fireEvent.click(screen.getByRole("button", { name: "reset-1" }));
      await Promise.resolve();
      expect(resetMutation.mutateAsync).toHaveBeenCalledWith({ providerId: 1 });
      expect((toast as any).success).toHaveBeenCalledWith("已解除熔断");

      fireEvent.click(screen.getByRole("button", { name: "reset-2" }));
      await Promise.resolve();
      expect(resetMutation.mutateAsync).toHaveBeenCalledWith({ providerId: 2 });
      expect((toast as any).error).toHaveBeenCalledWith("解除熔断失败");

      fireEvent.click(screen.getByRole("button", { name: "reset-3" }));
      await Promise.resolve();
      expect(resetMutation.mutateAsync).toHaveBeenCalledWith({ providerId: 3 });
      expect(logToConsole).toHaveBeenCalledWith("error", "解除熔断失败", {
        providerId: 3,
        error: "Error: reset boom",
      });

      act(() => {
        vi.advanceTimersByTime(1001);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "refresh-logs" }));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(requestLogsRefetch).toHaveBeenCalled();
      expect(refreshStats).toHaveBeenCalledOnce();

      fireEvent.click(screen.getByRole("tab", { name: "用量" }));
      expect(screen.getByRole("tab", { name: "用量" })).toHaveAttribute("aria-selected", "true");
      fireEvent.click(screen.getByRole("tab", { name: "概览" }));
      await Promise.resolve();
      expect(requestLogsRefetch).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces HALF_OPEN rows as attention circuits on the home overview", () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    mockHomePageBaseQueries();

    vi.mocked(useGatewayCircuitStatusQuery).mockImplementation((cliKey: any) => {
      if (cliKey === "claude") {
        return {
          data: [
            {
              provider_id: 1,
              state: "HALF_OPEN",
              open_until: null,
              cooldown_until: null,
            },
          ],
        } as any;
      }
      return { data: [] } as any;
    });

    vi.mocked(useProvidersListQuery).mockImplementation((cliKey: any) => {
      if (cliKey === "claude") return { data: [{ id: 1, name: "P1" }] } as any;
      return { data: [] } as any;
    });

    renderWithProviders(client, <HomePage />);

    // 半开行进入主页非健康行列表（displayState=half_open），
    // 但不计入不可用（isUnavailable 语义见 useHomeCircuitState 测试）。
    expect(screen.getByText("open-circuits:1")).toBeInTheDocument();
  });

  it("shows only overview and usage tabs by default", () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    mockHomePageBaseQueries();

    renderWithProviders(client, <HomePage />);

    expect(screen.getByRole("tab", { name: "概览" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "花费" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "用量" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "更多" })).not.toBeInTheDocument();
  });

  it("covers null-data branches with the default home tabs", () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockReturnValue({ data: null } as any);
    vi.mocked(useProvidersListQuery).mockReturnValue({ data: null } as any);

    vi.mocked(useUsageHourlySeriesQuery).mockReturnValue({
      data: null,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewaySessionsListQuery).mockReturnValue({ data: null, isLoading: true } as any);
    vi.mocked(useRequestLogsListAllQuery).mockReturnValue({
      data: null,
      isLoading: true,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    vi.mocked(useRequestLogDetailQuery).mockReturnValue({ data: null, isFetching: false } as any);
    vi.mocked(useRequestAttemptLogsByTraceIdQuery).mockReturnValue({
      data: null,
      isFetching: false,
    } as any);

    renderWithProviders(client, <HomePage />);

    expect(screen.getByText("open-circuits:0")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "花费" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "用量" })).toBeInTheDocument();
  });

  it("passes the unified dev preview state to the usage tab", () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    mockHomePageBaseQueries();

    renderWithProviders(client, <HomePage />);

    expect(screen.getByText("dev-preview:false")).toBeInTheDocument();

    const enableButton = screen.getByRole("button", { name: "Dev开启预览数据" });
    fireEvent.click(enableButton);

    expect(screen.getByRole("button", { name: "Dev关闭预览数据" })).toBeInTheDocument();
    expect(screen.getByText("dev-preview:true")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "用量" }));
    expect(screen.getByText("token-preview:true")).toBeInTheDocument();
  });

  it("passes the homepage usage switch to overview", async () => {
    setTauriRuntime();

    const client = createTestQueryClient();
    mockHomePageBaseQueries();

    vi.mocked(settingsGet).mockResolvedValue(createTestAppSettings({ show_home_usage: false }));

    renderWithProviders(client, <HomePage />);

    await waitFor(() => {
      expect(screen.getByText("show-usage:false")).toBeInTheDocument();
    });
  });

  it("refreshes a circuit with no known recovery time after 30 seconds", () => {
    vi.useFakeTimers();
    setTauriRuntime();

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    vi.mocked(useGatewayCircuitResetProviderMutation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as any);
    vi.mocked(useGatewayCircuitStatusQuery).mockImplementation((cliKey: any) => {
      if (cliKey === "claude") return { data: null } as any;
      if (cliKey === "codex") {
        return {
          data: [{ provider_id: 9, state: "OPEN", open_until: null, cooldown_until: null }],
        } as any;
      }
      return { data: [] } as any;
    });
    vi.mocked(useProvidersListQuery).mockReturnValue({ data: null } as any);

    vi.mocked(useUsageHourlySeriesQuery).mockReturnValue({
      data: [],
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useGatewaySessionsListQuery).mockReturnValue({
      data: [{ cli_key: "claude", session_id: "s1" }],
      isLoading: false,
    } as any);

    vi.mocked(useRequestLogsListAllQuery).mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    vi.mocked(useRequestLogDetailQuery).mockReturnValue({ data: null, isFetching: false } as any);
    vi.mocked(useRequestAttemptLogsByTraceIdQuery).mockReturnValue({
      data: [],
      isFetching: false,
    } as any);

    renderWithProviders(client, <HomePage />);

    // rows with open_until=null should fall back to 30s auto refresh
    expect(screen.getByText("open-circuits:1")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: gatewayKeys.circuitStatus("codex"),
    });

    vi.useRealTimers();
  });
});
