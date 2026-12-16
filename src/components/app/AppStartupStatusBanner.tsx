import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { retryAppStartupStatusSnapshot, useAppStartupStatus } from "../../app/startupStatusStore";
import { logToConsole } from "../../services/consoleLog";
import type { AppStartupStage } from "../../services/app/startupStatus";
import { Button } from "../../ui/Button";

function startupStageLabel(stage: AppStartupStage | null): string {
  switch (stage) {
    case "resetting_data":
      return "数据重置";
    case "initializing_db":
      return "数据库初始化";
    case "reading_settings":
      return "设置加载";
    case "starting_gateway":
      return "网关启动";
    default:
      return "应用启动";
  }
}

export function AppStartupStatusBanner() {
  const navigate = useNavigate();
  const status = useAppStartupStatus();
  const [retrying, setRetrying] = useState(false);

  if (!status || status.maintenanceMode || status.currentStage !== "failed") {
    return null;
  }

  const failedStageLabel = startupStageLabel(status.failedStage);
  const detail = status.errorMessage ?? `${failedStageLabel}失败`;

  async function handleRetry() {
    if (!status.canRetry || retrying) {
      return;
    }

    setRetrying(true);
    try {
      await retryAppStartupStatusSnapshot();
    } catch (error) {
      logToConsole("error", "重试启动任务失败", {
        error: String(error),
        failed_stage: status.failedStage,
      });
      toast("重试启动失败：请查看 Console 日志");
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div
      role="alert"
      className="shrink-0 border-b border-amber-500/25 border-l-2 border-l-amber-500 bg-amber-500/[0.06] px-5 py-2 text-[13px] text-amber-900 dark:text-amber-200"
    >
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="text-[13.5px] font-semibold">启动没有完成，当前功能处于降级状态</div>
          <div className="mt-0.5 break-words text-xs text-amber-800/90 dark:text-amber-300/90">
            {failedStageLabel}失败：{detail}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={handleRetry}
            disabled={!status.canRetry || retrying}
          >
            {retrying ? "重试中..." : "重试启动"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => navigate("/settings")}>
            打开设置
          </Button>
        </div>
      </div>
    </div>
  );
}
