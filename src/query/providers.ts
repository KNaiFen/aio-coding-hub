import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { QueryClient, QueryFunctionContext } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { useDocumentVisibility } from "../hooks/useDocumentVisibility";
import {
  defaultRouteProvidersList,
  defaultRouteProviderSetSessionReusePriority,
  defaultRouteProvidersSetOrder,
  providerUpsert,
  providerDuplicate,
  providerDelete,
  providerOAuthStatus,
  providerAccountUsageFetch,
  providerAvailabilityTimelinesGet,
  providerOAuthFetchLimits,
  providerOAuthGetCachedLimits,
  providerOAuthResetCodexQuota,
  providerSetEnabled,
  providersList,
  providersPreferredOverviewGet,
  providersReorder,
  providerTestAvailability,
  normalizeProviderAvailabilityOverrides,
  type CliKey,
  type OAuthLimitsResult,
  type ProvidersPreferredOverview,
  type ProviderAccountUsageResult,
  type ProviderOAuthResetCodexQuotaResult,
  type ProviderAvailabilityResult,
  type ProviderAvailabilityOverrides,
  type ProviderAvailabilityTimeline,
  type ProviderRouteRow,
  type ProviderUpsertInput,
  type ProviderSummary,
  validateProviderCliKey,
  validateProviderId,
} from "../services/providers/providers";
import { isProviderAccountUsageConfigured } from "../services/providers/providerAccountUsageConfig";
import type { ProviderIqRunDetail } from "../services/providers/iqTest";
import { logToConsole } from "../services/consoleLog";
import { gatewayCircuitResetProvider } from "../services/gateway/gateway";
import { formatUnknownError } from "../utils/errors";
import {
  advanceProviderModelIdentityGenerationsForProviderId,
  invalidateProviderModelCatalog,
} from "./providerModels";
import type { SortModeProviderRow } from "../services/providers/sortModes";
import {
  gatewayKeys,
  iqTestKeys,
  oauthLimitsKeys,
  providerAccountUsageKeys,
  providerAvailabilityKeys,
  providerLimitUsageKeys,
  providerModelsKeys,
  providersKeys,
} from "./keys";
import {
  invalidateRoutingEditorForCli,
  invalidateRoutingEditorForProvider,
  sortModeProvidersQueryPrefix,
} from "./sortModes";

