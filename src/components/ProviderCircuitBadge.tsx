import { useMemo, useState } from "react";
import { cliShortLabel, createCliRecord } from "../constants/clis";
import { useNowUnix } from "../hooks/useNowUnix";
import type { CliKey } from "../services/providers/providers";
import type { CircuitDisplayState } from "../query/gateway";
import { Button } from "../ui/Button";
import { Popover } from "../ui/Popover";
import { cn } from "../utils/cn";
import { formatCountdownSeconds } from "../utils/formatters";

export type OpenCircuitRow = {
  cli_key: CliKey;
  provider_id: number;
  provider_name: string;
  displayState: Exclude<CircuitDisplayState, "healthy">;
  // Unix seconds until provider becomes available again (open / cooldown 行)。
  // half_open 行无 until 语义，恒为 null。
  open_until: number | null;
};

// 主页熔断徽章 popover 与概览“熔断信息”面板共用的行状态词/配色，防止两处漂移。
export const CIRCUIT_ROW_STATUS: Record<
  OpenCircuitRow["displayState"],
  { label: string; className: string }
> = {
  open: { label: "熔断", className: "text-rose-600 dark:text-rose-400" },
  cooldown: { label: "冷却中", className: "text-muted-foreground" },
  half_open: { label: "试探恢复中", className: "text-amber-600 dark:text-amber-400" },
};

export type ProviderCircuitBadgeProps = {
  rows: OpenCircuitRow[];
  onResetProvider: (providerId: number) => void;
  resettingProviderIds: Set<number>;
};

export function ProviderCircuitBadge({
  rows,
  onResetProvider,
  resettingProviderIds,
}: ProviderCircuitBadgeProps) {
  const count = rows.length;
  const unavailableCount = rows.filter((row) => row.displayState !== "half_open").length;
  const halfOpenCount = count - unavailableCount;
  const [popoverState, setPopoverState] = useState({ rowCount: count, open: false });
  let popoverOpen = popoverState.open;

  if (popoverState.rowCount !== count) {
    popoverOpen = count > 0 && popoverOpen;
    setPopoverState({ rowCount: count, open: popoverOpen });
  }

  const nowUnix = useNowUnix(popoverOpen);

  const groupedByCli = useMemo(() => {
    const grouped = createCliRecord<OpenCircuitRow[]>(() => []);

    for (const row of rows) {
      if (grouped[row.cli_key]) {
        grouped[row.cli_key].push(row);
      }
    }

    for (const key of Object.keys(grouped) as CliKey[]) {
      grouped[key].sort((a, b) => {
        const aUntil = a.open_until ?? Number.POSITIVE_INFINITY;
        const bUntil = b.open_until ?? Number.POSITIVE_INFINITY;
        return bUntil - aUntil;
      });
    }

    return grouped;
  }, [rows]);

  const visibleCliKeys = useMemo(() => {
    const keys: CliKey[] = [];
    for (const cliKey of Object.keys(groupedByCli) as CliKey[]) {
      if (groupedByCli[cliKey].length > 0) {
        keys.push(cliKey);
      }
    }
    return keys;
  }, [groupedByCli]);

  if (count === 0) return null;

  return (
    <Popover
      open={popoverOpen}
      onOpenChange={(open) => setPopoverState({ rowCount: count, open: count > 0 && open })}
      placement="bottom"
      align="end"
      trigger={
        <span
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded border px-2 font-mono text-xs font-medium transition-colors",
            // 存在 open/cooldown 行时保持红色；仅剩半开行时整体转琥珀“试探恢复”。
            unavailableCount > 0
              ? popoverOpen
                ? "border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-200"
                : "border-rose-500/30 bg-rose-500/[0.06] text-rose-700 hover:bg-rose-500/10 dark:border-rose-400/30 dark:text-rose-300"
              : popoverOpen
                ? "border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200"
                : "border-amber-500/30 bg-amber-500/[0.06] text-amber-700 hover:bg-amber-500/10 dark:border-amber-400/30 dark:text-amber-300"
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              unavailableCount > 0 ? "bg-rose-500" : "bg-amber-500"
            )}
          />
          {unavailableCount > 0
            ? `当前熔断 ${unavailableCount}${halfOpenCount > 0 ? ` · 恢复中 ${halfOpenCount}` : ""}`
            : `试探恢复 ${halfOpenCount}`}
        </span>
      }
      contentClassName="w-[460px] overflow-hidden rounded-lg border border-line bg-surface-panel shadow-panel"
    >
      <div className="border-b border-line-subtle px-4 py-2.5">
        <span className="text-[13px] font-semibold tracking-tight text-foreground">
          {/* 仅半开行时不再称"熔断"，与触发器状态词保持一致。 */}
          {unavailableCount > 0 ? `熔断列表 (${count})` : `试探恢复列表 (${count})`}
        </span>
      </div>
      <div className="max-h-[400px] divide-y divide-line-subtle overflow-y-auto px-4 py-2">
        {visibleCliKeys.map((cliKey) => (
          <div key={cliKey} className="py-2.5 first:pt-1 last:pb-1">
            <div className="mb-1.5 flex items-center gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                {cliShortLabel(cliKey)}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {groupedByCli[cliKey].length} 个供应商
              </span>
            </div>
            <div className="divide-y divide-line-subtle">
              {groupedByCli[cliKey].map((row) => {
                const status = CIRCUIT_ROW_STATUS[row.displayState];
                // half_open 无 until 语义，不渲染倒计时。
                const remaining =
                  row.displayState !== "half_open" &&
                  row.open_until != null &&
                  Number.isFinite(row.open_until)
                    ? formatCountdownSeconds(row.open_until - nowUnix)
                    : null;
                const isResetting = resettingProviderIds.has(row.provider_id);
                return (
                  <div
                    key={`${row.cli_key}:${row.provider_id}`}
                    className="flex items-center justify-between gap-3 py-2 transition-colors hover:bg-state-hover/35"
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate text-xs font-medium text-foreground"
                        title={row.provider_name}
                      >
                        {row.provider_name || "未知"}
                      </div>
                    </div>
                    <div className="shrink-0 text-xs">
                      <span className={cn("font-medium", status.className)}>{status.label}</span>
                      {remaining != null ? (
                        <span className="ml-1.5 font-mono tabular-nums text-muted-foreground">
                          {remaining}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onResetProvider(row.provider_id);
                      }}
                      disabled={isResetting}
                    >
                      {isResetting ? "解除中..." : "解除熔断"}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Popover>
  );
}
