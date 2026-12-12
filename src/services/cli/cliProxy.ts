import {
  commands,
  type CliProxyResult as GeneratedCliProxyResult,
  type CliProxyStatus as GeneratedCliProxyStatus,
} from "../../generated/bindings";
import type { CliKey } from "../providers/providers";
import { invokeGeneratedIpc, mapGeneratedCommandResponse } from "../generatedIpc";
import { narrowGeneratedStringUnion, type Override } from "../generatedTypeUtils";
import { CLI_KEYS } from "../../constants/clis";

const CLI_KEY_VALUES = CLI_KEYS;

export type CliProxyStatus = Override<
  GeneratedCliProxyStatus,
  {
    cli_key: CliKey;
    current_gateway_origin?: string | null;
  }
>;

export type CliProxyResult = Override<
  GeneratedCliProxyResult,
  {
    cli_key: CliKey;
  }
>;

export function validateCliProxyCliKey(cliKey: string): CliKey {
  const normalizedCliKey = cliKey.trim();
  if ((CLI_KEY_VALUES as readonly string[]).includes(normalizedCliKey)) {
    return normalizedCliKey as CliKey;
  }
  throw new Error(`SEC_INVALID_INPUT: invalid cliKey=${cliKey}`);
}

function toCliProxyStatus(value: GeneratedCliProxyStatus): CliProxyStatus {
  return {
    ...value,
    cli_key: narrowGeneratedStringUnion(value.cli_key, CLI_KEY_VALUES, "cli_proxy_status.cli_key"),
  };
}

function toCliProxyResult(value: GeneratedCliProxyResult): CliProxyResult {
  return {
    ...value,
    cli_key: narrowGeneratedStringUnion(value.cli_key, CLI_KEY_VALUES, "cli_proxy_result.cli_key"),
  };
}

export async function cliProxyStatusAll() {
  return invokeGeneratedIpc<CliProxyStatus[]>({
    title: "读取 CLI 代理状态失败",
    cmd: "cli_proxy_status_all",
    invoke: async () =>
      mapGeneratedCommandResponse(await commands.cliProxyStatusAll(), (rows) =>
        rows.map(toCliProxyStatus)
      ),
  });
}

export async function cliProxySetEnabled(input: { cli_key: CliKey; enabled: boolean }) {
  const cliKey = validateCliProxyCliKey(input.cli_key);

  return invokeGeneratedIpc<CliProxyResult>({
    title: "设置 CLI 代理开关失败",
    cmd: "cli_proxy_set_enabled",
    args: { cliKey, enabled: input.enabled },
    invoke: async () =>
      mapGeneratedCommandResponse(
        await commands.cliProxySetEnabled(cliKey, input.enabled),
        toCliProxyResult
      ),
  });
}
