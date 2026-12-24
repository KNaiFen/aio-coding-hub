import type { CliKey } from "../services/providers/providers";
import type { UsagePeriod, UsageRange, UsageScope } from "../services/usage/usage";

const oauthLimitsAllKey = ["oauthLimits"] as const;
export const oauthLimitsKeys = {
  all: oauthLimitsAllKey,
  detail: (providerId: number) => [...oauthLimitsAllKey, providerId] as const,
};

const providerAccountUsageAllKey = ["providerAccountUsage"] as const;
export const providerAccountUsageKeys = {
  all: providerAccountUsageAllKey,
  detail: (providerId: number) => [...providerAccountUsageAllKey, providerId] as const,
};

const providerAvailabilityAllKey = ["providerAvailability"] as const;
export const providerAvailabilityKeys = {
  all: providerAvailabilityAllKey,
  timelines: (providerIds: readonly number[], hours: number, bucketCount: 12 | 36) =>
    [
      ...providerAvailabilityAllKey,
      "timelines",
      [...new Set(providerIds)].sort((left, right) => left - right),
      hours,
      bucketCount,
    ] as const,
};

const iqTestAllKey = ["iqTest"] as const;
const iqTestTimelineKey = [...iqTestAllKey, "timelines"] as const;
const iqTestProviderConfigKey = [...iqTestAllKey, "providerConfig"] as const;
const iqTestRunsKey = [...iqTestAllKey, "runs"] as const;
const iqTestArtifactsKey = [...iqTestAllKey, "artifacts"] as const;
const globalIqRunsKey = [...iqTestAllKey, "globalRuns"] as const;
const globalIqArtifactsKey = [...iqTestAllKey, "globalArtifacts"] as const;
const iqFingerprintRunsKey = [...iqTestAllKey, "fingerprintRuns"] as const;

export const iqTestKeys = {
  cases: () => [...iqTestAllKey, "cases"] as const,
  activeRuns: () => ["iq-test", "active-runs"] as const,
  globalSettings: () => [...iqTestAllKey, "globalSettings"] as const,
  providerConfigs: () => iqTestProviderConfigKey,
  providerConfig: (providerId: number | null) => [...iqTestProviderConfigKey, providerId] as const,
  timelineLists: () => iqTestTimelineKey,
  timelines: (providerIds: readonly number[], hours: number, bucketCount: number) =>
    [
      ...iqTestTimelineKey,
      [...new Set(providerIds)].sort((left, right) => left - right),
      hours,
      bucketCount,
    ] as const,
  runsByProvider: (providerId: number) => [...iqTestRunsKey, providerId] as const,
  runs: (providerId: number | null, limit: number | null, filter: string | null) =>
    [...iqTestRunsKey, providerId, limit, filter] as const,
  runDetail: (runId: number | null) => [...iqTestAllKey, "runDetail", runId] as const,
  artifactsByProvider: (providerId: number) => [...iqTestArtifactsKey, providerId] as const,
  artifacts: (providerId: number | null, limit: number | null) =>
    [...iqTestArtifactsKey, providerId, limit] as const,
  globalRunLists: () => globalIqRunsKey,
  globalRuns: (
    cliKey: string | null,
    providerId: number | null,
    verdictFilter: string | null,
    limit: number | null
  ) => [...globalIqRunsKey, cliKey, providerId, verdictFilter, limit] as const,
  globalArtifactLists: () => globalIqArtifactsKey,
  globalArtifacts: (cliKey: string | null, providerId: number | null, limit: number | null) =>
    [...globalIqArtifactsKey, cliKey, providerId, limit] as const,
  usageSummary: (providerId: number | null) =>
    [...iqTestAllKey, "usageSummary", providerId] as const,
  fingerprintBankStatus: () => [...iqTestAllKey, "fingerprintBankStatus"] as const,
  fingerprintRunsByProvider: (providerId: number) => [...iqFingerprintRunsKey, providerId] as const,
  fingerprintRuns: (providerId: number | null, limit: number | null) =>
    [...iqFingerprintRunsKey, providerId, limit] as const,
};

