import { useMemo, useState } from "react";
import { AlertTriangle, Copy, Globe, Pencil, Plus, RefreshCw, Trash2, Wifi } from "lucide-react";
import { toast } from "sonner";
import {
  useProxyConfigQuery,
  useProxyPresetDeleteMutation,
  useProxyPresetDuplicateMutation,
  useProxyPresetUpsertMutation,
  useProxyRoutingDefaultsSetMutation,
} from "../../../query/proxyPresets";
import { logToConsole } from "../../../services/consoleLog";
import {
  MAX_PROXY_PRESETS,
  proxyPresetDetectExitIp,
  proxyPresetTestConnection,
  type AppSelfProxyMode,
  type ProxyPresetReferences,
  type ProxyPresetUpsertInput,
  type ProxyPresetView,
} from "../../../services/gateway/proxyPresets";
import { Button } from "../../../ui/Button";
import { ConfirmDialog } from "../../../ui/ConfirmDialog";
import { Select } from "../../../ui/Select";
import { SettingsRow } from "../../../ui/SettingsRow";
import { cn } from "../../../utils/cn";
import { formatActionFailureToast } from "../../../utils/errors";
import { ProxyPresetDeleteBlockedDialog } from "../ProxyPresetDeleteBlockedDialog";
import { ProxyPresetEditorDialog } from "../ProxyPresetEditorDialog";

type RowDiagnosticState = {
  busy: "test" | "ip" | null;
  tone: "ok" | "error" | null;
  text: string | null;
};

function encodeAppSelfSelectValue(
  mode: AppSelfProxyMode,
  presetUuid: string | null
): string {
  if (mode === "preset" && presetUuid) return `preset:${presetUuid}`;
  return mode;
}

function decodeAppSelfSelectValue(value: string): {
  mode: AppSelfProxyMode;
  presetUuid: string | null;
} {
  if (value.startsWith("preset:")) {
    return { mode: "preset", presetUuid: value.slice("preset:".length) };
  }
  if (value === "follow_default") {
    return { mode: "follow_default", presetUuid: null };
  }
  return { mode: "direct", presetUuid: null };
}

