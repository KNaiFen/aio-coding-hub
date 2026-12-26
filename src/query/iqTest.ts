import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { useAsyncListener } from "../hooks/useAsyncListener";
import {
  iqArtifactsListAll,
  iqActiveRunsSnapshot,
  iqFingerprintBankStatusGet,
  iqFingerprintBankSync,
  iqGlobalSettingsGet,
  iqGlobalSettingsSet,
  iqRunsListAll,
  iqTestCaseDelete,
  iqTestCaseSetReference,
  iqTestCaseUpsert,
  iqTestCasesList,
  listenIqTestUpdated,
  listenIqRunProgress,
  normalizeOptionalText,
  providerIqArtifactSetProtected,
  providerIqArtifactsList,
  providerIqConfigGet,
  providerIqConfigSet,
  providerIqFingerprintRun,
  providerIqFingerprintRunsList,
  providerIqFingerprintRunSetProtected,
  providerIqQuarantineClear,
  providerIqRunDetailGet,
  providerIqRunNow,
  providerIqRunRetest,
  providerIqRunSetProtected,
  providerIqRunsList,
  providerIqTimelinesGet,
  providerIqUsageSummaryGet,
  type GlobalIqArtifactsParams,
  type GlobalIqRunsParams,
  type IqGlobalSettingsInput,
  type IqTestCaseUpsertInput,
  type ProviderIqConfigInput,
  type ProviderIqFingerprintRunInput,
} from "../services/providers/iqTest";
import { iqTestKeys, providersKeys } from "./keys";

export type {
  ActiveIqRunSnapshot,
  GlobalIqArtifactView,
  GlobalIqRunSummary,
  IqCaseFingerprintResult,
  IqFingerprintBankModelOption,
  IqRunProgressEvent,
} from "../services/providers/iqTest";

type QueryOptions = { enabled?: boolean };
type ActiveRunsQueryOptions = { enabled?: boolean; refetchIntervalMs?: number };

export function useIqTestCasesQuery(options?: QueryOptions) {
  return useQuery({
    queryKey: iqTestKeys.cases(),
    queryFn: iqTestCasesList,
    enabled: options?.enabled,
  });
}

export function useIqGlobalSettingsQuery(options?: QueryOptions) {
  return useQuery({
    queryKey: iqTestKeys.globalSettings(),
    queryFn: iqGlobalSettingsGet,
    enabled: options?.enabled,
  });
}

export function useProviderIqConfigQuery(providerId: number | null, options?: QueryOptions) {
  return useQuery({
    queryKey: iqTestKeys.providerConfig(providerId),
    queryFn: providerId == null ? skipToken : () => providerIqConfigGet(providerId),
    enabled: options?.enabled,
  });
}

export function useProviderIqTimelinesQuery(
  providerIds: readonly number[],
  hours: number,
  bucketCount: number,
  options?: QueryOptions
) {
  const queryKey = iqTestKeys.timelines(providerIds, hours, bucketCount);
  return useQuery({
    queryKey,
    queryFn: () => providerIqTimelinesGet(queryKey[2], bucketCount),
    enabled: providerIds.length > 0 && (options?.enabled ?? true),
  });
}

export function useProviderIqRunsQuery(
  providerId: number | null,
  limit: number | null = null,
  filter: string | null = null,
  options?: QueryOptions
) {
  return useQuery({
    queryKey: iqTestKeys.runs(providerId, limit, filter),
    queryFn: providerId == null ? skipToken : () => providerIqRunsList(providerId, limit, filter),
    enabled: options?.enabled,
  });
}

export function useProviderIqRunDetailQuery(runId: number | null, options?: QueryOptions) {
  return useQuery({
    queryKey: iqTestKeys.runDetail(runId),
    queryFn: runId == null ? skipToken : () => providerIqRunDetailGet(runId),
    enabled: options?.enabled,
  });
}

export function useProviderIqArtifactsQuery(
  providerId: number | null,
  limit: number | null = null,
  options?: QueryOptions
) {
  return useQuery({
    queryKey: iqTestKeys.artifacts(providerId, limit),
    queryFn: providerId == null ? skipToken : () => providerIqArtifactsList(providerId, limit),
    enabled: options?.enabled,
  });
}

export function useProviderIqUsageSummaryQuery(providerId: number | null, options?: QueryOptions) {
  return useQuery({
    queryKey: iqTestKeys.usageSummary(providerId),
    queryFn: providerId == null ? skipToken : () => providerIqUsageSummaryGet(providerId),
    enabled: options?.enabled,
  });
}