export function useProvidersListQuery(cliKey: CliKey, options?: { enabled?: boolean }) {
  const normalizedCliKey = validateProviderCliKey(cliKey);

  return useQuery({
    queryKey: providersKeys.list(normalizedCliKey),
    queryFn: () => providersList(normalizedCliKey),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

export function useProvidersPreferredOverviewQuery(options?: {
  enabled?: boolean;
  refetchIntervalMs?: number | false;
}) {
  return useQuery<ProvidersPreferredOverview | null>({
    queryKey: providersKeys.preferredOverview(),
    queryFn: () => providersPreferredOverviewGet(),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
    refetchInterval: options?.refetchIntervalMs ?? 10_000,
    retry: false,
  });
}

export function useDefaultRouteProvidersQuery(cliKey: CliKey, options?: { enabled?: boolean }) {
  const normalizedCliKey = validateProviderCliKey(cliKey);

  return useQuery({
    queryKey: providersKeys.defaultRoute(normalizedCliKey),
    queryFn: () => defaultRouteProvidersList(normalizedCliKey),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useProviderOAuthStatusQuery(
  providerId: number | null,
  options?: { enabled?: boolean }
) {
  const normalizedProviderId = providerId == null ? null : validateProviderId(providerId);

  return useQuery({
    queryKey: providersKeys.oauthStatus(normalizedProviderId),
    queryFn: () => {
      if (normalizedProviderId == null) return null;
      return providerOAuthStatus(normalizedProviderId);
    },
    enabled: (options?.enabled ?? true) && normalizedProviderId != null,
    placeholderData: keepPreviousData,
  });
}

export async function fetchProviderOAuthStatus(
  queryClient: QueryClient,
  providerId: number | null
) {
  if (providerId == null) return null;
  const normalizedProviderId = validateProviderId(providerId);
  const queryKey = providersKeys.oauthStatus(normalizedProviderId);
  // Login and token refresh must bypass the five-minute global stale window.
  // Cancel older work first so its late result cannot replace the new status.
  await queryClient.cancelQueries({ queryKey });
  return queryClient.fetchQuery({
    queryKey,
    queryFn: () => providerOAuthStatus(normalizedProviderId),
    staleTime: 0,
  });
}

export function writeProviderOAuthStatusCache(
  queryClient: QueryClient,
  providerId: number | null,
  status: Awaited<ReturnType<typeof providerOAuthStatus>> | null
) {
  if (providerId == null) return;
  const queryKey = providersKeys.oauthStatus(validateProviderId(providerId));
  void queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData(queryKey, status);
}

const EMPTY_OAUTH_LIMITS_RESULT: OAuthLimitsResult = {
  limit_short_label: null,
  limit_5h_text: null,
  limit_weekly_text: null,
  limit_5h_remaining_percent: null,
  limit_weekly_remaining_percent: null,
  limit_5h_reset_at: null,
  limit_weekly_reset_at: null,
  limit_5h_duration_seconds: null,
  limit_weekly_duration_seconds: null,
  reset_credit_available_count: null,
  credits: null,
  usage_limit_reached: false,
  hard_unavailable: false,
  quota_recheck_at: null,
  checked_at: 0,
  quota_estimates: { short: null, weekly: null },
};

export function normalizeProviderOAuthLimitsResult(
  result:
    | (Partial<Omit<OAuthLimitsResult, "quota_estimates">> & {
        quota_estimates?: Partial<OAuthLimitsResult["quota_estimates"]>;
      })
    | null
    | undefined
): OAuthLimitsResult {
  if (!result) return EMPTY_OAUTH_LIMITS_RESULT;
  return {
    ...EMPTY_OAUTH_LIMITS_RESULT,
    ...result,
    quota_estimates: {
      ...EMPTY_OAUTH_LIMITS_RESULT.quota_estimates,
      ...result.quota_estimates,
    },
  };
}

const oauthLimitsGenerations = new WeakMap<QueryClient, Map<number, number>>();

function getOAuthLimitsGeneration(client: QueryClient, providerId: number) {
  return oauthLimitsGenerations.get(client)?.get(providerId) ?? 0;
}

function advanceOAuthLimitsGeneration(client: QueryClient, providerId: number) {
  let generations = oauthLimitsGenerations.get(client);
  if (!generations) {
    generations = new Map();
    oauthLimitsGenerations.set(client, generations);
  }
  const generation = getOAuthLimitsGeneration(client, providerId) + 1;
  generations.set(providerId, generation);
  return generation;
}

export function advanceAllOAuthLimitsGenerations(client: QueryClient) {
  oauthLimitsGenerations.get(client)?.forEach((generation, providerId, generations) => {
    generations.set(providerId, generation + 1);
  });
}

export function oauthLimitsQueryOptions(providerId: number) {
  const normalizedProviderId = validateProviderId(providerId);
  return queryOptions({
    queryKey: oauthLimitsKeys.detail(normalizedProviderId),
    queryFn: async ({ client, signal }): Promise<OAuthLimitsResult | null> => {
      // IPC cannot be aborted. A read that straddles a generation change must read again.
      for (;;) {
        const generation = getOAuthLimitsGeneration(client, normalizedProviderId);
        const result = await providerOAuthGetCachedLimits(normalizedProviderId);
        signal.throwIfAborted();
        if (generation === getOAuthLimitsGeneration(client, normalizedProviderId)) {
          return result == null ? null : normalizeProviderOAuthLimitsResult(result);
        }
      }
    },
    staleTime: Infinity,
    retry: false,
  });
}

function writeOAuthLimitsCache(
  client: QueryClient,
  providerId: number,
  limits: OAuthLimitsResult | null
) {
  advanceOAuthLimitsGeneration(client, providerId);
  const queryKey = oauthLimitsKeys.detail(providerId);
  void client.cancelQueries({ queryKey, exact: true });
  client.setQueryData(queryKey, limits);
}

export function clearProviderOAuthLimitsCache(client: QueryClient, providerId: number) {
  writeOAuthLimitsCache(client, validateProviderId(providerId), null);
}

async function syncOAuthLimitsCircuit(
  client: QueryClient,
  providerId: number,
  resetCircuit: boolean | undefined,
  failureMessage: string
) {
  try {
    if (resetCircuit) await gatewayCircuitResetProvider(providerId);
  } catch (error) {
    logToConsole("warn", failureMessage, {
      provider_id: providerId,
      error: formatUnknownError(error),
    });
  } finally {
    void client.invalidateQueries({ queryKey: gatewayKeys.circuits() });
  }
}

export async function refreshProviderOAuthLimits(
  queryClient: QueryClient,
  providerId: number,
  options?: { resetCircuitAfterRefresh?: boolean }
): Promise<OAuthLimitsResult | null> {
  const normalizedProviderId = validateProviderId(providerId);
  const generation = advanceOAuthLimitsGeneration(queryClient, normalizedProviderId);
  const result = await providerOAuthFetchLimits(normalizedProviderId);
  if (generation !== getOAuthLimitsGeneration(queryClient, normalizedProviderId)) {
    return null;
  }
  const next = result == null ? null : normalizeProviderOAuthLimitsResult(result);
  writeOAuthLimitsCache(queryClient, normalizedProviderId, next);
  await syncOAuthLimitsCircuit(
    queryClient,
    normalizedProviderId,
    options?.resetCircuitAfterRefresh,
    "OAuth 配额刷新成功，但重置熔断器失败"
  );
  return next;
}

export function readProviderAccountUsageCache(
  queryClient: QueryClient,
  providerId: number
): ProviderAccountUsageResult | null {
  const normalizedProviderId = validateProviderId(providerId);
  const state = queryClient.getQueryState<ProviderAccountUsageResult>(
    providerAccountUsageKeys.detail(normalizedProviderId)
  );
  if (state?.status === "error") return null;
  return state?.data ?? null;
}

type ProviderAccountUsageQueryKey = ReturnType<typeof providerAccountUsageKeys.detail>;

function fetchProviderAccountUsageQuery({
  queryKey,
  meta,
}: QueryFunctionContext<ProviderAccountUsageQueryKey>) {
  return providerAccountUsageFetch(validateProviderId(queryKey[1]), meta?.force === true);
}

export function providerAccountUsageQueryOptions(providerId: number) {
  const normalizedProviderId = validateProviderId(providerId);

  return queryOptions({
    queryKey: providerAccountUsageKeys.detail(normalizedProviderId),
    queryFn: fetchProviderAccountUsageQuery,
    staleTime: Infinity,
    retry: false,
  });
}

export async function refreshProviderAccountUsage(
  queryClient: QueryClient,
  providerId: number
): Promise<ProviderAccountUsageResult | null> {
  const options = providerAccountUsageQueryOptions(providerId);
  await queryClient.cancelQueries({ queryKey: options.queryKey, exact: true });
  return queryClient.fetchQuery({ ...options, staleTime: 0, meta: { force: true } });
}

export async function resetProviderOAuthCodexQuota(
  queryClient: QueryClient,
  providerId: number,
  options?: { resetCircuitAfterRefresh?: boolean }
): Promise<ProviderOAuthResetCodexQuotaResult> {
  const normalizedProviderId = validateProviderId(providerId);
  const generation = advanceOAuthLimitsGeneration(queryClient, normalizedProviderId);
  const result = await providerOAuthResetCodexQuota(normalizedProviderId);
  if (
    result.success &&
    generation === getOAuthLimitsGeneration(queryClient, normalizedProviderId)
  ) {
    writeOAuthLimitsCache(
      queryClient,
      normalizedProviderId,
      result.refreshed_limits ? normalizeProviderOAuthLimitsResult(result.refreshed_limits) : null
    );
    await syncOAuthLimitsCircuit(
      queryClient,
      normalizedProviderId,
      options?.resetCircuitAfterRefresh,
      "Codex 重置成功，但重置熔断器失败"
    );
  }

  return result;
}

export function useProviderSetEnabledMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { providerId: number; enabled: boolean }) =>
      providerSetEnabled(input.providerId, input.enabled),
    onSuccess: (updated) => {
      if (!updated) return;

      queryClient.setQueryData<ProviderSummary[] | null>(
        providersKeys.list(updated.cli_key),
        (prev) => {
          if (!prev) return prev;
          return prev.map((row) => (row.id === updated.id ? updated : row));
        }
      );
      void invalidateRoutingEditorForProvider(queryClient, {
        cliKey: updated.cli_key,
        providerId: updated.id,
        providerUuid: updated.provider_uuid,
      });
      void queryClient.invalidateQueries({ queryKey: providersKeys.preferredOverview() });
    },
  });
}

function providerModelConnectionChanged(
  previous: ProviderSummary | undefined,
  saved: ProviderSummary,
  input: ProviderUpsertInput
) {
  // A name, note, pricing, or display-only edit must not invalidate an in-flight
  // catalog refresh. Connection identity changes still advance the generation so
  // an older response cannot replace the backend-marked-stale catalog.
  if (!previous || previous.provider_uuid !== saved.provider_uuid) return true;
  if (
    previous.base_url_mode !== saved.base_url_mode ||
    previous.auth_mode !== saved.auth_mode ||
    previous.source_provider_id !== saved.source_provider_id ||
    previous.bridge_type !== saved.bridge_type ||
    previous.base_urls.length !== saved.base_urls.length ||
    previous.base_urls.some((url, index) => url !== saved.base_urls[index])
  ) {
    return true;
  }

  // The API key is intentionally write-only in the summary. A non-empty value
  // in the submitted payload is therefore the only frontend-side signal that
  // its connection credential changed.
  return input.apiKey != null && input.apiKey.trim().length > 0;
}

export function useProviderUpsertMutation() {
  const queryClient = useQueryClient();

  return useMutation<ProviderSummary, Error, { input: ProviderUpsertInput }>({
    mutationFn: (input: { input: ProviderUpsertInput }) => providerUpsert(input.input),
    onSuccess: async (saved, variables) => {
      const previous = queryClient
        .getQueryData<ProviderSummary[] | null>(providersKeys.list(saved.cli_key))
        ?.find((row) => row.id === saved.id);
      if (
        !previous ||
        previous.auth_mode !== saved.auth_mode ||
        previous.oauth_min_remaining_percent !== saved.oauth_min_remaining_percent ||
        previous.oauth_use_credits !== saved.oauth_use_credits ||
        previous.provider_uuid !== saved.provider_uuid ||
        previous.source_provider_id !== saved.source_provider_id ||
        previous.bridge_type !== saved.bridge_type
      ) {
        const queryKey = oauthLimitsKeys.detail(saved.id);
        advanceOAuthLimitsGeneration(queryClient, saved.id);
        if (
          saved.auth_mode === "oauth" &&
          saved.source_provider_id == null &&
          saved.bridge_type == null
        ) {
          void queryClient.cancelQueries({ queryKey, exact: true });
          void queryClient.invalidateQueries({ queryKey, exact: true });
        } else {
          queryClient.removeQueries({ queryKey, exact: true });
        }
      }
      queryClient.setQueryData<ProviderSummary[] | null>(
        providersKeys.list(saved.cli_key),
        (prev) => {
          if (!prev) {
            return [saved];
          }

          const existingIndex = prev.findIndex((row) => row.id === saved.id);
          if (existingIndex === -1) {
            return [...prev, saved];
          }

          return prev.map((row) => (row.id === saved.id ? saved : row));
        }
      );

      queryClient.removeQueries({ queryKey: providerAccountUsageKeys.detail(saved.id) });
      await invalidateProviderModelCatalog(queryClient, saved.id, saved.provider_uuid, {
        advanceGeneration: providerModelConnectionChanged(previous, saved, variables.input),
      });
      await invalidateRoutingEditorForProvider(queryClient, {
        cliKey: saved.cli_key,
        providerId: saved.id,
        providerUuid: saved.provider_uuid,
      });
      await queryClient.invalidateQueries({ queryKey: providerLimitUsageKeys.all });
      void queryClient.invalidateQueries({ queryKey: providersKeys.list(saved.cli_key) });
      void queryClient.invalidateQueries({ queryKey: providersKeys.preferredOverview() });
      void queryClient.invalidateQueries({ queryKey: gatewayKeys.circuitStatus(saved.cli_key) });
    },
  });
}

export function useProviderDeleteMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { cliKey: CliKey; providerId: number; clearUsageStats?: boolean }) =>
      providerDelete(input.providerId, { clearUsageStats: input.clearUsageStats === true }),
    onSuccess: async (ok, input) => {
      if (!ok) return;
      const cliKey = validateProviderCliKey(input.cliKey);
      const providerId = validateProviderId(input.providerId);
      advanceOAuthLimitsGeneration(queryClient, providerId);
      queryClient.removeQueries({ queryKey: oauthLimitsKeys.detail(providerId), exact: true });
      if (input.clearUsageStats === true) {
        advanceAllOAuthLimitsGenerations(queryClient);
        void queryClient.cancelQueries({ queryKey: oauthLimitsKeys.all });
        void queryClient.invalidateQueries({ queryKey: oauthLimitsKeys.all });
      }
      const providersListKey = providersKeys.list(cliKey);
      const defaultRouteKey = providersKeys.defaultRoute(cliKey);
      const sortModeProvidersPrefix = sortModeProvidersQueryPrefix(cliKey);

      await Promise.all([
        queryClient.cancelQueries({ queryKey: providersListKey, exact: true }),
        queryClient.cancelQueries({ queryKey: defaultRouteKey, exact: true }),
        queryClient.cancelQueries({ queryKey: sortModeProvidersPrefix }),
      ]);

      queryClient.setQueryData<ProviderSummary[] | null>(providersListKey, (prev) => {
        if (!prev) return prev;
        return prev.filter((row) => row.id !== providerId);
      });
      queryClient.setQueryData<ProviderRouteRow[] | null>(defaultRouteKey, (prev) => {
        if (!prev) return prev;
        return prev.filter((row) => row.provider_id !== providerId);
      });
      queryClient.setQueriesData<SortModeProviderRow[] | null>(
        { queryKey: sortModeProvidersPrefix },
        (prev) => {
          if (!prev) return prev;
          return prev.filter((row) => row.provider_id !== providerId);
        }
      );

      const routeInvalidations = Promise.all([
        queryClient.invalidateQueries({ queryKey: providersListKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: defaultRouteKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: sortModeProvidersPrefix }),
      ]);

      queryClient.removeQueries({ queryKey: providerAccountUsageKeys.detail(providerId) });
      queryClient.removeQueries({ queryKey: iqTestKeys.providerConfig(providerId) });
      queryClient.removeQueries({ queryKey: iqTestKeys.runsByProvider(providerId) });
      queryClient.removeQueries({ queryKey: iqTestKeys.artifactsByProvider(providerId) });
      queryClient.removeQueries({ queryKey: iqTestKeys.usageSummary(providerId) });
      queryClient.removeQueries({ queryKey: iqTestKeys.fingerprintRunsByProvider(providerId) });
      queryClient.removeQueries({
        queryKey: iqTestKeys.runDetail(null).slice(0, -1),
        predicate: ({ state }) =>
          (state.data as ProviderIqRunDetail | undefined)?.summary.providerId === providerId,
      });
      queryClient.removeQueries({
        queryKey: iqTestKeys.timelineLists(),
        predicate: ({ queryKey: [, , ids] }) => Array.isArray(ids) && ids.includes(providerId),
      });
      advanceProviderModelIdentityGenerationsForProviderId(queryClient, providerId);
      const providerModelCancellation = queryClient.cancelQueries({
        queryKey: providerModelsKeys.catalogsByProvider(providerId),
      });

      const routingEditorInvalidation = invalidateRoutingEditorForProvider(queryClient, {
        cliKey,
        providerId,
      });
      await Promise.all([
        routeInvalidations,
        providerModelCancellation,
        routingEditorInvalidation,
      ]);
      queryClient.removeQueries({
        queryKey: providerModelsKeys.catalogsByProvider(providerId),
      });
      void queryClient.invalidateQueries({ queryKey: providersKeys.preferredOverview() });
    },
  });
}

