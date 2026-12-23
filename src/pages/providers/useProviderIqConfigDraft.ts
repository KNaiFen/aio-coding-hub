import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { IQ_TEST_LIMITS } from "../../constants/iqTest";
import {
  useProviderIqConfigQuery,
  useProviderIqConfigSetMutation,
} from "../../query/iqTest";
import { logToConsole } from "../../services/consoleLog";
import type {
  IqQuarantineTriggerLevel,
  IqSuiteMode,
  IqClientSimulationMode,
  ProviderIqConfig,
  ProviderIqConfigInput,
} from "../../services/providers/iqTest";
import type { ProviderSummary } from "../../services/providers/providers";
import { formatUnknownError } from "../../utils/errors";

export type IqJudgeModeChoice = "inherit" | "custom";

export type ProviderIqConfigDraft = {
  enabled: boolean;
  normalIntervalMinutes: string;
  abnormalIntervalMinutes: string;
  testModel: string;
  suiteMode: IqSuiteMode;
  caseUuids: string[];
  judgeMode: IqJudgeModeChoice;
  judgeProviderUuid: string;
  judgeModel: string;
  quarantineEnabled: boolean;
  quarantineTriggerLevel: IqQuarantineTriggerLevel;
  quarantineConsecutiveFailures: string;
  quarantineMaxDurationMinutes: string;
  dailyMaxRuns: string;
  quietHoursStart: string;
  quietHoursEnd: string;
  reasoningEffort: string;
  clientSimulationMode: IqClientSimulationMode;
};

const MAX_SELECTED_CASES = 100;
const QUIET_HOURS_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const REASONING_EFFORT_SET = new Set<string>(IQ_TEST_LIMITS.reasoningEfforts);

const DEFAULT_NUMERIC_BASELINE = {
  normalIntervalMinutes: 60,
  abnormalIntervalMinutes: 10,
  quarantineConsecutiveFailures: 1,
  quarantineMaxDurationMinutes: 0,
  dailyMaxRuns: 24,
  quietHoursStart: null as string | null,
  quietHoursEnd: null as string | null,
  reasoningEffort: null as string | null,
};

function toDraft(config: ProviderIqConfig): ProviderIqConfigDraft {
  const judgeUuid = config.judgeProviderUuid?.trim() ?? "";
  return {
    enabled: config.enabled,
    normalIntervalMinutes: String(config.normalIntervalMinutes),
    abnormalIntervalMinutes: String(config.abnormalIntervalMinutes),
    testModel: config.testModel ?? "",
    suiteMode: config.suiteMode,
    caseUuids: [...config.caseUuids],
    judgeMode: judgeUuid ? "custom" : "inherit",
    judgeProviderUuid: judgeUuid,
    judgeModel: config.judgeModel ?? "",
    quarantineEnabled: config.quarantineEnabled,
    quarantineTriggerLevel: config.quarantineTriggerLevel,
    quarantineConsecutiveFailures: String(config.quarantineConsecutiveFailures),
    quarantineMaxDurationMinutes: String(config.quarantineMaxDurationMinutes),
    dailyMaxRuns: String(config.dailyMaxRuns),
    quietHoursStart: config.quietHoursStart ?? "",
    quietHoursEnd: config.quietHoursEnd ?? "",
    reasoningEffort: config.reasoningEffort ?? "",
    clientSimulationMode: config.clientSimulationMode,
  };
}

function draftSignature(draft: ProviderIqConfigDraft): string {
  return JSON.stringify({
    ...draft,
    testModel: draft.testModel.trim(),
    judgeProviderUuid: draft.judgeMode === "custom" ? draft.judgeProviderUuid.trim() : "",
    judgeModel: draft.judgeMode === "custom" ? draft.judgeModel.trim() : "",
    dailyMaxRuns: draft.dailyMaxRuns.trim(),
    quietHoursStart: draft.quietHoursStart.trim(),
    quietHoursEnd: draft.quietHoursEnd.trim(),
    reasoningEffort: draft.reasoningEffort.trim(),
  });
}

function parseIntegerInRange(
  raw: string,
  { min, max }: { min: number; max: number },
  fallback: number | null
): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function validateQuietHoursPair(
  rawStart: string,
  rawEnd: string
):
  | { ok: true; start: string | null; end: string | null }
  | { ok: false; message: string } {
  const start = rawStart.trim();
  const end = rawEnd.trim();
  if (!start && !end) {
    return { ok: true, start: null, end: null };
  }
  if (!start || !end) {
    return {
      ok: false,
      message: "夜间静音时段需同时填写开始与结束时间，或全部留空",
    };
  }
  if (!QUIET_HOURS_RE.test(start) || !QUIET_HOURS_RE.test(end)) {
    return {
      ok: false,
      message: "夜间静音时段格式须为 24 小时制 HH:MM（如 23:00）",
    };
  }
  return { ok: true, start, end };
}

