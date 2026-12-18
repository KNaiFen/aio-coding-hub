import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  DEFAULT_PROXY_BYPASS_RULES,
  proxyConfigGet,
  proxyPresetDelete,
  proxyPresetDetectExitIp,
  proxyPresetDuplicate,
  proxyPresetTestConnection,
  proxyPresetUpsert,
  proxyRoutingDefaultsSet,
  type ProxyConfigView,
  type ProxyPresetView,
} from "../../../../services/gateway/proxyPresets";
import { createTestQueryClient } from "../../../../test/utils/reactQuery";
import { GatewayPolicyProxyTab } from "../ProxyManagementTab";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../../../services/consoleLog", () => ({ logToConsole: vi.fn() }));
vi.mock("../../../../services/gateway/proxyPresets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../services/gateway/proxyPresets")>();
  return {
    ...actual,
    proxyConfigGet: vi.fn(),
    proxyPresetUpsert: vi.fn(),
    proxyPresetDuplicate: vi.fn(),
    proxyPresetDelete: vi.fn(),
    proxyRoutingDefaultsSet: vi.fn(),
    proxyPresetTestConnection: vi.fn(),
    proxyPresetDetectExitIp: vi.fn(),
  };
});

function makePreset(overrides: Partial<ProxyPresetView> = {}): ProxyPresetView {
  return {
    presetUuid: "preset-jp",
    name: "日本节点",
    proxyUrl: "socks5h://127.0.0.1:7890",
    username: "",
    passwordConfigured: false,
    bypassRules: [...DEFAULT_PROXY_BYPASS_RULES],
    blockedSelfLoop: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function makeConfig(overrides: Partial<ProxyConfigView> = {}): ProxyConfigView {
  return {
    presets: [],
    routingDefaults: {
      defaultUpstreamProxyUuid: null,
      appSelfProxyMode: "direct",
      appSelfProxyPresetUuid: null,
    },
    migrationWarning: null,
    defaultBypassRules: [...DEFAULT_PROXY_BYPASS_RULES],
    ...overrides,
  };
}

function renderProxyTab() {
  const client = createTestQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <GatewayPolicyProxyTab />
    </QueryClientProvider>
  );
}

describe("cli-manager/ProxyManagementTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders empty state and migration warning banner", async () => {
    vi.mocked(proxyConfigGet).mockResolvedValueOnce(
      makeConfig({ migrationWarning: "旧版代理地址协议不受支持，已保持直连。" })
    );

    renderProxyTab();

    expect(await screen.findByText("旧版代理配置未能自动迁移")).toBeInTheDocument();
    expect(screen.getByText("旧版代理地址协议不受支持，已保持直连。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新建第一条预设" })).toBeInTheDocument();
  });

  it("updates default upstream and app-self routing selections", async () => {
    const preset = makePreset();
    const initial = makeConfig({ presets: [preset] });
    const afterDefault = makeConfig({
      presets: [preset],
      routingDefaults: {
        defaultUpstreamProxyUuid: preset.presetUuid,
        appSelfProxyMode: "direct",
        appSelfProxyPresetUuid: null,
      },
    });
    const afterSelf = makeConfig({
      presets: [preset],
      routingDefaults: {
        defaultUpstreamProxyUuid: preset.presetUuid,
        appSelfProxyMode: "follow_default",
        appSelfProxyPresetUuid: null,
      },
    });

    vi.mocked(proxyConfigGet)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(afterDefault)
      .mockResolvedValue(afterSelf);
    vi.mocked(proxyRoutingDefaultsSet)
      .mockResolvedValueOnce(afterDefault)
      .mockResolvedValueOnce(afterSelf);

    renderProxyTab();

    const defaultSelect = await screen.findByLabelText("上游默认代理");
    fireEvent.change(defaultSelect, { target: { value: preset.presetUuid } });

    await waitFor(() =>
      expect(proxyRoutingDefaultsSet).toHaveBeenCalledWith({
        defaultUpstreamProxyUuid: preset.presetUuid,
        appSelfProxyMode: "direct",
        appSelfProxyPresetUuid: null,
      })
    );
    expect(toast.success).toHaveBeenCalledWith("上游默认代理已更新");

    const appSelfSelect = screen.getByLabelText("AIO 自身代理");
    fireEvent.change(appSelfSelect, { target: { value: "follow_default" } });

    await waitFor(() =>
      expect(proxyRoutingDefaultsSet).toHaveBeenLastCalledWith({
        defaultUpstreamProxyUuid: preset.presetUuid,
        appSelfProxyMode: "follow_default",
        appSelfProxyPresetUuid: null,
      })
    );
    expect(toast.success).toHaveBeenCalledWith("AIO 自身代理已更新");
  });

  it("prefills default local bypass rules when creating a preset and blocks inline credentials", async () => {
    const created = makePreset({ presetUuid: "preset-new", name: "本地 Clash" });
    const afterCreate = makeConfig({ presets: [created] });

    vi.mocked(proxyConfigGet).mockResolvedValueOnce(makeConfig()).mockResolvedValue(afterCreate);
    vi.mocked(proxyPresetUpsert).mockResolvedValueOnce(afterCreate);

    renderProxyTab();

    fireEvent.click(await screen.findByRole("button", { name: "新建预设" }));

    const dialog = within(screen.getByRole("dialog"));
    const bypassTextarea = dialog.getByLabelText("不走代理的地址（Bypass）") as HTMLTextAreaElement;
    expect(bypassTextarea.value).toContain("localhost");
    expect(bypassTextarea.value).toContain("127.0.0.1");
    expect(bypassTextarea.value).toContain("192.168.0.0/16");

    fireEvent.change(dialog.getByLabelText("预设名称"), { target: { value: "本地 Clash" } });
    fireEvent.change(dialog.getByLabelText("代理地址"), {
      target: { value: "http://user:pass@127.0.0.1:7890" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "创建预设" }));

    expect(dialog.getByRole("alert")).toHaveTextContent("内联用户名或密码");
    expect(proxyPresetUpsert).not.toHaveBeenCalled();

    fireEvent.change(dialog.getByLabelText("代理地址"), {
      target: { value: "http://127.0.0.1:7890" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "创建预设" }));

    await waitFor(() =>
      expect(proxyPresetUpsert).toHaveBeenCalledWith({
        presetUuid: null,
        name: "本地 Clash",
        proxyUrl: "http://127.0.0.1:7890",
        username: "",
        password: { mode: "clear" },
        bypassRules: [...DEFAULT_PROXY_BYPASS_RULES],
      })
    );
  });

  it("supports row diagnostics, duplication, and shows blocked deletion references", async () => {
    const preset = makePreset({
      blockedSelfLoop: "代理地址指向当前 AIO 网关监听地址，已拦截自循环。",
    });
    const config = makeConfig({
      presets: [preset],
      routingDefaults: {
        defaultUpstreamProxyUuid: preset.presetUuid,
        appSelfProxyMode: "preset",
        appSelfProxyPresetUuid: preset.presetUuid,
      },
    });
    vi.mocked(proxyConfigGet).mockResolvedValue(config);
    vi.mocked(proxyPresetTestConnection).mockResolvedValueOnce(null);
    vi.mocked(proxyPresetDetectExitIp).mockResolvedValueOnce("198.51.100.7");
    vi.mocked(proxyPresetDuplicate).mockResolvedValueOnce(config);
    vi.mocked(proxyPresetDelete).mockResolvedValueOnce({
      deleted: false,
      config: null,
      blockedReferences: {
        isDefaultUpstream: true,
        isAppSelf: true,
        providers: [
          { providerId: 3, cliKey: "claude", name: "Anthropic Prod", enabled: true },
          { providerId: 4, cliKey: "codex", name: "Codex Backup", enabled: false },
        ],
      },
    });

    renderProxyTab();

    expect(await screen.findByText("自环阻断")).toBeInTheDocument();
    expect(screen.getByText(/指向当前 AIO 网关监听地址/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "测试" }));
    await waitFor(() => expect(screen.getByText("连接正常")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "测 IP" }));
    await waitFor(() => expect(screen.getByText("出口 198.51.100.7")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "复制 日本节点" }));
    await waitFor(() => expect(proxyPresetDuplicate).toHaveBeenCalledWith("preset-jp"));

    fireEvent.click(screen.getByRole("button", { name: "删除 日本节点" }));
    await waitFor(() => expect(proxyPresetDelete).toHaveBeenCalledWith("preset-jp"));

    const blockedDialog = within(await screen.findByRole("dialog"));
    expect(blockedDialog.getByText("无法删除「日本节点」")).toBeInTheDocument();
    expect(blockedDialog.getByText("上游默认代理")).toBeInTheDocument();
    expect(blockedDialog.getByText("AIO 自身代理")).toBeInTheDocument();
    expect(blockedDialog.getByText("Anthropic Prod")).toBeInTheDocument();
    expect(blockedDialog.getByText("Codex Backup")).toBeInTheDocument();
    expect(blockedDialog.getByText("已停用")).toBeInTheDocument();
  });
});