const providersAllKey = ["providers"] as const;
export const providersKeys = {
  all: providersAllKey,
  lists: () => [...providersAllKey, "list"] as const,
  list: (cliKey: CliKey) => [...providersAllKey, "list", cliKey] as const,
  defaultRoute: (cliKey: CliKey) => [...providersAllKey, "defaultRoute", cliKey] as const,
  preferredOverview: () => [...providersAllKey, "preferredOverview"] as const,
  oauthStatus: (providerId: number | null) =>
    [...providersAllKey, "oauthStatus", providerId] as const,
};

const providerModelsAllKey = ["providerModels"] as const;
export const providerModelsKeys = {
  all: providerModelsAllKey,
  catalogs: () => [...providerModelsAllKey, "catalog"] as const,
  catalogsByProvider: (providerId: number) =>
    [...providerModelsAllKey, "catalog", providerId] as const,
  catalog: (providerId: number | null, providerUuid: string | null) =>
    [...providerModelsAllKey, "catalog", providerId, providerUuid] as const,
};

const gatewayAllKey = ["gateway"] as const;
export const gatewayKeys = {
  all: gatewayAllKey,
  status: () => [...gatewayAllKey, "status"] as const,
  sessions: () => [...gatewayAllKey, "sessions"] as const,
  sessionsList: (limit: number | null) => [...gatewayAllKey, "sessions", limit] as const,
  circuits: () => [...gatewayAllKey, "circuitStatus"] as const,
  circuitStatus: (cliKey: CliKey) => [...gatewayAllKey, "circuitStatus", cliKey] as const,
};

const proxyPresetsAllKey = ["proxyPresets"] as const;
export const proxyPresetsKeys = {
  all: proxyPresetsAllKey,
  config: () => [...proxyPresetsAllKey, "config"] as const,
};

const requestLogsAllKey = ["requestLogs"] as const;
type RequestLogPageKeyFilters = {
  cliKey: CliKey | null;
  status: { op: string; value: number } | null;
  errorCodeContains: string | null;
  methodPathContains: string | null;
  errorScope?: string;
  createdAtMsFrom?: number | null;
  createdAtMsTo?: number | null;
  hasImages?: boolean;
  minUploadMs?: number | null;
  minTtfbMs?: number | null;
  truncatedOnly?: boolean;
  excludeInternalProbes?: boolean;
};

export const requestLogsKeys = {
  all: requestLogsAllKey,
  lists: () => [...requestLogsAllKey, "list"] as const,
  listAll: (limit: number | null, excludeInternalProbes = false) =>
    [...requestLogsAllKey, "list", "all", limit, excludeInternalProbes] as const,
  pages: () => [...requestLogsAllKey, "page"] as const,
  pageAll: (filters: RequestLogPageKeyFilters, cursor: string | null, limit: number | null) =>
    [
      ...requestLogsAllKey,
      "page",
      "all",
      filters.cliKey,
      filters.status?.op ?? null,
      filters.status?.value ?? null,
      filters.errorCodeContains,
      filters.methodPathContains,
      filters.errorScope ?? "all",
      filters.createdAtMsFrom ?? null,
      filters.createdAtMsTo ?? null,
      filters.hasImages ?? false,
      filters.minUploadMs ?? null,
      filters.minTtfbMs ?? null,
      filters.truncatedOnly ?? false,
      filters.excludeInternalProbes ?? false,
      cursor,
      limit,
    ] as const,
  snapshotPageAll: (
    filters: RequestLogPageKeyFilters,
    snapshotId: string | null,
    page: number,
    limit: number | null,
    revision: number
  ) =>
    [
      ...requestLogsAllKey,
      "snapshotPage",
      "all",
      filters.cliKey,
      filters.status?.op ?? null,
      filters.status?.value ?? null,
      filters.errorCodeContains,
      filters.methodPathContains,
      filters.errorScope ?? "all",
      filters.createdAtMsFrom ?? null,
      filters.createdAtMsTo ?? null,
      filters.hasImages ?? false,
      filters.minUploadMs ?? null,
      filters.minTtfbMs ?? null,
      filters.truncatedOnly ?? false,
      filters.excludeInternalProbes ?? false,
      snapshotId,
      page,
      limit,
      revision,
    ] as const,
  activeSnapshot: () => [...requestLogsAllKey, "activeSnapshot"] as const,
  detail: (logId: number | null) => [...requestLogsAllKey, "detail", logId] as const,
  attemptsByTrace: (traceId: string | null, limit: number | null) =>
    [...requestLogsAllKey, "attempts", traceId, limit] as const,
};

