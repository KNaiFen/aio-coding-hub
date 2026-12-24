import type { MouseEvent } from "react";
import { toast } from "sonner";
import { AIO_RELEASES_URL } from "../constants/urls";
import { logToConsole } from "../services/consoleLog";
import { appRestart } from "../services/app/dataManagement";
import { openDesktopUrl } from "../services/desktop/opener";
import {
  updateDialogSetOpen,
  updateDownloadAndInstall,
  useUpdateMeta,
} from "../hooks/useUpdateMeta";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { formatBytes, formatIsoDateTime } from "../utils/formatters";
import { ReleaseNotesMarkdown } from "./ReleaseNotesMarkdown";

function readClickedHref(event: MouseEvent<HTMLElement>) {
  const anchor = (event.target as Element | null)?.closest?.("a[href]");
  return anchor instanceof HTMLAnchorElement ? anchor.getAttribute("href") : null;
}

export function UpdateDialog() {
  const meta = useUpdateMeta();
  const updateCandidate = meta.updateCandidate;
  const about = meta.about;
  const isPortable = about?.run_mode === "portable";
  const isWindows = about?.os === "windows";

  async function openReleases() {
    try {
      await openDesktopUrl(AIO_RELEASES_URL);
    } catch (err) {
      logToConsole("error", "打开 Releases 失败", { error: String(err), url: AIO_RELEASES_URL });
      try {
        window.open(AIO_RELEASES_URL, "_blank", "noopener,noreferrer");
      } catch {}
      toast("打开下载页失败：请查看控制台日志");
    }
  }

  async function openChangelogLink(url: string) {
    try {
      await openDesktopUrl(url);
    } catch (err) {
      logToConsole("error", "打开更新日志链接失败", { error: String(err), url });
      toast("打开链接失败：请查看控制台日志");
    }
  }

  function onChangelogClick(event: MouseEvent<HTMLDivElement>) {
    const href = readClickedHref(event);
    if (!href) return;

    event.preventDefault();
    event.stopPropagation();
    void openChangelogLink(href);
  }

  async function installUpdate() {
    if (!updateCandidate) return;
    if (meta.installingUpdate) return;

    if (isPortable) {
      toast("portable 模式请手动下载");
      await openReleases();
      updateDialogSetOpen(false);
      return;
    }

    const ok = await updateDownloadAndInstall();
    if (ok === false) return;

    updateDialogSetOpen(false);

    if (isWindows) {
      toast.loading("更新程序已启动，安装完成后将自动重启…");
      return;
    }

    const totalSeconds = 3;
    let remaining = totalSeconds;
    const toastId = toast.loading(`准备重启（${remaining}s）`);

    const timer = globalThis.setInterval(() => {
      remaining -= 1;

      if (remaining > 0) {
        toast.loading(`准备重启（${remaining}s）`, { id: toastId });
        return;
      }

      globalThis.clearInterval(timer);
      toast.loading("正在重启…", { id: toastId });

      appRestart()
        .then((restartOk) => {
          if (!restartOk) {
            toast("更新已安装：请手动重启应用以生效", { id: toastId });
          }
        })
        .catch((err) => {
          logToConsole("error", "自动重启失败", { error: String(err) });
          toast("自动重启失败：请手动重启应用以生效", { id: toastId });
        });
    }, 1000);
  }

  return (
    <Dialog
      open={meta.dialogOpen}
      onOpenChange={(open) => updateDialogSetOpen(open)}
      title="发现新版本"
      description={
        isPortable
          ? "当前为便携版模式，请前往 Releases 手动下载新版本。"
          : isWindows
            ? "点击后将自动下载、关闭当前进程并运行 MSI 安装器，完成后自动重启。"
            : "点击后将自动下载并安装更新，完成后将自动重启生效。"
      }
      className="max-w-xl"
    >
      <div className="space-y-4">
        <div className="divide-y divide-line-subtle border-y border-line-subtle text-sm text-secondary-foreground">
          <div className="flex items-center justify-between gap-4 py-2">
            <span className="text-xs text-muted-foreground">当前版本</span>
            <span className="font-mono text-xs tabular-nums text-foreground">
              {updateCandidate?.currentVersion ?? about?.app_version ?? "—"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 py-2">
            <span className="text-xs text-muted-foreground">最新版本</span>
            <span className="font-mono text-xs tabular-nums text-foreground">
              {updateCandidate?.version ?? "—"}
            </span>
          </div>
          {updateCandidate?.date ? (
            <div className="flex items-center justify-between gap-4 py-2">
              <span className="text-xs text-muted-foreground">发布日期</span>
              <span className="font-mono text-xs tabular-nums text-foreground">
                {formatIsoDateTime(updateCandidate.date)}
              </span>
            </div>
          ) : null}
        </div>

        {updateCandidate?.body ? (
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">更新日志</span>
            <div
              className="max-h-60 overflow-y-auto border-y border-line-subtle bg-surface-inset/50 text-sm text-secondary-foreground scrollbar-overlay"
              onClick={onChangelogClick}
            >
              <ReleaseNotesMarkdown markdown={updateCandidate.body} />
            </div>
          </div>
        ) : null}

        {!updateCandidate ? (
          <div className="border-y border-line-subtle py-3 text-sm text-muted-foreground">
            未发现可安装更新。
          </div>
        ) : null}

        {meta.installingUpdate ? (
          <div className="border-l-2 border-primary bg-surface-inset/50 px-3 py-2 text-sm text-secondary-foreground">
            <div className="font-medium text-foreground">下载并安装中…</div>
            <div className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
              {formatBytes(meta.installDownloadedBytes)}
              {meta.installTotalBytes != null ? ` / ${formatBytes(meta.installTotalBytes)}` : ""}
            </div>
          </div>
        ) : null}

        {meta.installError ? (
          <div className="border-l-2 border-rose-500 bg-rose-500/[0.06] px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            安装失败：{meta.installError}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            onClick={() => updateDialogSetOpen(false)}
            disabled={meta.installingUpdate}
          >
            取消
          </Button>
          {isPortable ? (
            <Button
              type="button"
              variant="primary"
              onClick={openReleases}
              disabled={!updateCandidate}
            >
              打开下载页
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              onClick={installUpdate}
              disabled={!updateCandidate || meta.installingUpdate}
            >
              {meta.installingUpdate ? "更新并安装中…" : "立即更新并重启"}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
