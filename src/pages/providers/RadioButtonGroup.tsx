// Usage: Generic radio-button group used in ProviderEditorDialog for mode selection.

import { cn } from "../../utils/cn";

type RadioButtonGroupProps<T extends string> = {
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  ariaLabel: string;
  items: Array<{ value: T; label: string }>;
  size?: "default" | "compact";
  fullWidth?: boolean;
};

export function RadioButtonGroup<T extends string>({
  value,
  onChange,
  disabled,
  ariaLabel,
  items,
  size = "default",
  fullWidth = true,
}: RadioButtonGroupProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex overflow-hidden rounded-md border border-line-subtle bg-surface-inset/70 p-0.5",
        fullWidth ? "w-full" : "w-auto",
        disabled ? "opacity-60" : null
      )}
    >
      {items.map((item) => {
        const active = value === item.value;
        return (
          <button
            key={item.value}
            type="button"
            onClick={() => onChange(item.value)}
            role="radio"
            aria-checked={active}
            disabled={disabled}
            className={cn(
              fullWidth ? "flex-1" : null,
              size === "compact"
                ? "px-2.5 py-1 text-xs"
                : "px-3 py-1.5 text-sm",
              "rounded-[4px] border transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
              active
                ? "cursor-default border-line bg-surface-panel font-semibold text-foreground"
                : "cursor-pointer border-transparent bg-transparent font-medium text-muted-foreground hover:text-foreground",
              disabled ? "cursor-not-allowed" : null
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
