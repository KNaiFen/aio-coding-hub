import { cn } from "@/ui/shadcn/utils";

export type TabListSize = "sm" | "md";
export type TabListVariant = "default" | "compact" | "underline";

export type TabListItem<T extends string> = {
  key: T;
  label: string;
  disabled?: boolean;
};

export type TabListProps<T extends string> = {
  ariaLabel: string;
  items: Array<TabListItem<T>>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
  size?: TabListSize;
  variant?: TabListVariant;
  buttonClassName?: string;
};

export function TabList<T extends string>({
  ariaLabel,
  items,
  value,
  onChange,
  className,
  size = "sm",
  variant = "default",
  buttonClassName,
}: TabListProps<T>) {
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "ArrowRight" &&
      event.key !== "ArrowLeft" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    const enabledItems = items.filter((item) => !item.disabled);
    if (enabledItems.length === 0) return;

    event.preventDefault();

    const currentIndex = Math.max(
      0,
      enabledItems.findIndex((item) => item.key === value)
    );
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? enabledItems.length - 1
          : event.key === "ArrowRight"
            ? (currentIndex + 1) % enabledItems.length
            : (currentIndex - 1 + enabledItems.length) % enabledItems.length;
    const next = enabledItems[nextIndex];
    onChange(next.key);

    const nextTab = event.currentTarget.querySelector<HTMLButtonElement>(
      `[data-tab-key="${next.key}"]`
    );
    nextTab?.focus();
  }

  const isCompact = variant === "compact";
  const isUnderline = variant === "underline";

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className={cn(
        isUnderline
          ? "inline-flex items-center gap-4 border-b border-line-subtle"
          : isCompact
            ? [
                "grid gap-0.5 overflow-hidden rounded-lg border border-line-subtle bg-surface-inset p-0.5",
                items.length === 5 && "grid-cols-5",
              ]
            : "inline-flex items-center overflow-hidden rounded-lg border border-line-subtle bg-surface-inset p-0.5",
        className
      )}
      style={
        isCompact && items.length !== 5
          ? { gridTemplateColumns: `repeat(${items.length}, 1fr)` }
          : undefined
      }
    >
      {items.map((item) => {
        const active = value === item.key;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onChange(item.key)}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-tab-key={item.key}
            disabled={item.disabled}
            className={cn(
              "inline-flex h-auto items-center justify-center transition-colors",
              isUnderline
                ? [
                    "relative whitespace-nowrap rounded-sm border-0 bg-transparent",
                    size === "sm" ? "px-0.5 py-1.5 text-xs" : "px-0.5 py-2 text-sm",
                    active
                      ? "cursor-default font-semibold text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:bg-primary"
                      : "cursor-pointer font-medium text-muted-foreground hover:text-foreground",
                  ]
                : isCompact
                  ? [
                      "w-full justify-center rounded-md border border-transparent px-2.5 py-1 text-xs",
                      active
                        ? "border-line-subtle bg-surface-panel font-semibold text-foreground"
                        : "font-medium text-muted-foreground hover:bg-state-hover/60 hover:text-foreground",
                    ]
                  : [
                      `gap-1.5 rounded-md border ${size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"}`,
                      active
                        ? "cursor-default border-line-subtle bg-surface-panel font-medium text-foreground"
                        : "cursor-pointer border-transparent font-medium text-muted-foreground hover:text-foreground",
                    ],
              "disabled:cursor-not-allowed disabled:opacity-50",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
              buttonClassName
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
