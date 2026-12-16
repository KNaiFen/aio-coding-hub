import { cn } from "@/ui/shadcn/utils";

export type SelectProps = React.ComponentPropsWithRef<"select"> & {
  mono?: boolean;
};

export function Select({ className, mono, ref, ...props }: SelectProps) {
  return (
    <select
      ref={ref}
      className={cn(
        "h-8 w-full appearance-none rounded-md border border-line bg-surface-inset pl-2.5 pr-8 text-[13px] text-foreground outline-none transition-colors ui-select-chevron",
        "hover:border-line-strong focus:border-ring focus:bg-surface-panel focus:ring-2 focus:ring-ring/25",
        "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60 disabled:hover:border-line",
        mono ? "font-mono" : null,
        className
      )}
      {...props}
    />
  );
}
