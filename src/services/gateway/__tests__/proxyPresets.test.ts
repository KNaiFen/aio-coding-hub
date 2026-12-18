import { beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "../../../generated/bindings";
import { logToConsole } from "../../consoleLog";
import {
  DEFAULT_PROXY_BYPASS_RULES,
  formatBypassRulesText,
  MAX_BYPASS_RULES_PER_PRESET,
  parseBypassRulesText,
  proxyConfigGet,
  proxyPresetDelete,
  proxyPresetDetectExitIp,
  proxyPresetDuplicate,
  proxyPresetTestConnection,
  proxyPresetUpsert,
  proxyRoutingDefaultsSet,
  validateProxyAddressAndCredentials,
  validateProxyPresetDraft,
  type ProxyConfigView,
} from "../proxyPresets";

vi.mock("../../../generated/bindings", async () => {
  const actual = await vi.importActual<typeof import("../../../generated/bindings")>(
    "../../../generated/bindings"
  );
  return {
    ...actual,
    commands: {
      ...actual.commands,
      proxyConfigGet: vi.fn(),
      proxyPresetUpsert: vi.fn(),
      proxyPresetDuplicate: vi.fn(),
      proxyPresetDelete: vi.fn(),
      proxyRoutingDefaultsSet: vi.fn(),
      proxyPresetTestConnection: vi.fn(),
      proxyPresetDetectExitIp: vi.fn(),
    },
  };
});

vi.mock("../../consoleLog", async () => {
  const actual = await vi.importActual<typeof import("../../consoleLog")>("../../consoleLog");
  return {
    ...actual,
    logToConsole: vi.fn(),
  };
});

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

describe("services/gateway/proxyPresets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("parses and formats bypass rules with trimming and case-insensitive dedupe", () => {
    const parsed = parseBypassRulesText(
      " localhost , 127.0.0.1;\nLOCALHOST\n*.Local\r\n192.168.0.0/16 \n"
    );
    expect(parsed).toEqual(["localhost", "127.0.0.1", "*.Local", "192.168.0.0/16"]);
    expect(formatBypassRulesText(parsed)).toBe("localhost\n127.0.0.1\n*.Local\n192.168.0.0/16");
  });

  it("validates proxy URLs, inline credentials, auth rules, and SOCKS5 byte limits", () => {
    expect(
      validateProxyAddressAndCredentials({
        proxyUrl: "",
        username: "",
        passwordUpdate: { mode: "clear" },
      })
    ).toBe("代理地址不能为空");

    expect(
      validateProxyAddressAndCredentials({
        proxyUrl: "ftp://proxy.example.com:21",
        username: "",
        passwordUpdate: { mode: "clear" },
      })
    ).toBe("代理协议仅支持 http / https / socks5 / socks5h");

    expect(
      validateProxyAddressAndCredentials({
        proxyUrl: "http://user:pass@127.0.0.1:7890",
        username: "",
        passwordUpdate: { mode: "clear" },
      })
    ).toContain("内联用户名或密码");

    expect(
      validateProxyAddressAndCredentials({
        proxyUrl: "http://127.0.0.1:0",
        username: "",
        passwordUpdate: { mode: "clear" },
      })
    ).toBe("代理端口不能为 0");

    expect(
      validateProxyAddressAndCredentials({
        proxyUrl: "http://127.0.0.1:7890",
        username: "",
        passwordUpdate: { mode: "replace", value: "secret" },
      })
    ).toBe("配置代理密码时必须填写用户名");

    expect(
      validateProxyAddressAndCredentials({
        proxyUrl: "socks5h://127.0.0.1:7890",
        username: "a".repeat(256),
        passwordUpdate: { mode: "clear" },
      })
    ).toContain("255 字节");

    expect(
      validateProxyAddressAndCredentials({
        proxyUrl: "socks5h://127.0.0.1:7890",
        username: "proxy-user",
        passwordUpdate: { mode: "preserve" },
        passwordConfigured: true,
      })
    ).toBeNull();
  });

  it("validates preset name and bypass rule bounds", () => {
    expect(
      validateProxyPresetDraft({
        name: "   ",
        proxyUrl: "http://127.0.0.1:7890",
        username: "",
        passwordUpdate: { mode: "clear" },
        bypassRules: [],
      })
    ).toBe("预设名称不能为空");

    expect(
      validateProxyPresetDraft({
        name: "Local",
        proxyUrl: "http://127.0.0.1:7890",
        username: "",
        passwordUpdate: { mode: "clear" },
        bypassRules: Array.from(
          { length: MAX_BYPASS_RULES_PER_PRESET + 1 },
          (_, index) => `host-${index}.local`
        ),
      })
    ).toContain(`${MAX_BYPASS_RULES_PER_PRESET}`);

    expect(
      validateProxyPresetDraft({
        name: "Local",
        proxyUrl: "http://127.0.0.1:7890",
        username: "",
        passwordUpdate: { mode: "clear" },
        bypassRules: ["localhost", "127.0.0.1"],
      })
    ).toBeNull();
  });

  it("wraps all 7 proxy preset IPC commands cleanly", async () => {
    const config = makeConfig();
    vi.mocked(commands.proxyConfigGet).mockResolvedValueOnce({ status: "ok", data: config });
    vi.mocked(commands.proxyPresetUpsert).mockResolvedValueOnce({ status: "ok", data: config });
    vi.mocked(commands.proxyPresetDuplicate).mockResolvedValueOnce({ status: "ok", data: config });
    vi.mocked(commands.proxyPresetDelete).mockResolvedValueOnce({
      status: "ok",
      data: { deleted: true, config, blockedReferences: null },
    });
    vi.mocked(commands.proxyRoutingDefaultsSet).mockResolvedValueOnce({
      status: "ok",
      data: config,
    });
    vi.mocked(commands.proxyPresetTestConnection).mockResolvedValueOnce({
      status: "ok",
      data: null,
    });
    vi.mocked(commands.proxyPresetDetectExitIp).mockResolvedValueOnce({
      status: "ok",
      data: "203.0.113.42",
    });

    await expect(proxyConfigGet()).resolves.toEqual(config);
    await expect(
      proxyPresetUpsert({
        presetUuid: null,
        name: "日本节点",
        proxyUrl: "socks5h://127.0.0.1:7890",
        username: "",
        password: { mode: "clear" },
        bypassRules: ["localhost"],
      })
    ).resolves.toEqual(config);
    await expect(proxyPresetDuplicate("preset-1")).resolves.toEqual(config);
    await expect(proxyPresetDelete("preset-1")).resolves.toEqual({
      deleted: true,
      config,
      blockedReferences: null,
    });
    await expect(
      proxyRoutingDefaultsSet({
        defaultUpstreamProxyUuid: null,
        appSelfProxyMode: "follow_default",
        appSelfProxyPresetUuid: null,
      })
    ).resolves.toEqual(config);
    await expect(
      proxyPresetTestConnection({
        presetUuid: "preset-1",
        proxyUrl: null,
        username: null,
        password: null,
      })
    ).resolves.toBeNull();
    await expect(
      proxyPresetDetectExitIp({
        presetUuid: "preset-1",
        proxyUrl: null,
        username: null,
        password: null,
      })
    ).resolves.toBe("203.0.113.42");
  });

  it("redacts proxy credentials from console error logs on upsert and diagnostics failure", async () => {
    vi.mocked(commands.proxyPresetUpsert).mockResolvedValueOnce({
      status: "error",
      error: "SEC_INVALID_INPUT: invalid proxy",
    });

    await expect(
      proxyPresetUpsert({
        presetUuid: null,
        name: "Secret Proxy",
        proxyUrl: "http://127.0.0.1:7890",
        username: "secret-user",
        password: { mode: "replace", value: "top-secret-password" },
        bypassRules: [],
      })
    ).rejects.toThrow("SEC_INVALID_INPUT");

    vi.mocked(commands.proxyPresetTestConnection).mockResolvedValueOnce({
      status: "error",
      error: "NETWORK_ERROR: connect failed",
    });

    await expect(
      proxyPresetTestConnection({
        presetUuid: null,
        proxyUrl: "http://127.0.0.1:7890",
        username: "diag-user",
        password: { mode: "replace", value: "diag-secret-pass" },
      })
    ).rejects.toThrow("NETWORK_ERROR");

    const serializedLogs = JSON.stringify(vi.mocked(logToConsole).mock.calls);
    expect(serializedLogs).not.toContain("secret-user");
    expect(serializedLogs).not.toContain("top-secret-password");
    expect(serializedLogs).not.toContain("diag-user");
    expect(serializedLogs).not.toContain("diag-secret-pass");
  });
});
