import { useEffect, useRef } from "react";
import { useDocumentVisibility } from "../hooks/useDocumentVisibility";
import {
  type BackgroundTaskDefinition,
  registerBackgroundTask,
  runBackgroundTask,
  setBackgroundTaskSchedulerForeground,
  startBackgroundTaskScheduler,
} from "../services/backgroundTasks";
import { UPDATE_CHECK_INTERVAL_MS, updateCheckNow } from "../hooks/useUpdateMeta";
import { appBackgroundTaskIds } from "../constants/backgroundTaskContracts";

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
    const unregisterUpdateTask = registerBackgroundTask(buildAppUpdateCheckTask());

    startBackgroundTaskScheduler();
    return unregisterUpdateTask;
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
