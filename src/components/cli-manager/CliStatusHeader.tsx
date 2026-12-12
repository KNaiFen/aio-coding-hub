import type { ReactNode } from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { Button } from "../../ui/Button";
import { cn } from "../../utils/cn";
import { CliVersionBadge } from "./CliVersionBadge";

export function CliStatusHeader({
  title,
  icon,
  iconClassName = "border-line-subtle bg-surface-inset text-foreground",
  availability,
  info,
  loading,
  saving,
  update,
  onRefresh,
  checkingLabel = "加载中...",
  refreshLabel = "刷新",
  unknownVersionLabel,
  alert,
  wrapStatus = true,
}: {
  title: string;
  icon: ReactNode;
  iconClassName?: string;
  availability: "checking" | "available" | "unavailable";
  info: { found: boolean; version: string | null } | null;
  loading: boolean;
  saving?: boolean;
  update?: { cliKey: "claude" | "codex" | "gemini"; refreshToken: number };
  onRefresh: () => void;
  checkingLabel?: string;
  refreshLabel?: string;
  unknownVersionLabel?: string;
  alert?: ReactNode;
  wrapStatus?: boolean;
}) {
  return (
    <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
      <div className="flex items-center gap-3.5">
        <div
          className={cn(
            "flex h-12 w-12 items-center justify-center rounded-xl border",
            iconClassName
          )}
        >
          {icon}
        </div>
        <div>
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <div className={cn("mt-1 flex items-center gap-2", wrapStatus && "flex-wrap")}>
            {availability === "available" && info?.found ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  已安装 {info.version ?? unknownVersionLabel}
                </span>
                {update ? (
                  <CliVersionBadge
                    cliKey={update.cliKey}
                    installedVersion={info.version}
                    refreshToken={update.refreshToken}
                    onUpdateComplete={onRefresh}
                  />
                ) : null}
              </>
            ) : availability === "checking" || loading ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-400">
                <RefreshCw className="h-3 w-3 animate-spin" />
                {checkingLabel}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line-subtle bg-surface-inset px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                未检测到
              </span>
            )}
            {alert}
          </div>
        </div>
      </div>

      <Button
        onClick={onRefresh}
        variant="secondary"
        size="sm"
        disabled={loading || Boolean(saving)}
        className="gap-1.5"
      >
        <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
        {refreshLabel}
      </Button>
    </div>
  );
}
