// Usage:
// - Render in `HomeOverviewPanel` left column below work status to show active sessions list.
// - Use `HomeActiveSessionsCardContent` for inline rendering without Card wrapper.

import { useMemo } from "react";
import { cliShortLabel } from "../../constants/clis";
import type { GatewayActiveSession } from "../../services/gateway/gateway";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { formatDurationMs, formatInteger, formatUsd } from "../../utils/formatters";

export type HomeActiveSessionsCardProps = {
  activeSessions: GatewayActiveSession[];
  activeSessionsLoading: boolean;
  activeSessionsAvailable: boolean | null;
};

/** Content-only version for embedding in external Card */
export function HomeActiveSessionsCardContent({
  activeSessions,
  activeSessionsLoading,
  activeSessionsAvailable,
}: HomeActiveSessionsCardProps) {
  const activeSessionsSorted = useMemo(() => {
    return activeSessions
      .slice()
      .sort((a, b) => b.expires_at - a.expires_at || a.session_id.localeCompare(b.session_id));
  }, [activeSessions]);

  if (activeSessionsLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner size="sm" />
        加载中…
      </div>
    );
  }

  if (activeSessionsAvailable === false) {
    return <div className="text-sm text-muted-foreground">数据不可用</div>;
  }

  if (activeSessions.length === 0) {
    return <EmptyState title="暂无活跃 Session。" />;
  }

  return (
    <div className="h-full divide-y divide-line-subtle overflow-auto pr-1 scrollbar-overlay">
      {activeSessionsSorted.map((row) => {
        const providerLabel =
          row.provider_name && row.provider_name !== "Unknown" ? row.provider_name : "未知";

        return (
          <div
            key={`${row.cli_key}:${row.session_id}`}
            className="py-2.5 transition-colors first:pt-1 hover:bg-state-hover/35"
          >
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-xs text-secondary-foreground">
                  <span className="shrink-0 font-mono text-[11px] font-medium uppercase text-muted-foreground">
                    {cliShortLabel(row.cli_key)}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {row.session_suffix}
                  </span>
                  <span className="max-w-[160px] truncate font-medium text-foreground">
                    {providerLabel}
                  </span>
                </div>

                <div className="flex shrink-0 items-center font-mono text-xs font-semibold tabular-nums text-foreground">
                  <span>{formatUsd(row.total_cost_usd)}</span>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-x-4 font-mono text-[11px] text-muted-foreground">
                <span>请求</span>
                <span>输入</span>
                <span>输出</span>
                <span>耗时</span>
                <span className="tabular-nums text-foreground">
                  {formatInteger(row.request_count)}
                </span>
                <span className="tabular-nums text-foreground">
                  {formatInteger(row.total_input_tokens)}
                </span>
                <span className="tabular-nums text-foreground">
                  {formatInteger(row.total_output_tokens)}
                </span>
                <span className="tabular-nums text-foreground">
                  {formatDurationMs(row.total_duration_ms)}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function HomeActiveSessionsCard({
  activeSessions,
  activeSessionsLoading,
  activeSessionsAvailable,
}: HomeActiveSessionsCardProps) {
  return (
    <Card padding="sm" className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="text-sm font-semibold">活跃 Session</div>
        <div className="text-xs text-muted-foreground">{activeSessions.length}</div>
      </div>

      <div className="mt-3 flex-1 min-h-0">
        <HomeActiveSessionsCardContent
          activeSessions={activeSessions}
          activeSessionsLoading={activeSessionsLoading}
          activeSessionsAvailable={activeSessionsAvailable}
        />
      </div>
    </Card>
  );
}
