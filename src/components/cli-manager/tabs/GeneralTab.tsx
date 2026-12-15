import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useGatewayMeta } from "../../../hooks/useGatewayMeta";
import { normalizeCliPriorityOrder } from "../../../services/cli/cliPriorityOrder";
import { copyText } from "../../../services/clipboard";
import { CACHE_ANOMALY_MONITOR_GUIDE_COPY } from "../../../services/gateway/cacheAnomalyMonitorConfig";
import {
  gatewayUpstreamProxyDetectIp,
  gatewayUpstreamProxyTest,
} from "../../../services/gateway/gateway";
import { logToConsole } from "../../../services/consoleLog";
import type { AppSettings, SensitiveStringUpdate } from "../../../services/settings/settings";
import type { GatewayRectifierSettingsPatch } from "../../../services/settings/settingsGatewayRectifier";
import {
  MAX_STREAM_INTERNAL_ERROR_GUARD_MS,
  validateUpstreamProxyFields,
} from "../../../services/settings/settingsValidation";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { Input } from "../../../ui/Input";
import { SettingsRow } from "../../../ui/SettingsRow";
import { Switch } from "../../../ui/Switch";
import { NetworkSettingsCard } from "../NetworkSettingsCard";
import { Bell, ChevronDown, Copy, Shield, TrendingDown, Globe, Route, Shuffle } from "lucide-react";
import type { ModelRoutingPolicy, UpstreamRetryPolicy } from "../../../services/settings/settings";
import {
  cloneUpstreamRetryPolicy,
  validateUpstreamRetryPolicy,
} from "../../../services/gateway/upstreamRetryPolicy";
import { RetryPolicyFields } from "../../gateway/RetryPolicyFields";
import {
  cloneModelRoutingPolicy,
  validateModelRoutingPolicy,
} from "../../../services/gateway/modelRoutingPolicy";
import { ModelRoutingPolicyFields } from "../../gateway/ModelRoutingPolicyFields";
import { cn } from "../../../utils/cn";
import { UpstreamErrorResponseRulesCard } from "../UpstreamErrorResponseRulesCard";

type GatewayPolicyAvailability = "checking" | "available" | "unavailable";
const DEFAULT_CODEX_PROVIDER_TEST_MODEL = "gpt-5.4-mini";

type ToggleSetting = {
  enabled: boolean;
  saving: boolean;
  persist: (enabled: boolean) => Promise<void> | void;
};

type NumberDraft = {
  value: number;
  setValue: (value: number) => void;
};

type NumberSettingKey =
  | "upstream_first_byte_timeout_seconds"
  | "stream_internal_error_guard_ms"
  | "upstream_stream_idle_timeout_seconds"
  | "upstream_request_timeout_non_streaming_seconds"
  | "provider_cooldown_seconds"
  | "provider_base_url_ping_cache_ttl_seconds"
  | "circuit_breaker_failure_threshold"
  | "circuit_breaker_open_duration_minutes";

export type GatewayPolicyGeneralTabProps = {
  availability: GatewayPolicyAvailability;
  settingsReadErrorMessage: string | null;
  settingsWriteBlocked: boolean;
  rectifier: {
    draft: GatewayRectifierSettingsPatch;
    saving: boolean;
    persist: (patch: Partial<GatewayRectifierSettingsPatch>) => Promise<void> | void;
  };
  toggles: {
    circuitBreakerNotice: ToggleSetting;
    sessionReuse: ToggleSetting;
    codexSessionIdCompletion: ToggleSetting;
    cacheAnomalyMonitor: ToggleSetting;
    taskCompleteNotify: ToggleSetting;
    notificationSound: ToggleSetting;
  };
  commonSettings: {
    appSettings: AppSettings | null;
    saving: boolean;
    persist: (
      patch: Partial<AppSettings> & { upstream_proxy_password?: SensitiveStringUpdate }
    ) => Promise<AppSettings | null>;
  };
  gatewayToken: {
    onGatewayListenSaved: () => Promise<void>;
    onRotateGatewayToken: () => Promise<void>;
    gatewayTokenActionPending: boolean;
  };
  timeouts: {
    firstByte: NumberDraft;
    streamErrorGuard: NumberDraft;
    streamIdle: NumberDraft;
    nonStreaming: NumberDraft;
  };
  circuitBreaker: {
    cooldown: NumberDraft;
    pingCacheTtl: NumberDraft;
    failureThreshold: NumberDraft;
    openDuration: NumberDraft;
  };
  policies: {
    upstreamRetryPolicy: UpstreamRetryPolicy;
    setUpstreamRetryPolicy: (value: UpstreamRetryPolicy) => void;
    modelRoutingPolicy: ModelRoutingPolicy;
    setModelRoutingPolicy: (value: ModelRoutingPolicy) => void;
  };
  blurOnEnter: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
};

