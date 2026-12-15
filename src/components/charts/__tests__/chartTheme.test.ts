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
      expect.objectContaining({ fill: "#606878", color: "#606878" })
    );
    expect(getAxisStyle(true)).toEqual(
      expect.objectContaining({ fill: "#8F98A8", color: "#8F98A8" })
    );

    expect(getGridLineStyle(false)).toEqual(
      expect.objectContaining({ stroke: "rgba(17, 19, 24, 0.06)" })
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
        border: "1px solid rgba(17, 19, 24, 0.1)",
        color: "hsl(var(--foreground))",
      })
    );
    expect(darkTooltip).toEqual(
      expect.objectContaining({
        backgroundColor: "hsl(var(--popover))",
        border: "1px solid rgba(255, 255, 255, 0.1)",
        color: "hsl(var(--foreground))",
      })
    );

    expect(getLegendStyle(false)).toEqual(expect.objectContaining({ color: "#4D5564" }));
    expect(getLegendStyle(true)).toEqual(expect.objectContaining({ color: "#AEB5C2" }));
  });

  it("returns dark/light axis line and cursor colors", () => {
    expect(getAxisLineStroke(false)).toBe("rgba(17, 19, 24, 0.1)");
    expect(getAxisLineStroke(true)).toBe("rgba(255, 255, 255, 0.1)");

    expect(getCursorStroke(false)).toBe("hsl(var(--primary) / 0.15)");
    expect(getCursorStroke(true)).toBe("hsl(var(--primary) / 0.25)");
  });

  it("creates area gradients with expected shape", () => {
    expect(createAreaGradient("#0066E6", "g1")).toEqual({
      id: "g1",
      x1: "0",
      y1: "0",
      x2: "0",
      y2: "1",
      gradientUnits: "userSpaceOnUse",
      stops: [
        { offset: "0%", stopColor: "#0066E6", stopOpacity: 0.2 },
        { offset: "100%", stopColor: "#0066E6", stopOpacity: 0.0 },
      ],
    });
  });
});
