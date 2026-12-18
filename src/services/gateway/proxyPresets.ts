import {
  commands,
  type AppSelfProxyMode,
  type ProviderProxyMode,
  type ProviderProxyOverrideInput,
  type ProxyConfigView,
  type ProxyPresetDeleteResult,
  type ProxyPresetDiagnosticInput,
  type ProxyPresetProviderReference,
  type ProxyPresetReferences,
  type ProxyPresetUpsertInput,
  type ProxyPresetView,
  type ProxyRoutingDefaultsInput,
  type SensitiveStringUpdate,
} from "../../generated/bindings";
import { invokeGeneratedIpc, type GeneratedCommandResult } from "../generatedIpc";

export type {
  AppSelfProxyMode,
  ProviderProxyMode,
  ProviderProxyOverrideInput,
  ProxyConfigView,
  ProxyPresetDeleteResult,
  ProxyPresetDiagnosticInput,
  ProxyPresetProviderReference,
  ProxyPresetReferences,
  ProxyPresetUpsertInput,
  ProxyPresetView,
  ProxyRoutingDefaultsInput,
  SensitiveStringUpdate,
};

/**
 * Frontend copies of backend limits (src-tauri/src/domain/proxy_presets/mod.rs).
 * Kept in sync by src/constants/__tests__/crossLayerContracts.test.ts.
 */
export const MAX_PROXY_PRESETS = 64;
export const MAX_PROXY_PRESET_NAME_LEN = 100;
export const MAX_PROXY_URL_LEN = 2048;
export const MAX_PROXY_USERNAME_LEN = 256;
export const MAX_PROXY_PASSWORD_LEN = 4096;
export const MAX_BYPASS_RULES_PER_PRESET = 200;
export const MAX_BYPASS_RULE_LEN = 256;
export const MAX_SOCKS5_CREDENTIAL_BYTES = 255;

export const PROXY_PRESET_LIMITS = {
  MAX_PROXY_PRESETS,
  MAX_PROXY_PRESET_NAME_LEN,
  MAX_PROXY_URL_LEN,
  MAX_PROXY_USERNAME_LEN,
  MAX_PROXY_PASSWORD_LEN,
  MAX_BYPASS_RULES_PER_PRESET,
  MAX_BYPASS_RULE_LEN,
} as const;

export const DEFAULT_PROXY_BYPASS_RULES: readonly string[] = [
  "localhost",
  "127.0.0.1",
  "::1",
  "*.local",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
];

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const SUPPORTED_PROXY_SCHEMES = new Set(["http", "https", "socks5", "socks5h"]);

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

function charLength(value: string): number {
  return Array.from(value).length;
}

export function parseBypassRulesText(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of text.split(/[\r\n,;]+/u)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const dedupeKey = trimmed.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push(trimmed);
  }
  return result;
}

export function formatBypassRulesText(rules: readonly string[]): string {
  return rules.join("\n");
}

export type ProxyPresetDraftValidationInput = {
  name: string;
  proxyUrl: string;
  username: string;
  passwordUpdate: SensitiveStringUpdate;
  passwordConfigured?: boolean;
  bypassRules: readonly string[];
};

