// Usage: Card component for displaying a cost-limit input in ProviderEditorDialog.

import type React from "react";
import { Input } from "../../ui/Input";
import { cn } from "../../utils/cn";

export type LimitCardProps = {
  icon: React.ReactNode;
  iconBgClass: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  disabled?: boolean;
  action?: React.ReactNode;
  currentWindow?: React.ReactNode;
};

export function LimitCard({
  icon,
  iconBgClass,
  label,
  hint,
  value,
  onChange,
  placeholder,
  disabled,
  action,
  currentWindow,
}: LimitCardProps) {
  return (
    <div className="min-w-0 border-b border-line-subtle/70 pb-3">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {icon ? (
            <span
              className={cn(
                "inline-flex shrink-0 items-center justify-center text-muted-foreground",
                iconBgClass
              )}
              aria-hidden="true"
            >
              {icon}
            </span>
          ) : null}
          <label className="truncate text-xs font-medium text-foreground">{label}</label>
        </div>
        {action}
      </div>
      {currentWindow ?? (hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p> : null)}
      <div className="relative mt-2">
        <Input
          type="number"
          min="0"
          step="0.01"
          mono
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          placeholder={placeholder}
          disabled={disabled}
          className="pr-12"
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] font-medium text-muted-foreground">
          USD
        </span>
      </div>
    </div>
  );
}
