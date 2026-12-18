import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  proxyConfigGet,
  proxyPresetDelete,
  proxyPresetDuplicate,
  proxyPresetUpsert,
  proxyRoutingDefaultsSet,
  type ProxyConfigView,
  type ProxyPresetUpsertInput,
  type ProxyRoutingDefaultsInput,
} from "../services/gateway/proxyPresets";
import { proxyPresetsKeys } from "./keys";

export function useProxyConfigQuery(options?: { enabled?: boolean }) {
  return useQuery<ProxyConfigView | null>({
    queryKey: proxyPresetsKeys.config(),
    queryFn: () => proxyConfigGet(),
    enabled: options?.enabled ?? true,
  });
}

export function useProxyPresetUpsertMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: ProxyPresetUpsertInput) => proxyPresetUpsert(input),
    onSuccess: (next) => {
      if (next) {
        queryClient.setQueryData(proxyPresetsKeys.config(), next);
      }
      void queryClient.invalidateQueries({ queryKey: proxyPresetsKeys.all });
    },
  });
}

export function useProxyPresetDuplicateMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (presetUuid: string) => proxyPresetDuplicate(presetUuid),
    onSuccess: (next) => {
      if (next) {
        queryClient.setQueryData(proxyPresetsKeys.config(), next);
      }
      void queryClient.invalidateQueries({ queryKey: proxyPresetsKeys.all });
    },
  });
}

export function useProxyPresetDeleteMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (presetUuid: string) => proxyPresetDelete(presetUuid),
    onSuccess: (result) => {
      if (result?.deleted && result.config) {
        queryClient.setQueryData(proxyPresetsKeys.config(), result.config);
      }
      void queryClient.invalidateQueries({ queryKey: proxyPresetsKeys.all });
    },
  });
}

export function useProxyRoutingDefaultsSetMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: ProxyRoutingDefaultsInput) => proxyRoutingDefaultsSet(input),
    onSuccess: (next) => {
      if (next) {
        queryClient.setQueryData(proxyPresetsKeys.config(), next);
      }
      void queryClient.invalidateQueries({ queryKey: proxyPresetsKeys.all });
    },
  });
}
