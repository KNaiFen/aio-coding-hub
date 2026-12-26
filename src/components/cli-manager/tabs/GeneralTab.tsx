import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { CACHE_ANOMALY_MONITOR_GUIDE_COPY } from "../../../services/gateway/cacheAnomalyMonitorConfig";
import type {
  AppSettings,
  ModelRoutingPolicy,
  UpstreamRetryPolicy,
} from "../../../services/settings/settings";
import type { GatewayRectifierSettingsPatch } from "../../../services/settings/settingsGatewayRectifier";
import {
  MAX_STREAM_INTERNAL_ERROR_GUARD_MS,
  MAX_STREAM_INTERNAL_ERROR_REASONING_BUFFER_SECONDS,
} from "../../../services/settings/settingsValidation";
import {
  cloneUpstreamRetryPolicy,
  validateUpstreamRetryPolicy,
} from "../../../services/gateway/upstreamRetryPolicy";
import {
  cloneModelRoutingPolicy,
  validateModelRoutingPolicy,
} from "../../../services/gateway/modelRoutingPolicy";
import type { GatewayPolicyGeneralSectionKey } from "../../../pages/gateway-policy/useGatewayPolicyPageDataModel";
import { Button } from "../../../ui/Button";
import { Input } from "../../../ui/Input";
import { SettingsRow } from "../../../ui/SettingsRow";
import { Switch } from "../../../ui/Switch";
import { cn } from "../../../utils/cn";
import { NetworkSettingsCard } from "../NetworkSettingsCard";
import { UpstreamErrorResponseRulesCard } from "../UpstreamErrorResponseRulesCard";
import { RetryPolicyFields } from "../../gateway/RetryPolicyFields";
import { ModelRoutingPolicyFields } from "../../gateway/ModelRoutingPolicyFields";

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
  | "stream_internal_error_reasoning_buffer_seconds"
  | "upstream_stream_idle_timeout_seconds"
  | "upstream_request_timeout_non_streaming_seconds"
  | "provider_cooldown_seconds"
  | "provider_base_url_ping_cache_ttl_seconds"
  | "circuit_breaker_failure_threshold"
  | "circuit_breaker_open_duration_minutes";

