// Usage:
// - Small badge and typographic row primitives shared by the Home "request logs" list and "realtime traces" cards.
import { Fragment, type ReactNode } from "react";
import { isCliKey } from "../../constants/clis";
import { Tooltip } from "../../ui/Tooltip";
import { cn } from "../../utils/cn";
import { CliBrandIcon } from "./CliBrandIcon";

const SESSION_REUSE_TOOLTIP =
  "同一 session_id 在 5 分钟 TTL 内优先复用上一次成功 provider，减少抖动/提升缓存命中";

export function SessionReuseBadge({ showCustomTooltip }: { showCustomTooltip: boolean }) {
  const className =
    "inline-flex shrink-0 cursor-help items-center whitespace-nowrap text-[11px] font-medium leading-4 text-foreground/85";
  return showCustomTooltip ? (
    <Tooltip content={SESSION_REUSE_TOOLTIP}>
      <span className={className}>会话复用</span>
    </Tooltip>
  ) : (
    <span className={className} title={SESSION_REUSE_TOOLTIP}>
      会话复用
    </span>
  );
}

export function FreeBadge() {
  return (
    <span className="inline-flex shrink-0 items-center whitespace-nowrap font-mono text-[11px] font-normal leading-4 text-emerald-700 dark:text-emerald-400">
      免费
    </span>
  );
}

const FAST_MODE_TOOLTIP = "Codex 优先服务层 (fast mode) - 使用更高优先级资源，费率更高";

export function FastModeBadge({ showCustomTooltip }: { showCustomTooltip: boolean }) {
  const className =
    "inline-flex shrink-0 cursor-help items-center whitespace-nowrap font-mono text-[11px] font-normal leading-4 text-muted-foreground";

  return showCustomTooltip ? (
    <Tooltip content={FAST_MODE_TOOLTIP}>
      <span className={className}>fast</span>
    </Tooltip>
  ) : (
    <span className={className} title={FAST_MODE_TOOLTIP}>
      fast
    </span>
  );
}

export function LogStatusInline({
  text,
  tone,
  dotClass,
  title,
}: {
  text: string;
  tone: string;
  dotClass: string;
  title?: string;
}) {
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap font-mono text-xs"
      title={title}
    >
      <span aria-hidden="true" className={cn("h-[5px] w-[5px] shrink-0 rounded-full", dotClass)} />
      <span className={cn("truncate", tone)}>{text}</span>
    </span>
  );
}

export function LogModelLine({
  cliKey,
  cliLabel,
  modelText,
  modelTitle,
  isSevereRouteMismatch,
  isExpectedAutoReviewRoute,
  muted = false,
  suffix,
}: {
  cliKey: string;
  cliLabel: string;
  modelText: string;
  modelTitle: string;
  isSevereRouteMismatch: boolean;
  isExpectedAutoReviewRoute: boolean;
  muted?: boolean;
  suffix?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-[1.35]">
      <span
        className={cn(
          "inline-flex min-w-0 items-baseline gap-1.5 font-mono text-[12.5px] tracking-[-0.01em]",
          muted ? "text-muted-foreground" : "text-foreground"
        )}
        title={modelTitle}
      >
        {isCliKey(cliKey) ? (
          <CliBrandIcon
            cliKey={cliKey}
            className="h-3 w-3 shrink-0 self-center rounded-[3px] object-contain opacity-85"
          />
        ) : null}
        <span className="shrink-0 font-normal text-muted-foreground">{cliLabel} /</span>
        <span
          className={cn(
            "min-w-0 whitespace-normal break-words font-semibold",
            isSevereRouteMismatch
              ? "text-rose-600 dark:text-rose-300"
              : isExpectedAutoReviewRoute
                ? "text-sky-700 dark:text-sky-300"
                : muted
                  ? "font-normal text-muted-foreground"
                  : "text-foreground"
          )}
        >
          {modelText}
        </span>
      </span>
      {suffix}
    </div>
  );
}

export type LogMetaItem = {
  key: string;
  node: ReactNode;
};

export function LogDotMetaList({ items }: { items: LogMetaItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
      {items.map((item, idx) => (
        <Fragment key={item.key}>
          {idx > 0 ? (
            <span aria-hidden="true" className="text-muted-foreground/45">
              ·
            </span>
          ) : null}
          {item.node}
        </Fragment>
      ))}
    </div>
  );
}

export function LogKvMetric({
  srLabel,
  visibleLabel,
  value,
  suffix,
  title,
  sub = false,
  zeroOrEmpty = false,
  valueClassName,
}: {
  srLabel?: string;
  visibleLabel: string;
  value: ReactNode;
  suffix?: ReactNode;
  title?: string;
  sub?: boolean;
  zeroOrEmpty?: boolean;
  valueClassName?: string;
}) {
  return (
    <div
      className="flex min-w-0 items-baseline justify-between gap-1.5 whitespace-nowrap"
      title={title}
    >
      {srLabel ? <span className="sr-only">{srLabel}</span> : null}
      <span
        aria-hidden={srLabel ? "true" : undefined}
        className="shrink-0 font-sans text-[10px] text-muted-foreground/80 select-none"
      >
        {visibleLabel}
      </span>
      {suffix ? (
        <span className="inline-flex min-w-0 items-baseline justify-end gap-0.5">
          <span
            className={cn(
              "font-mono tabular-nums",
              sub ? "text-[11px]" : "text-xs",
              zeroOrEmpty
                ? "text-muted-foreground"
                : sub
                  ? "text-secondary-foreground"
                  : "text-foreground",
              valueClassName
            )}
          >
            {value}
          </span>
          {suffix}
        </span>
      ) : (
        <span
          className={cn(
            "font-mono tabular-nums",
            sub ? "text-[11px]" : "text-xs",
            zeroOrEmpty
              ? "text-muted-foreground"
              : sub
                ? "text-secondary-foreground"
                : "text-foreground",
            valueClassName
          )}
        >
          {value}
        </span>
      )}
    </div>
  );
}
