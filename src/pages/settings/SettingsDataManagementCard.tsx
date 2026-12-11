import type { AppAboutInfo } from "../../services/app/appAbout";
import type { DbDiskUsage } from "../../services/app/dataManagement";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { SettingsRow } from "../../ui/SettingsRow";
import { formatBytes } from "../../utils/formatters";

type AvailableStatus = "checking" | "available" | "unavailable";

export function SettingsDataManagementCard({
  about,
  dbDiskUsageAvailable,
  dbDiskUsage,
  requestLogRetentionDays,
  refreshDbDiskUsage,
  openAppDataDir,
  onCompactDb,
  compactingDb,
  openClearRequestLogsDialog,
  openResetAllDialog,
  onExportConfig,
  onImportConfig,
  exportingConfig,
}: {
  about: AppAboutInfo | null;
  dbDiskUsageAvailable: AvailableStatus;
  dbDiskUsage: DbDiskUsage | null;
  requestLogRetentionDays: number | null;
  refreshDbDiskUsage: () => Promise<void>;
  openAppDataDir: () => Promise<void>;
  onCompactDb: () => Promise<void>;
  compactingDb: boolean;
  openClearRequestLogsDialog: () => void;
  openResetAllDialog: () => void;
  onExportConfig: () => Promise<void>;
  onImportConfig: () => void;
  exportingConfig: boolean;
}) {
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-2 border-b border-line-subtle pb-3">
        <div className="text-sm font-semibold text-foreground">数据管理</div>
        <Button
          onClick={() => void openAppDataDir()}
          variant="secondary"
          size="sm"
          disabled={!about}
        >
          打开数据/日志目录
        </Button>
      </div>
      <div className="divide-y divide-line-subtle">
        <SettingsRow label="数据磁盘占用">
          <span className="font-mono text-xs tabular-nums text-foreground">
            {dbDiskUsageAvailable === "checking"
              ? "加载中…"
              : dbDiskUsageAvailable === "unavailable"
                ? "—"
                : formatBytes(dbDiskUsage?.total_bytes ?? 0)}
          </span>
          <Button
            onClick={() => refreshDbDiskUsage().catch(() => {})}
            variant="secondary"
            size="sm"
            disabled={!about || dbDiskUsageAvailable === "checking"}
          >
            刷新
          </Button>
        </SettingsRow>
        <SettingsRow label="请求日志留存" subtitle="可在「系统设置 → 请求记录保留」中调整">
          <span className="font-mono text-xs tabular-nums text-foreground">
            {requestLogRetentionDays === null ? "—" : `${requestLogRetentionDays} 天`}
          </span>
        </SettingsRow>
        <SettingsRow label="SQLite 可回收空间" subtitle="手动压缩数据库后归还磁盘空间">
          <span className="font-mono text-xs tabular-nums text-foreground">
            {dbDiskUsageAvailable === "checking"
              ? "加载中…"
              : dbDiskUsageAvailable === "unavailable"
                ? "—"
                : formatBytes(dbDiskUsage?.reclaimable_bytes ?? 0)}
          </span>
        </SettingsRow>
        <SettingsRow label="压缩数据库" subtitle="回收已删除记录占用的磁盘空间，不删除数据">
          <Button
            onClick={() => void onCompactDb()}
            variant="secondary"
            size="sm"
            disabled={!about || compactingDb}
          >
            {compactingDb ? "压缩中…" : "压缩"}
          </Button>
        </SettingsRow>
        <SettingsRow label="清理请求日志">
          <span className="text-xs text-muted-foreground">不可撤销</span>
          <Button
            onClick={openClearRequestLogsDialog}
            variant="warning"
            size="sm"
            disabled={!about}
          >
            清理
          </Button>
        </SettingsRow>
        <SettingsRow label="清理全部信息">
          <span className="text-xs text-rose-600 dark:text-rose-400">不可撤销</span>
          <Button onClick={openResetAllDialog} variant="danger" size="sm" disabled={!about}>
            清理
          </Button>
        </SettingsRow>
        <div className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
          <div className="min-w-0 sm:flex-1 sm:pr-2">
            <div className="text-sm font-medium text-foreground">导出配置</div>
            <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              导出所有供应商、工作区、提示词、MCP 服务器等配置
            </div>
            <div className="mt-2 inline-flex max-w-full self-start items-center justify-start whitespace-nowrap rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-0.5 text-left text-[11px] text-amber-700 dark:text-amber-400">
              包含 API Key 等敏感信息，请妥善保管
            </div>
          </div>
          <div className="flex justify-end sm:flex-none sm:self-start">
            <Button
              onClick={() => void onExportConfig()}
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              disabled={!about || exportingConfig}
            >
              {exportingConfig ? "导出中…" : "导出配置"}
            </Button>
          </div>
        </div>
        <SettingsRow label="导入配置" subtitle="从导出文件恢复所有配置（将覆盖当前配置）">
          <Button onClick={onImportConfig} variant="warning" size="sm" disabled={!about}>
            导入配置
          </Button>
        </SettingsRow>
      </div>
    </Card>
  );
}
