import {
  Activity,
  Gauge,
  Globe,
  Plug,
  Route,
  type LucideIcon,
} from "lucide-react";
import {
  createProviderEditorDialogSchema,
  validateProviderClaudeModels,
  validateProviderModelMapping,
} from "../../schemas/providerEditorDialog";
import { validateModelRoutingPolicy } from "../../services/gateway/modelRoutingPolicy";
import { validateUpstreamRetryPolicy } from "../../services/gateway/upstreamRetryPolicy";
import {
  MAX_AVAILABILITY_PROBE_INTERVAL_MINUTES,
  MIN_AVAILABILITY_PROBE_INTERVAL_MINUTES,
} from "../../services/providers/providers";
import { normalizeBaseUrlRows } from "./baseUrl";
import { validateCustomHeaders } from "./providerCustomHeaders";
import { resolveStreamIdleTimeoutSeconds } from "./providerEditorTimeout";
import type { UseProviderEditorFormReturn } from "./useProviderEditorForm";

export type ProviderEditorSectionId =
  | "basic"
  | "network"
  | "routing"
  | "limits"
  | "scheduled";

export type ProviderEditorSectionMeta = {
  id: ProviderEditorSectionId;
  label: string;
  icon: LucideIcon;
};

export const PROVIDER_EDITOR_SECTIONS: readonly ProviderEditorSectionMeta[] = [
  { id: "basic", label: "基础连接", icon: Plug },
  { id: "network", label: "网络与请求头", icon: Globe },
  { id: "routing", label: "路由与重试", icon: Route },
  { id: "limits", label: "限额与用量", icon: Gauge },
  { id: "scheduled", label: "定时测试与智商", icon: Activity },
] as const;

const SCHEMA_FIELD_SECTION: Record<string, ProviderEditorSectionId> = {
  name: "basic",
  api_key: "basic",
  cost_multiplier: "basic",
  oauth_min_remaining_percent: "basic",
  limit_5h_usd: "limits",
  limit_daily_usd: "limits",
  limit_weekly_usd: "limits",
  limit_monthly_usd: "limits",
  limit_total_usd: "limits",
  daily_reset_time: "limits",
};

function hasCustomHeadersError(form: UseProviderEditorFormReturn): boolean {
  if (form.customHeadersDisabled) return false;
  const { rowErrors, countError } = validateCustomHeaders(form.customHeaders);
  return Boolean(countError ?? rowErrors.find((err) => err != null));
}

export function getProviderEditorSectionActiveFlags(
  form: UseProviderEditorFormReturn,
  iqEnabled: boolean
): Record<ProviderEditorSectionId, boolean> {
  const hasNetworkOverride =
    (!form.proxyDisabled &&
      (form.proxyMode !== "follow_default" ||
        form.upstreamHttpProtocol !== "auto" ||
        form.upstreamRequestCompression !== "none")) ||
    (!form.customHeadersDisabled &&
      form.customHeaders.some((row) => row.name.trim().length > 0 || row.value.trim().length > 0)) ||
    (form.streamIdleTimeoutSeconds.trim() !== "" &&
      Number(form.streamIdleTimeoutSeconds.trim()) > 0);
  const hasRoutingOverride =
    form.claudeModelCount > 0 ||
    form.modelRoutingPolicyOverrideEnabled ||
    form.upstreamRetryPolicyOverrideEnabled;
  const hasLimitsOrUsage =
    [
      form.limit5hUsd,
      form.limitDailyUsd,
      form.limitWeeklyUsd,
      form.limitMonthlyUsd,
      form.limitTotalUsd,
    ].some((value) => value.trim().length > 0) || form.accountUsageAdapterKind !== "disabled";

  return {
    basic: false,
    network: hasNetworkOverride,
    routing: hasRoutingOverride,
    limits: hasLimitsOrUsage,
    scheduled: form.availabilityProbeEnabled || iqEnabled,
  };
}

export function getProviderEditorLiveErrorSections(
  form: UseProviderEditorFormReturn,
  iqBlockingError: string | null
): Record<ProviderEditorSectionId, boolean> {
  const limitsError =
    form.accountUsageAdapterKind === "custom" &&
    Boolean(form.accountUsageCustomAllowedOriginsError);
  const routingError = form.routingEditorEnabled && form.routingPolicyError != null;
  return {
    basic: false,
    network: hasCustomHeadersError(form),
    routing: routingError,
    limits: limitsError,
    scheduled: Boolean(iqBlockingError),
  };
}

