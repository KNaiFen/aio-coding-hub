import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dayKeyFromLocalDate } from "../../../utils/dateKeys";
import type { UsageTokensChart } from "../../UsageTokensChart";
import { HomeUsageSection } from "../HomeUsageSection";

type ChartProps = ComponentProps<typeof UsageTokensChart>;
const tokensChartSpy = vi.fn<(props: ChartProps) => void>();

vi.mock("../../UsageTokensChart", () => ({
  UsageTokensChart: (props: ChartProps) => {
    tokensChartSpy(props);
    return <div>tokens-chart</div>;
  },
}));

describe("components/home/HomeUsageSection", () => {
  beforeEach(() => {
    tokensChartSpy.mockClear();
  });

  it("switches from recent days to natural-day hours without changing the chart rows", async () => {
    const today = dayKeyFromLocalDate(new Date());

    render(
      <HomeUsageSection
        usageHeatmapRows={[
          {
            day: today,
            hour: 9,
            requests_total: 1,
            requests_with_usage: 1,
            requests_success: 1,
            requests_failed: 0,
            total_tokens: 600_000,
          },
          {
            day: today,
            hour: 14,
            requests_total: 1,
            requests_with_usage: 1,
            requests_success: 1,
            requests_failed: 0,
            total_tokens: 900_000,
          },
          {
            day: "2000-01-01",
            hour: 8,
            requests_total: 1,
            requests_with_usage: 1,
            requests_success: 1,
            requests_failed: 0,
            total_tokens: 5_000_000,
          },
        ]}
        usageHeatmapLoading={false}
      />
    );

    expect(await screen.findByText("tokens-chart")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "近 15 天" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("自然日 0–23 时")).not.toBeInTheDocument();
    const daily = tokensChartSpy.mock.lastCall?.[0];
    expect(daily).toEqual(expect.objectContaining({ mode: "daily", rows: expect.any(Array) }));

    fireEvent.click(screen.getByRole("tab", { name: "今日 24h" }));

    expect(screen.getByText("自然日 0–23 时")).toBeInTheDocument();
    expect(tokensChartSpy.mock.lastCall?.[0]?.mode).toBe("todayHourly");
    expect(tokensChartSpy.mock.lastCall?.[0]?.rows).toBe(daily?.rows);
  });

  it("renders preview usage data when dev preview is enabled and rows are empty", async () => {
    render(
      <HomeUsageSection
        devPreviewEnabled={true}
        usageHeatmapRows={[]}
        usageHeatmapLoading={false}
      />
    );

    expect(await screen.findByText("tokens-chart")).toBeInTheDocument();
    expect(tokensChartSpy.mock.lastCall?.[0].rows).toHaveLength(15 * 24);
  });

  it("passes the configured usage window days to the chart", async () => {
    render(
      <HomeUsageSection usageWindowDays={30} usageHeatmapRows={[]} usageHeatmapLoading={false} />
    );

    await screen.findByText("tokens-chart");
    const lastCall = tokensChartSpy.mock.calls[tokensChartSpy.mock.calls.length - 1];
    expect(lastCall?.[0]).toEqual(expect.objectContaining({ days: 30 }));
    expect(screen.getByRole("tab", { name: "近 30 天" })).toBeInTheDocument();
  });
});
