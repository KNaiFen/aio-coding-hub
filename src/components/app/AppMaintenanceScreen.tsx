import { Power, RefreshCw, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { retryAppStartupStatusSnapshot } from "../../app/startupStatusStore";
import { logToConsole } from "../../services/consoleLog";
import type { AppStartupStatus } from "../../services/app/startupStatus";
import { appExit } from "../../services/app/dataManagement";
import { closeDesktopWindow } from "../../services/desktop/windowControls";
import { Button } from "../../ui/Button";
import { isWindowsRuntime } from "../../utils/platform";

export function AppMaintenanceScreen({ status }: { status: AppStartupStatus }) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [exiting, setExiting] = useState(false);
  const isWindows = isWindowsRuntime();

  async function retry() {
    if (!status.canRetry || retrying) return;
    setRetrying(true);
    setRetryError(null);
    try {
      await retryAppStartupStatusSnapshot();
    } catch (error) {
      const message = "重试维护操作失败：请查看 Console 日志";
      logToConsole("error", "重试维护操作失败", { error: String(error) });
      setRetryError(message);
      toast.error(message);
    } finally {
      setRetrying(false);
    }
  }

  async function exit() {
    if (exiting) return;
    setExiting(true);
    try {
      await appExit();
    } catch {
      setExiting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {isWindows ? (
        <div
          data-tauri-drag-region
          className="flex h-[38px] shrink-0 select-none items-center justify-between border-b border-line-subtle bg-titlebar pl-3"
        >
          <span
            data-tauri-drag-region
            className="text-[12.5px] font-semibold tracking-tight text-foreground"
          >
            AIO Coding Hub
          </span>
          <button
            type="button"
            aria-label="关闭窗口"
            title="关闭"
            onClick={() => void closeDesktopWindow()}
            className="inline-flex h-full w-[42px] items-center justify-center text-muted-foreground transition-colors hover:bg-[#E81123] hover:text-white"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path
                d="M1.5 1.5l7 7M8.5 1.5l-7 7"
                stroke="currentColor"
                strokeWidth="1"
                strokeLinecap="square"
              />
            </svg>
          </button>
        </div>
      ) : null}
      <main className="flex flex-1 items-center justify-center px-6 py-10">
        <section className="w-full max-w-lg rounded-2xl border border-amber-500/25 bg-surface-panel p-6 shadow-card">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300">
              <ShieldAlert aria-hidden="true" className="size-5" />
            </div>
            <h1 className="text-base font-semibold text-foreground">数据维护尚未完成</h1>
          </div>
          <p className="mt-3 break-words text-sm leading-relaxed text-secondary-foreground">
            {status.errorMessage ?? "维护操作需要重新执行。"}
          </p>
          {retryError ? (
            <p
              role="alert"
              className="mt-2.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 break-words text-xs text-rose-700 dark:text-rose-300"
            >
              {retryError}
            </p>
          ) : null}
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Button
              variant="primary"
              onClick={() => void retry()}
              disabled={!status.canRetry || retrying}
            >
              <RefreshCw
                aria-hidden="true"
                className={retrying ? "size-4 animate-spin" : "size-4"}
              />
              {retrying ? "重试中" : "重试"}
            </Button>
            <Button variant="secondary" onClick={() => void exit()} disabled={exiting}>
              <Power aria-hidden="true" className="size-4" />
              {exiting ? "正在退出" : "退出"}
            </Button>
          </div>
        </section>
      </main>
    </div>
  );
}
