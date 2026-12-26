import {
  IQ_TEST_CAPTURE_REQUEST_EVENT,
  IQ_TEST_PROGRESS_EVENT_NAME,
  IQ_TEST_UPDATED_EVENT,
} from "../../constants/iqTest";
import {
  commands,
  type ActiveIqRunSnapshot,
  type GlobalIqArtifactView,
  type GlobalIqRunSummary,
  type IqFingerprintBankStatus,
  type IqGlobalSettings,
  type IqGlobalSettingsInput,
  type IqRunProgressEvent,
  type IqTestCase,
  type IqTestCaseUpsertInput,
  type IqTestUpdatedEvent,
  type IqVisualCaptureRequestEvent,
  type IqVisualCaptureResult,
  type ProviderIqArtifactView,
  type ProviderIqConfig,
  type ProviderIqConfigInput,
  type ProviderIqFingerprintRunDetail,
  type ProviderIqFingerprintRunInput,
  type ProviderIqRunDetail,
  type ProviderIqRunSummary,
  type ProviderIqTimeline,
  type ProviderIqUsageSummary,
} from "../../generated/bindings";
import { listenDesktopEvent } from "../desktop/event";
import { invokeGeneratedIpc } from "../generatedIpc";

export type {
  ActiveIqRunSnapshot,
  GlobalIqArtifactView,
  GlobalIqRunSummary,
  InlinePngImage,
  IqArtifactKind,
  IqBucketState,
  IqCaseFingerprintResult,
  IqCaseKind,
  IqCaseResult,
  IqClientSimulationMode,
  IqEvalMode,
  IqFingerprintBankModelOption,
  IqFingerprintBankStatus,
  IqGlobalSettings,
  IqGlobalSettingsInput,
  IqJudgeMode,
  IqQuarantineTriggerLevel,
  IqRunProgressEvent,
  IqSuiteMode,
  IqTestCase,
  IqTestCaseUpsertInput,
  IqTokenUsage,
  IqTestUpdatedEvent,
  IqTriggerSource,
  IqVerdict,
  IqVisualCaptureRequestEvent,
  IqVisualCaptureResult,
  ProviderIqArtifactView,
  ProviderIqBucket,
  ProviderIqConfig,
  ProviderIqConfigInput,
  ProviderIqFingerprintCandidate,
  ProviderIqFingerprintDecision,
  ProviderIqFingerprintRunDetail,
  ProviderIqFingerprintRunInput,
  ProviderIqFingerprintSample,
  ProviderIqRunDetail,
  ProviderIqRunSummary,
  ProviderIqTimeline,
  ProviderIqUsageSummary,
} from "../../generated/bindings";