export type GatewayPolicyGeneralTabProps = {
  section?: GatewayPolicyGeneralSectionKey;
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
    persist: (patch: Partial<AppSettings>) => Promise<AppSettings | null>;
  };
  onOpenProxyTab?: () => void;
  gatewayToken: {
    onGatewayListenSaved: () => Promise<void>;
    onRotateGatewayToken: () => Promise<void>;
    gatewayTokenActionPending: boolean;
  };
  timeouts: {
    firstByte: NumberDraft;
    streamErrorGuard: NumberDraft;
    streamReasoningBuffer: NumberDraft;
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

const SECTION_META: Record<
  GatewayPolicyGeneralSectionKey,
  { title: string; subtitle: string; wide?: boolean }
> = {
  rectifier: {
    title: "整流与兼容",
    subtitle: "自动修正上游请求头、Thinking 签名、流式响应与 Codex 协议兼容。",
  },
  network: {
    title: "网络与超时",
    subtitle: "配置监听地址、出站代理入口与上游请求超时行为。",
  },
  session: {
    title: "会话与提醒",
    subtitle: "管理会话粘性复用、系统通知提醒与缓存异常监测。",
  },
  retry: {
    title: "熔断与重试",
    subtitle: "控制供应商失败后的冷却、熔断阈值与瞬时重试策略。",
    wide: true,
  },
  error_rules: {
    title: "错误响应规则",
    subtitle: "按状态码或关键词匹配最终上游错误，自定义返回给客户端的状态码与提示文本。",
    wide: true,
  },
  model_routing: {
    title: "全局模型路由",
    subtitle: "配置全局模型名称映射与思考强度覆盖（供应商未单独覆盖时生效）。",
    wide: true,
  },
};

function PolicySectionBlock({
  title,
  description,
  aside,
  children,
}: {
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="py-4 first:pt-0">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2">
        <div className="min-w-0">
          <h3 className="text-[13.5px] font-semibold tracking-[-0.015em] text-foreground">
            {title}
          </h3>
          {description ? (
            <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {description}
            </div>
          ) : null}
        </div>
        {aside ? <div className="shrink-0">{aside}</div> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function GatewayPolicyGeneralTab({
  section = "rectifier",
  availability,
  settingsReadErrorMessage,
  settingsWriteBlocked,
  rectifier: { draft: rectifier, saving: rectifierSaving, persist: onPersistRectifier },
  toggles,
  commonSettings: { appSettings, saving: commonSettingsSaving, persist: onPersistCommonSettings },
  onOpenProxyTab,
  gatewayToken,
  timeouts,
  circuitBreaker,
  policies: { upstreamRetryPolicy, setUpstreamRetryPolicy, modelRoutingPolicy, setModelRoutingPolicy },
  blurOnEnter,
}: GatewayPolicyGeneralTabProps) {
  const navigate = useNavigate();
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
            className={unit === "毫秒" ? "h-8 w-24 text-xs tabular-nums" : "h-8 w-20 text-xs tabular-nums"}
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

  const meta = SECTION_META[section];
  const containerWidthClass = meta.wide ? "max-w-[1020px]" : "max-w-[880px]";

  async function handleSaveRetryPolicy() {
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
      setUpstreamRetryPolicy(cloneUpstreamRetryPolicy(updated.upstream_retry_policy));
    }
  }

  async function handleSaveModelRoutingPolicy() {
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
  }

  return (
    <div className="min-h-full">
      <div className="border-b border-line-subtle bg-surface-inset/45">
        <div
          className={cn(
            "mx-auto flex w-full flex-wrap items-center justify-between gap-3 px-6 py-2.5",
            containerWidthClass
          )}
        >
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              {meta.title}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">{meta.subtitle}</p>
          </div>
          {availability === "available" && section === "retry" ? (
            <Button
              variant="primary"
              size="sm"
              disabled={commonSettingsDisabled}
              onClick={() => void handleSaveRetryPolicy()}
              className="whitespace-nowrap"
            >
              保存重试策略
            </Button>
          ) : availability === "available" && section === "model_routing" ? (
            <Button
              variant="primary"
              size="sm"
              disabled={commonSettingsDisabled}
              onClick={() => void handleSaveModelRoutingPolicy()}
              className="whitespace-nowrap"
            >
              保存模型路由
            </Button>
          ) : null}
        </div>
      </div>

      <div className={cn("mx-auto w-full px-6 py-4 pb-10", containerWidthClass)}>
        {settingsReadErrorMessage ? (
          <div className="mb-4 border-l-2 border-amber-500 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            {settingsReadErrorMessage}
          </div>
        ) : null}

        {availability === "unavailable" ? (
          <div className="py-10 text-center text-sm text-muted-foreground">数据不可用</div>
        ) : section === "rectifier" ? (
          <div className="divide-y divide-line-subtle">
            <PolicySectionBlock
              title="网关整流器"
              description="自动修正上游请求头、Thinking 签名与流式响应兼容性问题。"
            >
              <div className="divide-y divide-line-subtle/65">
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
                {rectifier.enable_response_fixer ? (
                  <div className="my-1 divide-y divide-line-subtle/60 border-l-2 border-primary/45 bg-surface-inset/60 pl-3.5 pr-2">
                    <SettingsRow label="修复编码问题" className="py-1.5">
                      <Switch
                        checked={rectifier.response_fixer_fix_encoding}
                        onCheckedChange={(checked) =>
                          void onPersistRectifier({ response_fixer_fix_encoding: checked })
                        }
                        disabled={rectifierDisabled}
                      />
                    </SettingsRow>
                    <SettingsRow label="修复 SSE 格式" className="py-1.5">
                      <Switch
                        checked={rectifier.response_fixer_fix_sse_format}
                        onCheckedChange={(checked) =>
                          void onPersistRectifier({ response_fixer_fix_sse_format: checked })
                        }
                        disabled={rectifierDisabled}
                      />
                    </SettingsRow>
                    <SettingsRow label="修复截断的 JSON" className="py-1.5">
                      <Switch
                        checked={rectifier.response_fixer_fix_truncated_json}
                        onCheckedChange={(checked) =>
                          void onPersistRectifier({ response_fixer_fix_truncated_json: checked })
                        }
                        disabled={rectifierDisabled}
                      />
                    </SettingsRow>
                  </div>
                ) : null}
                <SettingsRow
                  label="Codex Session ID 补全"
                  subtitle="当 Codex 请求仅提供 session_id 或 prompt_cache_key 之一时，自动补全另一侧；若两者均缺失，则生成并稳定复用会话标识。独立搜索（alpha/search）不参与补全，其兼容处理始终生效。"
                >
                  <Switch
                    checked={toggles.codexSessionIdCompletion.enabled}
                    onCheckedChange={(checked) =>
                      void toggles.codexSessionIdCompletion.persist(checked)
                    }
                    disabled={settingsDisabled || toggles.codexSessionIdCompletion.saving}
                  />
                </SettingsRow>
              </div>
            </PolicySectionBlock>

            {appSettings ? (
              <PolicySectionBlock
                title="Codex 网关兼容与探活"
                description="配置 Codex 模型目录转发、Responses 流过载改写与默认探活模型。"
              >
                <div className="divide-y divide-line-subtle/65">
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
                      className="h-8 w-56 max-w-full text-xs"
                      onChange={(e) => setProviderTestModel(e.currentTarget.value)}
                      onBlur={() => void saveProviderTestModel()}
                      onKeyDown={blurOnEnter}
                      disabled={commonSettingsDisabled}
                      mono
                    />
                  </SettingsRow>
                </div>
              </PolicySectionBlock>
            ) : null}
          </div>
        ) : section === "network" ? (
          <div className="divide-y divide-line-subtle">
            {appSettings ? (
              <>
                <NetworkSettingsCard
                  available={availability === "available"}
                  saving={commonSettingsDisabled}
                  settings={appSettings}
                  onPersistSettings={onPersistCommonSettings}
                  {...gatewayToken}
                />
                {onOpenProxyTab ? (
                  <PolicySectionBlock
                    title="出站代理"
                    description="多预设代理、默认上游代理、AIO 自身代理与 Bypass 规则统一在「代理管理」中配置。"
                  >
                    <SettingsRow
                      label="代理管理"
                      subtitle="AIO 已禁用系统代理，可在代理管理中配置多个预设并按需分流。"
                    >
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={onOpenProxyTab}
                        className="whitespace-nowrap"
                      >
                        前往代理管理
                      </Button>
                    </SettingsRow>
                  </PolicySectionBlock>
                ) : null}
              </>
            ) : null}

            <PolicySectionBlock
              title="超时策略"
              description="控制上游请求的超时行为。0 表示禁用（交由上游/网络自行超时）。"
            >
              <div className="divide-y divide-line-subtle/65">
                {renderNumberSetting("upstream_first_byte_timeout_seconds", timeouts.firstByte, {
                  label: "首字节超时（0=禁用）",
                  subtitle: "等待上游返回第一个字节的最大时间。",
                  max: 3600,
                  error: "上游首字节超时必须为 0-3600 秒",
                })}

                {renderNumberSetting("stream_internal_error_guard_ms", timeouts.streamErrorGuard, {
                  label: "流内部错误观察窗口",
                  subtitle:
                    "从首个有效输出开始短暂暂存响应，以便在提交给客户端前识别并重试流内部错误（适用于所有支持的流式协议）。开启下方思考期缓冲后，思考阶段将先按缓冲上限暂存，待出现首个可见正文或工具调用后再按本窗口提交；0 表示不额外等待。",
                  max: MAX_STREAM_INTERNAL_ERROR_GUARD_MS,
                  unit: "毫秒",
                  error: `流内部错误观察窗口必须为 0-${MAX_STREAM_INTERNAL_ERROR_GUARD_MS} 毫秒`,
                })}

                {renderNumberSetting(
                  "stream_internal_error_reasoning_buffer_seconds",
                  timeouts.streamReasoningBuffer,
                  {
                    label: "思考期错误缓冲上限（0=禁用）",
                    subtitle:
                      "仅在尚未收到可见正文或工具调用、只收到思考内容时生效，最多额外暂存该秒数。超过上限、收到首个可见输出或达到 1 MiB 缓存上限后立即进入常规观察窗口/提交；0 表示禁用（不增加首字延迟）。",
                    max: MAX_STREAM_INTERNAL_ERROR_REASONING_BUFFER_SECONDS,
                    unit: "秒",
                    error: `思考期错误缓冲上限必须为 0-${MAX_STREAM_INTERNAL_ERROR_REASONING_BUFFER_SECONDS} 秒`,
                  }
                )}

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
            </PolicySectionBlock>
          </div>
        ) : section === "session" ? (
          <div className="divide-y divide-line-subtle">
            <PolicySectionBlock
              title="会话路由"
              description="控制同一会话在连续请求中是否保持绑定至上次成功的供应商。"
            >
              <div className="divide-y divide-line-subtle/65">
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
            </PolicySectionBlock>

            <PolicySectionBlock
              title="通知"
              description={
                <>
                  控制系统通知与音效提醒行为。
                  <span className="mt-1 block text-amber-600/85 dark:text-amber-400/85">
                    * 需在系统设置中授予通知权限
                  </span>
                </>
              }
            >
              <div className="divide-y divide-line-subtle/65">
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
                    onCheckedChange={(checked) =>
                      void toggles.circuitBreakerNotice.persist(checked)
                    }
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
            </PolicySectionBlock>

            <PolicySectionBlock
              title="缓存异常监测（实验）"
              description={CACHE_ANOMALY_MONITOR_GUIDE_COPY.overview}
              aside={
                <Button size="sm" variant="ghost" onClick={() => navigate("/console")}>
                  打开控制台
                </Button>
              }
            >
              <div className="divide-y divide-line-subtle/65">
                <SettingsRow
                  label="启用缓存异常监测"
                  subtitle={`${CACHE_ANOMALY_MONITOR_GUIDE_COPY.trigger} ${CACHE_ANOMALY_MONITOR_GUIDE_COPY.metric}`}
                >
                  <Switch
                    checked={toggles.cacheAnomalyMonitor.enabled}
                    onCheckedChange={(checked) =>
                      void toggles.cacheAnomalyMonitor.persist(checked)
                    }
                    disabled={settingsDisabled || toggles.cacheAnomalyMonitor.saving}
                  />
                </SettingsRow>
              </div>
              <div className="mt-3 space-y-1 border-l-2 border-line-subtle pl-3 text-xs leading-relaxed text-muted-foreground">
                <p>{CACHE_ANOMALY_MONITOR_GUIDE_COPY.coldStart}</p>
                <p>{CACHE_ANOMALY_MONITOR_GUIDE_COPY.nonCachingModel}</p>
                <p>{CACHE_ANOMALY_MONITOR_GUIDE_COPY.thresholds}</p>
                <p className="pt-0.5">
                  提示：告警会以 <span className="font-mono text-foreground">WARN</span>{" "}
                  写入「控制台」页（无需开启调试日志）。
                </p>
              </div>
            </PolicySectionBlock>
          </div>
        ) : section === "retry" ? (
          <div className="divide-y divide-line-subtle">
            <PolicySectionBlock
              title="冷却与熔断参数"
              description="控制单个供应商失败后的冷却与自动熔断恢复时间。"
            >
              <div className="divide-y divide-line-subtle/65">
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
            </PolicySectionBlock>

            <PolicySectionBlock
              title="上游瞬时重试策略"
              description="配置按 HTTP 状态码、传输异常或流内部错误触发的自动重试规则。"
            >
              <RetryPolicyFields
                policy={upstreamRetryPolicy}
                disabled={commonSettingsDisabled}
                onChange={setUpstreamRetryPolicy}
              />
            </PolicySectionBlock>
          </div>
        ) : section === "error_rules" ? (
          appSettings ? (
            <UpstreamErrorResponseRulesCard
              embedded
              rules={appSettings.upstream_error_response_rules}
              disabled={commonSettingsDisabled}
              onPersist={(rules) =>
                onPersistCommonSettings({ upstream_error_response_rules: rules })
              }
            />
          ) : null
        ) : (
          <PolicySectionBlock
            title="路由规则"
            description="按来源模型与思考强度映射到目标模型或覆盖推理强度。"
          >
            <ModelRoutingPolicyFields
              policy={modelRoutingPolicy}
              disabled={commonSettingsDisabled}
              onChange={setModelRoutingPolicy}
            />
          </PolicySectionBlock>
        )}
      </div>
    </div>
  );
}
