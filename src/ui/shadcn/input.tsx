import { cn } from "@/ui/shadcn/utils";

export type InputProps = React.ComponentPropsWithRef<"input"> & {
  mono?: boolean;
};

export function Input({ className, mono, ref, ...props }: InputProps) {
  return (
    <input
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      ref={ref}
      className={cn(
        "h-8 w-full rounded-md border border-line bg-surface-inset px-2.5 text-[13px] text-foreground outline-none transition-colors",
        "placeholder:text-muted-foreground hover:border-line-strong",
        "focus:border-ring focus:bg-surface-panel focus:ring-2 focus:ring-ring/25",
        "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60 disabled:hover:border-line",
        mono ? "font-mono" : null,
        className
      )}
      {...props}
    />
  );
}
