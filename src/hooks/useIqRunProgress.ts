import { useCallback, useEffect, useRef, useState } from "react";
import {
  listenIqRunProgress,
  type IqRunProgressEvent,
  type IqTriggerSource,
} from "../services/providers/iqTest";

export type IqRunProgressState = {
  event: IqRunProgressEvent;
  isRunning: boolean;
  hasError: boolean;
  elapsedMs: number;
};

type UseIqRunProgressOptions = {
  providerId: number;
  kinds?: readonly string[];
  triggerSources?: readonly IqTriggerSource[];
  enabled?: boolean;
};

type StartOptimisticOptions = {
  kind: string;
  stepLabel: string;
  stepTotal?: number;
};

const STOPWATCH_INTERVAL_MS = 100;

export function useIqRunProgress({
  providerId,
  kinds,
  triggerSources,
  enabled = true,
}: UseIqRunProgressOptions) {
  const [state, setState] = useState<IqRunProgressState | null>(null);
  const runEpochRef = useRef(0);
  const kindsRef = useRef<readonly string[] | undefined>(kinds);
  kindsRef.current = kinds;
  const triggerSourcesRef = useRef<readonly IqTriggerSource[] | undefined>(triggerSources);
  triggerSourcesRef.current = triggerSources;

  useEffect(() => {
    runEpochRef.current += 1;
    setState(null);
  }, [providerId]);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let dispose: (() => void) | undefined;

    void Promise.resolve(
      listenIqRunProgress((payload) => {
        if (cancelled) return;
        if (payload.providerId !== providerId) return;
        const allowedKinds = kindsRef.current;
        if (allowedKinds && allowedKinds.length > 0 && !allowedKinds.includes(payload.kind)) {
          return;
        }
        const allowedSources = triggerSourcesRef.current;
        if (allowedSources !== undefined) {
          if (payload.triggerSource == null || !allowedSources.includes(payload.triggerSource)) return;
        } else if (payload.triggerSource != null && payload.triggerSource !== "manual") {
          return;
        }
        const now = Date.now();
        setState((prev) => {
          const startedAtMs =
            Number.isFinite(payload.startedAtMs) && payload.startedAtMs > 0
              ? payload.startedAtMs
              : (prev?.event.startedAtMs ?? now);
          const nextEvent: IqRunProgressEvent = {
            ...payload,
            startedAtMs,
          };
          return {
            event: nextEvent,
            isRunning: !payload.done,
            hasError: payload.phase === "error",
            elapsedMs: Math.max(0, now - startedAtMs),
          };
        });
      })
    )
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
          return;
        }
        dispose = unlisten;
      })
      .catch(() => {
        // Ignore listener setup errors outside desktop runtime.
      });

    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [enabled, providerId]);

  const isRunning = state?.isRunning ?? false;
  const startedAtMs = state?.event.startedAtMs ?? 0;

  useEffect(() => {
    if (!isRunning || startedAtMs <= 0) return;

    const timer = window.setInterval(() => {
      setState((prev) => {
        if (!prev || !prev.isRunning) return prev;
        return {
          ...prev,
          elapsedMs: Math.max(0, Date.now() - prev.event.startedAtMs),
        };
      });
    }, STOPWATCH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [isRunning, startedAtMs]);

  const startOptimistic = useCallback(
    ({ kind, stepLabel, stepTotal = 1 }: StartOptimisticOptions): number => {
      const epoch = runEpochRef.current + 1;
      runEpochRef.current = epoch;
      const now = Date.now();
      setState({
        event: {
          providerId,
          kind,
          phase: "preparing",
          stepIndex: 0,
          stepTotal,
          stepLabel,
          startedAtMs: now,
          activeTraceId: null,
          completedTokens: 0,
          done: false,
        },
        isRunning: true,
        hasError: false,
        elapsedMs: 0,
      });
      return epoch;
    },
    [providerId]
  );

  const finishRun = useCallback((ok: boolean, epoch?: number) => {
    if (epoch != null && epoch !== runEpochRef.current) return;
    const now = Date.now();
    setState((prev) => {
      if (!prev) return prev;
      if (!prev.isRunning) return prev;
      return {
        event: {
          ...prev.event,
          phase: ok ? "done" : "error",
          activeTraceId: null,
          done: true,
        },
        isRunning: false,
        hasError: !ok,
        elapsedMs: Math.max(0, now - prev.event.startedAtMs),
      };
    });
  }, []);

  const reset = useCallback(() => {
    runEpochRef.current += 1;
    setState(null);
  }, []);

  return {
    state,
    startOptimistic,
    finishRun,
    reset,
  };
}
