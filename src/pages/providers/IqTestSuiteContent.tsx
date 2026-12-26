import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQueries } from "@tanstack/react-query";
import { Copy, EyeOff, Lock, Plus, RefreshCw, RotateCcw, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { CLI_KEYS, cliShortLabel } from "../../constants/clis";
import {
  IQ_CASE_KIND_LABELS,
  IQ_EVAL_MODE_LABELS,
  IQ_TEST_LIMITS,
} from "../../constants/iqTest";
import {
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useIqGlobalSettingsSetMutation,
  useIqTestCaseDeleteMutation,
  useIqTestCaseUpsertMutation,
  useIqTestCasesQuery,
} from "../../query/iqTest";
import { providersKeys } from "../../query/keys";
import type { IqCaseKind, IqEvalMode, IqTestCase } from "../../services/providers/iqTest";
import { providersList } from "../../services/providers/providers";
import { ProviderModelCombobox } from "../../components/providers/ProviderModelCombobox";
import { Button } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Dialog } from "../../ui/Dialog";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { Textarea } from "../../ui/Textarea";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import { formatUnixSeconds } from "../../utils/formatters";
import { GlobalFingerprintBankTab } from "../iq-tests/GlobalFingerprintBankTab";
import {
  buildEvalConfigJson,
  createEmptyEvalConfigDraft,
  parseEvalConfigDraft,
  validateEvalConfigDraft,
  type EvalConfigDraft,
} from "./iqEvalConfig";

const MAX_REFERENCE_HTML_BYTES = 128 * 1024;

type GlobalDraft = {
  defaultJudgeProviderUuid: string;
  defaultJudgeModel: string;
  retentionDays: string;
  maxArtifactsPerProvider: string;
  fingerprintAutoSyncEnabled: boolean;
  fingerprintConcurrency: string;
};

type CaseDraft = {
  caseUuid: string | null;
  name: string;
  description: string;
  caseKind: IqCaseKind;
  prompt: string;
  evalMode: IqEvalMode;
  evalConfig: EvalConfigDraft;
  maxTokens: string;
  timeoutSecs: string;
  temperature: string;
  enabled: boolean;
  sortOrder: number;
  referenceArtifactHtml: string;
  referenceScore: string;
  lowReferenceArtifactHtml: string;
  lowReferenceScore: string;
  captureFrameCount: number;
};

function createNewCaseDraft(sortOrder: number): CaseDraft {
  return {
    caseUuid: null,
    name: "",
    description: "",
    caseKind: "text",
    prompt: "",
    evalMode: "exact",
    evalConfig: createEmptyEvalConfigDraft(),
    maxTokens: "1024",
    timeoutSecs: "90",
    temperature: "",
    enabled: true,
    sortOrder,
    referenceArtifactHtml: "",
    referenceScore: "95",
    lowReferenceArtifactHtml: "",
    lowReferenceScore: "30",
    captureFrameCount: 6,
  };
}

function caseToDraft(item: IqTestCase): { draft: CaseDraft; parseError: string | null } {
  const parsed = parseEvalConfigDraft(item.evalConfigJson);
  return {
    draft: {
      caseUuid: item.caseUuid,
      name: item.name,
      description: item.description,
      caseKind: item.caseKind,
      prompt: item.prompt,
      evalMode: item.evalMode,
      evalConfig: parsed.draft,
      maxTokens: String(item.maxTokens),
      timeoutSecs: String(item.timeoutSecs),
      temperature: item.temperature != null ? String(item.temperature) : "",
      enabled: item.enabled,
      sortOrder: item.sortOrder,
      referenceArtifactHtml: item.referenceArtifactHtml ?? "",
      referenceScore: item.referenceScore != null ? String(item.referenceScore) : "",
      lowReferenceArtifactHtml: item.lowReferenceArtifactHtml ?? "",
      lowReferenceScore: item.lowReferenceScore != null ? String(item.lowReferenceScore) : "",
      captureFrameCount: item.captureFrameCount ?? 6,
    },
    parseError: parsed.parseError,
  };
}

function parseIntInRange(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > max) return null;
  return value;
}

function parseMaxTokens(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) return null;
  if (value === IQ_TEST_LIMITS.maxTokensUnlimited) return value;
  if (value >= IQ_TEST_LIMITS.maxTokens.min && value <= IQ_TEST_LIMITS.maxTokens.max) {
    return value;
  }
  return null;
}

function globalSignature(draft: GlobalDraft): string {
  return JSON.stringify({
    defaultJudgeProviderUuid: draft.defaultJudgeProviderUuid.trim(),
    defaultJudgeModel: draft.defaultJudgeModel.trim(),
    retentionDays: draft.retentionDays.trim(),
    maxArtifactsPerProvider: draft.maxArtifactsPerProvider.trim(),
    fingerprintAutoSyncEnabled: draft.fingerprintAutoSyncEnabled,
    fingerprintConcurrency: draft.fingerprintConcurrency.trim(),
  });
}

function validateVisualReferenceFields(draft: CaseDraft): string | null {
  if (draft.caseKind !== "visual_html") return null;
  const html = draft.referenceArtifactHtml.trim();
  if (html && new TextEncoder().encode(html).length > MAX_REFERENCE_HTML_BYTES) {
    return "高分视觉参考答案不能超过 128 KiB";
  }
  const rawScore = draft.referenceScore.trim();
  if (rawScore) {
    const score = parseIntInRange(
      rawScore,
      IQ_TEST_LIMITS.referenceScore.min,
      IQ_TEST_LIMITS.referenceScore.max
    );
    if (score == null) {
      return `高分参考标杆分必须为 ${IQ_TEST_LIMITS.referenceScore.min}–${IQ_TEST_LIMITS.referenceScore.max} 的整数`;
    }
  }
  const lowHtml = draft.lowReferenceArtifactHtml.trim();
  if (lowHtml && new TextEncoder().encode(lowHtml).length > MAX_REFERENCE_HTML_BYTES) {
    return "低分反例源码不能超过 128 KiB";
  }
  const rawLowScore = draft.lowReferenceScore.trim();
  if (rawLowScore) {
    const lowScore = parseIntInRange(
      rawLowScore,
      IQ_TEST_LIMITS.referenceScore.min,
      IQ_TEST_LIMITS.referenceScore.max
    );
    if (lowScore == null) {
      return `低分反例标杆分必须为 ${IQ_TEST_LIMITS.referenceScore.min}–${IQ_TEST_LIMITS.referenceScore.max} 的整数`;
    }
  }
  return null;
}

export type IqTestSuiteContentProps = {
  active?: boolean;
  onBusyChange?: (busy: boolean) => void;
};

