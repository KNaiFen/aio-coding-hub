import { describe, expect, it } from "vitest";
import { tauriInvoke, tauriListen } from "../../../test/mocks/tauri";
import { clearTauriRuntime, setTauriRuntime } from "../../../test/utils/tauriRuntime";
import {
  iqActiveRunsSnapshot,
  iqArtifactsListAll,
  iqFingerprintBankStatusGet,
  iqFingerprintBankSync,
  iqGlobalSettingsSet,
  iqRunsListAll,
  iqTestCaseSetReference,
  iqTestCaptureSubmit,
  listenIqTestUpdated,
  listenIqVisualCaptureRequest,
  normalizeOptionalText,
  providerIqArtifactSetProtected,
  providerIqConfigSet,
  providerIqFingerprintRun,
  providerIqFingerprintRunsList,
  providerIqFingerprintRunSetProtected,
  providerIqRunNow,
  providerIqRunRetest,
  providerIqRunSetProtected,
  providerIqTimelinesGet,
  providerIqUsageSummaryGet,
  type ProviderIqConfigInput,
} from "../iqTest";

describe("IQ test IPC", () => {
  it.each([undefined, null, "", " \t\n "])("normalizes absent or blank text %j", (value) => {
    expect(normalizeOptionalText(value)).toBeNull();
  });

  it("forwards provider config with blank models and judge fields normalized", async () => {
    const input: ProviderIqConfigInput = {
      providerId: 42,
      enabled: true,
      normalIntervalMinutes: 60,
      abnormalIntervalMinutes: 5,
      testModel: "   ",
      fingerprintExpectedTarget: null,
      fingerprintMinConfidence: 85,
      suiteMode: "all",
      caseUuids: ["test-case"],
      roundRobinCursor: 0,
      judgeProviderUuid: " \n ",
      judgeModel: " \t ",
      quarantineEnabled: false,
      quarantineTriggerLevel: "fail_only",
      quarantineConsecutiveFailures: 1,
      quarantineMaxDurationMinutes: 0,
      dailyMaxRuns: 24,
      quietHoursStart: null,
      quietHoursEnd: null,
      reasoningEffort: null,
      clientSimulationMode: "standard",
    };
    const normalized = { ...input, testModel: null, judgeProviderUuid: null, judgeModel: null };
    const saved = { ...normalized, updatedAt: 10 };
    tauriInvoke.mockResolvedValueOnce(saved);

    await expect(providerIqConfigSet(input)).resolves.toEqual(saved);
    expect(tauriInvoke).toHaveBeenCalledWith("provider_iq_config_set", { input: normalized });
  });

  it("forwards manual IQ run overrides with normalized model and reasoning effort", async () => {
    const detail = { summary: { id: 1 }, caseResults: [], artifacts: [] };
    tauriInvoke.mockResolvedValueOnce(detail).mockResolvedValueOnce(detail);

    await expect(
      providerIqRunNow(7, ["builtin-model-fingerprint"], "  gpt-6.3-astra  ", "  high  ")
    ).resolves.toEqual(detail);
    expect(tauriInvoke).toHaveBeenNthCalledWith(1, "provider_iq_run_now", {
      providerId: 7,
      caseUuids: ["builtin-model-fingerprint"],
      modelOverride: "gpt-6.3-astra",
      reasoningEffortOverride: "high",
    });

    await expect(providerIqRunNow(7, null, "   ", "   ")).resolves.toEqual(detail);
    expect(tauriInvoke).toHaveBeenNthCalledWith(2, "provider_iq_run_now", {
      providerId: 7,
      caseUuids: null,
      modelOverride: null,
      reasoningEffortOverride: null,
    });
  });

  it("forwards reference artifact updates with trimmed optional html and role", async () => {
    const updatedCase = { caseUuid: "builtin-pelican-bicycle", referenceScore: 95 };
    const updatedLowCase = { caseUuid: "builtin-pelican-bicycle", lowReferenceScore: 30 };
    tauriInvoke.mockResolvedValueOnce(updatedCase).mockResolvedValueOnce(updatedLowCase);
    await expect(
      iqTestCaseSetReference("builtin-pelican-bicycle", "  <svg></svg>  ", 95)
    ).resolves.toEqual(updatedCase);
    expect(tauriInvoke).toHaveBeenNthCalledWith(1, "iq_test_case_set_reference", {
      caseUuid: "builtin-pelican-bicycle",
      referenceArtifactHtml: "<svg></svg>",
      referenceScore: 95,
      referenceRole: null,
    });

    await expect(
      iqTestCaseSetReference("builtin-pelican-bicycle", "  <svg>bad</svg>  ", 30, "low")
    ).resolves.toEqual(updatedLowCase);
    expect(tauriInvoke).toHaveBeenNthCalledWith(2, "iq_test_case_set_reference", {
      caseUuid: "builtin-pelican-bicycle",
      referenceArtifactHtml: "<svg>bad</svg>",
      referenceScore: 30,
      referenceRole: "low",
    });
  });

  it("applies the same normalization to global judge settings", async () => {
    const input = {
      defaultJudgeProviderUuid: " \t ",
      defaultJudgeModel: " model-v1 ",
      retentionDays: 30,
      maxArtifactsPerProvider: 25,
      fingerprintAutoSyncEnabled: false,
    };
    const normalized = { ...input, defaultJudgeProviderUuid: null, defaultJudgeModel: "model-v1" };
    const saved = { ...normalized, fingerprintLastSyncCheckAt: null, updatedAt: 20 };
    tauriInvoke.mockResolvedValueOnce(saved);

    await expect(iqGlobalSettingsSet(input)).resolves.toEqual(saved);
    expect(tauriInvoke).toHaveBeenCalledWith("iq_global_settings_set", { input: normalized });
  });

  it("uses generated argument names and preserves a false capture acknowledgement", async () => {
    const result = { ok: false, frames: [], reason: "视觉截帧超时", runtimeErrors: [] };
    tauriInvoke
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    await expect(providerIqTimelinesGet([7, 9], 36)).resolves.toEqual([]);
    await expect(iqTestCaptureSubmit("job-1", result)).resolves.toBe(false);
    await expect(
      iqRunsListAll({ cliKey: " codex ", providerId: 7, verdictFilter: " pass " })
    ).resolves.toEqual([]);
    await expect(iqArtifactsListAll()).resolves.toEqual([]);
    expect(tauriInvoke).toHaveBeenCalledWith("provider_iq_timelines_get", {
      providerIds: [7, 9],
      bucketCount: 36,
    });
    expect(tauriInvoke).toHaveBeenCalledWith("iq_test_capture_submit", { jobId: "job-1", result });
    expect(tauriInvoke).toHaveBeenCalledWith("iq_runs_list_all", {
      cliKey: "codex",
      providerId: 7,
      verdictFilter: "pass",
      limit: null,
    });
    expect(tauriInvoke).toHaveBeenCalledWith("iq_artifacts_list_all", {
      cliKey: null,
      providerId: null,
      limit: null,
    });
  });

  it("allows subscribing and unsubscribing outside the desktop runtime", async () => {
    (await listenIqVisualCaptureRequest(() => {}))();
    (await listenIqTestUpdated(() => {}))();
    expect(tauriListen).not.toHaveBeenCalled();
  });

  it("reads active runs through IPC and returns an empty list outside desktop runtime", async () => {
    await expect(iqActiveRunsSnapshot()).resolves.toEqual([]);
    expect(tauriInvoke).not.toHaveBeenCalled();

    setTauriRuntime();
    try {
      tauriInvoke.mockResolvedValueOnce([]);
      await expect(iqActiveRunsSnapshot()).resolves.toEqual([]);
      expect(tauriInvoke).toHaveBeenCalledWith("iq_active_runs_snapshot");
    } finally {
      clearTauriRuntime();
    }
  });

  it("forwards IQ batch 2 operations with normalized arguments and preserves false acknowledgements", async () => {
    setTauriRuntime();
    try {
      const bank = { ready: true, modelCount: 3, builtAt: "2026-01-01", sha256: "hash", models: [] };
      const usage = { todayFingerprintRuns: 1, todayFingerprintTokens: 25 };
      const run = { id: 12, providerId: 7, decision: "partial" };
      const retest = { summary: { id: 13, providerId: 7 } };
      tauriInvoke
        .mockResolvedValueOnce(retest)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(usage)
        .mockResolvedValueOnce(bank)
        .mockResolvedValueOnce(bank)
        .mockResolvedValueOnce(run)
        .mockResolvedValueOnce(run)
        .mockResolvedValueOnce([run])
        .mockResolvedValueOnce(true);

      await expect(providerIqRunRetest(3)).resolves.toEqual(retest);
      await expect(providerIqRunSetProtected(3, true)).resolves.toBe(true);
      await expect(providerIqArtifactSetProtected(4, false)).resolves.toBe(false);
      await expect(providerIqUsageSummaryGet(7)).resolves.toEqual(usage);
      await expect(iqFingerprintBankStatusGet()).resolves.toEqual(bank);
      await expect(iqFingerprintBankSync(true)).resolves.toEqual(bank);
      await expect(
        providerIqFingerprintRun({ providerId: 7, modelOverride: "  " })
      ).resolves.toEqual(run);
      await expect(
        providerIqFingerprintRun({
          providerId: 7,
          modelOverride: " gpt-6.3-astra ",
          concurrencyOverride: 2,
          reasoningEffortOverride: "  high  ",
        })
      ).resolves.toEqual(run);
      await expect(providerIqFingerprintRunsList(7)).resolves.toEqual([run]);
      await expect(providerIqFingerprintRunSetProtected(12, true)).resolves.toBe(true);

      expect(tauriInvoke.mock.calls).toEqual([
        ["provider_iq_run_retest", { runId: 3 }],
        ["provider_iq_run_set_protected", { runId: 3, protected: true }],
        ["provider_iq_artifact_set_protected", { artifactId: 4, protected: false }],
        ["provider_iq_usage_summary_get", { providerId: 7 }],
        ["iq_fingerprint_bank_status_get"],
        ["iq_fingerprint_bank_sync", { force: true }],
        ["provider_iq_fingerprint_run", { input: { providerId: 7, modelOverride: null } }],
        [
          "provider_iq_fingerprint_run",
          {
            input: {
              providerId: 7,
              modelOverride: "gpt-6.3-astra",
              concurrencyOverride: 2,
              reasoningEffortOverride: "high",
            },
          },
        ],
        ["provider_iq_fingerprint_runs_list", { providerId: 7, limit: null }],
        ["provider_iq_fingerprint_run_set_protected", { runId: 12, protected: true }],
      ]);
    } finally {
      clearTauriRuntime();
    }
  });

  it("returns no read data and rejects mutations outside the desktop runtime", async () => {
    await expect(providerIqUsageSummaryGet(7)).resolves.toBeNull();
    await expect(iqFingerprintBankStatusGet()).resolves.toBeNull();
    await expect(providerIqFingerprintRunsList(7)).resolves.toBeNull();
    await expect(iqFingerprintBankSync()).rejects.toThrow("需要在桌面应用中执行");
    await expect(providerIqFingerprintRun({ providerId: 7, modelOverride: null })).rejects.toThrow(
      "需要在桌面应用中执行"
    );
    expect(tauriInvoke).not.toHaveBeenCalled();
  });
});
