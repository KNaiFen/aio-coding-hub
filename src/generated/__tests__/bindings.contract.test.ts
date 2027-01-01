import { describe, expect, it } from "vitest";
import { appEventNames } from "../../constants/appEvents";
import { HOME_USAGE_PERIOD_VALUES } from "../../constants/homeUsagePeriods";
import {
  IQ_TEST_BUILTIN_FINGERPRINT_CASE_UUID,
  IQ_TEST_PROGRESS_EVENT_NAME,
} from "../../constants/iqTest";
import bindingsSource from "../bindings.ts?raw";
import heartbeatSource from "../../../src-tauri/src/app/heartbeat_watchdog.rs?raw";
import noticeSource from "../../../src-tauri/src/app/notice.rs?raw";
import startupStateSource from "../../../src-tauri/src/app/startup_state.rs?raw";
import iqPresetsSource from "../../../src-tauri/src/domain/iq_test/presets.rs?raw";
import iqTypesSource from "../../../src-tauri/src/domain/iq_test/types.rs?raw";

function extractStringUnionLiterals(source: string, typeName: string) {
  const match = source.match(new RegExp(`export type ${typeName}\\s*=\\s*([^;]+);`));
  expect(match).toBeTruthy();
  return Array.from(match![1].matchAll(/"([^"]+)"/g), (item) => item[1]);
}

function extractRustStringConst(source: string, constName: string) {
  const match = source.match(new RegExp(`const ${constName}: &str = "([^"]+)";`));
  expect(match).toBeTruthy();
  return match![1];
}

function extractTypeBody(source: string, typeName: string) {
  const match = source.match(
    new RegExp(`export type ${typeName} = \\{([^\\r\\n]*?|[\\s\\S]*?\\r?\\n)\\};`)
  );
  expect(match).toBeTruthy();
  return match![1];
}

