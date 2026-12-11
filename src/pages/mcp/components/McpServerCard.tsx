import { memo } from "react";
import { Command, Edit2, Globe, Link, Terminal, Trash2 } from "lucide-react";
import type { McpServerSummary } from "../../../services/workspace/mcp";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { Switch } from "../../../ui/Switch";

export type McpServerCardProps = {
  server: McpServerSummary;
  toggling: boolean;
  onToggleEnabled: (server: McpServerSummary) => void;
  onEdit: (server: McpServerSummary) => void;
  onDelete: (server: McpServerSummary) => void;
};

function describeServer(server: Pick<McpServerSummary, "transport" | "command" | "url">) {
  if (server.transport === "http") return server.url || "（未填写 url）";
  return server.command || "（未填写 command）";
}

export const McpServerCard = memo(function McpServerCard({
  server,
  toggling,
  onToggleEnabled,
  onEdit,
  onDelete,
}: McpServerCardProps) {
  const serverDescription = describeServer(server);

  return (
    <Card padding="sm" className="transition-colors hover:border-line">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-inset text-muted-foreground">
            {server.transport === "http" ? (
              <Globe className="h-4 w-4" />
            ) : (
              <Terminal className="h-4 w-4" />
            )}
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <div className="truncate text-[13.5px] font-semibold text-foreground leading-tight">
                {server.name}
              </div>
              <span className="inline-flex items-center rounded-md border border-line-subtle bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {server.transport}
              </span>
            </div>

            <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
              <div
                className="flex items-center gap-1.5 truncate max-w-[240px] sm:max-w-md"
                title={serverDescription}
              >
                {server.transport === "http" ? (
                  <Link className="h-3 w-3 shrink-0" />
                ) : (
                  <Command className="h-3 w-3 shrink-0" />
                )}
                <span className="truncate">{serverDescription}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 sm:justify-end">
          <div className="flex items-center gap-2">
            <Switch
              checked={server.enabled}
              disabled={toggling}
              onCheckedChange={() => onToggleEnabled(server)}
              className="scale-90"
            />
            <span
              className={
                server.enabled
                  ? "inline-flex items-center rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                  : "inline-flex items-center rounded-md border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
              }
            >
              {server.enabled ? "已启用" : "未启用"}
            </span>
          </div>

          <div className="h-5 w-px bg-line-subtle" />

          <div className="flex items-center gap-1">
            <Button
              onClick={() => onEdit(server)}
              size="icon"
              variant="ghost"
              className="h-7 w-7 p-0 text-muted-foreground hover:bg-state-hover hover:text-foreground"
              title="编辑"
            >
              <Edit2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              onClick={() => onDelete(server)}
              size="icon"
              variant="ghost"
              className="h-7 w-7 p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              title="删除"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
});
