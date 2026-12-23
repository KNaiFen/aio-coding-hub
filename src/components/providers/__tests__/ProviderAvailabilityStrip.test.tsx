import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  IqBucketState,
  ProviderAvailabilityState,
  ProviderAvailabilityTimeline,
  ProviderIqTimeline,
} from "../../../generated/bindings";
import {
  normalizeProviderAvailabilityTimeline,
  normalizeProviderIqTimeline,
  ProviderAvailabilityStrip,
} from "../ProviderAvailabilityStrip";

const START_AT_MS = Date.UTC(2026, 7, 2, 8, 0, 0);
const BUCKET_DURATION_MS = 10 * 60_000;
type RuntimeAvailabilityState = ProviderAvailabilityState | "degraded";

function makeTimeline(
  states: RuntimeAvailabilityState[] = ["healthy", "degraded", "unhealthy", "no_data"]
): ProviderAvailabilityTimeline {
  return {
    provider_id: 7,
    hours: 6,
    bucket_count: 36,
    bucket_minutes: 10,
    success_count: 3,
    failure_count: 2,
    buckets: Array.from({ length: 36 }, (_, index) => {
      const state = states[index] ?? "no_data";
      return {
        start_at_ms: START_AT_MS + index * BUCKET_DURATION_MS,
        end_at_ms: START_AT_MS + (index + 1) * BUCKET_DURATION_MS,
        success_count: state === "healthy" ? 3 : state === "degraded" ? 1 : 0,
        failure_count: state === "unhealthy" ? 2 : 0,
        state: state as ProviderAvailabilityState,
      };
    }),
  };
}

function makeIqTimeline(overrides?: {
  activeIntervalMinutes?: number;
  isQuarantined?: boolean;
  states?: Array<{
    effectiveVerdict: IqBucketState;
    isCarryForward?: boolean;
    latestRunId?: number | null;
    latestScore?: number | null;
    latestSummary?: string | null;
    hasVisualArtifact?: boolean;
  }>;
}): ProviderIqTimeline {
  return {
    providerId: 7,
    hours: 6,
    bucketCount: 36,
    bucketMinutes: 10,
    activeIntervalMinutes: overrides?.activeIntervalMinutes ?? 60,
    isQuarantined: overrides?.isQuarantined ?? false,
    quarantineExpiresAtUnix: null,
    buckets: Array.from({ length: 36 }, (_, index) => {
      const spec = overrides?.states?.[index];
      const verdict = spec?.effectiveVerdict ?? "no_data";
      return {
        startAtMs: START_AT_MS + index * BUCKET_DURATION_MS,
        endAtMs: START_AT_MS + (index + 1) * BUCKET_DURATION_MS,
        sampleVerdict:
          verdict === "no_data" || spec?.isCarryForward ? null : verdict,
        effectiveVerdict: verdict,
        isCarryForward: spec?.isCarryForward ?? false,
        latestRunId: spec?.latestRunId ?? null,
        latestScore: spec?.latestScore ?? null,
        latestSummary: spec?.latestSummary ?? null,
        hasVisualArtifact: spec?.hasVisualArtifact ?? false,
      };
    }),
  };
}

