import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { logToConsole } from "../../services/consoleLog";
import { type GatewayRectifierSettingsPatch } from "../../services/settings/settingsGatewayRectifier";
import type {
  AppSettings,
  ModelRoutingPolicy,
  UpstreamRetryPolicy,
} from "../../services/settings/settings";
import {
  getSettingsReadProtection,
  SETTINGS_READONLY_MESSAGE,
  useSettingsCircuitBreakerNoticeSetMutation,
  useSettingsCodexSessionIdCompletionSetMutation,
  useSettingsGatewayRectifierSetMutation,
  useSettingsPatchMutation,
  useSettingsQuery,
  useSettingsSessionReuseSetMutation,
} from "../../query/settings";
import {
  cloneUpstreamRetryPolicy,
  DEFAULT_UPSTREAM_RETRY_POLICY,
} from "../../services/gateway/upstreamRetryPolicy";
import {
  cloneModelRoutingPolicy,
  DEFAULT_MODEL_ROUTING_POLICY,
} from "../../services/gateway/modelRoutingPolicy";
import { formatActionFailureToast } from "../../utils/errors";

export type GatewayPolicyGeneralSectionKey =
  | "rectifier"
  | "network"
  | "session"
  | "retry"
  | "error_rules"
  | "model_routing";

export type GatewayPolicyTabKey = GatewayPolicyGeneralSectionKey | "proxy" | "cx2cc";

export type GatewayPolicyTabGroup = {
  id: string;
  label: string;
  items: Array<{ key: GatewayPolicyTabKey; label: string }>;
};

export const GATEWAY_POLICY_TAB_GROUPS: GatewayPolicyTabGroup[] = [
  {
    id: "core",
    label: "基础策略",
    items: [
      { key: "rectifier", label: "整流与兼容" },
      { key: "network", label: "网络与超时" },
      { key: "session", label: "会话与提醒" },
    ],
  },
  {
    id: "rules",
    label: "容错与路由",
    items: [
      { key: "retry", label: "熔断与重试" },
      { key: "error_rules", label: "错误响应规则" },
      { key: "model_routing", label: "全局模型路由" },
    ],
  },
  {
    id: "extensions",
    label: "代理与桥接",
    items: [
      { key: "proxy", label: "代理管理" },
      { key: "cx2cc", label: "CX2CC 桥接" },
    ],
  },
];

export const GATEWAY_POLICY_TABS: Array<{ key: GatewayPolicyTabKey; label: string }> =
  GATEWAY_POLICY_TAB_GROUPS.flatMap((group) => group.items);

function parseGatewayPolicyTab(raw: string | null): GatewayPolicyTabKey {
  switch (raw) {
    case "network":
    case "session":
    case "retry":
    case "error_rules":
    case "model_routing":
    case "proxy":
    case "cx2cc":
    case "rectifier":
      return raw;
    default:
      return "rectifier";
  }
}

const DEFAULT_RECTIFIER: GatewayRectifierSettingsPatch = {
  verbose_provider_error: true,
  intercept_anthropic_warmup_requests: true,
  enable_thinking_signature_rectifier: true,
  enable_thinking_budget_rectifier: true,
  enable_thinking_effort_conflict_rectifier: true,
  enable_gemini_function_id_rectifier: true,
  enable_response_input_rectifier: true,
  enable_billing_header_rectifier: true,
  enable_claude_metadata_user_id_injection: true,
  enable_response_fixer: true,
  response_fixer_fix_encoding: true,
  response_fixer_fix_sse_format: true,
  response_fixer_fix_truncated_json: true,
  response_fixer_max_json_depth: 200,
  response_fixer_max_fix_size: 1024 * 1024,
};

function readRectifierSettings(settings: AppSettings): GatewayRectifierSettingsPatch {
  return {
    verbose_provider_error: settings.verbose_provider_error,
    intercept_anthropic_warmup_requests: settings.intercept_anthropic_warmup_requests,
    enable_thinking_signature_rectifier: settings.enable_thinking_signature_rectifier,
    enable_thinking_budget_rectifier: settings.enable_thinking_budget_rectifier,
    enable_thinking_effort_conflict_rectifier: settings.enable_thinking_effort_conflict_rectifier,
    enable_gemini_function_id_rectifier: settings.enable_gemini_function_id_rectifier,
    enable_response_input_rectifier: settings.enable_response_input_rectifier,
    enable_billing_header_rectifier: settings.enable_billing_header_rectifier,
    enable_claude_metadata_user_id_injection: settings.enable_claude_metadata_user_id_injection,
    enable_response_fixer: settings.enable_response_fixer,
    response_fixer_fix_encoding: settings.response_fixer_fix_encoding,
    response_fixer_fix_sse_format: settings.response_fixer_fix_sse_format,
    response_fixer_fix_truncated_json: settings.response_fixer_fix_truncated_json,
    response_fixer_max_json_depth: settings.response_fixer_max_json_depth,
    response_fixer_max_fix_size: settings.response_fixer_max_fix_size,
  };
}

