// Usage:
// - Entry: Home "代理记录" button -> `/#/logs`.
// - Backend commands: `request_logs_snapshot_page_all`, `request_log_get`,
//   `request_attempt_logs_by_trace_id`.

import { CalendarClock, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  HomeRequestLogsPanel,
  type RequestLogsScrollMetrics,
} from "../components/home/HomeRequestLogsPanel";
import { RequestLogDetailDialog } from "../components/home/RequestLogDetailDialog";
import { isTruncatedStopReason } from "../components/home/requestTelemetryPresentation";
import { cliFilterItemsWith, type CliFilterKey } from "../constants/clis";
import { GatewayErrorCodes } from "../constants/gatewayErrorCodes";
import { useRequestLogsPageFeed } from "../hooks/useRequestLogsPageFeed";
import {
  isInternalProbeSource,
  useShowInternalProbeLogs,
} from "../hooks/useShowInternalProbeLogs";
import type { ActiveRequestSnapshotItem } from "../services/gateway/requestActivityProjection";
import { useTraceStore, type TraceSession } from "../services/gateway/traceStore";
import { parseRequestTelemetry } from "../services/gateway/requestTelemetry";
import type {
  RequestLogErrorScope,
  RequestLogPageFilters,
  RequestLogSummary,
  RequestLogStatusFilter,
} from "../services/gateway/requestLogs";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { PageHeader } from "../ui/PageHeader";
import { Popover } from "../ui/Popover";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";
import { TabList, type TabListItem } from "../ui/TabList";
import { cn } from "../utils/cn";

export const LOGS_PAGE_SIZE_STORAGE_KEY = "aio-logs-page-size";
export const LOGS_PAGE_SIZE_OPTIONS = [50, 100, 200] as const;
const LOGS_PAGE_DEFAULT_SIZE = 50;
const TEXT_FILTER_DEBOUNCE_MS = 300;
const AUTO_REFRESH_INTERVAL_MS = 2000;
const FILTERS_AUTO_COLLAPSE_PX = 48;
const FILTERS_GAP_PX = 12;
const LOG_CLI_FILTER_ITEMS = cliFilterItemsWith("logs");
const LOG_ERROR_SCOPE_ITEMS: Array<TabListItem<RequestLogErrorScope>> = [
  { key: "all", label: "全部" },
  { key: "all_errors", label: "全部报错" },
  { key: "stream_internal_error", label: "流内错误" },
];
const OBSERVATION_FILTERS = [
  { key: "hasImages", label: "含图片" },
  { key: "slowUpload", label: "慢上传 ≥1s" },
  { key: "slowTtfb", label: "慢首字 ≥3s" },
  { key: "truncatedOnly", label: "输出截断" },
] as const;
type ObservationFilterKey = (typeof OBSERVATION_FILTERS)[number]["key"];
const NO_OBSERVATION_FILTERS: Record<ObservationFilterKey, boolean> = {
  hasImages: false,
  slowUpload: false,
  slowTtfb: false,
  truncatedOnly: false,
};
const INTERRUPTED_ERROR_CODES = new Set<string>([
  GatewayErrorCodes.REQUEST_ABORTED,
  GatewayErrorCodes.STREAM_ABORTED,
  GatewayErrorCodes.REQUEST_INTERRUPTED_BY_RESTART,
  GatewayErrorCodes.REQUEST_INTERRUPTED_BY_GATEWAY_STOP,
]);
type LogsPageSize = (typeof LOGS_PAGE_SIZE_OPTIONS)[number];
type StatusPredicate = (status: number | null) => boolean;
type TimeRangeInputs = { from: string; to: string };
type TimeRangePreset = "lastHour" | "today" | "yesterday";

type LogsPageState = {
  cliKey: CliFilterKey;
  statusFilter: string;
  errorCodeFilter: string;
  pathFilter: string;
  appliedStatusFilter: string;
  appliedErrorCodeFilter: string;
  appliedPathFilter: string;
  errorScope: RequestLogErrorScope;
  observationFilters: Record<ObservationFilterKey, boolean>;
  timeFromDraft: string;
  timeToDraft: string;
  appliedTimeFrom: string;
  appliedTimeTo: string;
  autoRefresh: boolean;
  pageSize: LogsPageSize;
  page: number;
  pageInput: string;
  snapshotId: string | null;
  snapshotRevision: number;
  preservePlaceholderPageData: boolean;
  presentationResetKey: number;
  selectedLogId: number | null;
};

type LogsPresentation = {
  requestLogs: RequestLogSummary[];
  activeRequests: ActiveRequestSnapshotItem[];
  activeRequestsAvailable: boolean | null;
  traces: TraceSession[];
  requestLogsAvailable: boolean | null;
  totalCount: number;
  presentationResetKey: number;
};

type FrozenLogsPresentation = LogsPresentation & { frozenAtMs: number };

type FreshSnapshotOptions = {
  preservePlaceholderPageData?: boolean;
  resetPresentation?: boolean;
};

type LogsPageAction =
  | { type: "setCliKey"; cliKey: CliFilterKey }
  | { type: "setStatusFilter"; statusFilter: string }
  | { type: "setErrorCodeFilter"; errorCodeFilter: string }
  | { type: "setPathFilter"; pathFilter: string }
  | {
      type: "applyTextFilters";
      statusFilter: string;
      errorCodeFilter: string;
      pathFilter: string;
    }
  | { type: "setErrorScope"; errorScope: RequestLogErrorScope }
  | { type: "toggleObservationFilter"; key: ObservationFilterKey }
  | { type: "setTimeFromDraft"; value: string }
  | { type: "setTimeToDraft"; value: string }
  | { type: "applyTimeRange"; range: TimeRangeInputs }
  | { type: "setQuickTimeRange"; range: TimeRangeInputs }
  | { type: "clearTimeRange" }
  | { type: "setAutoRefresh"; autoRefresh: boolean }
  | { type: "setPageSize"; pageSize: LogsPageSize }
  | { type: "setPageInput"; pageInput: string }
  | { type: "captureSnapshot"; snapshotId: string }
  | { type: "goToPage"; page: number; snapshotId: string }
  | {
      type: "refreshSnapshot";
      preservePlaceholderPageData: boolean;
      resetPresentation: boolean;
    }
  | { type: "setSelectedLogId"; selectedLogId: number | null }
  | { type: "resetFilters" };

