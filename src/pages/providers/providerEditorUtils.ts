import { FREE_TAG } from "../../constants/providers";
import type { ProviderEditorDialogFormInput } from "../../schemas/providerEditorDialog";
import {
  getProviderTypeInfo,
  type ClaudeModels,
  type CliKey,
  type ProviderHttpProtocol,
  type ProviderProxyMode,
  type ProviderProxyOverrideInput,
  type ProviderRequestCompression,
  type ProviderSummary,
} from "../../services/providers/providers";
import { cliLongLabel } from "../../constants/clis";
import type { ProviderEditorInitialValues } from "./providerDuplicate";
import { cloneUpstreamRetryPolicy } from "../../services/gateway/upstreamRetryPolicy";
import { cloneModelRoutingPolicy } from "../../services/gateway/modelRoutingPolicy";

export type DailyResetMode = "fixed" | "rolling";

export const DEFAULT_FORM_VALUES: ProviderEditorDialogFormInput = {
  name: "",
  api_key: "",
  auth_mode: "api_key",
  oauth_min_remaining_percent: "",
  oauth_use_credits: false,
  cost_multiplier: "1.0",
  limit_5h_usd: "",
  limit_daily_usd: "",
  limit_weekly_usd: "",
  limit_monthly_usd: "",
  limit_total_usd: "",
  daily_reset_mode: "fixed",
  daily_reset_time: "00:00:00",
  enabled: true,
  note: "",
};

export const CX2CC_GLOBAL_SOURCE_VALUE = "__codex_gateway__";
export const CX2CC_PROXY_TOKEN = "aio-coding-hub";
export const CX2CC_DEFAULT_MODEL = "gpt-5.5";
export const CODEX_TO_OPENAI_CHAT_BRIDGE_TYPE = "codex_to_openai_chat";
export const CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE = "codex_to_openai_responses";
export const CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE = "codex_to_anthropic_messages";
const CX2CC_MODEL_MAPPING_KEYS = [
  "main_model",
  "reasoning_model",
  "haiku_model",
  "sonnet_model",
  "opus_model",
] as const;

export type CodexBridgeTarget = "openai_chat" | "openai_responses";

export function cliNameFromKey(cliKey: CliKey) {
  return cliLongLabel(cliKey);
}

export function valueOrEmpty(value: number | null | undefined) {
  return value != null ? String(value) : "";
}

export function isZeroMultiplier(value: string | null | undefined) {
  if (!value?.trim()) return false;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed === 0;
}

export function isNonZeroMultiplier(value: string | null | undefined) {
  if (!value?.trim()) return false;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed !== 0;
}

export function moveFreeTagToFront(tags: string[]) {
  const withoutFreeTag = tags.filter((tag) => tag !== FREE_TAG);
  return [FREE_TAG, ...withoutFreeTag];
}

export function areTagsEqual(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  return left.every((tag, index) => tag === right[index]);
}

export function normalizeTagsForCostMultiplier(tags: string[], costMultiplierValue: string) {
  const hasFreeTag = tags.includes(FREE_TAG);

  if (isZeroMultiplier(costMultiplierValue)) {
    const next = hasFreeTag ? moveFreeTagToFront(tags) : [FREE_TAG, ...tags];
    return areTagsEqual(tags, next) ? tags : next;
  }

  if (isNonZeroMultiplier(costMultiplierValue) && hasFreeTag) {
    return tags.filter((tag) => tag !== FREE_TAG);
  }

  return tags;
}

export function normalizeCx2ccModelName(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed || null;
}

export function withCx2ccDefaultModel(
  value: ClaudeModels,
  defaultModel = CX2CC_DEFAULT_MODEL
): ClaudeModels {
  return {
    ...value,
    main_model: normalizeCx2ccModelName(value.main_model) ?? defaultModel,
    reasoning_model: normalizeCx2ccModelName(value.reasoning_model) ?? defaultModel,
    haiku_model: normalizeCx2ccModelName(value.haiku_model) ?? defaultModel,
    sonnet_model: normalizeCx2ccModelName(value.sonnet_model) ?? defaultModel,
    opus_model: normalizeCx2ccModelName(value.opus_model) ?? defaultModel,
  };
}

