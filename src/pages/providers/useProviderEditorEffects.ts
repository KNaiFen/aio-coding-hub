import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { FREE_TAG } from "../../constants/providers";
import { logToConsole } from "../../services/consoleLog";
import {
  type ProviderOAuthStatusResult,
  type ClaudeModels,
  type ModelMapping,
  type ModelRoutingPolicy,
  type ProviderHttpProtocol,
  type ProviderProxyMode,
  type ProviderRequestCompression,
  type ProviderSummary,
  type UpstreamRetryPolicy,
} from "../../services/providers/providers";
import type { GatewayStatus } from "../../services/gateway/gateway";
import type { AppSettings } from "../../services/settings/settings";
import type { ProviderEditorDialogFormInput } from "../../schemas/providerEditorDialog";
import type { BaseUrlRow, ProviderBaseUrlMode } from "./types";
import type { ProviderEditorInitialValues } from "./providerDuplicate";
import type { UseFormReset, UseFormSetValue } from "react-hook-form";
import type { CustomHeaderRow } from "./providerCustomHeaders";
import {
  type CodexBridgeTarget,
  isZeroMultiplier,
  isNonZeroMultiplier,
  moveFreeTagToFront,
  areTagsEqual,
  buildProviderEditorInitialDraft,
} from "./providerEditorUtils";

export type EffectDeps = {
  open: boolean;
  mode: "create" | "edit";
  cliKey: string;
  editProvider: ProviderSummary | null;
  editingProviderId: number | null;
  createInitialValues: ProviderEditorInitialValues | null;
  authMode: "api_key" | "oauth" | "cx2cc";
  codexBridgeTarget: CodexBridgeTarget;
  costMultiplierValue: string;
  isCodexGatewaySource: boolean;
  selectedCx2ccSourceProvider: ProviderSummary | null;
  reset: UseFormReset<ProviderEditorDialogFormInput>;
  setValue: UseFormSetValue<ProviderEditorDialogFormInput>;
  editProviderSnapshotRef: React.MutableRefObject<ProviderSummary | null>;
  baseUrlRowSeqRef: React.MutableRefObject<number>;
  oauthStatusRequestSeqRef: React.MutableRefObject<number>;
  cancelActiveOAuthLoginAttempt: (resetUi?: boolean) => void;
  newBaseUrlRow: (url?: string) => BaseUrlRow;
  setBaseUrlMode: (v: ProviderBaseUrlMode) => void;
  baseUrlRows: BaseUrlRow[];
  setBaseUrlRows: (v: BaseUrlRow[]) => void;
  setPingingAll: (v: boolean) => void;
  setClaudeModels: (v: ClaudeModels) => void;
  setModelMapping: (v: ModelMapping) => void;
  setTestModel: (v: string) => void;
  setAvailabilityProbeEnabled: (v: boolean) => void;
  setAvailabilityProbeIntervalMinutes: (v: string) => void;
  setTags: React.Dispatch<React.SetStateAction<string[]>>;
  setCustomHeaders: (rows: CustomHeaderRow[]) => void;
  setProxyMode: (v: ProviderProxyMode) => void;
  setProxyPresetUuid: (v: string | null) => void;
  setUpstreamHttpProtocol: (v: ProviderHttpProtocol) => void;
  setUpstreamRequestCompression: (v: ProviderRequestCompression) => void;
  setTagInput: (v: string) => void;
  setStreamIdleTimeoutSeconds: (v: string) => void;
  setUpstreamRetryPolicyOverrideEnabled: (v: boolean) => void;
  setUpstreamRetryPolicyDraft: (v: UpstreamRetryPolicy) => void;
  setModelRoutingPolicyOverrideEnabled: (v: boolean) => void;
  setModelRoutingPolicyDraft: (v: ModelRoutingPolicy) => void;
  initializeEditModelRoutingPolicy: boolean;
  setAuthMode: (v: "api_key" | "oauth" | "cx2cc") => void;
  setCx2ccSourceValue: (v: string) => void;
  setCodexBridgeTarget: (v: CodexBridgeTarget) => void;
  setOauthStatus: (v: ProviderOAuthStatusResult | null) => void;
  setOauthLoading: (v: boolean) => void;
  setCx2ccFallbackModels: (
    v: {
      main: string;
      haiku: string;
      sonnet: string;
      opus: string;
    } | null
  ) => void;
  setCodexGatewayBaseOrigin: (v: string | null) => void;
  settingsSnapshot: AppSettings | null;
  gatewayStatusSnapshot: GatewayStatus | null;
  oauthStatusSnapshot: ProviderOAuthStatusResult | null | undefined;
  oauthStatusError: unknown;
};

