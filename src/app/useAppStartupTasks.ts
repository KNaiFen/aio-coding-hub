import { useStartupTask } from "../hooks/useStartupTask";
import { startupSyncModelPricesOnce } from "../services/app/startup";

export function useAppStartupTasks() {
  useStartupTask(startupSyncModelPricesOnce, "startupSyncModelPricesOnce", "启动模型定价同步失败");
}