export function normalizeOptionalText(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

export function iqTestCasesList() {
  return invokeGeneratedIpc<IqTestCase[]>({
    title: "读取智商题库失败",
    cmd: "iq_test_cases_list",
    invoke: () => commands.iqTestCasesList(),
  });
}

export function iqTestCaseUpsert(input: IqTestCaseUpsertInput) {
  return invokeGeneratedIpc<IqTestCase>({
    title: "保存智商测试题失败",
    cmd: "iq_test_case_upsert",
    invoke: () => commands.iqTestCaseUpsert(input),
  });
}

export function iqTestCaseDelete(caseUuid: string) {
  return invokeGeneratedIpc<boolean>({
    title: "删除智商测试题失败",
    cmd: "iq_test_case_delete",
    invoke: () => commands.iqTestCaseDelete(caseUuid),
  });
}

export type IqReferenceRole = "high" | "low";

export function iqTestCaseSetReference(
  caseUuid: string,
  referenceArtifactHtml: string | null,
  referenceScore: number | null,
  referenceRole: IqReferenceRole | null = null
) {
  return invokeGeneratedIpc<IqTestCase>({
    title: "更新画图参考答案失败",
    cmd: "iq_test_case_set_reference",
    invoke: () =>
      commands.iqTestCaseSetReference(
        caseUuid,
        normalizeOptionalText(referenceArtifactHtml),
        referenceScore,
        referenceRole
      ),
  });
}

export function iqGlobalSettingsGet() {
  return invokeGeneratedIpc<IqGlobalSettings>({
    title: "读取智商测试全局设置失败",
    cmd: "iq_global_settings_get",
    invoke: () => commands.iqGlobalSettingsGet(),
  });
}

export function iqGlobalSettingsSet(input: IqGlobalSettingsInput) {
  const normalized = {
    ...input,
    defaultJudgeProviderUuid: normalizeOptionalText(input.defaultJudgeProviderUuid),
    defaultJudgeModel: normalizeOptionalText(input.defaultJudgeModel),
  };
  return invokeGeneratedIpc<IqGlobalSettings>({
    title: "保存智商测试全局设置失败",
    cmd: "iq_global_settings_set",
    invoke: () => commands.iqGlobalSettingsSet(normalized),
  });
}

export function providerIqConfigGet(providerId: number) {
  return invokeGeneratedIpc<ProviderIqConfig>({
    title: "读取供应商智商测试配置失败",
    cmd: "provider_iq_config_get",
    invoke: () => commands.providerIqConfigGet(providerId),
  });
}

export function providerIqConfigSet(input: ProviderIqConfigInput) {
  const normalized = {
    ...input,
    testModel: normalizeOptionalText(input.testModel),
    fingerprintExpectedTarget: normalizeOptionalText(input.fingerprintExpectedTarget),
    judgeProviderUuid: normalizeOptionalText(input.judgeProviderUuid),
    judgeModel: normalizeOptionalText(input.judgeModel),
    quietHoursStart: normalizeOptionalText(input.quietHoursStart),
    quietHoursEnd: normalizeOptionalText(input.quietHoursEnd),
    reasoningEffort: normalizeOptionalText(input.reasoningEffort),
  };
  return invokeGeneratedIpc<ProviderIqConfig>({
    title: "保存供应商智商测试配置失败",
    cmd: "provider_iq_config_set",
    invoke: () => commands.providerIqConfigSet(normalized),
  });
}

export function providerIqRunNow(
  providerId: number,
  caseUuids: string[] | null = null,
  modelOverride: string | null = null,
  reasoningEffortOverride: string | null = null
) {
  return invokeGeneratedIpc<ProviderIqRunDetail>({
    title: "运行智商测试失败",
    cmd: "provider_iq_run_now",
    invoke: () =>
      commands.providerIqRunNow(
        providerId,
        caseUuids,
        normalizeOptionalText(modelOverride),
        normalizeOptionalText(reasoningEffortOverride)
      ),
  });
}

export function providerIqTimelinesGet(providerIds: number[], bucketCount: number) {
  return invokeGeneratedIpc<ProviderIqTimeline[]>({
    title: "读取智商时间线失败",
    cmd: "provider_iq_timelines_get",
    invoke: () => commands.providerIqTimelinesGet(providerIds, bucketCount),
  });
}

export function providerIqRunsList(
  providerId: number,
  limit: number | null = null,
  verdictFilter: string | null = null
) {
  return invokeGeneratedIpc<ProviderIqRunSummary[]>({
    title: "读取智商测试历史失败",
    cmd: "provider_iq_runs_list",
    invoke: () =>
      commands.providerIqRunsList(providerId, limit, normalizeOptionalText(verdictFilter)),
  });
}

export function providerIqRunDetailGet(runId: number) {
  return invokeGeneratedIpc<ProviderIqRunDetail>({
    title: "读取智商测试详情失败",
    cmd: "provider_iq_run_detail_get",
    invoke: () => commands.providerIqRunDetailGet(runId),
  });
}

export type GlobalIqArtifactsParams = {
  cliKey?: string | null;
  providerId?: number | null;
  limit?: number | null;
};

export type GlobalIqRunsParams = GlobalIqArtifactsParams & { verdictFilter?: string | null };

export function iqRunsListAll({
  cliKey = null,
  providerId = null,
  verdictFilter = null,
  limit = null,
}: GlobalIqRunsParams = {}) {
  return invokeGeneratedIpc<GlobalIqRunSummary[]>({
    title: "读取全局智商测试历史失败",
    cmd: "iq_runs_list_all",
    invoke: () =>
      commands.iqRunsListAll(
        normalizeOptionalText(cliKey),
        providerId,
        normalizeOptionalText(verdictFilter),
        limit
      ),
  });
}

export async function iqActiveRunsSnapshot(): Promise<ActiveIqRunSnapshot[]> {
  if (!hasIqDesktopRuntime()) return [];
  return invokeGeneratedIpc<ActiveIqRunSnapshot[]>({
    title: "读取进行中的智商测试失败",
    cmd: "iq_active_runs_snapshot",
    invoke: () => commands.iqActiveRunsSnapshot(),
  });
}

export function providerIqArtifactsList(providerId: number, limit: number | null = null) {
  return invokeGeneratedIpc<ProviderIqArtifactView[]>({
    title: "读取智商测试画作失败",
    cmd: "provider_iq_artifacts_list",
    invoke: () => commands.providerIqArtifactsList(providerId, limit),
  });
}

export function iqArtifactsListAll({
  cliKey = null,
  providerId = null,
  limit = null,
}: GlobalIqArtifactsParams = {}) {
  return invokeGeneratedIpc<GlobalIqArtifactView[]>({
    title: "读取全局智商测试画作失败",
    cmd: "iq_artifacts_list_all",
    invoke: () => commands.iqArtifactsListAll(normalizeOptionalText(cliKey), providerId, limit),
  });
}

export function providerIqQuarantineClear(providerId: number) {
  return invokeGeneratedIpc<boolean>({
    title: "解除智商熔断失败",
    cmd: "provider_iq_quarantine_clear",
    invoke: () => commands.providerIqQuarantineClear(providerId),
  });
}

export function providerIqArtifactPreviewUrlGet(artifactId: number) {
  return invokeGeneratedIpc<string>({
    title: "获取画作预览地址失败",
    cmd: "provider_iq_artifact_preview_url_get",
    invoke: () => commands.providerIqArtifactPreviewUrlGet(artifactId),
  });
}

export function iqTestCaptureSubmit(jobId: string, result: IqVisualCaptureResult) {
  return invokeGeneratedIpc<boolean>({
    title: "提交智商测试截帧失败",
    cmd: "iq_test_capture_submit",
    invoke: () => commands.iqTestCaptureSubmit(jobId, result),
  });
}

function hasIqDesktopRuntime() {
  return "__TAURI_INTERNALS__" in globalThis;
}

function requireIqDesktopRuntime() {
  if (!hasIqDesktopRuntime()) throw new Error("此操作需要在桌面应用中执行");
}

export async function providerIqRunRetest(runId: number) {
  requireIqDesktopRuntime();
  return invokeGeneratedIpc<ProviderIqRunDetail>({
    title: "复测智商测试记录失败",
    cmd: "provider_iq_run_retest",
    invoke: () => commands.providerIqRunRetest(runId),
  });
}

export async function providerIqRunSetProtected(runId: number, isProtected: boolean) {
  requireIqDesktopRuntime();
  return invokeGeneratedIpc<boolean>({
    title: "更新智商测试记录保护状态失败",
    cmd: "provider_iq_run_set_protected",
    invoke: () => commands.providerIqRunSetProtected(runId, isProtected),
  });
}

export async function providerIqArtifactSetProtected(artifactId: number, isProtected: boolean) {
  requireIqDesktopRuntime();
  return invokeGeneratedIpc<boolean>({
    title: "更新画作保护状态失败",
    cmd: "provider_iq_artifact_set_protected",
    invoke: () => commands.providerIqArtifactSetProtected(artifactId, isProtected),
  });
}

export async function providerIqUsageSummaryGet(providerId: number) {
  if (!hasIqDesktopRuntime()) return null;
  return invokeGeneratedIpc<ProviderIqUsageSummary>({
    title: "读取智商测试用量失败",
    cmd: "provider_iq_usage_summary_get",
    invoke: () => commands.providerIqUsageSummaryGet(providerId),
  });
}

export async function iqFingerprintBankStatusGet() {
  if (!hasIqDesktopRuntime()) return null;
  return invokeGeneratedIpc<IqFingerprintBankStatus>({
    title: "读取模型指纹参考库状态失败",
    cmd: "iq_fingerprint_bank_status_get",
    invoke: () => commands.iqFingerprintBankStatusGet(),
  });
}

export async function iqFingerprintBankSync(force: boolean | null = null) {
  requireIqDesktopRuntime();
  return invokeGeneratedIpc<IqFingerprintBankStatus>({
    title: "同步模型指纹参考库失败",
    cmd: "iq_fingerprint_bank_sync",
    invoke: () => commands.iqFingerprintBankSync(force),
  });
}

export async function providerIqFingerprintRun(input: ProviderIqFingerprintRunInput) {
  requireIqDesktopRuntime();
  const normalized: ProviderIqFingerprintRunInput = {
    ...input,
    modelOverride: normalizeOptionalText(input.modelOverride),
    ...(input.reasoningEffortOverride !== undefined
      ? { reasoningEffortOverride: normalizeOptionalText(input.reasoningEffortOverride) }
      : {}),
  };
  return invokeGeneratedIpc<ProviderIqFingerprintRunDetail>({
    title: "运行模型指纹检测失败",
    cmd: "provider_iq_fingerprint_run",
    invoke: () => commands.providerIqFingerprintRun(normalized),
  });
}

export async function providerIqFingerprintRunsList(
  providerId: number,
  limit: number | null = null
) {
  if (!hasIqDesktopRuntime()) return null;
  return invokeGeneratedIpc<ProviderIqFingerprintRunDetail[]>({
    title: "读取模型指纹检测历史失败",
    cmd: "provider_iq_fingerprint_runs_list",
    invoke: () => commands.providerIqFingerprintRunsList(providerId, limit),
  });
}

export async function providerIqFingerprintRunSetProtected(runId: number, isProtected: boolean) {
  requireIqDesktopRuntime();
  return invokeGeneratedIpc<boolean>({
    title: "更新模型指纹检测记录保护状态失败",
    cmd: "provider_iq_fingerprint_run_set_protected",
    invoke: () => commands.providerIqFingerprintRunSetProtected(runId, isProtected),
  });
}

async function listenIqEvent<T>(event: string, handler: (payload: T) => void | Promise<void>) {
  if (!hasIqDesktopRuntime()) {
    return () => {};
  }
  return listenDesktopEvent(event, handler);
}

export function listenIqVisualCaptureRequest(handler: (payload: IqVisualCaptureRequestEvent) => void) {
  return listenIqEvent(IQ_TEST_CAPTURE_REQUEST_EVENT, handler);
}

export function listenIqTestUpdated(
  handler: (payload: IqTestUpdatedEvent) => void | Promise<void>
) {
  return listenIqEvent(IQ_TEST_UPDATED_EVENT, handler);
}

export function listenIqRunProgress(
  handler: (payload: IqRunProgressEvent) => void | Promise<void>
) {
  return listenIqEvent(IQ_TEST_PROGRESS_EVENT_NAME, handler);
}
