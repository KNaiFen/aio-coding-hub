import type { ReactNode } from "react";
import { cn } from "../utils/cn";

export type SettingsRowProps = {
  label: ReactNode;
  subtitle?: string;
  children: ReactNode;
  className?: string;
  variant?: "cli";
};

export function SettingsRow({ label, subtitle, children, className, variant }: SettingsRowProps) {
  const cli = variant === "cli";
  return (
    <div
      className={cn(
        "flex flex-col gap-2 py-2.5 sm:flex-row sm:items-start sm:justify-between",
        className
      )}
    >
      <div className="min-w-0">
        <div
          className={cn("text-sm", cli ? "text-secondary-foreground" : "font-medium text-foreground")}
        >
          {label}
        </div>
        {cli || subtitle ? (
          <div
            className={cn("text-xs leading-relaxed text-muted-foreground", cli ? "mt-1" : "mt-0.5")}
          >
            {subtitle}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}