const sortModesAllKey = ["sortModes"] as const;
export const sortModesKeys = {
  all: sortModesAllKey,
  list: () => [...sortModesAllKey, "list"] as const,
  activeList: () => [...sortModesAllKey, "activeList"] as const,
  providers: (cliKey: CliKey, modeId: number | null, modeUuid: string | null) =>
    [...sortModesAllKey, "providers", cliKey, modeId, modeUuid] as const,
  routingPolicies: (cliKey: CliKey) =>
    [...sortModesAllKey, "routingPolicy", cliKey] as const,
  routingPolicy: (
    cliKey: CliKey,
    modeId: number | null,
    modeUuid: string | null,
    providerId: number | null,
    providerUuid: string | null
  ) =>
    [
      ...sortModesAllKey,
      "routingPolicy",
      cliKey,
      modeId,
      modeUuid,
      providerId,
      providerUuid,
    ] as const,
  routingCandidatesForCli: (cliKey: CliKey) =>
    [...sortModesAllKey, "routingCandidates", cliKey] as const,
  routingCandidates: (cliKey: CliKey, modeId: number | null, modeUuid: string | null) =>
    [...sortModesAllKey, "routingCandidates", cliKey, modeId, modeUuid] as const,
};

const usageAllKey = ["usage"] as const;
const homeOverviewUsageKey = [...usageAllKey, "homeOverview"] as const;
export const usageKeys = {
  all: usageAllKey,
  homeOverview: homeOverviewUsageKey,
  availabilityTimelineV1: (input: {
    lookbackMs: number | null;
    startMs: number | null;
    endMs: number | null;
    cliKey: CliKey | null;
    providerId: number | null;
  }) =>
    [
      ...usageAllKey,
      "availabilityTimelineV1",
      input.lookbackMs,
      input.startMs,
      input.endMs,
      input.cliKey,
      input.providerId,
    ] as const,
  summary: (range: UsageRange, input: { cliKey: CliKey | null }) =>
    [...usageAllKey, "summary", range, input.cliKey] as const,
  hourlySeries: (days: number) => [...usageAllKey, "hourlySeries", days] as const,
  summaryV2: (
    period: UsagePeriod,
    input: {
      startTs: number | null;
      endTs: number | null;
      cliKey: CliKey | null;
      providerId: number | null;
      dayStartHour?: number | null;
      excludeCx2CcGatewayBridge?: boolean | null;
    },
    cacheScope?: "homeOverview"
  ) =>
    [
      ...(cacheScope === "homeOverview" ? homeOverviewUsageKey : usageAllKey),
      "summaryV2",
      period,
      input.startTs,
      input.endTs,
      input.cliKey,
      input.providerId,
      input.dayStartHour ?? null,
      input.excludeCx2CcGatewayBridge ?? null,
    ] as const,
  leaderboardV2: (
    scope: UsageScope,
    period: UsagePeriod,
    input: {
      startTs: number | null;
      endTs: number | null;
      cliKey: CliKey | null;
      providerId: number | null;
      limit: number | null;
      dayStartHour?: number | null;
      excludeCx2CcGatewayBridge?: boolean | null;
    },
    cacheScope?: "homeOverview"
  ) =>
    [
      ...(cacheScope === "homeOverview" ? homeOverviewUsageKey : usageAllKey),
      "leaderboardV2",
      scope,
      period,
      input.startTs,
      input.endTs,
      input.cliKey,
      input.providerId,
      input.limit,
      input.dayStartHour ?? null,
      input.excludeCx2CcGatewayBridge ?? null,
    ] as const,
  dayDetailV1: (input: {
    day: string;
    cliKey: CliKey | null;
    providerId: number | null;
    dayStartHour?: number | null;
    excludeCx2CcGatewayBridge?: boolean | null;
  }) =>
    [
      ...usageAllKey,
      "dayDetailV1",
      input.day,
      input.cliKey,
      input.providerId,
      input.dayStartHour ?? null,
      input.excludeCx2CcGatewayBridge ?? null,
    ] as const,
  dayDetailV1Disabled: () => [...usageAllKey, "dayDetailV1", "disabled"] as const,
  providerCacheRateTrendV1: (
    period: UsagePeriod,
    input: {
      startTs: number | null;
      endTs: number | null;
      cliKey: CliKey | null;
      providerId: number | null;
      limit: number | null;
      excludeCx2CcGatewayBridge?: boolean | null;
    }
  ) =>
    [
      ...usageAllKey,
      "providerCacheRateTrendV1",
      period,
      input.startTs,
      input.endTs,
      input.cliKey,
      input.providerId,
      input.limit,
      input.excludeCx2CcGatewayBridge ?? null,
    ] as const,
  providerMetricTrendV1: (
    period: UsagePeriod,
    input: {
      startTs: number | null;
      endTs: number | null;
      cliKey: CliKey | null;
      providerId: number | null;
      limit: number | null;
      excludeCx2CcGatewayBridge?: boolean | null;
    }
  ) =>
    [
      ...usageAllKey,
      "providerMetricTrendV1",
      period,
      input.startTs,
      input.endTs,
      input.cliKey,
      input.providerId,
      input.limit,
      input.excludeCx2CcGatewayBridge ?? null,
    ] as const,
};

