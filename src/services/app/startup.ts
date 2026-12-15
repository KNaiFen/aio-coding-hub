import { logToConsole } from "../consoleLog";
import { modelPricesSyncBasellm, setLastModelPricesSync } from "../usage/modelPrices";

let modelPricesSyncPromise: Promise<void> | null = null;

export function startupSyncModelPricesOnce(): Promise<void> {
  if (modelPricesSyncPromise) return modelPricesSyncPromise;

  modelPricesSyncPromise = (async () => {
    try {
      const report = await modelPricesSyncBasellm(false);
      setLastModelPricesSync(report);
      logToConsole("info", "启动同步：模型定价同步完成", {
        status: report.status,
        inserted: report.inserted,
        updated: report.updated,
        skipped: report.skipped,
        total: report.total,
      });
    } catch (err) {
      logToConsole("error", "启动同步：模型定价同步失败", { error: String(err) });
    }
  })();

  return modelPricesSyncPromise;
}
