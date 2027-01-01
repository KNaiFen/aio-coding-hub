import {
  commands,
  type ClaudeModels as GeneratedClaudeModels,
  type DailyResetMode as GeneratedDailyResetMode,
  type ModelMapping as GeneratedModelMapping,
  type ModelRoutingPolicy,
  type ModelRoutingRule,
  type PreferredProviderCliEntry,
  type PreferredProviderState,
  type ProvidersPreferredOverview,
  type ProviderAuthMode as GeneratedProviderAuthMode,
  type ProviderAccountUsageResult,
  type ProviderAccountUsageCustomScriptDraft,
  type ProviderAvailabilityResult,
  type ProviderAvailabilityTimeline,
  type ProviderBaseUrlMode as GeneratedProviderBaseUrlMode,
  type ProviderCustomHeader,
  type ProviderExtensionValuesInput,
  type ProviderHttpProtocol,
  type ProviderOAuthDeviceCodeCancelResult as GeneratedProviderOAuthDeviceCodeCancelResult,
  type ProviderOAuthDeviceCodePollResult as GeneratedProviderOAuthDeviceCodePollResult,
  type ProviderOAuthDeviceCodeStartResult as GeneratedProviderOAuthDeviceCodeStartResult,
  type ProviderOAuthDisconnectResult,
  type ProviderOAuthLimitsResult,
  type ProviderOAuthRefreshResult,
  type ProviderOAuthResetCodexQuotaResult,
  type ProviderOAuthStartFlowResult,
  type ProviderOAuthStatusResult,
  type ProviderProxyMode,
  type ProviderProxyOverrideInput,
  type ProviderRequestCompression,
  type ProviderSummary as GeneratedProviderSummary,
  type ProviderUpsertInput as GeneratedProviderUpsertInput,
  type UpstreamHttpRetryRule,
  type UpstreamRetryPolicy,
  type UpstreamTransportRetryKind,
} from "../../generated/bindings";
import {
  invokeGeneratedIpc,
  mapGeneratedCommandResponse,
  type GeneratedCommandResult,
} from "../generatedIpc";
import {
  narrowGeneratedStringUnion,
  type NullableGeneratedKeys,
  type RemapGeneratedKeys,
  type Override,
} from "../generatedTypeUtils";
import { createRiskyIpcConfirm } from "../ipcConfirm";
import { CLI_KEYS, type CliKey } from "../../constants/clis";
import { FeValidationError } from "../../utils/errors";
import { isCanonicalUuidV4 } from "./uuid";

export type {
  ProviderAvailabilityResult,
  ProviderAvailabilityTimeline,
  ProviderAccountUsageResult,
  ProviderAccountUsageCustomScriptDraft,
  ProviderCustomHeader,
  ProviderExtensionValuesInput,
  ProviderHttpProtocol,
  GeneratedProviderOAuthDeviceCodePollResult as ProviderOAuthDeviceCodePollResult,
  GeneratedProviderOAuthDeviceCodeStartResult as ProviderOAuthDeviceCodeStartResult,
  GeneratedProviderOAuthDeviceCodeCancelResult as ProviderOAuthDeviceCodeCancelResult,
  ModelRoutingPolicy,
  ModelRoutingRule,
  PreferredProviderCliEntry,
  PreferredProviderState,
  ProvidersPreferredOverview,
  ProviderOAuthDisconnectResult,
  ProviderOAuthLimitsResult,
  ProviderOAuthRefreshResult,
  ProviderOAuthResetCodexQuotaResult,
  ProviderOAuthStartFlowResult,
  ProviderOAuthStatusResult,
  ProviderProxyMode,
  ProviderProxyOverrideInput,
  ProviderRequestCompression,
  UpstreamHttpRetryRule,
  UpstreamRetryPolicy,
  UpstreamTransportRetryKind,
};

export type { CliKey } from "../../constants/clis";
export type {
  OAuthQuotaEstimate,
  OAuthQuotaEstimateStatus,
  ProviderOAuthCreditBalance,
  ProviderOAuthQuotaEstimates,
} from "../../generated/bindings";

export type ClaudeModels = GeneratedClaudeModels;
export type DailyResetMode = GeneratedDailyResetMode;
export type ModelMapping = GeneratedModelMapping;
export type ProviderAuthMode = GeneratedProviderAuthMode;
export type ProviderBaseUrlMode = GeneratedProviderBaseUrlMode;

const CLI_KEY_VALUES = CLI_KEYS;
const PROVIDER_AUTH_MODE_VALUES = [
  "api_key",
  "oauth",
] as const satisfies readonly ProviderAuthMode[];
export const MAX_PROVIDER_ORDER_IDS = 512;
export const MAX_SESSION_REUSE_PRIORITY = 1000;
export const DEFAULT_AVAILABILITY_PROBE_INTERVAL_MINUTES = 10;
export const MIN_AVAILABILITY_PROBE_INTERVAL_MINUTES = 1;
export const MAX_AVAILABILITY_PROBE_INTERVAL_MINUTES = 1_440;

