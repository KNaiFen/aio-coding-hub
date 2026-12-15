import { beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "../../../generated/bindings";
import {
  formatProviderModelFeatureError,
  isCodexDirectProvider,
  providerModelCapabilitiesUpdate,
  providerModelManualUpsert,
  providerModelsGet,
} from "../providerModels";

vi.mock("../../../generated/bindings", async () => {
  const actual = await vi.importActual<typeof import("../../../generated/bindings")>(
    "../../../generated/bindings"
  );
  return {
    ...actual,
    commands: {
      ...actual.commands,
      providerModelsGet: vi.fn(),
      providerModelsRefresh: vi.fn(),
      providerModelManualUpsert: vi.fn(),
      providerModelManualDelete: vi.fn(),
      providerModelCapabilitiesUpdate: vi.fn(),
    },
  };
});

const PROVIDER_UUID = "11111111-1111-4111-8111-111111111111";
const MODEL_UUID = "22222222-2222-4222-8222-222222222222";

function generatedCatalog(overrides: Record<string, unknown> = {}) {
  return {
    providerId: 7,
    providerUuid: PROVIDER_UUID,
    protocol: "openai_compatible",
    stale: false,
    lastAttemptAt: 100,
    lastSuccessAt: 100,
    lastErrorCode: null,
    models: [
      {
        modelUuid: MODEL_UUID,
        providerId: 7,
        remoteModelId: "grok-4.5",
        source: "discovered",
        stale: false,
        lastSeenAt: 100,
        createdAt: 90,
        updatedAt: 100,
        capabilitiesConfigured: true,
        supportedReasoningEfforts: ["low", "medium", "high"],
        defaultReasoningEffort: "medium",
        contextWindow: 128_000,
      },
    ],
    ...overrides,
  };
}

describe("services/providers provider models", () => {
  beforeEach(() => vi.clearAllMocks());

  it("decodes a provider-scoped catalog and keeps model identity", async () => {
    vi.mocked(commands.providerModelsGet).mockResolvedValueOnce({
      status: "ok",
      data: generatedCatalog() as never,
    });

    await expect(providerModelsGet(7, PROVIDER_UUID)).resolves.toEqual(generatedCatalog());
    expect(commands.providerModelsGet).toHaveBeenCalledWith(7, PROVIDER_UUID);
  });

  it("fails closed when a catalog contains a model from another provider", async () => {
    vi.mocked(commands.providerModelsGet).mockResolvedValueOnce({
      status: "ok",
      data: generatedCatalog({
        models: [{ ...generatedCatalog().models[0], providerId: 8 }],
      }) as never,
    });

    await expect(providerModelsGet(7, PROVIDER_UUID)).rejects.toThrow(
      "IPC_PROVIDER_MODEL_SCOPE_MISMATCH"
    );
  });

  it("fails closed when a catalog belongs to another provider UUID", async () => {
    vi.mocked(commands.providerModelsGet).mockResolvedValueOnce({
      status: "ok",
      data: generatedCatalog({
        providerUuid: "44444444-4444-4444-8444-444444444444",
      }) as never,
    });

    await expect(providerModelsGet(7, PROVIDER_UUID)).rejects.toThrow(
      "IPC_PROVIDER_MODEL_SCOPE_MISMATCH"
    );
  });

  it("fails closed on unknown discovery codes and malformed boolean fields", async () => {
    vi.mocked(commands.providerModelsGet)
      .mockResolvedValueOnce({
        status: "ok",
        data: generatedCatalog({ lastErrorCode: "future_code" }) as never,
      })
      .mockResolvedValueOnce({
        status: "ok",
        data: generatedCatalog({ stale: "false" }) as never,
      });

    await expect(providerModelsGet(7, PROVIDER_UUID)).rejects.toThrow(
      "IPC_INVALID_LITERAL: catalog.lastErrorCode=future_code"
    );
    await expect(providerModelsGet(7, PROVIDER_UUID)).rejects.toThrow(
      "IPC_INVALID_BOOLEAN: catalog.stale"
    );
  });

  it("normalizes manual IDs and enforces the backend UTF-8 byte limit", async () => {
    vi.mocked(commands.providerModelManualUpsert).mockResolvedValueOnce({
      status: "ok",
      data: generatedCatalog() as never,
    });

    await providerModelManualUpsert(7, PROVIDER_UUID, "  grok-4.5  ");
    expect(commands.providerModelManualUpsert).toHaveBeenCalledWith(7, PROVIDER_UUID, "grok-4.5");

    await expect(providerModelManualUpsert(7, PROVIDER_UUID, "界".repeat(86))).rejects.toThrow(
      "invalid remoteModelId"
    );
  });

  it("normalizes and updates model capabilities through the provider-scoped command", async () => {
    vi.mocked(commands.providerModelCapabilitiesUpdate).mockResolvedValueOnce({
      status: "ok",
      data: generatedCatalog({
        models: [
          {
            ...generatedCatalog().models[0],
            supportedReasoningEfforts: ["minimal", "max"],
            defaultReasoningEffort: "max",
            contextWindow: 1_000_000,
          },
        ],
      }) as never,
    });

    await providerModelCapabilitiesUpdate(7, PROVIDER_UUID, MODEL_UUID, {
      supportedReasoningEfforts: ["max", "minimal"],
      defaultReasoningEffort: "max",
      contextWindow: 1_000_000,
    });
    expect(commands.providerModelCapabilitiesUpdate).toHaveBeenCalledWith(
      7,
      PROVIDER_UUID,
      MODEL_UUID,
      {
        supportedReasoningEfforts: ["minimal", "max"],
        defaultReasoningEffort: "max",
        contextWindow: 1_000_000,
      }
    );
  });

  it("rejects inconsistent capabilities and malformed unconfigured catalog rows", async () => {
    await expect(
      providerModelCapabilitiesUpdate(7, PROVIDER_UUID, MODEL_UUID, {
        supportedReasoningEfforts: ["low"],
        defaultReasoningEffort: "high",
        contextWindow: 128_000,
      })
    ).rejects.toThrow("defaultReasoningEffort is not supported");
    expect(commands.providerModelCapabilitiesUpdate).not.toHaveBeenCalled();

    vi.mocked(commands.providerModelsGet).mockResolvedValueOnce({
      status: "ok",
      data: generatedCatalog({
        models: [
          {
            ...generatedCatalog().models[0],
            capabilitiesConfigured: false,
          },
        ],
      }) as never,
    });
    await expect(providerModelsGet(7, PROVIDER_UUID)).rejects.toThrow(
      "unconfigured model has capability values"
    );
  });

  it("maps only known feature errors and never returns raw error text", () => {
    expect(
      formatProviderModelFeatureError(
        new Error("PROVIDER_MODELS_CONNECTION_CHANGED: C:\\Users\\secret.config.toml")
      )
    ).toBe("供应商连接信息已变化，请重新获取模型");
    expect(
      formatProviderModelFeatureError(
        new Error("UNKNOWN_FAILURE: https://example.test/v1?api_key=SYNTHETIC_SECRET")
      )
    ).toBe("请稍后重试");
  });

  it("rejects a malformed expected provider UUID before invoking IPC", async () => {
    await expect(providerModelsGet(7, "not-a-uuid")).rejects.toThrow(
      "IPC_INVALID_UUID: providerUuid"
    );
    expect(commands.providerModelsGet).not.toHaveBeenCalled();
  });

  it("recognizes only direct Codex providers", () => {
    expect(
      isCodexDirectProvider({ cli_key: "codex", source_provider_id: null, bridge_type: null })
    ).toBe(true);
    expect(
      isCodexDirectProvider({
        cli_key: "codex",
        source_provider_id: 2,
        bridge_type: "codex_to_openai_responses",
      })
    ).toBe(false);
    expect(
      isCodexDirectProvider({ cli_key: "claude", source_provider_id: null, bridge_type: null })
    ).toBe(false);
  });
});