export function useGatewayPolicyPageDataModel() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: GatewayPolicyTabKey = parseGatewayPolicyTab(searchParams.get("tab"));

  function setTab(next: GatewayPolicyTabKey) {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        params.set("tab", next);
        return params;
      },
      { replace: true }
    );
  }

  const settingsQuery = useSettingsQuery();
  const appSettings = settingsQuery.data ?? null;
  const { settingsReadErrorMessage, settingsWriteBlocked } =
    getSettingsReadProtection(settingsQuery);

  const rectifierAvailable: "checking" | "available" | "unavailable" = settingsQuery.isLoading
    ? "checking"
    : appSettings
      ? "available"
      : "unavailable";

  const rectifierMutation = useSettingsGatewayRectifierSetMutation();
  const circuitBreakerNoticeMutation = useSettingsCircuitBreakerNoticeSetMutation();
  const sessionReuseMutation = useSettingsSessionReuseSetMutation();
  const codexSessionIdCompletionMutation = useSettingsCodexSessionIdCompletionSetMutation();
  const commonSettingsMutation = useSettingsPatchMutation();

  const rectifierSaving = rectifierMutation.isPending;
  const circuitBreakerNoticeSaving = circuitBreakerNoticeMutation.isPending;
  const sessionReuseSaving = sessionReuseMutation.isPending;
  const codexSessionIdCompletionSaving = codexSessionIdCompletionMutation.isPending;
  const commonSettingsSaving = commonSettingsMutation.isPending;

  const [rectifier, setRectifier] = useState<GatewayRectifierSettingsPatch>(DEFAULT_RECTIFIER);
  const [circuitBreakerNoticeEnabled, setCircuitBreakerNoticeEnabled] = useState(false);
  const [sessionReuseEnabled, setSessionReuseEnabled] = useState(true);
  const [codexSessionIdCompletionEnabled, setCodexSessionIdCompletionEnabled] = useState(true);
  const [upstreamFirstByteTimeoutSeconds, setUpstreamFirstByteTimeoutSeconds] = useState<number>(0);
  const [upstreamStreamIdleTimeoutSeconds, setUpstreamStreamIdleTimeoutSeconds] =
    useState<number>(0);
  const [streamInternalErrorGuardMs, setStreamInternalErrorGuardMs] = useState<number>(500);
  const [
    streamInternalErrorReasoningBufferSeconds,
    setStreamInternalErrorReasoningBufferSeconds,
  ] = useState<number>(0);
  const [upstreamRequestTimeoutNonStreamingSeconds, setUpstreamRequestTimeoutNonStreamingSeconds] =
    useState<number>(0);
  const [providerCooldownSeconds, setProviderCooldownSeconds] = useState<number>(30);
  const [providerBaseUrlPingCacheTtlSeconds, setProviderBaseUrlPingCacheTtlSeconds] =
    useState<number>(60);
  const [circuitBreakerFailureThreshold, setCircuitBreakerFailureThreshold] = useState<number>(5);
  const [circuitBreakerOpenDurationMinutes, setCircuitBreakerOpenDurationMinutes] =
    useState<number>(30);
  const [upstreamRetryPolicy, setUpstreamRetryPolicy] = useState<UpstreamRetryPolicy>(
    DEFAULT_UPSTREAM_RETRY_POLICY
  );
  const [modelRoutingPolicy, setModelRoutingPolicy] = useState<ModelRoutingPolicy>(
    DEFAULT_MODEL_ROUTING_POLICY
  );
  const cacheAnomalyMonitorEnabled = appSettings?.enable_cache_anomaly_monitor ?? false;
  const taskCompleteNotifyEnabled = appSettings?.enable_task_complete_notify ?? true;
  const notificationSoundEnabled = appSettings?.enable_notification_sound ?? true;

  function blockSettingsWrite() {
    toast(settingsReadErrorMessage ?? SETTINGS_READONLY_MESSAGE);
  }

  useEffect(() => {
    if (!appSettings) return;
    setRectifier(readRectifierSettings(appSettings));
    setCircuitBreakerNoticeEnabled(appSettings.enable_circuit_breaker_notice ?? false);
    setSessionReuseEnabled(appSettings.enable_session_reuse ?? true);
    setCodexSessionIdCompletionEnabled(appSettings.enable_codex_session_id_completion ?? true);
    setUpstreamFirstByteTimeoutSeconds(appSettings.upstream_first_byte_timeout_seconds);
    setUpstreamStreamIdleTimeoutSeconds(appSettings.upstream_stream_idle_timeout_seconds);
    setStreamInternalErrorGuardMs(appSettings.stream_internal_error_guard_ms);
    setStreamInternalErrorReasoningBufferSeconds(
      appSettings.stream_internal_error_reasoning_buffer_seconds
    );
    setUpstreamRequestTimeoutNonStreamingSeconds(
      appSettings.upstream_request_timeout_non_streaming_seconds
    );
    setProviderCooldownSeconds(appSettings.provider_cooldown_seconds);
    setProviderBaseUrlPingCacheTtlSeconds(appSettings.provider_base_url_ping_cache_ttl_seconds);
    setCircuitBreakerFailureThreshold(appSettings.circuit_breaker_failure_threshold);
    setCircuitBreakerOpenDurationMinutes(appSettings.circuit_breaker_open_duration_minutes);
    setUpstreamRetryPolicy(cloneUpstreamRetryPolicy(appSettings.upstream_retry_policy));
    setModelRoutingPolicy(cloneModelRoutingPolicy(appSettings.model_routing_policy));
  }, [appSettings]);

  async function persistRectifier(patch: Partial<GatewayRectifierSettingsPatch>) {
    if (settingsWriteBlocked) {
      blockSettingsWrite();
      return;
    }
    if (rectifierSaving) return;
    if (rectifierAvailable !== "available") return;

    const prev = rectifier;
    const next = { ...prev, ...patch };
    setRectifier(next);
    try {
      const updated = await rectifierMutation.mutateAsync(next);
      if (!updated) {
        setRectifier(prev);
        return;
      }

      setRectifier(readRectifierSettings(updated));
    } catch (err) {
      logToConsole("error", "更新网关整流配置失败", { error: String(err) });
      toast("更新网关整流配置失败：请稍后重试");
      setRectifier(prev);
    }
  }

  async function persistCircuitBreakerNotice(enable: boolean) {
    if (settingsWriteBlocked) {
      blockSettingsWrite();
      return;
    }
    if (circuitBreakerNoticeSaving) return;
    if (rectifierAvailable !== "available") return;

    const prev = circuitBreakerNoticeEnabled;
    setCircuitBreakerNoticeEnabled(enable);
    try {
      const updated = await circuitBreakerNoticeMutation.mutateAsync(enable);
      if (!updated) {
        setCircuitBreakerNoticeEnabled(prev);
        return;
      }

      setCircuitBreakerNoticeEnabled(updated.enable_circuit_breaker_notice ?? enable);
      toast(enable ? "已开启熔断通知" : "已关闭熔断通知");
    } catch (err) {
      logToConsole("error", "更新熔断通知配置失败", { error: String(err) });
      toast("更新熔断通知配置失败：请稍后重试");
      setCircuitBreakerNoticeEnabled(prev);
    }
  }

  async function persistSessionReuse(enable: boolean) {
    if (settingsWriteBlocked) {
      blockSettingsWrite();
      return;
    }
    if (sessionReuseSaving) return;
    if (rectifierAvailable !== "available") return;

    const prev = sessionReuseEnabled;
    setSessionReuseEnabled(enable);
    try {
      const updated = await sessionReuseMutation.mutateAsync(enable);
      if (!updated) {
        setSessionReuseEnabled(prev);
        return;
      }

      setSessionReuseEnabled(updated.enable_session_reuse ?? enable);
      toast(enable ? "已开启会话复用" : "已关闭会话复用");
    } catch (err) {
      logToConsole("error", "更新会话复用配置失败", { error: String(err) });
      toast("更新会话复用配置失败：请稍后重试");
      setSessionReuseEnabled(prev);
    }
  }

  async function persistCodexSessionIdCompletion(enable: boolean) {
    if (settingsWriteBlocked) {
      blockSettingsWrite();
      return;
    }
    if (codexSessionIdCompletionSaving) return;
    if (rectifierAvailable !== "available") return;

    const prev = codexSessionIdCompletionEnabled;
    setCodexSessionIdCompletionEnabled(enable);
    try {
      const updated = await codexSessionIdCompletionMutation.mutateAsync(enable);
      if (!updated) {
        setCodexSessionIdCompletionEnabled(prev);
        return;
      }

      setCodexSessionIdCompletionEnabled(updated.enable_codex_session_id_completion ?? enable);
      toast(enable ? "已开启 Codex Session ID 补全" : "已关闭 Codex Session ID 补全");
    } catch (err) {
      logToConsole("error", "更新 Codex Session ID 补全配置失败", { error: String(err) });
      toast("更新 Codex Session ID 补全配置失败：请稍后重试");
      setCodexSessionIdCompletionEnabled(prev);
    }
  }

  async function persistCacheAnomalyMonitor(enable: boolean) {
    const updated = await persistCommonSettings({ enable_cache_anomaly_monitor: enable });
    if (!updated) return;
    const next = updated.enable_cache_anomaly_monitor ?? enable;
    toast(next ? "已开启缓存异常监测（实验）" : "已关闭缓存异常监测（实验）");
  }

  async function persistTaskCompleteNotify(enable: boolean) {
    const updated = await persistCommonSettings({ enable_task_complete_notify: enable });
    if (!updated) return;
    const next = updated.enable_task_complete_notify ?? enable;
    toast(next ? "已开启任务结束提醒" : "已关闭任务结束提醒");
  }

  async function persistNotificationSound(enable: boolean) {
    const updated = await persistCommonSettings({ enable_notification_sound: enable });
    if (!updated) return;
    const next = updated.enable_notification_sound ?? enable;
    toast(next ? "已开启通知音效" : "已关闭通知音效");
  }

  async function persistCommonSettings(patch: Partial<AppSettings>): Promise<AppSettings | null> {
    if (settingsWriteBlocked) {
      blockSettingsWrite();
      return null;
    }
    if (commonSettingsSaving) return null;
    if (rectifierAvailable !== "available") return null;
    if (!appSettings) return null;

    const prev = appSettings;
    try {
      const updated = await commonSettingsMutation.mutateAsync(patch);

      if (!updated) {
        setStreamInternalErrorGuardMs(prev.stream_internal_error_guard_ms);
        setStreamInternalErrorReasoningBufferSeconds(
          prev.stream_internal_error_reasoning_buffer_seconds
        );
        return null;
      }
      const updatedSettings = updated.settings;

      setUpstreamFirstByteTimeoutSeconds(updatedSettings.upstream_first_byte_timeout_seconds);
      setUpstreamStreamIdleTimeoutSeconds(updatedSettings.upstream_stream_idle_timeout_seconds);
      setStreamInternalErrorGuardMs(updatedSettings.stream_internal_error_guard_ms);
      setStreamInternalErrorReasoningBufferSeconds(
        updatedSettings.stream_internal_error_reasoning_buffer_seconds
      );
      setUpstreamRequestTimeoutNonStreamingSeconds(
        updatedSettings.upstream_request_timeout_non_streaming_seconds
      );
      setProviderCooldownSeconds(updatedSettings.provider_cooldown_seconds);
      setProviderBaseUrlPingCacheTtlSeconds(
        updatedSettings.provider_base_url_ping_cache_ttl_seconds
      );
      setCircuitBreakerFailureThreshold(updatedSettings.circuit_breaker_failure_threshold);
      setCircuitBreakerOpenDurationMinutes(updatedSettings.circuit_breaker_open_duration_minutes);
      setUpstreamRetryPolicy(cloneUpstreamRetryPolicy(updatedSettings.upstream_retry_policy));
      setModelRoutingPolicy(cloneModelRoutingPolicy(updatedSettings.model_routing_policy));
      toast("已保存");
      return updatedSettings;
    } catch (err) {
      const formatted = formatActionFailureToast("更新通用网关参数", err);
      logToConsole("error", "更新通用网关参数失败", {
        error: formatted.raw,
        error_code: formatted.error_code ?? undefined,
      });
      toast(formatted.toast);
      setUpstreamFirstByteTimeoutSeconds(prev.upstream_first_byte_timeout_seconds);
      setUpstreamStreamIdleTimeoutSeconds(prev.upstream_stream_idle_timeout_seconds);
      setStreamInternalErrorGuardMs(prev.stream_internal_error_guard_ms);
      setStreamInternalErrorReasoningBufferSeconds(
        prev.stream_internal_error_reasoning_buffer_seconds
      );
      setUpstreamRequestTimeoutNonStreamingSeconds(
        prev.upstream_request_timeout_non_streaming_seconds
      );
      setProviderCooldownSeconds(prev.provider_cooldown_seconds);
      setProviderBaseUrlPingCacheTtlSeconds(prev.provider_base_url_ping_cache_ttl_seconds);
      setCircuitBreakerFailureThreshold(prev.circuit_breaker_failure_threshold);
      setCircuitBreakerOpenDurationMinutes(prev.circuit_breaker_open_duration_minutes);
      setUpstreamRetryPolicy(cloneUpstreamRetryPolicy(prev.upstream_retry_policy));
      setModelRoutingPolicy(cloneModelRoutingPolicy(prev.model_routing_policy));
      return null;
    }
  }

  function blurOnEnter(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") e.currentTarget.blur();
  }

  return {
    tab,
    setTab,
    generalTabProps: {
      availability: rectifierAvailable,
      settingsReadErrorMessage,
      settingsWriteBlocked,
      rectifier: {
        draft: rectifier,
        saving: rectifierSaving,
        persist: persistRectifier,
      },
      toggles: {
        circuitBreakerNotice: {
          enabled: circuitBreakerNoticeEnabled,
          saving: circuitBreakerNoticeSaving,
          persist: persistCircuitBreakerNotice,
        },
        sessionReuse: {
          enabled: sessionReuseEnabled,
          saving: sessionReuseSaving,
          persist: persistSessionReuse,
        },
        codexSessionIdCompletion: {
          enabled: codexSessionIdCompletionEnabled,
          saving: codexSessionIdCompletionSaving,
          persist: persistCodexSessionIdCompletion,
        },
        cacheAnomalyMonitor: {
          enabled: cacheAnomalyMonitorEnabled,
          saving: commonSettingsSaving || settingsWriteBlocked,
          persist: persistCacheAnomalyMonitor,
        },
        taskCompleteNotify: {
          enabled: taskCompleteNotifyEnabled,
          saving: commonSettingsSaving || settingsWriteBlocked,
          persist: persistTaskCompleteNotify,
        },
        notificationSound: {
          enabled: notificationSoundEnabled,
          saving: commonSettingsSaving || settingsWriteBlocked,
          persist: persistNotificationSound,
        },
      },
      commonSettings: {
        appSettings,
        saving: commonSettingsSaving || settingsWriteBlocked,
        persist: persistCommonSettings,
      },
      timeouts: {
        firstByte: {
          value: upstreamFirstByteTimeoutSeconds,
          setValue: setUpstreamFirstByteTimeoutSeconds,
        },
        streamErrorGuard: {
          value: streamInternalErrorGuardMs,
          setValue: setStreamInternalErrorGuardMs,
        },
        streamReasoningBuffer: {
          value: streamInternalErrorReasoningBufferSeconds,
          setValue: setStreamInternalErrorReasoningBufferSeconds,
        },
        streamIdle: {
          value: upstreamStreamIdleTimeoutSeconds,
          setValue: setUpstreamStreamIdleTimeoutSeconds,
        },
        nonStreaming: {
          value: upstreamRequestTimeoutNonStreamingSeconds,
          setValue: setUpstreamRequestTimeoutNonStreamingSeconds,
        },
      },
      circuitBreaker: {
        cooldown: { value: providerCooldownSeconds, setValue: setProviderCooldownSeconds },
        pingCacheTtl: {
          value: providerBaseUrlPingCacheTtlSeconds,
          setValue: setProviderBaseUrlPingCacheTtlSeconds,
        },
        failureThreshold: {
          value: circuitBreakerFailureThreshold,
          setValue: setCircuitBreakerFailureThreshold,
        },
        openDuration: {
          value: circuitBreakerOpenDurationMinutes,
          setValue: setCircuitBreakerOpenDurationMinutes,
        },
      },
      policies: {
        upstreamRetryPolicy,
        setUpstreamRetryPolicy,
        modelRoutingPolicy,
        setModelRoutingPolicy,
      },
      blurOnEnter,
    },
    cx2ccTabProps: {
      appSettings,
      commonSettingsSaving,
      onPersistCommonSettings: persistCommonSettings,
    },
  };
}