type ProviderProbeSummaryFields = {
  availability_probe_enabled: boolean;
  availability_probe_interval_minutes: number;
};

type ProviderProbeUpsertFields = {
  availabilityProbeEnabled?: boolean;
  availabilityProbeIntervalMinutes?: number;
};

type ProviderProbeUpsertTransportFields = {
  availabilityProbeEnabled?: boolean;
  availabilityProbeIntervalMinutes?: number;
};

type GeneratedProviderSummaryWithProbe = GeneratedProviderSummary & ProviderProbeSummaryFields;
type GeneratedProviderUpsertInputWithProbe = Omit<
  GeneratedProviderUpsertInput,
  keyof ProviderProbeUpsertFields
> &
  ProviderProbeUpsertFields;
type GeneratedProviderUpsertTransportInputWithProbe = Omit<
  GeneratedProviderUpsertInput,
  keyof ProviderProbeUpsertTransportFields
> &
  ProviderProbeUpsertTransportFields;

export type ProviderSummary = Override<
  GeneratedProviderSummaryWithProbe,
  {
    cli_key: CliKey;
    auth_mode: ProviderAuthMode;
  }
>;

export type ProviderRouteRow = {
  provider_id: number;
  session_reuse_priority: number;
};

type ProviderDeleteCommandArgs = Parameters<typeof commands.providerDelete>;

export type ProviderDeleteOptions = {
  clearUsageStats?: ProviderDeleteCommandArgs[1] | null;
};

type ProviderUpsertFieldMap = {
  proxyMode: "proxyMode";
  proxyPresetUuid: "proxyPresetUuid";
  upstreamHttpProtocol: "upstreamHttpProtocol";
  upstreamRequestCompression: "upstreamRequestCompression";
  oauthMinRemainingPercent: "oauthMinRemainingPercent";
  oauthMinRemainingPercentSpecified: "oauthMinRemainingPercentSpecified";
  oauthUseCredits: "oauthUseCredits";
  customHeaders: "custom_headers";
  providerId: "providerId";
  cliKey: "cliKey";
  name: "name";
  baseUrls: "baseUrls";
  baseUrlMode: "baseUrlMode";
  authMode: "authMode";
  apiKey: "apiKey";
  enabled: "enabled";
  costMultiplier: "costMultiplier";
  priority: "priority";
  claudeModels: "claudeModels";
  modelMapping: "modelMapping";
  availabilityTestModel: "availabilityTestModel";
  availabilityProbeEnabled: "availabilityProbeEnabled";
  availabilityProbeIntervalMinutes: "availabilityProbeIntervalMinutes";
  limit5hUsd: "limit5hUsd";
  limitDailyUsd: "limitDailyUsd";
  dailyResetMode: "dailyResetMode";
  dailyResetTime: "dailyResetTime";
  limitWeeklyUsd: "limitWeeklyUsd";
  limitMonthlyUsd: "limitMonthlyUsd";
  limitTotalUsd: "limitTotalUsd";
  tags: "tags";
  note: "note";
  sourceProviderId: "sourceProviderId";
  bridgeType: "bridgeType";
  streamIdleTimeoutSeconds: "streamIdleTimeoutSeconds";
  extensionValues: "extensionValues";
  accountUsageCredentials: "accountUsageCredentials";
  upstreamRetryPolicyOverride: "upstreamRetryPolicyOverride";
  upstreamRetryPolicyOverrideSpecified: "upstreamRetryPolicyOverrideSpecified";
  modelRoutingPolicyOverride: "modelRoutingPolicyOverride";
  modelRoutingPolicyOverrideSpecified: "modelRoutingPolicyOverrideSpecified";
};

type ProviderUpsertAuthority = Omit<
  RemapGeneratedKeys<
    GeneratedProviderUpsertInputWithProbe,
    ProviderUpsertFieldMap &
      Record<
        Exclude<keyof GeneratedProviderUpsertInputWithProbe, "customHeaders">,
        keyof GeneratedProviderUpsertInputWithProbe
      >
  >,
  "oauthMinRemainingPercentSpecified"
>;

type ProviderUpsertOptionalKeys =
  | NullableGeneratedKeys<ProviderUpsertAuthority>
  | "streamIdleTimeoutSeconds";

export type ProviderUpsertInput = Omit<
  ProviderUpsertAuthority,
  ProviderUpsertOptionalKeys | "cliKey"
> & {
  cliKey: CliKey;
} & Partial<Pick<ProviderUpsertAuthority, ProviderUpsertOptionalKeys>>;

type ProviderUpsertTransportInput = Omit<
  GeneratedProviderUpsertTransportInputWithProbe,
  | "streamIdleTimeoutSeconds"
  | "upstreamRetryPolicyOverrideSpecified"
  | "modelRoutingPolicyOverrideSpecified"