export function validateProviderIqConfigDraft(
  providerId: number,
  draft: ProviderIqConfigDraft,
  roundRobinCursor: number,
  numericBaseline = DEFAULT_NUMERIC_BASELINE
):
  | { ok: true; input: ProviderIqConfigInput }
  | { ok: false; message: string } {
  const normalInterval = parseIntegerInRange(
    draft.normalIntervalMinutes,
    IQ_TEST_LIMITS.normalIntervalMinutes,
    draft.enabled ? null : numericBaseline.normalIntervalMinutes
  );
  if (normalInterval == null) {
    return {
      ok: false,
      message: `智商测试正常间隔必须为 ${IQ_TEST_LIMITS.normalIntervalMinutes.min}-${IQ_TEST_LIMITS.normalIntervalMinutes.max} 分钟`,
    };
  }

  const abnormalInterval = parseIntegerInRange(
    draft.abnormalIntervalMinutes,
    IQ_TEST_LIMITS.abnormalIntervalMinutes,
    draft.enabled ? null : numericBaseline.abnormalIntervalMinutes
  );
  if (abnormalInterval == null) {
    return {
      ok: false,
      message: `智商测试异常复测间隔必须为 ${IQ_TEST_LIMITS.abnormalIntervalMinutes.min}-${IQ_TEST_LIMITS.abnormalIntervalMinutes.max} 分钟`,
    };
  }

  const dailyMaxRuns = parseIntegerInRange(
    draft.dailyMaxRuns,
    IQ_TEST_LIMITS.dailyMaxRuns,
    draft.enabled ? null : numericBaseline.dailyMaxRuns
  );
  if (dailyMaxRuns == null) {
    return {
      ok: false,
      message: `每日自动上限必须为 ${IQ_TEST_LIMITS.dailyMaxRuns.min}-${IQ_TEST_LIMITS.dailyMaxRuns.max} 次（0 表示不限）`,
    };
  }

  const quietHoursResult = validateQuietHoursPair(draft.quietHoursStart, draft.quietHoursEnd);
  let quietHoursStart: string | null;
  let quietHoursEnd: string | null;
  if (quietHoursResult.ok) {
    quietHoursStart = quietHoursResult.start;
    quietHoursEnd = quietHoursResult.end;
  } else if (!draft.enabled) {
    quietHoursStart = numericBaseline.quietHoursStart;
    quietHoursEnd = numericBaseline.quietHoursEnd;
  } else {
    return { ok: false, message: quietHoursResult.message };
  }

  const rawReasoningEffort = draft.reasoningEffort.trim();
  let reasoningEffort: string | null;
  if (!rawReasoningEffort) {
    reasoningEffort = null;
  } else if (REASONING_EFFORT_SET.has(rawReasoningEffort)) {
    reasoningEffort = rawReasoningEffort;
  } else if (!draft.enabled) {
    reasoningEffort = numericBaseline.reasoningEffort;
  } else {
    return { ok: false, message: "思考档位无效" };
  }

  const uniqueCaseUuids = Array.from(new Set(draft.caseUuids));
  if (draft.enabled && uniqueCaseUuids.length === 0) {
    return { ok: false, message: "启用定时智商测试时至少选择 1 道测试题" };
  }
  if (uniqueCaseUuids.length > MAX_SELECTED_CASES) {
    return { ok: false, message: `最多选择 ${MAX_SELECTED_CASES} 道智商测试题` };
  }

  if (draft.enabled && draft.judgeMode === "custom" && !draft.judgeProviderUuid.trim()) {
    return { ok: false, message: "请选择裁判供应商，或切换回继承全局默认" };
  }

  const quarantineActive = draft.enabled && draft.quarantineEnabled;
  const consecutiveFailures = parseIntegerInRange(
    draft.quarantineConsecutiveFailures,
    IQ_TEST_LIMITS.quarantineConsecutiveFailures,
    quarantineActive ? null : numericBaseline.quarantineConsecutiveFailures
  );
  if (consecutiveFailures == null) {
    return {
      ok: false,
      message: `连续异常次数必须为 ${IQ_TEST_LIMITS.quarantineConsecutiveFailures.min}-${IQ_TEST_LIMITS.quarantineConsecutiveFailures.max} 次`,
    };
  }

  const maxDurationMinutes = parseIntegerInRange(
    draft.quarantineMaxDurationMinutes,
    IQ_TEST_LIMITS.quarantineMaxDurationMinutes,
    quarantineActive ? null : numericBaseline.quarantineMaxDurationMinutes
  );
  if (maxDurationMinutes == null) {
    return {
      ok: false,
      message: `最长兜底时长必须为 ${IQ_TEST_LIMITS.quarantineMaxDurationMinutes.min}-${IQ_TEST_LIMITS.quarantineMaxDurationMinutes.max} 分钟`,
    };
  }

  const judgeProviderUuid =
    draft.judgeMode === "custom" ? draft.judgeProviderUuid.trim() || null : null;
  const judgeModel =
    draft.judgeMode === "custom" ? draft.judgeModel.trim() || null : null;

  return {
    ok: true,
    input: {
      providerId,
      enabled: draft.enabled,
      normalIntervalMinutes: normalInterval,
      abnormalIntervalMinutes: abnormalInterval,
      testModel: draft.testModel.trim() || null,
      suiteMode: draft.suiteMode,
      caseUuids: uniqueCaseUuids,
      roundRobinCursor: Math.max(0, roundRobinCursor),
      judgeProviderUuid,
      judgeModel,
      quarantineEnabled: draft.quarantineEnabled,
      quarantineTriggerLevel: draft.quarantineTriggerLevel,
      quarantineConsecutiveFailures: consecutiveFailures,
      quarantineMaxDurationMinutes: maxDurationMinutes,
      dailyMaxRuns,
      quietHoursStart,
      quietHoursEnd,
      reasoningEffort,
      clientSimulationMode: draft.clientSimulationMode,
    },
  };
}

