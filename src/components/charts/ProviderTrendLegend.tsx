import { cn } from "../../utils/cn";

export type ProviderTrendLegendItem = {
  key: string;
  name: string;
  color: string;
};

export function ProviderTrendLegend({
  providers,
  hiddenProviders,
  onToggle,
}: {
  providers: readonly ProviderTrendLegendItem[];
  hiddenProviders: ReadonlySet<string>;
  onToggle: (providerKey: string) => void;
}) {
  return (
    <div
      className="flex h-8 shrink-0 items-center gap-3 overflow-x-auto pb-1"
      role="group"
      aria-label="供应商图例"
    >
      {providers.map((provider) => {
        const visible = !hiddenProviders.has(provider.key);
        return (
          <button
            key={provider.key}
            type="button"
            aria-pressed={visible}
            onClick={() => onToggle(provider.key)}
            className={cn(
              "inline-flex h-6 max-w-48 shrink-0 items-center gap-1.5 bg-transparent px-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
              visible
                ? "font-medium text-foreground hover:text-foreground/80"
                : "text-muted-foreground line-through hover:text-foreground"
            )}
          >
            <span
              aria-hidden="true"
              className={cn("h-2 w-2 shrink-0 rounded-[1px]", !visible && "opacity-40")}
              style={{ backgroundColor: provider.color }}
            />
            <span className="truncate">{provider.name}</span>
          </button>
        );
      })}
    </div>
  );
}
