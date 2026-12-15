import type { ReactNode } from "react";
import { cn } from "../utils/cn";

export type EmptyStateVariant = "default" | "dashed";

export type EmptyStateProps = {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  variant?: EmptyStateVariant;
  className?: string;
};

const VARIANT_CLASS: Record<EmptyStateVariant, string> = {
  default: "py-5",
  dashed: "rounded-lg border border-dashed border-line-subtle px-5 py-6",
};

export function EmptyState({
  title,
  description,
  icon,
  action,
  variant = "default",
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        VARIANT_CLASS[variant],
        className
      )}
    >
      {icon ? <div className="mb-2.5 text-muted-foreground/80">{icon}</div> : null}
      <div className="text-[13px] font-medium text-secondary-foreground">{title}</div>
      {description ? <div className="mt-1 text-xs text-muted-foreground">{description}</div> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