function isLogsPageSize(value: number): value is LogsPageSize {
  return LOGS_PAGE_SIZE_OPTIONS.some((option) => option === value);
}

export function readLogsPageSizeFromStorage(): LogsPageSize {
  if (typeof window === "undefined") return LOGS_PAGE_DEFAULT_SIZE;
  try {
    const value = Number(window.localStorage.getItem(LOGS_PAGE_SIZE_STORAGE_KEY));
    return isLogsPageSize(value) ? value : LOGS_PAGE_DEFAULT_SIZE;
  } catch {
    return LOGS_PAGE_DEFAULT_SIZE;
  }
}

function writeLogsPageSizeToStorage(pageSize: LogsPageSize) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOGS_PAGE_SIZE_STORAGE_KEY, String(pageSize));
  } catch {
    // Page-size persistence is best effort.
  }
}

function createInitialLogsPageState(): LogsPageState {
  return {
    cliKey: "all",
    statusFilter: "",
    errorCodeFilter: "",
    pathFilter: "",
    appliedStatusFilter: "",
    appliedErrorCodeFilter: "",
    appliedPathFilter: "",
    errorScope: "all",
    observationFilters: NO_OBSERVATION_FILTERS,
    timeFromDraft: "",
    timeToDraft: "",
    appliedTimeFrom: "",
    appliedTimeTo: "",
    autoRefresh: true,
    pageSize: readLogsPageSizeFromStorage(),
    page: 1,
    pageInput: "1",
    snapshotId: null,
    snapshotRevision: 0,
    preservePlaceholderPageData: false,
    presentationResetKey: 0,
    selectedLogId: null,
  };
}

function withFreshSnapshot(
  state: LogsPageState,
  updates: Partial<LogsPageState> = {},
  options: FreshSnapshotOptions = {}
): LogsPageState {
  return {
    ...state,
    ...updates,
    page: 1,
    pageInput: "1",
    snapshotId: null,
    snapshotRevision: state.snapshotRevision + 1,
    preservePlaceholderPageData: options.preservePlaceholderPageData ?? false,
    presentationResetKey:
      state.presentationResetKey + (options.resetPresentation === false ? 0 : 1),
  };
}

function logsPageReducer(state: LogsPageState, action: LogsPageAction): LogsPageState {
  switch (action.type) {
    case "setCliKey":
      return withFreshSnapshot(state, { cliKey: action.cliKey });
    case "setStatusFilter":
      return { ...state, statusFilter: action.statusFilter };
    case "setErrorCodeFilter":
      return { ...state, errorCodeFilter: action.errorCodeFilter };
    case "setPathFilter":
      return { ...state, pathFilter: action.pathFilter };
    case "applyTextFilters":
      return withFreshSnapshot(state, {
        appliedStatusFilter: action.statusFilter,
        appliedErrorCodeFilter: action.errorCodeFilter,
        appliedPathFilter: action.pathFilter,
      });
    case "setErrorScope":
      return withFreshSnapshot(state, { errorScope: action.errorScope });
    case "toggleObservationFilter":
      return withFreshSnapshot(state, {
        observationFilters: {
          ...state.observationFilters,
          [action.key]: !state.observationFilters[action.key],
        },
      });
    case "setTimeFromDraft":
      return { ...state, timeFromDraft: action.value };
    case "setTimeToDraft":
      return { ...state, timeToDraft: action.value };
    case "applyTimeRange":
      return withFreshSnapshot(state, {
        timeFromDraft: action.range.from,
        timeToDraft: action.range.to,
        appliedTimeFrom: action.range.from,
        appliedTimeTo: action.range.to,
      });
    case "setQuickTimeRange":
      return withFreshSnapshot(state, {
        timeFromDraft: action.range.from,
        timeToDraft: action.range.to,
        appliedTimeFrom: action.range.from,
        appliedTimeTo: action.range.to,
      });
    case "clearTimeRange":
      return withFreshSnapshot(state, {
        timeFromDraft: "",
        timeToDraft: "",
        appliedTimeFrom: "",
        appliedTimeTo: "",
      });
    case "setAutoRefresh":
      return { ...state, autoRefresh: action.autoRefresh };
    case "setPageSize":
      return withFreshSnapshot(state, { pageSize: action.pageSize });
    case "setPageInput":
      return { ...state, pageInput: action.pageInput };
    case "captureSnapshot":
      return state.snapshotId == null
        ? { ...state, snapshotId: action.snapshotId, preservePlaceholderPageData: false }
        : state;
    case "goToPage":
      return {
        ...state,
        page: action.page,
        pageInput: String(action.page),
        snapshotId: action.snapshotId,
        preservePlaceholderPageData: false,
        presentationResetKey: state.presentationResetKey + 1,
      };
    case "refreshSnapshot":
      return withFreshSnapshot(state, {}, action);
    case "setSelectedLogId":
      return { ...state, selectedLogId: action.selectedLogId };
    case "resetFilters":
      return withFreshSnapshot(state, {
        cliKey: "all",
        statusFilter: "",
        errorCodeFilter: "",
        pathFilter: "",
        appliedStatusFilter: "",
        appliedErrorCodeFilter: "",
        appliedPathFilter: "",
        errorScope: "all",
        observationFilters: NO_OBSERVATION_FILTERS,
        timeFromDraft: "",
        timeToDraft: "",
        appliedTimeFrom: "",
        appliedTimeTo: "",
      });
  }
}