export function GatewayPolicyProxyTab() {
  const configQuery = useProxyConfigQuery();
  const upsertMutation = useProxyPresetUpsertMutation();
  const duplicateMutation = useProxyPresetDuplicateMutation();
  const deleteMutation = useProxyPresetDeleteMutation();
  const routingMutation = useProxyRoutingDefaultsSetMutation();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPreset, setEditingPreset] = useState<ProxyPresetView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProxyPresetView | null>(null);
  const [blockedDelete, setBlockedDelete] = useState<{
    presetName: string;
    references: ProxyPresetReferences;
  } | null>(null);
  const [rowDiagnostics, setRowDiagnostics] = useState<Record<string, RowDiagnosticState>>({});

  const config = configQuery.data ?? null;
  const presets = useMemo(() => config?.presets ?? [], [config?.presets]);
  const routing = config?.routingDefaults ?? null;

  const presetsByUuid = useMemo(() => {
    const map = new Map<string, ProxyPresetView>();
    for (const preset of presets) {
      map.set(preset.presetUuid, preset);
    }
    return map;
  }, [presets]);

  const defaultUpstreamPreset = routing?.defaultUpstreamProxyUuid
    ? presetsByUuid.get(routing.defaultUpstreamProxyUuid) ?? null
    : null;

  const mutating =
    upsertMutation.isPending ||
    duplicateMutation.isPending ||
    deleteMutation.isPending ||
    routingMutation.isPending;

  async function handleSaveDefaultUpstream(nextPresetUuid: string) {
    if (!routing || routingMutation.isPending) return;
    try {
      await routingMutation.mutateAsync({
        defaultUpstreamProxyUuid: nextPresetUuid || null,
        appSelfProxyMode: routing.appSelfProxyMode,
        appSelfProxyPresetUuid: routing.appSelfProxyPresetUuid,
      });
      toast.success(nextPresetUuid ? "上游默认代理已更新" : "上游默认代理已切换为直连");
    } catch (err) {
      const formatted = formatActionFailureToast("更新上游默认代理", err);
      logToConsole("error", "更新上游默认代理失败", { error: formatted.raw });
      toast.error(formatted.toast);
    }
  }

  async function handleSaveAppSelf(selectValue: string) {
    if (!routing || routingMutation.isPending) return;
    const { mode, presetUuid } = decodeAppSelfSelectValue(selectValue);
    try {
      await routingMutation.mutateAsync({
        defaultUpstreamProxyUuid: routing.defaultUpstreamProxyUuid,
        appSelfProxyMode: mode,
        appSelfProxyPresetUuid: presetUuid,
      });
      toast.success("AIO 自身代理已更新");
    } catch (err) {
      const formatted = formatActionFailureToast("更新 AIO 自身代理", err);
      logToConsole("error", "更新 AIO 自身代理失败", { error: formatted.raw });
      toast.error(formatted.toast);
    }
  }

  async function handleSavePreset(input: ProxyPresetUpsertInput): Promise<boolean> {
    try {
      await upsertMutation.mutateAsync(input);
      toast.success(input.presetUuid ? "代理预设已保存" : "代理预设已创建");
      return true;
    } catch (err) {
      const formatted = formatActionFailureToast("保存代理预设", err);
      logToConsole("error", "保存代理预设失败", { error: formatted.raw });
      toast.error(formatted.toast);
      return false;
    }
  }

  async function handleDuplicatePreset(preset: ProxyPresetView) {
    if (mutating) return;
    try {
      await duplicateMutation.mutateAsync(preset.presetUuid);
      toast.success(`已复制「${preset.name}」`);
    } catch (err) {
      const formatted = formatActionFailureToast("复制代理预设", err);
      logToConsole("error", "复制代理预设失败", { error: formatted.raw });
      toast.error(formatted.toast);
    }
  }

  async function executeDeletePreset(preset: ProxyPresetView) {
    try {
      const result = await deleteMutation.mutateAsync(preset.presetUuid);
      setDeleteTarget(null);
      if (!result) return;
      if (!result.deleted && result.blockedReferences) {
        setBlockedDelete({
          presetName: preset.name,
          references: result.blockedReferences,
        });
        return;
      }
      toast.success(`已删除「${preset.name}」`);
    } catch (err) {
      const formatted = formatActionFailureToast("删除代理预设", err);
      logToConsole("error", "删除代理预设失败", { error: formatted.raw });
      toast.error(formatted.toast);
    }
  }

  function handleRequestDeletePreset(preset: ProxyPresetView) {
    if (mutating) return;
    const isDefaultUpstream = routing?.defaultUpstreamProxyUuid === preset.presetUuid;
    const isAppSelf =
      routing?.appSelfProxyMode === "preset" &&
      routing.appSelfProxyPresetUuid === preset.presetUuid;
    if (isDefaultUpstream || isAppSelf) {
      void executeDeletePreset(preset);
      return;
    }
    setDeleteTarget(preset);
  }

  async function handleRowTestConnection(preset: ProxyPresetView) {
    const uuid = preset.presetUuid;
    setRowDiagnostics((prev) => ({
      ...prev,
      [uuid]: { busy: "test", tone: null, text: null },
    }));
    try {
      await proxyPresetTestConnection({
        presetUuid: uuid,
        proxyUrl: null,
        username: null,
        password: null,
      });
      setRowDiagnostics((prev) => ({
        ...prev,
        [uuid]: { busy: null, tone: "ok", text: "连接正常" },
      }));
      toast.success(`「${preset.name}」连接测试通过`);
    } catch (err) {
      const formatted = formatActionFailureToast("代理连接测试", err);
      logToConsole("error", "代理连接测试失败", { error: formatted.raw });
      setRowDiagnostics((prev) => ({
        ...prev,
        [uuid]: { busy: null, tone: "error", text: "连接失败" },
      }));
      toast.error(formatted.toast);
    }
  }

  async function handleRowDetectIp(preset: ProxyPresetView) {
    const uuid = preset.presetUuid;
    setRowDiagnostics((prev) => ({
      ...prev,
      [uuid]: { busy: "ip", tone: null, text: null },
    }));
    try {
      const exitIp = await proxyPresetDetectExitIp({
        presetUuid: uuid,
        proxyUrl: null,
        username: null,
        password: null,
      });
      setRowDiagnostics((prev) => ({
        ...prev,
        [uuid]: { busy: null, tone: "ok", text: exitIp ? `出口 ${exitIp}` : "检测完成" },
      }));
      if (exitIp) {
        toast.success(`「${preset.name}」出口 IP: ${exitIp}`);
      }
    } catch (err) {
      const formatted = formatActionFailureToast("代理出口 IP 检测", err);
      logToConsole("error", "代理出口 IP 检测失败", { error: formatted.raw });
      setRowDiagnostics((prev) => ({
        ...prev,
        [uuid]: { busy: null, tone: "error", text: "IP 检测失败" },
      }));
      toast.error(formatted.toast);
    }
  }

  if (configQuery.isLoading) {
    return (
      <div className="mx-auto w-full max-w-[920px] space-y-4 px-6 py-5">
        <div className="h-24 animate-pulse rounded-md bg-surface-muted/60" />
        <div className="h-40 animate-pulse rounded-md bg-surface-muted/60" />
      </div>
    );
  }

  if (configQuery.isError || !config || !routing) {
    return (
      <div className="mx-auto w-full max-w-[920px] px-6 py-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-line-subtle py-4 text-sm text-muted-foreground">
          <span>代理配置暂不可用，请重试读取。</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void configQuery.refetch()}
            className="gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重新加载
          </Button>
        </div>
      </div>
    );
  }

  const presetLimitReached = presets.length >= MAX_PROXY_PRESETS;
  const appSelfSelectValue = encodeAppSelfSelectValue(
    routing.appSelfProxyMode,
    routing.appSelfProxyPresetUuid
  );

  return (
    <div className="mx-auto w-full max-w-[920px] px-6 py-5">
      {config.migrationWarning ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-md border border-amber-500/35 bg-amber-500/5 px-3.5 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <div className="font-medium">旧版代理配置未能自动迁移</div>
            <div className="mt-0.5">{config.migrationWarning}</div>
          </div>
        </div>
      ) : null}

      <section className="border-b border-line-subtle pb-5">
        <div className="pb-2.5">
          <h3 className="text-[12.5px] font-semibold tracking-[-0.015em] text-foreground">
            默认与自身路由
          </h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            AIO 已禁用系统代理与环境变量代理，未指定代理时一律直连；本机与局域网观测通道固定直连。
          </p>
        </div>

        <div className="divide-y divide-line-subtle border-t border-line-subtle">
          <SettingsRow
            label="上游默认代理"
            subtitle="未单独指定代理的供应商将默认使用此配置。"
          >
            <Select
              aria-label="上游默认代理"
              value={routing.defaultUpstreamProxyUuid ?? ""}
              disabled={routingMutation.isPending}
              onChange={(e) => void handleSaveDefaultUpstream(e.currentTarget.value)}
              className="h-8 w-64 max-w-full text-xs"
            >
              <option value="">直连</option>
              {presets.map((preset) => (
                <option key={preset.presetUuid} value={preset.presetUuid}>
                  {preset.blockedSelfLoop ? `${preset.name}（自环阻断）` : preset.name}
                </option>
              ))}
            </Select>
          </SettingsRow>

          <SettingsRow
            label="AIO 自身代理"
            subtitle="用于应用自动更新（仅 HTTPS）、Release Notes 与模型价格同步。"
          >
            <Select
              aria-label="AIO 自身代理"
              value={appSelfSelectValue}
              disabled={routingMutation.isPending}
              onChange={(e) => void handleSaveAppSelf(e.currentTarget.value)}
              className="h-8 w-64 max-w-full text-xs"
            >
              <option value="direct">直连</option>
              <option value="follow_default">
                跟随上游默认（当前：{defaultUpstreamPreset ? defaultUpstreamPreset.name : "直连"}）
              </option>
              {presets.map((preset) => (
                <option key={preset.presetUuid} value={`preset:${preset.presetUuid}`}>
                  {preset.blockedSelfLoop ? `${preset.name}（自环阻断）` : preset.name}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </div>
      </section>

      <section className="py-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-[12.5px] font-semibold tracking-[-0.015em] text-foreground">
                代理预设
              </h3>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {presets.length} / {MAX_PROXY_PRESETS}
              </span>
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              每条预设独立配置认证与不走代理地址，可被上游默认、AIO 自身或单个供应商选用。
            </p>
          </div>
          <Button
            size="sm"
            variant="primary"
            disabled={mutating || presetLimitReached}
            onClick={() => {
              setEditingPreset(null);
              setEditorOpen(true);
            }}
            className="gap-1.5 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            新建预设
          </Button>
        </div>

        <div className="border-t border-line-subtle">
          {presets.length === 0 ? (
            <div className="flex flex-col items-start justify-between gap-3 border-b border-line-subtle py-6 sm:flex-row sm:items-center">
              <div className="min-w-0 text-xs leading-relaxed text-muted-foreground">
                尚无代理预设。创建后可在此绑定为上游默认或 AIO 自身代理，或在各供应商编辑弹窗中单独选用。
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={mutating}
                onClick={() => {
                  setEditingPreset(null);
                  setEditorOpen(true);
                }}
                className="shrink-0 whitespace-nowrap"
              >
                新建第一条预设
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-line-subtle border-b border-line-subtle">
              {presets.map((preset) => {
                const isDefaultUpstream = routing.defaultUpstreamProxyUuid === preset.presetUuid;
                const isAppSelf =
                  routing.appSelfProxyMode === "preset" &&
                  routing.appSelfProxyPresetUuid === preset.presetUuid;
                const diag = rowDiagnostics[preset.presetUuid];
                const diagBusy = diag?.busy != null;
                const hasAuth = Boolean(preset.username) || preset.passwordConfigured;

                return (
                  <li
                    key={preset.presetUuid}
                    className="flex flex-col gap-2.5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {preset.name}
                        </span>
                        {isDefaultUpstream ? (
                          <span className="shrink-0 rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-primary">
                            上游默认
                          </span>
                        ) : null}
                        {isAppSelf ? (
                          <span className="shrink-0 rounded border border-line-strong bg-surface-inset px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-foreground">
                            AIO 自身
                          </span>
                        ) : null}
                        {preset.blockedSelfLoop ? (
                          <span
                            title={preset.blockedSelfLoop}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-rose-600 dark:text-rose-400"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            自环阻断
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="truncate font-mono text-foreground/85">
                          {preset.proxyUrl}
                        </span>
                        {hasAuth ? <span>已配认证</span> : null}
                        <span className="tabular-nums">
                          {preset.bypassRules.length > 0
                            ? `Bypass ${preset.bypassRules.length} 条`
                            : "无 Bypass"}
                        </span>
                        {diag?.text ? (
                          <span
                            className={cn(
                              "font-mono",
                              diag.tone === "ok"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400"
                            )}
                          >
                            {diag.text}
                          </span>
                        ) : null}
                      </div>

                      {preset.blockedSelfLoop ? (
                        <div className="text-xs text-rose-600 dark:text-rose-400">
                          {preset.blockedSelfLoop}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={diagBusy || mutating}
                        onClick={() => void handleRowTestConnection(preset)}
                        className="h-7 gap-1 px-2 text-xs whitespace-nowrap"
                        title="测试连接"
                      >
                        <Wifi className="h-3.5 w-3.5" />
                        {diag?.busy === "test" ? "测试中…" : "测试"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={diagBusy || mutating}
                        onClick={() => void handleRowDetectIp(preset)}
                        className="h-7 gap-1 px-2 text-xs whitespace-nowrap"
                        title="检测出口 IP"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        {diag?.busy === "ip" ? "检测中…" : "测 IP"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={mutating}
                        onClick={() => {
                          setEditingPreset(preset);
                          setEditorOpen(true);
                        }}
                        className="h-7 gap-1 px-2 text-xs whitespace-nowrap"
                        aria-label={`编辑 ${preset.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        编辑
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={mutating || presetLimitReached}
                        onClick={() => void handleDuplicatePreset(preset)}
                        className="h-7 gap-1 px-2 text-xs whitespace-nowrap"
                        aria-label={`复制 ${preset.name}`}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        复制
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={mutating}
                        onClick={() => handleRequestDeletePreset(preset)}
                        className="h-7 gap-1 px-2 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300 whitespace-nowrap"
                        aria-label={`删除 ${preset.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        删除
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <ProxyPresetEditorDialog
        open={editorOpen}
        preset={editingPreset}
        defaultBypassRules={config.defaultBypassRules}
        saving={upsertMutation.isPending}
        onOpenChange={(nextOpen) => {
          setEditorOpen(nextOpen);
          if (!nextOpen) setEditingPreset(null);
        }}
        onSave={handleSavePreset}
      />

      <ConfirmDialog
        open={deleteTarget != null}
        title={deleteTarget ? `删除代理预设「${deleteTarget.name}」` : "删除代理预设"}
        description="删除后无法恢复；如果仍有供应商引用该预设，系统会阻止删除并列出引用项。"
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) void executeDeletePreset(deleteTarget);
        }}
        confirmLabel="删除"
        confirmingLabel="删除中…"
        confirming={deleteMutation.isPending}
        confirmVariant="danger"
      />

      <ProxyPresetDeleteBlockedDialog
        open={blockedDelete != null}
        presetName={blockedDelete?.presetName ?? ""}
        references={blockedDelete?.references ?? null}
        onClose={() => setBlockedDelete(null)}
      />
    </div>
  );
}
