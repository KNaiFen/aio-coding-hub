import { Power, RefreshCw, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { retryAppStartupStatusSnapshot } from "../../app/startupStatusStore";
import { logToConsole } from "../../services/consoleLog";
import type { AppStartupStatus } from "../../services/app/startupStatus";
import { appExit } from "../../services/app/dataManagement";
import { Button } from "../../ui/Button";
import { MinimalWindowHeader } from "./MinimalWindowHeader";

export function AppMaintenanceScreen({ status }: { status: AppStartupStatus }) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [exiting, setExiting] = useState(false);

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
      <MinimalWindowHeader />
      <main className="flex flex-1 items-center justify-center px-6 py-10">
        <section className="w-full max-w-lg rounded-md border border-amber-500/30 bg-surface-panel p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300">
              <ShieldAlert aria-hidden="true" className="size-4" />
            </div>
            <h1 className="text-[15px] font-semibold tracking-tight text-foreground">
              数据维护尚未完成
            </h1>
          </div>
          <p className="mt-3 break-words text-[13px] leading-relaxed text-secondary-foreground">
            {status.errorMessage ?? "维护操作需要重新执行。"}
          </p>
          {retryError ? (
            <p
              role="alert"
              className="mt-2.5 border-l-2 border-rose-500 bg-rose-500/10 px-3 py-2 break-words text-xs text-rose-700 dark:text-rose-300"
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
