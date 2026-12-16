// Usage: 用量页面 KPI 统计单元格组件（瑞士极细线无框风格）。

import { cn } from "../../utils/cn";

export type StatCardAccent = "blue" | "orange" | "green" | "purple" | "cyan" | "slate";

export function StatCard({
  title,
  value,
  hint,
  className,
}: {
  title: string;
  value: string;
  hint?: string;
  accent?: StatCardAccent;
  className?: string;
}) {
  return (
    <div className={cn("flex h-full min-w-0 flex-col px-4 py-2.5", className)}>
      <div className="truncate text-[11px] font-medium text-muted-foreground">{title}</div>
      <div className="mt-1 font-mono text-xl font-semibold leading-tight tracking-tight tabular-nums text-foreground">
        {value}
      </div>
      {hint ? (
        <div className="mt-auto pt-1 font-mono text-[11px] leading-4 tabular-nums text-muted-foreground">
          {hint}
        </div>
      ) : null}
    </div>
  );
}

export function StatCardSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("h-full min-w-0 animate-pulse px-4 py-2.5", className)}>
      <div className="h-3 w-16 rounded bg-surface-muted" />
      <div className="mt-2 h-6 w-20 rounded bg-surface-muted" />
      <div className="mt-2 h-3 w-28 rounded bg-surface-inset" />
    </div>
  );
}
