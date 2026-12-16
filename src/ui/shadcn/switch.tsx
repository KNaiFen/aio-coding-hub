import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/ui/shadcn/utils";

export type SwitchProps = Omit<
  React.ComponentPropsWithRef<typeof SwitchPrimitive.Root>,
  "checked" | "defaultChecked" | "onCheckedChange"
> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  size?: "sm" | "md";
};

export function Switch({
  checked,
  onCheckedChange,
  size = "md",
  className,
  type,
  ref,
  ...props
}: SwitchProps) {
  const isSmall = size === "sm";
  return (
    <SwitchPrimitive.Root
      ref={ref}
      checked={checked}
      onCheckedChange={onCheckedChange}
      type={type ?? "button"}
      className={cn(
        [
          "inline-flex shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "data-[state=checked]:bg-primary",
          "data-[state=unchecked]:bg-line-strong/75 dark:data-[state=unchecked]:bg-line-strong",
        ].join(" "),
        isSmall ? "h-4 w-7" : "h-[18px] w-8",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block rounded-full bg-white shadow-sm transition-transform",
          isSmall
            ? "h-3 w-3 data-[state=checked]:translate-x-3"
            : "h-3.5 w-3.5 data-[state=checked]:translate-x-3.5"
        )}
      />
    </SwitchPrimitive.Root>
  );
}