export function useProvidersReorderMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    ProviderSummary[] | null,
    Error,
    {
      cliKey: CliKey;
      orderedProviderIds: number[];
      optimisticProviders?: ProviderSummary[];
    },
    { previousProviders: ProviderSummary[] | null | undefined }
  >({
    mutationFn: (input: {
      cliKey: CliKey;
      orderedProviderIds: number[];
      optimisticProviders?: ProviderSummary[];
    }) => providersReorder(validateProviderCliKey(input.cliKey), input.orderedProviderIds),
    onMutate: async (input) => {
      const cliKey = validateProviderCliKey(input.cliKey);
      await queryClient.cancelQueries({ queryKey: providersKeys.list(cliKey) });
      const previousProviders = queryClient.getQueryData<ProviderSummary[] | null>(
        providersKeys.list(cliKey)
      );
      if (input.optimisticProviders) {
        queryClient.setQueryData(providersKeys.list(cliKey), input.optimisticProviders);
      }
      return { previousProviders };
    },
    onError: (_error, input, context) => {
      if (context?.previousProviders !== undefined) {
        const cliKey = validateProviderCliKey(input.cliKey);
        queryClient.setQueryData(providersKeys.list(cliKey), context.previousProviders);
      }
    },
    onSuccess: (next, input) => {
      if (!next) return;
      const cliKey = validateProviderCliKey(input.cliKey);
      queryClient.setQueryData(providersKeys.list(cliKey), next);
    },
  });
}

export function useDefaultRouteProvidersSetOrderMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    ProviderRouteRow[] | null,
    Error,
    {
      cliKey: CliKey;
      orderedProviderIds: number[];
      optimisticRows?: ProviderRouteRow[];
    },
    { previousRows: ProviderRouteRow[] | null | undefined }
  >({
    mutationFn: (input) =>
      defaultRouteProvidersSetOrder(validateProviderCliKey(input.cliKey), input.orderedProviderIds),
    onMutate: async (input) => {
      const cliKey = validateProviderCliKey(input.cliKey);
      await queryClient.cancelQueries({ queryKey: providersKeys.defaultRoute(cliKey) });
      const previousRows = queryClient.getQueryData<ProviderRouteRow[] | null>(
        providersKeys.defaultRoute(cliKey)
      );
      if (input.optimisticRows) {
        queryClient.setQueryData(providersKeys.defaultRoute(cliKey), input.optimisticRows);
      }
      return { previousRows };
    },
    onError: (_error, input, context) => {
      if (context?.previousRows !== undefined) {
        const cliKey = validateProviderCliKey(input.cliKey);
        queryClient.setQueryData(providersKeys.defaultRoute(cliKey), context.previousRows);
      }
    },
    onSuccess: (next, input) => {
      if (!next) return;
      const cliKey = validateProviderCliKey(input.cliKey);
      queryClient.setQueryData(providersKeys.defaultRoute(cliKey), next);
    },
    onSettled: (_data, _error, input) => {
      const cliKey = validateProviderCliKey(input.cliKey);
      void queryClient.invalidateQueries({ queryKey: providersKeys.defaultRoute(cliKey) });
      void queryClient.invalidateQueries({ queryKey: providersKeys.preferredOverview() });
    },
  });
}