> & {
  streamIdleTimeoutSeconds?: GeneratedProviderUpsertInput["streamIdleTimeoutSeconds"];
  upstreamRetryPolicyOverrideSpecified?: GeneratedProviderUpsertInput["upstreamRetryPolicyOverrideSpecified"];
  modelRoutingPolicyOverrideSpecified?: GeneratedProviderUpsertInput["modelRoutingPolicyOverrideSpecified"];
};

function toCliKey(value: string, label: string): CliKey {
  return narrowGeneratedStringUnion(value, CLI_KEY_VALUES, label);
}

export function validateProviderCliKey(cliKey: string): CliKey {
  const normalizedCliKey = cliKey.trim();
  if ((CLI_KEY_VALUES as readonly string[]).includes(normalizedCliKey)) {
    return normalizedCliKey as CliKey;
  }
  throw new Error(`SEC_INVALID_INPUT: invalid cliKey=${cliKey}`);
}

function toProviderAuthMode(value: string, label: string): ProviderAuthMode {
  return narrowGeneratedStringUnion(value, PROVIDER_AUTH_MODE_VALUES, label);
}

export function toProviderSummary(value: GeneratedProviderSummary): ProviderSummary {
  if (!isCanonicalUuidV4(value.provider_uuid)) {
    throw new Error("IPC_INVALID_UUID: providers.provider_uuid");
  }
  const provider = value as GeneratedProviderSummaryWithProbe;
  return {
    ...provider,
    availability_probe_enabled: provider.availability_probe_enabled ?? false,
    availability_probe_interval_minutes:
      provider.availability_probe_interval_minutes ??
      DEFAULT_AVAILABILITY_PROBE_INTERVAL_MINUTES,
    cli_key: toCliKey(value.cli_key, "providers.cli_key"),
    auth_mode: toProviderAuthMode(value.auth_mode, "providers.auth_mode"),
  };
}

export function validateProviderId(providerId: number, label = "providerId"): number {
  if (!Number.isSafeInteger(providerId) || providerId <= 0) {
    throw new Error(`SEC_INVALID_INPUT: invalid ${label}=${providerId}`);
  }
  return providerId;
}

function toProviderUpsertPayload(input: ProviderUpsertInput): ProviderUpsertTransportInput {
  const providerId = input.providerId == null ? null : validateProviderId(input.providerId);
  const sourceProviderId =
    input.sourceProviderId == null
      ? null
      : validateProviderId(input.sourceProviderId, "sourceProviderId");
  const cliKey = validateProviderCliKey(input.cliKey);
  const availabilityProbeEnabled =
    input.availabilityProbeEnabled ?? (providerId == null ? false : undefined);
  const availabilityProbeIntervalMinutes =
    input.availabilityProbeIntervalMinutes ??
    (providerId == null ? DEFAULT_AVAILABILITY_PROBE_INTERVAL_MINUTES : undefined);
  if (
    availabilityProbeIntervalMinutes !== undefined &&
    (!Number.isSafeInteger(availabilityProbeIntervalMinutes) ||
      availabilityProbeIntervalMinutes < MIN_AVAILABILITY_PROBE_INTERVAL_MINUTES ||
      availabilityProbeIntervalMinutes > MAX_AVAILABILITY_PROBE_INTERVAL_MINUTES)
  ) {
    throw new Error(
      `SEC_INVALID_INPUT: availabilityProbeIntervalMinutes must be within [${MIN_AVAILABILITY_PROBE_INTERVAL_MINUTES}, ${MAX_AVAILABILITY_PROBE_INTERVAL_MINUTES}]`
    );
  }

  const payloadBase = {
    proxyMode: input.proxyMode ?? null,
    proxyPresetUuid: input.proxyPresetUuid ?? null,
    upstreamHttpProtocol: input.upstreamHttpProtocol ?? null,
    upstreamRequestCompression: input.upstreamRequestCompression ?? null,
    customHeaders: input.custom_headers ?? null,
    providerId,
    cliKey,
    name: input.name,
    baseUrls: input.baseUrls,
    baseUrlMode: input.baseUrlMode,
    authMode: input.authMode ?? null,
    apiKey: input.apiKey ?? null,
    enabled: input.enabled,
    costMultiplier: input.costMultiplier,
    priority: input.priority ?? null,
    claudeModels: input.claudeModels ?? null,
    modelMapping: input.modelMapping ?? null,
    availabilityTestModel: input.availabilityTestModel ?? null,
    availabilityProbeEnabled,
    availabilityProbeIntervalMinutes,
    limit5hUsd: input.limit5hUsd ?? null,
    limitDailyUsd: input.limitDailyUsd ?? null,
    dailyResetMode: input.dailyResetMode ?? null,
    dailyResetTime: input.dailyResetTime ?? null,
    limitWeeklyUsd: input.limitWeeklyUsd ?? null,
    limitMonthlyUsd: input.limitMonthlyUsd ?? null,
    limitTotalUsd: input.limitTotalUsd ?? null,
    tags: input.tags ?? null,
    note: input.note ?? null,
    sourceProviderId,
    bridgeType: input.bridgeType ?? null,
    oauthUseCredits: input.oauthUseCredits ?? null,
    extensionValues: input.extensionValues ?? null,
    accountUsageCredentials: input.accountUsageCredentials ?? null,
    upstreamRetryPolicyOverride: null,
    modelRoutingPolicyOverride: null,
  } satisfies Omit<GeneratedProviderUpsertTransportInputWithProbe, "streamIdleTimeoutSeconds">;

  const payload: ProviderUpsertTransportInput = { ...payloadBase };

  if (Object.prototype.hasOwnProperty.call(input, "oauthMinRemainingPercent")) {
    const threshold = input.oauthMinRemainingPercent;
    if (threshold != null && (!Number.isFinite(threshold) || threshold < 0 || threshold > 100)) {
      throw new FeValidationError(
        "SEC_INVALID_INPUT: oauthMinRemainingPercent must be within [0, 100]"
      );
    }
    payload.oauthMinRemainingPercent = threshold ?? null;
    payload.oauthMinRemainingPercentSpecified = true;
  }

  if (Object.prototype.hasOwnProperty.call(input, "streamIdleTimeoutSeconds")) {
    payload.streamIdleTimeoutSeconds = input.streamIdleTimeoutSeconds ?? 0;
  }

  if (Object.prototype.hasOwnProperty.call(input, "upstreamRetryPolicyOverride")) {
    payload.upstreamRetryPolicyOverride = input.upstreamRetryPolicyOverride ?? null;
    payload.upstreamRetryPolicyOverrideSpecified = true;
  }

  if (Object.prototype.hasOwnProperty.call(input, "modelRoutingPolicyOverride")) {
    payload.modelRoutingPolicyOverride = input.modelRoutingPolicyOverride ?? null;
    payload.modelRoutingPolicyOverrideSpecified = true;
  }

  return payload;
}

