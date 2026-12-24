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
  const hasSubtitle = Boolean(subtitle);
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 py-2 sm:flex-row sm:justify-between sm:gap-5",
        hasSubtitle ? "sm:items-start" : "sm:items-center",
        className
      )}
    >
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium leading-snug text-foreground">{label}</div>
        {cli || subtitle ? (
          <div
            className={cn(
              "text-[11.5px] leading-relaxed text-muted-foreground",
              cli ? "mt-1" : "mt-0.5"
            )}
          >
            {subtitle}
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}
