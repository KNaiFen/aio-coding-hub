import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, ListChecks, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { CLI_KEYS, cliShortLabel } from "../../constants/clis";
import {
  IQ_REASONING_EFFORT_LABELS,
  IQ_SUITE_MODE_LABELS,
  IQ_TEST_LIMITS,
} from "../../constants/iqTest";
import {
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useIqTestCasesQuery,
} from "../../query/iqTest";
import { providersKeys } from "../../query/keys";
import type {
  IqCaseKind,
  IqClientSimulationMode,
  IqEvalMode,
  IqQuarantineTriggerLevel,
  IqSuiteMode,
} from "../../services/providers/iqTest";
import { providersList, type ProviderSummary } from "../../services/providers/providers";
import { ProviderModelCombobox } from "../../components/providers/ProviderModelCombobox";
import { Button } from "../../ui/Button";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import { RadioButtonGroup } from "./RadioButtonGroup";
import {
  hasControlChar,
  validateQuietHoursPair,
  type IqJudgeModeChoice,
  type UseProviderIqConfigDraftReturn,
} from "./useProviderIqConfigDraft";

const CASE_KIND_TAGS: Record<IqCaseKind, string> = {
  text: "文本",
  visual_html: "画图动效",
  fingerprint: "模型指纹",
};

const EVAL_MODE_TAGS: Record<IqEvalMode, string> = {
  exact: "精确",
  keyword_regex: "关键词",
  llm_judge: "AI 裁判",
  hybrid: "混合",
  fingerprint: "模型指纹",
};

function caseRequiresJudge(evalMode: IqEvalMode): boolean {
  return evalMode === "llm_judge" || evalMode === "hybrid";
}

export type ProviderIqTestSectionProps = {
  mode: "create" | "edit";
  provider: ProviderSummary | null;
  availabilityProbeEnabled: boolean;
  onAvailabilityProbeEnabledChange: (checked: boolean) => void;
  availabilityProbeIntervalMinutes: string;
  onAvailabilityProbeIntervalMinutesChange: (value: string) => void;
  iq: UseProviderIqConfigDraftReturn;
  disabled: boolean;
  active: boolean;
  onOpenIqSuiteManager?: () => void;
  onOpenTestPanel?: (
    provider: ProviderSummary,
    initialTab?: "probe" | "history" | "gallery"
  ) => void;
};

