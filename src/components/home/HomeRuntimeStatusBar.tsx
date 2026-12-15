import { ChevronDown } from "lucide-react";
import { lazy, Suspense, useState, type ComponentProps } from "react";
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

export function HomeRuntimeStatusBar({
  sessions,
  providerLimit,
  oauthQuota,
}: {
  sessions: ComponentProps<typeof LazyHomeActiveSessionsCardContent>;
  providerLimit: ComponentProps<typeof LazyHomeProviderLimitPanelContent>;
  oauthQuota: ComponentProps<typeof LazyHomeOAuthQuotaPanelContent>;
}) {
  const [expandedTray, setExpandedTray] = useState<RuntimeTray | null>(null);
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

  return (
    <div className="shrink-0 border-t border-line-subtle bg-surface-inset/50">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5">
        {trays.map(({ key, label, count }) => {
          const expanded = expandedTray === key;
          const warning = key === "providerLimit" && providerLimitWarning;
          return (
            <Button
              key={key}
              type="button"
              variant="ghost"
              size="sm"
              className={cn(
                "h-6 gap-1.5 px-2 text-xs",
                expanded
                  ? "bg-surface-panel font-semibold text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
              aria-expanded={expanded}
              onClick={() => setExpandedTray(expanded ? null : key)}
            >
              {label}
              <span
                className={cn(
                  "font-mono text-[11px] tabular-nums",
                  warning ? "font-semibold text-amber-600 dark:text-amber-400" : "text-muted-foreground"
                )}
                title={warning ? "有供应商限额已使用至少 80%" : undefined}
              >
                {formatInteger(count)}
              </span>
            </Button>
          );
        })}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150 ease-out",
            expandedTray && "rotate-180"
          )}
        />
      </div>
      {expandedTray ? (
        <div className="border-t border-line-subtle bg-background p-3">
          <div className="flex h-[220px] min-h-0 flex-col">
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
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
          </div>
        </div>
      ) : null}
    </div>
  );
}