export function IqTestSuiteContent({ active = true, onBusyChange }: IqTestSuiteContentProps) {
  const casesQuery = useIqTestCasesQuery({ enabled: active });
  const globalQuery = useIqGlobalSettingsQuery({ enabled: active });
  const bankStatusQuery = useIqFingerprintBankStatusQuery({ enabled: active });
  const crossCliQueries = useQueries({
    queries: CLI_KEYS.map((cliKey) => ({
      queryKey: providersKeys.list(cliKey),
      queryFn: () => providersList(cliKey),
      enabled: active,
    })),
  });

  const saveGlobalMutation = useIqGlobalSettingsSetMutation();
  const upsertCaseMutation = useIqTestCaseUpsertMutation();
  const deleteCaseMutation = useIqTestCaseDeleteMutation();
  const syncBankMutation = useIqFingerprintBankSyncMutation();
  const [bankCatalogOpen, setBankCatalogOpen] = useState(false);

  const bankStatus = bankStatusQuery.data ?? null;
  const isBankDesktopUnavailable = bankStatusQuery.isSuccess && bankStatusQuery.data === null;

  const handleSyncFingerprintBank = async () => {
    if (isBankDesktopUnavailable || syncBankMutation.isPending) return;
    try {
      const updated = await syncBankMutation.mutateAsync(Boolean(bankStatus?.ready));
      toast(updated.ready ? "指纹参考库已同步" : "指纹参考库仍未就绪");
    } catch (error) {
      toast(`同步指纹参考库失败：${formatUnknownError(error)}`);
    }
  };

  const isBusy = saveGlobalMutation.isPending || upsertCaseMutation.isPending;
  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  const cases = useMemo(() => casesQuery.data ?? [], [casesQuery.data]);
  const allProviders = crossCliQueries.flatMap((query) => query.data ?? []);
  const enabledProviders = allProviders.filter((provider) => provider.enabled);
  const judgeProvidersLoading = crossCliQueries.some((query) => query.isLoading);

  const [globalDraft, setGlobalDraft] = useState<GlobalDraft | null>(null);
  const [globalBaselineSig, setGlobalBaselineSig] = useState<string>("");
  const globalUpdatedAtRef = useRef<number | null>(null);
  const globalDirty = globalDraft != null && globalSignature(globalDraft) !== globalBaselineSig;

  useEffect(() => {
    if (!active) {
      globalUpdatedAtRef.current = null;
      return;
    }
    if (!globalQuery.data) return;
    const isInitialLoad = globalUpdatedAtRef.current === null;
    if (!isInitialLoad && (globalDirty || globalUpdatedAtRef.current === globalQuery.data.updatedAt)) {
      return;
    }
    const next: GlobalDraft = {
      defaultJudgeProviderUuid: globalQuery.data.defaultJudgeProviderUuid ?? "",
      defaultJudgeModel: globalQuery.data.defaultJudgeModel ?? "",
      retentionDays: String(globalQuery.data.retentionDays),
      maxArtifactsPerProvider: String(globalQuery.data.maxArtifactsPerProvider),
      fingerprintAutoSyncEnabled: globalQuery.data.fingerprintAutoSyncEnabled,
      fingerprintConcurrency: String(globalQuery.data.fingerprintConcurrency ?? 3),
    };
    setGlobalDraft(next);
    setGlobalBaselineSig(globalSignature(next));
    globalUpdatedAtRef.current = globalQuery.data.updatedAt;
  }, [active, globalDirty, globalQuery.data]);

  const globalValidationError = useMemo(() => {
    if (!globalDraft) return null;
    if (
      parseIntInRange(
        globalDraft.retentionDays,
        IQ_TEST_LIMITS.retentionDays.min,
        IQ_TEST_LIMITS.retentionDays.max
      ) == null
    ) {
      return `历史保留天数必须为 ${IQ_TEST_LIMITS.retentionDays.min}–${IQ_TEST_LIMITS.retentionDays.max} 天`;
    }
    if (
      parseIntInRange(
        globalDraft.maxArtifactsPerProvider,
        IQ_TEST_LIMITS.maxArtifactsPerProvider.min,
        IQ_TEST_LIMITS.maxArtifactsPerProvider.max
      ) == null
    ) {
      return `每供应商画作上限必须为 ${IQ_TEST_LIMITS.maxArtifactsPerProvider.min}–${IQ_TEST_LIMITS.maxArtifactsPerProvider.max} 份`;
    }
    return null;
  }, [globalDraft]);

  const [selectedCaseUuid, setSelectedCaseUuid] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [caseDraft, setCaseDraft] = useState<CaseDraft | null>(null);
  const [evalParseError, setEvalParseError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IqTestCase | null>(null);
  const [hideDisabled, setHideDisabled] = useState(false);
  const [togglingCaseUuid, setTogglingCaseUuid] = useState<string | null>(null);
  const referenceFileInputRef = useRef<HTMLInputElement>(null);
  const importReferenceRoleRef = useRef<"high" | "low">("high");

  const disabledCount = useMemo(
    () => cases.filter((item) => !item.enabled).length,
    [cases]
  );
  const visibleCases = useMemo(() => {
    if (!hideDisabled) return cases;
    return cases.filter((item) => item.enabled || item.caseUuid === selectedCaseUuid);
  }, [cases, hideDisabled, selectedCaseUuid]);

  useEffect(() => {
    if (!active) {
      setIsCreating(false);
      setDeleteTarget(null);
      return;
    }
    if (isCreating) return;
    if (cases.length === 0) {
      setSelectedCaseUuid(null);
      setCaseDraft(null);
      setEvalParseError(null);
      return;
    }
    const current =
      (selectedCaseUuid != null
        ? cases.find((item) => item.caseUuid === selectedCaseUuid)
        : null) ?? cases[0];
    if (current.caseUuid !== selectedCaseUuid || caseDraft == null) {
      const converted = caseToDraft(current);
      setSelectedCaseUuid(current.caseUuid);
      setCaseDraft(converted.draft);
      setEvalParseError(converted.parseError);
    }
  }, [active, caseDraft, cases, isCreating, selectedCaseUuid]);

  const selectedCase = useMemo(
    () =>
      !isCreating && selectedCaseUuid != null
        ? (cases.find((item) => item.caseUuid === selectedCaseUuid) ?? null)
        : null,
    [cases, isCreating, selectedCaseUuid]
  );

  const isBuiltinSelected = Boolean(selectedCase?.isBuiltin);

  const selectCase = (item: IqTestCase) => {
    const converted = caseToDraft(item);
    setIsCreating(false);
    setSelectedCaseUuid(item.caseUuid);
    setCaseDraft(converted.draft);
    setEvalParseError(converted.parseError);
  };

  const startCreate = () => {
    const maxSort = cases.reduce((max, item) => Math.max(max, item.sortOrder), 0);
    setIsCreating(true);
    setSelectedCaseUuid(null);
    setCaseDraft(createNewCaseDraft(maxSort + 1));
    setEvalParseError(null);
  };

  const cloneAsCustom = (item: IqTestCase) => {
    const converted = caseToDraft(item);
    const maxSort = cases.reduce((max, entry) => Math.max(max, entry.sortOrder), 0);
    setIsCreating(true);
    setSelectedCaseUuid(null);
    setCaseDraft({
      ...converted.draft,
      caseUuid: null,
      name: `${item.name}（副本）`.slice(0, 96),
      enabled: true,
      sortOrder: maxSort + 1,
    });
    setEvalParseError(converted.parseError);
  };

  const builtinVisualValidationError = useMemo(() => {
    if (!caseDraft || !isBuiltinSelected || caseDraft.caseKind !== "visual_html") return null;
    return validateVisualReferenceFields(caseDraft);
  }, [caseDraft, isBuiltinSelected]);

  const caseValidationError = useMemo(() => {
    if (!caseDraft || isBuiltinSelected) return null;
    if (!caseDraft.name.trim()) return "题目名称不能为空";
    if (Array.from(caseDraft.name.trim()).length > 96) return "题目名称不能超过 96 个字符";
    if (Array.from(caseDraft.description).length > 500) return "题目简介不能超过 500 个字符";
    if (!caseDraft.prompt.trim()) return "题目 Prompt 不能为空";
    if ((caseDraft.caseKind === "fingerprint") !== (caseDraft.evalMode === "fingerprint")) {
      return "模型指纹题型必须与模型指纹校验方式配对使用";
    }
    if (parseMaxTokens(caseDraft.maxTokens) == null) {
      return `输出上限必须为 ${IQ_TEST_LIMITS.maxTokensUnlimited}（不限）或 ${IQ_TEST_LIMITS.maxTokens.min}–${IQ_TEST_LIMITS.maxTokens.max}`;
    }
    if (
      parseIntInRange(
        caseDraft.timeoutSecs,
        IQ_TEST_LIMITS.timeoutSecs.min,
        IQ_TEST_LIMITS.timeoutSecs.max
      ) == null
    ) {
      return `超时时间必须为 ${IQ_TEST_LIMITS.timeoutSecs.min}–${IQ_TEST_LIMITS.timeoutSecs.max} 秒`;
    }
    if (caseDraft.temperature.trim()) {
      const temp = Number(caseDraft.temperature.trim());
      if (!Number.isFinite(temp) || temp < 0 || temp > 2) {
        return "温度必须为 0–2 之间的数字，或留空";
      }
    }
    const refError = validateVisualReferenceFields(caseDraft);
    if (refError) return refError;
    return validateEvalConfigDraft(caseDraft.evalMode, caseDraft.evalConfig);
  }, [caseDraft, isBuiltinSelected]);

  const handleSaveGlobal = async () => {
    if (!globalDraft || globalValidationError || !globalDirty || saveGlobalMutation.isPending) {
      return;
    }
    const retentionDays = parseIntInRange(
      globalDraft.retentionDays,
      IQ_TEST_LIMITS.retentionDays.min,
      IQ_TEST_LIMITS.retentionDays.max
    );
    const maxArtifactsPerProvider = parseIntInRange(
      globalDraft.maxArtifactsPerProvider,
      IQ_TEST_LIMITS.maxArtifactsPerProvider.min,
      IQ_TEST_LIMITS.maxArtifactsPerProvider.max
    );
    const fingerprintConcurrency =
      parseIntInRange(
        globalDraft.fingerprintConcurrency,
        IQ_TEST_LIMITS.fingerprintConcurrency.min,
        IQ_TEST_LIMITS.fingerprintConcurrency.max
      ) ?? 3;
    if (retentionDays == null || maxArtifactsPerProvider == null) return;

    try {
      const saved = await saveGlobalMutation.mutateAsync({
        defaultJudgeProviderUuid: globalDraft.defaultJudgeProviderUuid.trim() || null,
        defaultJudgeModel: globalDraft.defaultJudgeModel.trim() || null,
        retentionDays,
        maxArtifactsPerProvider,
        fingerprintAutoSyncEnabled: globalDraft.fingerprintAutoSyncEnabled,
        fingerprintConcurrency,
      });
      const next: GlobalDraft = {
        defaultJudgeProviderUuid: saved.defaultJudgeProviderUuid ?? "",
        defaultJudgeModel: saved.defaultJudgeModel ?? "",
        retentionDays: String(saved.retentionDays),
        maxArtifactsPerProvider: String(saved.maxArtifactsPerProvider),
        fingerprintAutoSyncEnabled: saved.fingerprintAutoSyncEnabled,
        fingerprintConcurrency: String(saved.fingerprintConcurrency ?? 3),
      };
      setGlobalDraft(next);
      setGlobalBaselineSig(globalSignature(next));
      globalUpdatedAtRef.current = saved.updatedAt;
      toast("已保存全局智商测试设置");
    } catch (error) {
      toast(`保存全局设置失败：${formatUnknownError(error)}`);
    }
  };

  const handleQuickToggleEnabled = async (item: IqTestCase, enabled: boolean) => {
    if (upsertCaseMutation.isPending) return;
    setTogglingCaseUuid(item.caseUuid);
    try {
      const saved = await upsertCaseMutation.mutateAsync({
        caseUuid: item.caseUuid,
        name: item.name,
        description: item.description,
        caseKind: item.caseKind,
        prompt: item.prompt,
        evalMode: item.evalMode,
        evalConfigJson: item.evalConfigJson,
        maxTokens: item.maxTokens,
        timeoutSecs: item.timeoutSecs,
        temperature: item.temperature,
        enabled,
        sortOrder: item.sortOrder,
        referenceArtifactHtml: item.referenceArtifactHtml,
        referenceScore: item.referenceScore,
        lowReferenceArtifactHtml: item.lowReferenceArtifactHtml,
        lowReferenceScore: item.lowReferenceScore,
        captureFrameCount: item.captureFrameCount,
      });
      if (!isCreating && selectedCaseUuid === saved.caseUuid) {
        selectCase(saved);
      }
      toast(saved.enabled ? `已启用「${saved.name}」` : `已停用「${saved.name}」`);
    } catch (error) {
      toast(`切换启用状态失败：${formatUnknownError(error)}`);
    } finally {
      setTogglingCaseUuid(null);
    }
  };

  const handleSaveBuiltinVisualSettings = async (resetTarget: "none" | "high" | "low" = "none") => {
    if (!selectedCase || !caseDraft || upsertCaseMutation.isPending) return;
    if (resetTarget === "none" && builtinVisualValidationError) return;
    const html = caseDraft.referenceArtifactHtml.trim();
    const scoreRaw = caseDraft.referenceScore.trim();
    const parsedScore = scoreRaw
      ? parseIntInRange(
          scoreRaw,
          IQ_TEST_LIMITS.referenceScore.min,
          IQ_TEST_LIMITS.referenceScore.max
        )
      : html
        ? 95
        : null;
    const lowHtml = caseDraft.lowReferenceArtifactHtml.trim();
    const lowScoreRaw = caseDraft.lowReferenceScore.trim();
    const parsedLowScore = lowScoreRaw
      ? parseIntInRange(
          lowScoreRaw,
          IQ_TEST_LIMITS.referenceScore.min,
          IQ_TEST_LIMITS.referenceScore.max
        )
      : lowHtml
        ? 30
        : null;
    try {
      const saved = await upsertCaseMutation.mutateAsync({
        caseUuid: selectedCase.caseUuid,
        name: selectedCase.name,
        description: selectedCase.description,
        caseKind: selectedCase.caseKind,
        prompt: selectedCase.prompt,
        evalMode: selectedCase.evalMode,
        evalConfigJson: selectedCase.evalConfigJson,
        maxTokens: selectedCase.maxTokens,
        timeoutSecs: selectedCase.timeoutSecs,
        temperature: selectedCase.temperature,
        enabled: caseDraft.enabled,
        sortOrder: selectedCase.sortOrder,
        referenceArtifactHtml: resetTarget === "high" ? null : html || null,
        referenceScore: resetTarget === "high" ? null : parsedScore,
        lowReferenceArtifactHtml: resetTarget === "low" ? null : lowHtml || null,
        lowReferenceScore: resetTarget === "low" ? null : parsedLowScore,
        captureFrameCount: caseDraft.captureFrameCount,
        resetReferenceToDefault: resetTarget === "high",
        resetLowReferenceToDefault: resetTarget === "low",
      });
      selectCase(saved);
      toast(
        resetTarget === "high"
          ? "已恢复内置高分参考标杆（6.2Sol · 95 分）"
          : resetTarget === "low"
            ? "已恢复内置低分反例标杆（30 分）"
            : "已保存画图双标杆参考与截帧设置"
      );
    } catch (error) {
      toast(`保存参考设置失败：${formatUnknownError(error)}`);
    }
  };

  const triggerImportReferenceFile = (role: "high" | "low") => {
    importReferenceRoleRef.current = role;
    referenceFileInputRef.current?.click();
  };

  const handleImportReferenceFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > MAX_REFERENCE_HTML_BYTES) {
      toast("参考文件不能超过 128 KiB");
      return;
    }
    const role = importReferenceRoleRef.current;
    try {
      const text = await file.text();
      setCaseDraft((prev) =>
        prev
          ? role === "low"
            ? {
                ...prev,
                lowReferenceArtifactHtml: text,
                lowReferenceScore: prev.lowReferenceScore.trim() || "30",
              }
            : {
                ...prev,
                referenceArtifactHtml: text,
                referenceScore: prev.referenceScore.trim() || "95",
              }
          : prev
      );
      toast(`已载入${role === "low" ? "低分反例" : "高分参考"}文件：${file.name}`);
    } catch (error) {
      toast(`读取文件失败：${formatUnknownError(error)}`);
    }
  };

  const handleSaveCase = async () => {
    if (!caseDraft || isBuiltinSelected || caseValidationError || upsertCaseMutation.isPending) {
      return;
    }
    const maxTokens = parseMaxTokens(caseDraft.maxTokens);
    const timeoutSecs = parseIntInRange(
      caseDraft.timeoutSecs,
      IQ_TEST_LIMITS.timeoutSecs.min,
      IQ_TEST_LIMITS.timeoutSecs.max
    );
    if (maxTokens == null || timeoutSecs == null) return;
    const temperature = caseDraft.temperature.trim() ? Number(caseDraft.temperature.trim()) : null;
    const refHtml =
      caseDraft.caseKind === "visual_html" ? caseDraft.referenceArtifactHtml.trim() || null : null;
    const refScoreRaw = caseDraft.referenceScore.trim();
    const refScore =
      caseDraft.caseKind === "visual_html"
        ? refScoreRaw
          ? parseIntInRange(
              refScoreRaw,
              IQ_TEST_LIMITS.referenceScore.min,
              IQ_TEST_LIMITS.referenceScore.max
            )
          : refHtml
            ? 95
            : null
        : null;
    const lowRefHtml =
      caseDraft.caseKind === "visual_html"
        ? caseDraft.lowReferenceArtifactHtml.trim() || null
        : null;
    const lowRefScoreRaw = caseDraft.lowReferenceScore.trim();
    const lowRefScore =
      caseDraft.caseKind === "visual_html"
        ? lowRefScoreRaw
          ? parseIntInRange(
              lowRefScoreRaw,
              IQ_TEST_LIMITS.referenceScore.min,
              IQ_TEST_LIMITS.referenceScore.max
            )
          : lowRefHtml
            ? 30
            : null
        : null;

    try {
      const saved = await upsertCaseMutation.mutateAsync({
        caseUuid: caseDraft.caseUuid,
        name: caseDraft.name.trim(),
        description: caseDraft.description,
        caseKind: caseDraft.caseKind,
        prompt: caseDraft.prompt,
        evalMode: caseDraft.evalMode,
        evalConfigJson: buildEvalConfigJson(caseDraft.evalMode, caseDraft.evalConfig),
        maxTokens,
        timeoutSecs,
        temperature,
        enabled: caseDraft.enabled,
        sortOrder: caseDraft.sortOrder,
        referenceArtifactHtml: refHtml,
        referenceScore: refScore,
        lowReferenceArtifactHtml: lowRefHtml,
        lowReferenceScore: lowRefScore,
        captureFrameCount: caseDraft.caseKind === "visual_html" ? caseDraft.captureFrameCount : 6,
      });
      selectCase(saved);
      toast(caseDraft.caseUuid ? "已保存题目" : "已新建题目");
    } catch (error) {
      toast(`保存题目失败：${formatUnknownError(error)}`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteCaseMutation.isPending) return;
    try {
      const deleted = await deleteCaseMutation.mutateAsync(deleteTarget.caseUuid);
      setDeleteTarget(null);
      if (deleted) {
        setSelectedCaseUuid(null);
        setCaseDraft(null);
        toast("已删除题目");
      } else {
        toast("题目不存在或已被删除");
      }
    } catch (error) {
      toast(`删除题目失败：${formatUnknownError(error)}`);
    }
  };

  const selectedJudgeUuid = globalDraft?.defaultJudgeProviderUuid.trim() ?? "";
  const selectedJudgeProvider = selectedJudgeUuid
    ? (allProviders.find((item) => item.provider_uuid === selectedJudgeUuid) ?? null)
    : null;
  const selectedJudgeExists =
    !selectedJudgeUuid || enabledProviders.some((item) => item.provider_uuid === selectedJudgeUuid);

  const builtinVisualDirty = Boolean(
    selectedCase &&
      caseDraft &&
      selectedCase.caseKind === "visual_html" &&
      ((selectedCase.referenceArtifactHtml ?? "").trim() !==
        caseDraft.referenceArtifactHtml.trim() ||
        String(selectedCase.referenceScore ?? "") !== caseDraft.referenceScore.trim() ||
        (selectedCase.lowReferenceArtifactHtml ?? "").trim() !==
          caseDraft.lowReferenceArtifactHtml.trim() ||
        String(selectedCase.lowReferenceScore ?? "") !== caseDraft.lowReferenceScore.trim() ||
        (selectedCase.captureFrameCount ?? 6) !== caseDraft.captureFrameCount)
  );

  const updateEvalConfig = (updater: (prev: EvalConfigDraft) => EvalConfigDraft) => {
    setCaseDraft((prev) => (prev ? { ...prev, evalConfig: updater(prev.evalConfig) } : prev));
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Global Config Bar */}
        <div className="shrink-0 border-b border-line-subtle bg-surface-inset/45 px-5 py-3">
          {globalQuery.isLoading && !globalDraft ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner size="sm" />
              <span>正在加载全局设置…</span>
            </div>
          ) : globalQuery.isError && !globalDraft ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
              <span role="alert">读取全局设置失败：{formatUnknownError(globalQuery.error)}</span>
              <Button variant="secondary" size="sm" onClick={() => void globalQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : globalDraft ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_104px_118px_auto]">
                <FormField label="默认裁判供应商">
                  {(id) => (
                    <Select
                      id={id}
                      aria-label="默认裁判供应商"
                      value={globalDraft.defaultJudgeProviderUuid}
                      disabled={judgeProvidersLoading || saveGlobalMutation.isPending}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setGlobalDraft((prev) =>
                          prev ? { ...prev, defaultJudgeProviderUuid: value } : prev
                        );
                      }}
                    >
                      <option value="">未配置</option>
                      {enabledProviders.map((provider) => (
                        <option key={provider.provider_uuid} value={provider.provider_uuid}>
                          {cliShortLabel(provider.cli_key)} · {provider.name}
                        </option>
                      ))}
                      {!selectedJudgeExists ? (
                        <option value={selectedJudgeUuid}>
                          已停用或不存在（{selectedJudgeUuid.slice(0, 8)}…）
                        </option>
                      ) : null}
                    </Select>
                  )}
                </FormField>

                <FormField label="默认裁判模型">
                  {(id) => (
                    <ProviderModelCombobox
                      id={id}
                      ariaLabel="默认裁判模型"
                      provider={selectedJudgeProvider}
                      allProviders={allProviders}
                      value={globalDraft.defaultJudgeModel}
                      disabled={saveGlobalMutation.isPending}
                      placeholder="留空沿用供应商默认"
                      onChange={(value) => {
                        setGlobalDraft((prev) =>
                          prev ? { ...prev, defaultJudgeModel: value } : prev
                        );
                      }}
                    />
                  )}
                </FormField>

                <FormField label="保留天数">
                  {(id) => (
                    <Input
                      id={id}
                      aria-label="历史保留天数"
                      type="number"
                      min={IQ_TEST_LIMITS.retentionDays.min}
                      max={IQ_TEST_LIMITS.retentionDays.max}
                      step={1}
                      className="tabular-nums"
                      value={globalDraft.retentionDays}
                      disabled={saveGlobalMutation.isPending}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setGlobalDraft((prev) => (prev ? { ...prev, retentionDays: value } : prev));
                      }}
                    />
                  )}
                </FormField>

                <FormField label="画作上限">
                  {(id) => (
                    <Input
                      id={id}
                      aria-label="每供应商画作保留上限"
                      type="number"
                      min={IQ_TEST_LIMITS.maxArtifactsPerProvider.min}
                      max={IQ_TEST_LIMITS.maxArtifactsPerProvider.max}
                      step={1}
                      className="tabular-nums"
                      value={globalDraft.maxArtifactsPerProvider}
                      disabled={saveGlobalMutation.isPending}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setGlobalDraft((prev) =>
                          prev ? { ...prev, maxArtifactsPerProvider: value } : prev
                        );
                      }}
                    />
                  )}
                </FormField>

                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="h-8 whitespace-nowrap"
                  disabled={
                    !globalDirty ||
                    Boolean(globalValidationError) ||
                    saveGlobalMutation.isPending
                  }
                  onClick={() => void handleSaveGlobal()}
                >
                  {saveGlobalMutation.isPending ? "保存中…" : "保存全局设置"}
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle/60 pt-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={globalDraft.fingerprintAutoSyncEnabled}
                      onCheckedChange={(checked) =>
                        setGlobalDraft((prev) =>
                          prev ? { ...prev, fingerprintAutoSyncEnabled: checked } : prev
                        )
                      }
                      aria-label="指纹参考库自动更新"
                      disabled={saveGlobalMutation.isPending}
                    />
                    <span className="font-medium text-foreground">指纹参考库自动更新（每 24 小时）</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="iq-global-fingerprint-concurrency"
                      className="whitespace-nowrap text-muted-foreground"
                    >
                      测试并发数
                    </label>
                    <Select
                      id="iq-global-fingerprint-concurrency"
                      aria-label="测试并发数"
                      title="同一供应商测试时，全部题目与指纹采样共享的并发槽位"
                      value={globalDraft.fingerprintConcurrency}
                      disabled={saveGlobalMutation.isPending}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setGlobalDraft((prev) =>
                          prev ? { ...prev, fingerprintConcurrency: value } : prev
                        );
                      }}
                      className="h-8 w-auto min-w-[132px] text-xs"
                    >
                      <option value="1">1 并发（串行）</option>
                      <option value="2">2 并发</option>
                      <option value="3">3 并发（默认）</option>
                    </Select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-l border-line-subtle pl-3">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          bankStatus?.ready
                            ? "bg-emerald-500"
                            : isBankDesktopUnavailable
                              ? "bg-line-strong"
                              : "bg-amber-500"
                        )}
                      />
                      {isBankDesktopUnavailable
                        ? "仅桌面端支持"
                        : bankStatusQuery.isLoading
                          ? "读取参考库…"
                          : bankStatus?.ready
                            ? `参考库 ${bankStatus.modelCount} 模型`
                            : "参考库未同步"}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-7 whitespace-nowrap text-xs"
                      disabled={
                        isBankDesktopUnavailable ||
                        bankStatusQuery.isLoading ||
                        syncBankMutation.isPending
                      }
                      onClick={() => void handleSyncFingerprintBank()}
                    >
                      <RefreshCw
                        className={cn(
                          "h-3 w-3",
                          syncBankMutation.isPending && "animate-spin motion-reduce:animate-none"
                        )}
                        aria-hidden="true"
                      />
                      {syncBankMutation.isPending ? "同步中…" : "刷新指纹库"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 whitespace-nowrap px-2 text-xs text-primary"
                      onClick={() => setBankCatalogOpen(true)}
                    >
                      查看目录
                    </Button>
                  </div>
                </div>
                {globalQuery.data?.fingerprintLastSyncCheckAt != null ? (
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    上次检查：{formatUnixSeconds(globalQuery.data.fingerprintLastSyncCheckAt)}
                  </span>
                ) : null}
              </div>

              {globalValidationError ? (
                <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                  {globalValidationError}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Body Split Pane */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:grid md:grid-cols-[248px_minmax(0,1fr)]">
          {/* Left: Case List */}
          <aside className="flex shrink-0 flex-col border-b border-line-subtle bg-surface-inset/30 md:min-h-0 md:overflow-hidden md:border-b-0 md:border-r">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-subtle px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  题库 ({cases.length})
                </span>
                {disabledCount > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 whitespace-nowrap px-1.5 text-[10.5px] text-muted-foreground"
                    aria-pressed={hideDisabled}
                    onClick={() => setHideDisabled((prev) => !prev)}
                  >
                    <EyeOff className="h-3 w-3" aria-hidden="true" />
                    {hideDisabled ? `显示已停用(${disabledCount})` : "隐藏已停用"}
                  </Button>
                ) : null}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 shrink-0 whitespace-nowrap text-xs"
                onClick={startCreate}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新建题目
              </Button>
            </div>

            <div className="max-h-48 overflow-y-auto md:max-h-none md:min-h-0 md:flex-1 scrollbar-overlay">
              {casesQuery.isLoading ? (
                <div className="flex items-center gap-2 px-3.5 py-4 text-xs text-muted-foreground">
                  <Spinner size="sm" />
                  <span>加载题库…</span>
                </div>
              ) : casesQuery.isError ? (
                <div className="space-y-2 px-3.5 py-4 text-xs">
                  <div role="alert" className="text-rose-700 dark:text-rose-300">
                    读取题库失败：{formatUnknownError(casesQuery.error)}
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => void casesQuery.refetch()}>
                    重试
                  </Button>
                </div>
              ) : cases.length === 0 ? (
                <div className="px-3.5 py-6 text-center text-xs text-muted-foreground">
                  暂无题目
                </div>
              ) : (
                <div className="divide-y divide-line-subtle/70">
                  {visibleCases.map((item) => {
                    const activeItem = !isCreating && selectedCaseUuid === item.caseUuid;
                    const rowToggling = togglingCaseUuid === item.caseUuid;
                    return (
                      <div
                        key={item.caseUuid}
                        className={cn(
                          "flex items-center gap-2 px-3 py-2 transition-colors",
                          activeItem
                            ? "bg-state-selected text-state-selected-foreground"
                            : "hover:bg-state-hover/70",
                          !item.enabled && "opacity-65"
                        )}
                      >
                        <button
                          type="button"
                          aria-pressed={activeItem}
                          onClick={() => selectCase(item)}
                          className="flex min-w-0 flex-1 flex-col gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              aria-hidden="true"
                              className={cn(
                                "h-1.5 w-1.5 shrink-0 rounded-full",
                                item.enabled ? "bg-emerald-500" : "bg-line-strong"
                              )}
                            />
                            <span className="truncate text-xs font-medium text-foreground">
                              {item.name}
                            </span>
                            {item.isBuiltin ? (
                              <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1 py-px text-[10px] text-muted-foreground">
                                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                内置
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5 pl-3 text-[10.5px] text-muted-foreground">
                            <span>{IQ_CASE_KIND_LABELS[item.caseKind]}</span>
                            {item.caseKind === "fingerprint" && item.evalMode === "fingerprint" ? null : (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{IQ_EVAL_MODE_LABELS[item.evalMode]}</span>
                              </>
                            )}
                          </div>
                        </button>
                        <Switch
                          size="sm"
                          checked={item.enabled}
                          disabled={upsertCaseMutation.isPending || rowToggling}
                          aria-label={`启用 ${item.name}`}
                          onCheckedChange={(checked) =>
                            void handleQuickToggleEnabled(item, checked)
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* Right: Case Editor */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-overlay">
            <div className="mx-auto w-full max-w-[920px]">
            {!caseDraft ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                请选择一道题目，或点击「新建题目」。
              </div>
            ) : isBuiltinSelected && selectedCase ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-subtle pb-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[13.5px] font-semibold tracking-[-0.015em] text-foreground">
                        {selectedCase.name}
                      </h3>
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-surface-inset px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        内置预设（核心题目只读）
                      </span>
                    </div>
                    {selectedCase.description ? (
                      <p className="text-xs text-muted-foreground">{selectedCase.description}</p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">
                        {selectedCase.enabled ? "已启用" : "已停用"}
                      </span>
                      <Switch
                        checked={selectedCase.enabled}
                        onCheckedChange={(enabled) =>
                          void handleQuickToggleEnabled(selectedCase, enabled)
                        }
                        aria-label="启用该内置题目"
                        disabled={upsertCaseMutation.isPending}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="whitespace-nowrap"
                      onClick={() => cloneAsCustom(selectedCase)}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      复制为自定义题
                    </Button>
                  </div>
                </div>

                {selectedCase.caseKind === "visual_html" ? (
                  <div className="space-y-4 border-b border-line-subtle pb-4">
                    <div>
                      <div className="text-[13px] font-semibold tracking-[-0.01em] text-foreground">
                        视觉双标杆校准与截帧设置
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                        支持同时提供高分标杆与低分反例，裁判会将候选多帧实拍与两极标尺对比打分（仅校准质量水准，不因画风不同扣分）。
                      </p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <FormField label="截帧数量" hint="自动生成多帧切片供裁判评判动画">
                        {(id, hintId) => (
                          <Select
                            id={id}
                            aria-label="截帧数量"
                            aria-describedby={hintId}
                            value={String(caseDraft.captureFrameCount)}
                            disabled={upsertCaseMutation.isPending}
                            onChange={(event) => {
                              const count = Number(event.currentTarget.value);
                              setCaseDraft((prev) =>
                                prev ? { ...prev, captureFrameCount: count } : prev
                              );
                            }}
                          >
                            {IQ_TEST_LIMITS.captureFrameCounts.map((count) => (
                              <option key={count} value={count}>
                                {count} 帧{count === 6 ? "（推荐）" : ""}
                              </option>
                            ))}
                          </Select>
                        )}
                      </FormField>

                      <FormField label="高分标杆分（0–100）" hint="锚定高分参考作品基准">
                        {(id, hintId) => (
                          <Input
                            id={id}
                            aria-label="参考标杆分"
                            aria-describedby={hintId}
                            type="number"
                            min={IQ_TEST_LIMITS.referenceScore.min}
                            max={IQ_TEST_LIMITS.referenceScore.max}
                            step={1}
                            className="tabular-nums"
                            placeholder="95"
                            value={caseDraft.referenceScore}
                            disabled={upsertCaseMutation.isPending}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCaseDraft((prev) =>
                                prev ? { ...prev, referenceScore: value } : prev
                              );
                            }}
                          />
                        )}
                      </FormField>

                      <FormField label="低分反例分（0–100）" hint="锚定典型低分反例基准">
                        {(id, hintId) => (
                          <Input
                            id={id}
                            aria-label="低分反例标杆分"
                            aria-describedby={hintId}
                            type="number"
                            min={IQ_TEST_LIMITS.referenceScore.min}
                            max={IQ_TEST_LIMITS.referenceScore.max}
                            step={1}
                            className="tabular-nums"
                            placeholder="30"
                            value={caseDraft.lowReferenceScore}
                            disabled={upsertCaseMutation.isPending}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCaseDraft((prev) =>
                                prev ? { ...prev, lowReferenceScore: value } : prev
                              );
                            }}
                          />
                        )}
                      </FormField>
                    </div>

                    <div className="space-y-2 border-t border-line-subtle/70 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">高分参考标杆</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 whitespace-nowrap text-xs"
                            disabled={upsertCaseMutation.isPending}
                            onClick={() => triggerImportReferenceFile("high")}
                          >
                            <Upload className="h-3 w-3" aria-hidden="true" />
                            导入高分 HTML/SVG
                          </Button>
                          {selectedCase.hasDefaultReference ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-7 whitespace-nowrap text-xs"
                              disabled={upsertCaseMutation.isPending}
                              onClick={() => void handleSaveBuiltinVisualSettings("high")}
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              恢复默认（6.2Sol · 95分）
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 whitespace-nowrap text-xs text-muted-foreground"
                            disabled={
                              upsertCaseMutation.isPending ||
                              !caseDraft.referenceArtifactHtml.trim()
                            }
                            onClick={() =>
                              setCaseDraft((prev) =>
                                prev
                                  ? { ...prev, referenceArtifactHtml: "", referenceScore: "" }
                                  : prev
                              )
                            }
                          >
                            清空高分
                          </Button>
                        </div>
                      </div>

                      <FormField
                        label="高分参考源码（HTML / SVG，可选，≤128 KiB）"
                        hint={
                          caseDraft.referenceArtifactHtml.trim()
                            ? `已填写 ${(new TextEncoder().encode(caseDraft.referenceArtifactHtml.trim()).length / 1024).toFixed(1)} KiB`
                            : "留空则不使用高分参考图对比"
                        }
                      >
                        {(id, hintId) => (
                          <Textarea
                            id={id}
                            aria-label="参考答案源码"
                            aria-describedby={hintId}
                            rows={4}
                            className="font-mono text-[11px]"
                            placeholder="粘贴完整自包含高分 HTML 或 SVG，或点击上方「导入高分 HTML/SVG」"
                            value={caseDraft.referenceArtifactHtml}
                            disabled={upsertCaseMutation.isPending}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCaseDraft((prev) =>
                                prev ? { ...prev, referenceArtifactHtml: value } : prev
                              );
                            }}
                          />
                        )}
                      </FormField>
                    </div>

                    <div className="space-y-2 border-t border-line-subtle/70 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">低分反例标杆</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 whitespace-nowrap text-xs"
                            disabled={upsertCaseMutation.isPending}
                            onClick={() => triggerImportReferenceFile("low")}
                          >
                            <Upload className="h-3 w-3" aria-hidden="true" />
                            导入低分 HTML/SVG
                          </Button>
                          {selectedCase.hasDefaultReference ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-7 whitespace-nowrap text-xs"
                              disabled={upsertCaseMutation.isPending}
                              onClick={() => void handleSaveBuiltinVisualSettings("low")}
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              恢复默认低分反例（30分）
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 whitespace-nowrap text-xs text-muted-foreground"
                            disabled={
                              upsertCaseMutation.isPending ||
                              !caseDraft.lowReferenceArtifactHtml.trim()
                            }
                            onClick={() =>
                              setCaseDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      lowReferenceArtifactHtml: "",
                                      lowReferenceScore: "",
                                    }
                                  : prev
                              )
                            }
                          >
                            清空低分
                          </Button>
                        </div>
                      </div>

                      <FormField
                        label="低分反例源码（HTML / SVG，可选，≤128 KiB）"
                        hint={
                          caseDraft.lowReferenceArtifactHtml.trim()
                            ? `已填写 ${(new TextEncoder().encode(caseDraft.lowReferenceArtifactHtml.trim()).length / 1024).toFixed(1)} KiB`
                            : "留空则不使用低分反例对比"
                        }
                      >
                        {(id, hintId) => (
                          <Textarea
                            id={id}
                            aria-label="低分反例源码"
                            aria-describedby={hintId}
                            rows={4}
                            className="font-mono text-[11px]"
                            placeholder="粘贴典型低分反例 HTML 或 SVG，或从画图画廊一键设为低分反例"
                            value={caseDraft.lowReferenceArtifactHtml}
                            disabled={upsertCaseMutation.isPending}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCaseDraft((prev) =>
                                prev ? { ...prev, lowReferenceArtifactHtml: value } : prev
                              );
                            }}
                          />
                        )}
                      </FormField>
                    </div>

                    {builtinVisualValidationError ? (
                      <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                        {builtinVisualValidationError}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        className="whitespace-nowrap"
                        disabled={
                          !builtinVisualDirty ||
                          Boolean(builtinVisualValidationError) ||
                          upsertCaseMutation.isPending
                        }
                        onClick={() => void handleSaveBuiltinVisualSettings("none")}
                      >
                        {upsertCaseMutation.isPending ? "保存中…" : "保存参考设置"}
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-muted-foreground">题型</div>
                    <div className="mt-0.5 font-medium text-foreground">
                      {IQ_CASE_KIND_LABELS[selectedCase.caseKind]}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">校验方式</div>
                    <div className="mt-0.5 font-medium text-foreground">
                      {IQ_EVAL_MODE_LABELS[selectedCase.evalMode]}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">输出上限</div>
                    <div className="mt-0.5 font-mono font-medium tabular-nums text-foreground">
                      {selectedCase.maxTokens === IQ_TEST_LIMITS.maxTokensUnlimited
                        ? "不设上限 (0)"
                        : selectedCase.maxTokens}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">超时 / 温度</div>
                    <div className="mt-0.5 font-mono font-medium tabular-nums text-foreground">
                      {selectedCase.timeoutSecs}s /{" "}
                      {selectedCase.temperature != null ? selectedCase.temperature : "默认"}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">题目 Prompt</div>
                  <pre className="whitespace-pre-wrap break-words rounded-md border border-line-subtle bg-surface-inset p-3 font-sans text-xs leading-relaxed text-foreground">
                    {selectedCase.prompt}
                  </pre>
                </div>

                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">评估规则配置</div>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-line-subtle bg-surface-inset p-3 font-mono text-[11.5px] leading-relaxed text-foreground">
                    {selectedCase.evalConfigJson}
                  </pre>
                </div>
              </div>
            ) : (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSaveCase();
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-3">
                  <h3 className="text-sm font-semibold text-foreground">
                    {isCreating ? "新建自定义题目" : "编辑自定义题目"}
                  </h3>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-muted-foreground">
                      {caseDraft.enabled ? "已启用" : "已停用"}
                    </span>
                    <Switch
                      checked={caseDraft.enabled}
                      onCheckedChange={(enabled) =>
                        setCaseDraft((prev) => (prev ? { ...prev, enabled } : prev))
                      }
                      aria-label="启用题目"
                      disabled={upsertCaseMutation.isPending}
                    />
                  </div>
                </div>

                {evalParseError ? (
                  <div
                    role="alert"
                    className="rounded-md border border-amber-500/35 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/25 dark:text-amber-300"
                  >
                    {evalParseError}
                  </div>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
                  <FormField label="题目名称">
                    {(id) => (
                      <Input
                        id={id}
                        aria-label="题目名称"
                        maxLength={96}
                        value={caseDraft.name}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setCaseDraft((prev) => (prev ? { ...prev, name: value } : prev));
                        }}
                        disabled={upsertCaseMutation.isPending}
                      />
                    )}
                  </FormField>

                  <FormField label="题型">
                    {(id) => (
                      <Select
                        id={id}
                        aria-label="题型"
                        value={caseDraft.caseKind}
                        onChange={(event) => {
                          const value = event.currentTarget.value as IqCaseKind;
                          setCaseDraft((prev) => {
                            if (!prev) return prev;
                            const nextEvalMode: IqEvalMode =
                              value === "fingerprint"
                                ? "fingerprint"
                                : prev.evalMode === "fingerprint"
                                  ? "exact"
                                  : prev.evalMode;
                            return { ...prev, caseKind: value, evalMode: nextEvalMode };
                          });
                        }}
                        disabled={upsertCaseMutation.isPending}
                      >
                        <option value="text">{IQ_CASE_KIND_LABELS.text}</option>
                        <option value="visual_html">{IQ_CASE_KIND_LABELS.visual_html}</option>
                        <option value="fingerprint">{IQ_CASE_KIND_LABELS.fingerprint}</option>
                      </Select>
                    )}
                  </FormField>
                </div>

                <FormField label="简介">
                  {(id) => (
                    <Input
                      id={id}
                      aria-label="题目简介"
                      maxLength={500}
                      value={caseDraft.description}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setCaseDraft((prev) => (prev ? { ...prev, description: value } : prev));
                      }}
                      disabled={upsertCaseMutation.isPending}
                    />
                  )}
                </FormField>

                <FormField label="Prompt">
                  {(id) => (
                    <Textarea
                      id={id}
                      aria-label="题目 Prompt"
                      rows={4}
                      value={caseDraft.prompt}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setCaseDraft((prev) => (prev ? { ...prev, prompt: value } : prev));
                      }}
                      disabled={upsertCaseMutation.isPending}
                    />
                  )}
                </FormField>

                <div className="grid gap-3 sm:grid-cols-3">
                  <FormField
                    label="输出上限（max_tokens）"
                    hint={`${IQ_TEST_LIMITS.maxTokensUnlimited} 不限，或 ${IQ_TEST_LIMITS.maxTokens.min}–${IQ_TEST_LIMITS.maxTokens.max}`}
                  >
                    {(id, hintId) => (
                      <Input
                        id={id}
                        aria-describedby={hintId}
                        aria-label="输出上限"
                        type="number"
                        min={IQ_TEST_LIMITS.maxTokensUnlimited}
                        max={IQ_TEST_LIMITS.maxTokens.max}
                        step={1}
                        className="tabular-nums"
                        value={caseDraft.maxTokens}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setCaseDraft((prev) => (prev ? { ...prev, maxTokens: value } : prev));
                        }}
                        disabled={upsertCaseMutation.isPending}
                      />
                    )}
                  </FormField>

                  <FormField
                    label="超时（秒）"
                    hint={`${IQ_TEST_LIMITS.timeoutSecs.min}–${IQ_TEST_LIMITS.timeoutSecs.max}`}
                  >
                    {(id, hintId) => (
                      <Input
                        id={id}
                        aria-describedby={hintId}
                        aria-label="超时秒数"
                        type="number"
                        min={IQ_TEST_LIMITS.timeoutSecs.min}
                        max={IQ_TEST_LIMITS.timeoutSecs.max}
                        step={1}
                        className="tabular-nums"
                        value={caseDraft.timeoutSecs}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setCaseDraft((prev) => (prev ? { ...prev, timeoutSecs: value } : prev));
                        }}
                        disabled={upsertCaseMutation.isPending}
                      />
                    )}
                  </FormField>

                  <FormField label="温度（可选）" hint="0–2，留空默认">
                    {(id, hintId) => (
                      <Input
                        id={id}
                        aria-describedby={hintId}
                        aria-label="温度"
                        type="number"
                        min={0}
                        max={2}
                        step={0.1}
                        className="tabular-nums"
                        placeholder="默认"
                        value={caseDraft.temperature}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setCaseDraft((prev) => (prev ? { ...prev, temperature: value } : prev));
                        }}
                        disabled={upsertCaseMutation.isPending}
                      />
                    )}
                  </FormField>
                </div>

                {/* Evaluation Config */}
                <div className="space-y-3 border-t border-line-subtle pt-4">
                  <FormField label="校验方式">
                    {(id) => (
                      <Select
                        id={id}
                        aria-label="校验方式"
                        value={caseDraft.evalMode}
                        onChange={(event) => {
                          const value = event.currentTarget.value as IqEvalMode;
                          setCaseDraft((prev) => (prev ? { ...prev, evalMode: value } : prev));
                        }}
                        disabled={
                          upsertCaseMutation.isPending || caseDraft.caseKind === "fingerprint"
                        }
                      >
                        {caseDraft.caseKind === "fingerprint" ? (
                          <option value="fingerprint">{IQ_EVAL_MODE_LABELS.fingerprint}</option>
                        ) : (
                          <>
                            <option value="exact">{IQ_EVAL_MODE_LABELS.exact}</option>
                            <option value="keyword_regex">
                              {IQ_EVAL_MODE_LABELS.keyword_regex}
                            </option>
                            <option value="llm_judge">{IQ_EVAL_MODE_LABELS.llm_judge}</option>
                            <option value="hybrid">{IQ_EVAL_MODE_LABELS.hybrid}</option>
                          </>
                        )}
                      </Select>
                    )}
                  </FormField>

                  {caseDraft.caseKind === "fingerprint" ? (
                    <p className="text-[11.5px] text-muted-foreground">
                      模型指纹题固定使用 3 采样离线指纹核验，预期目标与置信度门槛在各供应商编辑页配置。
                    </p>
                  ) : null}

                  {caseDraft.evalMode === "exact" ? (
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <FormField label="期望答案（expected）">
                          {(id) => (
                            <Input
                              id={id}
                              aria-label="期望答案"
                              value={caseDraft.evalConfig.expected}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                updateEvalConfig((prev) => ({ ...prev, expected: value }));
                              }}
                              disabled={upsertCaseMutation.isPending}
                            />
                          )}
                        </FormField>

                        <FormField label="提取正则（extract_regex，可选）" hint="≤256 字节">
                          {(id, hintId) => (
                            <Input
                              id={id}
                              mono
                              aria-describedby={hintId}
                              aria-label="提取正则"
                              placeholder="FINAL_ANSWER:\s*(-?\d+)"
                              value={caseDraft.evalConfig.extractRegex}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                updateEvalConfig((prev) => ({ ...prev, extractRegex: value }));
                              }}
                              disabled={upsertCaseMutation.isPending}
                            />
                          )}
                        </FormField>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-foreground">
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={caseDraft.evalConfig.caseSensitive}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              updateEvalConfig((prev) => ({ ...prev, caseSensitive: checked }));
                            }}
                            className="h-3.5 w-3.5 rounded border-line accent-primary"
                          />
                          区分大小写
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={caseDraft.evalConfig.trim}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              updateEvalConfig((prev) => ({ ...prev, trim: checked }));
                            }}
                            className="h-3.5 w-3.5 rounded border-line accent-primary"
                          />
                          忽略首尾空白
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={caseDraft.evalConfig.normalizeNumber}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              updateEvalConfig((prev) => ({ ...prev, normalizeNumber: checked }));
                            }}
                            className="h-3.5 w-3.5 rounded border-line accent-primary"
                          />
                          数字归一化
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={caseDraft.evalConfig.strictUniqueLine}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              updateEvalConfig((prev) => ({
                                ...prev,
                                strictUniqueLine: checked,
                              }));
                            }}
                            className="h-3.5 w-3.5 rounded border-line accent-primary"
                          />
                          严格多行数值一致性（strict_unique_line）
                        </label>
                      </div>
                      {caseDraft.evalConfig.strictUniqueLine ? (
                        <p className="text-[11.5px] text-muted-foreground">
                          扫描所有「最终答案：/ FINAL_ANSWER:」行并去粗体；缺失或前后矛盾时判为待复核。
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {caseDraft.evalMode === "keyword_regex" || caseDraft.evalMode === "hybrid" ? (
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <FormField label="必须全部包含" hint="每行一个">
                          {(id, hintId) => (
                            <Textarea
                              id={id}
                              aria-describedby={hintId}
                              aria-label="必须全部包含"
                              rows={3}
                              value={caseDraft.evalConfig.mustIncludeAllText}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                updateEvalConfig((prev) => ({
                                  ...prev,
                                  mustIncludeAllText: value,
                                }));
                              }}
                              disabled={upsertCaseMutation.isPending}
                            />
                          )}
                        </FormField>

                        <FormField label="至少包含其一" hint="每行一个">
                          {(id, hintId) => (
                            <Textarea
                              id={id}
                              aria-describedby={hintId}
                              aria-label="至少包含其一"
                              rows={3}
                              value={caseDraft.evalConfig.mustIncludeAnyText}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                updateEvalConfig((prev) => ({
                                  ...prev,
                                  mustIncludeAnyText: value,
                                }));
                              }}
                              disabled={upsertCaseMutation.isPending}
                            />
                          )}
                        </FormField>

                        <FormField label="禁止包含" hint="每行一个">
                          {(id, hintId) => (
                            <Textarea
                              id={id}
                              aria-describedby={hintId}
                              aria-label="禁止包含"
                              rows={3}
                              value={caseDraft.evalConfig.mustNotIncludeText}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                updateEvalConfig((prev) => ({
                                  ...prev,
                                  mustNotIncludeText: value,
                                }));
                              }}
                              disabled={upsertCaseMutation.isPending}
                            />
                          )}
                        </FormField>
                      </div>

                      <div className="flex flex-wrap items-end gap-4">
                        <FormField
                          label="匹配正则（match_regex，可选）"
                          hint="≤256 字节"
                          className="min-w-[220px] flex-1"
                        >
                          {(id, hintId) => (
                            <Input
                              id={id}
                              mono
                              aria-describedby={hintId}
                              aria-label="匹配正则"
                              value={caseDraft.evalConfig.matchRegex}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                updateEvalConfig((prev) => ({ ...prev, matchRegex: value }));
                              }}
                              disabled={upsertCaseMutation.isPending}
                            />
                          )}
                        </FormField>
                        <label className="mb-1.5 inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={caseDraft.evalConfig.caseSensitive}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              updateEvalConfig((prev) => ({ ...prev, caseSensitive: checked }));
                            }}
                            className="h-3.5 w-3.5 rounded border-line accent-primary"
                          />
                          区分大小写
                        </label>
                      </div>
                    </div>
                  ) : null}

                  {caseDraft.evalMode === "llm_judge" || caseDraft.evalMode === "hybrid" ? (
                    <FormField label="裁判评判标准（judge_criteria，可选）">
                      {(id) => (
                        <Textarea
                          id={id}
                          aria-label="裁判评判标准"
                          rows={2}
                          value={caseDraft.evalConfig.judgeCriteria}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            updateEvalConfig((prev) => ({ ...prev, judgeCriteria: value }));
                          }}
                          disabled={upsertCaseMutation.isPending}
                        />
                      )}
                    </FormField>
                  ) : null}

                  {caseDraft.caseKind === "visual_html" ? (
                    <div className="space-y-3 rounded-md border border-line-subtle bg-surface-inset/35 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-foreground">
                          视觉双标杆参考与截帧设置（可选）
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 whitespace-nowrap text-xs"
                            disabled={upsertCaseMutation.isPending}
                            onClick={() => triggerImportReferenceFile("high")}
                          >
                            <Upload className="h-3 w-3" aria-hidden="true" />
                            导入高分
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 whitespace-nowrap text-xs"
                            disabled={upsertCaseMutation.isPending}
                            onClick={() => triggerImportReferenceFile("low")}
                          >
                            <Upload className="h-3 w-3" aria-hidden="true" />
                            导入低分
                          </Button>
                          {caseDraft.referenceArtifactHtml.trim() ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 whitespace-nowrap text-xs text-muted-foreground"
                              disabled={upsertCaseMutation.isPending}
                              onClick={() =>
                                setCaseDraft((prev) =>
                                  prev
                                    ? { ...prev, referenceArtifactHtml: "", referenceScore: "" }
                                    : prev
                                )
                              }
                            >
                              清空高分
                            </Button>
                          ) : null}
                          {caseDraft.lowReferenceArtifactHtml.trim() ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 whitespace-nowrap text-xs text-muted-foreground"
                              disabled={upsertCaseMutation.isPending}
                              onClick={() =>
                                setCaseDraft((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        lowReferenceArtifactHtml: "",
                                        lowReferenceScore: "",
                                      }
                                    : prev
                                )
                              }
                            >
                              清空低分
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <FormField label="截帧数量">
                          {(id) => (
                            <Select
                              id={id}
                              aria-label="截帧数量"
                              value={String(caseDraft.captureFrameCount)}
                              disabled={upsertCaseMutation.isPending}
                              onChange={(event) => {
                                const count = Number(event.currentTarget.value);
                                setCaseDraft((prev) =>
                                  prev ? { ...prev, captureFrameCount: count } : prev
                                );
                              }}
                            >
                              {IQ_TEST_LIMITS.captureFrameCounts.map((count) => (
                                <option key={count} value={count}>
                                  {count} 帧{count === 6 ? "（推荐）" : ""}
                                </option>
                              ))}
                            </Select>
                          )}
                        </FormField>

                        <FormField label="高分标杆分（0–100）">
                          {(id) => (
                            <Input
                              id={id}
                              aria-label="参考标杆分"
                              type="number"
                              min={IQ_TEST_LIMITS.referenceScore.min}
                              max={IQ_TEST_LIMITS.referenceScore.max}
                              step={1}
                              className="tabular-nums"
                              placeholder="95"
                              value={caseDraft.referenceScore}
                              disabled={upsertCaseMutation.isPending}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                setCaseDraft((prev) =>
                                  prev ? { ...prev, referenceScore: value } : prev
                                );
                              }}
                            />
                          )}
                        </FormField>

                        <FormField label="低分反例分（0–100）">
                          {(id) => (
                            <Input
                              id={id}
                              aria-label="低分反例标杆分"
                              type="number"
                              min={IQ_TEST_LIMITS.referenceScore.min}
                              max={IQ_TEST_LIMITS.referenceScore.max}
                              step={1}
                              className="tabular-nums"
                              placeholder="30"
                              value={caseDraft.lowReferenceScore}
                              disabled={upsertCaseMutation.isPending}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                setCaseDraft((prev) =>
                                  prev ? { ...prev, lowReferenceScore: value } : prev
                                );
                              }}
                            />
                          )}
                        </FormField>
                      </div>

                      <FormField label="高分参考源码（HTML / SVG，可选，≤128 KiB）">
                        {(id) => (
                          <Textarea
                            id={id}
                            aria-label="参考答案源码"
                            rows={3}
                            className="font-mono text-[11px]"
                            placeholder="粘贴优秀高分参考 HTML/SVG，或从画廊一键设为高分参考"
                            value={caseDraft.referenceArtifactHtml}
                            disabled={upsertCaseMutation.isPending}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCaseDraft((prev) =>
                                prev ? { ...prev, referenceArtifactHtml: value } : prev
                              );
                            }}
                          />
                        )}
                      </FormField>

                      <FormField label="低分反例源码（HTML / SVG，可选，≤128 KiB）">
                        {(id) => (
                          <Textarea
                            id={id}
                            aria-label="低分反例源码"
                            rows={3}
                            className="font-mono text-[11px]"
                            placeholder="粘贴典型低分反例 HTML/SVG，或从画廊一键设为低分反例"
                            value={caseDraft.lowReferenceArtifactHtml}
                            disabled={upsertCaseMutation.isPending}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCaseDraft((prev) =>
                                prev ? { ...prev, lowReferenceArtifactHtml: value } : prev
                              );
                            }}
                          />
                        )}
                      </FormField>
                    </div>
                  ) : null}
                </div>

                {caseValidationError ? (
                  <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                    {caseValidationError}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
                  <div>
                    {!isCreating && selectedCase && !selectedCase.isBuiltin ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="whitespace-nowrap text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                        disabled={deleteCaseMutation.isPending}
                        onClick={() => setDeleteTarget(selectedCase)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        删除题目
                      </Button>
                    ) : null}
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    className="whitespace-nowrap"
                    disabled={Boolean(caseValidationError) || upsertCaseMutation.isPending}
                  >
                    {upsertCaseMutation.isPending ? "保存中…" : "保存题目"}
                  </Button>
                </div>
              </form>
            )}
            </div>
          </div>
        </div>
      </div>

      <Dialog
        open={bankCatalogOpen}
        title="模型指纹参考库目录"
        description="离线参考库按模型家族归类，用于定时与手动指纹验真比对。"
        onOpenChange={setBankCatalogOpen}
        className="max-w-3xl"
      >
        <div className="-mx-5 -my-4">
          <GlobalFingerprintBankTab />
        </div>
      </Dialog>

      <input
        ref={referenceFileInputRef}
        type="file"
        accept=".html,.htm,.svg,text/html,image/svg+xml"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => void handleImportReferenceFile(event)}
      />

      <ConfirmDialog
        open={deleteTarget != null}
        title="确认删除题目"
        description={deleteTarget ? `将删除自定义题目：${deleteTarget.name}` : undefined}
        onClose={() => {
          if (deleteCaseMutation.isPending) return;
          setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
        confirmLabel="确认删除"
        confirmingLabel="删除中…"
        confirming={deleteCaseMutation.isPending}
        confirmVariant="danger"
      />
    </>
  );
}