function validateOrderedProviderIds(orderedProviderIds: number[]) {
  if (orderedProviderIds.length > MAX_PROVIDER_ORDER_IDS) {
    throw new Error(
      `SEC_INVALID_INPUT: orderedProviderIds must contain at most ${MAX_PROVIDER_ORDER_IDS} entries`
    );
  }

  const seen = new Set<number>();
  for (const providerId of orderedProviderIds) {
    validateProviderId(providerId);
    if (seen.has(providerId)) {
      throw new Error(`SEC_INVALID_INPUT: duplicate providerId=${providerId}`);
    }
    seen.add(providerId);
  }
}

export async function providersList(cliKey: CliKey) {
  const normalizedCliKey = validateProviderCliKey(cliKey);

  return invokeGeneratedIpc<ProviderSummary[]>({
    title: "读取供应商列表失败",
    cmd: "providers_list",
    args: { cliKey: normalizedCliKey },
    invoke: async () =>
      mapGeneratedCommandResponse(await commands.providersList(normalizedCliKey), (rows) =>
        rows.map(toProviderSummary)
      ),
  });
}

export async function providersPreferredOverviewGet(): Promise<ProvidersPreferredOverview | null> {
  return invokeGeneratedIpc<ProvidersPreferredOverview, null>({
    title: "读取当前首选供应商失败",
    cmd: "providers_preferred_overview_get",
    fallback: null,
    nullResultBehavior: "return_fallback",
    invoke: () =>
      commands.providersPreferredOverviewGet() as Promise<
        GeneratedCommandResult<ProvidersPreferredOverview>
      >,
  });
}

export async function providerUpsert(input: ProviderUpsertInput) {
  const payload = toProviderUpsertPayload(input);
  const logPayload = {
    ...payload,
    apiKey: payload.apiKey == null ? payload.apiKey : "[REDACTED]",
    accountUsageCredentials:
      payload.accountUsageCredentials == null
        ? payload.accountUsageCredentials
        : {
            ...payload.accountUsageCredentials,
            newApiUserId:
              payload.accountUsageCredentials.newApiUserId == null
                ? payload.accountUsageCredentials.newApiUserId
                : "[REDACTED]",
            newApiAccessToken:
              payload.accountUsageCredentials.newApiAccessToken == null
                ? payload.accountUsageCredentials.newApiAccessToken
                : "[REDACTED]",
          },
  };

  return invokeGeneratedIpc<ProviderSummary>({
    title: "保存供应商失败",
    cmd: "provider_upsert",
    args: { input: logPayload },
    invoke: async () =>
      mapGeneratedCommandResponse(
        await commands.providerUpsert(payload as GeneratedProviderUpsertInput),
        toProviderSummary
      ),
  });
}