export function ProviderIqTestSection({
  mode,
  provider,
  availabilityProbeEnabled,
  onAvailabilityProbeEnabledChange,
  availabilityProbeIntervalMinutes,
  onAvailabilityProbeIntervalMinutesChange,
  iq,
  disabled,
  active,
  onOpenIqSuiteManager,
  onOpenTestPanel,
}: ProviderIqTestSectionProps) {
  const isEdit = mode === "edit" && provider != null;
  const casesQuery = useIqTestCasesQuery({ enabled: isEdit && active });
  const globalSettingsQuery = useIqGlobalSettingsQuery({ enabled: isEdit && active });
  const syncBankMutation = useIqFingerprintBankSyncMutation();
  const crossCliQueries = useQueries({
    queries: CLI_KEYS.map((cliKey) => ({
      queryKey: providersKeys.list(cliKey),
      queryFn: () => providersList(cliKey),
      enabled: isEdit && active,
    })),
  });

  const [customTargetMode, setCustomTargetMode] = useState(false);
  const targetInputRef = useRef<HTMLInputElement>(null);
  const casesErrorId = useId();
  const judgeProvidersLoading = crossCliQueries.some((q) => q.isLoading);
  const judgeProvidersError = crossCliQueries.some((q) => q.isError);
  const allJudgeProviders = crossCliQueries.flatMap((q) => q.data ?? []);
  const enabledJudgeProviders = allJudgeProviders.filter((item) => item.enabled);

  const retryJudgeProviders = () => {
    for (const query of crossCliQueries) {
      if (query.isError) void query.refetch();
    }
  };

  const cases = useMemo(() => casesQuery.data ?? [], [casesQuery.data]);
  const enabledCases = useMemo(() => cases.filter((item) => item.enabled), [cases]);
  const draft = iq.draft;
  const setFingerprintCaseUuids = iq.setFingerprintCaseUuids;
  useEffect(() => {
    if (!casesQuery.data) return;
    setFingerprintCaseUuids(
      casesQuery.data
        .filter((item) => item.caseKind === "fingerprint")
        .map((item) => item.caseUuid)
    );
  }, [casesQuery.data, setFingerprintCaseUuids]);

  const selectedCaseSet = useMemo(() => new Set(draft?.caseUuids ?? []), [draft?.caseUuids]);
  const disabledSelectedCases = useMemo(
    () => cases.filter((item) => !item.enabled && selectedCaseSet.has(item.caseUuid)),
    [cases, selectedCaseSet]
  );
  const removeDisabledSelectedCases = () => {
    if (disabledSelectedCases.length === 0) return;
    const disabledIds = new Set(disabledSelectedCases.map((item) => item.caseUuid));
    iq.updateDraft((prev) => ({
      ...prev,
      caseUuids: prev.caseUuids.filter((uuid) => !disabledIds.has(uuid)),
    }));
  };
  const selectedCasesRequireJudge = cases.some(
    (item) => selectedCaseSet.has(item.caseUuid) && caseRequiresJudge(item.evalMode)
  );
  const hasSelectedFingerprintCase = cases.some(
    (item) => selectedCaseSet.has(item.caseUuid) && item.caseKind === "fingerprint"
  );

  const bankStatusQuery = useIqFingerprintBankStatusQuery({
    enabled: isEdit && active && Boolean(draft?.enabled) && hasSelectedFingerprintCase,
  });
  const bankStatus = bankStatusQuery.data ?? null;
  const { familyOptions, modelOptions, presetValues } = useMemo(() => {
    const models = bankStatus?.models ?? [];
    const familyMap = new Map<string, string>();
    for (const item of models) {
      if (!familyMap.has(item.family)) {
        familyMap.set(item.family, item.familyName);
      }
    }
    const families = Array.from(familyMap.entries())
      .map(([id, name]) => ({ value: `family:${id}`, label: `家族 · ${name}` }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    const sortedModels = [...models]
      .sort((a, b) => {
        const familyCompare = a.familyName.localeCompare(b.familyName, "zh-CN");
        if (familyCompare !== 0) return familyCompare;
        return a.displayName.localeCompare(b.displayName, "zh-CN");
      })
      .map((item) => ({
        value: `model:${item.id}`,
        label: `${item.displayName} (${item.id})`,
      }));
    const values = new Set<string>([
      ...families.map((item) => item.value),
      ...sortedModels.map((item) => item.value),
    ]);
    return { familyOptions: families, modelOptions: sortedModels, presetValues: values };
  }, [bankStatus?.models]);

  const currentFingerprintTarget = draft?.fingerprintExpectedTarget.trim() ?? "";
  const selectedTargetPreset = customTargetMode
    ? "__custom__"
    : !currentFingerprintTarget
      ? ""
      : presetValues.has(currentFingerprintTarget)
        ? currentFingerprintTarget
        : "__custom__";

  const fingerprintConfidenceRaw = draft?.fingerprintMinConfidence.trim() ?? "";
  const fingerprintConfidenceInvalid =
    draft != null &&
    (!/^\d+$/.test(fingerprintConfidenceRaw) ||
      Number(fingerprintConfidenceRaw) < 50 ||
      Number(fingerprintConfidenceRaw) > 99);

  const fingerprintTargetInvalid =
    currentFingerprintTarget.length > 0 &&
    (new TextEncoder().encode(currentFingerprintTarget).length > 256 ||
      hasControlChar(currentFingerprintTarget));

  const handleSyncBankInline = async () => {
    if (syncBankMutation.isPending) return;
    try {
      const status = await syncBankMutation.mutateAsync(false);
      toast(status.ready ? "参考指纹库已同步" : "参考指纹库未就绪");
    } catch (error) {
      toast(`同步参考指纹库失败：${formatUnknownError(error)}`);
    }
  };
  const quietHoursValidation = draft
    ? validateQuietHoursPair(draft.quietHoursStart, draft.quietHoursEnd)
    : null;
  const quietHoursError =
    quietHoursValidation && !quietHoursValidation.ok ? quietHoursValidation.message : null;
  const hasQuietHoursValue = Boolean(
    draft && (draft.quietHoursStart.trim() || draft.quietHoursEnd.trim())
  );
  const dailyMaxRunsRaw = draft?.dailyMaxRuns.trim() ?? "";
  const dailyMaxRunsInvalid =
    draft != null &&
    (!/^-?\d+$/.test(dailyMaxRunsRaw) ||
      Number(dailyMaxRunsRaw) < IQ_TEST_LIMITS.dailyMaxRuns.min ||
      Number(dailyMaxRunsRaw) > IQ_TEST_LIMITS.dailyMaxRuns.max);

  const globalJudgeUuid = globalSettingsQuery.data?.defaultJudgeProviderUuid?.trim() || null;
  const globalJudgeModel = globalSettingsQuery.data?.defaultJudgeModel?.trim() || null;
  const resolvedGlobalJudgeProvider = globalJudgeUuid
    ? (allJudgeProviders.find((item) => item.provider_uuid === globalJudgeUuid) ?? null)
    : null;
  const globalJudgeDisplay = globalSettingsQuery.isLoading
    ? "加载中…"
    : globalSettingsQuery.isError
      ? "读取失败"
      : !globalJudgeUuid
        ? "未配置"
        : resolvedGlobalJudgeProvider
          ? `${cliShortLabel(resolvedGlobalJudgeProvider.cli_key)} · ${resolvedGlobalJudgeProvider.name}${
              resolvedGlobalJudgeProvider.enabled ? "" : "（已停用）"
            }${globalJudgeModel ? `（${globalJudgeModel}）` : ""}`
          : `${globalJudgeUuid.slice(0, 8)}…${globalJudgeModel ? `（${globalJudgeModel}）` : ""}`;

  const customJudgeUuid = draft?.judgeMode === "custom" ? draft.judgeProviderUuid.trim() : "";
  const selectedCustomJudgeProvider = customJudgeUuid
    ? (enabledJudgeProviders.find((item) => item.provider_uuid === customJudgeUuid) ?? null)
    : null;
  const isSelfJudge =
    provider != null &&
    Boolean(isEdit && draft?.judgeMode === "custom" && customJudgeUuid) &&
    customJudgeUuid === provider.provider_uuid;

  const hasValidEffectiveJudge = (() => {
    if (!draft) return true;
    if (draft.judgeMode === "custom") {
      if (!customJudgeUuid) return false;
      if (!judgeProvidersLoading && !judgeProvidersError) {
        return selectedCustomJudgeProvider != null;
      }
      return true;
    }
    if (globalSettingsQuery.isLoading || globalSettingsQuery.isError) return true;
    if (!globalJudgeUuid) return false;
    if (!judgeProvidersLoading && !judgeProvidersError) {
      return Boolean(resolvedGlobalJudgeProvider?.enabled);
    }
    return true;
  })();

  const showMissingJudgeWarning =
    Boolean(draft?.enabled) && selectedCasesRequireJudge && !hasValidEffectiveJudge;

  const toggleCase = (caseUuid: string, checked: boolean) => {
    iq.updateDraft((prev) => {
      const next = new Set(prev.caseUuids);
      if (checked) {
        next.add(caseUuid);
      } else {
        next.delete(caseUuid);
      }
      return { ...prev, caseUuids: Array.from(next) };
    });
  };

  const hasQuickActions =
    isEdit && (onOpenIqSuiteManager != null || onOpenTestPanel != null);

  return (
    <div className="space-y-5">
      {/* 上区：定时可用性探测 */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">定时可用性探测</h3>
          </div>
          <Switch
            checked={availabilityProbeEnabled}
            onCheckedChange={onAvailabilityProbeEnabledChange}
            disabled={disabled}
            aria-label="启用定时可用性测试"
          />
        </div>

        <FormField label="探测间隔" group>
          <div className="flex min-w-0 items-center gap-2">
            <Input
              aria-label="定时可用性测试间隔"
              type="number"
              min="1"
              max="1440"
              step="1"
              value={availabilityProbeIntervalMinutes}
              onChange={(event) =>
                onAvailabilityProbeIntervalMinutesChange(event.currentTarget.value)
              }
              disabled={disabled || !availabilityProbeEnabled}
              className="w-28 tabular-nums"
            />
            <span className="whitespace-nowrap text-xs text-muted-foreground">分钟</span>
          </div>
        </FormField>
      </section>

      {/* 下区：定时智商测试与降智熔断 */}
      <section className="space-y-4 border-t border-line-subtle pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">定时智商测试与降智熔断</h3>
          </div>
          {isEdit && draft ? (
            <Switch
              checked={draft.enabled}
              onCheckedChange={(checked) => iq.updateDraft((prev) => ({ ...prev, enabled: checked }))}
              disabled={disabled}
              aria-label="启用定时智商测试"
            />
          ) : null}
        </div>

        {!isEdit ? (
          <div className="rounded-md border border-dashed border-line-subtle px-3.5 py-3 text-xs text-muted-foreground">
            先创建并保存供应商，即可开启定时智商测试与降智熔断。
          </div>
        ) : iq.isLoading && !draft ? (
          <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
            <Spinner size="sm" />
            <span>正在加载智商测试配置…</span>
          </div>
        ) : iq.error && !draft ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/30 bg-rose-50/70 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/20 dark:text-rose-300"
          >
            <span>配置读取失败：{formatUnknownError(iq.error)}</span>
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled || iq.isFetching}
              onClick={() => void iq.refetch()}
            >
              重试
            </Button>
          </div>
        ) : draft ? (
          draft.enabled ? (
            <div className="space-y-4 animate-in fade-in-0 duration-150 motion-reduce:animate-none">
                {/* 频率与目标模型 */}
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField
                    label="正常间隔（分钟）"
                    hint={`${IQ_TEST_LIMITS.normalIntervalMinutes.min}–${IQ_TEST_LIMITS.normalIntervalMinutes.max}`}
                  >
                    {(id, hintId) => (
                      <Input
                        id={id}
                        aria-describedby={hintId}
                        aria-label="智商测试正常间隔"
                        type="number"
                        min={IQ_TEST_LIMITS.normalIntervalMinutes.min}
                        max={IQ_TEST_LIMITS.normalIntervalMinutes.max}
                        step={1}
                        value={draft.normalIntervalMinutes}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          iq.updateDraft((prev) => ({ ...prev, normalIntervalMinutes: value }));
                        }}
                        disabled={disabled}
                        className="tabular-nums"
                      />
                    )}
                  </FormField>

                  <FormField
                    label="异常高频复测（分钟）"
                    hint={`${IQ_TEST_LIMITS.abnormalIntervalMinutes.min}–${IQ_TEST_LIMITS.abnormalIntervalMinutes.max}`}
                  >
                    {(id, hintId) => (
                      <Input
                        id={id}
                        aria-describedby={hintId}
                        aria-label="智商测试异常复测间隔"
                        type="number"
                        min={IQ_TEST_LIMITS.abnormalIntervalMinutes.min}
                        max={IQ_TEST_LIMITS.abnormalIntervalMinutes.max}
                        step={1}
                        value={draft.abnormalIntervalMinutes}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          iq.updateDraft((prev) => ({ ...prev, abnormalIntervalMinutes: value }));
                        }}
                        disabled={disabled}
                        className="tabular-nums"
                      />
                    )}
                  </FormField>

                  <FormField label="目标测试模型" className="sm:col-span-2 lg:col-span-1">
                    {(id) => (
                      <ProviderModelCombobox
                        id={id}
                        ariaLabel="智商测试目标模型"
                        provider={provider}
                        allProviders={allJudgeProviders}
                        extraSuggestedModels={[provider?.availability_test_model]}
                        value={draft.testModel}
                        onChange={(value) => {
                          iq.updateDraft((prev) => ({ ...prev, testModel: value }));
                        }}
                        placeholder="留空沿用默认测试模型"
                        disabled={disabled}
                      />
                    )}
                  </FormField>
                </div>

                {/* 客户端模拟、思考档位、每日上限与静音时段 */}
                <div className="space-y-3.5 border-t border-line-subtle/70 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="text-[13px] font-medium text-foreground">客户端模拟模式</span>
                      <p className="text-[11.5px] text-muted-foreground">
                        仅补充非认证客户端特征，不覆写 OAuth 鉴权头。
                      </p>
                    </div>
                    <RadioButtonGroup<IqClientSimulationMode>
                      ariaLabel="客户端模拟模式"
                      size="compact"
                      fullWidth={false}
                      value={draft.clientSimulationMode}
                      onChange={(clientSimulationMode) =>
                        iq.updateDraft((prev) => ({ ...prev, clientSimulationMode }))
                      }
                      disabled={disabled}
                      items={[
                        { value: "standard", label: "标准 API" },
                        { value: "match_cli", label: "模拟真实 CLI" },
                      ]}
                    />
                  </div>

                  <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
                    <FormField label="思考档位">
                      {(id) => (
                        <Select
                          id={id}
                          aria-label="智商测试思考档位"
                          value={draft.reasoningEffort}
                          disabled={disabled}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            iq.updateDraft((prev) => ({ ...prev, reasoningEffort: value }));
                          }}
                        >
                          <option value="">跟随默认</option>
                          {IQ_TEST_LIMITS.reasoningEfforts.map((effort) => (
                            <option key={effort} value={effort}>
                              {effort}（{IQ_REASONING_EFFORT_LABELS[effort]}）
                            </option>
                          ))}
                        </Select>
                      )}
                    </FormField>

                    <FormField
                      label="每日自动上限"
                      hint={`${IQ_TEST_LIMITS.dailyMaxRuns.min}–${IQ_TEST_LIMITS.dailyMaxRuns.max} · 0 不限`}
                    >
                      {(id, hintId) => (
                        <Input
                          id={id}
                          aria-describedby={hintId}
                          aria-label="每日自动测试上限"
                          aria-invalid={dailyMaxRunsInvalid}
                          type="number"
                          min={IQ_TEST_LIMITS.dailyMaxRuns.min}
                          max={IQ_TEST_LIMITS.dailyMaxRuns.max}
                          step={1}
                          value={draft.dailyMaxRuns}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            iq.updateDraft((prev) => ({ ...prev, dailyMaxRuns: value }));
                          }}
                          disabled={disabled}
                          className="tabular-nums"
                        />
                      )}
                    </FormField>

                    <FormField
                      label="夜间静音时段"
                      hint="24h HH:MM · 支持跨午夜"
                      group
                      className="sm:col-span-2 lg:col-span-1"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Input
                          aria-label="静音时段开始时间"
                          aria-invalid={Boolean(quietHoursError)}
                          mono
                          maxLength={5}
                          placeholder="23:00"
                          value={draft.quietHoursStart}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            iq.updateDraft((prev) => ({ ...prev, quietHoursStart: value }));
                          }}
                          disabled={disabled}
                          className="min-w-0 flex-1 tabular-nums"
                        />
                        <span className="shrink-0 text-xs text-muted-foreground">–</span>
                        <Input
                          aria-label="静音时段结束时间"
                          aria-invalid={Boolean(quietHoursError)}
                          mono
                          maxLength={5}
                          placeholder="07:00"
                          value={draft.quietHoursEnd}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            iq.updateDraft((prev) => ({ ...prev, quietHoursEnd: value }));
                          }}
                          disabled={disabled}
                          className="min-w-0 flex-1 tabular-nums"
                        />
                        {hasQuietHoursValue ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label="清空夜间静音时段"
                            title="清空静音时段"
                            disabled={disabled}
                            onClick={() =>
                              iq.updateDraft((prev) => ({
                                ...prev,
                                quietHoursStart: "",
                                quietHoursEnd: "",
                              }))
                            }
                            className="h-8 w-8 shrink-0 px-0 text-muted-foreground hover:text-foreground"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        ) : null}
                      </div>
                    </FormField>
                  </div>

                  <p className="text-[11.5px] text-muted-foreground">
                    每日上限与静音时段仅限制自动调度，手动运行与原条件复测不受限。
                  </p>

                  {dailyMaxRunsInvalid ? (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                      每日自动上限必须为 {IQ_TEST_LIMITS.dailyMaxRuns.min}–
                      {IQ_TEST_LIMITS.dailyMaxRuns.max} 次（0 表示不限）。
                    </p>
                  ) : null}
                  {quietHoursError ? (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                      {quietHoursError}
                    </p>
                  ) : null}
                </div>

                {/* 题组模式与题库勾选 */}
                <div className="space-y-2.5 border-t border-line-subtle/70 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-foreground">测试题组</span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        已选 {draft.caseUuids.length} 题
                      </span>
                    </div>
                    <RadioButtonGroup<IqSuiteMode>
                      ariaLabel="题组执行模式"
                      size="compact"
                      fullWidth={false}
                      value={draft.suiteMode}
                      onChange={(suiteMode) =>
                        iq.updateDraft((prev) => ({ ...prev, suiteMode }))
                      }
                      disabled={disabled}
                      items={[
                        { value: "all", label: IQ_SUITE_MODE_LABELS.all },
                        { value: "round_robin", label: IQ_SUITE_MODE_LABELS.round_robin },
                      ]}
                    />
                  </div>

                  {casesQuery.isLoading ? (
                    <div className="flex items-center gap-2 border-y border-line-subtle py-3 text-xs text-muted-foreground">
                      <Spinner size="sm" />
                      <span>正在加载题库…</span>
                    </div>
                  ) : casesQuery.isError ? (
                    <div
                      id={casesErrorId}
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 border-y border-rose-500/30 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                    >
                      <span>题库读取失败：{formatUnknownError(casesQuery.error)}</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={disabled || casesQuery.isFetching}
                        onClick={() => void casesQuery.refetch()}
                      >
                        重试
                      </Button>
                    </div>
                  ) : enabledCases.length === 0 ? (
                    <div className="border-y border-dashed border-line-subtle py-3 text-xs text-muted-foreground">
                      题库暂无已启用题目，可在题库管理中启用内置或自定义题目。
                    </div>
                  ) : (
                    <div
                      role="group"
                      aria-label="智商测试题勾选列表"
                      className="divide-y divide-line-subtle/60 border-y border-line-subtle"
                    >
                      {enabledCases.map((item) => {
                        const checked = selectedCaseSet.has(item.caseUuid);
                        return (
                          <label
                            key={item.caseUuid}
                            className={cn(
                              "flex items-center justify-between gap-3 px-2 py-2 transition-colors",
                              disabled
                                ? "cursor-not-allowed opacity-55"
                                : "cursor-pointer hover:bg-state-hover/55"
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                aria-label={item.name}
                                checked={checked}
                                disabled={disabled}
                                onChange={(event) =>
                                  toggleCase(item.caseUuid, event.currentTarget.checked)
                                }
                                className="h-3.5 w-3.5 shrink-0 rounded border-line accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
                              />
                              <span className="truncate text-[13px] font-medium text-foreground">
                                {item.name}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              <span className="whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                {CASE_KIND_TAGS[item.caseKind]}
                              </span>
                              {item.caseKind === "fingerprint" && item.evalMode === "fingerprint" ? null : (
                                <span className="whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                  {EVAL_MODE_TAGS[item.evalMode]}
                                </span>
                              )}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {disabledSelectedCases.length > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-50/60 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
                      <span className="min-w-0 flex-1">
                        历史绑定中包含 {disabledSelectedCases.length} 道已停用题目（
                        {disabledSelectedCases.map((item) => item.name).join("、")}
                        ），运行时不会执行。
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 shrink-0 whitespace-nowrap px-2 text-[11px]"
                        disabled={disabled}
                        onClick={removeDisabledSelectedCases}
                      >
                        一键移除
                      </Button>
                    </div>
                  ) : null}

                  {draft.caseUuids.length === 0 ? (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                      启用定时智商测试时至少选择 1 道测试题。
                    </p>
                  ) : null}
                </div>

                {/* 模型指纹校验目标（仅勾选指纹题时展开） */}
                {hasSelectedFingerprintCase ? (
                  <div
                    data-testid="fingerprint-target-section"
                    className="space-y-3 border-t border-line-subtle/70 pt-4 animate-in fade-in-0 duration-150 motion-reduce:animate-none"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-foreground">
                        模型指纹校验目标
                      </span>
                      {bankStatusQuery.isSuccess && bankStatus !== null && !bankStatus.ready ? (
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-amber-700 dark:text-amber-300">
                          <span>参考库未同步，可手填目标或先同步</span>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-6 whitespace-nowrap px-2 text-[11px]"
                            disabled={disabled || syncBankMutation.isPending}
                            onClick={() => void handleSyncBankInline()}
                          >
                            {syncBankMutation.isPending ? (
                              <>
                                <span aria-hidden="true" className="inline-flex">
                                  <Spinner size="sm" />
                                </span>
                                同步中…
                              </>
                            ) : (
                              <>
                                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                                同步参考库
                              </>
                            )}
                          </Button>
                        </div>
                      ) : bankStatusQuery.isLoading ? (
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          <Spinner size="sm" />
                          <span>加载参考库…</span>
                        </span>
                      ) : null}
                    </div>

                    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_148px]">
                      <FormField label="预期底层家族 / 模型">
                        {(id) => (
                          <Select
                            id={id}
                            aria-label="预期底层家族或模型预设"
                            value={selectedTargetPreset}
                            disabled={disabled}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              if (value === "__custom__") {
                                setCustomTargetMode(true);
                                targetInputRef.current?.focus();
                                return;
                              }
                              setCustomTargetMode(false);
                              iq.setFingerprintExpectedTarget(value);
                            }}
                          >
                            <option value="">仅观测不判降智（留空）</option>
                            {familyOptions.length > 0 ? (
                              <optgroup label="按家族匹配">
                                {familyOptions.map((option) => (
                                  <option key={option.value} value={option.value}>
                                    {option.label}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null}
                            {modelOptions.length > 0 ? (
                              <optgroup label="按模型匹配">
                                {modelOptions.map((option) => (
                                  <option key={option.value} value={option.value}>
                                    {option.label}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null}
                            <option value="__custom__">自定义输入</option>
                          </Select>
                        )}
                      </FormField>

                      <FormField label="目标值（可手填微调）">
                        {(id) => (
                          <Input
                            ref={targetInputRef}
                            id={id}
                            mono
                            aria-label="预期底层家族或模型"
                            aria-invalid={fingerprintTargetInvalid}
                            value={draft.fingerprintExpectedTarget}
                            placeholder="如 family:claude 或 model:claude-sonnet-4"
                            disabled={disabled}
                            onChange={(event) => {
                              setCustomTargetMode(true);
                              iq.setFingerprintExpectedTarget(event.currentTarget.value);
                            }}
                          />
                        )}
                      </FormField>

                      <FormField label="最低置信度门槛（%）" hint="50–99">
                        {(id, hintId) => (
                          <div className="flex items-center gap-1.5">
                            <Input
                              id={id}
                              aria-describedby={hintId}
                              aria-label="指纹最低置信度门槛"
                              aria-invalid={fingerprintConfidenceInvalid}
                              type="number"
                              min={50}
                              max={99}
                              step={1}
                              value={draft.fingerprintMinConfidence}
                              disabled={disabled}
                              className="w-24 tabular-nums"
                              onChange={(event) =>
                                iq.setFingerprintMinConfidence(event.currentTarget.value)
                              }
                            />
                            <span className="shrink-0 font-mono text-xs text-muted-foreground">
                              %
                            </span>
                          </div>
                        )}
                      </FormField>
                    </div>

                    <p className="text-[11.5px] text-muted-foreground">
                      低于门槛或未配预期时仅标待复核，不触发熔断。
                    </p>

                    {fingerprintTargetInvalid ? (
                      <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                        预期模型或家族目标不能超过 256 字节，且不能包含控制字符。
                      </p>
                    ) : null}
                    {fingerprintConfidenceInvalid ? (
                      <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                        最低置信度门槛必须为 50–99 的整数。
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {/* 可信裁判模型 */}
                <div className="space-y-3 border-t border-line-subtle/70 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-foreground">可信裁判模型</span>
                    <RadioButtonGroup<IqJudgeModeChoice>
                      ariaLabel="可信裁判来源"
                      size="compact"
                      fullWidth={false}
                      value={draft.judgeMode}
                      onChange={(judgeMode) =>
                        iq.updateDraft((prev) => ({ ...prev, judgeMode }))
                      }
                      disabled={disabled}
                      items={[
                        { value: "inherit", label: "继承全局默认" },
                        { value: "custom", label: "指定裁判供应商" },
                      ]}
                    />
                  </div>

                  {draft.judgeMode === "inherit" ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle/60 pb-2 text-xs">
                      <span className="text-muted-foreground">当前全局默认裁判</span>
                      <span className="font-medium text-foreground">{globalJudgeDisplay}</span>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <FormField label="裁判供应商">
                          {(id) => (
                            <Select
                              id={id}
                              aria-label="智商裁判供应商"
                              value={draft.judgeProviderUuid}
                              disabled={disabled || judgeProvidersLoading}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                iq.updateDraft((prev) => ({ ...prev, judgeProviderUuid: value }));
                              }}
                            >
                              <option value="">
                                {judgeProvidersLoading ? "正在加载供应商…" : "请选择裁判供应商…"}
                              </option>
                              {enabledJudgeProviders.map((item) => (
                                <option key={item.provider_uuid} value={item.provider_uuid}>
                                  {cliShortLabel(item.cli_key)} · {item.name}
                                  {provider && item.provider_uuid === provider.provider_uuid
                                    ? "（当前供应商）"
                                    : ""}
                                </option>
                              ))}
                              {customJudgeUuid && !selectedCustomJudgeProvider ? (
                                <option value={customJudgeUuid}>
                                  已停用或不存在（{customJudgeUuid.slice(0, 8)}…）
                                </option>
                              ) : null}
                            </Select>
                          )}
                        </FormField>

                        <FormField label="裁判模型">
                          {(id) => (
                            <ProviderModelCombobox
                              id={id}
                              ariaLabel="智商裁判模型"
                              provider={selectedCustomJudgeProvider}
                              allProviders={allJudgeProviders}
                              value={draft.judgeModel}
                              onChange={(value) => {
                                iq.updateDraft((prev) => ({ ...prev, judgeModel: value }));
                              }}
                              placeholder="留空沿用该供应商默认模型"
                              disabled={disabled}
                            />
                          )}
                        </FormField>
                      </div>

                      {judgeProvidersError ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300">
                          <span>部分 CLI 供应商列表读取失败，下拉候选可能不完整。</span>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={disabled}
                            onClick={retryJudgeProviders}
                          >
                            重试
                          </Button>
                        </div>
                      ) : null}

                      {isSelfJudge ? (
                        <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>已选中当前供应商自身作为裁判，降智时可能影响评判准确度。</span>
                        </p>
                      ) : null}
                    </div>
                  )}

                  {showMissingJudgeWarning ? (
                    <p
                      role="status"
                      className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>已勾选需要 AI 裁判的题目，但当前未配置有效裁判。</span>
                    </p>
                  ) : null}
                </div>

                {/* 降智自动熔断联动 */}
                <div className="space-y-3 border-t border-line-subtle/70 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-foreground">降智自动熔断</span>
                    <Switch
                      checked={draft.quarantineEnabled}
                      onCheckedChange={(quarantineEnabled) =>
                        iq.updateDraft((prev) => ({ ...prev, quarantineEnabled }))
                      }
                      disabled={disabled}
                      aria-label="启用降智自动熔断"
                    />
                  </div>

                  {draft.quarantineEnabled ? (
                    <div className="grid gap-3 sm:grid-cols-3 animate-in fade-in-0 duration-150 motion-reduce:animate-none">
                      <FormField label="触发级别">
                        {(id) => (
                          <Select
                            id={id}
                            aria-label="降智熔断触发级别"
                            value={draft.quarantineTriggerLevel}
                            disabled={disabled}
                            onChange={(event) => {
                              const value = event.currentTarget.value as IqQuarantineTriggerLevel;
                              iq.updateDraft((prev) => ({ ...prev, quarantineTriggerLevel: value }));
                            }}
                          >
                            <option value="fail_only">仅确认降智</option>
                            <option value="degraded_or_fail">疑似或确认降智</option>
                          </Select>
                        )}
                      </FormField>

                      <FormField
                        label="连续异常次数"
                        hint={`${IQ_TEST_LIMITS.quarantineConsecutiveFailures.min}–${IQ_TEST_LIMITS.quarantineConsecutiveFailures.max}`}
                      >
                        {(id, hintId) => (
                          <Input
                            id={id}
                            aria-describedby={hintId}
                            aria-label="连续异常次数"
                            type="number"
                            min={IQ_TEST_LIMITS.quarantineConsecutiveFailures.min}
                            max={IQ_TEST_LIMITS.quarantineConsecutiveFailures.max}
                            step={1}
                            value={draft.quarantineConsecutiveFailures}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              iq.updateDraft((prev) => ({
                                ...prev,
                                quarantineConsecutiveFailures: value,
                              }));
                            }}
                            disabled={disabled}
                            className="tabular-nums"
                          />
                        )}
                      </FormField>

                      <FormField label="最长兜底时长（分钟）" hint="0 表示持续至恢复">
                        {(id, hintId) => (
                          <Input
                            id={id}
                            aria-describedby={hintId}
                            aria-label="熔断最长兜底时长"
                            type="number"
                            min={IQ_TEST_LIMITS.quarantineMaxDurationMinutes.min}
                            max={IQ_TEST_LIMITS.quarantineMaxDurationMinutes.max}
                            step={1}
                            value={draft.quarantineMaxDurationMinutes}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              iq.updateDraft((prev) => ({
                                ...prev,
                                quarantineMaxDurationMinutes: value,
                              }));
                            }}
                            disabled={disabled}
                            className="tabular-nums"
                          />
                        )}
                      </FormField>
                    </div>
                  ) : null}
                </div>
              </div>
          ) : null
        ) : null}

        {hasQuickActions ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle/70 pt-3.5">
            {onOpenIqSuiteManager ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="whitespace-nowrap"
                disabled={disabled}
                onClick={onOpenIqSuiteManager}
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                管理题库与默认裁判
              </Button>
            ) : null}
            {onOpenTestPanel && provider ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="whitespace-nowrap"
                disabled={disabled}
                onClick={() => onOpenTestPanel(provider, "gallery")}
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                打开测试与画廊
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
