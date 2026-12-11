import { memo, useMemo, type HTMLAttributes, type ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ProviderSummary } from "../../services/providers/providers";
import { cn } from "../../utils/cn";

export type ProviderOrderItemProps = {
  provider: ProviderSummary | null;
  providerId?: number;
  index: number;
  trailing?: ReactNode;
  children?: ReactNode;
  className?: string;
  dragProps?: HTMLAttributes<HTMLDivElement>;
  showProviderDisabledBadge?: boolean;
};

const ProviderOrderItem = memo(function ProviderOrderItem({
  provider,
  providerId,
  trailing = null,
  children = null,
  className,
  dragProps,
  showProviderDisabledBadge = true,
}: ProviderOrderItemProps) {
  const trailingContent = trailing ?? children;
  const label = provider?.name?.trim()
    ? provider.name
    : `未知 Provider #${provider?.id ?? providerId ?? "?"}`;

  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border border-line-subtle bg-surface-inset/50 px-2.5 py-1.5 text-sm transition-colors hover:border-line hover:bg-state-hover/40",
        className
      )}
    >
      {dragProps ? (
        <div
          className="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground active:cursor-grabbing"
          title="拖拽调整顺序"
          aria-label={`拖拽调整 ${label} 顺序`}
          {...dragProps}
        >
          <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-foreground">{label}</div>
      </div>
      {showProviderDisabledBadge && provider && !provider.enabled ? (
        <span className="shrink-0 rounded border border-line-subtle bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          关闭
        </span>
      ) : null}
      {trailingContent}
    </div>
  );
});

export type SortableProviderOrderItemProps = Omit<
  ProviderOrderItemProps,
  "dragProps" | "className"
> & {
  disabled?: boolean;
};

export const SortableProviderOrderItem = memo(function SortableProviderOrderItem({
  provider,
  providerId,
  index,
  trailing = null,
  children = null,
  showProviderDisabledBadge = true,
  disabled = false,
}: SortableProviderOrderItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: provider?.id ?? providerId ?? 0,
    disabled,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const dragProps = useMemo(
    () => (disabled ? undefined : { ...attributes, ...listeners }),
    [attributes, disabled, listeners]
  );

  return (
    <div ref={setNodeRef} style={style}>
      <ProviderOrderItem
        provider={provider}
        providerId={providerId}
        index={index}
        trailing={trailing}
        showProviderDisabledBadge={showProviderDisabledBadge}
        className={cn(
          isDragging && "z-10 opacity-95 shadow-panel ring-2 ring-ring/30",
          disabled && "opacity-65"
        )}
        dragProps={dragProps}
      >
        {children}
      </ProviderOrderItem>
    </div>
  );
});