const settingsAllKey = ["settings"] as const;
export const settingsKeys = {
  all: settingsAllKey,
  get: () => [...settingsAllKey, "get"] as const,
};

const modelPricesAllKey = ["modelPrices"] as const;
export const modelPricesKeys = {
  all: modelPricesAllKey,
  lists: () => [...modelPricesAllKey, "list"] as const,
  list: (cliKey: CliKey) => [...modelPricesAllKey, "list", cliKey] as const,
  aliases: () => [...modelPricesAllKey, "aliases"] as const,
  rules: () => [...modelPricesAllKey, "rules"] as const,
  references: () => [...modelPricesAllKey, "reference"] as const,
  reference: (cliKey: CliKey, model: string) => [...modelPricesAllKey, "reference", cliKey, model] as const,
};

const dataManagementAllKey = ["dataManagement"] as const;
export const dataManagementKeys = {
  all: dataManagementAllKey,
  dbDiskUsage: () => [...dataManagementAllKey, "dbDiskUsage"] as const,
};

const appAboutAllKey = ["appAbout"] as const;
export const appAboutKeys = {
  all: appAboutAllKey,
  get: () => [...appAboutAllKey, "get"] as const,
};

const updaterAllKey = ["updater"] as const;
export const updaterKeys = {
  all: updaterAllKey,
  check: () => [...updaterAllKey, "check"] as const,
};

const providerLimitUsageAllKey = ["providerLimitUsage"] as const;
export const providerLimitUsageKeys = {
  all: providerLimitUsageAllKey,
  list: (cliKey: CliKey | null) => [...providerLimitUsageAllKey, "list", cliKey] as const,
};
