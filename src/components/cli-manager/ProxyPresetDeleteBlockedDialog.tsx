import type { ProxyPresetReferences } from "../../services/gateway/proxyPresets";
import { cliShortLabel } from "../../constants/clis";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";

export type ProxyPresetDeleteBlockedDialogProps = {
  open: boolean;
  presetName: string;
  references: ProxyPresetReferences | null;
  onClose: () => void;
};

function formatCliLabel(cliKey: string) {
  return cliShortLabel(cliKey);
}

export function ProxyPresetDeleteBlockedDialog({
  open,
  presetName,
  references,
  onClose,
}: ProxyPresetDeleteBlockedDialogProps) {
  const routingTargets = [
    references?.isDefaultUpstream ? "上游默认代理" : null,
    references?.isAppSelf ? "AIO 自身代理" : null,
  ].filter((item): item is string => Boolean(item));
  const providers = references?.providers ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      title={`无法删除「${presetName}」`}
      description="该预设正在被以下配置引用，请先切换为其他代理或直连后再删除。"
      className="max-w-lg"
    >
      <div className="space-y-4">
        {routingTargets.length > 0 ? (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted-foreground">默认路由</div>
            <ul className="divide-y divide-line-subtle border-y border-line-subtle text-[13px] text-foreground">
              {routingTargets.map((label) => (
                <li key={label} className="flex items-center justify-between gap-2 py-2">
                  <span>{label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">代理管理</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {providers.length > 0 ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>供应商</span>
              <span className="font-mono tabular-nums">{providers.length} 项</span>
            </div>
            <ul className="max-h-60 divide-y divide-line-subtle overflow-y-auto border-y border-line-subtle text-[13px] text-foreground scrollbar-overlay">
              {providers.map((provider) => (
                <li
                  key={provider.providerId}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 rounded border border-line bg-surface-inset px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {formatCliLabel(provider.cliKey)}
                    </span>
                    <span className="truncate">{provider.name}</span>
                  </div>
                  {provider.enabled ? null : (
                    <span className="shrink-0 text-xs text-muted-foreground">已停用</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex justify-end pt-1">
          <Button variant="primary" size="sm" onClick={onClose}>
            知道了
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
