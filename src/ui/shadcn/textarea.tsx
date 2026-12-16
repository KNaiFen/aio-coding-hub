import { cn } from "@/ui/shadcn/utils";

export type TextareaProps = React.ComponentPropsWithRef<"textarea"> & {
  mono?: boolean;
};

export function Textarea({ className, mono, ref, ...props }: TextareaProps) {
  return (
    <textarea
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      ref={ref}
      className={cn(
        "w-full resize-y rounded-md border border-line bg-surface-inset px-2.5 py-2 text-[13px] text-foreground outline-none transition-colors",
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