export function findFirstProviderErrorSection(
  form: UseProviderEditorFormReturn
): ProviderEditorSectionId | null {
  const formValues = form.getFormValues();
  const values = {
    ...formValues,
    auth_mode: form.authMode === "cx2cc" ? ("api_key" as const) : form.authMode,
  };

  const parsed = createProviderEditorDialogSchema({
    mode: form.mode,
    skipApiKeyCheck: form.authMode === "cx2cc",
  }).safeParse(values);

  if (!parsed.success) {
    const orderedFields = [
      "name",
      ...(form.mode === "create" ? ["api_key"] : []),
      "cost_multiplier",
      "limit_5h_usd",
      "limit_daily_usd",
      "limit_weekly_usd",
      "limit_monthly_usd",
      "limit_total_usd",
      "daily_reset_time",
    ];
    const invalidFields = new Set(
      parsed.error.issues
        .map((issue) => issue.path[0])
        .filter((segment): segment is string => typeof segment === "string")
    );
    for (const field of orderedFields) {
      if (invalidFields.has(field)) return SCHEMA_FIELD_SECTION[field] ?? "basic";
    }
    const firstSegment = parsed.error.issues.find(
      (issue) => typeof issue.path[0] === "string"
    )?.path[0];
    if (typeof firstSegment === "string") {
      return SCHEMA_FIELD_SECTION[firstSegment] ?? "basic";
    }
    return "basic";
  }

  const directOAuth = form.authMode === "oauth" && !form.selectedCx2ccSourceProvider;
  const threshold = directOAuth ? parsed.data.oauth_min_remaining_percent.trim() : "";
  if (threshold !== "") {
    const oauthMin = Number(threshold);
    if (!Number.isFinite(oauthMin) || oauthMin < 0 || oauthMin > 100) return "basic";
  }

  if (resolveStreamIdleTimeoutSeconds(form.streamIdleTimeoutSeconds) === undefined) {
    return "network";
  }

  if (form.availabilityProbeEnabled) {
    const interval = Number(form.availabilityProbeIntervalMinutes);
    if (
      !Number.isSafeInteger(interval) ||
      interval < MIN_AVAILABILITY_PROBE_INTERVAL_MINUTES ||
      interval > MAX_AVAILABILITY_PROBE_INTERVAL_MINUTES
    ) {
      return "scheduled";
    }
  }

  if (form.authMode === "api_key" && form.mode === "edit") {
    if (!parsed.data.api_key.trim() && !form.apiKeyConfigured) return "basic";
  }

  if (
    form.upstreamRetryPolicyOverrideEnabled &&
    validateUpstreamRetryPolicy(form.upstreamRetryPolicyDraft)
  ) {
    return "routing";
  }
  if (
    form.modelRoutingPolicyOverrideEnabled &&
    validateModelRoutingPolicy(form.modelRoutingPolicyDraft)
  ) {
    return "routing";
  }

  if (form.authMode === "cx2cc") {
    if (form.cliKey === "claude" && !form.cx2ccSourceValue) return "basic";
    if (form.cliKey === "codex" && !form.selectedCx2ccSourceProvider) return "basic";
  } else if (form.authMode === "api_key") {
    if (!normalizeBaseUrlRows(form.baseUrlRows).ok) return "basic";
  }

  if (form.cliKey === "claude" && validateProviderClaudeModels(form.claudeModels)) {
    return "routing";
  }
  if (
    form.cliKey === "codex" &&
    form.authMode === "cx2cc" &&
    validateProviderModelMapping(form.modelMapping)
  ) {
    return "basic";
  }

  if (hasCustomHeadersError(form)) return "network";

  if (!form.proxyDisabled && form.proxyMode === "preset" && !form.proxyPresetUuid?.trim()) {
    return "network";
  }

  if (
    form.accountUsageAdapterKind === "custom" &&
    Boolean(form.accountUsageCustomAllowedOriginsError)
  ) {
    return "limits";
  }

  return null;
}
