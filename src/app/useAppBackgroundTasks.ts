import { useEffect, useRef } from "react";
import { useDocumentVisibility } from "../hooks/useDocumentVisibility";
import { queryClient } from "../query/queryClient";
import { cliProxyKeys } from "../query/keys";
import { cliProxyStatusAll } from "../services/cli/cliProxy";
import {
  type BackgroundTaskDefinition,
  registerBackgroundTask,
  runBackgroundTask,
  setBackgroundTaskSchedulerForeground,
  startBackgroundTaskScheduler,
} from "../services/backgroundTasks";
import { UPDATE_CHECK_INTERVAL_MS, updateCheckNow } from "../hooks/useUpdateMeta";
import {
  appBackgroundTaskIds,
  backgroundTaskVisibilityTriggers,
} from "../constants/backgroundTaskContracts";

function buildCliProxyConsistencyTask(): BackgroundTaskDefinition {
  return {
    taskId: appBackgroundTaskIds.cliProxyConsistency,
    intervalMs: 15_000,
    runOnAppStart: true,
    foregroundOnly: true,
    visibilityTriggers: [backgroundTaskVisibilityTriggers.homeOverviewVisible],
    run: async () => {
      await queryClient.fetchQuery({
        queryKey: cliProxyKeys.statusAll(),
        queryFn: () => cliProxyStatusAll(),
        staleTime: 0,
      });
    },
  };
}

function buildAppUpdateCheckTask(): BackgroundTaskDefinition {
  return {
    taskId: appBackgroundTaskIds.appUpdateCheck,
    intervalMs: UPDATE_CHECK_INTERVAL_MS,
    runOnAppStart: true,
    foregroundOnly: true,
    visibilityTriggers: [],
    run: async (context) => {
      const manual = context.trigger === "manual";
      if (!manual && document.visibilityState !== "visible") return;
      await updateCheckNow({ silent: !manual, openDialogIfUpdate: manual, automatic: !manual });
    },
  };
}

export function useAppBackgroundTasks() {
  const documentVisible = useDocumentVisibility();
  const wasVisible = useRef(documentVisible);

  useEffect(() => {
    const unregisterCliProxyTask = registerBackgroundTask(buildCliProxyConsistencyTask());
    const unregisterUpdateTask = registerBackgroundTask(buildAppUpdateCheckTask());

    startBackgroundTaskScheduler();

    return () => {
      unregisterCliProxyTask();
      unregisterUpdateTask();
    };
  }, []);

  useEffect(() => {
    setBackgroundTaskSchedulerForeground(documentVisible);
    if (documentVisible && !wasVisible.current) {
      void runBackgroundTask(appBackgroundTaskIds.appUpdateCheck, { trigger: "visibility" });
    }
    wasVisible.current = documentVisible;
    if (!documentVisible) return;
    const onOnline = () => {
      void runBackgroundTask(appBackgroundTaskIds.appUpdateCheck, { trigger: "visibility" });
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [documentVisible]);
}
