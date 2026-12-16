import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { toast } from "sonner";
import type { AppSettings, GatewayListenMode } from "../../services/settings/settings";
import { logToConsole } from "../../services/consoleLog";
import {
  formatHostPort,
  parseCustomListenAddress,
  validateGatewayCustomListenAddress,
} from "../../services/settings/settingsValidation";
import { useGatewayMeta } from "../../hooks/useGatewayMeta";
import { Button } from "../../ui/Button";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { SettingsRow } from "../../ui/SettingsRow";
import { cn } from "../../utils/cn";
import { AlertTriangle, LoaderCircle, RefreshCw } from "lucide-react";

export type NetworkSettingsCardProps = {
  available: boolean;
  saving: boolean;
  settings: AppSettings;
  onPersistSettings: (
    patch: Partial<AppSettings> & { upstream_proxy_password?: never }
  ) => Promise<AppSettings | null>;
  onGatewayListenSaved: () => Promise<void>;
  onRotateGatewayToken: () => Promise<void>;
  gatewayTokenActionPending: boolean;
};

type NetworkDraftState = {
  sourceKey: string;
  listenMode: GatewayListenMode;
  customAddress: string;
};

type NetworkDraftAction =
  | { type: "resetFromSettings"; state: NetworkDraftState }
  | { type: "setListenMode"; listenMode: GatewayListenMode }
  | { type: "setCustomAddress"; customAddress: string };

function createNetworkDraftState(settings: AppSettings): NetworkDraftState {
  return {
    sourceKey: `${settings.gateway_listen_mode}:${settings.gateway_custom_listen_address}`,
    listenMode: settings.gateway_listen_mode,
    customAddress: settings.gateway_custom_listen_address,
  };
}

function networkDraftReducer(
  state: NetworkDraftState,
  action: NetworkDraftAction
): NetworkDraftState {
  if (action.type === "resetFromSettings") {
    return action.state;
  }
  if (action.type === "setListenMode") {
    return { ...state, listenMode: action.listenMode };
  }
  return { ...state, customAddress: action.customAddress };
}

