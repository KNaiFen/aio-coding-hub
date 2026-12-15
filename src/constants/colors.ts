// Canonical brand and status color hex values.
// These MUST stay in sync with the Tailwind `accent` / status tokens
// defined in tailwind.config.ts.

/** Brand colors */
export const BRAND = {
  accent: "#0066E6",
  accentSecondary: "#0EA5E9",
} as const;

/** Semantic status colors */
export const STATUS = {
  success: "#49B086",
  warning: "#E3A44B",
  danger: "#E66E7C",
  info: "#4E9AF8",
} as const;

/** Extended palette for multi-series charts */
export const CHART_PALETTE = [
  BRAND.accent,
  STATUS.success,
  STATUS.warning,
  STATUS.danger,
  "#8B5CF6",
  BRAND.accentSecondary,
  STATUS.info,
  "#059669",
  "#EA580C",
  "#B91C1C",
] as const;
