// Usage: 表格行内费用占比进度条。

import { cn } from "../../utils/cn";

export function CostBar({
  percent,
  className,
}: {
  /** 占比 0~1 */
  percent: number;
  className?: string;
}) {
  const pct = Number.isFinite(percent) ? Math.max(0, Math.min(1, percent)) : 0;
  const displayPct = (pct * 100).toFixed(1);

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <progress
        className="sr-only"
        value={Number(displayPct)}
        max={100}
        aria-valuenow={Number(displayPct)}
      >
        费用占比 {displayPct}%
      </progress>
      <div
        className="h-1.5 flex-1 rounded-full border border-line-subtle/60 bg-surface-inset"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-full bg-amber-500/85 transition-all duration-300 dark:bg-amber-400/85"
          style={{ width: `${pct * 100}%` }}
        />
      </div>
      <span
        className="w-10 text-right font-mono text-[11px] tabular-nums text-muted-foreground"
        aria-hidden="true"
      >
        {displayPct}%
      </span>
    </div>
  );
}