export function useDefaultRouteProviderSetSessionReusePriorityMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    ProviderRouteRow | null,
    Error,
    { cliKey: CliKey; providerId: number; sessionReusePriority: number },
    { previousRows: ProviderRouteRow[] | null | undefined }
  >({
    mutationFn: (input) =>
      defaultRouteProviderSetSessionReusePriority(
        validateProviderCliKey(input.cliKey),
        validateProviderId(input.providerId),
        input.sessionReusePriority
      ),
    onMutate: async (input) => {
      const cliKey = validateProviderCliKey(input.cliKey);
      await queryClient.cancelQueries({ queryKey: providersKeys.defaultRoute(cliKey) });
      const previousRows = queryClient.getQueryData<ProviderRouteRow[] | null>(
        providersKeys.defaultRoute(cliKey)
      );
      queryClient.setQueryData<ProviderRouteRow[] | null>(
        providersKeys.defaultRoute(cliKey),
        (rows) =>
          rows?.map((row) =>
            row.provider_id === input.providerId
              ? { ...row, session_reuse_priority: input.sessionReusePriority }
              : row
          ) ?? null
      );
      return { previousRows };
    },
    onError: (_error, input, context) => {
      if (context?.previousRows !== undefined) {
        const cliKey = validateProviderCliKey(input.cliKey);
        queryClient.setQueryData(providersKeys.defaultRoute(cliKey), context.previousRows);
      }
    },
    onSuccess: (next, input) => {
      if (!next) return;
      const cliKey = validateProviderCliKey(input.cliKey);
      queryClient.setQueryData<ProviderRouteRow[] | null>(
        providersKeys.defaultRoute(cliKey),
        (rows) => rows?.map((row) => (row.provider_id === next.provider_id ? next : row)) ?? null
      );
    },
    onSettled: (_data, _error, input) => {
      const cliKey = validateProviderCliKey(input.cliKey);
      void queryClient.invalidateQueries({ queryKey: providersKeys.defaultRoute(cliKey) });
      void queryClient.invalidateQueries({ queryKey: providersKeys.preferredOverview() });
    },
  });
}

