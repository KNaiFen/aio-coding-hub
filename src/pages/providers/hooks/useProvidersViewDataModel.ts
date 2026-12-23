// Usage: Data-model hook for ProvidersView orchestration.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import { PointerSensor, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { logToConsole } from "../../../services/consoleLog";
import type { GatewayProviderCircuitStatus } from "../../../services/gateway/gateway";
import {
  type CliKey,
  type ProviderAvailabilityOverrides,
  type ProviderAvailabilityResult,
  type ProviderRouteRow,
  type ProviderSummary,
} from "../../../services/providers/providers";
import {
  useProviderIqQuarantineClearMutation,
  useProviderIqTimelinesQuery,
} from "../../../query/iqTest";
import type { ProviderIqTimeline } from "../../../services/providers/iqTest";
import {
  summarizeGatewayCircuitRows,
  useGatewayCircuitAutoRefresh,
  useGatewayCircuitResetCliMutation,
  useGatewayCircuitResetProviderMutation,
  useGatewaySessionsListQuery,
  useGatewayCircuitStatusQuery,
} from "../../../query/gateway";
import {
  useDefaultRouteProvidersQuery,
  useDefaultRouteProviderSetSessionReusePriorityMutation,
  useDefaultRouteProvidersSetOrderMutation,
  useProviderDeleteMutation,
  useProviderAvailabilityTimelinesQuery,
  useProviderDuplicateMutation,
  useProviderSetEnabledMutation,
  useProviderTestAvailabilityMutation,
  useProvidersListQuery,
  useProvidersReorderMutation,
} from "../../../query/providers";
import {
  useSortModeActiveListQuery,
  useSortModeActiveSetMutation,
  useSortModeCreateMutation,
  useSortModeDeleteMutation,
  useSortModeProvidersListQuery,
  useSortModeProviderSetEnabledMutation,
  useSortModeProviderSetSessionReusePriorityMutation,
  useSortModeProvidersSetOrderMutation,
  useSortModeRenameMutation,
  useSortModesListQuery,
} from "../../../query/sortModes";
import type {
  SortModeActiveRow,
  SortModeProviderRow,
  SortModeSummary,
} from "../../../services/providers/sortModes";
import type { ProviderEditorInitialValues } from "../providerDuplicate";
import { reorderVisibleItems } from "../reorderVisibleItems";

type CreateDialogState = {
  cliKey: CliKey;
  initialValues: ProviderEditorInitialValues | null;
};

type ProviderRefreshResult = { error: unknown | null };
type ProviderActionMap = Record<number, boolean>;
type ProviderActionMapSetter = Dispatch<SetStateAction<ProviderActionMap>>;

type RouteDraftSelection = { kind: "default"; modeId: null } | { kind: "mode"; modeId: number };

type PendingRouteActivation = {
  cliKey: CliKey;
  modeId: number | null;
  label: string;
  activeSessionCount: number;
};

type ProviderUiState = {
  activeCli: CliKey;
  selectedTags: Set<string>;
  providerSearch: string;
  createDialogState: CreateDialogState | null;
  editTarget: ProviderSummary | null;
  deleteTarget: ProviderSummary | null;
  routeDraftInitialized: boolean;
  routeDraftSelection: RouteDraftSelection;
};

type ModeProvidersState = {
  resetKey: string;
  rows: SortModeProviderRow[];
};

type CreateModeDialogState = {
  open: boolean;
  name: string;
};

type RenameModeDialogState = {
  open: boolean;
  name: string;
};

export type ProviderProbeExecution =
  | { status: "completed"; result: ProviderAvailabilityResult }
  | { status: "empty" }
  | { status: "failed"; error: string }
  | { status: "skipped" };

type ProviderActionState = {
  activeCli: CliKey;
  circuitResetting: ProviderActionMap;
  circuitResettingAll: boolean;
  duplicatingByProviderId: ProviderActionMap;
  testingByProviderId: ProviderActionMap;
  iqQuarantineClearing: ProviderActionMap;
};

function createProviderUiState(activeCli: CliKey): ProviderUiState {
  return {
    activeCli,
    selectedTags: new Set(),
    providerSearch: "",
    createDialogState: null,
    editTarget: null,
    deleteTarget: null,
    routeDraftInitialized: false,
    routeDraftSelection: { kind: "default", modeId: null },
  };
}

function createProviderActionState(activeCli: CliKey): ProviderActionState {
  return {
    activeCli,
    circuitResetting: {},
    circuitResettingAll: false,
    duplicatingByProviderId: {},
    testingByProviderId: {},
    iqQuarantineClearing: {},
  };
}

function modeProvidersResetKey(
  activeCli: CliKey,
  selection: RouteDraftSelection,
  rows: SortModeProviderRow[]
) {
  if (selection.kind !== "mode") return `${activeCli}:default`;
  return `${activeCli}:mode:${selection.modeId}:${rows
    .map((row) => `${row.provider_id}:${row.enabled}:${row.session_reuse_priority}`)
    .join(",")}`;
}

const EMPTY_SORT_MODES: SortModeSummary[] = [];
const EMPTY_MODE_PROVIDERS: SortModeProviderRow[] = [];
const CLOSED_CREATE_MODE_DIALOG: CreateModeDialogState = { open: false, name: "" };
const CLOSED_RENAME_MODE_DIALOG: RenameModeDialogState = { open: false, name: "" };

const EMPTY_ROUTE_ROWS: ProviderRouteRow[] = [];

type CodexBridgeSourceCliKey = Exclude<CliKey, "grok">;

function allCodexBridgeSourceCliKeys<T extends readonly CodexBridgeSourceCliKey[]>(
  keys: T &
    (Exclude<CodexBridgeSourceCliKey, T[number]> extends never
      ? unknown
      : readonly ["missing", Exclude<CodexBridgeSourceCliKey, T[number]>])
) {
  return keys;
}

const CODEX_BRIDGE_SOURCE_CLI_KEYS = allCodexBridgeSourceCliKeys([
  "codex",
  "claude",
  "gemini",
] as const);

function emptyActiveModeByCli(): Record<CliKey, number | null> {
  return {
    claude: null,
    codex: null,
    gemini: null,
    grok: null,
  };
}

function buildActiveModeByCli(rows: SortModeActiveRow[]) {
  const next = emptyActiveModeByCli();
  for (const row of rows) {
    next[row.cli_key] = row.mode_id ?? null;
  }
  return next;
}

function routeDraftKey(selection: RouteDraftSelection) {
  return selection.kind === "default" ? "default" : `mode:${selection.modeId}`;
}

function beginProviderAction(ref: MutableRefObject<ProviderActionMap>, providerId: number) {
  if (ref.current[providerId]) {
    return false;
  }

  ref.current = { ...ref.current, [providerId]: true };
  return true;
}

