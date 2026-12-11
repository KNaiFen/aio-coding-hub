// Usage: 用量页面 KPI 统计卡片组件。

import { Card } from "../../ui/Card";
import { cn } from "../../utils/cn";

/** 语义色彩映射 —— 通过低调的 6px 状态圆点点缀指标卡 */
const ACCENT_DOT_COLORS = {
  blue: "bg-primary",
  orange: "bg-amber-500",
  green: "bg-emerald-500",
  purple: "bg-violet-500",
  cyan: "bg-sky-500",
  slate: "",
} as const;

export type StatCardAccent = keyof typeof ACCENT_DOT_COLORS;

export function StatCard({
  title,
  value,
  hint,
  accent = "slate",
  className,
}: {
  title: string;
  value: string;
  hint?: string;
  accent?: StatCardAccent;
  className?: string;
}) {
  const dotColor = ACCENT_DOT_COLORS[accent];

  return (
    <Card padding="md" className={cn("flex h-full flex-col", className)}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {dotColor ? (
          <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dotColor)} />
        ) : null}
        <span className="truncate">{title}</span>
      </div>
      <div className="mt-1.5 font-mono text-[22px] font-semibold leading-tight tracking-tight tabular-nums text-foreground">
        {value}
      </div>
      {hint ? (
        <div className="mt-auto pt-1.5 text-[11px] leading-4 text-muted-foreground tabular-nums">
          {hint}
        </div>
      ) : null}
    </Card>
  );
}

export function StatCardSkeleton({ className }: { className?: string }) {
  return (
    <Card padding="md" className={cn("h-full animate-pulse", className)}>
      <div className="h-3 w-16 rounded bg-surface-muted" />
      <div className="mt-2 h-6 w-20 rounded bg-surface-muted" />
      <div className="mt-2 h-3 w-28 rounded bg-surface-inset" />
    </Card>
  );
}