export function resolveCx2ccDefaultModelSelectValue(value: ClaudeModels) {
  const normalizedValues = CX2CC_MODEL_MAPPING_KEYS.map((key) =>
    normalizeCx2ccModelName(value[key])
  );
  const configuredValues = normalizedValues.filter((model): model is string => model != null);
  if (configuredValues.length === 0) return CX2CC_DEFAULT_MODEL;

  const firstModel = normalizedValues[0];
  if (firstModel && normalizedValues.every((model) => model === firstModel)) {
    return firstModel;
  }

  return "__manual__";
}

export function tagBadgeClassName(tag: string) {
  if (tag === FREE_TAG) {
    return "inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-100/90 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300";
  }
  return "inline-flex items-center gap-1 rounded border border-state-selected-border bg-state-selected px-1.5 py-0.5 text-xs font-medium text-state-selected-foreground";
}

export function tagRemoveButtonClassName(tag: string) {
  if (tag === FREE_TAG) {
    return "inline-flex h-3.5 w-3.5 items-center justify-center rounded-full hover:bg-emerald-200/70 dark:hover:bg-emerald-500/30";
  }
  return "inline-flex h-3.5 w-3.5 items-center justify-center rounded-full hover:bg-state-selected-foreground/15";
}

export function resolveProviderProxyOverride(input: {
  proxyDisabled: boolean;
  proxyMode: ProviderProxyMode;
  proxyPresetUuid: string | null;
}): ProviderProxyOverrideInput | null {
  if (input.proxyDisabled) return null;
  if (input.proxyMode === "preset") {
    const presetUuid = input.proxyPresetUuid?.trim() ?? "";
    return presetUuid ? { proxyMode: "preset", proxyPresetUuid: presetUuid } : null;
  }
  return { proxyMode: input.proxyMode, proxyPresetUuid: null };
}

