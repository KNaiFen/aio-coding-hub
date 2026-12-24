import { useCallback, useEffect, useRef, useState } from "react";
import { useAsyncListener } from "../../hooks/useAsyncListener";
import { useIqTestEventsInvalidation } from "../../query/iqTest";
import {
  iqTestCaptureSubmit,
  listenIqVisualCaptureRequest,
  type IqVisualCaptureRequestEvent,
  type IqVisualCaptureResult,
} from "../../services/providers/iqTest";
import { isTrustedLoopbackPreviewUrl, parseIqCaptureMessage } from "../../utils/iqPreviewUrl";

const CAPTURE_TIMEOUT_MS = 11_000;
const CAPTURE_WIDTH = 800;
const CAPTURE_HEIGHT = 500;

function submitCapture(jobId: string, result: IqVisualCaptureResult) {
  // The IPC wrapper already logs the error; Rust can fall back on timeout.
  void iqTestCaptureSubmit(jobId, result).catch(() => {});
}

export function IqVisualCaptureHost() {
  useIqTestEventsInvalidation();

  const [jobs, setJobs] = useState<IqVisualCaptureRequestEvent[]>([]);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const activeJob = jobs[0];

  const subscribe = useCallback(
    () =>
      listenIqVisualCaptureRequest((job) => {
        if (!isTrustedLoopbackPreviewUrl(job.renderUrl)) {
          submitCapture(job.jobId, { ok: false, frames: [], reason: "截帧预览地址无效", runtimeErrors: [] });
          return;
        }
        setJobs((pending) => [...pending, job]);
      }),
    []
  );
  useAsyncListener(subscribe, "listenIqVisualCaptureRequest", "智商测试截帧监听初始化失败");

  useEffect(() => {
    if (!activeJob) return;

    let settled = false;
    const finish = (result: IqVisualCaptureResult) => {
      if (settled) return;
      settled = true;
      setJobs((pending) => pending.slice(1));
      submitCapture(activeJob.jobId, result);
    };

    const onMessage = (event: MessageEvent<unknown>) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      const result = parseIqCaptureMessage(event.data, activeJob.captureToken);
      if (result) finish(result);
    };
    window.addEventListener("message", onMessage);
    const timer = globalThis.setTimeout(
      () => finish({ ok: false, frames: [], reason: "视觉截帧超时", runtimeErrors: [] }),
      CAPTURE_TIMEOUT_MS
    );
    return () => {
      window.removeEventListener("message", onMessage);
      globalThis.clearTimeout(timer);
    };
  }, [activeJob]);

  if (!activeJob) return null;
  return (
    <iframe
      key={activeJob.jobId}
      ref={iframeRef}
      sandbox="allow-scripts"
      src={activeJob.renderUrl}
      aria-hidden="true"
      tabIndex={-1}
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        width: `${CAPTURE_WIDTH}px`,
        height: `${CAPTURE_HEIGHT}px`,
        opacity: 0.001,
        zIndex: -1,
        pointerEvents: "none",
        border: 0,
      }}
    />
  );
}
