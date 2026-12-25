import { describe, expect, it } from "vitest";
import {
  COMPACT_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
  formatRequestLogGridTemplate,
  getDefaultRequestLogColumnWidths,
  REQUEST_LOG_COLUMN_BOUNDS,
  resizeRequestLogColumns,
  resolveEffectiveRequestLogColumnWidths,
  sanitizeRequestLogColumnWidths,
  WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
} from "../requestLogColumnWidths";

describe("components/home/requestLogColumnWidths", () => {
  it("returns wide and compact defaults around the 1080px container breakpoint", () => {
    expect(getDefaultRequestLogColumnWidths(0)).toEqual(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS);
    expect(getDefaultRequestLogColumnWidths(1280)).toEqual(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS);
    expect(getDefaultRequestLogColumnWidths(1080)).toEqual(
      COMPACT_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS
    );
  });

  it("resizes status and provider columns directly against the flexible model column", () => {
    const widerStatus = resizeRequestLogColumns(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS, 0, 24, 1400);
    expect(widerStatus.status).toBe(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS.status + 24);
    expect(widerStatus.provider).toBe(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS.provider);

    const narrowerStatus = resizeRequestLogColumns(
      WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
      0,
      -500,
      1400
    );
    expect(narrowerStatus.status).toBe(REQUEST_LOG_COLUMN_BOUNDS.status.min);

    // Dragging divider 1 (model | provider) left widens provider; dragging right narrows provider.
    const widerProvider = resizeRequestLogColumns(
      WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
      1,
      -60,
      1400
    );
    expect(widerProvider.provider).toBe(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS.provider + 60);

    const narrowerProvider = resizeRequestLogColumns(
      WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
      1,
      30,
      1400
    );
    expect(narrowerProvider.provider).toBe(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS.provider - 30);
  });

  it("tracks right-side adjacent dividers 1:1 with cascading shrink and model slack borrowing", () => {
    // Dragging divider 2 (provider | tokens) right by +30 widens provider by 30 via tokens + cache.
    const draggedRight = resizeRequestLogColumns(
      WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
      2,
      30,
      1400
    );
    expect(draggedRight.provider).toBe(148 + 30);
    expect(draggedRight.tokens).toBe(REQUEST_LOG_COLUMN_BOUNDS.tokens.min);
    expect(draggedRight.cache).toBe(98 - (30 - (78 - REQUEST_LOG_COLUMN_BOUNDS.tokens.min)));

    // Dragging divider 6 (cost | time) left by -40 shrinks cost to min then borrows from model slack.
    const draggedLeft = resizeRequestLogColumns(
      WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
      6,
      -40,
      1400
    );
    expect(draggedLeft.cost).toBe(REQUEST_LOG_COLUMN_BOUNDS.cost.min);
    expect(draggedLeft.time).toBe(44 + 40);
  });

  it("preserves at least 140px for the model column when resizing or narrowing containers", () => {
    // At 980px container width (compact overhead = 144px), max fixed sum = 980 - 144 - 140 = 696px.
    const widened = resizeRequestLogColumns(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS, 1, -300, 980);
    const fixedSum =
      widened.status +
      widened.provider +
      widened.tokens +
      widened.cache +
      widened.timing +
      widened.cost +
      widened.time;
    expect(fixedSum).toBeLessThanOrEqual(980 - 144 - 140);

    const oversized = {
      status: 180,
      provider: 360,
      tokens: 140,
      cache: 160,
      timing: 140,
      cost: 140,
      time: 90,
    };
    const compressed = resolveEffectiveRequestLogColumnWidths(oversized, 980);
    expect(compressed).not.toBeNull();
    const compressedSum =
      compressed!.status +
      compressed!.provider +
      compressed!.tokens +
      compressed!.cache +
      compressed!.timing +
      compressed!.cost +
      compressed!.time;
    expect(compressedSum).toBeLessThanOrEqual(980 - 144 - 140);
    expect(resolveEffectiveRequestLogColumnWidths(null, 980)).toBeNull();
  });

  it("sanitizes invalid persisted payloads and formats CSS grid templates", () => {
    expect(sanitizeRequestLogColumnWidths(null)).toBeNull();
    expect(sanitizeRequestLogColumnWidths([])).toBeNull();
    expect(sanitizeRequestLogColumnWidths({ status: "bad" })).toBeNull();

    const sanitized = sanitizeRequestLogColumnWidths({
      status: 999,
      provider: 10,
      time: 62.6,
    });
    expect(sanitized).toEqual({
      ...WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS,
      status: REQUEST_LOG_COLUMN_BOUNDS.status.max,
      provider: REQUEST_LOG_COLUMN_BOUNDS.provider.min,
      time: 63,
    });

    expect(formatRequestLogGridTemplate(WIDE_DEFAULT_REQUEST_LOG_COLUMN_WIDTHS)).toBe(
      "96px minmax(0, 1fr) 148px 78px 98px 78px 86px 44px"
    );
  });
});
