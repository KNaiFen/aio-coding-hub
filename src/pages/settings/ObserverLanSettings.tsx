import { useEffect, useRef, useState } from "react";
import { Copy, Eye, EyeOff, RefreshCw } from "lucide-react";
import {
  observerLanConfigure,
  observerLanStatus,
  observerLanToken,
  type ObserverLanStatus,
} from "../../services/observer";
import { writeDesktopClipboardText } from "../../services/desktop/clipboard";
import { Button } from "../../ui/Button";
import { Input } from "../../ui/Input";
import { Switch } from "../../ui/Switch";
import { SettingsRow } from "../../ui/SettingsRow";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";

export function ObserverLanSettings() {
  const [status, setStatus] = useState<ObserverLanStatus | null>(null);
  const [port, setPort] = useState("13799");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const configuration = useRef({ generation: 0, saving: false, portInitialized: false });
  const statusRead = useRef<ReturnType<typeof observerLanStatus> | null>(null);

  useEffect(() => {
    let active = true;
    let refreshing = false;
    let resumePending = false;
    let timer: number | undefined;
    const config = configuration.current;
    const visible = () => document.visibilityState === "visible";

    async function refresh() {
      if (!active || !visible()) return;
      if (refreshing) {
        resumePending = true;
        return;
      }
      refreshing = true;
      const generation = config.generation;
      const isCurrent = () => active && visible() && generation === config.generation;
      if (!config.saving) {
        const read = statusRead.current ?? observerLanStatus();
        statusRead.current = read;
        try {
          const next = await read;
          if (isCurrent() && next) {
            setStatus(next);
            if (!config.portInitialized) {
              setPort(String(next.port));
              config.portInitialized = true;
            }
          }
        } catch (err) {
          if (isCurrent()) setError(formatUnknownError(err));
        } finally {
          if (statusRead.current === read) statusRead.current = null;
        }
      }
      refreshing = false;
      if (!active || !visible()) return;
      if (resumePending) {
        resumePending = false;
        void refresh();
      } else {
        timer = window.setTimeout(refresh, 3000);
      }
    }

    const onVisibilityChange = () => {
      window.clearTimeout(timer);
      if (visible()) void refresh();
      else resumePending = false;
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  async function action(run: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await run(); } catch (err) { setError(formatUnknownError(err)); } finally { setBusy(false); }
  }
  async function save(enabled: boolean) {
    const value = Number(port);
    if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error("端口号必须为 1024-65535");
    const config = configuration.current;
    config.generation += 1;
    config.saving = true;
    try {
      const next = await observerLanConfigure(enabled, value);
      if (next) {
        setStatus(next);
        setPort(String(next.port));
        config.portInitialized = true;
      }
    } finally {
      config.saving = false;
    }
  }
  return (
    <section aria-label="局域网观察" className="py-5">
      <div className="flex items-center justify-between gap-2 pb-2.5">
        <h2 className="text-[12.5px] font-semibold tracking-[-0.015em] text-foreground">
          局域网观察
        </h2>
        <span
          className={cn(
            "inline-flex items-center gap-1.5 font-mono text-xs font-medium",
            status?.running
              ? "text-emerald-700 dark:text-emerald-400"
              : "text-muted-foreground"
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-[5px] w-[5px] rounded-full",
              status?.running ? "bg-emerald-500" : "bg-line-strong"
            )}
          />
          {status?.running ? "运行中" : "未运行"}
        </span>
      </div>
        <div className="divide-y divide-line-subtle border-t border-line-subtle">
          <SettingsRow label="允许局域网观察">
            <Switch
              checked={status?.enabled ?? false}
              disabled={busy || !status}
              onCheckedChange={(enabled) => {
                void action(() => save(enabled));
              }}
            />
          </SettingsRow>
          <SettingsRow label="观察端口">
            <div className="flex items-center gap-2">
              <Input
                aria-label="观察端口"
                type="number"
                mono
                min={1024}
                max={65535}
                value={port}
                disabled={busy}
                onChange={(event) => setPort(event.target.value)}
                className="h-7 w-24 text-xs tabular-nums"
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !status}
                onClick={() => {
                  void action(() => save(status?.enabled ?? false));
                }}
              >
                保存
              </Button>
            </div>
          </SettingsRow>
          <SettingsRow label="连接地址">
            <div className="break-all font-mono text-xs tabular-nums text-foreground">
              {status?.addresses.map((ip) => `${ip}:${status.port}`).join(" / ") || "暂无局域网地址"}
            </div>
          </SettingsRow>
          <SettingsRow label="访问令牌">
            <div className="flex min-w-0 items-center gap-1.5">
              <Input
                aria-label="访问令牌"
                readOnly
                value={token ?? ""}
                type={token ? "text" : "password"}
                mono
                className="h-7 min-w-0 text-xs"
              />
              <Button
                size="icon"
                variant="secondary"
                className="h-7 w-7 shrink-0"
                title={token ? "隐藏令牌" : "查看令牌"}
                aria-label={token ? "隐藏令牌" : "查看令牌"}
                disabled={busy || !status}
                onClick={() => {
                  void action(async () => setToken(token ? null : await observerLanToken(false)));
                }}
              >
                {token ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </Button>
              <Button
                size="icon"
                variant="secondary"
                className="h-7 w-7 shrink-0"
                title="复制令牌"
                aria-label="复制令牌"
                disabled={busy || !status}
                onClick={() => {
                  void action(async () => {
                    const value = token ?? (await observerLanToken(false));
                    if (value) await writeDesktopClipboardText(value);
                  });
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="secondary"
                className="h-7 w-7 shrink-0"
                title="重置令牌"
                aria-label="重置令牌"
                disabled={busy || !status}
                onClick={() => {
                  void action(async () => setToken(await observerLanToken(true)));
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </SettingsRow>
        </div>
        {error || status?.error ? (
          <p
            role="alert"
            className="mt-3 border-l-2 border-rose-500 bg-rose-500/[0.06] px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
          >
            {error ?? status?.error}
          </p>
        ) : null}
    </section>
  );
}