export function useGlobalIqRunsQuery(params?: GlobalIqRunsParams, options?: QueryOptions) {
  const cliKey = normalizeOptionalText(params?.cliKey);
  const providerId = params?.providerId ?? null;
  const verdictFilter = normalizeOptionalText(params?.verdictFilter);
  const limit = params?.limit ?? null;
  return useQuery({
    queryKey: iqTestKeys.globalRuns(cliKey, providerId, verdictFilter, limit),
    queryFn: () => iqRunsListAll({ cliKey, providerId, verdictFilter, limit }),
    enabled: options?.enabled,
  });
}

export function useActiveIqRunsQuery(options?: ActiveRunsQueryOptions) {
  return useQuery({
    queryKey: iqTestKeys.activeRuns(),
    queryFn: iqActiveRunsSnapshot,
    enabled: options?.enabled,
    refetchInterval: options?.refetchIntervalMs,
  });
}

export function useGlobalIqArtifactsQuery(params?: GlobalIqArtifactsParams, options?: QueryOptions) {
  const cliKey = normalizeOptionalText(params?.cliKey);
  const providerId = params?.providerId ?? null;
  const limit = params?.limit ?? null;
  return useQuery({
    queryKey: iqTestKeys.globalArtifacts(cliKey, providerId, limit),
    queryFn: () => iqArtifactsListAll({ cliKey, providerId, limit }),
    enabled: options?.enabled,
  });
}

export function useIqFingerprintBankStatusQuery(options?: QueryOptions) {
  return useQuery({
    queryKey: iqTestKeys.fingerprintBankStatus(),
    queryFn: iqFingerprintBankStatusGet,
    enabled: options?.enabled,
  });
}

export function useProviderIqFingerprintRunsQuery(
  providerId: number | null,
  limit: number | null = null,
  options?: QueryOptions
) {
  return useQuery({
    queryKey: iqTestKeys.fingerprintRuns(providerId, limit),
    queryFn:
      providerId == null ? skipToken : () => providerIqFingerprintRunsList(providerId, limit),
    enabled: options?.enabled,
  });
}

function invalidateProviderTimelines(client: QueryClient, providerId: number) {
  return client.invalidateQueries({
    queryKey: iqTestKeys.timelineLists(),
    predicate: ({ queryKey: [, , ids] }) => Array.isArray(ids) && ids.includes(providerId),
  });
}

function invalidateProviderRunData(client: QueryClient, providerId: number) {
  return Promise.all([
    invalidateProviderTimelines(client, providerId),
    client.invalidateQueries({ queryKey: iqTestKeys.runsByProvider(providerId) }),
    client.invalidateQueries({ queryKey: iqTestKeys.artifactsByProvider(providerId) }),
    client.invalidateQueries({ queryKey: iqTestKeys.globalRunLists() }),
    client.invalidateQueries({ queryKey: iqTestKeys.globalArtifactLists() }),
    client.invalidateQueries({ queryKey: iqTestKeys.activeRuns() }),
    client.invalidateQueries({ queryKey: iqTestKeys.providerConfig(providerId) }),
    client.invalidateQueries({ queryKey: iqTestKeys.usageSummary(providerId) }),
    client.invalidateQueries({ queryKey: providersKeys.preferredOverview() }),
  ]);
}

export function useIqTestCaseUpsertMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: IqTestCaseUpsertInput) => iqTestCaseUpsert(input),
    onSuccess: () => client.invalidateQueries({ queryKey: iqTestKeys.cases() }),
  });
}

export function useIqTestCaseSetReferenceMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      caseUuid: string;
      referenceArtifactHtml: string | null;
      referenceScore: number | null;
      referenceRole?: "high" | "low" | null;
    }) =>
      iqTestCaseSetReference(
        input.caseUuid,
        input.referenceArtifactHtml,
        input.referenceScore,
        input.referenceRole ?? null
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: iqTestKeys.cases() }),
  });
}

export function useIqTestCaseDeleteMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (caseUuid: string) => iqTestCaseDelete(caseUuid),
    onSuccess: async (deleted) => {
      if (!deleted) return;
      await Promise.all([
        client.invalidateQueries({ queryKey: iqTestKeys.cases() }),
        client.invalidateQueries({ queryKey: iqTestKeys.providerConfigs() }),
      ]);
    },
  });
}

export function useIqGlobalSettingsSetMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: IqGlobalSettingsInput) => iqGlobalSettingsSet(input),
    onSuccess: () => client.invalidateQueries({ queryKey: iqTestKeys.globalSettings() }),
  });
}