export function validateProxyAddressAndCredentials(input: {
  proxyUrl: string;
  username: string;
  passwordUpdate: SensitiveStringUpdate;
  passwordConfigured?: boolean;
}): string | null {
  const url = input.proxyUrl.trim();
  const username = input.username.trim();
  const newPassword = input.passwordUpdate.mode === "replace" ? input.passwordUpdate.value : "";
  const keepsExistingPassword =
    input.passwordUpdate.mode === "preserve" && input.passwordConfigured === true;
  const hasPassword = newPassword.length > 0 || keepsExistingPassword;

  if (!url) return "代理地址不能为空";
  if (utf8Length(url) > MAX_PROXY_URL_LEN || CONTROL_CHAR_PATTERN.test(url)) {
    return `代理地址不能超过 ${MAX_PROXY_URL_LEN} 字节且不能包含控制字符`;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "代理地址不是有效 URL";
  }

  const scheme = parsed.protocol.replace(/:$/u, "");
  if (!SUPPORTED_PROXY_SCHEMES.has(scheme)) {
    return "代理协议仅支持 http / https / socks5 / socks5h";
  }
  if (!parsed.hostname) {
    return "代理地址必须包含有效主机名";
  }
  if (parsed.port === "0") {
    return "代理端口不能为 0";
  }

  const rawAuthority = url.split("://")[1]?.split(/[/?#\\]/u)[0] ?? "";
  if (parsed.username || parsed.password || rawAuthority.includes("@")) {
    return "代理地址中不能包含内联用户名或密码，请填写在下方的独立认证字段";
  }

  if (utf8Length(username) > MAX_PROXY_USERNAME_LEN) {
    return `代理用户名必须 <= ${MAX_PROXY_USERNAME_LEN} 字节`;
  }
  if (utf8Length(newPassword) > MAX_PROXY_PASSWORD_LEN) {
    return `代理密码必须 <= ${MAX_PROXY_PASSWORD_LEN} 字节`;
  }
  if (hasPassword && !username) {
    return "配置代理密码时必须填写用户名";
  }
  if (
    (scheme === "socks5" || scheme === "socks5h") &&
    (utf8Length(username) > MAX_SOCKS5_CREDENTIAL_BYTES ||
      utf8Length(newPassword) > MAX_SOCKS5_CREDENTIAL_BYTES)
  ) {
    return `SOCKS5 代理用户名和密码各自不能超过 ${MAX_SOCKS5_CREDENTIAL_BYTES} 字节`;
  }

  return null;
}

export function validateProxyPresetDraft(input: ProxyPresetDraftValidationInput): string | null {
  const name = input.name.trim();
  if (!name) return "预设名称不能为空";
  if (charLength(name) > MAX_PROXY_PRESET_NAME_LEN) {
    return `预设名称不能超过 ${MAX_PROXY_PRESET_NAME_LEN} 个字符`;
  }

  const addressError = validateProxyAddressAndCredentials(input);
  if (addressError) return addressError;

  if (input.bypassRules.length > MAX_BYPASS_RULES_PER_PRESET) {
    return `不走代理规则最多支持 ${MAX_BYPASS_RULES_PER_PRESET} 条`;
  }
  for (const rule of input.bypassRules) {
    if (utf8Length(rule) > MAX_BYPASS_RULE_LEN || CONTROL_CHAR_PATTERN.test(rule)) {
      return `单条不走代理规则不能超过 ${MAX_BYPASS_RULE_LEN} 字节且不能包含控制字符`;
    }
  }

  return null;
}

function redactDiagnosticLogInput(input: ProxyPresetDiagnosticInput) {
  return {
    presetUuid: input.presetUuid,
    proxyUrl: input.proxyUrl,
    username: input.username ? "[REDACTED]" : input.username,
    password: input.password
      ? { mode: input.password.mode }
      : null,
  };
}

export async function proxyConfigGet() {
  return invokeGeneratedIpc<ProxyConfigView>({
    title: "读取代理配置失败",
    cmd: "proxy_config_get",
    invoke: () => commands.proxyConfigGet() as Promise<GeneratedCommandResult<ProxyConfigView>>,
  });
}

export async function proxyPresetUpsert(input: ProxyPresetUpsertInput) {
  const logInput = {
    presetUuid: input.presetUuid,
    name: input.name,
    proxyUrl: input.proxyUrl,
    username: input.username ? "[REDACTED]" : "",
    password: input.password ? { mode: input.password.mode } : null,
    bypassRuleCount: input.bypassRules.length,
  };
  return invokeGeneratedIpc<ProxyConfigView>({
    title: "保存代理预设失败",
    cmd: "proxy_preset_upsert",
    args: { input: logInput },
    invoke: () =>
      commands.proxyPresetUpsert(input) as Promise<GeneratedCommandResult<ProxyConfigView>>,
  });
}

export async function proxyPresetDuplicate(presetUuid: string) {
  return invokeGeneratedIpc<ProxyConfigView>({
    title: "复制代理预设失败",
    cmd: "proxy_preset_duplicate",
    args: { presetUuid },
    invoke: () =>
      commands.proxyPresetDuplicate(presetUuid) as Promise<GeneratedCommandResult<ProxyConfigView>>,
  });
}

export async function proxyPresetDelete(presetUuid: string) {
  return invokeGeneratedIpc<ProxyPresetDeleteResult>({
    title: "删除代理预设失败",
    cmd: "proxy_preset_delete",
    args: { presetUuid },
    invoke: () =>
      commands.proxyPresetDelete(presetUuid) as Promise<
        GeneratedCommandResult<ProxyPresetDeleteResult>
      >,
  });
}

export async function proxyRoutingDefaultsSet(input: ProxyRoutingDefaultsInput) {
  return invokeGeneratedIpc<ProxyConfigView>({
    title: "更新默认代理路由失败",
    cmd: "proxy_routing_defaults_set",
    args: { input },
    invoke: () =>
      commands.proxyRoutingDefaultsSet(input) as Promise<GeneratedCommandResult<ProxyConfigView>>,
  });
}

export async function proxyPresetTestConnection(input: ProxyPresetDiagnosticInput) {
  return invokeGeneratedIpc<null, null>({
    title: "代理连接测试失败",
    cmd: "proxy_preset_test_connection",
    args: { input: redactDiagnosticLogInput(input) },
    invoke: () =>
      commands.proxyPresetTestConnection(input) as Promise<GeneratedCommandResult<null>>,
    nullResultBehavior: "return_fallback",
    fallback: null,
  });
}

export async function proxyPresetDetectExitIp(input: ProxyPresetDiagnosticInput) {
  return invokeGeneratedIpc<string>({
    title: "代理出口 IP 检测失败",
    cmd: "proxy_preset_detect_exit_ip",
    args: { input: redactDiagnosticLogInput(input) },
    invoke: () =>
      commands.proxyPresetDetectExitIp(input) as Promise<GeneratedCommandResult<string>>,
  });
}
