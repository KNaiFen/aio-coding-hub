import { QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IQ_TEST_CAPTURE_REQUEST_EVENT, IQ_TEST_UPDATED_EVENT } from "../../../constants/iqTest";
import { iqTestKeys } from "../../../query/keys";
import type { IqVisualCaptureRequestEvent } from "../../../services/providers/iqTest";
import { emitTauriEvent, tauriInvoke } from "../../../test/mocks/tauri";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { setTauriRuntime } from "../../../test/utils/tauriRuntime";
import { IqVisualCaptureHost } from "../IqVisualCaptureHost";

const job: IqVisualCaptureRequestEvent = {
  jobId: "job-1",
  renderUrl: "http://127.0.0.1:3456/render/preview-token",
  captureToken: "capture-token",
  maxFrames: 2,
  frameIntervalMs: 700,
};
const base64 = "iVBORw0KGgo=";
const capture = {
  type: "aio-iq-capture",
  token: job.captureToken,
  ok: true,
  frames: [{ mimeType: "image/png", dataBase64: base64 }],
  reason: null,
  runtimeErrors: [],
};

function mountHost() {
  setTauriRuntime();
  const client = createTestQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <IqVisualCaptureHost />
    </QueryClientProvider>
  );
  return { ...view, client };
}

describe("IqVisualCaptureHost", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("serializes sandboxed frames and only accepts the current frame and token", async () => {
    const { container } = mountHost();
    const secondJob = { ...job, jobId: "job-2", captureToken: "second-token" };
    tauriInvoke.mockResolvedValueOnce(true).mockResolvedValueOnce(true);

    act(() => {
      emitTauriEvent(IQ_TEST_CAPTURE_REQUEST_EVENT, job);
      emitTauriEvent(IQ_TEST_CAPTURE_REQUEST_EVENT, secondJob);
    });
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    const frame = container.querySelector("iframe")!;
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    expect(frame).not.toHaveStyle({ display: "none" });
    expect(frame).toHaveStyle({
      left: "0px",
      top: "0px",
      width: "800px",
      height: "500px",
      zIndex: "-1",
    });

    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: window, data: capture }));
      window.dispatchEvent(new MessageEvent("message", {
        source: frame.contentWindow,
        data: { ...capture, token: "wrong-token" },
      }));
    });
    expect(tauriInvoke).not.toHaveBeenCalled();
    expect(frame).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        source: frame.contentWindow,
        origin: "null",
        data: capture,
      }));
    });
    expect(tauriInvoke).toHaveBeenNthCalledWith(1, "iq_test_capture_submit", {
      jobId: job.jobId,
      result: {
        ok: true,
        frames: [{ mimeType: "image/png", base64 }],
        contactSheet: null,
        avgMotionPercent: null,
        reason: null,
        runtimeErrors: [],
      },
    });
    expect(frame).not.toBeInTheDocument();
    expect(container.querySelectorAll("iframe")).toHaveLength(1);

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        source: container.querySelector("iframe")!.contentWindow,
        data: { ...capture, token: secondJob.captureToken },
      }));
    });
    expect(tauriInvoke).toHaveBeenNthCalledWith(2, "iq_test_capture_submit", {
      jobId: secondJob.jobId,
      result: {
        ok: true,
        frames: [{ mimeType: "image/png", base64 }],
        contactSheet: null,
        avgMotionPercent: null,
        reason: null,
        runtimeErrors: [],
      },
    });
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("reports timeout at eleven seconds and removes the frame", async () => {
    vi.useFakeTimers();
    const { container } = mountHost();
    tauriInvoke.mockResolvedValueOnce(true);
    act(() => emitTauriEvent(IQ_TEST_CAPTURE_REQUEST_EVENT, job));
    act(() => { vi.advanceTimersByTime(10_999); });
    expect(container.querySelector("iframe")).not.toBeNull();
    expect(tauriInvoke).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(container.querySelector("iframe")).toBeNull();
    expect(tauriInvoke).toHaveBeenCalledWith("iq_test_capture_submit", {
      jobId: job.jobId,
      result: { ok: false, frames: [], reason: "视觉截帧超时", runtimeErrors: [] },
    });
  });

  it("reports an invalid URL without mounting an iframe", async () => {
    const { container } = mountHost();
    tauriInvoke.mockResolvedValueOnce(true);
    await act(async () => {
      emitTauriEvent(IQ_TEST_CAPTURE_REQUEST_EVENT, { ...job, renderUrl: "https://example.test" });
    });
    expect(container.querySelector("iframe")).toBeNull();
    expect(tauriInvoke).toHaveBeenCalledWith("iq_test_capture_submit", {
      jobId: job.jobId,
      result: { ok: false, frames: [], reason: "截帧预览地址无效", runtimeErrors: [] },
    });
  });

  it("invalidates only the affected provider data when the desktop publishes an update", () => {
    const { client } = mountHost();
    const affected = [
      iqTestKeys.timelines([2, 1], 6, 36),
      iqTestKeys.runs(1, 50, "fail"),
      iqTestKeys.artifacts(1, 50),
      iqTestKeys.providerConfig(1),
    ];
    const unaffected = [
      iqTestKeys.timelines([2], 6, 36),
      iqTestKeys.runs(2, 50, "fail"),
      iqTestKeys.artifacts(2, 50),
      iqTestKeys.providerConfig(2),
    ];
    for (const key of [...affected, ...unaffected]) client.setQueryData(key, []);

    emitTauriEvent(IQ_TEST_UPDATED_EVENT, {
      providerId: 1, runId: 3, overallVerdict: "fail", isQuarantined: true,
    });

    for (const key of affected) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of unaffected) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    client.clear();
  });
});
