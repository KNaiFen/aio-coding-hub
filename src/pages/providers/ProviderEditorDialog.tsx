import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type {
  CliKey,
  ModelRoutingPolicy,
  ProviderSummary,
  UpstreamRetryPolicy,
} from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Switch } from "../../ui/Switch";
import { TabList } from "../../ui/TabList";
import type { ProviderEditorInitialValues } from "./providerDuplicate";
import { useProviderEditorForm } from "./useProviderEditorForm";
import { OAuthSection } from "./OAuthSection";
import { Cx2ccSection } from "./Cx2ccSection";
import { CodexBridgeSection } from "./CodexBridgeSection";
import { ApiKeySection } from "./ApiKeySection";
import { CustomHeadersField } from "./CustomHeadersField";
import { ProviderAccountUsageSection } from "./ProviderAccountUsageSection";
import { LimitsSection } from "./LimitsSection";
import { ClaudeModelSection } from "./ClaudeModelSection";
import { RetryPolicyFields } from "../../components/gateway/RetryPolicyFields";
import {
  CrossProviderModelRoutingPolicyFields,
  ModelRoutingPolicyFields,
} from "../../components/gateway/ModelRoutingPolicyFields";
import { cn } from "../../utils/cn";

type ProviderEditorDialogBaseProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (cliKey: CliKey) => void;
  onModelFetchFailedAfterSave?: (provider: ProviderSummary) => void;
  codexProviders?: ProviderSummary[];
  bridgeSourceProviders?: ProviderSummary[];
};

export type ProviderEditorRouteMode = {
  modeId: number;
  modeUuid: string;
  name: string;
};

export type ProviderEditorDialogProps =
  | (ProviderEditorDialogBaseProps & {
      mode: "create";
      cliKey: CliKey;
      initialValues?: ProviderEditorInitialValues | null;
    })
  | (ProviderEditorDialogBaseProps & {
      mode: "edit";
      provider: ProviderSummary;
      routeMode?: ProviderEditorRouteMode | null;
      routeModes?: ProviderEditorRouteMode[];
      onRouteModeChange?: (modeId: number | null) => void;
    });