function extractGeneratedCommand(source: string, commandName: string) {
  const start = source.indexOf(`async ${commandName}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const tail = source.slice(start);
  const end = tail.search(/\n  },/);
  expect(end).toBeGreaterThan(0);
  return tail.slice(0, end);
}

describe("generated/bindings.ts contract", () => {
  it("includes the fingerprint IQ-test case and evaluation mode", () => {
    expect(extractStringUnionLiterals(bindingsSource, "IqCaseKind")).toContain("fingerprint");
    expect(extractStringUnionLiterals(bindingsSource, "IqEvalMode")).toContain("fingerprint");
    expect(iqPresetsSource).toContain(`id: "${IQ_TEST_BUILTIN_FINGERPRINT_CASE_UUID}"`);
    expect(extractRustStringConst(iqTypesSource, "IQ_TEST_PROGRESS_EVENT_NAME")).toBe(
      IQ_TEST_PROGRESS_EVENT_NAME
    );
  });

  it("documents the generated IPC ownership surface", () => {
    expect(bindingsSource).toContain(
      "NOTE: Generated IPC contract for settings, config migration, desktop, app and data management, gateway, IQ-test, request-log, provider, sort-mode, provider-limit, usage, model-price, and notice command families."
    );
    expect(bindingsSource).toContain("settings_get");
    expect(bindingsSource).toContain("settings_gateway_rectifier_set");
    expect(bindingsSource).toContain("settings_circuit_breaker_notice_set");
    expect(bindingsSource).toContain("settings_codex_session_id_completion_set");
    expect(bindingsSource).toContain("desktop_clipboard_write_text");
    expect(bindingsSource).toContain("desktop_dialog_open");
    expect(bindingsSource).toContain("desktop_dialog_save");
    expect(bindingsSource).toContain("desktop_notification_notify");
    expect(bindingsSource).toContain("desktop_opener_open_path");
    expect(bindingsSource).toContain("desktop_opener_open_url");
    expect(bindingsSource).toContain("desktop_opener_reveal_item_in_dir");
    expect(bindingsSource).toContain("desktop_updater_check");
    expect(bindingsSource).toContain("tray_provider_mini_snapshot_get");
    expect(bindingsSource).toContain("tray_provider_mini_window_hover_set");
    expect(bindingsSource).toContain("app_about_get");
    expect(bindingsSource).toContain("app_heartbeat_pong");
    expect(bindingsSource).toContain("app_startup_status_get");
    expect(bindingsSource).toContain("app_startup_retry");
    expect(bindingsSource).toContain("app_frontend_error_report");
    expect(bindingsSource).toContain("app_data_reset");
    expect(bindingsSource).toContain("gateway_status");
    expect(bindingsSource).toContain("gateway_bearer_token_reveal");
    expect(bindingsSource).toContain("gateway_bearer_token_rotate");
    expect(bindingsSource).toContain("gateway_bearer_token_acknowledge");
    expect(bindingsSource).toContain("gateway_sessions_list");
    expect(bindingsSource).toContain("request_logs_list_all");
    expect(bindingsSource).toContain("request_attempt_logs_by_trace_id");
    expect(bindingsSource).toContain("provider_upsert");
    expect(bindingsSource).not.toContain("provider_claude_terminal_launch_command");
    expect(bindingsSource).toContain("provider_oauth_fetch_limits");
    expect(bindingsSource).toContain("sort_modes_list");
    expect(bindingsSource).toContain("provider_limit_usage_v1");
    expect(bindingsSource).toContain("usage_summary_v2");
    expect(bindingsSource).toContain("usage_availability_timeline_v1");
    for (const removedCostCommand of [
      "cost_summary_v1",
      "cost_trend_v1",
      "cost_breakdown_provider_v1",
      "cost_breakdown_model_v1",
      "cost_scatter_cli_provider_model_v1",
      "cost_top_requests_v1",
      "cost_backfill_missing_v1",
    ]) {
      expect(bindingsSource).not.toContain(removedCostCommand);
    }
    expect(bindingsSource).toContain("model_prices_list");
    for (const removedNonProxyCommand of [
      "prompts_list",
      "workspaces_list",
      "skills_installed_list",
      "mcp_servers_list",
      "cli_sessions_projects_list",
      "cli_sessions_folder_lookup_by_ids",
      "usage_folder_options_v1",
      "image_gen_config_get",
      "cli_proxy_status_all",
      "cli_proxy_set_enabled",
      "cli_manager_codex_config_get",
      "codex_managed_profiles_list",
      "wsl_detect",
      "env_conflicts_check",
      "cli_update",
    ]) {
      expect(bindingsSource).not.toContain(removedNonProxyCommand);
    }
    expect(bindingsSource).toContain("notice_send");
    expect(bindingsSource).toContain("config_export");
    expect(bindingsSource).toContain("providers_reorder");
    expect(bindingsSource).toContain("provider_models_get");
    expect(bindingsSource).toContain("provider_model_capabilities_update");
    for (const command of [
      "iq_test_cases_list",
      "iq_test_case_upsert",
      "iq_test_case_delete",
      "iq_global_settings_get",
      "iq_global_settings_set",
      "provider_iq_config_get",
      "provider_iq_config_set",
      "provider_iq_run_now",
      "iq_active_runs_snapshot",
      "provider_iq_timelines_get",
      "provider_iq_runs_list",
      "provider_iq_run_detail_get",
      "provider_iq_artifacts_list",
      "provider_iq_quarantine_clear",
      "provider_iq_artifact_preview_url_get",
      "iq_test_capture_submit",
    ]) {
      expect(bindingsSource).toContain(command);
    }
  });

  it("keeps the expanded IQ-test DTOs synchronized", () => {
    expect(extractStringUnionLiterals(bindingsSource, "IqVerdict")).toEqual([
      "pass",
      "degraded",
      "fail",
      "truncated",
      "review",
      "judge_error",
      "transport_error",
    ]);
    expect(extractStringUnionLiterals(bindingsSource, "IqBucketState")).toContain("truncated");
    expect(extractStringUnionLiterals(bindingsSource, "IqBucketState")).toContain("review");
    expect(extractStringUnionLiterals(bindingsSource, "IqClientSimulationMode")).toEqual(["standard", "match_cli"]);
    expect(extractTypeBody(bindingsSource, "IqTokenUsage")).toContain("reasoningTokens: number");
    expect(extractTypeBody(bindingsSource, "ProviderIqConfigInput")).toContain("dailyMaxRuns: number");
    expect(extractTypeBody(bindingsSource, "ProviderIqConfigInput")).toContain("clientSimulationMode: IqClientSimulationMode");
    expect(extractTypeBody(bindingsSource, "IqVisualCaptureResult")).toContain("runtimeErrors?: string[] | null");
    const result = extractTypeBody(bindingsSource, "IqCaseResult");
    for (const field of [
      "reasoningChars?: number;",
      "reasoningPreview?: string | null;",
      "finishReason?: string | null;",
      "responseModel?: string | null;",
      "usage?: IqTokenUsage | null;",
      "fingerprint?: IqCaseFingerprintResult | null;",
    ]) {
      expect(result).toContain(field);
    }
  });

  it.each([
    ["providerIqRunRetest", "provider_iq_run_retest", "{ runId }", "ProviderIqRunDetail"],
    ["providerIqRunSetProtected", "provider_iq_run_set_protected", "{runId,protected:isProtected,}", "boolean"],
    ["providerIqArtifactSetProtected", "provider_iq_artifact_set_protected", "{artifactId,protected:isProtected,}", "boolean"],
    ["providerIqUsageSummaryGet", "provider_iq_usage_summary_get", "{ providerId }", "ProviderIqUsageSummary"],
    ["iqFingerprintBankStatusGet", "iq_fingerprint_bank_status_get", "", "IqFingerprintBankStatus"],
    ["iqFingerprintBankSync", "iq_fingerprint_bank_sync", "{ force }", "IqFingerprintBankStatus"],
    ["providerIqFingerprintRun", "provider_iq_fingerprint_run", "{ input }", "ProviderIqFingerprintRunDetail"],
    ["providerIqFingerprintRunsList", "provider_iq_fingerprint_runs_list", "{ providerId, limit }", "ProviderIqFingerprintRunDetail[]"],
    ["providerIqFingerprintRunSetProtected", "provider_iq_fingerprint_run_set_protected", "{runId,protected:isProtected,}", "boolean"],
  ])("exports the IQ batch 2 command %s", (command, ipc, args, result) => {
    const source = extractGeneratedCommand(bindingsSource, command);
    const invocation = `TAURI_INVOKE("${ipc}"${args ? `,${args.replace(/\s/g, "")}` : ""})`;
    expect(source.replace(/\s/g, "").replace(/,}/g, "}")).toContain(invocation.replace(/,}/g, "}"));
    expect(source).toContain(`Promise<Result<${result}, string>>`);
  });

  it.each([
    [
      "providerIqRunNow",
      "providerId: number, caseUuids: string[] | null, modelOverride: string | null, reasoningEffortOverride: string | null",
      "provider_iq_run_now",
      "providerId,caseUuids,modelOverride,reasoningEffortOverride",
      "ProviderIqRunDetail",
    ],
    [
      "iqRunsListAll",
      "cliKey: string | null, providerId: number | null, verdictFilter: string | null, limit: number | null",
      "iq_runs_list_all",
      "cliKey,providerId,verdictFilter,limit",
      "GlobalIqRunSummary[]",
    ],
    [
      "iqArtifactsListAll",
      "cliKey: string | null, providerId: number | null, limit: number | null",
      "iq_artifacts_list_all",
      "cliKey,providerId,limit",
      "GlobalIqArtifactView[]",
    ],
    [
      "requestLogsListAll",
      "limit: number | null, excludeInternalProbes: boolean | null",
      "request_logs_list_all",
      "limit,excludeInternalProbes",
      "RequestLogSummary[]",
    ],
    [
      "requestLogsListAfterIdAll",
      "afterId: number, limit: number | null, excludeInternalProbes: boolean | null",
      "request_logs_list_after_id_all",
      "afterId,limit,excludeInternalProbes",
      "RequestLogSummary[]",
    ],
  ])("pins argument order, types and invoke keys for %s", (command, args, ipc, keys, result) => {
    const source = extractGeneratedCommand(bindingsSource, command);
    const compact = source.replace(/\s/g, "").replace(/,}/g, "}");
    expect(compact).toContain(
      `async${command}(${args.replace(/\s/g, "")}):Promise<Result<${result},string>>`
    );
    expect(compact).toContain(`TAURI_INVOKE("${ipc}",{${keys}})`);
  });

  it("exports internal source, active counters and probe filtering with their IPC types", () => {
    for (const dto of [
      "ActiveRequestSnapshotItem",
      "GatewayRequestStartEvent",
      "GatewayRequestEvent",
      "RequestLogSummary",
      "RequestLogDetail",
    ]) {
      expect(extractTypeBody(bindingsSource, dto)).toContain("internal_source: string | null;");
    }
    const active = extractTypeBody(bindingsSource, "ActiveRequestSnapshotItem");
    for (const field of ["stream_chunks", "stream_received_bytes", "live_output_tokens"]) {
      expect(active).toContain(`${field}: number | null;`);
    }
    expect(extractTypeBody(bindingsSource, "RequestLogPageFilters")).toContain(
      "excludeInternalProbes?: boolean;"
    );
  });

  it("exports V1.2 IQ configuration, fingerprint, progress and cross-provider DTOs", () => {
    for (const [dto, fields] of [
      [
        "IqGlobalSettings",
        ["fingerprintAutoSyncEnabled: boolean", "fingerprintLastSyncCheckAt: number | null"],
      ],
      ["IqGlobalSettingsInput", ["fingerprintAutoSyncEnabled?: boolean"]],
      [
        "ProviderIqConfig",
        ["fingerprintExpectedTarget: string | null", "fingerprintMinConfidence: number"],
      ],
      [
        "ProviderIqConfigInput",
        ["fingerprintExpectedTarget: string | null", "fingerprintMinConfidence?: number"],
      ],
      [
        "IqCaseFingerprintResult",
        [
          "expectedTarget: string | null",
          "matchedExpected: boolean | null",
          "topK: ProviderIqFingerprintCandidate[]",
        ],
      ],
      [
        "IqFingerprintBankModelOption",
        ["id: string", "displayName: string", "family: string", "familyName: string"],
      ],
      ["IqFingerprintBankStatus", ["models: IqFingerprintBankModelOption[]"]],
      [
        "IqRunProgressEvent",
        [
          "stepIndex: number",
          "stepTotal: number",
          "activeTraceId: string | null",
          "completedTokens: number",
          "done: boolean",
          "triggerSource?: IqTriggerSource | null",
        ],
      ],
      [
        "ActiveIqRunSnapshot",
        [
          "providerId: number",
          "providerName: string",
          "cliKey: string",
          "triggerSource: IqTriggerSource",
          "testedModel: string | null",
          "startedAtMs: number",
          "phase: string",
          "stepIndex: number",
          "stepTotal: number",
          "stepLabel: string",
          "activeTraceId: string | null",
          "completedTokens: number",
          "completedCases: IqCaseResult[]",
        ],
      ],
      [
        "GlobalIqRunSummary",
        ["providerName: string", "cliKey: string", "summary: ProviderIqRunSummary"],
      ],
      [
        "GlobalIqArtifactView",
        ["providerName: string", "cliKey: string", "artifact: ProviderIqArtifactView"],
      ],
    ] as const) {
      const body = extractTypeBody(bindingsSource, dto);
      for (const field of fields) expect(body).toContain(`${field};`);
    }
    const activeRunsCommand = extractGeneratedCommand(bindingsSource, "iqActiveRunsSnapshot");
    expect(activeRunsCommand).toContain("Promise<ActiveIqRunSnapshot[]>");
    expect(activeRunsCommand).toContain('TAURI_INVOKE("iq_active_runs_snapshot")');
  });

  it("exports usage and fingerprint DTOs with nullable observations", () => {
    expect(extractStringUnionLiterals(bindingsSource, "ProviderIqFingerprintDecision")).toEqual([
      "scored",
      "partial",
      "unscorable",
      "not_model",
      "error",
    ]);
    for (const [dto, fields] of [
      ["ProviderIqUsageSummary", ["todayIqUsage: IqTokenUsage", "last7DaysFingerprintTokens: number"]],
      ["IqFingerprintBankStatus", ["ready: boolean", "modelCount: number", "builtAt: string | null", "sha256: string | null"]],
      [
        "ProviderIqFingerprintRunInput",
        [
          "providerId: number",
          "modelOverride: string | null",
          "concurrencyOverride?: number | null",
          "reasoningEffortOverride?: string | null",
        ],
      ],
      ["ProviderIqRunDetail", ["reasoningEffort?: string | null"]],
      ["ProviderIqFingerprintCandidate", ["modelId: string", "familyId: string", "score: number", "probability: number | null"]],
      ["ProviderIqFingerprintSample", ["expectedCount: number", "accepted: boolean", "responseModel: string | null", "usage: IqTokenUsage | null", "error: string | null"]],
      ["ProviderIqFingerprintRunDetail", ["decision: ProviderIqFingerprintDecision", "topK: ProviderIqFingerprintCandidate[]", "samples: ProviderIqFingerprintSample[]", "isProtected: boolean"]],
    ] as const) {
      const body = extractTypeBody(bindingsSource, dto);
      for (const field of fields) expect(body).toContain(field);
    }
  });

  it("exports the compact usage availability timeline contract", () => {
    expect(extractTypeBody(bindingsSource, "UsageAvailabilityBucketV1")).toContain(
      "requests_success: number"
    );
    expect(extractTypeBody(bindingsSource, "UsageAvailabilityBucketV1")).toContain(
      "total_duration_ms: number"
    );
    expect(extractTypeBody(bindingsSource, "UsageAvailabilityTimelineV1")).toContain(
      "buckets: UsageAvailabilityBucketV1[]"
    );
    expect(extractGeneratedCommand(bindingsSource, "usageAvailabilityTimelineV1")).toContain(
      'TAURI_INVOKE("usage_availability_timeline_v1", { params })'
    );
  });

  it("exports the frozen tray provider mini contract", () => {
    expect(extractTypeBody(bindingsSource, "TrayProviderMiniSnapshot")).toContain(
      "providers: TrayProviderMiniProvider[]"
    );
    expect(extractTypeBody(bindingsSource, "TrayProviderMiniProvider")).toContain(
      "availability: ProviderAvailabilityState[]"
    );
    expect(extractTypeBody(bindingsSource, "TrayProviderMiniProvider")).toContain(
      "unavailableReasons: TrayProviderMiniUnavailableReason[]"
    );
    expect(extractTypeBody(bindingsSource, "TrayProviderMiniProvider")).toContain(
      "successCount: number"
    );
    expect(extractTypeBody(bindingsSource, "TrayProviderMiniProvider")).toContain(
      "failureCount: number"
    );
    expect(
      extractStringUnionLiterals(bindingsSource, "TrayProviderMiniUnavailableReason")
    ).toEqual(["circuit_open", "cooldown", "spend_limit", "oauth_limit"]);
    expect(extractGeneratedCommand(bindingsSource, "trayProviderMiniSnapshotGet")).toContain(
      'TAURI_INVOKE("tray_provider_mini_snapshot_get")'
    );
  });

  it("exports the home usage period literals used by runtime settings", () => {
    expect(extractStringUnionLiterals(bindingsSource, "HomeUsagePeriod")).toEqual([
      ...HOME_USAGE_PERIOD_VALUES,
    ]);
    expect(bindingsSource).not.toContain('"last_7"');
    expect(bindingsSource).not.toContain('"last_15"');
    expect(bindingsSource).not.toContain('"last_30"');
  });

  it("includes secret-safe proxy preset contracts and removes legacy settings proxy fields", () => {
    expect(bindingsSource).not.toContain("codex_oauth_compatible_proxy_mode");
    expect(bindingsSource).not.toContain("codexOauthCompatibleProxyMode");
    expect(bindingsSource).not.toContain('"wsl_auto"');
    expect(bindingsSource).not.toContain("upstream_proxy_enabled");
    expect(bindingsSource).not.toContain("upstream_proxy_url");
    expect(bindingsSource).not.toContain("upstream_proxy_username");
    expect(bindingsSource).not.toContain("upstream_proxy_password_configured");
    expect(bindingsSource).not.toContain("upstreamProxyEnabled");
    expect(bindingsSource).not.toContain("upstreamProxyUrl");
    expect(bindingsSource).not.toContain("upstreamProxyUsername");
    expect(bindingsSource).not.toContain("upstreamProxyPassword");
    expect(bindingsSource).not.toContain("gateway_upstream_proxy_test");
    expect(bindingsSource).not.toContain("gateway_upstream_proxy_detect_ip");
    expect(bindingsSource).toContain("proxy_config_get");
    expect(bindingsSource).toContain("proxy_preset_upsert");
    expect(bindingsSource).toContain("proxy_preset_duplicate");
    expect(bindingsSource).toContain("proxy_preset_delete");
    expect(bindingsSource).toContain("proxy_routing_defaults_set");
    expect(bindingsSource).toContain("proxy_preset_test_connection");
    expect(bindingsSource).toContain("proxy_preset_detect_exit_ip");
    expect(bindingsSource).toContain("export type SensitiveStringUpdate");
    expect(bindingsSource).toContain("export type SettingsMutationResult");
    expect(extractStringUnionLiterals(bindingsSource, "ProviderHttpProtocol")).toEqual([
      "auto",
      "http1_only",
    ]);
    expect(extractStringUnionLiterals(bindingsSource, "ProviderRequestCompression")).toEqual([
      "none",
      "gzip",
      "zstd",
    ]);
    const providerSummary = extractTypeBody(bindingsSource, "ProviderSummary");
    expect(providerSummary).toContain("upstream_http_protocol: ProviderHttpProtocol;");
    expect(providerSummary).toContain("upstream_request_compression: ProviderRequestCompression;");
    const providerUpsert = extractTypeBody(bindingsSource, "ProviderUpsertInput");
    expect(providerUpsert).toContain("upstreamHttpProtocol?: ProviderHttpProtocol | null;");
    expect(providerUpsert).toContain(
      "upstreamRequestCompression?: ProviderRequestCompression | null;"
    );
  });

  it("keeps the three rectifier switches outside the ordinary settings update", () => {
    const rectifierUpdate = extractTypeBody(bindingsSource, "GatewayRectifierSettingsUpdate");
    const settingsView = extractTypeBody(bindingsSource, "SettingsView");
    const ordinaryUpdate = extractTypeBody(bindingsSource, "SettingsUpdate");

    for (const [viewKey, updateKey] of [
      ["enable_thinking_effort_conflict_rectifier", "enableThinkingEffortConflictRectifier"],
      ["enable_gemini_function_id_rectifier", "enableGeminiFunctionIdRectifier"],
      ["enable_response_input_rectifier", "enableResponseInputRectifier"],
    ]) {
      expect(rectifierUpdate).toContain(`${updateKey}: boolean;`);
      expect(settingsView).toContain(`${viewKey}: boolean;`);
      expect(ordinaryUpdate).not.toContain(`${updateKey}:`);
      expect(ordinaryUpdate).not.toContain(`${viewKey}:`);
    }
  });

  it("pins acronym casing for usage bridge filter DTO fields", () => {
    expect(extractTypeBody(bindingsSource, "UsageQueryParams")).toContain(
      "dayStartHour: number | null"
    );
    expect(extractTypeBody(bindingsSource, "UsageDayDetailParams")).toContain(
      "dayStartHour: number | null"
    );
    expect(extractTypeBody(bindingsSource, "UsageQueryParams")).toContain(
      "excludeCx2CcGatewayBridge: boolean | null"
    );
    expect(extractTypeBody(bindingsSource, "UsageDayDetailParams")).toContain(
      "excludeCx2CcGatewayBridge: boolean | null"
    );
    expect(bindingsSource).not.toContain("excludeCx2ccGatewayBridge: boolean | null;");
  });

  it("keeps Result commands wrapped in ok/error envelopes while raw commands stay raw", () => {
    const settingsGet = extractGeneratedCommand(bindingsSource, "settingsGet");
    const gatewayStart = extractGeneratedCommand(bindingsSource, "gatewayStart");
    const changedResultCommands = [
      "requestLogsListAll",
      "requestLogsListAfterIdAll",
      "iqRunsListAll",
      "iqArtifactsListAll",
    ].map((command) => extractGeneratedCommand(bindingsSource, command));
    const gatewayStatus = extractGeneratedCommand(bindingsSource, "gatewayStatus");

    for (const body of [settingsGet, gatewayStart, ...changedResultCommands]) {
      expect(body).toContain("Promise<Result<");
      expect(body.replace(/\s+/g, " ")).toContain(
        'return { status: "ok", data: await TAURI_INVOKE('
      );
      expect(body).toContain('return { status: "error", error: e as any };');
    }

    expect(gatewayStatus).toContain("Promise<GatewayStatus>");
    expect(gatewayStatus).toContain('return await TAURI_INVOKE("gateway_status");');
    expect(gatewayStatus).not.toContain('status: "error"');
  });

  it("leaves updater install outside generated bindings when a Channel callback is required", () => {
    expect(bindingsSource).toContain("desktop_updater_check");
    expect(bindingsSource).not.toContain("desktop_updater_download_and_install");
    expect(bindingsSource).not.toContain("desktopUpdaterDownloadAndInstall");
  });

  it("keeps Rust app event emitters aligned with shared frontend constants", () => {
    expect(extractRustStringConst(heartbeatSource, "HEARTBEAT_EVENT_NAME")).toBe(
      appEventNames.heartbeat
    );
    expect(extractRustStringConst(noticeSource, "NOTICE_EVENT_NAME")).toBe(appEventNames.notice);
    expect(extractRustStringConst(startupStateSource, "APP_STARTUP_STATUS_EVENT_NAME")).toBe(
      appEventNames.startupStatus
    );
  });
});
