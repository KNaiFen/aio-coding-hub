import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderModelCatalog } from "../../services/providers/providerModels";
import {
  providerModelCapabilitiesUpdate,
  providerModelManualDelete,
  providerModelManualUpsert,
  providerModelsGet,
  providerModelsRefresh,
} from "../../services/providers/providerModels";
import { createQueryWrapper, createTestQueryClient } from "../../test/utils/reactQuery";
import { providerModelsKeys } from "../keys";
import {
  advanceProviderModelsGlobalGeneration,
  invalidateProviderModelCatalog,
  useProviderModelCapabilitiesUpdateMutation,
  useProviderModelCatalogQuery,
  useProviderModelsRefreshMutation,
} from "../providerModels";

vi.mock("../../services/providers/providerModels", async () => {
  const actual = await vi.importActual<typeof import("../../services/providers/providerModels")>(
    "../../services/providers/providerModels"
  );
  return {
    ...actual,
    providerModelsGet: vi.fn(),
    providerModelsRefresh: vi.fn(),
    providerModelManualUpsert: vi.fn(),
    providerModelManualDelete: vi.fn(),
    providerModelCapabilitiesUpdate: vi.fn(),
  };
});

const PROVIDER_UUIDS = {
  7: "11111111-1111-4111-8111-111111111111",
  8: "22222222-2222-4222-8222-222222222222",
} as const;

