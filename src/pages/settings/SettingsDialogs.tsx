import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { ModelPriceAliasesDialog } from "../../components/settings/ModelPriceAliasesDialog";
import { ModelPriceRulesDialog } from "../../components/settings/ModelPriceRulesDialog";

type DialogController = {
  open: boolean;
  setOpen: (open: boolean) => void;
};

type PendingDialogController = DialogController & {
  pending: boolean;
  confirm: () => Promise<void>;
};

type ConfigImportDialogController = PendingDialogController & {
  pendingFilePath: string | null;
};

export function SettingsDialogs({
  modelPriceAliases,
  modelPriceRules,
  clearRequestLogs,
  resetAll,
  configImport,
}: {
  modelPriceAliases: DialogController;
  modelPriceRules: DialogController;
  clearRequestLogs: PendingDialogController;
  resetAll: PendingDialogController;
  configImport: ConfigImportDialogController;
}) {
  return (
    <>
      <ModelPriceRulesDialog open={modelPriceRules.open} onOpenChange={modelPriceRules.setOpen} />
      <ModelPriceAliasesDialog
        open={modelPriceAliases.open}
        onOpenChange={modelPriceAliases.setOpen}
      />

      <Dialog
        open={clearRequestLogs.open}
        onOpenChange={(open) => {
          if (!open && clearRequestLogs.pending) return;
          clearRequestLogs.setOpen(open);
        }}
        title="确认清理请求日志"
        description="将清空 request_logs。此操作不可撤销。"
        className="max-w-lg"
      >
        <div className="space-y-4">
          <div className="text-sm text-secondary-foreground">
            说明：仅影响请求日志与明细，不会影响 Providers、Prompts、MCP 等配置。
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-subtle pt-3">
            <Button
              onClick={() => clearRequestLogs.setOpen(false)}
              variant="secondary"
              disabled={clearRequestLogs.pending}
            >
              取消
            </Button>
            <Button
              onClick={() => void clearRequestLogs.confirm()}
              variant="warning"
              disabled={clearRequestLogs.pending}
            >
              {clearRequestLogs.pending ? "清理中…" : "确认清理"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={resetAll.open}
        onOpenChange={(open) => {
          if (!open && resetAll.pending) return;
          resetAll.setOpen(open);
        }}
        title="确认清理全部信息"
        description="将登记数据重置并退出应用。下次启动会在任何服务运行前删除本地数据库与 settings.json，并以默认配置重新初始化。此操作不可撤销。"
        className="max-w-lg"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-400">
            注意：当前进程只登记重置并退出；实际清理会在下次启动时完成。
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-subtle pt-3">
            <Button
              onClick={() => resetAll.setOpen(false)}
              variant="secondary"
              disabled={resetAll.pending}
            >
              取消
            </Button>
            <Button
              onClick={() => void resetAll.confirm()}
              variant="danger"
              disabled={resetAll.pending}
            >
              {resetAll.pending ? "登记中…" : "登记重置并退出"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={configImport.open}
        onOpenChange={(open) => {
          if (!open && configImport.pending) return;
          configImport.setOpen(open);
        }}
        title="确认导入配置"
        className="max-w-lg"
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
            ⚠️ 导入文件中包含 API Key 等敏感信息，请确认文件来源可信。
          </div>
          <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-400">
            ⚠️ 导入将覆盖当前所有配置（供应商、工作区、提示词、MCP 服务器等），此操作不可撤销。
          </div>
          <div className="rounded-xl border border-line-subtle bg-surface-inset p-3 text-xs text-secondary-foreground">
            <div className="font-medium text-foreground">导入文件</div>
            <div className="mt-1.5 break-all font-mono text-xs text-foreground">
              {configImport.pendingFilePath ?? "未选择文件"}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-subtle pt-3">
            <Button
              onClick={() => configImport.setOpen(false)}
              variant="secondary"
              disabled={configImport.pending}
            >
              取消
            </Button>
            <Button
              onClick={() => void configImport.confirm()}
              variant="danger"
              disabled={configImport.pending || !configImport.pendingFilePath}
            >
              {configImport.pending ? "导入中…" : "确认导入"}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