export async function baseUrlPingMs(
  baseUrl: string,
  proxyOverride: ProviderProxyOverrideInput | null = null
) {
  return invokeGeneratedIpc<number>({
    title: "测试 Base URL 延迟失败",
    cmd: "base_url_ping_ms",
    args: { baseUrl, proxyOverride },
    invoke: () =>
      commands.baseUrlPingMs(baseUrl, proxyOverride) as Promise<GeneratedCommandResult<number>>,
  });
}

export async function providerSetEnabled(
  providerId: number,
  enabled: boolean
): Promise<ProviderSummary | null> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderSummary>({
    title: "更新供应商启用状态失败",
    cmd: "provider_set_enabled",
    args: { providerId: normalizedProviderId, enabled },
    invoke: async () =>
      mapGeneratedCommandResponse(
        await commands.providerSetEnabled(normalizedProviderId, enabled),
        toProviderSummary
      ),
  });
}

export async function providerDelete(providerId: number, options: ProviderDeleteOptions = {}) {
  const normalizedProviderId = validateProviderId(providerId);
  const clearUsageStats = options.clearUsageStats === true;

  return invokeGeneratedIpc<boolean>({
    title: "删除供应商失败",
    cmd: "provider_delete",
    args: { providerId: normalizedProviderId, clearUsageStats },
    invoke: () =>
      commands.providerDelete(normalizedProviderId, clearUsageStats) as Promise<
        GeneratedCommandResult<boolean>
      >,
  });
}

export async function providersReorder(
  cliKey: CliKey,
  orderedProviderIds: number[]
): Promise<ProviderSummary[] | null> {
  const normalizedCliKey = validateProviderCliKey(cliKey);
  validateOrderedProviderIds(orderedProviderIds);

  return invokeGeneratedIpc<ProviderSummary[]>({
    title: "调整供应商顺序失败",
    cmd: "providers_reorder",
    args: { cliKey: normalizedCliKey, orderedProviderIds },
    invoke: async () =>
      mapGeneratedCommandResponse(
        await commands.providersReorder(normalizedCliKey, orderedProviderIds),
        (rows) => rows.map(toProviderSummary)
      ),
  });
}

export async function defaultRouteProvidersList(cliKey: CliKey) {
  const normalizedCliKey = validateProviderCliKey(cliKey);

  return invokeGeneratedIpc<ProviderRouteRow[]>({
    title: "读取 Default 调用顺序失败",
    cmd: "default_route_providers_list",
    args: { cliKey: normalizedCliKey },
    invoke: () =>
      commands.defaultRouteProvidersList(normalizedCliKey) as Promise<
        GeneratedCommandResult<ProviderRouteRow[]>
      >,
  });
}

export async function defaultRouteProvidersSetOrder(cliKey: CliKey, orderedProviderIds: number[]) {
  const normalizedCliKey = validateProviderCliKey(cliKey);
  validateOrderedProviderIds(orderedProviderIds);

  return invokeGeneratedIpc<ProviderRouteRow[]>({
    title: "更新 Default 调用顺序失败",
    cmd: "default_route_providers_set_order",
    args: { cliKey: normalizedCliKey, orderedProviderIds },
    invoke: () =>
      commands.defaultRouteProvidersSetOrder(normalizedCliKey, orderedProviderIds) as Promise<
        GeneratedCommandResult<ProviderRouteRow[]>
      >,
  });
}

export function validateSessionReusePriority(sessionReusePriority: number): number {
  if (
    !Number.isSafeInteger(sessionReusePriority) ||
    sessionReusePriority < 0 ||
    sessionReusePriority > MAX_SESSION_REUSE_PRIORITY
  ) {
    throw new FeValidationError(
      `SEC_INVALID_INPUT: sessionReusePriority must be between 0 and ${MAX_SESSION_REUSE_PRIORITY}`
    );
  }
  return sessionReusePriority;
}

export async function defaultRouteProviderSetSessionReusePriority(
  cliKey: CliKey,
  providerId: number,
  sessionReusePriority: number
) {
  const normalizedCliKey = validateProviderCliKey(cliKey);
  const normalizedProviderId = validateProviderId(providerId);
  const normalizedPriority = validateSessionReusePriority(sessionReusePriority);

  return invokeGeneratedIpc<ProviderRouteRow>({
    title: "更新 Default 会话复用优先级失败",
    cmd: "default_route_provider_set_session_reuse_priority",
    args: {
      cliKey: normalizedCliKey,
      providerId: normalizedProviderId,
      sessionReusePriority: normalizedPriority,
    },
    invoke: () =>
      commands.defaultRouteProviderSetSessionReusePriority(
        normalizedCliKey,
        normalizedProviderId,
        normalizedPriority
      ) as Promise<GeneratedCommandResult<ProviderRouteRow>>,
  });
}