export function NetworkSettingsCard({
  available,
  saving,
  settings,
  onPersistSettings,
  onGatewayListenSaved,
  onRotateGatewayToken,
  gatewayTokenActionPending,
}: NetworkSettingsCardProps) {
  const gatewayMeta = useGatewayMeta();
  const gateway = gatewayMeta.gateway;

  const nextDraftState = useMemo(
    () => createNetworkDraftState(settings),
    [settings]
  );
  const [draftState, dispatchDraft] = useReducer(networkDraftReducer, nextDraftState);
  const [applyingNetworkSettings, setApplyingNetworkSettings] = useState(false);
  const settingsRef = useRef(settings);
  const lastSettingsSourceKeyRef = useRef(nextDraftState.sourceKey);
  settingsRef.current = settings;

  useEffect(() => {
    const sourceChanged = lastSettingsSourceKeyRef.current !== nextDraftState.sourceKey;
    if (sourceChanged && !applyingNetworkSettings) {
      lastSettingsSourceKeyRef.current = nextDraftState.sourceKey;
      dispatchDraft({ type: "resetFromSettings", state: nextDraftState });
    }
  }, [applyingNetworkSettings, nextDraftState]);

  const { listenMode, customAddress } = draftState;
  const networkSettingsPending = saving || applyingNetworkSettings;

  function setListenMode(listenMode: GatewayListenMode) {
    dispatchDraft({ type: "setListenMode", listenMode });
  }

  function setCustomAddress(customAddress: string) {
    dispatchDraft({ type: "setCustomAddress", customAddress });
  }

  const currentListenAddress = useMemo(() => {
    if (gateway?.running && gateway.listen_addr) return gateway.listen_addr;

    const port = settings.preferred_port;
    if (listenMode === "localhost") return `127.0.0.1:${port}`;
    if (listenMode === "lan") return `0.0.0.0:${port}`;
    const parsed = parseCustomListenAddress(customAddress);
    if (!parsed) return "（自定义地址格式无效）";
    return formatHostPort(parsed.host, parsed.port ?? port);
  }, [
    gateway?.listen_addr,
    gateway?.running,
    listenMode,
    customAddress,
    settings.preferred_port,
  ]);

  const requiresGatewayToken = useMemo(() => {
    if (listenMode === "localhost") return false;
    if (listenMode !== "custom") return true;
    const host = parseCustomListenAddress(customAddress)?.host.trim().toLowerCase();
    if (!host) return false;
    return !(
      host === "localhost" ||
      host === "::1" ||
      host === "[::1]" ||
      host === "127.0.0.1" ||
      host.startsWith("127.")
    );
  }, [customAddress, listenMode]);

  async function commitListenMode(next: GatewayListenMode) {
    if (!available || applyingNetworkSettings) return;
    setListenMode(next);
    setApplyingNetworkSettings(true);

    try {
      const updated = await onPersistSettings({ gateway_listen_mode: next });
      if (!updated) {
        dispatchDraft({
          type: "resetFromSettings",
          state: createNetworkDraftState(settingsRef.current),
        });
        return;
      }

      dispatchDraft({ type: "resetFromSettings", state: createNetworkDraftState(updated) });
      if (updated.gateway_listen_mode !== "localhost") {
        await onGatewayListenSaved();
      }

      logToConsole("info", "更新监听模式", { next, running: gateway?.running ?? false });
      toast("监听模式已保存");
    } catch (err) {
      logToConsole("error", "更新监听模式失败", { error: String(err), next });
      toast("更新监听模式失败：请稍后重试");
      dispatchDraft({
        type: "resetFromSettings",
        state: createNetworkDraftState(settingsRef.current),
      });
    } finally {
      setApplyingNetworkSettings(false);
    }
  }

  async function commitCustomAddress() {
    if (!available || applyingNetworkSettings) return;
    const trimmed = customAddress.trim();
    const err = validateGatewayCustomListenAddress(trimmed);
    if (err) {
      toast(err);
      setCustomAddress(settingsRef.current.gateway_custom_listen_address);
      return;
    }
    setApplyingNetworkSettings(true);

    try {
      const updated = await onPersistSettings({ gateway_custom_listen_address: trimmed });
      if (!updated) {
        dispatchDraft({
          type: "resetFromSettings",
          state: createNetworkDraftState(settingsRef.current),
        });
        return;
      }

      dispatchDraft({ type: "resetFromSettings", state: createNetworkDraftState(updated) });
      if (updated.gateway_listen_mode !== "localhost") {
        await onGatewayListenSaved();
      }

      logToConsole("info", "更新自定义监听地址", {
        address: trimmed,
        running: gateway?.running ?? false,
      });
      toast("自定义监听地址已保存");
    } catch (err) {
      logToConsole("error", "更新自定义监听地址失败", {
        error: String(err),
        address: trimmed,
      });
      toast("更新自定义监听地址失败：请稍后重试");
      dispatchDraft({
        type: "resetFromSettings",
        state: createNetworkDraftState(settingsRef.current),
      });
    } finally {
      setApplyingNetworkSettings(false);
    }
  }

  return (
    <section className="border-b border-line-subtle py-5">
      <div className="min-w-0 pb-2.5">
        <h2 className="text-[12.5px] font-semibold tracking-[-0.015em] text-foreground">
          网络设置
        </h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          配置本地或局域网监听地址与远程访问鉴权令牌。
        </p>
      </div>

      <div className="min-w-0 border-t border-line-subtle">
        {!available ? (
          <div className="py-4 text-xs font-medium text-muted-foreground">数据不可用</div>
        ) : (
          <div className="divide-y divide-line-subtle">
            <SettingsRow label="监听模式">
              <div className="flex min-h-7 flex-wrap items-center justify-end gap-2">
                <Select
                  aria-label="监听模式"
                  value={listenMode}
                  onChange={(e) =>
                    void commitListenMode(e.currentTarget.value as GatewayListenMode)
                  }
                  disabled={networkSettingsPending}
                  className="h-7 w-52 text-xs"
                >
                  <option value="localhost">仅本地 (127.0.0.1)</option>
                  <option value="lan">局域网 (0.0.0.0)</option>
                  <option value="custom">自定义地址</option>
                </Select>
                {applyingNetworkSettings ? (
                  <span
                    role="status"
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                  >
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    正在应用
                  </span>
                ) : null}
              </div>
            </SettingsRow>

            {listenMode === "custom" ? (
              <SettingsRow label="自定义地址">
                <Input
                  value={customAddress}
                  placeholder="0.0.0.0 或 0.0.0.0:37123"
                  onChange={(e) => setCustomAddress(e.currentTarget.value)}
                  onBlur={() => void commitCustomAddress()}
                  disabled={networkSettingsPending}
                  className="h-7 w-64 max-w-full text-xs"
                  mono
                />
              </SettingsRow>
            ) : null}

            <SettingsRow label="当前监听地址">
              <div
                className={cn(
                  "break-all font-mono text-xs tabular-nums text-foreground",
                  !gateway?.running ? "opacity-80" : null
                )}
              >
                {currentListenAddress}
              </div>
            </SettingsRow>

            {requiresGatewayToken ? (
              <SettingsRow label="远程访问令牌">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    非本地访问必须携带 Bearer Token
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={networkSettingsPending || gatewayTokenActionPending}
                    onClick={() => void onRotateGatewayToken()}
                    aria-label="轮换访问令牌"
                    title="轮换访问令牌"
                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </SettingsRow>
            ) : null}

            {listenMode === "lan" ? (
              <div className="pt-3">
                <div className="flex items-start gap-2.5 border-l-2 border-amber-500 bg-amber-500/[0.06] py-2.5 pl-3.5 pr-3 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div>
                    <div className="font-medium">安全提示</div>
                    <div className="mt-0.5 text-amber-700 dark:text-amber-400">
                      局域网模式会将网关暴露在本机网络接口上；所有远程请求均须提供应用生成的 Bearer
                      Token。
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