export function useProviderEditorEffects(d: EffectDeps) {
  const {
    open,
    mode,
    cliKey,
    editProvider,
    editingProviderId,
    createInitialValues,
    authMode,
    costMultiplierValue,
    isCodexGatewaySource,
    selectedCx2ccSourceProvider,
    reset,
    setValue,
    editProviderSnapshotRef,
    baseUrlRowSeqRef,
    oauthStatusRequestSeqRef,
    cancelActiveOAuthLoginAttempt,
    codexBridgeTarget,
    newBaseUrlRow,
    setBaseUrlMode,
    baseUrlRows,
    setBaseUrlRows,
    setPingingAll,
    setClaudeModels,
    setModelMapping,
    setTestModel,
    setAvailabilityProbeEnabled,
    setAvailabilityProbeIntervalMinutes,
    setTags,
    setCustomHeaders,
    setProxyMode,
    setProxyPresetUuid,
    setUpstreamHttpProtocol,
    setUpstreamRequestCompression,
    setTagInput,
    setStreamIdleTimeoutSeconds,
    setUpstreamRetryPolicyOverrideEnabled,
    setUpstreamRetryPolicyDraft,
    setModelRoutingPolicyOverrideEnabled,
    setModelRoutingPolicyDraft,
    initializeEditModelRoutingPolicy,
    setAuthMode,
    setCx2ccSourceValue,
    setCodexBridgeTarget,
    setOauthStatus,
    setOauthLoading,
    setCx2ccFallbackModels,
    setCodexGatewayBaseOrigin,
    settingsSnapshot,
    gatewayStatusSnapshot,
    oauthStatusSnapshot,
    oauthStatusError,
  } = d;
  const oauthStatusErrorRef = useRef<string | null>(null);

  useEffect(() => {
    if (mode !== "edit" || !open || !editProvider) return;
    editProviderSnapshotRef.current = editProvider;
  }, [editProvider, editProviderSnapshotRef, mode, open]);

  useEffect(() => {
    setOauthLoading(false);

    if (!open) {
      cancelActiveOAuthLoginAttempt();
      setOauthStatus(null);
      setCustomHeaders([]);
      return () => {
        oauthStatusRequestSeqRef.current += 1;
        cancelActiveOAuthLoginAttempt(false);
      };
    }

    cancelActiveOAuthLoginAttempt();

    baseUrlRowSeqRef.current = 1;

    const snapshot = mode === "edit" ? editProviderSnapshotRef.current : null;
    const draft =
      mode === "create"
        ? buildProviderEditorInitialDraft({ mode, values: createInitialValues })
        : snapshot
          ? buildProviderEditorInitialDraft({ mode, values: snapshot })
          : null;

    if (draft) {
      setAuthMode(draft.authMode);
      setCx2ccSourceValue(draft.cx2ccSourceValue);
      setCodexBridgeTarget(draft.codexBridgeTarget);
      setOauthStatus(null);
      setBaseUrlMode(draft.baseUrlMode);
      setBaseUrlRows(draft.baseUrls.map((url) => newBaseUrlRow(url)));
      setPingingAll(false);
      setClaudeModels(draft.claudeModels);
      setModelMapping(draft.modelMapping);
      setTestModel(draft.testModel);
      setAvailabilityProbeEnabled(draft.availabilityProbeEnabled);
      setAvailabilityProbeIntervalMinutes(draft.availabilityProbeIntervalMinutes);
      setTags(draft.tags);
      setCustomHeaders(
        (snapshot?.custom_headers ?? []).map((header, index) => ({ ...header, id: index + 1 }))
      );
      setProxyMode(draft.proxyMode);
      setProxyPresetUuid(draft.proxyPresetUuid);
      setUpstreamHttpProtocol(draft.upstreamHttpProtocol);
      setUpstreamRequestCompression(draft.upstreamRequestCompression);
      setTagInput("");
      setStreamIdleTimeoutSeconds(draft.streamIdleTimeoutSeconds);
      setUpstreamRetryPolicyOverrideEnabled(draft.upstreamRetryPolicyOverrideEnabled);
      setUpstreamRetryPolicyDraft(draft.upstreamRetryPolicy);
      if (mode === "create" || initializeEditModelRoutingPolicy) {
        setModelRoutingPolicyOverrideEnabled(draft.modelRoutingPolicyOverrideEnabled);
        setModelRoutingPolicyDraft(draft.modelRoutingPolicy);
      }
      reset(draft.formValues);
    }

    return () => {
      if (snapshot) oauthStatusRequestSeqRef.current += 1;
      cancelActiveOAuthLoginAttempt(false);
    };
  }, [
    baseUrlRowSeqRef,
    cancelActiveOAuthLoginAttempt,
    cliKey,
    createInitialValues,
    editProviderSnapshotRef,
    editingProviderId,
    mode,
    newBaseUrlRow,
    oauthStatusRequestSeqRef,
    open,
    reset,
    setAuthMode,
    setBaseUrlMode,
    setBaseUrlRows,
    setCodexBridgeTarget,
    setCustomHeaders,
    setProxyMode,
    setProxyPresetUuid,
    setUpstreamHttpProtocol,
    setUpstreamRequestCompression,
    setClaudeModels,
    setModelMapping,
    setTestModel,
    setAvailabilityProbeEnabled,
    setAvailabilityProbeIntervalMinutes,
    setCx2ccSourceValue,
    setOauthLoading,
    setOauthStatus,
    setPingingAll,
    setStreamIdleTimeoutSeconds,
    setUpstreamRetryPolicyDraft,
    setUpstreamRetryPolicyOverrideEnabled,
    setModelRoutingPolicyDraft,
    setModelRoutingPolicyOverrideEnabled,
    initializeEditModelRoutingPolicy,
    setTagInput,
    setTags,
  ]);

  useEffect(() => {
    if (!open || authMode === "oauth") return;
    cancelActiveOAuthLoginAttempt();
  }, [authMode, cancelActiveOAuthLoginAttempt, open]);

  useEffect(() => {
    if (!open || authMode !== "api_key") return;
    if (baseUrlRows.length > 0) return;
    setBaseUrlRows([newBaseUrlRow()]);
  }, [authMode, baseUrlRows, newBaseUrlRow, open, setBaseUrlRows]);

  useEffect(() => {
    if (authMode !== "cx2cc") return;
    const inheritedMultiplier = isCodexGatewaySource
      ? "0"
      : String(selectedCx2ccSourceProvider?.cost_multiplier ?? 1.0);
    if (Number(costMultiplierValue) === Number(inheritedMultiplier)) return;
    setValue("cost_multiplier", inheritedMultiplier, {
      shouldDirty: true,
      shouldTouch: false,
      shouldValidate: false,
    });
  }, [authMode, costMultiplierValue, isCodexGatewaySource, selectedCx2ccSourceProvider, setValue]);

  useEffect(() => {
    if (!open || authMode !== "cx2cc" || cliKey !== "codex") return;
    if (!selectedCx2ccSourceProvider) return;
    if (
      selectedCx2ccSourceProvider.id === editingProviderId ||
      selectedCx2ccSourceProvider.source_provider_id != null ||
      selectedCx2ccSourceProvider.bridge_type ||
      !selectedCx2ccSourceProvider.enabled
    ) {
      setCx2ccSourceValue("");
    }
  }, [
    authMode,
    cliKey,
    codexBridgeTarget,
    editingProviderId,
    open,
    selectedCx2ccSourceProvider,
    setCx2ccSourceValue,
  ]);

  useEffect(() => {
    if (!open || cliKey !== "claude") return;

    if (settingsSnapshot) {
      setCx2ccFallbackModels({
        main: settingsSnapshot.cx2cc_fallback_model_main.trim(),
        haiku: settingsSnapshot.cx2cc_fallback_model_haiku.trim(),
        sonnet: settingsSnapshot.cx2cc_fallback_model_sonnet.trim(),
        opus: settingsSnapshot.cx2cc_fallback_model_opus.trim(),
      });
      setCodexGatewayBaseOrigin(
        gatewayStatusSnapshot?.base_url?.trim() ||
          `http://127.0.0.1:${settingsSnapshot.preferred_port}`
      );
      return;
    }

    setCx2ccFallbackModels(null);
    setCodexGatewayBaseOrigin(gatewayStatusSnapshot?.base_url?.trim() || null);
  }, [
    cliKey,
    gatewayStatusSnapshot?.base_url,
    open,
    setCodexGatewayBaseOrigin,
    setCx2ccFallbackModels,
    settingsSnapshot,
  ]);

  useEffect(() => {
    if (!open) return;

    setTags((prev) => {
      const hasFreeTag = prev.includes(FREE_TAG);

      if (isZeroMultiplier(costMultiplierValue)) {
        const next = hasFreeTag ? moveFreeTagToFront(prev) : [FREE_TAG, ...prev];
        return areTagsEqual(prev, next) ? prev : next;
      }

      if (isNonZeroMultiplier(costMultiplierValue) && hasFreeTag) {
        return prev.filter((tag) => tag !== FREE_TAG);
      }

      return prev;
    });
  }, [costMultiplierValue, open, setTags]);

  useEffect(() => {
    if (!open || editProvider?.auth_mode !== "oauth") return;
    if (oauthStatusSnapshot === undefined) return;
    oauthStatusErrorRef.current = null;
    setOauthStatus(oauthStatusSnapshot);
  }, [editProvider?.auth_mode, oauthStatusSnapshot, open, setOauthStatus]);

  useEffect(() => {
    if (!open || editProvider?.auth_mode !== "oauth" || !oauthStatusError) return;
    const errorText = String(oauthStatusError);
    if (oauthStatusErrorRef.current === errorText) return;
    oauthStatusErrorRef.current = errorText;
    logToConsole("error", "加载 OAuth 状态失败", {
      provider_id: editProvider.id,
      cli_key: editProvider.cli_key,
      error: errorText,
    });
    toast(`加载 OAuth 状态失败：${errorText}`);
  }, [editProvider?.auth_mode, editProvider?.cli_key, editProvider?.id, oauthStatusError, open]);
}
