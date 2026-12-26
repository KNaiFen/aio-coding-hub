import * as PopoverPrimitive from "@radix-ui/react-popover";
import { useDialogPortalContainer } from "@/ui/shadcn/dialog";
import { cn } from "@/ui/shadcn/utils";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export function PopoverContent({
  className,
  align = "end",
  sideOffset = 8,
  portalled = true,
  container,
  ref,
  ...props
}: React.ComponentPropsWithRef<typeof PopoverPrimitive.Content> & {
  portalled?: boolean;
  container?: HTMLElement | null;
}) {
  const dialogPortalContainer = useDialogPortalContainer();
  const resolvedContainer = container === undefined ? dialogPortalContainer : container;
  const content = (
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      className={cn(
        "z-50 rounded-md border border-line bg-popover p-3 text-popover-foreground shadow-panel outline-none",
        className
      )}
      {...props}
    />
  );

  return portalled ? (
    <PopoverPrimitive.Portal container={resolvedContainer ?? undefined}>
      {content}
    </PopoverPrimitive.Portal>
  ) : (
    content
  );
}
