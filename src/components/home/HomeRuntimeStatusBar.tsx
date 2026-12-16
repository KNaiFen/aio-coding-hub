import { ChevronDown, X } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../ui/Button";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatInteger } from "../../utils/formatters";

const LazyHomeActiveSessionsCardContent = lazy(() =>
  import("./HomeActiveSessionsCard").then((m) => ({ default: m.HomeActiveSessionsCardContent }))
);
const LazyHomeProviderLimitPanelContent = lazy(() =>
  import("./HomeProviderLimitPanel").then((m) => ({ default: m.HomeProviderLimitPanelContent }))
);
const LazyHomeOAuthQuotaPanelContent = lazy(() =>
  import("./HomeOAuthQuotaPanel").then((m) => ({ default: m.HomeOAuthQuotaPanelContent }))
);

const LIMIT_PERIODS = ["5h", "daily", "weekly", "monthly", "total"] as const;
type RuntimeTray = "sessions" | "providerLimit" | "oauthQuota";

const TRAY_TITLES: Record<RuntimeTray, string> = {
  sessions: "活跃会话",
  providerLimit: "供应商限额",
  oauthQuota: "OAuth 配额",
};

export function HomeRuntimeStatusBar({
  sessions,
  providerLimit,
  oauthQuota,
  triggersSlot = null,
  overlaySlot = null,
}: {
  sessions: ComponentProps<typeof LazyHomeActiveSessionsCardContent>;
  providerLimit: ComponentProps<typeof LazyHomeProviderLimitPanelContent>;
  oauthQuota: ComponentProps<typeof LazyHomeOAuthQuotaPanelContent>;
  /** Optional portal target inside the request-logs toolbar right cluster. */
  triggersSlot?: HTMLDivElement | null;
  /** Optional portal target floating above the request-logs list below the toolbar. */
  overlaySlot?: HTMLDivElement | null;
}) {
  const [expandedTray, setExpandedTray] = useState<RuntimeTray | null>(null);

  useEffect(() => {
    if (!expandedTray) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExpandedTray(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expandedTray]);

  let providerLimitCount = 0;
  let providerLimitWarning = false;
  for (const row of providerLimit.rows) {
    let hasLimit = false;
    for (const period of LIMIT_PERIODS) {
      const limit = row[`limit_${period}_usd`];
      if (limit == null) continue;
      hasLimit = true;
      if (limit > 0 && row[`usage_${period}_usd`] / limit >= 0.8) providerLimitWarning = true;
    }
    if (hasLimit) providerLimitCount += 1;
  }
  const trays = [
    { key: "sessions", label: "活跃会话", count: sessions.activeSessions.length },
    {
      key: "providerLimit",
      label: "供应商限额",
      count: providerLimitCount,
    },
    { key: "oauthQuota", label: "OAuth 配额", count: oauthQuota.rows.length },
  ] as const;

  const triggerButtons = trays.map(({ key, label, count }) => {
    const expanded = expandedTray === key;
    const warning = key === "providerLimit" && providerLimitWarning;
    return (
      <Button
        key={key}
        type="button"
        variant="ghost"
        size="sm"
        className={cn(
          "h-6 gap-1 px-1.5 text-[11.5px]",
          expanded
            ? "bg-surface-raised font-semibold text-foreground"
            : "font-normal text-muted-foreground hover:text-foreground"
        )}
        aria-expanded={expanded}
        onClick={() => setExpandedTray(expanded ? null : key)}
      >
        {label}
        <span
          className={cn(
            "font-mono text-[11px] font-semibold tabular-nums",
            warning ? "text-amber-600 dark:text-amber-400" : "text-foreground/80"
          )}
          title={warning ? "有供应商限额已使用至少 80%" : undefined}
        >
          {formatInteger(count)}
        </span>
      </Button>
    );
  });

  const panelBody = expandedTray ? (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
          <Spinner size="sm" />
          加载面板中…
        </div>
      }
    >
      {expandedTray === "sessions" ? (
        <LazyHomeActiveSessionsCardContent {...sessions} />
      ) : expandedTray === "providerLimit" ? (
        <LazyHomeProviderLimitPanelContent {...providerLimit} />
      ) : (
        <LazyHomeOAuthQuotaPanelContent {...oauthQuota} />
      )}
    </Suspense>
  ) : null;

  if (triggersSlot) {
    return (
      <>
        {createPortal(
          <div className="flex items-center gap-0.5">
            {triggerButtons}
            <span className="mx-1 h-3 w-px bg-line-subtle" aria-hidden="true" />
          </div>,
          triggersSlot
        )}
        {expandedTray && overlaySlot
          ? createPortal(
              <div
                role="region"
                aria-label={TRAY_TITLES[expandedTray]}
                className="pointer-events-auto flex max-h-full min-h-0 flex-col border-b border-line bg-surface-panel px-5 py-3 shadow-panel"
              >
                <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    {TRAY_TITLES[expandedTray]}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                    aria-label="收起运行时面板"
                    onClick={() => setExpandedTray(null)}
                  >
                    收起
                    <X className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
                <div className="flex h-[min(220px,40vh)] min-h-0 flex-1 flex-col overflow-hidden">
                  {panelBody}
                </div>
              </div>,
              overlaySlot
            )
          : null}
      </>
    );
  }

  return (
    <div className="shrink-0 border-t border-line-subtle bg-surface-inset/50">
      <div className="flex flex-wrap items-center gap-1.5 px-5 py-1.5">
        {triggerButtons}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150 ease-out",
            expandedTray && "rotate-180"
          )}
        />
      </div>
      {expandedTray ? (
        <div className="border-t border-line-subtle bg-background px-5 py-3">
          <div className="flex h-[min(220px,40vh)] min-h-0 flex-col">{panelBody}</div>
        </div>
      ) : null}
    </div>
  );
}
