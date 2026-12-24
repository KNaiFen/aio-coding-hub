import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY,
  isInternalProbeSource,
  useShowInternalProbeLogs,
} from "../useShowInternalProbeLogs";

function ProbeToggleHarness({ label }: { label: string }) {
  const [show, setShow] = useShowInternalProbeLogs();
  return (
    <div>
      <span data-testid={`value-${label}`}>{String(show)}</span>
      <button type="button" onClick={() => setShow(!show)}>
        toggle-{label}
      </button>
    </div>
  );
}

describe("hooks/useShowInternalProbeLogs", () => {
  beforeEach(() => {
    window.localStorage.removeItem(SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY);
  });

  afterEach(() => {
    window.localStorage.removeItem(SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY);
  });

  it("defaults to true and persists updates to localStorage", () => {
    render(<ProbeToggleHarness label="single" />);

    expect(screen.getByTestId("value-single")).toHaveTextContent("true");
    expect(window.localStorage.getItem(SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY)).toBeNull();

    act(() => {
      screen.getByRole("button", { name: "toggle-single" }).click();
    });

    expect(screen.getByTestId("value-single")).toHaveTextContent("false");
    expect(window.localStorage.getItem(SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY)).toBe("false");
  });

  it("restores stored false value on mount", () => {
    window.localStorage.setItem(SHOW_INTERNAL_PROBE_LOGS_STORAGE_KEY, "false");
    render(<ProbeToggleHarness label="restored" />);

    expect(screen.getByTestId("value-restored")).toHaveTextContent("false");
  });

  it("synchronizes toggle state across mounted consumers in the same window", () => {
    render(
      <>
        <ProbeToggleHarness label="home" />
        <ProbeToggleHarness label="logs" />
      </>
    );

    expect(screen.getByTestId("value-home")).toHaveTextContent("true");
    expect(screen.getByTestId("value-logs")).toHaveTextContent("true");

    act(() => {
      screen.getByRole("button", { name: "toggle-home" }).click();
    });

    expect(screen.getByTestId("value-home")).toHaveTextContent("false");
    expect(screen.getByTestId("value-logs")).toHaveTextContent("false");

    act(() => {
      screen.getByRole("button", { name: "toggle-logs" }).click();
    });

    expect(screen.getByTestId("value-home")).toHaveTextContent("true");
    expect(screen.getByTestId("value-logs")).toHaveTextContent("true");
  });

  it("detects non-empty internal source markers accurately", () => {
    expect(isInternalProbeSource(null)).toBe(false);
    expect(isInternalProbeSource(undefined)).toBe(false);
    expect(isInternalProbeSource("   ")).toBe(false);
    expect(isInternalProbeSource("availability_probe")).toBe(true);
    expect(isInternalProbeSource("iq_test")).toBe(true);
  });
});
