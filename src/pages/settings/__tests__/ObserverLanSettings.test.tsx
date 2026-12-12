import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { observerLanConfigure, observerLanStatus, type ObserverLanStatus } from "../../../services/observer";
import { createDeferred } from "../../../test/utils/deferred";
import { ObserverLanSettings } from "../ObserverLanSettings";

vi.mock("../../../services/observer", () => ({
  observerLanConfigure: vi.fn(),
  observerLanStatus: vi.fn(),
  observerLanToken: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
});

it("polls only when visible, serializes reads, and ignores a stale response after saving", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const initial = { enabled: true, running: true, port: 13799, addresses: ["192.0.2.1"], error: null };
  const slow = createDeferred<ObserverLanStatus>();
  vi.mocked(observerLanStatus).mockResolvedValueOnce(initial).mockReturnValueOnce(slow.promise);
  vi.mocked(observerLanConfigure).mockResolvedValue({ ...initial, port: 13800 });
  render(<ObserverLanSettings />);

  const setVisibility = (value: DocumentVisibilityState) => {
    visibility.mockReturnValue(value);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  };
  await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
  expect(observerLanStatus).not.toHaveBeenCalled();

  setVisibility("visible");
  await act(async () => {});
  expect(observerLanStatus).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
  expect(observerLanStatus).toHaveBeenCalledTimes(2);

  fireEvent.change(screen.getByRole("spinbutton", { name: "观察端口" }), { target: { value: "13800" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "保存" })); });
  expect(observerLanConfigure).toHaveBeenCalledWith(true, 13800);
  expect(screen.getByText("192.0.2.1:13800")).toBeInTheDocument();

  await act(async () => {
    slow.resolve(initial);
  });
  expect(screen.getByText("192.0.2.1:13800")).toBeInTheDocument();
  setVisibility("hidden");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6_000);
  });
  expect(observerLanStatus).toHaveBeenCalledTimes(2);
});