export function useProviderIqConfigSetMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ProviderIqConfigInput) => providerIqConfigSet(input),
    onSuccess: (config) =>
      Promise.all([
        client.invalidateQueries({ queryKey: iqTestKeys.providerConfig(config.providerId) }),
        invalidateProviderTimelines(client, config.providerId),
      ]),
  });
}

export function useProviderIqRunNowMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      providerId: number;
      caseUuids?: string[] | null;
      modelOverride?: string | null;
      reasoningEffortOverride?: string | null;
    }) =>
      providerIqRunNow(
        input.providerId,
        input.caseUuids,
        input.modelOverride,
        input.reasoningEffortOverride
      ),
    onSuccess: (run) => {
      client.setQueryData(iqTestKeys.runDetail(run.summary.id), run);
      return invalidateProviderRunData(client, run.summary.providerId);
    },
  });
}

export function useProviderIqQuarantineClearMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (providerId: number) => providerIqQuarantineClear(providerId),
    onSuccess: (cleared, providerId) => {
      if (cleared) {
        return Promise.all([
          invalidateProviderTimelines(client, providerId),
          client.invalidateQueries({ queryKey: providersKeys.preferredOverview() }),
        ]);
      }
    },
  });
}

export function useProviderIqRunRetestMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (runId: number) => providerIqRunRetest(runId),
    onSuccess: (run) => {
      client.setQueryData(iqTestKeys.runDetail(run.summary.id), run);
      return invalidateProviderRunData(client, run.summary.providerId);
    },
  });
}

export function useProviderIqRunSetProtectedMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { providerId: number; runId: number; isProtected: boolean }) =>
      providerIqRunSetProtected(input.runId, input.isProtected),
    onSuccess: (updated, { providerId, runId }) => {
      if (!updated) return;
      return Promise.all([
        client.invalidateQueries({ queryKey: iqTestKeys.runsByProvider(providerId) }),
        client.invalidateQueries({ queryKey: iqTestKeys.globalRunLists() }),
        client.invalidateQueries({ queryKey: iqTestKeys.runDetail(runId) }),
      ]);
    },
  });
}

export function useProviderIqArtifactSetProtectedMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      providerId: number;
      runId: number;
      artifactId: number;
      isProtected: boolean;
    }) => providerIqArtifactSetProtected(input.artifactId, input.isProtected),
    onSuccess: (updated, { providerId, runId }) => {
      if (!updated) return;
      return Promise.all([
        client.invalidateQueries({ queryKey: iqTestKeys.artifactsByProvider(providerId) }),
        client.invalidateQueries({ queryKey: iqTestKeys.globalArtifactLists() }),
        client.invalidateQueries({ queryKey: iqTestKeys.runDetail(runId) }),
      ]);
    },
  });
}

export function useIqFingerprintBankSyncMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (force?: boolean) => iqFingerprintBankSync(force),
    onSuccess: async (status) => {
      const queryKey = iqTestKeys.fingerprintBankStatus();
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, status);
    },
  });
}

export function useProviderIqFingerprintRunMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ProviderIqFingerprintRunInput) => providerIqFingerprintRun(input),
    onSuccess: ({ providerId }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: iqTestKeys.fingerprintRunsByProvider(providerId) }),
        client.invalidateQueries({ queryKey: iqTestKeys.usageSummary(providerId) }),
        client.invalidateQueries({ queryKey: iqTestKeys.fingerprintBankStatus() }),
      ]),
  });
}

export function useProviderIqFingerprintRunSetProtectedMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { providerId: number; runId: number; isProtected: boolean }) =>
      providerIqFingerprintRunSetProtected(input.runId, input.isProtected),
    onSuccess: (updated, { providerId }) => {
      if (updated) {
        return client.invalidateQueries({
          queryKey: iqTestKeys.fingerprintRunsByProvider(providerId),
        });
      }
    },
  });
}

export function useIqTestEventsInvalidation() {
  const client = useQueryClient();
  const subscribeUpdated = useCallback(
    () =>
      listenIqTestUpdated(async ({ providerId }) => {
        await invalidateProviderRunData(client, providerId);
      }),
    [client]
  );
  const subscribeProgress = useCallback(
    () =>
      listenIqRunProgress(async () => {
        await client.invalidateQueries({ queryKey: iqTestKeys.activeRuns() });
      }),
    [client]
  );
  useAsyncListener(subscribeUpdated, "listenIqTestUpdated", "智商测试更新监听初始化失败");
  useAsyncListener(subscribeProgress, "listenIqRunProgress", "智商测试进度监听初始化失败");
}