export function ProviderEditorDialog(props: ProviderEditorDialogProps) {
  const f = useProviderEditorForm(props);
  const saveBlocked =
    f.limitResetPending ||
    f.saving ||
    (f.routingEditorEnabled && (f.routingPolicyLoading || f.routingPolicyError != null)) ||
    f.accountUsageCustomTestInFlight ||
    (f.accountUsageAdapterKind === "custom" && Boolean(f.accountUsageCustomAllowedOriginsError));

  return (
    <Dialog
      open={f.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && (f.saving || f.limitResetPending || f.accountUsageCustomTestInFlight)) return;
        f.onOpenChange(nextOpen);
      }}
      title={f.title}
      description={f.description}
      className="max-w-4xl"
    >
      <div className="space-y-3.5">
        {/* ── Auth mode selector ── */}
        {f.supportsOAuth && !f.supportsCx2cc ? (
          <FormField label="认证方式" group>
            <TabList<"api_key" | "oauth">
              ariaLabel="认证方式"
              variant="underline"
              items={[
                { key: "api_key", label: "API 密钥" },
                { key: "oauth", label: "OAuth 登录" },
              ]}
              value={f.authMode as "api_key" | "oauth"}
              onChange={(next) => {
                f.setAuthMode(next);
                f.setValue("auth_mode", next, { shouldDirty: true });
              }}
            />
          </FormField>
        ) : f.supportsCx2cc ? (
          <FormField label="认证方式" group>
            <TabList<"api_key" | "oauth" | "cx2cc">
              ariaLabel="认证方式"
              variant="underline"
              items={[
                { key: "api_key", label: "API 密钥" },
                ...(f.supportsOAuth ? [{ key: "oauth" as const, label: "OAuth 登录" }] : []),
                { key: "cx2cc", label: f.cliKey === "codex" ? "转译" : "CX2CC 转译" },
              ]}
              value={f.authMode as "api_key" | "oauth" | "cx2cc"}
              onChange={(next) => {
                f.setAuthMode(next);
                f.setValue("auth_mode", next === "cx2cc" ? "api_key" : next, { shouldDirty: true });
              }}
            />
          </FormField>
        ) : null}

        {f.authMode === "oauth" ? (
          <OAuthSection form={f} />
        ) : f.authMode === "cx2cc" && f.cliKey === "claude" ? (
          <Cx2ccSection form={f} />
        ) : f.authMode === "cx2cc" && f.cliKey === "codex" ? (
          <CodexBridgeSection form={f} />
        ) : (
          <ApiKeySection form={f} />
        )}

        <ProviderProxyField form={f} />

        {f.customHeadersDisabled ? null : (
          <CustomHeadersField
            rows={f.customHeaders}
            onChange={f.setCustomHeaders}
            disabled={f.saving}
          />
        )}

        <FormField label="定时可用性测试" group>
          <div className="flex flex-wrap items-center gap-3">
            <Switch
              checked={f.availabilityProbeEnabled}
              onCheckedChange={f.setAvailabilityProbeEnabled}
              disabled={f.saving}
              aria-label="启用定时可用性测试"
            />
            <div className="flex min-w-0 items-center gap-2">
              <Input
                aria-label="定时可用性测试间隔"
                type="number"
                min="1"
                max="1440"
                step="1"
                value={f.availabilityProbeIntervalMinutes}
                onChange={(event) =>
                  f.setAvailabilityProbeIntervalMinutes(event.currentTarget.value)
                }
                disabled={f.saving || !f.availabilityProbeEnabled}
                className="w-28"
              />
              <span className="text-sm text-muted-foreground">分钟</span>
            </div>
          </div>
        </FormField>

        <FormField
          label="流式空闲超时覆盖（秒）"
          hint="留空或 0 表示沿用全局设置；仅对当前供应商的流式请求生效。原生（非桥接）Codex Responses SSE 也用此值限制首次有效输出的等待，按单次上游尝试计算，心跳和空状态事件不会延长等待。"
        >
          {(id, hintId) => (
            <Input
              id={id}
              aria-describedby={hintId}
              type="number"
              min="0"
              max="3600"
              step="1"
              placeholder="0"
              value={f.streamIdleTimeoutSeconds}
              onChange={(e) => f.setStreamIdleTimeoutSeconds(e.currentTarget.value)}
              disabled={f.saving}
            />
          )}
        </FormField>

        <ProviderAccountUsageSection form={f} />

        <ProviderRetryPolicySection form={f} />
        <ProviderModelRoutingPolicySection form={f} />

        <LimitsSection key={`${f.editingProviderId}:${f.open}`} form={f} />
        <ClaudeModelSection form={f} />

        <div className="flex items-center justify-between border-t border-line-subtle pt-3">
          <div className="flex items-center gap-2">
            <span className="text-sm text-secondary-foreground">启用</span>
            <Switch
              checked={f.enabled}
              onCheckedChange={(checked) => f.setValue("enabled", checked, { shouldDirty: true })}
              disabled={f.saving}
            />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              onClick={() => f.onOpenChange(false)}
              variant="secondary"
              disabled={f.saving || f.limitResetPending || f.accountUsageCustomTestInFlight}
            >
              取消
            </Button>
            {f.canFetchProviderModels ? (
              <Button
                onClick={() => void f.saveAndFetchModels()}
                variant="secondary"
                disabled={saveBlocked}
              >
                {f.savingWithModelFetch ? "保存并获取中…" : "保存并获取模型"}
              </Button>
            ) : null}
            <Button onClick={f.save} variant="primary" disabled={saveBlocked}>
              {f.saving && !f.savingWithModelFetch ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function ProviderProxyField({ form }: { form: ReturnType<typeof useProviderEditorForm> }) {
  if (form.proxyDisabled) {
    return (
      <FormField label="网络代理" group>
        <div className="rounded-md border border-dashed border-line-subtle px-3 py-2 text-xs text-muted-foreground">
          桥接供应商自动复用源供应商的网络代理配置。
        </div>
      </FormField>
    );
  }

  const presets = form.proxyConfig?.presets ?? [];
  const defaultUpstreamUuid = form.proxyConfig?.routingDefaults.defaultUpstreamProxyUuid ?? null;
  const defaultPreset = defaultUpstreamUuid
    ? (presets.find((preset) => preset.presetUuid === defaultUpstreamUuid) ?? null)
    : null;
  const defaultUpstreamLabel = defaultPreset ? defaultPreset.name : "直连";

  const selectedPreset =
    form.proxyMode === "preset" && form.proxyPresetUuid
      ? (presets.find((preset) => preset.presetUuid === form.proxyPresetUuid) ?? null)
      : null;
  const selectValue =
    form.proxyMode === "direct"
      ? "direct"
      : form.proxyMode === "preset" && form.proxyPresetUuid
        ? `preset:${form.proxyPresetUuid}`
        : "follow_default";
  const selfLoopBlocked =
    form.proxyMode === "preset"
      ? Boolean(selectedPreset?.blockedSelfLoop)
      : form.proxyMode === "follow_default"
        ? Boolean(defaultPreset?.blockedSelfLoop)
        : false;

  return (
    <FormField
      label="网络代理"
      hint="未单独指定时跟随「网关策略 → 代理管理」中的默认上游代理；仅对出站请求生效，不读取系统代理。"
    >
      {(id, hintId) => (
        <div className="space-y-1.5">
          <Select
            id={id}
            aria-describedby={hintId}
            value={selectValue}
            disabled={form.saving}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              if (raw === "follow_default") {
                form.setProxyMode("follow_default");
                form.setProxyPresetUuid(null);
              } else if (raw === "direct") {
                form.setProxyMode("direct");
                form.setProxyPresetUuid(null);
              } else if (raw.startsWith("preset:")) {
                form.setProxyMode("preset");
                form.setProxyPresetUuid(raw.slice("preset:".length));
              }
            }}
          >
            <option value="follow_default">跟随上游默认（当前：{defaultUpstreamLabel}）</option>
            <option value="direct">强制直连</option>
            {presets.map((preset) => (
              <option key={preset.presetUuid} value={`preset:${preset.presetUuid}`}>
                {preset.name}
                {preset.blockedSelfLoop ? "（已拦截自循环）" : ""}
              </option>
            ))}
            {form.proxyMode === "preset" && form.proxyPresetUuid && !selectedPreset ? (
              <option value={`preset:${form.proxyPresetUuid}`}>
                已绑定预设（{form.proxyPresetUuid.slice(0, 8)}…）
              </option>
            ) : null}
          </Select>
          {selfLoopBlocked ? (
            <p className="text-xs text-rose-600 dark:text-rose-400">
              当前生效的代理预设指向本地 AIO 网关，请求将被拦截以避免自循环，请前往「网关策略 →
              代理管理」调整。
            </p>
          ) : null}
        </div>
      )}
    </FormField>
  );
}