export async function providerDuplicate(providerId: number): Promise<ProviderSummary | null> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderSummary>({
    title: "复制供应商失败",
    cmd: "provider_duplicate",
    args: { providerId: normalizedProviderId },
    invoke: async () =>
      mapGeneratedCommandResponse(
        await commands.providerDuplicate(normalizedProviderId),
        toProviderSummary
      ),
  });
}

export async function providerCopyApiKeyToClipboard(providerId: number) {
  const normalizedProviderId = validateProviderId(providerId);
  const confirm = createRiskyIpcConfirm(
    "provider_copy_api_key_to_clipboard",
    `provider:${normalizedProviderId}:api_key`
  );
  return invokeGeneratedIpc<boolean>({
    title: "复制 API Key 失败",
    cmd: "provider_copy_api_key_to_clipboard",
    args: { providerId: normalizedProviderId, confirm },
    invoke: () =>
      commands.providerCopyApiKeyToClipboard(normalizedProviderId, confirm) as Promise<
        GeneratedCommandResult<boolean>
      >,
  });
}

export async function providerOAuthStartFlow(
  cliKey: string,
  providerId: number,
  proxyOverride: ProviderProxyOverrideInput | null = null
): Promise<ProviderOAuthStartFlowResult> {
  const normalizedCliKey = validateProviderCliKey(cliKey);
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderOAuthStartFlowResult>({
    title: "启动 OAuth 登录失败",
    cmd: "provider_oauth_start_flow",
    args: { cliKey: normalizedCliKey, providerId: normalizedProviderId, proxyOverride },
    invoke: () =>
      commands.providerOauthStartFlow(
        normalizedCliKey,
        normalizedProviderId,
        proxyOverride
      ) as Promise<GeneratedCommandResult<ProviderOAuthStartFlowResult>>,
  });
}

export async function providerOAuthStartDeviceFlow(
  providerId: number,
  proxyOverride: ProviderProxyOverrideInput | null = null
): Promise<GeneratedProviderOAuthDeviceCodeStartResult> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<GeneratedProviderOAuthDeviceCodeStartResult>({
    title: "启动设备码登录失败",
    cmd: "provider_oauth_start_device_flow",
    args: { providerId: normalizedProviderId, proxyOverride },
    invoke: () =>
      commands.providerOauthStartDeviceFlow(normalizedProviderId, proxyOverride) as Promise<
        GeneratedCommandResult<GeneratedProviderOAuthDeviceCodeStartResult>
      >,
  });
}

export async function providerOAuthPollDeviceFlow(
  flowId: string
): Promise<GeneratedProviderOAuthDeviceCodePollResult> {
  const normalizedFlowId = flowId.trim();
  if (!normalizedFlowId) {
    throw new Error("SEC_INVALID_INPUT: invalid flowId");
  }

  return invokeGeneratedIpc<GeneratedProviderOAuthDeviceCodePollResult>({
    title: "轮询设备码登录失败",
    cmd: "provider_oauth_poll_device_flow",
    invoke: () =>
      commands.providerOauthPollDeviceFlow({
        flowId: normalizedFlowId,
      }) as Promise<GeneratedCommandResult<GeneratedProviderOAuthDeviceCodePollResult>>,
  });
}

export async function providerOAuthCancelDeviceFlow(
  flowId: string
): Promise<GeneratedProviderOAuthDeviceCodeCancelResult> {
  const normalizedFlowId = flowId.trim();

  return invokeGeneratedIpc<GeneratedProviderOAuthDeviceCodeCancelResult>({
    title: "取消设备码登录失败",
    cmd: "provider_oauth_cancel_device_flow",
    invoke: () =>
      commands.providerOauthCancelDeviceFlow(normalizedFlowId) as Promise<
        GeneratedCommandResult<GeneratedProviderOAuthDeviceCodeCancelResult>
      >,
  });
}

export async function providerOAuthRefresh(
  providerId: number,
  proxyOverride: ProviderProxyOverrideInput | null = null
): Promise<ProviderOAuthRefreshResult> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderOAuthRefreshResult>({
    title: "刷新 OAuth 登录失败",
    cmd: "provider_oauth_refresh",
    args: { providerId: normalizedProviderId, proxyOverride },
    invoke: () =>
      commands.providerOauthRefresh(normalizedProviderId, proxyOverride) as Promise<
        GeneratedCommandResult<ProviderOAuthRefreshResult>
      >,
  });
}

export async function providerOAuthDisconnect(
  providerId: number
): Promise<ProviderOAuthDisconnectResult> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderOAuthDisconnectResult>({
    title: "断开 OAuth 登录失败",
    cmd: "provider_oauth_disconnect",
    args: { providerId: normalizedProviderId },
    invoke: () =>
      commands.providerOauthDisconnect(normalizedProviderId) as Promise<
        GeneratedCommandResult<ProviderOAuthDisconnectResult>
      >,
  });
}