export function GatewayPolicyGeneralTab({
  availability,
  settingsReadErrorMessage,
  settingsWriteBlocked,
  rectifier: { draft: rectifier, saving: rectifierSaving, persist: onPersistRectifier },
  toggles,
  commonSettings: { appSettings, saving: commonSettingsSaving, persist: onPersistCommonSettings },
  gatewayToken,
  timeouts,
  circuitBreaker,
  policies: { upstreamRetryPolicy, setUpstreamRetryPolicy, modelRoutingPolicy, setModelRoutingPolicy },
  blurOnEnter,
}: GatewayPolicyGeneralTabProps) {
  const navigate = useNavigate();
  const { gateway, gatewayAvailable } = useGatewayMeta();
  const baseUrl = gateway?.running ? gateway.base_url?.replace(/\/+$/, "") : null;
  const channels = normalizeCliPriorityOrder(appSettings?.cli_priority_order);
  const settingsDisabled = availability !== "available" || settingsWriteBlocked;
  const rectifierDisabled = rectifierSaving || settingsDisabled;
  const commonSettingsDisabled = commonSettingsSaving || settingsDisabled;
  const savedProviderTestModel =
    appSettings?.codex_provider_test_model?.trim() || DEFAULT_CODEX_PROVIDER_TEST_MODEL;
  const [providerTestModel, setProviderTestModel] = useState(savedProviderTestModel);

  useEffect(() => {
    setProviderTestModel(savedProviderTestModel);
  }, [savedProviderTestModel]);

  async function saveProviderTestModel() {
    if (commonSettingsDisabled) return;
    const normalized = providerTestModel.trim() || DEFAULT_CODEX_PROVIDER_TEST_MODEL;
    setProviderTestModel(normalized);
    const updated = await onPersistCommonSettings({ codex_provider_test_model: normalized });
    setProviderTestModel(
      updated ? updated.codex_provider_test_model?.trim() || normalized : savedProviderTestModel
    );
  }

  function renderNumberSetting(
    setting: NumberSettingKey,
    draft: NumberDraft,
    {
      label,
      subtitle,
      min = 0,
      max,
      unit = "秒",
      error,
      minWhenEnabled,
    }: {
      label: string;
      subtitle: string;
      min?: number;
      max: number;
      unit?: string;
      error: string;
      minWhenEnabled?: number;
    }
  ) {
    return (
      <SettingsRow label={label} subtitle={subtitle}>
        <div className="flex items-center gap-2">
          <Input
            type="number"
            mono
            className={unit === "毫秒" ? "w-24 tabular-nums" : "w-20 tabular-nums"}
            value={draft.value}
            onChange={(e) => {
              const next = e.currentTarget.valueAsNumber;
              if (Number.isFinite(next)) draft.setValue(next);
            }}
            onBlur={(e) => {
              if (!appSettings) return;
              const next = e.currentTarget.valueAsNumber;
              if (
                !Number.isFinite(next) ||
                next < min ||
                next > max ||
                (minWhenEnabled !== undefined && next > 0 && next < minWhenEnabled)
              ) {
                toast(error);
                draft.setValue(appSettings[setting]);
                return;
              }
              void onPersistCommonSettings({ [setting]: next });
            }}
            onKeyDown={blurOnEnter}
            min={min}
            max={max}
            disabled={commonSettingsDisabled}
          />
          <span className="w-8 font-mono text-xs text-muted-foreground">{unit}</span>
        </div>
      </SettingsRow>
    );
  }

  return (
    <div className="space-y-4">
      <Card padding="sm" className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">本地接入端点</h2>
        {!baseUrl ? (
          <p className="text-xs text-muted-foreground">
            {gatewayAvailable === "checking"
              ? "正在检查网关状态…"
              : gatewayAvailable === "unavailable"
                ? "网关状态不可用，暂无法查看接入地址"
                : gateway?.running
                  ? "网关暂未提供接入地址"
                  : "网关未运行，启动后可查看并复制接入地址"}
          </p>
        ) : null}
        <ul aria-label="网关接入地址" className="divide-y divide-line-subtle">
          {[...channels, "v1"].map((channel) => {
            const path = `/${channel}`;
            const address = baseUrl ? `${baseUrl}${path}` : null;
            return (
              <li key={channel} className="flex items-center gap-2 py-1">
                <div className="min-w-0 flex-1">
                  <code className="break-all text-xs text-foreground">{address ?? path}</code>
                  {channel === "v1" ? (
                    <p className="text-xs text-muted-foreground">
                      OpenAI 兼容入口（固定路由至 Codex）
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!address}
                  aria-label={`复制 ${path} 接入地址`}
                  onClick={() => {
                    if (!address) return;
                    void copyText(address).then(
                      () => toast("接入地址已复制"),
                      () => toast("复制接入地址失败")
                    );
                  }}
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card padding="none" className="overflow-hidden">
        <div className="border-b border-line-subtle px-5 py-4">
          <h2 className="text-sm font-semibold text-foreground">通用配置</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">网关整流、通知、超时与熔断策略。</p>
        </div>

        {settingsReadErrorMessage ? (
          <div className="border-b border-amber-500/25 bg-amber-500/10 px-5 py-3 text-xs text-amber-800 dark:text-amber-300">
            {settingsReadErrorMessage}
          </div>
        ) : null}

        {availability === "unavailable" ? (
          <div className="py-8 text-center text-sm text-muted-foreground">数据不可用</div>
        ) : (
          <div className="space-y-4 p-4">
            <div className="rounded-xl border border-line-subtle bg-surface-panel p-4 shadow-card">
              <h3 className="mb-3 flex items-center gap-2 border-b border-line-subtle pb-3 text-sm font-semibold text-foreground">
                <Shield className="h-4 w-4 text-muted-foreground" />
                网关整流器
              </h3>
              <div className="divide-y divide-line-subtle">
                <SettingsRow label="详细供应商错误信息" subtitle="在日志中显示完整的上游错误详情。">
                  <Switch
                    checked={rectifier.verbose_provider_error}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ verbose_provider_error: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="拦截 Anthropic Warmup 请求"
                  subtitle="自动拦截并响应 Anthropic 的预热请求，避免计费。"
                >
                  <Switch
                    checked={rectifier.intercept_anthropic_warmup_requests}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ intercept_anthropic_warmup_requests: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Thinking 签名整流器"
                  subtitle="自动修复 extended thinking 相关的签名问题。"
                >
                  <Switch
                    checked={rectifier.enable_thinking_signature_rectifier}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ enable_thinking_signature_rectifier: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Thinking 预算整流器"
                  subtitle="自动修复 thinking budget 相关的参数问题。"
                >
                  <Switch
                    checked={rectifier.enable_thinking_budget_rectifier}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ enable_thinking_budget_rectifier: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Thinking Effort 冲突整流器"
                  subtitle="上游报告 Thinking 与推理强度冲突时，移除冲突的 effort 参数并重试。"
                >
                  <Switch
                    aria-label="Thinking Effort 冲突整流器"
                    checked={rectifier.enable_thinking_effort_conflict_rectifier}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ enable_thinking_effort_conflict_rectifier: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Gemini Function ID 整流器"
                  subtitle="上游拒绝 functionCall 或 functionResponse 的 ID 时，仅移除对应的 ID 并重试。"
                >
                  <Switch
                    aria-label="Gemini Function ID 整流器"
                    checked={rectifier.enable_gemini_function_id_rectifier}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ enable_gemini_function_id_rectifier: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Responses Input 整流器"
                  subtitle="为 Codex 与 Grok 规范化 /v1/responses 请求的 input 结构。"
                >
                  <Switch
                    aria-label="Responses Input 整流器"
                    checked={rectifier.enable_response_input_rectifier}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ enable_response_input_rectifier: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Billing Header 整流器"
                  subtitle="仅为使用第三方 API Key 的供应商移除 Claude 请求中的 billing header system 块；官方 Anthropic 和 OAuth 请求会保留该块。"
                >
                  <Switch
                    checked={rectifier.enable_billing_header_rectifier}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ enable_billing_header_rectifier: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="Claude metadata.user_id 注入"
                  subtitle="为 Claude 请求自动注入 metadata.user_id 字段。"
                >
                  <Switch
                    checked={rectifier.enable_claude_metadata_user_id_injection}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({
                        enable_claude_metadata_user_id_injection: checked,
                      })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                <SettingsRow
                  label="响应整流（FluxFix）"
                  subtitle="自动修复编码、SSE 格式、截断 JSON 等常见响应问题。"
                >
                  <Switch
                    checked={rectifier.enable_response_fixer}
                    onCheckedChange={(checked) =>
                      void onPersistRectifier({ enable_response_fixer: checked })
                    }
                    disabled={rectifierDisabled}
                  />
                </SettingsRow>
                {rectifier.enable_response_fixer && (
                  <>
                    <SettingsRow label="修复编码问题" className="pl-6">
                      <Switch
                        checked={rectifier.response_fixer_fix_encoding}
                        onCheckedChange={(checked) =>
                          void onPersistRectifier({ response_fixer_fix_encoding: checked })
                        }
                        disabled={rectifierDisabled}
                      />
                    </SettingsRow>
                    <SettingsRow label="修复 SSE 格式" className="pl-6">
                      <Switch
                        checked={rectifier.response_fixer_fix_sse_format}
                        onCheckedChange={(checked) =>
                          void onPersistRectifier({ response_fixer_fix_sse_format: checked })
                        }
                        disabled={rectifierDisabled}
                      />
                    </SettingsRow>
                    <SettingsRow label="修复截断的 JSON" className="pl-6">
                      <Switch
                        checked={rectifier.response_fixer_fix_truncated_json}
                        onCheckedChange={(checked) =>
                          void onPersistRectifier({ response_fixer_fix_truncated_json: checked })
                        }
                        disabled={rectifierDisabled}
                      />
                    </SettingsRow>
                  </>
                )}
                <SettingsRow
                  label="Codex Session ID 补全"
                  subtitle="当 Codex 请求仅提供 session_id 或 prompt_cache_key 之一时，自动补全另一侧；若两者均缺失，则生成并稳定复用会话标识。独立搜索（alpha/search）不参与补全，其兼容处理始终生效。"
                >
                  <Switch
                    checked={toggles.codexSessionIdCompletion.enabled}
                    onCheckedChange={(checked) => void toggles.codexSessionIdCompletion.persist(checked)}
                    disabled={settingsDisabled || toggles.codexSessionIdCompletion.saving}
                  />
                </SettingsRow>
              </div>
            </div>

            <div className="rounded-xl border border-line-subtle bg-surface-panel p-4 shadow-card">
              <h3 className="mb-3 flex items-center gap-2 border-b border-line-subtle pb-3 text-sm font-semibold text-foreground">
                <Route className="h-4 w-4 text-muted-foreground" />
                会话路由
              </h3>
              <div className="divide-y divide-line-subtle">
                <SettingsRow
                  label="会话复用"
                  subtitle="同一会话短时间内优先延续上次成功的供应商。关闭后每次请求按当前激活路由与供应商顺序重新选择，切换设置会清空已有会话绑定。"
                >
                  <Switch
                    checked={toggles.sessionReuse.enabled}
                    onCheckedChange={(checked) => void toggles.sessionReuse.persist(checked)}
                    disabled={settingsDisabled || toggles.sessionReuse.saving}
                  />
                </SettingsRow>
              </div>
            </div>

            <div className="rounded-xl border border-line-subtle bg-surface-panel p-4 shadow-card">
              <div className="mb-3 border-b border-line-subtle pb-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Bell className="h-4 w-4 text-muted-foreground" />
                  通知
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  控制系统通知与音效提醒行为。
                  <span className="ml-1 text-amber-600/80 dark:text-amber-400/80">
                    * 需在系统设置中授予通知权限
                  </span>
                </p>
              </div>
              <div className="divide-y divide-line-subtle">
                <SettingsRow
                  label="任务结束提醒"
                  subtitle="当 AI CLI 工具（Claude/Gemini/Grok：30 秒；Codex：120 秒）请求结束后静默无新请求时，发送系统通知提醒。"
                >
                  <Switch
                    checked={toggles.taskCompleteNotify.enabled}
                    onCheckedChange={(checked) => void toggles.taskCompleteNotify.persist(checked)}
                    disabled={settingsDisabled || toggles.taskCompleteNotify.saving}
                  />
                </SettingsRow>
                <SettingsRow label="熔断通知" subtitle="当服务熔断触发或恢复时，主动发送系统通知。">
                  <Switch
                    checked={toggles.circuitBreakerNotice.enabled}
                    onCheckedChange={(checked) => void toggles.circuitBreakerNotice.persist(checked)}
                    disabled={settingsDisabled || toggles.circuitBreakerNotice.saving}
                  />
                </SettingsRow>
                <SettingsRow
                  label="通知音效"
                  subtitle="使用自定义提示音代替系统默认通知音效，避免重复响铃。"
                >
                  <Switch
                    checked={toggles.notificationSound.enabled}
                    onCheckedChange={(checked) => void toggles.notificationSound.persist(checked)}
                    disabled={settingsDisabled || toggles.notificationSound.saving}
                  />
                </SettingsRow>
              </div>
            </div>

            <div className="rounded-xl border border-line-subtle bg-surface-panel p-4 shadow-card">
              <div className="mb-3 border-b border-line-subtle pb-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <TrendingDown className="h-4 w-4 text-muted-foreground" />
                  缓存异常监测（实验）
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {CACHE_ANOMALY_MONITOR_GUIDE_COPY.overview}
                </p>
              </div>
              <div className="divide-y divide-line-subtle">
                <SettingsRow
                  label="启用缓存异常监测"
                  subtitle={`${CACHE_ANOMALY_MONITOR_GUIDE_COPY.trigger} ${CACHE_ANOMALY_MONITOR_GUIDE_COPY.metric}`}
                >
                  <Switch
                    checked={toggles.cacheAnomalyMonitor.enabled}
                    onCheckedChange={(checked) => void toggles.cacheAnomalyMonitor.persist(checked)}
                    disabled={settingsDisabled || toggles.cacheAnomalyMonitor.saving}
                  />
                </SettingsRow>
              </div>
              <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                <p>{CACHE_ANOMALY_MONITOR_GUIDE_COPY.coldStart}</p>
                <p>{CACHE_ANOMALY_MONITOR_GUIDE_COPY.nonCachingModel}</p>
                <p>{CACHE_ANOMALY_MONITOR_GUIDE_COPY.thresholds}</p>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>
                  提示：告警会以 <span className="font-mono">WARN</span>{" "}
                  写入「控制台」页（无需开启调试日志）。
                </span>
                <Button size="sm" variant="secondary" onClick={() => navigate("/console")}>
                  打开控制台
                </Button>
              </div>
            </div>

            {appSettings ? (
              <div className="rounded-xl border border-line-subtle bg-surface-panel p-4 shadow-card">
                <h3 className="mb-3 flex items-center gap-2 border-b border-line-subtle pb-3 text-sm font-semibold text-foreground">
                  <Shield className="h-4 w-4 text-muted-foreground" />
                  Codex 网关兼容与探活
                </h3>
                <div className="divide-y divide-line-subtle">
                  <SettingsRow
                    label="转发 Codex 模型目录"
                    subtitle="关闭后，Codex 的模型目录请求不再访问上游。客户端仍可使用缓存或内置目录。"
                  >
                    <Switch
                      aria-label="转发 Codex 模型目录"
                      checked={appSettings.forward_codex_model_catalog}
                      onCheckedChange={(checked) =>
                        void onPersistCommonSettings({
                          forward_codex_model_catalog: checked,
                        })
                      }
                      disabled={commonSettingsDisabled}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Responses 过载错误自动重试"
                    subtitle="转发原生 Codex Responses 流时，将 server_is_overloaded 与 slow_down 改写为 server_error，由客户端决定是否重试。"
                  >
                    <Switch
                      aria-label="Responses 过载错误自动重试"
                      checked={appSettings.enable_codex_responses_overload_error_rewrite}
                      onCheckedChange={(checked) =>
                        void onPersistCommonSettings({
                          enable_codex_responses_overload_error_rewrite: checked,
                        })
                      }
                      disabled={commonSettingsDisabled}
                    />
                  </SettingsRow>
                  <SettingsRow
                    label="Codex 默认探活模型"
                    subtitle="供应商未单独指定探活模型时使用此值。"
                  >
                    <Input
                      aria-label="Codex 默认探活模型"
                      value={providerTestModel}
                      placeholder={DEFAULT_CODEX_PROVIDER_TEST_MODEL}
                      className="w-56 max-w-full"
                      onChange={(e) => setProviderTestModel(e.currentTarget.value)}
                      onBlur={() => void saveProviderTestModel()}
                      onKeyDown={blurOnEnter}
                      disabled={commonSettingsDisabled}
                      mono
                    />
                  </SettingsRow>
                </div>
              </div>
            ) : null}

            {appSettings ? (
              <>
                <NetworkSettingsCard
                  available={availability === "available"}
                  saving={commonSettingsDisabled}
                  settings={appSettings}
                  onPersistSettings={onPersistCommonSettings}
                  {...gatewayToken}
                />
                <UpstreamProxySettingsCard
                  available={availability === "available"}
                  saving={commonSettingsDisabled}
                  settings={appSettings}
                  onPersistSettings={onPersistCommonSettings}
                />
              </>
            ) : null}

            <div className="rounded-xl border border-line-subtle bg-surface-panel p-4 shadow-card">
              <div className="mb-3 border-b border-line-subtle pb-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Shield className="h-4 w-4 text-muted-foreground" />
                  超时策略
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  控制上游请求的超时行为。0 表示禁用（交由上游/网络自行超时）。
                </p>
              </div>
              <div className="divide-y divide-line-subtle">
                {renderNumberSetting("upstream_first_byte_timeout_seconds", timeouts.firstByte, {
                  label: "首字节超时（0=禁用）",
                  subtitle: "等待上游返回第一个字节的最大时间。",
                  max: 3600,
                  error: "上游首字节超时必须为 0-3600 秒",
                })}

                {renderNumberSetting("stream_internal_error_guard_ms", timeouts.streamErrorGuard, {
                  label: "流内部错误观察窗口",
                  subtitle: "从首个有效输出开始暂存响应，以便在提交给客户端前识别并重试流内部错误。0 表示不额外等待。",
                  max: MAX_STREAM_INTERNAL_ERROR_GUARD_MS,
                  unit: "毫秒",
                  error: `流内部错误观察窗口必须为 0-${MAX_STREAM_INTERNAL_ERROR_GUARD_MS} 毫秒`,
                })}

                {renderNumberSetting("upstream_stream_idle_timeout_seconds", timeouts.streamIdle, {
                  label: "流式空闲超时（0=禁用，启用时最小60秒）",
                  subtitle:
                    "流式响应中两次数据之间的最大静默时间。原生（非桥接）Codex Responses SSE 还用此值限制首次有效输出的等待：每次上游尝试从收到响应头起计时，心跳和空状态事件不会延长等待。首次有效输出后解除这项期限。",
                  max: 3600,
                  minWhenEnabled: 60,
                  error: "上游流式空闲超时必须为 0（禁用）或 60-3600 秒",
                })}

                {renderNumberSetting(
                  "upstream_request_timeout_non_streaming_seconds",
                  timeouts.nonStreaming,
                  {
                    label: "非流式总超时（0=禁用）",
                    subtitle: "非流式请求的总超时时间。",
                    max: 86400,
                    error: "上游非流式总超时必须为 0-86400 秒",
                  }
                )}
              </div>
            </div>

            <CollapsibleSettingsCard
              icon={<Shield className="h-4 w-4" />}
              title="熔断与重试"
              subtitle="控制 Provider 失败后的冷却、瞬时重试与熔断行为。"
              iconClassName="border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400"
            >
              <div className="divide-y divide-line-subtle">
                {renderNumberSetting("provider_cooldown_seconds", circuitBreaker.cooldown, {
                  label: "Provider 冷却",
                  subtitle: "单个 Provider 失败后的短暂冷却时间。",
                  max: 3600,
                  error: "短熔断冷却必须为 0-3600 秒",
                })}

                {renderNumberSetting(
                  "provider_base_url_ping_cache_ttl_seconds",
                  circuitBreaker.pingCacheTtl,
                  {
                    label: "Ping 选择缓存 TTL",
                    subtitle: "Provider 可用性 ping 结果的缓存有效期。",
                    min: 1,
                    max: 3600,
                    error: "Ping 选择缓存 TTL 必须为 1-3600 秒",
                  }
                )}

                {renderNumberSetting(
                  "circuit_breaker_failure_threshold",
                  circuitBreaker.failureThreshold,
                  {
                    label: "熔断阈值",
                    subtitle: "连续失败达到此次数后触发熔断。",
                    min: 1,
                    max: 50,
                    unit: "次",
                    error: "熔断阈值必须为 1-50",
                  }
                )}

                {renderNumberSetting(
                  "circuit_breaker_open_duration_minutes",
                  circuitBreaker.openDuration,
                  {
                    label: "熔断时长",
                    subtitle: "触发熔断后暂停该 Provider 的持续时间。",
                    min: 1,
                    max: 1440,
                    unit: "分钟",
                    error: "熔断时长必须为 1-1440 分钟",
                  }
                )}
              </div>
              <div className="mt-4 border-t border-line-subtle pt-4">
                <RetryPolicyFields
                  policy={upstreamRetryPolicy}
                  disabled={commonSettingsDisabled}
                  onChange={(next) => {
                    setUpstreamRetryPolicy(next);
                  }}
                />
                <div className="mt-3 flex justify-end">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={commonSettingsDisabled}
                    onClick={async () => {
                      if (!appSettings) return;
                      const validationMessage = validateUpstreamRetryPolicy(upstreamRetryPolicy);
                      if (validationMessage) {
                        toast(validationMessage);
                        return;
                      }
                      const updated = await onPersistCommonSettings({
                        upstream_retry_policy: upstreamRetryPolicy,
                      });
                      if (updated) {
                        setUpstreamRetryPolicy(
                          cloneUpstreamRetryPolicy(updated.upstream_retry_policy)
                        );
                      }
                    }}
                  >
                    保存重试策略
                  </Button>
                </div>
              </div>
            </CollapsibleSettingsCard>
            {appSettings ? (
              <UpstreamErrorResponseRulesCard
                rules={appSettings.upstream_error_response_rules}
                disabled={commonSettingsDisabled}
                onPersist={(rules) =>
                  onPersistCommonSettings({ upstream_error_response_rules: rules })
                }
              />
            ) : null}

            <CollapsibleSettingsCard
              icon={<Shuffle className="h-4 w-4" />}
              title="模型路由"
              subtitle="全局模型名称与思考强度覆盖。"
              iconClassName="border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            >
              <ModelRoutingPolicyFields
                policy={modelRoutingPolicy}
                disabled={commonSettingsDisabled}
                onChange={setModelRoutingPolicy}
              />
              <div className="mt-3 flex justify-end">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={commonSettingsDisabled}
                  onClick={async () => {
                    if (!appSettings) return;
                    const validationMessage = validateModelRoutingPolicy(modelRoutingPolicy);
                    if (validationMessage) {
                      toast(validationMessage);
                      return;
                    }
                    const updated = await onPersistCommonSettings({
                      model_routing_policy: modelRoutingPolicy,
                    });
                    if (updated) {
                      setModelRoutingPolicy(cloneModelRoutingPolicy(updated.model_routing_policy));
                    }
                  }}
                >
                  保存模型路由
                </Button>
              </div>
            </CollapsibleSettingsCard>
          </div>
        )}
      </Card>
    </div>
  );
}

function CollapsibleSettingsCard({
  icon,
  iconClassName,
  title,
  subtitle,
  children,
}: {
  icon: ReactNode;
  iconClassName?: string;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="overflow-hidden rounded-xl border border-line-subtle bg-surface-panel shadow-card">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-state-hover/50"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <div
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border",
              iconClassName
            )}
          >
            {icon}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-foreground">{title}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">{subtitle}</div>
          </div>
        </div>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180"
          )}
        />
      </button>
      {open ? <div className="border-t border-line-subtle px-5 py-4">{children}</div> : null}
    </div>
  );
}

type UpstreamProxySettingsCardProps = {
  available: boolean;
  saving: boolean;
  settings: AppSettings;
  onPersistSettings: (
    patch: Partial<AppSettings> & { upstream_proxy_password?: SensitiveStringUpdate }
  ) => Promise<AppSettings | null>;
};

function UpstreamProxySettingsCard({
  available,
  saving,
  settings,
  onPersistSettings,
}: UpstreamProxySettingsCardProps) {
  const [proxyUrl, setProxyUrl] = useState(settings.upstream_proxy_url ?? "");
  const [proxyUsername, setProxyUsername] = useState(settings.upstream_proxy_username ?? "");
  const [proxyPassword, setProxyPassword] = useState("");
  const [clearSavedPassword, setClearSavedPassword] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [detectingExitIp, setDetectingExitIp] = useState(false);
  const [hasPendingEdits, setHasPendingEdits] = useState(false);
  const disabled = !available || saving;

  useEffect(() => {
    if (hasPendingEdits) return;
    setProxyUrl(settings.upstream_proxy_url ?? "");
    setProxyUsername(settings.upstream_proxy_username ?? "");
    setProxyPassword("");
    setClearSavedPassword(false);
  }, [
    hasPendingEdits,
    settings.upstream_proxy_password_configured,
    settings.upstream_proxy_url,
    settings.upstream_proxy_username,
  ]);

  function resolveProxyPasswordPatch(): SensitiveStringUpdate {
    if (clearSavedPassword) {
      return { mode: "clear" };
    }
    if (proxyPassword.trim()) {
      return { mode: "replace", value: proxyPassword };
    }
    return { mode: "preserve" };
  }

  function resetProxyDraft() {
    setProxyUrl(settings.upstream_proxy_url);
    setProxyUsername(settings.upstream_proxy_username);
    setProxyPassword("");
    setClearSavedPassword(false);
    setHasPendingEdits(false);
  }

  function validateProxyDraft(options: {
    enabled: boolean;
    requireUrl?: boolean;
    validateUrlWhenPresent?: boolean;
  }) {
    const message = validateUpstreamProxyFields({
      enabled: options.enabled,
      requireUrl: options.requireUrl,
      validateUrlWhenPresent: options.validateUrlWhenPresent,
      url: proxyUrl,
      username: proxyUsername,
      passwordUpdate: resolveProxyPasswordPatch(),
    });
    if (message) {
      toast(message);
      return false;
    }
    return true;
  }

  async function handleProxyEnabledChange(enabled: boolean) {
    if (disabled) return;
    if (enabled && !proxyUrl.trim()) {
      toast("请先输入代理地址");
      return;
    }
    if (!validateProxyDraft({ enabled, validateUrlWhenPresent: enabled })) {
      return;
    }
    const updated = await onPersistSettings({
      upstream_proxy_enabled: enabled,
      upstream_proxy_url: proxyUrl.trim(),
      upstream_proxy_username: proxyUsername.trim(),
      upstream_proxy_password: resolveProxyPasswordPatch(),
    });
    if (updated) {
      setProxyPassword("");
      setClearSavedPassword(false);
      toast.success(enabled ? "代理已启用" : "代理已禁用");
    }
  }

  async function persistProxyFields(options?: { successMessage?: string }) {
    if (disabled) return;
    const trimmedUrl = proxyUrl.trim();
    const trimmedUsername = proxyUsername.trim();
    const sensitiveChanged = clearSavedPassword || proxyPassword.trim().length > 0;
    const fieldsChanged =
      trimmedUrl !== settings.upstream_proxy_url ||
      trimmedUsername !== settings.upstream_proxy_username ||
      sensitiveChanged;

    if (!fieldsChanged) {
      setHasPendingEdits(false);
      return;
    }
    if (settings.upstream_proxy_enabled && !trimmedUrl) {
      toast("代理已启用时地址不能为空");
      resetProxyDraft();
      return;
    }
    if (
      !validateProxyDraft({
        enabled: settings.upstream_proxy_enabled,
        validateUrlWhenPresent: true,
      })
    ) {
      resetProxyDraft();
      return;
    }
    const updated = await onPersistSettings({
      upstream_proxy_url: trimmedUrl,
      upstream_proxy_username: trimmedUsername,
      upstream_proxy_password: resolveProxyPasswordPatch(),
    });
    setHasPendingEdits(false);
    if (!updated) {
      resetProxyDraft();
      return;
    }
    setProxyPassword("");
    setClearSavedPassword(false);
    if (options?.successMessage) {
      toast.success(options.successMessage);
    }
  }

  async function handleTestProxy() {
    if (disabled || testingConnection || detectingExitIp) return;
    const trimmed = proxyUrl.trim();
    if (!trimmed) {
      toast("请先输入代理地址");
      return;
    }
    const validationMessage = validateUpstreamProxyFields({
      requireUrl: true,
      url: trimmed,
      username: proxyUsername,
      password: proxyPassword,
    });
    if (validationMessage) {
      toast(validationMessage);
      return;
    }
    setTestingConnection(true);
    try {
      await gatewayUpstreamProxyTest({
        proxyUrl: trimmed,
        proxyUsername: proxyUsername.trim() || undefined,
        proxyPassword: proxyPassword || undefined,
      });
      toast.success("代理连接测试成功");
    } catch (err) {
      logToConsole("error", "代理连接测试失败", { error: String(err) });
      toast.error(`代理连接测试失败: ${String(err)}`);
    } finally {
      setTestingConnection(false);
    }
  }

  async function handleDetectProxyExitIp() {
    if (disabled || testingConnection || detectingExitIp) return;
    const trimmed = proxyUrl.trim();
    if (!trimmed) {
      toast("请先输入代理地址");
      return;
    }
    const validationMessage = validateUpstreamProxyFields({
      requireUrl: true,
      url: trimmed,
      username: proxyUsername,
      password: proxyPassword,
    });
    if (validationMessage) {
      toast(validationMessage);
      return;
    }
    setDetectingExitIp(true);
    try {
      const exitIp = await gatewayUpstreamProxyDetectIp({
        proxyUrl: trimmed,
        proxyUsername: proxyUsername.trim() || undefined,
        proxyPassword: proxyPassword || undefined,
      });
      toast.success(`代理出口 IP: ${exitIp}`);
    } catch (err) {
      logToConsole("error", "代理出口 IP 检测失败", { error: String(err) });
      toast.error(`代理出口 IP 检测失败: ${String(err)}`);
    } finally {
      setDetectingExitIp(false);
    }
  }

  return (
    <div className="rounded-xl border border-line-subtle bg-surface-panel p-4 shadow-card">
      <div className="mb-3 border-b border-line-subtle pb-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Globe className="h-4 w-4 text-muted-foreground" />
          上游代理
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          网关向上游 AI 服务（Claude/Codex/Gemini）发起请求时使用的代理。支持
          http/https/socks5/socks5h 协议。
        </p>
      </div>
      <div className="divide-y divide-line-subtle">
        <SettingsRow label="启用上游代理" subtitle="启用后，所有上游请求将通过指定代理发送。">
          <Switch
            checked={settings.upstream_proxy_enabled}
            onCheckedChange={handleProxyEnabledChange}
            disabled={disabled}
          />
        </SettingsRow>
        <SettingsRow
          label="代理地址"
          subtitle="格式：protocol://host:port（如 socks5://127.0.0.1:1080）"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              mono
              value={proxyUrl}
              onChange={(e) => {
                setHasPendingEdits(true);
                setProxyUrl(e.currentTarget.value);
              }}
              onBlur={() =>
                void persistProxyFields({
                  successMessage: settings.upstream_proxy_enabled ? "代理地址已更新" : undefined,
                })
              }
              placeholder="http://127.0.0.1:7890"
              style={{ width: "16rem" }}
              disabled={disabled}
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={handleTestProxy}
              disabled={disabled || testingConnection || detectingExitIp || !proxyUrl.trim()}
            >
              {testingConnection ? "测试中…" : "测试连接"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={handleDetectProxyExitIp}
              disabled={disabled || testingConnection || detectingExitIp || !proxyUrl.trim()}
            >
              {detectingExitIp ? "检测中…" : "检测出口 IP"}
            </Button>
          </div>
        </SettingsRow>
        <SettingsRow label="用户名" subtitle="可选。建议在此填写，而不是把用户名写进 URL。">
          <Input
            type="text"
            value={proxyUsername}
            onChange={(e) => {
              setHasPendingEdits(true);
              setProxyUsername(e.currentTarget.value);
            }}
            onBlur={() =>
              void persistProxyFields({
                successMessage: settings.upstream_proxy_enabled ? "代理认证信息已更新" : undefined,
              })
            }
            placeholder="proxy-user"
            style={{ width: "16rem" }}
            disabled={disabled}
          />
        </SettingsRow>
        <SettingsRow label="密码" subtitle="可选。密码会单独保存，不需要手动写进代理 URL。">
          <Input
            type="password"
            value={proxyPassword}
            onChange={(e) => {
              setHasPendingEdits(true);
              setProxyPassword(e.currentTarget.value);
              setClearSavedPassword(false);
            }}
            onBlur={() =>
              void persistProxyFields({
                successMessage: settings.upstream_proxy_enabled ? "代理认证信息已更新" : undefined,
              })
            }
            placeholder={
              settings.upstream_proxy_password_configured
                ? "留空表示保留已保存密码"
                : "proxy-password"
            }
            style={{ width: "16rem" }}
            disabled={disabled}
          />
          {settings.upstream_proxy_password_configured ? (
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span>{clearSavedPassword ? "保存后会删除已保存密码" : "已保存代理密码"}</span>
              <button
                type="button"
                className="text-accent hover:text-accent/80"
                disabled={disabled}
                onClick={() => {
                  setHasPendingEdits(true);
                  setProxyPassword("");
                  setClearSavedPassword((prev) => !prev);
                }}
              >
                {clearSavedPassword ? "取消清空" : "清空已保存密码"}
              </button>
            </div>
          ) : null}
        </SettingsRow>
      </div>
    </div>
  );
}