function ProviderModelRoutingPolicySection({
  form,
}: {
  form: ReturnType<typeof useProviderEditorForm>;
}) {
  const enabled = form.modelRoutingPolicyOverrideEnabled;
  const policy = form.modelRoutingPolicyDraft;

  function updatePolicy(next: ModelRoutingPolicy) {
    form.setModelRoutingPolicyDraft(next);
  }

  return (
    <div className="border-t border-line-subtle">
      <div className="flex w-full items-center justify-between gap-3 py-3 transition-colors hover:bg-state-hover/35">
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={() => form.setModelRoutingPolicyOverrideEnabled(!enabled)}
          aria-expanded={enabled}
        >
          <div className="text-sm font-semibold text-foreground">覆盖全局模型路由</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            关闭时继承全局；开启后当前供应商使用独立规则。
          </div>
        </button>
        <div className="flex items-center gap-2">
          <Switch
            checked={enabled}
            aria-label="覆盖全局模型路由"
            onCheckedChange={(checked) => form.setModelRoutingPolicyOverrideEnabled(checked)}
            disabled={form.saving}
          />
          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground transition-transform",
              enabled && "rotate-180"
            )}
          />
        </div>
      </div>
      {enabled ? (
        <div className="space-y-3.5 border-t border-line-subtle/70 py-3.5 pl-1">
          <div className="space-y-4">
            <div>
              <div className="text-sm font-medium text-foreground">普通规则</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                仅改写当前供应商的模型或思考强度，不绑定调用方案。
              </div>
              {form.mode === "edit" ? (
                <div className="mt-2 text-xs text-muted-foreground">
                  目标供应商：本供应商（{form.editProviderName}）
                </div>
              ) : null}
            </div>
            <ModelRoutingPolicyFields
              policy={policy}
              disabled={form.saving || form.routingPolicyLoading}
              onChange={updatePolicy}
            />
            {form.routingEditorEnabled ? (
              <ProviderCrossRoutingPolicySection form={form} />
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ProviderCrossRoutingPolicySection({
  form,
}: {
  form: ReturnType<typeof useProviderEditorForm>;
}) {
  const [pendingModeId, setPendingModeId] = useState<number | null | undefined>(undefined);
  const routeMode = form.routeMode;
  const disabled =
    form.saving ||
    form.routingPolicyLoading ||
    form.routingCandidatesLoading ||
    form.routingCandidatesError != null ||
    routeMode == null ||
    !form.routingPolicyView?.source_member_present ||
    !form.routingPolicyView?.source_member_enabled;
  const disabledMessage =
    routeMode == null
      ? "Default 不支持跨供应商目标，请选择命名调用方案。"
      : form.routingPolicyLoading
        ? "正在加载当前方案的跨供应商规则…"
        : form.routingPolicyError
          ? "无法读取当前方案的跨供应商规则，请稍后重试。"
          : !form.routingPolicyView?.source_member_present
            ? "当前供应商不在该方案中；普通规则仍可编辑，请先加入方案。"
            : !form.routingPolicyView?.source_member_enabled
              ? "当前供应商在该方案中已禁用；普通规则仍可编辑，请先启用成员。"
              : null;

  const requestRouteModeChange = (modeId: number | null) => {
    if (modeId === routeMode?.modeId || (modeId == null && routeMode == null)) return;
    if (!form.crossRoutingDirty) {
      form.onRouteModeChange(modeId);
      return;
    }
    setPendingModeId(modeId);
  };

  const saveThenSwitch = async () => {
    if (pendingModeId === undefined) return;
    const saved = await form.saveRoutingPolicies();
    if (!saved) return;
    form.onRouteModeChange(pendingModeId);
    setPendingModeId(undefined);
  };

  const discardThenSwitch = () => {
    if (pendingModeId === undefined) return;
    form.discardCrossRoutingDraft();
    form.onRouteModeChange(pendingModeId);
    setPendingModeId(undefined);
  };

  return (
    <>
      <div className="border-t border-line-subtle pt-4">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-foreground">方案跨供应商规则</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              仅绑定命名调用方案；目标候选限于该方案中同 CLI 的启用成员。
            </div>
          </div>
          <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
            当前方案
            <Select
              value={routeMode ? String(routeMode.modeId) : ""}
              aria-label="跨供应商模型路由方案"
              disabled={form.saving}
              onChange={(event) =>
                requestRouteModeChange(
                  event.currentTarget.value ? Number(event.currentTarget.value) : null
                )
              }
            >
              <option value="">Default</option>
              {form.routeModes.map((mode) => (
                <option key={mode.modeUuid} value={mode.modeId}>
                  {mode.name}
                </option>
              ))}
            </Select>
          </label>
        </div>

        {disabledMessage ? (
          <div className="rounded-md border border-dashed border-line-subtle px-3 py-3 text-sm text-muted-foreground">
            {disabledMessage}
          </div>
        ) : form.crossRoutingPolicy ? (
          <div className="space-y-3">
            {form.routingCandidatesLoading ? (
              <div className="rounded-md border border-dashed border-line-subtle px-3 py-3 text-sm text-muted-foreground">
                正在加载目标供应商候选；已保存规则暂时只读。
              </div>
            ) : null}
            {form.routingCandidatesError ? (
              <div className="rounded-md border border-dashed border-line-subtle px-3 py-3 text-sm text-amber-700 dark:text-amber-300">
                无法读取目标供应商候选；已保存规则仍可见，但当前目标暂不可验证。
              </div>
            ) : null}
            <CrossProviderModelRoutingPolicyFields
              policy={form.crossRoutingPolicy}
              candidates={form.routingCandidates}
              candidateValidationAvailable={
                !form.routingCandidatesLoading && form.routingCandidatesError == null
              }
              sourceProviderUuid={form.editProviderUuid}
              disabled={disabled}
              onChange={form.setCrossRoutingPolicy}
            />
          </div>
        ) : null}
      </div>

      <Dialog
        open={pendingModeId !== undefined}
        onOpenChange={(open) => {
          if (!open) setPendingModeId(undefined);
        }}
        title="保存跨供应商规则草稿？"
        description="切换调用方案前，请保存当前草稿、放弃当前草稿，或取消本次切换。普通规则不会被放弃。"
        className="max-w-lg"
      >
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            onClick={() => setPendingModeId(undefined)}
            variant="secondary"
            disabled={form.saving}
          >
            取消
          </Button>
          <Button onClick={discardThenSwitch} variant="secondary" disabled={form.saving}>
            放弃草稿
          </Button>
          <Button onClick={() => void saveThenSwitch()} variant="primary" disabled={form.saving}>
            保存并切换
          </Button>
        </div>
      </Dialog>
    </>
  );
}

function ProviderRetryPolicySection({ form }: { form: ReturnType<typeof useProviderEditorForm> }) {
  const enabled = form.upstreamRetryPolicyOverrideEnabled;
  const policy = form.upstreamRetryPolicyDraft;

  function updatePolicy(next: UpstreamRetryPolicy) {
    form.setUpstreamRetryPolicyDraft(next);
  }

  return (
    <div className="border-t border-line-subtle">
      <div className="flex w-full items-center justify-between gap-3 py-3 transition-colors hover:bg-state-hover/35">
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={() => form.setUpstreamRetryPolicyOverrideEnabled(!enabled)}
          aria-expanded={enabled}
        >
          <div className="text-sm font-semibold text-foreground">覆盖全局重试策略</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            关闭时继承全局；开启后当前供应商使用自己的瞬时错误重试规则。
          </div>
        </button>
        <div className="flex items-center gap-2">
          <Switch
            checked={enabled}
            aria-label="覆盖全局重试策略"
            onCheckedChange={(checked) => form.setUpstreamRetryPolicyOverrideEnabled(checked)}
            disabled={form.saving}
          />
          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground transition-transform",
              enabled && "rotate-180"
            )}
          />
        </div>
      </div>
      {enabled ? (
        <div className="space-y-3.5 border-t border-line-subtle/70 py-3.5 pl-1">
          <RetryPolicyFields policy={policy} disabled={form.saving} onChange={updatePolicy} />
        </div>
      ) : null}
    </div>
  );
}