export async function providerOAuthStatus(providerId: number): Promise<ProviderOAuthStatusResult> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderOAuthStatusResult>({
    title: "读取 OAuth 状态失败",
    cmd: "provider_oauth_status",
    args: { providerId: normalizedProviderId },
    invoke: () =>
      commands.providerOauthStatus(normalizedProviderId) as Promise<
        GeneratedCommandResult<ProviderOAuthStatusResult>
      >,
  });
}

export type OAuthLimitsResult = ProviderOAuthLimitsResult;

function parseLeadingOAuthQuotaNumber(text: string): [number, string] | null {
  const match = text.match(/^(\d+(?:\.\d+)?)(.*)$/);
  if (!match) return null;
  const value = Number.parseFloat(match[1].replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  return [value, match[2] ?? ""];
}

export function isExhaustedOAuthQuotaText(value: string | null | undefined): boolean {
  const text = value?.trim();
  if (!text) return false;

  const parsed = parseLeadingOAuthQuotaNumber(text.replace(/,/g, ""));
  if (!parsed) return false;

  const [remaining, restRaw] = parsed;
  if (Math.abs(remaining) > Number.EPSILON) return false;

  const rest = restRaw.trimStart();
  if (!rest) return true;

  const first = rest[0];
  return first === "%" || first === "/" || /\p{L}/u.test(first);
}

export function hasInsufficientOAuthQuota(
  limits: Partial<OAuthLimitsResult> | null,
  options?: { minRemainingPercent?: number | null; useCredits?: boolean; nowUnix?: number }
): boolean {
  if (!limits) return false;
  const now = options?.nowUnix ?? Math.floor(Date.now() / 1000);
  const checkedAt = limits.checked_at ?? 0;
  const fallback = checkedAt > 0 ? checkedAt + 300 : Infinity;
  if (checkedAt > 0 && (now < checkedAt || now >= fallback)) return false;

  const resets = [limits.limit_5h_reset_at, limits.limit_weekly_reset_at].filter(
    (reset): reset is number => reset != null && (checkedAt === 0 || reset > checkedAt)
  );
  const explicitReset = limits.quota_recheck_at ?? (resets.length ? Math.max(...resets) : fallback);
  if (limits.hard_unavailable && explicitReset > now) return true;
  if (options?.useCredits && (limits.credits?.has_credits || limits.credits?.unlimited)) {
    return false;
  }
  if (limits.usage_limit_reached && explicitReset > now) return true;

  const threshold = options?.minRemainingPercent ?? 0;
  const windows = [
    [limits.limit_5h_remaining_percent, limits.limit_5h_reset_at, limits.limit_5h_text],
    [limits.limit_weekly_remaining_percent, limits.limit_weekly_reset_at, limits.limit_weekly_text],
  ] as const;
  return windows.some(([remaining, reset, text]) => {
    if ((reset ?? fallback) <= now) return false;
    if (remaining == null) return isExhaustedOAuthQuotaText(text);
    return remaining >= 0 && remaining <= 100 && (remaining === 0 || remaining < threshold);
  });
}

export async function providerOAuthGetCachedLimits(
  providerId: number
): Promise<OAuthLimitsResult | null> {
  const normalizedProviderId = validateProviderId(providerId);
  return invokeGeneratedIpc<OAuthLimitsResult, null>({
    title: "读取本地 OAuth 额度失败",
    cmd: "provider_oauth_get_cached_limits",
    args: { providerId: normalizedProviderId },
    nullResultBehavior: "return_fallback",
    fallback: null,
    invoke: () => commands.providerOauthGetCachedLimits(normalizedProviderId),
  });
}

export async function providerOAuthFetchLimits(
  providerId: number
): Promise<OAuthLimitsResult | null> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<OAuthLimitsResult>({
    title: "读取 OAuth 限额失败",
    cmd: "provider_oauth_fetch_limits",
    args: { providerId: normalizedProviderId },
    invoke: () =>
      commands.providerOauthFetchLimits(normalizedProviderId) as Promise<
        GeneratedCommandResult<OAuthLimitsResult>
      >,
  });
}

export async function providerAccountUsageFetch(
  providerId: number,
  force = false
): Promise<ProviderAccountUsageResult | null> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderAccountUsageResult>({
    title: "读取账户用量失败",
    cmd: "provider_account_usage_fetch",
    args: { providerId: normalizedProviderId, force },
    invoke: () =>
      commands.providerAccountUsageFetch(normalizedProviderId, force) as Promise<
        GeneratedCommandResult<ProviderAccountUsageResult>
      >,
  });
}

