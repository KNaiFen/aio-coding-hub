// Usage:
// - Small badge components shared by the Home "request logs" list and "realtime traces" cards.
// - Designed to keep session reuse / free / fast mode / folder badges consistent across the Home page.

import { Tooltip } from "../../ui/Tooltip";
import { FolderOpen } from "lucide-react";

const SESSION_REUSE_TOOLTIP =
  "同一 session_id 在 5 分钟 TTL 内优先复用上一次成功 provider，减少抖动/提升缓存命中";

export function SessionReuseBadge({ showCustomTooltip }: { showCustomTooltip: boolean }) {
  const className =
    "inline-flex shrink-0 cursor-help items-center whitespace-nowrap rounded bg-blue-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-blue-700 ring-1 ring-inset ring-blue-400/35 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/25";
  return showCustomTooltip ? (
    <Tooltip content={SESSION_REUSE_TOOLTIP}>
      <span className={className}>会话复用</span>
    </Tooltip>
  ) : (
    <span className={className} title={SESSION_REUSE_TOOLTIP}>
      会话复用
    </span>
  );
}

export function FreeBadge() {
  return (
    <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-emerald-700 ring-1 ring-inset ring-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25">
      免费
    </span>
  );
}

const FAST_MODE_TOOLTIP = "Codex 优先服务层 (fast mode) - 使用更高优先级资源，费率更高";

export function FastModeBadge({ showCustomTooltip }: { showCustomTooltip: boolean }) {
  const className =
    "inline-flex shrink-0 cursor-help items-center whitespace-nowrap rounded bg-orange-500/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-orange-700 ring-1 ring-inset ring-orange-500/20 dark:bg-orange-500/15 dark:text-orange-300 dark:ring-orange-400/25";

  return showCustomTooltip ? (
    <Tooltip content={FAST_MODE_TOOLTIP}>
      <span className={className}>fast</span>
    </Tooltip>
  ) : (
    <span className={className} title={FAST_MODE_TOOLTIP}>
      fast
    </span>
  );
}

export function FolderBadge({
  folderName,
  folderPath,
  allowWrap = false,
}: {
  folderName: string;
  folderPath: string;
  allowWrap?: boolean;
}) {
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1 rounded border border-border/45 bg-surface-inset px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-muted-foreground"
      title={folderPath}
    >
      <FolderOpen className="h-3 w-3 shrink-0 text-muted-foreground/70" />
      <span className={allowWrap ? "whitespace-normal break-all" : "truncate"}>{folderName}</span>
    </span>
  );
}