export function useProviderDuplicateMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    ProviderSummary | null,
    Error,
    { providerId: number },
    { sourceProviderId: number }
  >({
    mutationFn: (input: { providerId: number }) => providerDuplicate(input.providerId),
    onMutate: (input) => {
      return { sourceProviderId: input.providerId };
    },
    onSuccess: async (duplicated, _input, context) => {
      if (!duplicated) return;

      const cliKey = duplicated.cli_key;
      const sourceId = context?.sourceProviderId;

      // Insert the duplicated provider right after the source in the cache
      queryClient.setQueryData<ProviderSummary[] | null>(providersKeys.list(cliKey), (prev) => {
        if (!prev) return [duplicated];

        const rows = prev.filter((row) => row.id !== duplicated.id);

        if (sourceId != null) {
          const sourceIndex = rows.findIndex((row) => row.id === sourceId);
          if (sourceIndex !== -1) {
            const next = [...rows];
            next.splice(sourceIndex + 1, 0, duplicated);
            return next;
          }
        }

        return [...rows, duplicated];
      });

      // Persist the new order to the backend
      const currentList = queryClient.getQueryData<ProviderSummary[] | null>(
        providersKeys.list(cliKey)
      );
      if (currentList && currentList.length > 1) {
        try {
          const reordered = await providersReorder(
            cliKey as CliKey,
            currentList.map((p) => p.id)
          );
          if (reordered) {
            queryClient.setQueryData(providersKeys.list(cliKey), reordered);
          }
        } catch (error) {
          await queryClient.invalidateQueries({ queryKey: providersKeys.list(cliKey) });
          throw error;
        }
      } else {
        await queryClient.invalidateQueries({ queryKey: providersKeys.list(cliKey) });
      }
      await invalidateRoutingEditorForCli(queryClient, cliKey);
    },
  });
}

