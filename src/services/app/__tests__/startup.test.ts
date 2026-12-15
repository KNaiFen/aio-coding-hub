import { beforeEach, describe, expect, it, vi } from "vitest";
import { logToConsole } from "../../consoleLog";
import {
  modelPricesSyncBasellm,
  setLastModelPricesSync,
  type ModelPricesSyncReport,
} from "../../usage/modelPrices";

vi.mock("../../consoleLog", () => ({ logToConsole: vi.fn() }));
vi.mock("../../usage/modelPrices", async () => {
  const actual =
    await vi.importActual<typeof import("../../usage/modelPrices")>("../../usage/modelPrices");
  return { ...actual, modelPricesSyncBasellm: vi.fn(), setLastModelPricesSync: vi.fn() };
});

async function importFreshStartup() {
  vi.resetModules();
  return await import("../startup");
}

function makeModelPricesSyncReport(
  overrides: Partial<ModelPricesSyncReport> = {}
): ModelPricesSyncReport {
  return {
    status: "updated",
    inserted: 1,
    updated: 0,
    skipped: 0,
    total: 1,
    ...overrides,
  };
}

describe("services/app/startup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("startupSyncModelPricesOnce always calls modelPricesSyncBasellm", async () => {
    const { startupSyncModelPricesOnce } = await importFreshStartup();

    const report = makeModelPricesSyncReport({
      inserted: 1,
      updated: 2,
      skipped: 3,
      total: 6,
    });

    vi.mocked(modelPricesSyncBasellm).mockResolvedValueOnce(report);

    await startupSyncModelPricesOnce();
    expect(modelPricesSyncBasellm).toHaveBeenCalledWith(false);
    expect(setLastModelPricesSync).toHaveBeenCalledWith(report);
    expect(logToConsole).toHaveBeenCalledWith(
      "info",
      "启动同步：模型定价同步完成",
      expect.objectContaining({ status: "updated", inserted: 1, updated: 2, skipped: 3, total: 6 })
    );
  });

  it("startupSyncModelPricesOnce only runs once per session", async () => {
    const m = await importFreshStartup();
    vi.mocked(modelPricesSyncBasellm).mockResolvedValueOnce(
      makeModelPricesSyncReport({
        inserted: 0,
        updated: 0,
        skipped: 0,
        total: 0,
      })
    );

    const firstRun = m.startupSyncModelPricesOnce();
    const dedupedRun = m.startupSyncModelPricesOnce();
    expect(dedupedRun).toBe(firstRun);

    await firstRun;
    expect(modelPricesSyncBasellm).toHaveBeenCalledTimes(1);

    await m.startupSyncModelPricesOnce();
    expect(modelPricesSyncBasellm).toHaveBeenCalledTimes(1);
  });

  it("startupSyncModelPricesOnce logs errors when sync throws", async () => {
    const m = await importFreshStartup();
    vi.mocked(modelPricesSyncBasellm).mockRejectedValueOnce(new Error("boom"));
    await m.startupSyncModelPricesOnce();
    expect(setLastModelPricesSync).not.toHaveBeenCalled();
    expect(logToConsole).toHaveBeenCalledWith("error", "启动同步：模型定价同步失败", {
      error: "Error: boom",
    });
  });
});
