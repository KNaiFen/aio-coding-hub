import { useEffect, useState } from "react";
import { toast } from "sonner";
import { logToConsole } from "../../services/consoleLog";
import {
  DEFAULT_PROXY_BYPASS_RULES,
  formatBypassRulesText,
  MAX_BYPASS_RULES_PER_PRESET,
  parseBypassRulesText,
  proxyPresetDetectExitIp,
  proxyPresetTestConnection,
  validateProxyAddressAndCredentials,
  validateProxyPresetDraft,
  type ProxyPresetUpsertInput,
  type ProxyPresetView,
  type SensitiveStringUpdate,
} from "../../services/gateway/proxyPresets";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { cn } from "../../utils/cn";
import { formatActionFailureToast } from "../../utils/errors";

export type ProxyPresetEditorDialogProps = {
  open: boolean;
  preset: ProxyPresetView | null;
  defaultBypassRules: readonly string[];
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (input: ProxyPresetUpsertInput) => Promise<boolean>;
};

export function ProxyPresetEditorDialog({
  open,
  preset,
  defaultBypassRules,
  saving,
  onOpenChange,
  onSave,
}: ProxyPresetEditorDialogProps) {
  const isEdit = preset != null;
  const fallbackBypassRules =
    defaultBypassRules.length > 0 ? defaultBypassRules : DEFAULT_PROXY_BYPASS_RULES;

  const [name, setName] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [clearSavedPassword, setClearSavedPassword] = useState(false);
  const [bypassText, setBypassText] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const [detectingExitIp, setDetectingExitIp] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(preset?.name ?? "");
    setProxyUrl(preset?.proxyUrl ?? "");
    setUsername(preset?.username ?? "");
    setPassword("");
    setClearSavedPassword(false);
    setBypassText(
      formatBypassRulesText(preset ? preset.bypassRules : fallbackBypassRules)
    );
    setValidationError(null);
    setDiagnosticResult(null);
    setTestingConnection(false);
    setDetectingExitIp(false);
  }, [open, preset, fallbackBypassRules]);

  const busy = saving || testingConnection || detectingExitIp;
  const parsedBypassRules = parseBypassRulesText(bypassText);

  function resolvePasswordUpdate(): SensitiveStringUpdate {
    if (password.length > 0) {
      return { mode: "replace", value: password };
    }
    if (clearSavedPassword) {
      return { mode: "clear" };
    }
    return isEdit ? { mode: "preserve" } : { mode: "clear" };
  }

  async function handleTestConnection() {
    if (busy) return;
    const passwordUpdate = resolvePasswordUpdate();
    const error = validateProxyAddressAndCredentials({
      proxyUrl,
      username,
      passwordUpdate,
      passwordConfigured: preset?.passwordConfigured ?? false,
    });
    if (error) {
      setValidationError(error);
      return;
    }

    setValidationError(null);
    setDiagnosticResult(null);
    setTestingConnection(true);
    try {
      await proxyPresetTestConnection({
        presetUuid: preset?.presetUuid ?? null,
        proxyUrl: proxyUrl.trim(),
        username: username.trim(),
        password: passwordUpdate,
      });
      setDiagnosticResult({ tone: "ok", text: "连接测试通过" });
      toast.success("代理连接测试成功");
    } catch (err) {
      const formatted = formatActionFailureToast("代理连接测试", err);
      logToConsole("error", "代理连接测试失败", { error: formatted.raw });
      setDiagnosticResult({ tone: "error", text: formatted.toast });
      toast.error(formatted.toast);
    } finally {
      setTestingConnection(false);
    }
  }

  async function handleDetectExitIp() {
    if (busy) return;
    const passwordUpdate = resolvePasswordUpdate();
    const error = validateProxyAddressAndCredentials({
      proxyUrl,
      username,
      passwordUpdate,
      passwordConfigured: preset?.passwordConfigured ?? false,
    });
    if (error) {
      setValidationError(error);
      return;
    }

    setValidationError(null);
    setDiagnosticResult(null);
    setDetectingExitIp(true);
    try {
      const exitIp = await proxyPresetDetectExitIp({
        presetUuid: preset?.presetUuid ?? null,
        proxyUrl: proxyUrl.trim(),
        username: username.trim(),
        password: passwordUpdate,
      });
      if (exitIp) {
        setDiagnosticResult({ tone: "ok", text: `出口 IP: ${exitIp}` });
        toast.success(`代理出口 IP: ${exitIp}`);
      }
    } catch (err) {
      const formatted = formatActionFailureToast("代理出口 IP 检测", err);
      logToConsole("error", "代理出口 IP 检测失败", { error: formatted.raw });
      setDiagnosticResult({ tone: "error", text: formatted.toast });
      toast.error(formatted.toast);
    } finally {
      setDetectingExitIp(false);
    }
  }

  async function handleSubmit() {
    if (busy) return;
    const passwordUpdate = resolvePasswordUpdate();
    const error = validateProxyPresetDraft({
      name,
      proxyUrl,
      username,
      passwordUpdate,
      passwordConfigured: preset?.passwordConfigured ?? false,
      bypassRules: parsedBypassRules,
    });
    if (error) {
      setValidationError(error);
      return;
    }

    setValidationError(null);
    const ok = await onSave({
      presetUuid: preset?.presetUuid ?? null,
      name: name.trim(),
      proxyUrl: proxyUrl.trim(),
      username: username.trim(),
      password: passwordUpdate,
      bypassRules: parsedBypassRules,
    });
    if (ok) {
      onOpenChange(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busy) return;
        onOpenChange(nextOpen);
      }}
      title={isEdit ? "编辑代理预设" : "新建代理预设"}
      className="max-w-xl"
    >
      <div className="space-y-4">
        <FormField label="预设名称" htmlFor="proxy-preset-name">
          {(id) => (
            <Input
              id={id}
              value={name}
              onChange={(e) => {
                setName(e.currentTarget.value);
                setValidationError(null);
              }}
              placeholder="例如：本地 Clash、日本节点"
              disabled={busy}
            />
          )}
        </FormField>

        <FormField
          label="代理地址"
          htmlFor="proxy-preset-url"
          hint="http / https / socks5 / socks5h，不含账密"
        >
          {(id, hintId) => (
            <div className="space-y-2">
              <Input
                id={id}
                aria-describedby={hintId}
                mono
                value={proxyUrl}
                onChange={(e) => {
                  setProxyUrl(e.currentTarget.value);
                  setValidationError(null);
                  setDiagnosticResult(null);
                }}
                placeholder="http://127.0.0.1:7890"
                disabled={busy}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy || !proxyUrl.trim()}
                    onClick={() => void handleTestConnection()}
                    className="whitespace-nowrap"
                  >
                    {testingConnection ? "测试中…" : "测试连接"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy || !proxyUrl.trim()}
                    onClick={() => void handleDetectExitIp()}
                    className="whitespace-nowrap"
                  >
                    {detectingExitIp ? "检测中…" : "检测出口 IP"}
                  </Button>
                </div>
                {diagnosticResult ? (
                  <span
                    className={cn(
                      "font-mono text-xs",
                      diagnosticResult.tone === "ok"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    )}
                  >
                    {diagnosticResult.text}
                  </span>
                ) : null}
              </div>
            </div>
          )}
        </FormField>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="用户名（可选）" htmlFor="proxy-preset-username">
            {(id) => (
              <Input
                id={id}
                value={username}
                onChange={(e) => {
                  setUsername(e.currentTarget.value);
                  setValidationError(null);
                }}
                placeholder="留空则无认证"
                disabled={busy}
              />
            )}
          </FormField>

          <FormField label="密码（可选）" htmlFor="proxy-preset-password">
            {(id) => (
              <div className="space-y-1.5">
                <Input
                  id={id}
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.currentTarget.value);
                    setClearSavedPassword(false);
                    setValidationError(null);
                  }}
                  placeholder={
                    preset?.passwordConfigured ? "留空保持已保存密码" : "留空则无密码"
                  }
                  disabled={busy}
                />
                {preset?.passwordConfigured ? (
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{clearSavedPassword ? "保存后将清空密码" : "已保存密码"}</span>
                    <button
                      type="button"
                      disabled={busy}
                      className="text-primary underline-offset-2 hover:underline disabled:opacity-50"
                      onClick={() => {
                        setPassword("");
                        setClearSavedPassword((prev) => !prev);
                        setValidationError(null);
                      }}
                    >
                      {clearSavedPassword ? "取消清空" : "清空密码"}
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </FormField>
        </div>

        <FormField
          label="不走代理的地址（Bypass）"
          htmlFor="proxy-preset-bypass"
          hint={
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {parsedBypassRules.length} / {MAX_BYPASS_RULES_PER_PRESET}
              </span>
              <button
                type="button"
                disabled={busy}
                className="text-xs text-primary underline-offset-2 hover:underline disabled:opacity-50"
                onClick={() => {
                  setBypassText(formatBypassRulesText(fallbackBypassRules));
                  setValidationError(null);
                }}
              >
                恢复默认本地规则
              </button>
              <button
                type="button"
                disabled={busy || !bypassText.trim()}
                className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-40"
                onClick={() => {
                  setBypassText("");
                  setValidationError(null);
                }}
              >
                清空
              </button>
            </div>
          }
        >
          {(id) => (
            <div className="space-y-1">
              <textarea
                id={id}
                rows={5}
                value={bypassText}
                onChange={(e) => {
                  setBypassText(e.currentTarget.value);
                  setValidationError(null);
                }}
                disabled={busy}
                placeholder={"localhost\n127.0.0.1\n::1\n*.local\n192.168.0.0/16"}
                className={cn(
                  "w-full rounded-md border border-line bg-surface-inset px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground outline-none transition-colors",
                  "placeholder:text-muted-foreground/60 hover:border-line-strong focus:border-ring focus:bg-surface-panel focus:ring-2 focus:ring-ring/25",
                  "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60"
                )}
              />
              <div className="text-[11.5px] text-muted-foreground">
                每行一条（也支持逗号分隔），支持精确域名、*.子域、.域、IP、CIDR 与 :端口。
              </div>
            </div>
          )}
        </FormField>

        {validationError ? (
          <div
            role="alert"
            className="rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-600 dark:text-rose-400"
          >
            {validationError}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-line-subtle pt-3">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleSubmit()}>
            {saving ? "保存中…" : isEdit ? "保存预设" : "创建预设"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