export async function providerAccountUsageTestCustomScript(
  providerId: number,
  draft: ProviderAccountUsageCustomScriptDraft,
  proxyOverride: ProviderProxyOverrideInput | null = null
): Promise<ProviderAccountUsageResult | null> {
  const normalizedProviderId = validateProviderId(providerId);

  return invokeGeneratedIpc<ProviderAccountUsageResult>({
    title: "测试自定义账户用量脚本失败",
    cmd: "provider_account_usage_test_custom_script",
    args: { providerId: normalizedProviderId, draft, proxyOverride },
    invoke: () =>
      commands.providerAccountUsageTestCustomScript(
        normalizedProviderId,
        draft,
        proxyOverride
      ) as Promise<GeneratedCommandResult<ProviderAccountUsageResult>>,
  });
}

export async function providerOAuthResetCodexQuota(
  providerId: number
): Promise<ProviderOAuthResetCodexQuotaResult> {
  const normalizedProviderId = validateProviderId(providerId);
  const confirm = createRiskyIpcConfirm(
    "provider_oauth_reset_codex_quota",
    `provider:${normalizedProviderId}:codex_reset_credit`
  );

  return invokeGeneratedIpc<ProviderOAuthResetCodexQuotaResult>({
    title: "重置 Codex OAuth 额度失败",
    cmd: "provider_oauth_reset_codex_quota",
    args: { providerId: normalizedProviderId, confirm },
    invoke: () =>
      commands.providerOauthResetCodexQuota(normalizedProviderId, confirm) as Promise<
        GeneratedCommandResult<ProviderOAuthResetCodexQuotaResult>
      >,
  });
}

export type ProviderAvailabilityOverrides = { model?: string | null; prompt?: string | null };

export function normalizeProviderAvailabilityOverrides(options?: ProviderAvailabilityOverrides) {
  return {
    model: options?.model?.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") || null,
    prompt: options?.prompt?.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") || null,
  };
}

export async function providerTestAvailability(
  providerId: number,
  options?: ProviderAvailabilityOverrides
): Promise<ProviderAvailabilityResult | null> {
  const normalizedProviderId = validateProviderId(providerId);
  const { model, prompt } = normalizeProviderAvailabilityOverrides(options);

  return invokeGeneratedIpc<ProviderAvailabilityResult>({
    title: "测试供应商可用性失败",
    cmd: "provider_test_availability",
    args: { providerId: normalizedProviderId, model, prompt },
    invoke: () => commands.providerTestAvailability(normalizedProviderId, model, prompt),
  });
}

export async function providerAvailabilityTimelinesGet(
  providerIds: readonly number[],
  bucketCount: 12 | 36
): Promise<ProviderAvailabilityTimeline[]> {
  const normalizedProviderIds = Array.from(
    new Set(providerIds.map((providerId) => validateProviderId(providerId)))
  ).slice(0, MAX_PROVIDER_ORDER_IDS);
  if (normalizedProviderIds.length === 0) return [];

  return invokeGeneratedIpc<ProviderAvailabilityTimeline[]>({
    title: "读取供应商可用性失败",
    cmd: "provider_availability_timelines_get",
    args: { providerIds: normalizedProviderIds, bucketCount },
    invoke: () =>
      commands.providerAvailabilityTimelinesGet(normalizedProviderIds, bucketCount) as Promise<
        GeneratedCommandResult<ProviderAvailabilityTimeline[]>
      >,
  });
}

// ---------------------------------------------------------------------------
// Provider Type Info — centralised auth-mode / bridge derivation
// ---------------------------------------------------------------------------

export interface ProviderTypeInfo {
  /** Whether this is any bridge provider. */
  isBridge: boolean;
  /** Whether this is a CX2CC bridge. */
  isCx2cc: boolean;
  /** Whether this is a CX2CC gateway (bridge_type=cx2cc but no source_provider_id) */
  isCx2ccGateway: boolean;
  /** Whether this is OAuth mode */
  isOAuth: boolean;
  /** Effective auth mode: api_key / oauth / cx2cc */
  effectiveAuthMode: "api_key" | "oauth" | "cx2cc";
}

export function getProviderTypeInfo(
  provider:
    | Pick<ProviderSummary, "auth_mode" | "bridge_type" | "source_provider_id">
    | null
    | undefined
): ProviderTypeInfo {
  if (!provider) {
    return {
      isBridge: false,
      isCx2cc: false,
      isCx2ccGateway: false,
      isOAuth: false,
      effectiveAuthMode: "api_key",
    };
  }
  const isBridge = provider.bridge_type != null;
  const isCx2cc = provider.bridge_type === "cx2cc";
  const isCx2ccGateway = provider.bridge_type === "cx2cc" && provider.source_provider_id == null;
  const isOAuth = provider.auth_mode === "oauth";
  const effectiveAuthMode: ProviderTypeInfo["effectiveAuthMode"] = isBridge
    ? "cx2cc"
    : isOAuth
      ? "oauth"
      : "api_key";
  return { isBridge, isCx2cc, isCx2ccGateway, isOAuth, effectiveAuthMode };
}
