import { describe, expect, it } from "vitest";
import {
  CHART_COLORS,
  createAreaGradient,
  getAxisLineStroke,
  getAxisStyle,
  getCursorStroke,
  getGridLineStyle,
  getLegendStyle,
  getTooltipStyle,
  pickPaletteColor,
} from "../chartTheme";

describe("components/charts/chartTheme", () => {
  it("picks palette color by index and falls back to hsl", () => {
    expect(pickPaletteColor(0)).toBe(CHART_COLORS.primary);
    expect(pickPaletteColor(999)).toMatch(/^hsl\(.+\)$/);
  });

  it("returns dark/light axis and grid styles", () => {
    expect(getAxisStyle(false)).toEqual(
      expect.objectContaining({ fill: "#64748B", color: "#64748B" })
    );
    expect(getAxisStyle(true)).toEqual(
      expect.objectContaining({ fill: "#8A909E", color: "#8A909E" })
    );

    expect(getGridLineStyle(false)).toEqual(
      expect.objectContaining({ stroke: "rgba(15, 23, 42, 0.06)" })
    );
    expect(getGridLineStyle(true)).toEqual(
      expect.objectContaining({ stroke: "rgba(255, 255, 255, 0.06)" })
    );
  });

  it("returns dark/light tooltip and legend styles", () => {
    const lightTooltip = getTooltipStyle(false);
    const darkTooltip = getTooltipStyle(true);

    expect(lightTooltip).toEqual(
      expect.objectContaining({
        backgroundColor: "hsl(var(--surface-panel))",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        color: "hsl(var(--foreground))",
      })
    );
    expect(darkTooltip).toEqual(
      expect.objectContaining({
        backgroundColor: "hsl(var(--surface-panel))",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        color: "hsl(var(--foreground))",
      })
    );

    expect(getLegendStyle(false)).toEqual(expect.objectContaining({ color: "#475569" }));
    expect(getLegendStyle(true)).toEqual(expect.objectContaining({ color: "#9CA3AF" }));
  });

  it("returns dark/light axis line and cursor colors", () => {
    expect(getAxisLineStroke(false)).toBe("rgba(15, 23, 42, 0.12)");
    expect(getAxisLineStroke(true)).toBe("rgba(255, 255, 255, 0.12)");

    expect(getCursorStroke(false)).toBe("hsl(var(--primary) / 0.15)");
    expect(getCursorStroke(true)).toBe("hsl(var(--primary) / 0.25)");
  });

  it("creates area gradients with expected shape", () => {
    expect(createAreaGradient("#0052FF", "g1")).toEqual({
      id: "g1",
      x1: "0",
      y1: "0",
      x2: "0",
      y2: "1",
      gradientUnits: "userSpaceOnUse",
      stops: [
        { offset: "0%", stopColor: "#0052FF", stopOpacity: 0.25 },
        { offset: "100%", stopColor: "#0052FF", stopOpacity: 0.0 },
      ],
    });
  });
});