function parseStatusFilter(query: string): RequestLogStatusFilter | null {
  const raw = query.trim();
  if (!raw) return null;

  const exact = raw.match(/^(\d{3})$/);
  if (exact) return { op: "eq", value: Number(exact[1]) };

  const not = raw.match(/^!\s*(\d{3})$/);
  if (not) return { op: "neq", value: Number(not[1]) };

  const gte = raw.match(/^>=\s*(\d{3})$/);
  if (gte) return { op: "gte", value: Number(gte[1]) };

  const lte = raw.match(/^<=\s*(\d{3})$/);
  if (lte) return { op: "lte", value: Number(lte[1]) };

  return null;
}

function buildStatusPredicate(filter: RequestLogStatusFilter | null): StatusPredicate | null {
  if (!filter) return null;
  switch (filter.op) {
    case "eq":
      return (status) => status === filter.value;
    case "neq":
      return (status) => status == null || status !== filter.value;
    case "gte":
      return (status) => status != null && status >= filter.value;
    case "lte":
      return (status) => status != null && status <= filter.value;
  }
}

function toDatetimeLocal(ms: number) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function parseDatetimeLocal(value: string): number | null {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function isTimeRangeValid(range: TimeRangeInputs) {
  const from = parseDatetimeLocal(range.from);
  const to = parseDatetimeLocal(range.to);
  if (range.from && from == null) return false;
  if (range.to && to == null) return false;
  return from == null || to == null || from < to;
}

function quickTimeRange(preset: TimeRangePreset): TimeRangeInputs {
  const now = new Date();
  const currentMinuteEnd = new Date(now);
  currentMinuteEnd.setSeconds(0, 0);
  currentMinuteEnd.setMinutes(currentMinuteEnd.getMinutes() + 1);
  if (preset === "lastHour") {
    return {
      from: toDatetimeLocal(currentMinuteEnd.getTime() - 60 * 60 * 1000),
      to: toDatetimeLocal(currentMinuteEnd.getTime()),
    };
  }

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === "today") {
    return {
      from: toDatetimeLocal(todayStart.getTime()),
      to: toDatetimeLocal(currentMinuteEnd.getTime()),
    };
  }

  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(yesterdayStart.getDate() - 1);
  return {
    from: toDatetimeLocal(yesterdayStart.getTime()),
    to: toDatetimeLocal(todayStart.getTime()),
  };
}

function isWithinTimeRange(value: number, from: number | null, to: number | null) {
  if (!Number.isFinite(value)) return false;
  return (from == null || value >= from) && (to == null || value < to);
}

function hasStreamInternalError(
  attempts: ReadonlyArray<{ stream_internal_error?: unknown | null }> | null | undefined
) {
  return attempts?.some((attempt) => attempt.stream_internal_error != null) ?? false;
}

function matchesErrorScope(
  scope: RequestLogErrorScope,
  status: number | null,
  errorCode: string | null,
  streamInternalError: boolean
) {
  if (scope === "all") return true;
  if (scope === "stream_internal_error") return streamInternalError;
  const normalizedErrorCode = errorCode?.trim() ?? "";
  const interrupted =
    (status == null && !normalizedErrorCode) ||
    status === 499 ||
    INTERRUPTED_ERROR_CODES.has(normalizedErrorCode);
  if (interrupted) return false;
  const nonSuccessStatus = status != null && (status < 200 || status >= 300);
  return nonSuccessStatus || Boolean(normalizedErrorCode) || streamInternalError;
}

function parsePageInput(value: string, totalPages: number) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page >= 1 && page <= totalPages ? page : null;
}

function pageSuggestions(page: number, totalPages: number) {
  if (totalPages <= 200) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  return Array.from(new Set([1, 2, page - 1, page, page + 1, totalPages]))
    .filter((value) => value >= 1 && value <= totalPages)
    .sort((left, right) => left - right);
}

function traceMatchesFilters(
  trace: TraceSession,
  cliKey: CliFilterKey,
  statusPredicate: StatusPredicate | null,
  errorNeedle: string,
  pathNeedle: string,
  errorScope: RequestLogErrorScope,
  timeFrom: number | null,
  timeTo: number | null
) {
  if (cliKey !== "all" && trace.cli_key !== cliKey) return false;
  if (!isWithinTimeRange(trace.first_seen_ms, timeFrom, timeTo)) return false;

  const status = trace.summary?.status ?? null;
  const errorCode = trace.summary?.error_code ?? null;
  if (statusPredicate && !statusPredicate(status)) return false;
  if (errorNeedle && !(errorCode ?? "").toLowerCase().includes(errorNeedle)) return false;
  if (pathNeedle && !`${trace.method} ${trace.path}`.toLowerCase().includes(pathNeedle))
    return false;

  const streamInternalError = hasStreamInternalError(trace.summary?.attempts);
  return matchesErrorScope(errorScope, status, errorCode, streamInternalError);
}

