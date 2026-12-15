// Shared chart theme and configuration for Recharts
// Provides consistent colors, gradients, and styling across all charts

import { BRAND, STATUS, CHART_PALETTE } from "../../constants/colors";

/**
 * Primary color palette for charts
 * Derived from shared brand/status constants in constants/colors.ts
 */
export const CHART_COLORS = {
  primary: BRAND.accent,
  secondary: BRAND.accentSecondary,
  success: STATUS.success,
  warning: STATUS.warning,
  danger: STATUS.danger,
  info: STATUS.info,
  purple: "#9333EA",
  emerald: "#059669",
  orange: "#EA580C",
  red: "#B91C1C",
} as const;

/**
 * Color palette for multi-series charts
 */
const MULTI_SERIES_PALETTE: readonly string[] = CHART_PALETTE;

/**
 * Pick a color from palette by index, with HSL fallback for large series
 */
export function pickPaletteColor(index: number): string {
  if (index < MULTI_SERIES_PALETTE.length) {
    return MULTI_SERIES_PALETTE[index] ?? CHART_COLORS.primary;
  }

  // HSL fallback for series beyond palette
  const hue = (index * 137.508) % 360;
  return `hsl(${hue} 70% 45%)`;
}

/**
 * Axis styling (dark-mode aware)
 */
export function getAxisStyle(isDark: boolean) {
  return {
    fontSize: 10,
    fontWeight: 500,
    fill: isDark ? "#8F98A8" : "#606878",
    color: isDark ? "#8F98A8" : "#606878",
  };
}

/**
 * Grid line styling (dark-mode aware)
 */
export function getGridLineStyle(isDark: boolean) {
  return {
    stroke: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(17, 19, 24, 0.06)",
    strokeDasharray: "3 3",
  };
}

/**
 * Tooltip styling (dark-mode aware)
 */
export function getTooltipStyle(isDark: boolean) {
  return {
    backgroundColor: isDark ? "hsl(var(--popover))" : "hsl(var(--surface-panel))",
    border: isDark ? "1px solid rgba(255, 255, 255, 0.1)" : "1px solid rgba(17, 19, 24, 0.1)",
    borderRadius: "6px",
    boxShadow: isDark
      ? "0 16px 38px -8px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.06)"
      : "0 12px 32px -6px rgba(17, 19, 24, 0.14), 0 2px 6px rgba(17, 19, 24, 0.06)",
    padding: "10px 12px",
    color: "hsl(var(--foreground))",
  };
}

/**
 * Legend styling (dark-mode aware)
 */
export function getLegendStyle(isDark: boolean) {
  return {
    fontSize: 11,
    fontWeight: 500,
    color: isDark ? "#AEB5C2" : "#4D5564",
  };
}

/**
 * Axis line stroke color (dark-mode aware)
 */
export function getAxisLineStroke(isDark: boolean) {
  return isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(17, 19, 24, 0.1)";
}

/**
 * Cursor stroke color for tooltips (dark-mode aware)
 */
export function getCursorStroke(isDark: boolean) {
  return `hsl(var(--primary) / ${isDark ? 0.25 : 0.15})`;
}

/**
 * Gradient configuration for area charts
 */
export const createAreaGradient = (color: string, id: string) => ({
  id,
  x1: "0",
  y1: "0",
  x2: "0",
  y2: "1",
  gradientUnits: "userSpaceOnUse" as const,
  stops: [
    { offset: "0%", stopColor: color, stopOpacity: 0.2 },
    { offset: "100%", stopColor: color, stopOpacity: 0.0 },
  ],
});

/**
 * Animation configuration
 */
export const CHART_ANIMATION = {
  animationDuration: 300,
  animationEasing: "ease-in-out" as const,
} as const;

/**
 * Threshold zone colors
 */
export const THRESHOLD_COLORS = {
  warning: "rgba(230, 110, 124, 0.08)",
  warningLine: "rgba(230, 110, 124, 0.70)",
} as const;
