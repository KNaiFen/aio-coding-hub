import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import {
  configExport,
  configImport,
  normalizeConfigMigrateFilePath,
} from "../services/app/configMigrate";
import {
  gatewayKeys,
  providerModelsKeys,
  providersKeys,
  proxyPresetsKeys,
  settingsKeys,
  sortModesKeys,
} from "./keys";
import { advanceProviderModelsGlobalGeneration } from "./providerModels";

export function useConfigExportMutation() {
  const [isPending, setIsPending] = useState(false);
  const mutateAsync = useCallback(async (input: { filePath: string }) => {
    setIsPending(true);
    try {
      return await configExport(normalizeConfigMigrateFilePath(input.filePath));
    } finally {
      setIsPending(false);
    }
  }, []);

  return useMemo(() => ({ isPending, mutateAsync }), [isPending, mutateAsync]);
}

export function useConfigImportMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { filePath: string }) =>
      configImport(normalizeConfigMigrateFilePath(input.filePath)),
    onMutate: async () => {
      advanceProviderModelsGlobalGeneration(queryClient);
      await queryClient.cancelQueries({ queryKey: providerModelsKeys.all });
    },
    onSuccess: async (result) => {
      if (!result) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: settingsKeys.all }),
        queryClient.invalidateQueries({ queryKey: gatewayKeys.all }),
        queryClient.invalidateQueries({ queryKey: proxyPresetsKeys.all }),
        queryClient.invalidateQueries({ queryKey: providersKeys.all }),
        queryClient.invalidateQueries({ queryKey: providerModelsKeys.all }),
        queryClient.invalidateQueries({ queryKey: sortModesKeys.all }),
      ]);
    },
  });
}