function matchesObservationFilters(
  summary: TraceSession["summary"],
  { hasImages, minUploadMs, minTtfbMs, truncatedOnly }: RequestLogPageFilters
) {
  if (!summary) return false;
  if (minTtfbMs != null && !(summary.ttfb_ms != null && summary.ttfb_ms >= minTtfbMs)) return false;
  if (!hasImages && minUploadMs == null && !truncatedOnly) return true;

  const telemetry = parseRequestTelemetry(summary.request_telemetry_json);
  const uploadMs = telemetry?.timing.upload_ms;
  return (
    (!hasImages || (telemetry?.payload.image_count ?? 0) > 0) &&
    (minUploadMs == null || (uploadMs != null && uploadMs >= minUploadMs)) &&
    (!truncatedOnly || isTruncatedStopReason(telemetry?.response?.stop_reason))
  );
}

export function LogsPage() {
  const { traces } = useTraceStore();
  const [showInternalProbes, setShowInternalProbes] = useShowInternalProbeLogs();
  const prevShowInternalProbesRef = useRef(showInternalProbes);
  const showCustomTooltip = true;
  const [state, dispatch] = useReducer(logsPageReducer, undefined, createInitialLogsPageState);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [filtersMode, setFiltersMode] = useState<"auto" | "collapsed" | "pinned">("auto");
  const filtersVisible = filtersMode !== "collapsed";
  const filtersRef = useRef<HTMLDivElement>(null);
  const reclaimedHeight = useRef(0);
  const {
    cliKey,
    statusFilter,
    errorCodeFilter,
    pathFilter,
    appliedStatusFilter,
    appliedErrorCodeFilter,
    appliedPathFilter,
    errorScope,
    observationFilters,
    timeFromDraft,
    timeToDraft,
    appliedTimeFrom,
    appliedTimeTo,
    autoRefresh,
    pageSize,
    page,
    pageInput,
    snapshotId,
    snapshotRevision,
    preservePlaceholderPageData,
    presentationResetKey,
    selectedLogId,
  } = state;
  const setSelectedLogId = (nextSelectedLogId: number | null) =>
    dispatch({ type: "setSelectedLogId", selectedLogId: nextSelectedLogId });
  const parsedDraftStatusFilter = useMemo(() => parseStatusFilter(statusFilter), [statusFilter]);
  const statusFilterValid = statusFilter.trim().length === 0 || parsedDraftStatusFilter != null;
  const appliedStatus = useMemo(
    () => parseStatusFilter(appliedStatusFilter),
    [appliedStatusFilter]
  );
  const timeDraft = useMemo(
    () => ({ from: timeFromDraft, to: timeToDraft }),
    [timeFromDraft, timeToDraft]
  );
  const appliedTimeFromMs = useMemo(() => parseDatetimeLocal(appliedTimeFrom), [appliedTimeFrom]);
  const appliedTimeToMs = useMemo(() => parseDatetimeLocal(appliedTimeTo), [appliedTimeTo]);
  const timeRangeValid = isTimeRangeValid(timeDraft);
  const pageFilters = useMemo<RequestLogPageFilters>(
    () => ({
      cliKey: cliKey === "all" ? null : cliKey,
      status: appliedStatus,
      errorCodeContains: appliedErrorCodeFilter.trim() || null,
      methodPathContains: appliedPathFilter.trim() || null,
      errorScope,
      createdAtMsFrom: appliedTimeFromMs,
      createdAtMsTo: appliedTimeToMs,
      hasImages: observationFilters.hasImages,
      minUploadMs: observationFilters.slowUpload ? 1000 : null,
      minTtfbMs: observationFilters.slowTtfb ? 3000 : null,
      truncatedOnly: observationFilters.truncatedOnly,
      excludeInternalProbes: !showInternalProbes,
    }),
    [
      appliedErrorCodeFilter,
      appliedPathFilter,
      appliedStatus,
      appliedTimeFromMs,
      appliedTimeToMs,
      cliKey,
      errorScope,
      observationFilters,
      showInternalProbes,
    ]
  );
  const pendingRefresh = useRef<{
    fromRevision: number;
    promise: Promise<void>;
    resolve: () => void;
  } | null>(null);
  const refreshSnapshotAutomatically = useCallback(() => {
    if (pendingRefresh.current) return pendingRefresh.current.promise;
    let resolve!: () => void;
    const promise = new Promise<void>((finish) => {
      resolve = finish;
    });
    pendingRefresh.current = { fromRevision: snapshotRevision, promise, resolve };
    dispatch({
      type: "refreshSnapshot",
      preservePlaceholderPageData: true,
      resetPresentation: false,
    });
    return promise;
  }, [snapshotRevision]);
  const refreshSnapshotManually = useCallback(() => {
    dispatch({
      type: "refreshSnapshot",
      preservePlaceholderPageData: false,
      resetPresentation: true,
    });
  }, []);
  const {
    requestLogs,
    snapshotId: loadedSnapshotId,
    totalCount,
    totalPages: loadedTotalPages,
    page: loadedPage,
    activeRequests,
    activeRequestsAvailable,
    requestLogsLoading,
    requestLogsRefreshing,
    requestLogsPageFetching,
    requestLogsAvailable,
    requestLogsSnapshotExpired,
  } = useRequestLogsPageFeed({
    filters: pageFilters,
    snapshotId,
    page,
    snapshotRevision,
    limit: pageSize,
    liveUpdatesEnabled: autoRefresh,
    liveUpdateWindowMs: AUTO_REFRESH_INTERVAL_MS,
    refreshOnForeground: autoRefresh,
    preservePlaceholderPageData,
    onRefreshSnapshot: refreshSnapshotAutomatically,
  });

  useEffect(() => {
    writeLogsPageSizeToStorage(pageSize);
  }, [pageSize]);

  useEffect(() => {
    if (prevShowInternalProbesRef.current === showInternalProbes) return;
    prevShowInternalProbesRef.current = showInternalProbes;
    dispatch({
      type: "refreshSnapshot",
      preservePlaceholderPageData: false,
      resetPresentation: true,
    });
  }, [showInternalProbes]);

  useEffect(() => {
    const nextAppliedStatusFilter = statusFilterValid ? statusFilter : "";
    if (
      nextAppliedStatusFilter === appliedStatusFilter &&
      errorCodeFilter === appliedErrorCodeFilter &&
      pathFilter === appliedPathFilter
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      dispatch({
        type: "applyTextFilters",
        statusFilter: nextAppliedStatusFilter,
        errorCodeFilter,
        pathFilter,
      });
    }, TEXT_FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [
    appliedErrorCodeFilter,
    appliedPathFilter,
    appliedStatusFilter,
    errorCodeFilter,
    pathFilter,
    statusFilter,
    statusFilterValid,
  ]);

  useEffect(() => {
    if (snapshotId == null && loadedSnapshotId) {
      dispatch({ type: "captureSnapshot", snapshotId: loadedSnapshotId });
    }
  }, [loadedSnapshotId, snapshotId]);

  useEffect(() => {
    const pending = pendingRefresh.current;
    // Keep the refresh slot until the replacement query has settled and its seeded key is mounted.
    if (
      !pending ||
      pending.fromRevision === snapshotRevision ||
      requestLogsPageFetching ||
      requestLogsAvailable === null ||
      (loadedSnapshotId != null && snapshotId == null)
    ) {
      return;
    }
    pendingRefresh.current = null;
    pending.resolve();
  }, [loadedSnapshotId, requestLogsAvailable, requestLogsPageFetching, snapshotId, snapshotRevision]);

  useEffect(() => {
    return () => {
      pendingRefresh.current?.resolve();
      pendingRefresh.current = null;
    };
  }, []);

  useEffect(() => {
    if (snapshotId != null && requestLogsSnapshotExpired) {
      dispatch({
        type: "refreshSnapshot",
        preservePlaceholderPageData: true,
        resetPresentation: false,
      });
    }
  }, [requestLogsSnapshotExpired, snapshotId]);

  const statusPredicate = useMemo(() => buildStatusPredicate(appliedStatus), [appliedStatus]);
  const hasAppliedTimeRange = appliedTimeFromMs != null || appliedTimeToMs != null;
  const observationFilterCount = Object.values(observationFilters).filter(Boolean).length;
  const hasObservationFilters = observationFilterCount > 0;
  const advancedFilterCount = [
    appliedStatusFilter.trim().length > 0,
    appliedErrorCodeFilter.trim().length > 0,
    appliedPathFilter.trim().length > 0,
  ].filter(Boolean).length + observationFilterCount;
  const activeFilterCount =
    advancedFilterCount +
    [cliKey !== "all", errorScope !== "all", hasAppliedTimeRange, !showInternalProbes].filter(
      Boolean
    ).length;
  const filteredRequestLogs = useMemo(
    () =>
      showInternalProbes
        ? requestLogs
        : requestLogs.filter((log) => !isInternalProbeSource(log.internal_source)),
    [requestLogs, showInternalProbes]
  );
  const filteredActiveRequests = useMemo(() => {
    const errorNeedle = appliedErrorCodeFilter.trim().toLowerCase();
    const pathNeedle = appliedPathFilter.trim().toLowerCase();
    if (errorScope !== "all" || hasAppliedTimeRange || hasObservationFilters) return [];

    return activeRequests.filter((request) => {
      if (!showInternalProbes && isInternalProbeSource(request.internal_source)) return false;
      if (cliKey !== "all" && request.cli_key !== cliKey) return false;
      if (statusPredicate && !statusPredicate(null)) return false;
      if (errorNeedle) return false;
      return !pathNeedle || `${request.method} ${request.path}`.toLowerCase().includes(pathNeedle);
    });
  }, [
    activeRequests,
    appliedErrorCodeFilter,
    appliedPathFilter,
    cliKey,
    errorScope,
    hasAppliedTimeRange,
    hasObservationFilters,
    showInternalProbes,
    statusPredicate,
  ]);
  const filteredTraces = useMemo(() => {
    const errorNeedle = appliedErrorCodeFilter.trim().toLowerCase();
    const pathNeedle = appliedPathFilter.trim().toLowerCase();
    return traces.filter(
      (trace) =>
        (showInternalProbes || !isInternalProbeSource(trace.internal_source)) &&
        traceMatchesFilters(
          trace,
          cliKey,
          statusPredicate,
          errorNeedle,
          pathNeedle,
          errorScope,
          appliedTimeFromMs,
          appliedTimeToMs
        ) &&
        (!hasObservationFilters || matchesObservationFilters(trace.summary, pageFilters))
    );
  }, [
    appliedErrorCodeFilter,
    appliedPathFilter,
    appliedTimeFromMs,
    appliedTimeToMs,
    cliKey,
    errorScope,
    hasObservationFilters,
    pageFilters,
    showInternalProbes,
    statusPredicate,
    traces,
  ]);

  const latestPresentation = useMemo<LogsPresentation>(
    () => ({
      requestLogs: filteredRequestLogs,
      activeRequests: filteredActiveRequests,
      activeRequestsAvailable,
      traces: filteredTraces,
      requestLogsAvailable,
      totalCount: totalCount ?? 0,
      presentationResetKey,
    }),
    [
      activeRequestsAvailable,
      filteredActiveRequests,
      filteredRequestLogs,
      filteredTraces,
      presentationResetKey,
      requestLogsAvailable,
      totalCount,
    ]
  );
  const latestPresentationRef = useRef(latestPresentation);
  latestPresentationRef.current = latestPresentation;
  const [frozenPresentation, setFrozenPresentation] = useState<FrozenLogsPresentation | null>(null);
  const activeFrozenPresentation =
    frozenPresentation?.presentationResetKey === presentationResetKey ? frozenPresentation : null;
  const displayedPresentation = activeFrozenPresentation ?? latestPresentation;

  useEffect(() => {
    setFrozenPresentation((current) =>
      current?.presentationResetKey === presentationResetKey ? current : null
    );
  }, [presentationResetKey]);

  const handleRequestLogsTopChange = useCallback((atTop: boolean) => {
    if (atTop) {
      setFrozenPresentation(null);
      return;
    }
    setFrozenPresentation((current) => {
      const latest = latestPresentationRef.current;
      if (current?.presentationResetKey === latest.presentationResetKey) return current;
      return {
        ...latest,
        requestLogs: [...latest.requestLogs],
        activeRequests: [...latest.activeRequests],
        traces: [...latest.traces],
        frozenAtMs: Date.now(),
      };
    });
  }, []);

  const handleRequestLogsScrollMetrics = useCallback(
    ({ scrollTop, maxScrollTop }: RequestLogsScrollMetrics) => {
      if (scrollTop <= 4) {
        setFiltersMode("auto");
        return;
      }
      if (filtersMode !== "auto" || scrollTop < FILTERS_AUTO_COLLAPSE_PX) return;

      const filters = filtersRef.current;
      if (filters) reclaimedHeight.current = filters.getBoundingClientRect().height + FILTERS_GAP_PX;
      if (maxScrollTop - reclaimedHeight.current >= FILTERS_AUTO_COLLAPSE_PX) {
        setFiltersMode("collapsed");
        setAdvancedFiltersOpen(false);
      }
    },
    [filtersMode]
  );

  const handleShowNewRequestLogs = useCallback(() => {
    setFrozenPresentation(null);
    dispatch({
      type: "refreshSnapshot",
      preservePlaceholderPageData: true,
      resetPresentation: false,
    });
  }, []);

  const totalPageCount = Math.max(1, loadedTotalPages ?? 1);
  const displayedPage = loadedPage ?? page;
  const totalLogCount = totalCount ?? 0;
  const pendingNewRequestCount = activeFrozenPresentation
    ? Math.max(0, totalLogCount - activeFrozenPresentation.totalCount)
    : 0;
  const pageInputTarget = parsePageInput(pageInput, totalPageCount);
  const availableSnapshotId = loadedSnapshotId ?? snapshotId;
  const pageOptions = useMemo(
    () => pageSuggestions(displayedPage, totalPageCount),
    [displayedPage, totalPageCount]
  );
  const logsSummaryText =
    requestLogsAvailable === false
      ? "数据不可用"
      : requestLogsLoading
        ? "加载中…"
        : requestLogsRefreshing
          ? `更新中… · 共 ${totalLogCount} 条`
          : `共 ${totalLogCount} 条`;

  function goToPage(target: number | null) {
    if (target == null || !availableSnapshotId) return;
    dispatch({ type: "goToPage", page: target, snapshotId: availableSnapshotId });
  }

  function handleToggleShowInternalProbes() {
    const next = !showInternalProbes;
    prevShowInternalProbesRef.current = next;
    setShowInternalProbes(next);
    dispatch({
      type: "refreshSnapshot",
      preservePlaceholderPageData: false,
      resetPresentation: true,
    });
  }

  function resetFilters() {
    prevShowInternalProbesRef.current = true;
    setShowInternalProbes(true);
    dispatch({ type: "resetFilters" });
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader
        title="代理记录"
        meta={
          <span role="status" className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
            {logsSummaryText}
          </span>
        }
      />

      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line-subtle bg-surface-inset/40 px-5 py-1">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-7 items-center gap-1.5 text-xs text-muted-foreground">
            <span>自动刷新</span>
            <Switch
              aria-label="自动刷新"
              checked={autoRefresh}
              onCheckedChange={(nextAutoRefresh) =>
                dispatch({ type: "setAutoRefresh", autoRefresh: nextAutoRefresh })
              }
              size="sm"
              disabled={requestLogsAvailable === false}
            />
          </div>
          <span className="hidden h-3.5 w-px bg-line-subtle sm:inline-block" aria-hidden="true" />
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "h-7 gap-1 px-2 text-xs",
              filtersVisible
                ? "font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
            aria-controls="logs-filters"
            aria-expanded={filtersVisible}
            onClick={() => {
              setFiltersMode(filtersVisible ? "collapsed" : "pinned");
              if (filtersVisible) setAdvancedFiltersOpen(false);
            }}
          >
            {filtersVisible ? "筛选" : "展开筛选"}
            {activeFilterCount > 0 ? (
              <span className="font-mono text-[11px] tabular-nums text-primary">
                {activeFilterCount}
              </span>
            ) : null}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={resetFilters}
            disabled={activeFilterCount === 0}
          >
            清空筛选
            {activeFilterCount > 0 ? (
              <span className="font-mono text-[11px] tabular-nums text-foreground">
                {activeFilterCount}
              </span>
            ) : null}
          </Button>
        </div>
      </div>

      {filtersVisible ? (
        <div id="logs-filters" ref={filtersRef} className="shrink-0">
          <div className="flex flex-col gap-2 border-b border-line-subtle bg-background px-5 py-2">
            <div className="flex flex-wrap items-center gap-3">
              <TabList
                ariaLabel="CLI 过滤"
                items={LOG_CLI_FILTER_ITEMS.map((item) => ({
                  ...item,
                  disabled: requestLogsAvailable === false,
                }))}
                value={cliKey}
                onChange={(nextCliKey) => dispatch({ type: "setCliKey", cliKey: nextCliKey })}
                size="sm"
                variant="underline"
                className="border-b-0"
                buttonClassName="shrink-0 whitespace-nowrap py-1"
              />

              <div aria-hidden="true" className="hidden h-3.5 w-px bg-line-subtle sm:block" />

              <TabList
                ariaLabel="错误范围过滤"
                items={LOG_ERROR_SCOPE_ITEMS.map((item) => ({
                  ...item,
                  disabled: requestLogsAvailable === false,
                }))}
                value={errorScope}
                onChange={(nextErrorScope) =>
                  dispatch({ type: "setErrorScope", errorScope: nextErrorScope })
                }
                size="sm"
                variant="underline"
                className="border-b-0"
                buttonClassName="shrink-0 whitespace-nowrap py-1"
              />

              <div aria-hidden="true" className="hidden h-3.5 w-px bg-line-subtle sm:block" />

              <Popover
                disabled={requestLogsAvailable === false}
                className={cn(
                  "h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                  hasAppliedTimeRange ? "font-semibold text-foreground" : "text-muted-foreground"
                )}
                trigger={
                  <>
                    <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{hasAppliedTimeRange ? "已设置范围" : "全部时间"}</span>
                  </>
                }
                align="start"
                contentClassName="w-[min(22rem,calc(100vw-2rem))] p-4"
              >
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-3 gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        dispatch({ type: "setQuickTimeRange", range: quickTimeRange("lastHour") })
                      }
                    >
                      1小时内
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        dispatch({ type: "setQuickTimeRange", range: quickTimeRange("today") })
                      }
                    >
                      今天
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        dispatch({ type: "setQuickTimeRange", range: quickTimeRange("yesterday") })
                      }
                    >
                      昨天
                    </Button>
                  </div>

                  <label className="space-y-1 text-xs font-medium text-muted-foreground">
                    <span>开始</span>
                    <Input
                      aria-label="开始时间"
                      aria-invalid={!timeRangeValid}
                      aria-describedby={!timeRangeValid ? "logs-time-range-error" : undefined}
                      type="datetime-local"
                      step={60}
                      mono
                      className="h-8 text-xs"
                      value={timeFromDraft}
                      onChange={(event) =>
                        dispatch({ type: "setTimeFromDraft", value: event.target.value })
                      }
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-muted-foreground">
                    <span>结束</span>
                    <Input
                      aria-label="结束时间"
                      aria-invalid={!timeRangeValid}
                      aria-describedby={!timeRangeValid ? "logs-time-range-error" : undefined}
                      type="datetime-local"
                      step={60}
                      mono
                      className="h-8 text-xs"
                      value={timeToDraft}
                      onChange={(event) =>
                        dispatch({ type: "setTimeToDraft", value: event.target.value })
                      }
                    />
                  </label>
                  {!timeRangeValid ? (
                    <div
                      id="logs-time-range-error"
                      role="alert"
                      className="text-xs text-rose-600 dark:text-rose-400"
                    >
                      结束时间必须晚于开始时间
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => dispatch({ type: "clearTimeRange" })}
                      disabled={!timeFromDraft && !timeToDraft && !hasAppliedTimeRange}
                    >
                      清除
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => dispatch({ type: "applyTimeRange", range: timeDraft })}
                      disabled={!timeRangeValid}
                    >
                      应用
                    </Button>
                  </div>
                </div>
              </Popover>
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  "h-7 gap-1 px-2 text-xs",
                  advancedFiltersOpen || advancedFilterCount > 0
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                aria-expanded={advancedFiltersOpen}
                aria-controls="logs-advanced-filters"
                onClick={() => setAdvancedFiltersOpen(!advancedFiltersOpen)}
              >
                高级筛选
                {advancedFilterCount > 0 ? (
                  <span className="font-mono text-[11px] tabular-nums text-primary">
                    {advancedFilterCount}
                  </span>
                ) : null}
              </Button>
              <div aria-hidden="true" className="hidden h-3.5 w-px bg-line-subtle sm:block" />
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={showInternalProbes}
                onClick={handleToggleShowInternalProbes}
                disabled={requestLogsAvailable === false}
                className={cn(
                  "h-7 gap-1.5 whitespace-nowrap px-2 text-xs",
                  showInternalProbes
                    ? "font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full transition-colors",
                    showInternalProbes ? "bg-primary" : "bg-muted-foreground/45"
                  )}
                />
                显示探测与测试
              </Button>
            </div>

            {advancedFiltersOpen ? (
              <div
                id="logs-advanced-filters"
                className="space-y-1.5 border-t border-line-subtle bg-surface-inset/45 px-2.5 py-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs">
                    <label className="inline-flex items-baseline gap-1.5 text-muted-foreground">
                      <span className="shrink-0 text-[11px]">status:</span>
                      <Input
                        aria-label="Status"
                        aria-invalid={!statusFilterValid}
                        aria-describedby={
                          !statusFilterValid ? "logs-status-filter-error" : undefined
                        }
                        value={statusFilter}
                        onChange={(event) =>
                          dispatch({ type: "setStatusFilter", statusFilter: event.target.value })
                        }
                        placeholder="例：499 / 524 / !200 / >=400"
                        mono
                        className="h-6 w-44 rounded-none border-0 border-b border-line-strong bg-transparent px-1 py-0 text-xs shadow-none focus-visible:border-primary focus-visible:ring-0"
                        disabled={requestLogsAvailable === false}
                      />
                    </label>

                    <label className="inline-flex items-baseline gap-1.5 text-muted-foreground">
                      <span className="shrink-0 text-[11px]">error_code:</span>
                      <Input
                        aria-label="error_code"
                        value={errorCodeFilter}
                        onChange={(event) =>
                          dispatch({
                            type: "setErrorCodeFilter",
                            errorCodeFilter: event.target.value,
                          })
                        }
                        placeholder={`例：${GatewayErrorCodes.UPSTREAM_TIMEOUT}`}
                        mono
                        className="h-6 w-44 rounded-none border-0 border-b border-line-strong bg-transparent px-1 py-0 text-xs shadow-none focus-visible:border-primary focus-visible:ring-0"
                        disabled={requestLogsAvailable === false}
                      />
                    </label>

                    <label className="inline-flex items-baseline gap-1.5 text-muted-foreground">
                      <span className="shrink-0 text-[11px]">path:</span>
                      <Input
                        aria-label="Path"
                        value={pathFilter}
                        onChange={(event) =>
                          dispatch({ type: "setPathFilter", pathFilter: event.target.value })
                        }
                        placeholder="例：/v1/messages"
                        mono
                        className="h-6 w-36 rounded-none border-0 border-b border-line-strong bg-transparent px-1 py-0 text-xs shadow-none focus-visible:border-primary focus-visible:ring-0"
                        disabled={requestLogsAvailable === false}
                      />
                    </label>
                  </div>

                  <div
                    role="group"
                    aria-label="观测快捷筛选"
                    className="flex flex-wrap items-center gap-1"
                  >
                    {OBSERVATION_FILTERS.map(({ key, label }) => {
                      const active = observationFilters[key];
                      return (
                        <Button
                          key={key}
                          variant="ghost"
                          size="sm"
                          aria-pressed={active}
                          onClick={() => dispatch({ type: "toggleObservationFilter", key })}
                          disabled={requestLogsAvailable === false}
                          className={cn(
                            "h-6 gap-1.5 px-2 text-xs",
                            active
                              ? "font-semibold text-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                            />
                          ) : null}
                          {label}
                        </Button>
                      );
                    })}
                  </div>
                </div>
                {!statusFilterValid ? (
                  <div
                    id="logs-status-filter-error"
                    className="text-[11px] leading-4 text-rose-600 dark:text-rose-400"
                  >
                    表达式不合法：支持 499 / !200 / &gt;=400 / &lt;=399
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <HomeRequestLogsPanel
        richMetricsRow
        displayOptions={{
          customTooltip: showCustomTooltip,
          openLogsPageButton: false,
          compactModeToggle: false,
          header: false,
        }}
        compactModeOverride={false}
        emptyStateTitle={activeFilterCount > 0 ? "没有符合筛选条件的代理记录" : "当前没有代理记录"}
        traces={displayedPresentation.traces}
        activeRequests={displayedPresentation.activeRequests}
        activeRequestsAvailable={displayedPresentation.activeRequestsAvailable}
        requestLogs={displayedPresentation.requestLogs}
        requestLogsLoading={requestLogsLoading}
        requestLogsRefreshing={requestLogsRefreshing}
        requestLogsAvailable={displayedPresentation.requestLogsAvailable}
        requestLogOrder="source"
        onRefreshRequestLogs={refreshSnapshotManually}
        pendingNewRequestCount={pendingNewRequestCount}
        onRequestLogsTopChange={handleRequestLogsTopChange}
        onRequestLogsScrollMetrics={handleRequestLogsScrollMetrics}
        onShowNewRequestLogs={handleShowNewRequestLogs}
        presentationResetKey={presentationResetKey}
        activityClockNowMs={activeFrozenPresentation?.frozenAtMs}
        selectedLogId={selectedLogId}
        onSelectLogId={setSelectedLogId}
      />

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line-subtle bg-surface-inset/40 px-5 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            本页 {displayedPresentation.requestLogs.length} 条
          </span>
          <div className="hidden h-4 w-px bg-line-subtle sm:block" />
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>每页</span>
            <Select
              aria-label="每页条数"
              value={String(pageSize)}
              onChange={(event) => {
                const nextPageSize = Number(event.target.value);
                if (isLogsPageSize(nextPageSize)) {
                  dispatch({ type: "setPageSize", pageSize: nextPageSize });
                }
              }}
              className="h-7 w-20 rounded-md pl-2.5 pr-7 text-xs"
              mono
              disabled={requestLogsAvailable === false}
            >
              {LOGS_PAGE_SIZE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
            <span>条</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label="刷新并重建分页"
            title="刷新并重建分页"
            onClick={refreshSnapshotManually}
            disabled={requestLogsPageFetching || requestLogsAvailable === false}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label="上一页"
            title="上一页"
            onClick={() => goToPage(displayedPage - 1)}
            disabled={
              displayedPage <= 1 || requestLogsPageFetching || requestLogsAvailable === false
            }
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <label className="flex items-center gap-1.5 px-1 font-mono text-xs tabular-nums text-muted-foreground">
            <span>第</span>
            <Input
              aria-label="跳转页码"
              type="number"
              min={1}
              max={totalPageCount}
              list="request-log-page-options"
              value={pageInput}
              onChange={(event) =>
                dispatch({ type: "setPageInput", pageInput: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") goToPage(pageInputTarget);
              }}
              mono
              className="h-7 w-16 px-2 text-center text-xs tabular-nums"
              disabled={requestLogsPageFetching || requestLogsAvailable === false}
            />
            <datalist id="request-log-page-options">
              {pageOptions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
            <span>/ {totalPageCount} 页</span>
          </label>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => goToPage(pageInputTarget)}
            disabled={
              pageInputTarget == null || requestLogsPageFetching || requestLogsAvailable === false
            }
          >
            跳转
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label="下一页"
            title="下一页"
            onClick={() => goToPage(displayedPage + 1)}
            disabled={
              displayedPage >= totalPageCount ||
              requestLogsPageFetching ||
              requestLogsAvailable === false
            }
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <RequestLogDetailDialog selectedLogId={selectedLogId} onSelectLogId={setSelectedLogId} />
    </div>
  );
}