describe("components/providers/ProviderAvailabilityStrip", () => {
  it("renders 36 semantic cells and exposes exact counters in the tooltip", async () => {
    const user = userEvent.setup();
    const timeline = makeTimeline();
    render(<ProviderAvailabilityStrip timeline={timeline} providerName="大春" />);

    expect(screen.getByLabelText("大春 过去 6 小时可用性")).toBeInTheDocument();
    expect(screen.getByText("成功 3 · 失败 2")).toBeInTheDocument();
    const cells = screen.getAllByRole("img");
    expect(cells).toHaveLength(36);
    expect(cells[0]).toHaveClass("bg-success");
    expect(cells[0].className).toContain("dark:ring");
    expect(cells[1]).toHaveClass("bg-warning");
    expect(cells[1]).toHaveAttribute("aria-label", expect.stringContaining("可用性降级"));
    expect(cells[2]).toHaveClass("bg-danger");
    expect(cells[3]).toHaveClass("bg-surface-muted");

    await user.hover(cells[0]);
    const tooltip = await screen.findByRole("tooltip");
    const formatter = new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    expect(tooltip).toHaveTextContent(
      `${formatter.format(new Date(START_AT_MS))} - ${formatter.format(
        new Date(START_AT_MS + BUCKET_DURATION_MS)
      )}`
    );
    expect(tooltip).toHaveTextContent("高可用 · 成功 3 · 失败 0");
    expect(tooltip).toHaveTextContent("成功率 100.0%");
  });

  it("rejects malformed timelines instead of rendering partial or unsafe data", () => {
    const unsupportedState = makeTimeline();
    unsupportedState.buckets[0].state = "future" as ProviderAvailabilityState;
    expect(normalizeProviderAvailabilityTimeline(unsupportedState)).toBeNull();

    const unsafeTimestamp = makeTimeline();
    unsafeTimestamp.buckets[0].start_at_ms = Number.MAX_SAFE_INTEGER;
    expect(normalizeProviderAvailabilityTimeline(unsafeTimestamp)).toBeNull();

    const missingBuckets = makeTimeline();
    missingBuckets.buckets = null as unknown as ProviderAvailabilityTimeline["buckets"];
    expect(normalizeProviderAvailabilityTimeline(missingBuckets)).toBeNull();

    const discontinuous = makeTimeline();
    discontinuous.buckets[1].start_at_ms += 1;
    expect(normalizeProviderAvailabilityTimeline(discontinuous)).toBeNull();

    const partial = makeTimeline();
    partial.buckets.pop();
    const { container } = render(
      <ProviderAvailabilityStrip timeline={partial} providerName="大春" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the single-row strip when IQ timeline has no activity or quarantine", () => {
    const timeline = makeTimeline();
    const emptyIq = makeIqTimeline();
    expect(normalizeProviderIqTimeline(emptyIq, timeline)).toBeNull();

    render(
      <ProviderAvailabilityStrip
        timeline={timeline}
        iqTimeline={emptyIq}
        providerName="大春"
      />
    );
    expect(screen.getAllByRole("img")).toHaveLength(36);
    expect(screen.queryByText(/智商 \d+m/)).not.toBeInTheDocument();
  });

  it("renders dual-half capsules with carry-forward, judge error stripe, tooltip, and click handler", async () => {
    const user = userEvent.setup();
    const onSelectIqRun = vi.fn();
    const timeline = makeTimeline();
    const iqTimeline = makeIqTimeline({
      activeIntervalMinutes: 10,
      isQuarantined: true,
      states: [
        {
          effectiveVerdict: "pass",
          isCarryForward: false,
          latestRunId: 101,
          latestScore: 95,
          latestSummary: "测试全部通过",
          hasVisualArtifact: true,
        },
        {
          effectiveVerdict: "pass",
          isCarryForward: true,
          latestRunId: 101,
          latestScore: 95,
          latestSummary: "沿用上次健康结果",
          hasVisualArtifact: true,
        },
        {
          effectiveVerdict: "fail",
          isCarryForward: false,
          latestRunId: 102,
          latestScore: 22,
          latestSummary: "逻辑题错误",
          hasVisualArtifact: false,
        },
        {
          effectiveVerdict: "judge_error",
          isCarryForward: false,
          latestRunId: null,
          latestSummary: "裁判超时",
        },
      ],
    });

    const { container } = render(
      <ProviderAvailabilityStrip
        timeline={timeline}
        iqTimeline={iqTimeline}
        providerName="大春"
        onSelectIqRun={onSelectIqRun}
      />
    );

    expect(screen.getByText("异常复测 10m")).toBeInTheDocument();
    const iqHalves = container.querySelectorAll("[data-iq-half]");
    expect(iqHalves).toHaveLength(36);
    expect(iqHalves[0]).toHaveAttribute("data-iq-half", "pass");
    expect(iqHalves[0]).toHaveAttribute("data-iq-carry", "false");
    expect(iqHalves[1]).toHaveAttribute("data-iq-half", "pass");
    expect(iqHalves[1]).toHaveAttribute("data-iq-carry", "true");
    expect(iqHalves[2]).toHaveAttribute("data-iq-half", "fail");
    expect(iqHalves[3]).toHaveAttribute("data-iq-half", "judge_error");
    expect((iqHalves[3] as HTMLElement).style.backgroundImage).toContain("repeating-linear-gradient");

    const passButton = screen.getByRole("button", { name: /智商健康（实测），95 分/ });
    const failButton = screen.getByRole("button", { name: /智商确认降智（实测），22 分/ });

    fireEvent.click(passButton);
    expect(onSelectIqRun).toHaveBeenNthCalledWith(1, 101, true);

    fireEvent.click(failButton);
    expect(onSelectIqRun).toHaveBeenNthCalledWith(2, 102, false);

    await user.hover(passButton);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("智商：健康");
    expect(tooltip).toHaveTextContent("95 分");
    expect(tooltip).toHaveTextContent("测试全部通过");
    expect(tooltip).toHaveTextContent("点击查看该次详情");
  });

  it("renders truncated and review states with non-purple neutral styling and non-degradation tooltips", async () => {
    const user = userEvent.setup();
    const onSelectIqRun = vi.fn();
    const timeline = makeTimeline(["healthy", "degraded", "healthy", "no_data"]);
    const iqTimeline = makeIqTimeline({
      activeIntervalMinutes: 60,
      isQuarantined: false,
      states: [
        {
          effectiveVerdict: "truncated",
          isCarryForward: false,
          latestRunId: 201,
          latestSummary: "输出达到上限",
        },
        {
          effectiveVerdict: "review",
          isCarryForward: false,
          latestRunId: 202,
          latestSummary: "最终答案存在矛盾",
        },
      ],
    });

    const { container } = render(
      <ProviderAvailabilityStrip
        timeline={timeline}
        iqTimeline={iqTimeline}
        providerName="大春"
        onSelectIqRun={onSelectIqRun}
      />
    );

    // Must NOT mark provider as abnormal/quarantined for truncated or review.
    expect(screen.getByText("智商 60m")).toBeInTheDocument();
    expect(screen.queryByText(/异常复测/)).not.toBeInTheDocument();

    const iqHalves = container.querySelectorAll("[data-iq-half]");
    expect(iqHalves[0]).toHaveAttribute("data-iq-half", "truncated");
    expect(iqHalves[0].className).not.toMatch(/indigo|purple/);
    expect((iqHalves[0] as HTMLElement).style.backgroundImage).toContain(
      "repeating-linear-gradient(90deg"
    );
    expect(iqHalves[1]).toHaveAttribute("data-iq-half", "review");
    expect(iqHalves[1].className).not.toMatch(/indigo|purple/);
    expect(iqHalves[1].className).toContain("sky-");

    const truncatedButton = screen.getByRole("button", { name: /输出截断 · 未计为降智与熔断/ });
    const reviewButton = screen.getByRole("button", { name: /待人工复核 · 未计为降智与熔断/ });

    fireEvent.click(truncatedButton);
    expect(onSelectIqRun).toHaveBeenNthCalledWith(1, 201, false);

    await user.hover(truncatedButton);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("输出截断 · 未计为降智与熔断");

    await user.unhover(truncatedButton);
    await user.hover(reviewButton);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("待人工复核 · 未计为降智与熔断");
    await user.unhover(reviewButton);

    act(() => {
      reviewButton.focus();
    });
    await user.keyboard("{Enter}");
    expect(onSelectIqRun).toHaveBeenNthCalledWith(2, 202, false);
  });
});
