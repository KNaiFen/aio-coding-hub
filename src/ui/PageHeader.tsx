import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../utils/cn";
import { useTitleBarSlot } from "./titleBarSlotContext";

export type PageHeaderProps = {
  title: string;
  subtitle?: string;
  /** Compact inline metadata (e.g. total count) shown right beside the titlebar breadcrumb. */
  meta?: ReactNode;
  /** Lightweight page-level tabs/controls rendered inline inside the 38px TitleBar. */
  actions?: ReactNode;
};

export function PageHeader({ title, subtitle, meta, actions }: PageHeaderProps) {
  const { managed, slotElement } = useTitleBarSlot();

  if (managed) {
    if (!slotElement) return null;
    return createPortal(
      <div className="flex h-full min-w-0 items-center gap-3 pl-2">
        <div className="flex min-w-0 shrink-0 items-center gap-2 text-[12.5px]">
          <span aria-hidden="true" className="select-none text-line-strong">
            /
          </span>
          <h1
            title={subtitle ? `${title} — ${subtitle}` : title}
            className="truncate font-display text-[12.5px] font-medium tracking-[-0.01em] text-foreground"
          >
            {title}
          </h1>
          {meta ? <span className="shrink-0">{meta}</span> : null}
        </div>
        {actions ? (
          <div className="flex h-full min-w-0 items-center gap-2 overflow-x-auto scrollbar-none">
            {actions}
          </div>
        ) : null}
      </div>,
      slotElement
    );
  }

  const hasSubtitle = Boolean(subtitle);

  return (
    <div
      className={cn(
        "flex min-h-9 shrink-0 flex-wrap justify-between gap-3 border-b border-line-subtle px-5 py-2",
        hasSubtitle ? "items-start" : "items-center"
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-[15px] font-semibold tracking-[-0.02em] text-foreground">
              {title}
            </h1>
            {meta ? <span className="shrink-0">{meta}</span> : null}
          </div>
          {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex min-h-7 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