export function useOAuthLimitsQuery(providerId: number, enabled: boolean) {
  return useQuery({ ...oauthLimitsQueryOptions(providerId), enabled });
}

export function useProviderAccountUsageQuery(provider: ProviderSummary, enabled = true) {
  const visible = useDocumentVisibility();
  const normalizedProviderId = validateProviderId(provider.id);
  const options = providerAccountUsageQueryOptions(normalizedProviderId);
  const configured = isProviderAccountUsageConfigured(provider);
  const consumerEnabled = enabled && configured && visible;

  const query = useQuery({
    ...options,
    enabled: consumerEnabled,
    refetchInterval: consumerEnabled ? 5_000 : false,
    refetchOnMount: "always",
    meta: {
      configured: enabled && configured,
      force: false,
    },
  });
  const wasEnabled = useRef(consumerEnabled);
  useEffect(() => {
    if (consumerEnabled && !wasEnabled.current) {
      void query.refetch({ cancelRefetch: false });
    }
    wasEnabled.current = consumerEnabled;
  }, [consumerEnabled, query.refetch]);
  return query;
}

export function useProviderAvailabilityTimelinesQuery(
  providerIds: readonly number[],
  hours: number,
  options?: { enabled?: boolean }
) {
  const normalizedProviderIds = useMemo(
    () =>
      [...new Set(providerIds.map((providerId) => validateProviderId(providerId)))].sort(
        (left, right) => left - right
      ),
    [providerIds]
  );
  const enabled = (options?.enabled ?? true) && normalizedProviderIds.length > 0;

  return useQuery<ProviderAvailabilityTimeline[]>({
    queryKey: providerAvailabilityKeys.timelines(normalizedProviderIds, hours, 36),
    queryFn: () => providerAvailabilityTimelinesGet(normalizedProviderIds, 36),
    enabled,
    refetchInterval: enabled ? 15_000 : false,
    retry: false,
  });
}

export function useProviderTestAvailabilityMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    ProviderAvailabilityResult | null,
    Error,
    { providerId: number } & ProviderAvailabilityOverrides
  >({
    mutationFn: ({ providerId, ...overrides }) => providerTestAvailability(providerId, overrides),
    onSuccess: (result, input) => {
      const { model, prompt } = normalizeProviderAvailabilityOverrides(input);
      if (!result || model != null || prompt != null) return;
      queryClient.invalidateQueries({ queryKey: gatewayKeys.circuits() });
      queryClient.invalidateQueries({ queryKey: providerAvailabilityKeys.all });
    },
  });
}