function finishProviderAction(ref: MutableRefObject<ProviderActionMap>, providerId: number) {
  if (!ref.current[providerId]) {
    return;
  }

  const next = { ...ref.current };
  delete next[providerId];
  ref.current = next;
}

function beginStatefulProviderAction(
  ref: MutableRefObject<ProviderActionMap>,
  setState: ProviderActionMapSetter,
  providerId: number
) {
  if (!beginProviderAction(ref, providerId)) {
    return false;
  }

  setState((current) => ({ ...current, [providerId]: true }));
  return true;
}

function finishStatefulProviderAction(
  ref: MutableRefObject<ProviderActionMap>,
  setState: ProviderActionMapSetter,
  providerId: number
) {
  if (!ref.current[providerId]) {
    return;
  }

  finishProviderAction(ref, providerId);
  setState((current) => {
    if (!current[providerId]) return current;
    const next = { ...current };
    delete next[providerId];
    return next;
  });
}

export function useProvidersViewDataModel(activeCli: CliKey, availabilityHours = 6) {
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeCliRef = useRef(activeCli);
  useEffect(() => {
    activeCliRef.current = activeCli;
  }, [activeCli]);

  const providersQuery = useProvidersListQuery(activeCli);
  const providers = useMemo<ProviderSummary[]>(
    () => providersQuery.data ?? [],
    [providersQuery.data]
  );
  const providerIds = useMemo(() => providers.map((provider) => provider.id), [providers]);
  const providerAvailabilityQuery = useProviderAvailabilityTimelinesQuery(
    providerIds,
    availabilityHours
  );
  const availabilityByProviderId = useMemo(
    () =>
      Object.fromEntries(
        (providerAvailabilityQuery.data ?? []).map((timeline) => [timeline.provider_id, timeline])
      ),
    [providerAvailabilityQuery.data]
  );
  const providerIqTimelinesQuery = useProviderIqTimelinesQuery(
    providerIds,
    availabilityHours,
    36
  );
  const iqTimelineByProviderId = useMemo<Record<number, ProviderIqTimeline>>(
    () =>
      Object.fromEntries(
        (providerIqTimelinesQuery.data ?? []).map((timeline) => [timeline.providerId, timeline])
      ),
    [providerIqTimelinesQuery.data]
  );
  const codexProvidersQuery = useProvidersListQuery("codex", { enabled: activeCli === "claude" });
  const codexProviders = useMemo<ProviderSummary[]>(
    () => codexProvidersQuery.data ?? [],
    [codexProvidersQuery.data]
  );
  const claudeProvidersForBridgeQuery = useProvidersListQuery("claude", {
    enabled: activeCli === "codex" && CODEX_BRIDGE_SOURCE_CLI_KEYS.includes("claude"),
  });
  const claudeProvidersForBridge = useMemo<ProviderSummary[]>(
    () => claudeProvidersForBridgeQuery.data ?? [],
    [claudeProvidersForBridgeQuery.data]
  );
  const geminiProvidersForBridgeQuery = useProvidersListQuery("gemini", {
    enabled: activeCli === "codex" && CODEX_BRIDGE_SOURCE_CLI_KEYS.includes("gemini"),
  });
  const geminiProvidersForBridge = useMemo<ProviderSummary[]>(
    () => geminiProvidersForBridgeQuery.data ?? [],
    [geminiProvidersForBridgeQuery.data]
  );
  const bridgeSourceProviders = useMemo<ProviderSummary[]>(
    () =>
      activeCli === "codex" && CODEX_BRIDGE_SOURCE_CLI_KEYS.includes("codex")
        ? [...providers, ...claudeProvidersForBridge, ...geminiProvidersForBridge]
        : codexProviders,
    [activeCli, claudeProvidersForBridge, codexProviders, geminiProvidersForBridge, providers]
  );
  const providersLoading = providersQuery.isFetching;
  const defaultRouteQuery = useDefaultRouteProvidersQuery(activeCli);
  const sortModesQuery = useSortModesListQuery();
  const sortModeActiveQuery = useSortModeActiveListQuery();

  const sourceProvidersById = useMemo(
    () => Object.fromEntries(bridgeSourceProviders.map((provider) => [provider.id, provider])),
    [bridgeSourceProviders]
  );
  const sourceProviderNamesById = useMemo(
    () => Object.fromEntries(bridgeSourceProviders.map((provider) => [provider.id, provider.name])),
    [bridgeSourceProviders]
  );

  const providersRef = useRef(providers);
  useEffect(() => {
    providersRef.current = providers;
  }, [providers]);
  const providersRefreshTokenByCliRef = useRef<Partial<Record<CliKey, number>>>({});
  const providersRefreshNextTokenRef = useRef(0);
  const providerReorderSaveTokenByCliRef = useRef<Partial<Record<CliKey, number>>>({});
  const providerReorderNextSaveTokenRef = useRef(0);
  const [providerUiState, setProviderUiState] = useState<ProviderUiState>(() =>
    createProviderUiState(activeCli)
  );
  let effectiveProviderUiState = providerUiState;

  if (providerUiState.activeCli !== activeCli) {
    effectiveProviderUiState = createProviderUiState(activeCli);
    setProviderUiState(effectiveProviderUiState);
  }

  const {
    selectedTags,
    providerSearch,
    createDialogState,
    editTarget,
    deleteTarget,
    routeDraftSelection: storedRouteDraftSelection,
  } = effectiveProviderUiState;
  let routeDraftSelection = storedRouteDraftSelection;
  const setSelectedTags: Dispatch<SetStateAction<Set<string>>> = useCallback((value) => {
    setProviderUiState((current) => ({
      ...current,
      selectedTags: typeof value === "function" ? value(current.selectedTags) : value,
    }));
  }, []);
  const setProviderSearch: Dispatch<SetStateAction<string>> = useCallback((value) => {
    setProviderUiState((current) => ({
      ...current,
      providerSearch: typeof value === "function" ? value(current.providerSearch) : value,
    }));
  }, []);
  const setCreateDialogState: Dispatch<SetStateAction<CreateDialogState | null>> = useCallback(
    (value) => {
      setProviderUiState((current) => ({
        ...current,
        createDialogState: typeof value === "function" ? value(current.createDialogState) : value,
      }));
    },
    []
  );
  const setEditTarget: Dispatch<SetStateAction<ProviderSummary | null>> = useCallback((value) => {
    setProviderUiState((current) => ({
      ...current,
      editTarget: typeof value === "function" ? value(current.editTarget) : value,
    }));
  }, []);
  const setDeleteTarget: Dispatch<SetStateAction<ProviderSummary | null>> = useCallback((value) => {
    setProviderUiState((current) => ({
      ...current,
      deleteTarget: typeof value === "function" ? value(current.deleteTarget) : value,
    }));
  }, []);
  const setRouteDraftSelection: Dispatch<SetStateAction<RouteDraftSelection>> = useCallback(
    (value) => {
      setProviderUiState((current) => ({
        ...current,
        routeDraftInitialized: true,
        routeDraftSelection:
          typeof value === "function" ? value(current.routeDraftSelection) : value,
      }));
    },
    []
  );
  const routeDraftSelectionRef = useRef(routeDraftSelection);
  const [modeProvidersState, setModeProvidersState] = useState<ModeProvidersState>(() => ({
    resetKey: "",
    rows: EMPTY_MODE_PROVIDERS,
  }));
  const modeProvidersRef = useRef(modeProvidersState.rows);
  const setModeProviders = useCallback((rows: SortModeProviderRow[]) => {
    modeProvidersRef.current = rows;
    setModeProvidersState((current) => ({ ...current, rows }));
  }, []);
  const [routeSaving, setRouteSaving] = useState(false);
  const routeSavingRef = useRef(false);
  const [createModeDialogState, setCreateModeDialogState] =
    useState<CreateModeDialogState>(CLOSED_CREATE_MODE_DIALOG);
  const createModeDialogOpen = createModeDialogState.open;
  const createModeName = createModeDialogState.name;
  const setCreateModeDialogOpen: Dispatch<SetStateAction<boolean>> = useCallback((value) => {
    setCreateModeDialogState((current) => {
      const open = typeof value === "function" ? value(current.open) : value;
      if (open === current.open) return current;
      return open ? { open: true, name: "" } : { ...current, open: false };
    });
  }, []);
  const setCreateModeName: Dispatch<SetStateAction<string>> = useCallback((value) => {
    setCreateModeDialogState((current) => ({
      ...current,
      name: typeof value === "function" ? value(current.name) : value,
    }));
  }, []);
  const [createModeSaving, setCreateModeSaving] = useState(false);
  const [renameModeDialogState, setRenameModeDialogState] =
    useState<RenameModeDialogState>(CLOSED_RENAME_MODE_DIALOG);
  const renameModeDialogOpen = renameModeDialogState.open;
  const renameModeName = renameModeDialogState.name;
  const [renameModeSaving, setRenameModeSaving] = useState(false);
  const [deleteModeTarget, setDeleteModeTarget] = useState<SortModeSummary | null>(null);
  const [deleteModeDeleting, setDeleteModeDeleting] = useState(false);
  const [activatingRoute, setActivatingRoute] = useState(false);
  const activatingRouteRef = useRef(false);
  const [pendingRouteActivation, setPendingRouteActivation] =
    useState<PendingRouteActivation | null>(null);

  const circuitQuery = useGatewayCircuitStatusQuery(activeCli);
  const activeSessionsQuery = useGatewaySessionsListQuery(50, {
    refetchIntervalMs: 5000,
  });
  const activeSessions = activeSessionsQuery.data ?? [];
  const circuitRows = useMemo<GatewayProviderCircuitStatus[]>(
    () => circuitQuery.data ?? [],
    [circuitQuery.data]
  );
  const circuitLoading = circuitQuery.isFetching;
  const circuitSummary = useMemo(() => summarizeGatewayCircuitRows(circuitRows), [circuitRows]);
  const circuitByProviderId = circuitSummary.byProviderId;
  useGatewayCircuitAutoRefresh(activeCli, circuitSummary);

  const [providerActionState, setProviderActionState] = useState<ProviderActionState>(() =>
    createProviderActionState(activeCli)
  );
  let effectiveProviderActionState = providerActionState;
  const circuitResettingRef = useRef<ProviderActionMap>({});
  const circuitResettingAllRef = useRef(false);
  const duplicatingByProviderIdRef = useRef<ProviderActionMap>({});
  const testingByProviderIdRef = useRef<ProviderActionMap>({});
  const iqQuarantineClearingRef = useRef<ProviderActionMap>({});
  const togglingByProviderIdRef = useRef<ProviderActionMap>({});
  const providerActionScopeRef = useRef(0);

  if (providerActionState.activeCli !== activeCli) {
    effectiveProviderActionState = createProviderActionState(activeCli);
    setProviderActionState(effectiveProviderActionState);
  }

  useEffect(() => {
    // A new visit to the same CLI must not share the previous visit's action locks.
    providerActionScopeRef.current += 1;
    togglingByProviderIdRef.current = {};
    circuitResettingRef.current = {};
    circuitResettingAllRef.current = false;
    duplicatingByProviderIdRef.current = {};
    testingByProviderIdRef.current = {};
    iqQuarantineClearingRef.current = {};
  }, [activeCli]);

  const {
    circuitResetting,
    circuitResettingAll,
    duplicatingByProviderId,
    testingByProviderId,
    iqQuarantineClearing,
  } = effectiveProviderActionState;
  const setProviderActionMap = useCallback(
    (
      key:
        | "circuitResetting"
        | "duplicatingByProviderId"
        | "testingByProviderId"
        | "iqQuarantineClearing",
      value: SetStateAction<ProviderActionMap>
    ) => {
      setProviderActionState((current) => ({
        ...current,
        [key]: typeof value === "function" ? value(current[key]) : value,
      }));
    },
    []
  );
  const setCircuitResetting: ProviderActionMapSetter = useCallback(
    (value) => setProviderActionMap("circuitResetting", value),
    [setProviderActionMap]
  );
  const setDuplicatingByProviderId: ProviderActionMapSetter = useCallback(
    (value) => setProviderActionMap("duplicatingByProviderId", value),
    [setProviderActionMap]
  );
  const setTestingByProviderId: ProviderActionMapSetter = useCallback(
    (value) => setProviderActionMap("testingByProviderId", value),
    [setProviderActionMap]
  );
  const setIqQuarantineClearing: ProviderActionMapSetter = useCallback(
    (value) => setProviderActionMap("iqQuarantineClearing", value),
    [setProviderActionMap]
  );
  const setCircuitResettingAll: Dispatch<SetStateAction<boolean>> = useCallback((value) => {
    setProviderActionState((current) => ({
      ...current,
      circuitResettingAll: typeof value === "function" ? value(current.circuitResettingAll) : value,
    }));
  }, []);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const [providersRefreshingByCli, setProvidersRefreshingByCli] = useState<
    Partial<Record<CliKey, boolean>>
  >({});

  const resetCircuitProviderMutation = useGatewayCircuitResetProviderMutation();
  const resetCircuitCliMutation = useGatewayCircuitResetCliMutation();
  const providerSetEnabledMutation = useProviderSetEnabledMutation();
  const providerDeleteMutation = useProviderDeleteMutation();
  const providerDuplicateMutation = useProviderDuplicateMutation();
  const providersReorderMutation = useProvidersReorderMutation();
  const defaultRouteSetOrderMutation = useDefaultRouteProvidersSetOrderMutation();
  const defaultRouteSetSessionReusePriorityMutation =
    useDefaultRouteProviderSetSessionReusePriorityMutation();
  const sortModeCreateMutation = useSortModeCreateMutation();
  const sortModeRenameMutation = useSortModeRenameMutation();
  const sortModeDeleteMutation = useSortModeDeleteMutation();
  const sortModeActiveSetMutation = useSortModeActiveSetMutation();
  const sortModeProvidersSetOrderMutation = useSortModeProvidersSetOrderMutation();
  const sortModeProviderSetEnabledMutation = useSortModeProviderSetEnabledMutation();
  const sortModeProviderSetSessionReusePriorityMutation =
    useSortModeProviderSetSessionReusePriorityMutation();
  const testAvailabilityMutation = useProviderTestAvailabilityMutation();
  const clearIqQuarantineMutation = useProviderIqQuarantineClearMutation();

  const sortModes = sortModesQuery.data ?? EMPTY_SORT_MODES;
  const sortModesLoading = sortModesQuery.isLoading || sortModeActiveQuery.isLoading;
  const sortModesAvailable =
    sortModesQuery.data != null && sortModeActiveQuery.data != null ? true : null;
  const routeDraftModeMissing =
    routeDraftSelection.kind === "mode" &&
    !sortModes.some((mode) => mode.id === routeDraftSelection.modeId);
  if (routeDraftModeMissing) {
    routeDraftSelection = { kind: "default", modeId: null };
    setRouteDraftSelection(routeDraftSelection);
  }
  const activeModeByCli = useMemo(
    () => buildActiveModeByCli(sortModeActiveQuery.data ?? []),
    [sortModeActiveQuery.data]
  );
  const activeModeId = activeModeByCli[activeCli] ?? null;
  useEffect(() => {
    if (sortModesQuery.data == null || sortModeActiveQuery.data == null) return;

    setProviderUiState((current) => {
      if (current.activeCli !== activeCli || current.routeDraftInitialized) return current;

      const activeModeExists =
        activeModeId != null && sortModes.some((mode) => mode.id === activeModeId);
      return {
        ...current,
        routeDraftInitialized: true,
        routeDraftSelection: activeModeExists
          ? { kind: "mode", modeId: activeModeId }
          : { kind: "default", modeId: null },
      };
    });
  }, [activeCli, activeModeId, sortModeActiveQuery.data, sortModes, sortModesQuery.data]);
  const selectedSortMode = useMemo(
    () =>
      routeDraftSelection.kind === "mode"
        ? (sortModes.find((mode) => mode.id === routeDraftSelection.modeId) ?? null)
        : null,
    [routeDraftSelection, sortModes]
  );
  const setRenameModeDialogOpen: Dispatch<SetStateAction<boolean>> = useCallback(
    (value) => {
      setRenameModeDialogState((current) => {
        const open = typeof value === "function" ? value(current.open) : value;
        if (open === current.open) return current;
        return open
          ? { open: true, name: selectedSortMode?.name ?? "" }
          : { ...current, open: false };
      });
    },
    [selectedSortMode]
  );
  const setRenameModeName: Dispatch<SetStateAction<string>> = useCallback((value) => {
    setRenameModeDialogState((current) => ({
      ...current,
      name: typeof value === "function" ? value(current.name) : value,
    }));
  }, []);
  const selectedRouteLabel =
    routeDraftSelection.kind === "default"
      ? "Default"
      : (selectedSortMode?.name ?? `#${routeDraftSelection.modeId}`);
  const currentRouteActive =
    routeDraftSelection.kind === "default"
      ? activeModeId == null
      : activeModeId === routeDraftSelection.modeId;
  const providersById = useMemo(
    () => Object.fromEntries(providers.map((provider) => [provider.id, provider])),
    [providers]
  );
  const defaultRouteRows = defaultRouteQuery.data ?? EMPTY_ROUTE_ROWS;
  const activeModeForQuery =
    routeDraftSelection.kind === "mode" ? routeDraftSelection.modeId : null;
  const activeModeUuidForQuery =
    selectedSortMode?.id === activeModeForQuery ? selectedSortMode.mode_uuid : null;
  const modeProvidersQuery = useSortModeProvidersListQuery(
    {
      modeId: activeModeUuidForQuery == null ? null : activeModeForQuery,
      modeUuid: activeModeUuidForQuery,
      cliKey: activeCli,
    },
    {
      enabled:
        routeDraftSelection.kind === "mode" &&
        activeModeForQuery != null &&
        activeModeUuidForQuery != null,
    }
  );
  const modeProviderRows = modeProvidersQuery.data ?? EMPTY_MODE_PROVIDERS;
  const effectiveModeProvidersResetKey = modeProvidersResetKey(
    activeCli,
    routeDraftSelection,
    modeProviderRows
  );
  let modeProviders = modeProvidersState.rows;

  if (modeProvidersState.resetKey !== effectiveModeProvidersResetKey) {
    modeProviders = routeDraftSelection.kind === "mode" ? modeProviderRows : EMPTY_MODE_PROVIDERS;
    setModeProvidersState({ resetKey: effectiveModeProvidersResetKey, rows: modeProviders });
  }

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const provider of providers) {
      for (const tag of provider.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return counts;
  }, [providers]);

  const filteredProviders = useMemo(() => {
    const normalizedSearch = providerSearch.trim().toLowerCase();

    return providers.filter((provider) => {
      const matchesTags =
        selectedTags.size === 0 || (provider.tags ?? []).some((tag) => selectedTags.has(tag));
      if (!matchesTags) return false;
      if (!normalizedSearch) return true;
      return provider.name.toLowerCase().includes(normalizedSearch);
    });
  }, [providerSearch, providers, selectedTags]);

  useEffect(() => {
    routeDraftSelectionRef.current = routeDraftSelection;
  }, [routeDraftSelection]);

  useEffect(() => {
    modeProvidersRef.current = modeProviders;
  }, [modeProviders]);

  const beginProvidersRefresh = useCallback((cliKey: CliKey) => {
    if (providersRefreshTokenByCliRef.current[cliKey] != null) {
      return null;
    }

    const token = providersRefreshNextTokenRef.current + 1;
    providersRefreshNextTokenRef.current = token;
    providersRefreshTokenByCliRef.current = {
      ...providersRefreshTokenByCliRef.current,
      [cliKey]: token,
    };
    if (mountedRef.current) {
      setProvidersRefreshingByCli((current) => ({ ...current, [cliKey]: true }));
    }
    return token;
  }, []);

  const finishProvidersRefresh = useCallback((cliKey: CliKey, token: number) => {
    if (providersRefreshTokenByCliRef.current[cliKey] !== token) {
      return;
    }

    const next = { ...providersRefreshTokenByCliRef.current };
    delete next[cliKey];
    providersRefreshTokenByCliRef.current = next;
    if (!mountedRef.current) {
      return;
    }

    setProvidersRefreshingByCli((current) => {
      if (!current[cliKey]) return current;
      const nextState = { ...current };
      delete nextState[cliKey];
      return nextState;
    });
  }, []);

  const refreshProviders = useCallback(async () => {
    const cliKey = activeCliRef.current;
    const refreshToken = beginProvidersRefresh(cliKey);
    if (refreshToken == null) return;

    const refreshes: Array<Promise<ProviderRefreshResult>> = [providersQuery.refetch()];
    if (cliKey === "claude") {
      refreshes.push(codexProvidersQuery.refetch());
    } else if (cliKey === "codex") {
      refreshes.push(claudeProvidersForBridgeQuery.refetch());
      refreshes.push(geminiProvidersForBridgeQuery.refetch());
    }

    try {
      const results = await Promise.allSettled(refreshes);
      const hasError = results.some(
        (result) => result.status === "rejected" || result.value.error != null
      );
      if (mountedRef.current && activeCliRef.current === cliKey && hasError) {
        toast("刷新供应商列表失败：请查看控制台日志");
      }
    } finally {
      finishProvidersRefresh(cliKey, refreshToken);
    }
  }, [
    beginProvidersRefresh,
    claudeProvidersForBridgeQuery,
    codexProvidersQuery,
    finishProvidersRefresh,
    geminiProvidersForBridgeQuery,
    providersQuery,
  ]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );

  const beginProviderReorderSave = useCallback((cliKey: CliKey) => {
    if (providerReorderSaveTokenByCliRef.current[cliKey] != null) {
      return null;
    }

    const token = providerReorderNextSaveTokenRef.current + 1;
    providerReorderNextSaveTokenRef.current = token;
    providerReorderSaveTokenByCliRef.current = {
      ...providerReorderSaveTokenByCliRef.current,
      [cliKey]: token,
    };
    return token;
  }, []);

  const finishProviderReorderSave = useCallback((cliKey: CliKey, token: number) => {
    if (providerReorderSaveTokenByCliRef.current[cliKey] !== token) {
      return;
    }

    const next = { ...providerReorderSaveTokenByCliRef.current };
    delete next[cliKey];
    providerReorderSaveTokenByCliRef.current = next;
  }, []);

  function openCreateDialog(
    cliKey: CliKey,
    initialValues: ProviderEditorInitialValues | null = null
  ) {
    setCreateDialogState({ cliKey, initialValues });
  }

  const toggleProviderEnabled = useCallback(
    async (provider: ProviderSummary) => {
      if (!beginProviderAction(togglingByProviderIdRef, provider.id)) {
        return;
      }
      const scope = providerActionScopeRef.current;

      try {
        const next = await providerSetEnabledMutation.mutateAsync({
          providerId: provider.id,
          enabled: !provider.enabled,
        });
        if (!next) return;

        logToConsole("info", "更新 Provider 状态", { id: next.id, enabled: next.enabled });
        toast(next.enabled ? "已启用 Provider" : "已禁用 Provider");
      } catch (error) {
        logToConsole("error", "更新 Provider 状态失败", {
          error: String(error),
          id: provider.id,
        });
        toast(`更新失败：${String(error)}`);
      } finally {
        if (scope === providerActionScopeRef.current) {
          finishProviderAction(togglingByProviderIdRef, provider.id);
        }
      }
    },
    [providerSetEnabledMutation]
  );

  const resetCircuit = useCallback(
    async (provider: ProviderSummary) => {
      if (!beginStatefulProviderAction(circuitResettingRef, setCircuitResetting, provider.id)) {
        return;
      }
      const scope = providerActionScopeRef.current;

      try {
        await resetCircuitProviderMutation.mutateAsync({
          cliKey: provider.cli_key,
          providerId: provider.id,
        });

        toast("已解除熔断");
        void circuitQuery.refetch();
      } catch (error) {
        logToConsole("error", "解除熔断失败", {
          provider_id: provider.id,
          error: String(error),
        });
        toast(`解除熔断失败：${String(error)}`);
      } finally {
        if (scope === providerActionScopeRef.current) {
          finishStatefulProviderAction(circuitResettingRef, setCircuitResetting, provider.id);
        }
      }
    },
    [circuitQuery, resetCircuitProviderMutation, setCircuitResetting]
  );

  const resetCircuitAll = useCallback(
    async (cliKey: CliKey) => {
      if (circuitResettingAllRef.current) return;
      const scope = providerActionScopeRef.current;

      circuitResettingAllRef.current = true;
      setCircuitResettingAll(true);
      try {
        const count = await resetCircuitCliMutation.mutateAsync({ cliKey });
        toast(
          count != null && count > 0 ? `已解除 ${count} 个 Provider 的熔断` : "无 Provider 需要处理"
        );
        void circuitQuery.refetch();
      } catch (error) {
        logToConsole("error", "解除熔断（全部）失败", {
          cli: cliKey,
          error: String(error),
        });
        toast(`解除熔断失败：${String(error)}`);
      } finally {
        if (scope === providerActionScopeRef.current) {
          circuitResettingAllRef.current = false;
          setCircuitResettingAll(false);
        }
      }
    },
    [circuitQuery, resetCircuitCliMutation, setCircuitResettingAll]
  );

  const confirmRemoveProvider = useCallback(
    async (options?: { clearUsageStats?: boolean }) => {
      if (!deleteTarget || deletingRef.current) return;
      const clearUsageStats = options?.clearUsageStats === true;

      deletingRef.current = true;
      setDeleting(true);
      try {
        await providerDeleteMutation.mutateAsync({
          cliKey: deleteTarget.cli_key,
          providerId: deleteTarget.id,
          clearUsageStats,
        });

        logToConsole("info", "删除 Provider", {
          id: deleteTarget.id,
          name: deleteTarget.name,
          clear_usage_stats: clearUsageStats,
          delete_request_logs: clearUsageStats,
        });
        toast(
          clearUsageStats ? "Provider 已删除，相关请求日志和用量统计已删除" : "Provider 已删除"
        );
        setDeleteTarget(null);
      } catch (error) {
        logToConsole("error", "删除 Provider 失败", {
          error: String(error),
          id: deleteTarget.id,
        });
        toast(`删除失败：${String(error)}`);
      } finally {
        deletingRef.current = false;
        setDeleting(false);
      }
    },
    [deleteTarget, providerDeleteMutation, setDeleteTarget]
  );

  const duplicateProvider = useCallback(
    async (provider: ProviderSummary) => {
      if (
        !beginStatefulProviderAction(
          duplicatingByProviderIdRef,
          setDuplicatingByProviderId,
          provider.id
        )
      ) {
        return;
      }
      const scope = providerActionScopeRef.current;

      try {
        const duplicated = await providerDuplicateMutation.mutateAsync({
          providerId: provider.id,
        });
        if (!duplicated) return;

        logToConsole("info", "复制 Provider", {
          source_provider_id: provider.id,
          provider_id: duplicated.id,
          cli_key: duplicated.cli_key,
          name: duplicated.name,
        });
        toast(`已复制 Provider：${duplicated.name}`);
      } catch (error) {
        logToConsole("error", "复制 Provider 失败", {
          provider_id: provider.id,
          cli_key: provider.cli_key,
          error: String(error),
        });
        toast(`复制失败：${String(error)}`);
      } finally {
        if (scope === providerActionScopeRef.current) {
          finishStatefulProviderAction(
            duplicatingByProviderIdRef,
            setDuplicatingByProviderId,
            provider.id
          );
        }
      }
    },
    [providerDuplicateMutation, setDuplicatingByProviderId]
  );

  const runProviderProbe = useCallback(
    async (
      provider: ProviderSummary,
      overrides?: ProviderAvailabilityOverrides
    ): Promise<ProviderProbeExecution> => {
      if (
        !beginStatefulProviderAction(testingByProviderIdRef, setTestingByProviderId, provider.id)
      ) {
        return { status: "skipped" };
      }
      const scope = providerActionScopeRef.current;

      try {
        const result = await testAvailabilityMutation.mutateAsync({
          providerId: provider.id,
          ...overrides,
        });
        if (!result) return { status: "empty" };

        const model = result.tested_model
          ? result.requested_model && result.requested_model !== result.tested_model
            ? ` [${result.requested_model} -> ${result.tested_model}]`
            : ` [${result.tested_model}]`
          : "";
        if (result.ok) {
          const bridgeType = provider.bridge_type ?? "";
          const isExplicitCodexBridge =
            bridgeType === "codex_to_openai_chat" ||
            bridgeType === "codex_to_openai_responses" ||
            bridgeType === "codex_to_anthropic_messages";
          toast(
            isExplicitCodexBridge
              ? `${provider.name}: 转译请求可用${model} (${result.latency_ms}ms)`
              : `${provider.name}: 可用${model} (${result.latency_ms}ms)`
          );
        } else {
          toast(`${provider.name}: 不可用${model} — ${result.error ?? "未知错误"}`);
        }
        logToConsole("info", "供应商可用性测试", {
          provider_id: provider.id,
          ok: result.ok,
          latency_ms: result.latency_ms,
          status: result.status,
          error: result.error,
        });
        return { status: "completed", result };
      } catch (error) {
        const message = String(error);
        logToConsole("error", "供应商可用性测试失败", {
          provider_id: provider.id,
          error: message,
        });
        toast(`测试失败：${message}`);
        return { status: "failed", error: message };
      } finally {
        if (scope === providerActionScopeRef.current) {
          finishStatefulProviderAction(testingByProviderIdRef, setTestingByProviderId, provider.id);
        }
      }
    },
    [setTestingByProviderId, testAvailabilityMutation]
  );

  const testProviderAvailability = useCallback(
    async (provider: ProviderSummary, overrides?: ProviderAvailabilityOverrides) => {
      await runProviderProbe(provider, overrides);
    },
    [runProviderProbe]
  );

  const clearIqQuarantine = useCallback(
    async (provider: ProviderSummary) => {
      if (
        !beginStatefulProviderAction(
          iqQuarantineClearingRef,
          setIqQuarantineClearing,
          provider.id
        )
      ) {
        return;
      }
      const scope = providerActionScopeRef.current;

      try {
        const cleared = await clearIqQuarantineMutation.mutateAsync(provider.id);
        toast(cleared ? "已解除智商熔断" : "当前无待解除的智商熔断");
      } catch (error) {
        logToConsole("error", "解除智商熔断失败", {
          provider_id: provider.id,
          error: String(error),
        });
        toast(`解除智商熔断失败：${String(error)}`);
      } finally {
        if (scope === providerActionScopeRef.current) {
          finishStatefulProviderAction(
            iqQuarantineClearingRef,
            setIqQuarantineClearing,
            provider.id
          );
        }
      }
    },
    [clearIqQuarantineMutation, setIqQuarantineClearing]
  );

  async function persistProvidersOrder(
    cliKey: CliKey,
    saveToken: number,
    nextProviders: ProviderSummary[]
  ) {
    try {
      const saved = await providersReorderMutation.mutateAsync({
        cliKey,
        orderedProviderIds: nextProviders.map((provider) => provider.id),
        optimisticProviders: nextProviders,
      });
      if (!saved) return;
      if (activeCliRef.current !== cliKey) return;

      logToConsole("info", "更新 Provider 顺序", {
        cli: cliKey,
        order: saved.map((provider) => provider.id),
      });
      toast("资源池展示顺序已更新");
    } catch (error) {
      logToConsole("error", "更新 Provider 顺序失败", {
        cli: cliKey,
        error: String(error),
      });
      toast(`顺序更新失败：${String(error)}`);
    } finally {
      finishProviderReorderSave(cliKey, saveToken);
    }
  }

  function reorderProvidersByVisibility(
    event: DragEndEvent,
    isVisible: (provider: ProviderSummary) => boolean
  ) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const cliKey = activeCliRef.current;
    const previousProviders = providersRef.current;
    const nextProviders = reorderVisibleItems({
      items: previousProviders,
      activeId: active.id,
      overId: over.id,
      getId: (provider) => provider.id,
      isVisible,
    });
    if (!nextProviders) return;

    const saveToken = beginProviderReorderSave(cliKey);
    if (saveToken == null) return;

    void persistProvidersOrder(cliKey, saveToken, nextProviders);
  }

  const routeRows = routeDraftSelection.kind === "default" ? defaultRouteRows : modeProviders;
  const routeProviderIds = useMemo(() => routeRows.map((row) => row.provider_id), [routeRows]);
  const routeProviderIdSet = useMemo(() => new Set(routeProviderIds), [routeProviderIds]);
  const callableRouteCount = useMemo(
    () =>
      routeRows.filter((row) => {
        const provider = providersById[row.provider_id] ?? null;
        const rowEnabled = "enabled" in row ? row.enabled : true;
        return Boolean(provider?.enabled && rowEnabled);
      }).length,
    [providersById, routeRows]
  );
  const routeLoading =
    routeDraftSelection.kind === "default"
      ? defaultRouteQuery.isFetching
      : modeProvidersQuery.isFetching;

  function selectRouteDraft(value: string) {
    if (value === "default") {
      setRouteDraftSelection({ kind: "default", modeId: null });
      return;
    }
    const modeId = Number(value.replace("mode:", ""));
    if (!Number.isSafeInteger(modeId) || modeId <= 0) return;
    setRouteDraftSelection({ kind: "mode", modeId });
  }

  async function persistRouteRows(nextRows: Array<ProviderRouteRow | SortModeProviderRow>) {
    if (routeSavingRef.current) return;
    const selection = routeDraftSelectionRef.current;
    const cliKey = activeCliRef.current;
    routeSavingRef.current = true;
    setRouteSaving(true);

    try {
      if (selection.kind === "default") {
        await defaultRouteSetOrderMutation.mutateAsync({
          cliKey,
          orderedProviderIds: nextRows.map((row) => row.provider_id),
          optimisticRows: nextRows.map((row) => ({
            provider_id: row.provider_id,
            session_reuse_priority: row.session_reuse_priority ?? 0,
          })),
        });
        toast("Default 调用顺序已更新");
      } else {
        const mode = sortModes.find((candidate) => candidate.id === selection.modeId);
        if (!mode) return;
        const saved = await sortModeProvidersSetOrderMutation.mutateAsync({
          modeId: selection.modeId,
          modeUuid: mode.mode_uuid,
          cliKey,
          orderedProviderIds: nextRows.map((row) => row.provider_id),
        });
        if (
          routeDraftSelectionRef.current.kind === "mode" &&
          routeDraftSelectionRef.current.modeId === selection.modeId
        ) {
          setModeProviders(saved);
        }
        toast("模板调用顺序已更新");
      }
    } catch (error) {
      logToConsole("error", "更新调用顺序失败", {
        cli: cliKey,
        route: routeDraftKey(selection),
        error: String(error),
      });
      toast(`调用顺序更新失败：${String(error)}`);
    } finally {
      routeSavingRef.current = false;
      setRouteSaving(false);
    }
  }

  async function setModeProviderEnabled(providerId: number, enabled: boolean) {
    const selection = routeDraftSelectionRef.current;
    const cliKey = activeCliRef.current;
    if (selection.kind !== "mode" || routeSavingRef.current) return;

    const provider = providersRef.current.find((row) => row.id === providerId);
    if (!provider?.enabled) return;
    const mode = sortModes.find((candidate) => candidate.id === selection.modeId);
    if (!mode) return;

    const previousRows = modeProvidersRef.current;
    const currentRow = previousRows.find((row) => row.provider_id === providerId);
    if (!currentRow || currentRow.enabled === enabled) return;

    const nextRows = previousRows.map((row) =>
      row.provider_id === providerId ? { ...row, enabled } : row
    );
    routeSavingRef.current = true;
    setRouteSaving(true);
    setModeProviders(nextRows);

    try {
      const saved = await sortModeProviderSetEnabledMutation.mutateAsync({
        modeId: selection.modeId,
        modeUuid: mode.mode_uuid,
        cliKey,
        providerId,
        enabled,
      });
      if (
        routeDraftSelectionRef.current.kind === "mode" &&
        routeDraftSelectionRef.current.modeId === selection.modeId &&
        activeCliRef.current === cliKey
      ) {
        const savedRows = modeProvidersRef.current.map((row) =>
          row.provider_id === saved.provider_id ? saved : row
        );
        setModeProviders(savedRows);
      }
      toast(enabled ? "模板成员已启用" : "模板成员已关闭");
    } catch (error) {
      if (
        routeDraftSelectionRef.current.kind === "mode" &&
        routeDraftSelectionRef.current.modeId === selection.modeId &&
        activeCliRef.current === cliKey
      ) {
        setModeProviders(previousRows);
      }
      logToConsole("error", "更新模板成员状态失败", {
        cli: cliKey,
        route: routeDraftKey(selection),
        provider_id: providerId,
        enabled,
        error: String(error),
      });
      toast(`模板成员状态更新失败：${String(error)}`);
    } finally {
      routeSavingRef.current = false;
      setRouteSaving(false);
    }
  }

  async function setRouteProviderEnabled(providerId: number, enabled: boolean) {
    const selection = routeDraftSelectionRef.current;
    if (selection.kind === "mode") {
      await setModeProviderEnabled(providerId, enabled);
      return;
    }

    const provider = providersRef.current.find((row) => row.id === providerId);
    if (!provider || provider.enabled === enabled) return;
    await toggleProviderEnabled(provider);
  }

  async function setRouteProviderSessionReusePriority(
    providerId: number,
    sessionReusePriority: number
  ) {
    const selection = routeDraftSelectionRef.current;
    const cliKey = activeCliRef.current;
    if (routeSavingRef.current) return;

    routeSavingRef.current = true;
    setRouteSaving(true);
    try {
      if (selection.kind === "default") {
        const currentRow = defaultRouteRows.find((row) => row.provider_id === providerId);
        if (!currentRow || currentRow.session_reuse_priority === sessionReusePriority) return;

        await defaultRouteSetSessionReusePriorityMutation.mutateAsync({
          cliKey,
          providerId,
          sessionReusePriority,
        });
      } else {
        const mode = sortModes.find((candidate) => candidate.id === selection.modeId);
        if (!mode) return;
        const previousRows = modeProvidersRef.current;
        const currentRow = previousRows.find((row) => row.provider_id === providerId);
        if (!currentRow || currentRow.session_reuse_priority === sessionReusePriority) return;

        const nextRows = previousRows.map((row) =>
          row.provider_id === providerId
            ? { ...row, session_reuse_priority: sessionReusePriority }
            : row
        );
        setModeProviders(nextRows);

        try {
          const saved = await sortModeProviderSetSessionReusePriorityMutation.mutateAsync({
            modeId: selection.modeId,
            modeUuid: mode.mode_uuid,
            cliKey,
            providerId,
            sessionReusePriority,
          });
          if (
            routeDraftSelectionRef.current.kind === "mode" &&
            routeDraftSelectionRef.current.modeId === selection.modeId &&
            activeCliRef.current === cliKey
          ) {
            const savedRows = modeProvidersRef.current.map((row) =>
              row.provider_id === saved.provider_id ? saved : row
            );
            setModeProviders(savedRows);
          }
        } catch (error) {
          if (
            routeDraftSelectionRef.current.kind === "mode" &&
            routeDraftSelectionRef.current.modeId === selection.modeId &&
            activeCliRef.current === cliKey
          ) {
            setModeProviders(previousRows);
          }
          throw error;
        }
      }

      toast("会话复用优先级已更新");
    } catch (error) {
      logToConsole("error", "更新会话复用优先级失败", {
        cli: cliKey,
        route: routeDraftKey(selection),
        provider_id: providerId,
        session_reuse_priority: sessionReusePriority,
        error: String(error),
      });
      toast(`会话复用优先级更新失败：${String(error)}`);
    } finally {
      routeSavingRef.current = false;
      setRouteSaving(false);
    }
  }

  function addProviderToCurrentRoute(providerId: number) {
    if (routeProviderIdSet.has(providerId)) return;
    const nextRows =
      routeDraftSelection.kind === "default"
        ? [...defaultRouteRows, { provider_id: providerId, session_reuse_priority: 0 }]
        : [
            ...modeProvidersRef.current,
            { provider_id: providerId, enabled: true, session_reuse_priority: 0 },
          ];
    void persistRouteRows(nextRows);
  }

  function removeProviderFromCurrentRoute(providerId: number) {
    if (!routeProviderIdSet.has(providerId)) return;
    const nextRows =
      routeDraftSelection.kind === "default"
        ? defaultRouteRows.filter((row) => row.provider_id !== providerId)
        : modeProvidersRef.current.filter((row) => row.provider_id !== providerId);
    void persistRouteRows(nextRows);
  }

  function handleRouteDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const rows =
      routeDraftSelectionRef.current.kind === "default"
        ? defaultRouteRows
        : modeProvidersRef.current;
    const oldIndex = rows.findIndex((row) => row.provider_id === active.id);
    const newIndex = rows.findIndex((row) => row.provider_id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    void persistRouteRows(arrayMove(rows, oldIndex, newIndex));
  }

  async function createSortMode() {
    const name = createModeName.trim();
    if (!name || createModeSaving) return;
    setCreateModeSaving(true);
    try {
      const saved = await sortModeCreateMutation.mutateAsync({ name });
      setRouteDraftSelection({ kind: "mode", modeId: saved.id });
      setCreateModeDialogOpen(false);
      toast("排序模板已创建");
    } catch (error) {
      toast(`创建失败：${String(error)}`);
    } finally {
      setCreateModeSaving(false);
    }
  }

  async function renameSortMode() {
    if (!selectedSortMode || renameModeSaving) return;
    const name = renameModeName.trim();
    if (!name) return;
    setRenameModeSaving(true);
    try {
      await sortModeRenameMutation.mutateAsync({ modeId: selectedSortMode.id, name });
      setRenameModeDialogOpen(false);
      toast("排序模板已更新");
    } catch (error) {
      toast(`重命名失败：${String(error)}`);
    } finally {
      setRenameModeSaving(false);
    }
  }

  async function deleteSortMode() {
    if (!deleteModeTarget || deleteModeDeleting) return;
    setDeleteModeDeleting(true);
    try {
      await sortModeDeleteMutation.mutateAsync({
        modeId: deleteModeTarget.id,
        modeUuid: deleteModeTarget.mode_uuid,
      });
      if (
        routeDraftSelectionRef.current.kind === "mode" &&
        routeDraftSelectionRef.current.modeId === deleteModeTarget.id
      ) {
        setRouteDraftSelection({ kind: "default", modeId: null });
      }
      setDeleteModeTarget(null);
      toast("排序模板已删除");
    } catch (error) {
      toast(`删除失败：${String(error)}`);
    } finally {
      setDeleteModeDeleting(false);
    }
  }

  async function applyCurrentRouteActive(input: {
    cliKey: CliKey;
    modeId: number | null;
    label: string;
  }) {
    if (activatingRouteRef.current) return;
    activatingRouteRef.current = true;
    setActivatingRoute(true);
    try {
      await sortModeActiveSetMutation.mutateAsync({
        cliKey: input.cliKey,
        modeId: input.modeId,
      });
      toast(input.modeId == null ? "已切回：Default" : `已激活：${input.label}`);
    } catch (error) {
      toast(`切换排序模板失败：${String(error)}`);
      logToConsole("error", "切换排序模板失败", {
        cli: input.cliKey,
        mode_id: input.modeId,
        error: String(error),
      });
    } finally {
      activatingRouteRef.current = false;
      setActivatingRoute(false);
    }
  }

  function setCurrentRouteActive() {
    const selection = routeDraftSelectionRef.current;
    const cliKey = activeCliRef.current;
    const modeId = selection.kind === "default" ? null : selection.modeId;
    if ((activeModeByCli[cliKey] ?? null) === modeId) return;

    const label = selection.kind === "default" ? "Default" : selectedRouteLabel;
    const activeSessionCount = activeSessions.filter((row) => row.cli_key === cliKey).length;
    if (activeSessionCount > 0) {
      setPendingRouteActivation({ cliKey, modeId, label, activeSessionCount });
      return;
    }

    void applyCurrentRouteActive({ cliKey, modeId, label });
  }

  function confirmPendingRouteActivation() {
    const pending = pendingRouteActivation;
    if (!pending) return;
    setPendingRouteActivation(null);
    void applyCurrentRouteActive({
      cliKey: pending.cliKey,
      modeId: pending.modeId,
      label: pending.label,
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    reorderProvidersByVisibility(event, (provider) => {
      const normalizedSearch = providerSearch.trim().toLowerCase();
      const matchesTags =
        selectedTags.size === 0 || (provider.tags ?? []).some((tag) => selectedTags.has(tag));
      if (!matchesTags) return false;
      if (!normalizedSearch) return true;
      return provider.name.toLowerCase().includes(normalizedSearch);
    });
  }

  function handleProviderCardDragEnd(event: DragEndEvent) {
    const visibleProviderIds = new Set(filteredProviders.map((provider) => provider.id));
    reorderProvidersByVisibility(event, (provider) => visibleProviderIds.has(provider.id));
  }

  return {
    providers,
    availabilityByProviderId,
    iqTimelineByProviderId,
    iqQuarantineClearing,
    clearIqQuarantine,
    codexProviders,
    bridgeSourceProviders,
    providersLoading,
    providersRefreshing: Boolean(providersRefreshingByCli[activeCli]),
    defaultRouteRows,
    sortModes,
    sortModesLoading,
    sortModesAvailable,
    activeModeId,
    activeModeByCli,
    routeDraftSelection,
    selectedSortMode,
    selectedRouteLabel,
    currentRouteActive,
    activatingRoute,
    pendingRouteActivation,
    setPendingRouteActivation,
    confirmPendingRouteActivation,
    providersById,
    routeRows,
    routeProviderIdSet,
    callableRouteCount,
    routeLoading,
    routeSaving,
    createModeDialogOpen,
    setCreateModeDialogOpen,
    createModeName,
    setCreateModeName,
    createModeSaving,
    renameModeDialogOpen,
    setRenameModeDialogOpen,
    renameModeName,
    setRenameModeName,
    renameModeSaving,
    deleteModeTarget,
    setDeleteModeTarget,
    deleteModeDeleting,
    selectRouteDraft,
    addProviderToCurrentRoute,
    removeProviderFromCurrentRoute,
    setModeProviderEnabled,
    setRouteProviderEnabled,
    setRouteProviderSessionReusePriority,
    handleRouteDragEnd,
    createSortMode,
    renameSortMode,
    deleteSortMode,
    setCurrentRouteActive,
    filteredProviders,
    tagCounts,
    selectedTags,
    setSelectedTags,
    providerSearch,
    setProviderSearch,
    circuitSummary,
    circuitLoading,
    circuitByProviderId,
    circuitResetting,
    circuitResettingAll,
    refreshProviders,
    resetCircuitAll,
    openCreateDialog,
    toggleProviderEnabled,
    resetCircuit,
    duplicateProvider,
    handleDragEnd,
    handleProviderCardDragEnd,
    sensors,
    createDialogState,
    setCreateDialogState,
    editTarget,
    setEditTarget,
    deleteTarget,
    setDeleteTarget,
    deleting,
    confirmRemoveProvider,
    sourceProviderNamesById,
    sourceProvidersById,
    duplicatingByProviderId,
    runProviderProbe,
    testProviderAvailability,
    testingByProviderId,
  };
}