function catalog(
  providerId: 7 | 8,
  suffix: string,
  providerUuid: string = PROVIDER_UUIDS[providerId]
): ProviderModelCatalog {
  return {
    providerId,
    providerUuid,
    protocol: "openai_compatible",
    stale: false,
    lastAttemptAt: 100,
    lastSuccessAt: 100,
    lastErrorCode: null,
    models: [
      {
        modelUuid:
          providerId === 7
            ? "33333333-3333-4333-8333-333333333333"
            : "44444444-4444-4444-8444-444444444444",
        providerId,
        remoteModelId: "same-model",
        source: "discovered",
        stale: false,
        lastSeenAt: 100,
        createdAt: 90,
        updatedAt: 100 + suffix.length,
        capabilitiesConfigured: true,
        supportedReasoningEfforts: ["low", "medium", "high"],
        defaultReasoningEffort: "medium",
        contextWindow: 128_000,
      },
    ],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

describe("query/providerModels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(providerModelManualUpsert).mockRejectedValue(new Error("unused"));
    vi.mocked(providerModelManualDelete).mockRejectedValue(new Error("unused"));
    vi.mocked(providerModelCapabilitiesUpdate).mockRejectedValue(new Error("unused"));
  });

  it("keeps identical remote model IDs isolated by provider cache key", async () => {
    vi.mocked(providerModelsGet).mockImplementation(async (providerId) =>
      catalog(providerId as 7 | 8, "query")
    );
    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    const first = renderHook(() => useProviderModelCatalogQuery(7, PROVIDER_UUIDS[7]), { wrapper });
    const second = renderHook(() => useProviderModelCatalogQuery(8, PROVIDER_UUIDS[8]), {
      wrapper,
    });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));

    expect(first.result.current.data?.models[0].remoteModelId).toBe("same-model");
    expect(second.result.current.data?.models[0].remoteModelId).toBe("same-model");
    expect(first.result.current.data?.models[0].modelUuid).not.toBe(
      second.result.current.data?.models[0].modelUuid
    );
    expect(client.getQueryData(providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]))).toEqual(
      catalog(7, "query")
    );
    expect(client.getQueryData(providerModelsKeys.catalog(8, PROVIDER_UUIDS[8]))).toEqual(
      catalog(8, "query")
    );
  });

  it("does not expose the previous provider catalog while a new provider is loading", async () => {
    const pendingSecond = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsGet).mockImplementation((providerId) => {
      if (providerId === 7) return Promise.resolve(catalog(7, "first"));
      return pendingSecond.promise;
    });
    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const initialProps: { providerId: number; providerUuid: string } = {
      providerId: 7,
      providerUuid: PROVIDER_UUIDS[7],
    };
    const query = renderHook(
      ({ providerId, providerUuid }: { providerId: number; providerUuid: string }) =>
        useProviderModelCatalogQuery(providerId, providerUuid),
      {
        initialProps,
        wrapper,
      }
    );
    await waitFor(() => expect(query.result.current.data?.providerId).toBe(7));

    query.rerender({ providerId: 8, providerUuid: PROVIDER_UUIDS[8] });

    expect(query.result.current.data).toBeUndefined();
    pendingSecond.resolve(catalog(8, "second"));
    await waitFor(() => expect(query.result.current.data?.providerId).toBe(8));
  });

  it("prevents a late uncancellable catalog read from replacing a refresh result", async () => {
    const pendingRead = deferred<ProviderModelCatalog>();
    const refreshed = catalog(7, "refreshed");
    vi.mocked(providerModelsGet).mockReturnValueOnce(pendingRead.promise);
    vi.mocked(providerModelsRefresh).mockResolvedValueOnce(refreshed);
    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);

    renderHook(() => useProviderModelCatalogQuery(7, PROVIDER_UUIDS[7]), { wrapper });
    await waitFor(() => expect(providerModelsGet).toHaveBeenCalledWith(7, PROVIDER_UUIDS[7]));
    const mutation = renderHook(() => useProviderModelsRefreshMutation(), { wrapper });

    await act(async () => {
      await mutation.result.current.mutateAsync({
        providerId: 7,
        providerUuid: PROVIDER_UUIDS[7],
      });
    });
    expect(client.getQueryData(providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]))).toEqual(
      refreshed
    );

    pendingRead.resolve(catalog(7, "old"));
    await act(async () => {
      await pendingRead.promise;
      await Promise.resolve();
    });
    expect(client.getQueryData(providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]))).toEqual(
      refreshed
    );
  });

  it("commits a capability update only while the provider identity is current", async () => {
    const pendingUpdate = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelCapabilitiesUpdate).mockReturnValueOnce(pendingUpdate.promise);
    const client = createTestQueryClient();
    const key = providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]);
    client.setQueryData(key, catalog(7, "before-capability-update"));
    const wrapper = createQueryWrapper(client);
    const mutation = renderHook(() => useProviderModelCapabilitiesUpdateMutation(), { wrapper });

    let mutationPromise!: Promise<ProviderModelCatalog>;
    act(() => {
      mutationPromise = mutation.result.current.mutateAsync({
        providerId: 7,
        providerUuid: PROVIDER_UUIDS[7],
        modelUuid: "33333333-3333-4333-8333-333333333333",
        supportedReasoningEfforts: ["minimal", "max"],
        defaultReasoningEffort: "max",
        contextWindow: 1_000_000,
      });
    });
    await waitFor(() =>
      expect(providerModelCapabilitiesUpdate).toHaveBeenCalledWith(
        7,
        PROVIDER_UUIDS[7],
        "33333333-3333-4333-8333-333333333333",
        {
          supportedReasoningEfforts: ["minimal", "max"],
          defaultReasoningEffort: "max",
          contextWindow: 1_000_000,
        }
      )
    );

    await invalidateProviderModelCatalog(client, 7, PROVIDER_UUIDS[7]);
    const postEditCatalog = { ...catalog(7, "post-capability-edit"), stale: true };
    client.setQueryData(key, postEditCatalog);
    pendingUpdate.resolve({
      ...catalog(7, "stale-capability-result"),
      models: [
        {
          ...catalog(7, "stale-capability-result").models[0],
          supportedReasoningEfforts: ["minimal", "max"],
          defaultReasoningEffort: "max",
          contextWindow: 1_000_000,
        },
      ],
    });
    await act(async () => {
      await mutationPromise;
    });

    expect(client.getQueryData(key)).toEqual(postEditCatalog);
  });

  it("cancels a late catalog read and invalidates only the changed provider", async () => {
    const pendingRead = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsGet).mockReturnValueOnce(pendingRead.promise);
    const client = createTestQueryClient();
    client.setQueryData(providerModelsKeys.catalog(8, PROVIDER_UUIDS[8]), catalog(8, "other"));

    const read = client
      .fetchQuery({
        queryKey: providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]),
        queryFn: () => providerModelsGet(7, PROVIDER_UUIDS[7]),
      })
      .catch(() => undefined);
    await waitFor(() => expect(providerModelsGet).toHaveBeenCalledWith(7, PROVIDER_UUIDS[7]));

    await invalidateProviderModelCatalog(client, 7, PROVIDER_UUIDS[7]);
    pendingRead.resolve(catalog(7, "old"));
    await read;

    expect(client.getQueryData(providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]))).toBeUndefined();
    expect(
      client.getQueryState(providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]))?.isInvalidated
    ).toBe(true);
    expect(client.getQueryData(providerModelsKeys.catalog(8, PROVIDER_UUIDS[8]))).toEqual(
      catalog(8, "other")
    );
    expect(
      client.getQueryState(providerModelsKeys.catalog(8, PROVIDER_UUIDS[8]))?.isInvalidated
    ).toBe(false);
  });

  it("keeps a provider B mutation result when provider A is invalidated", async () => {
    const pendingRefresh = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsRefresh).mockReturnValueOnce(pendingRefresh.promise);
    const client = createTestQueryClient();
    const providerAKey = providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]);
    const providerBKey = providerModelsKeys.catalog(8, PROVIDER_UUIDS[8]);
    client.setQueryData(providerAKey, catalog(7, "before-edit"));
    const wrapper = createQueryWrapper(client);
    const mutation = renderHook(() => useProviderModelsRefreshMutation(), { wrapper });

    let mutationPromise!: Promise<ProviderModelCatalog>;
    act(() => {
      mutationPromise = mutation.result.current.mutateAsync({
        providerId: 8,
        providerUuid: PROVIDER_UUIDS[8],
      });
    });
    await waitFor(() => expect(providerModelsRefresh).toHaveBeenCalledWith(8, PROVIDER_UUIDS[8]));

    await invalidateProviderModelCatalog(client, 7, PROVIDER_UUIDS[7]);
    const refreshedProviderB = catalog(8, "refreshed");
    pendingRefresh.resolve(refreshedProviderB);
    await act(async () => {
      await mutationPromise;
    });

    expect(client.getQueryState(providerAKey)?.isInvalidated).toBe(true);
    expect(client.getQueryData(providerBKey)).toEqual(refreshedProviderB);
  });

  it("drops a late mutation result after its provider identity is invalidated", async () => {
    const pendingRefresh = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsRefresh).mockReturnValueOnce(pendingRefresh.promise);
    const client = createTestQueryClient();
    const key = providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]);
    const postEditCatalog = { ...catalog(7, "post-edit"), stale: true };
    const wrapper = createQueryWrapper(client);
    const mutation = renderHook(() => useProviderModelsRefreshMutation(), { wrapper });

    let mutationPromise!: Promise<ProviderModelCatalog>;
    act(() => {
      mutationPromise = mutation.result.current.mutateAsync({
        providerId: 7,
        providerUuid: PROVIDER_UUIDS[7],
      });
    });
    await waitFor(() => expect(providerModelsRefresh).toHaveBeenCalledWith(7, PROVIDER_UUIDS[7]));

    await invalidateProviderModelCatalog(client, 7, PROVIDER_UUIDS[7]);
    client.setQueryData(key, postEditCatalog);
    pendingRefresh.resolve(catalog(7, "pre-edit"));
    await act(async () => {
      await mutationPromise;
    });

    expect(client.getQueryData(key)).toEqual(postEditCatalog);
  });

  it("can invalidate a catalog without dropping a legitimate in-flight refresh", async () => {
    const pendingRefresh = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsRefresh).mockReturnValueOnce(pendingRefresh.promise);
    const client = createTestQueryClient();
    const key = providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]);
    const wrapper = createQueryWrapper(client);
    const mutation = renderHook(() => useProviderModelsRefreshMutation(), { wrapper });

    let mutationPromise!: Promise<ProviderModelCatalog>;
    act(() => {
      mutationPromise = mutation.result.current.mutateAsync({
        providerId: 7,
        providerUuid: PROVIDER_UUIDS[7],
      });
    });
    await waitFor(() => expect(providerModelsRefresh).toHaveBeenCalledWith(7, PROVIDER_UUIDS[7]));

    await invalidateProviderModelCatalog(client, 7, PROVIDER_UUIDS[7], {
      advanceGeneration: false,
    });
    const refreshed = catalog(7, "after-display-edit");
    pendingRefresh.resolve(refreshed);
    await act(async () => {
      await mutationPromise;
    });

    expect(client.getQueryData(key)).toEqual(refreshed);
  });

  it("keeps a late mutation for a deleted identity away from a reused provider ID", async () => {
    const replacementUuid = "77777777-7777-4777-8777-777777777777";
    const pendingRefresh = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsRefresh).mockReturnValueOnce(pendingRefresh.promise);
    const client = createTestQueryClient();
    const replacementCatalog = catalog(7, "replacement", replacementUuid);
    client.setQueryData(providerModelsKeys.catalog(7, replacementUuid), replacementCatalog);
    const wrapper = createQueryWrapper(client);
    const mutation = renderHook(() => useProviderModelsRefreshMutation(), { wrapper });

    let mutationPromise!: Promise<ProviderModelCatalog>;
    act(() => {
      mutationPromise = mutation.result.current.mutateAsync({
        providerId: 7,
        providerUuid: PROVIDER_UUIDS[7],
      });
    });
    await waitFor(() => expect(providerModelsRefresh).toHaveBeenCalledWith(7, PROVIDER_UUIDS[7]));
    pendingRefresh.resolve(catalog(7, "old-identity"));
    await act(async () => {
      await mutationPromise;
    });

    expect(client.getQueryData(providerModelsKeys.catalog(7, replacementUuid))).toEqual(
      replacementCatalog
    );
  });

  it("drops a late mutation result after a destructive cache epoch change", async () => {
    const pendingRefresh = deferred<ProviderModelCatalog>();
    vi.mocked(providerModelsRefresh).mockReturnValueOnce(pendingRefresh.promise);
    const client = createTestQueryClient();
    const importedCatalog = { ...catalog(7, "imported"), stale: true };
    const key = providerModelsKeys.catalog(7, PROVIDER_UUIDS[7]);
    const wrapper = createQueryWrapper(client);
    const mutation = renderHook(() => useProviderModelsRefreshMutation(), { wrapper });

    let mutationPromise!: Promise<ProviderModelCatalog>;
    act(() => {
      mutationPromise = mutation.result.current.mutateAsync({
        providerId: 7,
        providerUuid: PROVIDER_UUIDS[7],
      });
    });
    await waitFor(() => expect(providerModelsRefresh).toHaveBeenCalledWith(7, PROVIDER_UUIDS[7]));
    advanceProviderModelsGlobalGeneration(client);
    client.setQueryData(key, importedCatalog);
    pendingRefresh.resolve(catalog(7, "pre-import"));
    await act(async () => {
      await mutationPromise;
    });

    expect(client.getQueryData(key)).toEqual(importedCatalog);
  });

});