export function buildProviderEditorInitialDraft(
  input:
    | { mode: "create"; values: ProviderEditorInitialValues | null }
    | { mode: "edit"; values: ProviderSummary }
) {
  const { values } = input;
  const cx2ccSourceValue = deriveCx2ccSourceValue(values);
  const authMode =
    input.mode === "edit"
      ? deriveAuthMode(input.values)
      : cx2ccSourceValue
        ? "cx2cc"
        : (input.values?.auth_mode ?? "api_key");
  const baseUrls = values?.base_urls ?? [];
  const useCx2ccModels = input.mode === "edit" ? authMode === "cx2cc" : Boolean(cx2ccSourceValue);
  const claudeModels = values?.claude_models ?? {};
  const upstreamRetryOverride = values?.upstream_retry_policy_override;
  const modelRoutingOverride = values?.model_routing_policy_override;
  const createValues = input.mode === "create" ? input.values : null;
  const formValues: ProviderEditorDialogFormInput = values
    ? {
        name: values.name,
        api_key: createValues ? createValues.api_key : "",
        auth_mode: createValues ? createValues.auth_mode : authMode === "cx2cc" ? "api_key" : authMode,
        oauth_min_remaining_percent: valueOrEmpty(values.oauth_min_remaining_percent),
        oauth_use_credits: values.oauth_use_credits,
        cost_multiplier: String(
          input.mode === "edit" ? (values.cost_multiplier ?? 1.0) : values.cost_multiplier
        ),
        limit_5h_usd: valueOrEmpty(values.limit_5h_usd),
        limit_daily_usd: valueOrEmpty(values.limit_daily_usd),
        limit_weekly_usd: valueOrEmpty(values.limit_weekly_usd),
        limit_monthly_usd: valueOrEmpty(values.limit_monthly_usd),
        limit_total_usd: valueOrEmpty(values.limit_total_usd),
        daily_reset_mode:
          input.mode === "edit" ? (values.daily_reset_mode ?? "fixed") : values.daily_reset_mode,
        daily_reset_time:
          input.mode === "edit" ? (values.daily_reset_time ?? "00:00:00") : values.daily_reset_time,
        enabled: values.enabled,
        note: input.mode === "edit" ? (values.note ?? "") : values.note,
      }
    : { ...DEFAULT_FORM_VALUES };

  const isBridgeDraft = authMode === "cx2cc" || values?.source_provider_id != null;
  const proxyMode: ProviderProxyMode = isBridgeDraft
    ? "follow_default"
    : (values?.proxy_mode ?? "follow_default");
  const proxyPresetUuid: string | null =
    !isBridgeDraft && proxyMode === "preset" ? (values?.proxy_preset_uuid ?? null) : null;
  const upstreamHttpProtocol: ProviderHttpProtocol = isBridgeDraft
    ? "auto"
    : (values?.upstream_http_protocol ?? "auto");
  const upstreamRequestCompression: ProviderRequestCompression = isBridgeDraft
    ? "none"
    : (values?.upstream_request_compression ?? "none");

  return {
    authMode,
    cx2ccSourceValue,
    codexBridgeTarget: deriveCodexBridgeTarget(values),
    proxyMode,
    proxyPresetUuid,
    upstreamHttpProtocol,
    upstreamRequestCompression,
    baseUrlMode:
      input.mode === "edit" ? input.values.base_url_mode : (values?.base_url_mode ?? "order"),
    baseUrls:
      input.mode === "create" && baseUrls.length === 0 && values?.auth_mode !== "oauth"
        ? [""]
        : baseUrls,
    claudeModels: useCx2ccModels ? withCx2ccDefaultModel(claudeModels) : claudeModels,
    modelMapping: values?.model_mapping ?? { default_model: null, exact: {} },
    testModel: values?.availability_test_model ?? "",
    availabilityProbeEnabled:
      input.mode === "edit"
        ? input.values.availability_probe_enabled
        : (input.values?.availability_probe_enabled ?? false),
    availabilityProbeIntervalMinutes: String(
      input.mode === "edit"
        ? input.values.availability_probe_interval_minutes
        : (input.values?.availability_probe_interval_minutes ?? 10)
    ),
    tags: values?.tags ?? [],
    streamIdleTimeoutSeconds: valueOrEmpty(values?.stream_idle_timeout_seconds),
    upstreamRetryPolicyOverrideEnabled: upstreamRetryOverride != null,
    upstreamRetryPolicy: cloneUpstreamRetryPolicy(upstreamRetryOverride),
    modelRoutingPolicyOverrideEnabled: modelRoutingOverride != null,
    modelRoutingPolicy: cloneModelRoutingPolicy(modelRoutingOverride),
    formValues,
  };
}

export function deriveAuthMode(
  provider: ProviderSummary | null | undefined
): "api_key" | "oauth" | "cx2cc" {
  return getProviderTypeInfo(provider).effectiveAuthMode;
}

export function deriveCx2ccSourceValue(
  source:
    | Pick<ProviderSummary, "source_provider_id" | "bridge_type">
    | Pick<ProviderEditorInitialValues, "source_provider_id" | "bridge_type">
    | null
    | undefined
) {
  if (!source) return "";
  if (source.source_provider_id != null) return String(source.source_provider_id);
  if (source.bridge_type === "cx2cc") return CX2CC_GLOBAL_SOURCE_VALUE;
  return "";
}

export function deriveCodexBridgeTarget(
  provider: Pick<ProviderSummary, "bridge_type"> | null | undefined
): CodexBridgeTarget {
  if (provider?.bridge_type === CODEX_TO_OPENAI_RESPONSES_BRIDGE_TYPE) {
    return "openai_responses";
  }
  if (provider?.bridge_type === CODEX_TO_ANTHROPIC_MESSAGES_BRIDGE_TYPE) {
    return "openai_responses";
  }
  return "openai_chat";
}
