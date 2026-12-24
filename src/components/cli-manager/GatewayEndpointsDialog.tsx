import { Copy } from "lucide-react";
import { toast } from "sonner";
import { useGatewayMeta } from "../../hooks/useGatewayMeta";
import { normalizeCliPriorityOrder } from "../../services/cli/cliPriorityOrder";
import { copyText } from "../../services/clipboard";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { cn } from "../../utils/cn";

export type GatewayEndpointsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cliPriorityOrder?: readonly string[] | null;
};

export function GatewayEndpointsDialog({
  open,
  onOpenChange,
  cliPriorityOrder,
}: GatewayEndpointsDialogProps) {
  const { gateway, gatewayAvailable } = useGatewayMeta();
  const baseUrl = gateway?.running ? gateway.base_url?.replace(/\/+$/, "") : null;
  const channels = normalizeCliPriorityOrder(cliPriorityOrder);

  const description = !baseUrl
    ? gatewayAvailable === "checking"
      ? "正在检查网关状态…"
      : gatewayAvailable === "unavailable"
        ? "网关状态不可用，暂无法查看接入地址"
        : gateway?.running
          ? "网关暂未提供接入地址"
          : "网关未运行，启动后可查看并复制接入地址"
    : "各 CLI 客户端与 OpenAI 兼容协议的本地代理入口。";

  return (
    <Dialog
      open={open}
      title="本地接入端点"
      description={description}
      onOpenChange={onOpenChange}
      className="max-w-lg"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">网关运行状态</span>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 font-mono font-medium tabular-nums",
              gateway?.running
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-muted-foreground"
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                gateway?.running ? "bg-emerald-500" : "bg-line-strong"
              )}
            />
            {gateway?.running
              ? `运行中${gateway.port != null ? ` · :${gateway.port}` : ""}`
              : gatewayAvailable === "checking"
                ? "检查中"
                : "未运行"}
          </span>
        </div>

        <ul aria-label="网关接入地址" className="divide-y divide-line-subtle border-t border-line-subtle">
          {[...channels, "v1"].map((channel) => {
            const path = `/${channel}`;
            const address = baseUrl ? `${baseUrl}${path}` : null;
            return (
              <li
                key={channel}
                className="flex items-center justify-between gap-3 py-2.5 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <code className="break-all font-mono text-xs text-foreground">
                    {address ?? path}
                  </code>
                  {channel === "v1" ? (
                    <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                      OpenAI 兼容入口（固定路由至 Codex）
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!address}
                  aria-label={`复制 ${path} 接入地址`}
                  className="h-7 shrink-0 whitespace-nowrap px-2.5 text-xs"
                  onClick={() => {
                    if (!address) return;
                    void copyText(address).then(
                      () => toast("接入地址已复制"),
                      () => toast("复制接入地址失败")
                    );
                  }}
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  复制
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}
