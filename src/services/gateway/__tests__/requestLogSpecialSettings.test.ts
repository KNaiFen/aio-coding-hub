import { describe, expect, it } from "vitest";
import {
  chooseModelRouteAwareSpecialSettingsJson,
  formatCodexContextCompactionBadgeLabel,
  formatCodexContextCompactionTooltip,
  formatCodexReasoningEffortSource,
  formatUpstreamErrorResponseRuleTooltip,
  hasClaudeModelMappingSpecialSetting,
  hasCodexSystemRequestSpecialSetting,
  hasExplicitCodexReasoningEffortSpecialSetting,
  hasModelRouteMappingSpecialSetting,
  resolveClaudeModelMappingFromSpecialSettings,
  resolveAioManagedModelRouteFromSpecialSettings,
  resolveCodexContextCompactionMarker,
  resolveCodexReasoningEffort,
  resolveConfiguredModelRouteFromSpecialSettings,
  resolveCrossProviderModelRouteFromSpecialSettings,
  resolveModelRouteMappingFromSpecialSettings,
  resolveRequestReasoningEffort,
  resolveUpstreamErrorResponseRuleMarker,
} from "../requestLogSpecialSettings";

describe("services/gateway/requestLogSpecialSettings", () => {
  it("shows explicit effort for other CLIs and leaves Codex resolution intact", () => {
    const settings = JSON.stringify([
      { type: "request_reasoning_effort", effort: "HIGH", rawEffort: "low" },
      { type: "codex_reasoning_effort", effort: "medium" },
    ]);
    expect(resolveRequestReasoningEffort("claude", "sonnet", settings)).toEqual({
      effort: "high", source: "request",
    });
    expect(resolveRequestReasoningEffort("grok", null, JSON.stringify([
      { type: "request_reasoning_effort", effort: null, rawEffort: " Ultra " },
    ]))).toEqual({ effort: "ultra", source: "request" });
    expect(resolveRequestReasoningEffort("gemini", "gemini", null)).toBeNull();
    expect(resolveRequestReasoningEffort("codex", "gpt-5.5", settings))
      .toEqual(resolveCodexReasoningEffort("gpt-5.5", settings));
    expect(resolveRequestReasoningEffort("codex", "gpt-5.5", null))
      .toEqual(resolveCodexReasoningEffort("gpt-5.5", null));
  });

  it("resolves only an applied configured route for the final provider", () => {
    const settings = JSON.stringify([
      {
        type: "configured_model_route",
        providerId: 1,
        providerName: "Primary",
        policySource: "global",
        sourceModel: "fable5",
        targetModel: "opus4.8",
        effectiveModel: "opus4.8",
        reasoningEffort: null,
        pricedCliKey: "claude",
        applied: true,
        modelApplied: true,
        reasoningEffortApplied: false,
      },
      {
        type: "configured_model_route",
        providerId: 2,
        providerName: "Backup",
        policySource: "provider",
        sourceModel: "fable5",
        targetModel: null,
        effectiveModel: "fable5",
        reasoningEffort: "low",
        pricedCliKey: "claude",
        applied: true,
        modelApplied: false,
        reasoningEffortApplied: true,
      },
    ]);

    expect(resolveConfiguredModelRouteFromSpecialSettings(settings, 2)).toEqual({
      providerId: 2,
      providerName: "Backup",
      policySource: "provider",
      sourceModel: "fable5",
      targetModel: null,
      effectiveModel: "fable5",
      reasoningEffort: "low",
      pricedCliKey: "claude",
      modelApplied: false,
      reasoningEffortApplied: true,
      applied: true,
    });
    expect(resolveConfiguredModelRouteFromSpecialSettings(settings, 99)).toBeNull();
  });

  it("fails open for pending, malformed, and future configured route markers", () => {
    const invalid = [
      "bad-json",
      JSON.stringify([{ type: "configured_model_route", applied: false }]),
      JSON.stringify([
        {
          type: "configured_model_route",
          providerId: 1,
          policySource: "future",
          sourceModel: "fable5",
          effectiveModel: "opus4.8",
          applied: true,
          modelApplied: true,
          reasoningEffortApplied: false,
        },
      ]),
      JSON.stringify([
        {
          type: "configured_model_route",
          providerId: 1,
          policySource: "global",
          sourceModel: "fable5",
          targetModel: "opus4.8",
          effectiveModel: "opus4.8",
          applied: true,
          modelApplied: false,
          reasoningEffortApplied: false,
        },
      ]),
    ];

    for (const value of invalid) {
      expect(resolveConfiguredModelRouteFromSpecialSettings(value)).toBeNull();
    }
  });

  it("resolves a matched cross route only for its final target provider", () => {
    const settings = JSON.stringify([
      {
        type: "cross_provider_model_route",
        modeUuid: "11111111-1111-4111-8111-111111111111",
        sourceProviderId: 1,
        sourceProviderUuid: "22222222-2222-4222-8222-222222222222",
        sourceProviderName: "Source",
        targetProviderId: 2,
        targetProviderUuid: "33333333-3333-4333-8333-333333333333",
        targetProviderName: "Target",
        sourceModel: "gpt-source",
        sourceReasoningEffort: "high",
        targetModel: "gpt-target",
        targetReasoningEffort: "low",
        status: "matched",
        reason: null,
        singleHop: true,
      },
    ]);

    expect(resolveCrossProviderModelRouteFromSpecialSettings(settings, 2)).toEqual(
      expect.objectContaining({
        sourceProviderId: 1,
        targetProviderId: 2,
        sourceModel: "gpt-source",
        targetModel: "gpt-target",
        status: "matched",
      })
    );
    expect(resolveCrossProviderModelRouteFromSpecialSettings(settings, 1)).toBeNull();
  });

  it("fails open for failed, skipped, malformed, and future cross route markers", () => {
    const base = {
      type: "cross_provider_model_route",
      modeUuid: "11111111-1111-4111-8111-111111111111",
      sourceProviderId: 1,
      sourceProviderUuid: "22222222-2222-4222-8222-222222222222",
      sourceProviderName: "Source",
      targetProviderId: 2,
      targetProviderUuid: "33333333-3333-4333-8333-333333333333",
      targetProviderName: "Target",
      sourceModel: "gpt-source",
      targetModel: "gpt-target",
      reason: null,
      singleHop: true,
    };

    for (const marker of [
      { ...base, status: "failed" },
      { ...base, status: "skipped" },
      { ...base, status: "future" },
      { ...base, status: "matched", targetProviderId: 1 },
      { ...base, status: "matched", singleHop: false },
    ]) {
      expect(resolveCrossProviderModelRouteFromSpecialSettings(JSON.stringify([marker]), 2)).toBe(
        null
      );
    }
  });

  it("parses fixed Codex context compaction markers and formats complete display text", () => {
    const marker = resolveCodexContextCompactionMarker(
      JSON.stringify([
        { type: "noop" },
        {
          type: "codex_context_compaction",
          mode: "remote",
          implementation: "responses_compaction_v2",
          trigger: "auto",
          reason: "context_limit",
          phase: "pre_turn",
          strategy: "prefix_compaction",
        },
      ])
    );

    expect(marker).toEqual({
      type: "codex_context_compaction",
      mode: "remote",
      implementation: "responses_compaction_v2",
      trigger: "auto",
      reason: "context_limit",
      phase: "pre_turn",
      strategy: "prefix_compaction",
    });
    expect(formatCodexContextCompactionBadgeLabel(marker!)).toBe("上下文压缩 · 远程");
    expect(formatCodexContextCompactionTooltip(marker!)).toBe(
      [
        "Codex 上下文压缩",
        "模式：远程",
        "实现：远程 v2（responses_compaction_v2）",
        "触发：自动（auto）",
        "原因：上下文上限（context_limit）",
        "阶段：轮次前（pre_turn）",
        "策略：前缀压缩（prefix_compaction）",
      ].join("\n")
    );
  });

  it("accepts known local, remote v1, and fixed unknown compaction values", () => {
    const cases = [
      {
        mode: "local",
        implementation: "responses",
        implementationLabel: "本地（responses）",
      },
      {
        mode: "remote",
        implementation: "responses_compact",
        implementationLabel: "远程 v1（responses_compact）",
      },
      {
        mode: "unknown",
        implementation: "unknown",
        implementationLabel: "未知",
      },
    ] as const;

    for (const item of cases) {
      const marker = resolveCodexContextCompactionMarker(
        JSON.stringify({
          type: "codex_context_compaction",
          mode: item.mode,
          implementation: item.implementation,
          trigger: "unknown",
          reason: "unknown",
          phase: "unknown",
          strategy: "unknown",
        })
      );

      expect(marker).not.toBeNull();
      expect(formatCodexContextCompactionTooltip(marker!)).toContain(
        `实现：${item.implementationLabel}`
      );
    }
  });

  it("fails open for malformed or future Codex context compaction shapes", () => {
    const invalidSettings = [
      "bad-json",
      JSON.stringify("codex_context_compaction"),
      JSON.stringify([{ type: "codex_context_compaction" }]),
      JSON.stringify([
        {
          type: "codex_context_compaction",
          mode: "remote",
          implementation: "future_remote",
          trigger: "auto",
          reason: "context_limit",
          phase: "pre_turn",
          strategy: "prefix_compaction",
        },
      ]),
      JSON.stringify([
        {
          type: "codex_context_compaction",
          mode: "remote",
          implementation: "responses_compact",
          trigger: "scheduled",
          reason: "context_limit",
          phase: "pre_turn",
          strategy: "prefix_compaction",
        },
      ]),
    ];

    for (const settings of invalidSettings) {
      expect(resolveCodexContextCompactionMarker(settings)).toBeNull();
    }
  });

  it("parses response-rule audit markers without exposing response content", () => {
    const marker = resolveUpstreamErrorResponseRuleMarker(
      JSON.stringify([
        {
          type: "upstream_error_response_rule",
          ruleId: "8ca12e7b-4f19-45f7-9185-cc6fbd951c51",
          ruleName: "限额响应",
          providerId: 7,
          providerName: "中转站",
          upstreamStatus: 429,
          clientStatus: 503,
          statusMode: "override",
          messageMode: "passthrough",
        },
      ])
    );

    expect(marker).not.toBeNull();
    expect(formatUpstreamErrorResponseRuleTooltip(marker!)).toContain("状态码：429 → 503");
    expect(formatUpstreamErrorResponseRuleTooltip(marker!)).toContain("信息行为：提取并透传");
    expect(marker).not.toHaveProperty("message");
  });

  it("fails open for malformed or future response-rule markers", () => {
    for (const marker of [
      "bad-json",
      JSON.stringify({ type: "upstream_error_response_rule" }),
      JSON.stringify({
        type: "upstream_error_response_rule",
        ruleId: "id",
        ruleName: "rule",
        providerId: 1,
        providerName: "provider",
        upstreamStatus: 429,
        clientStatus: 200,
        statusMode: "override",
        messageMode: "passthrough",
      }),
      JSON.stringify({
        type: "upstream_error_response_rule",
        ruleId: "id",
        ruleName: "rule",
        providerId: 1,
        providerName: "provider",
        upstreamStatus: 429,
        clientStatus: 503,
        statusMode: "future",
        messageMode: "passthrough",
      }),
    ]) {
      expect(resolveUpstreamErrorResponseRuleMarker(marker)).toBeNull();
    }
  });

  it("resolves Claude model mapping with final provider preference", () => {
    const settings = JSON.stringify([
      { type: "noop" },
      {
        type: "claude_model_mapping",
        requestedModel: " claude-sonnet ",
        effectiveModel: " gpt-4.1 ",
        mappingKind: " sonnet ",
        providerId: 1,
        providerName: " Provider A ",
        applied: true,
      },
      {
        type: "claude_model_mapping",
        requestedModel: " claude-sonnet ",
        effectiveModel: " gpt-5.4 ",
        mappingKind: " sonnet ",
        providerId: 2,
        providerName: " Provider B ",
        applied: true,
      },
    ]);

    expect(resolveClaudeModelMappingFromSpecialSettings(settings, 2)).toEqual({
      requestedModel: "claude-sonnet",
      effectiveModel: "gpt-5.4",
      mappingKind: "sonnet",
      providerId: 2,
      providerName: "Provider B",
      applied: true,
    });
    expect(resolveClaudeModelMappingFromSpecialSettings(settings, 99)?.providerId).toBe(2);
    expect(hasClaudeModelMappingSpecialSetting(settings)).toBe(true);
  });

  it("ignores invalid, unapplied, and identity Claude mappings", () => {
    const settings = JSON.stringify([
      {
        type: "claude_model_mapping",
        requestedModel: "same",
        effectiveModel: "same",
        mappingKind: "sonnet",
        providerId: 1,
        providerName: "Provider A",
        applied: true,
      },
      {
        type: "claude_model_mapping",
        requestedModel: "claude-sonnet",
        effectiveModel: "gpt-5.4",
        mappingKind: "sonnet",
        providerId: 2,
        providerName: "Provider B",
        applied: false,
      },
    ]);

    expect(resolveClaudeModelMappingFromSpecialSettings(settings)).toBeNull();
    expect(resolveClaudeModelMappingFromSpecialSettings("bad-json")).toBeNull();
    expect(hasClaudeModelMappingSpecialSetting("bad-json")).toBe(false);
  });

  it("resolves explicit Codex reasoning effort", () => {
    expect(
      resolveCodexReasoningEffort(
        "gpt-5.5",
        JSON.stringify([{ type: "codex_reasoning_effort", effort: " HIGH " }])
      )
    ).toEqual({ effort: "high", source: "request" });
    expect(
      resolveCodexReasoningEffort(
        "gpt-5.5",
        JSON.stringify([{ type: "codex_reasoning_effort", rawEffort: "Ultra" }])
      )
    ).toEqual({ effort: "ultra", source: "request" });
    expect(
      hasExplicitCodexReasoningEffortSpecialSetting(
        JSON.stringify([{ type: "codex_reasoning_effort", rawEffort: "Ultra" }])
      )
    ).toBe(true);
  });

  it("uses conservative Codex effort defaults and rejects invalid explicit values", () => {
    expect(resolveCodexReasoningEffort(" gpt-5.5 ", null)).toEqual({
      effort: "medium",
      source: "default",
    });
    expect(resolveCodexReasoningEffort("gpt-5.4-mini", "bad-json")).toEqual({
      effort: "none",
      source: "default",
    });
    expect(resolveCodexReasoningEffort("gpt-future", null)).toEqual({
      effort: "unknown",
      source: "unknown",
    });
    expect(
      resolveCodexReasoningEffort(
        "gpt-5.5",
        JSON.stringify([{ type: "codex_reasoning_effort", rawEffort: "turbo" }])
      )
    ).toEqual({ effort: "unknown", source: "unknown" });
    expect(formatCodexReasoningEffortSource("request")).toBe("请求显式");
    expect(formatCodexReasoningEffortSource("default")).toBe("默认推断");
    expect(formatCodexReasoningEffortSource("unknown")).toBe("未知");
  });

  it("resolves model route mapping with final provider preference", () => {
    const settings = JSON.stringify([
      {
        type: "model_route_mapping",
        cliKey: "codex",
        requestedModel: "gpt-5.5",
        requestedReasoningEffort: "high",
        requestedReasoningEffortSource: "request",
        actualModel: "gpt-5.5",
        actualReasoningEffort: "medium",
        actualReasoningEffortSource: "response",
        modelMismatch: false,
        effortMismatch: true,
        mismatch: true,
        providerId: 1,
        providerName: "Provider A",
      },
      {
        type: "model_route_mapping",
        cliKey: "codex",
        requestedModel: "gpt-5.5",
        requestedReasoningEffort: "high",
        actualModel: "gpt-5.4-mini",
        actualReasoningEffort: "low",
        modelMismatch: true,
        effortMismatch: true,
        mismatch: true,
        providerId: 2,
        providerName: "Provider B",
      },
    ]);

    expect(resolveModelRouteMappingFromSpecialSettings(settings, 1)).toMatchObject({
      actualModel: "gpt-5.5",
      effortMismatch: true,
      providerId: 1,
    });
    expect(resolveModelRouteMappingFromSpecialSettings(settings, 99)).toBeNull();
    expect(hasModelRouteMappingSpecialSetting(settings)).toBe(true);
  });

  it("resolves only applied provider-scoped AIO managed routes", () => {
    const settings = JSON.stringify([
      {
        type: "aio_managed_model_route",
        canonicalModel: " aio/model-a ",
        providerId: 11,
        remoteModelId: " grok-4.5 ",
        requestedUpstreamModel: " grok-4.5 ",
        pricedModel: " grok-4.5 ",
        applied: true,
      },
      {
        type: "aio_managed_model_route",
        canonicalModel: "aio/model-b",
        providerId: 12,
        remoteModelId: "gpt-5.5",
        wireModel: "gpt-5.5-wire",
        applied: true,
      },
    ]);

    expect(resolveAioManagedModelRouteFromSpecialSettings(settings, 11)).toEqual({
      canonicalModel: "aio/model-a",
      providerId: 11,
      providerUuid: null,
      remoteModelId: "grok-4.5",
      requestedUpstreamModel: "grok-4.5",
      pricedModel: "grok-4.5",
      applied: true,
    });
    expect(
      resolveAioManagedModelRouteFromSpecialSettings(settings, 12)?.requestedUpstreamModel
    ).toBe("gpt-5.5-wire");
    expect(resolveAioManagedModelRouteFromSpecialSettings(settings, 99)).toBeNull();
    expect(
      resolveAioManagedModelRouteFromSpecialSettings(
        JSON.stringify([
          {
            type: "aio_managed_model_route",
            canonicalModel: "aio/model-a",
            providerId: 11,
            remoteModelId: "grok-4.5",
            applied: false,
          },
        ])
      )
    ).toBeNull();
  });

  it("ignores invalid and identity model route mappings", () => {
    const settings = JSON.stringify([
      {
        type: "model_route_mapping",
        requestedModel: "GPT-5.5",
        actualModel: "gpt-5.5",
        requestedReasoningEffort: "medium",
        actualReasoningEffort: "medium",
        mismatch: false,
      },
      { type: "model_route_mapping", requestedModel: "", actualModel: "gpt-5.4", mismatch: true },
    ]);

    expect(resolveModelRouteMappingFromSpecialSettings(settings)).toBeNull();
    expect(resolveModelRouteMappingFromSpecialSettings("bad-json")).toBeNull();
    expect(hasModelRouteMappingSpecialSetting("bad-json")).toBe(false);
  });

  it("chooses model-route-aware special settings ahead of start settings", () => {
    const startSettings = JSON.stringify([
      { type: "codex_reasoning_effort", source: "request", effort: "high" },
    ]);
    const terminalSettings = JSON.stringify([
      {
        type: "model_route_mapping",
        requestedModel: "gpt-5.5",
        actualModel: "gpt-5.4-mini",
        mismatch: true,
      },
    ]);

    expect(chooseModelRouteAwareSpecialSettingsJson(startSettings, terminalSettings)).toBe(
      terminalSettings
    );
    expect(chooseModelRouteAwareSpecialSettingsJson("bad-json", startSettings)).toBe(startSettings);
  });

  it("preserves an applied AIO managed route when start settings arrive late", () => {
    const startSettings = JSON.stringify([
      { type: "codex_reasoning_effort", source: "request", effort: "high" },
    ]);
    const managedRouteSettings = JSON.stringify([
      {
        type: "aio_managed_model_route",
        canonicalModel: "aio/model-a",
        providerId: 11,
        remoteModelId: "grok-4.5",
        requestedUpstreamModel: "grok-4.5",
        applied: true,
      },
    ]);

    expect(chooseModelRouteAwareSpecialSettingsJson(startSettings, managedRouteSettings)).toBe(
      managedRouteSettings
    );
    expect(chooseModelRouteAwareSpecialSettingsJson(managedRouteSettings, startSettings)).toBe(
      managedRouteSettings
    );
  });

  it("never lets a managed-only attempt hide a real model route mismatch", () => {
    const managedRouteSettings = JSON.stringify([
      {
        type: "aio_managed_model_route",
        canonicalModel: "aio/model-a",
        providerId: 11,
        providerUuid: "22222222-2222-4222-8222-222222222222",
        remoteModelId: "grok-4.5",
        requestedUpstreamModel: "grok-4.5",
        applied: true,
      },
    ]);
    const mismatchSettings = JSON.stringify([
      {
        type: "model_route_mapping",
        requestedModel: "grok-4.5",
        actualModel: "grok-4.5-preview",
        mismatch: true,
      },
    ]);

    expect(chooseModelRouteAwareSpecialSettingsJson(managedRouteSettings, mismatchSettings)).toBe(
      mismatchSettings
    );
    expect(chooseModelRouteAwareSpecialSettingsJson(mismatchSettings, managedRouteSettings)).toBe(
      mismatchSettings
    );
  });

  it("identifies only the structured Codex system request marker", () => {
    expect(
      hasCodexSystemRequestSpecialSetting(
        JSON.stringify([{ type: "codex_system_request", threadSource: "system" }])
      )
    ).toBe(true);

    for (const settings of [
      [{ type: "codex_system_request" }],
      [{ type: "codex_system_request", threadSource: "user" }],
      [{ type: "other", threadSource: "system" }],
    ]) {
      expect(hasCodexSystemRequestSpecialSetting(JSON.stringify(settings))).toBe(false);
    }
    expect(hasCodexSystemRequestSpecialSetting("bad-json")).toBe(false);
  });

  it("keeps Codex system, effort, and model-route settings composable", () => {
    const settings = JSON.stringify([
      { type: "codex_system_request", threadSource: "system" },
      { type: "codex_reasoning_effort", effort: "high" },
      {
        type: "model_route_mapping",
        cliKey: "codex",
        requestedModel: "gpt-5.5",
        actualModel: "gpt-5.4-mini",
        mismatch: true,
        providerId: 2,
      },
    ]);

    expect(hasCodexSystemRequestSpecialSetting(settings)).toBe(true);
    expect(resolveCodexReasoningEffort("gpt-5.5", settings)).toEqual({
      effort: "high",
      source: "request",
    });
    expect(resolveModelRouteMappingFromSpecialSettings(settings, 2)).toMatchObject({
      requestedModel: "gpt-5.5",
      actualModel: "gpt-5.4-mini",
      providerId: 2,
    });
  });
});