export function useProviderIqConfigDraft(params: {
  open: boolean;
  mode: "create" | "edit";
  providerId: number | null;
}) {
  const { open, mode, providerId } = params;
  const isEdit = open && mode === "edit" && providerId != null;
  const resetKey = isEdit ? `edit:${providerId}` : "inactive";

  const configQuery = useProviderIqConfigQuery(isEdit ? providerId : null, {
    enabled: isEdit,
  });
  const saveMutation = useProviderIqConfigSetMutation();

  const [draft, setDraftState] = useState<ProviderIqConfigDraft | null>(null);
  const [baseline, setBaseline] = useState<{ signature: string; config: ProviderIqConfig } | null>(
    null
  );
  const roundRobinCursor = baseline?.config.roundRobinCursor ?? 0;
  const numericBaseline = baseline?.config ?? DEFAULT_NUMERIC_BASELINE;
  const scopeKeyRef = useRef<string>("inactive");
  const updatedAtRef = useRef<number | null>(null);

  const dirty = useMemo(() => {
    if (!isEdit || !draft || baseline == null) return false;
    return draftSignature(draft) !== baseline.signature;
  }, [baseline, draft, isEdit]);

  useEffect(() => {
    if (scopeKeyRef.current !== resetKey) {
      scopeKeyRef.current = resetKey;
      updatedAtRef.current = null;
      setDraftState(null);
      setBaseline(null);
    }
  }, [resetKey]);

  useEffect(() => {
    if (!isEdit || !configQuery.data) return;
    if (configQuery.data.providerId !== providerId) return;

    const nextUpdatedAt = configQuery.data.updatedAt;
    const prevUpdatedAt = updatedAtRef.current;
    if (prevUpdatedAt !== null && (dirty || nextUpdatedAt <= prevUpdatedAt)) return;

    const nextDraft = toDraft(configQuery.data);
    setDraftState(nextDraft);
    setBaseline({ signature: draftSignature(nextDraft), config: configQuery.data });
    updatedAtRef.current = nextUpdatedAt;
  }, [configQuery.data, dirty, isEdit, providerId]);

  const updateDraft = useCallback(
    (updater: (prev: ProviderIqConfigDraft) => ProviderIqConfigDraft) => {
      setDraftState((prev) => (prev ? updater(prev) : prev));
    },
    []
  );

  const blockingError = useMemo(() => {
    if (!isEdit || !draft || providerId == null) return null;
    if (!dirty && !draft.enabled) return null;
    const result = validateProviderIqConfigDraft(
      providerId,
      draft,
      roundRobinCursor,
      numericBaseline
    );
    return result.ok ? null : result.message;
  }, [dirty, draft, isEdit, numericBaseline, providerId, roundRobinCursor]);

  const persist = useCallback(
    async (savedProvider: ProviderSummary): Promise<boolean> => {
      if (mode !== "edit" || !dirty || !draft) return true;
      const result = validateProviderIqConfigDraft(
        savedProvider.id,
        draft,
        roundRobinCursor,
        numericBaseline
      );
      if (!result.ok) {
        toast(result.message);
        return false;
      }

      try {
        const saved = await saveMutation.mutateAsync(result.input);
        const nextDraft = toDraft(saved);
        setDraftState(nextDraft);
        setBaseline({ signature: draftSignature(nextDraft), config: saved });
        updatedAtRef.current = saved.updatedAt;
        return true;
      } catch (error) {
        const message = formatUnknownError(error);
        logToConsole("error", "保存供应商智商测试配置失败", {
          provider_id: savedProvider.id,
          error: message,
        });
        toast(`供应商已保存，但智商测试配置保存失败：${message}`);
        return false;
      }
    },
    [dirty, draft, mode, numericBaseline, roundRobinCursor, saveMutation]
  );

  const refetch = useCallback(() => {
    if (!isEdit || providerId == null) return Promise.resolve();
    return configQuery.refetch();
  }, [configQuery, isEdit, providerId]);

  return {
    draft,
    dirty,
    isSaving: saveMutation.isPending,
    isLoading: isEdit && configQuery.isLoading,
    isFetching: isEdit && configQuery.isFetching,
    error: isEdit ? configQuery.error : null,
    isEnabled: isEdit ? (draft?.enabled ?? configQuery.data?.enabled ?? false) : false,
    blockingError,
    updateDraft,
    persist,
    refetch,
  };
}

export type UseProviderIqConfigDraftReturn = ReturnType<typeof useProviderIqConfigDraft>;
