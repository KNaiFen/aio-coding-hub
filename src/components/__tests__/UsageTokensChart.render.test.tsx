import { render, screen, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { UsageTokensChart } from "../UsageTokensChart";
import type { UsageHourlyRow } from "../../services/usage/usage";
import { dayKeyFromLocalDate } from "../../utils/dateKeys";

vi.mock("../charts/lazyRecharts", () => ({
  ResponsiveContainer: ({ children }: any) => (
    <div data-testid="responsive-container">
      {typeof children === "function" ? children({ width: 400, height: 300 }) : children}
    </div>
  ),
  AreaChart: ({
    children,
    data,
  }: {
    children: ReactNode;
    data: { label: string; tokens: number }[];
  }) => (
    <div data-testid="area-chart" data-points={data.length} data-series={JSON.stringify(data)}>
      {children}
    </div>
  ),
  CartesianGrid: (props: any) => <div data-testid="grid" data-stroke={props.stroke} />,
  XAxis: (props: any) => <div data-testid="x-axis" data-ticks={(props.ticks ?? []).join("|")} />,
  YAxis: (props: any) => (
    <div
      data-testid="y-axis"
      data-ticks={(props.ticks ?? []).join("|")}
      data-formatted-ticks={(props.ticks ?? [])
        .map((tick: number) => props.tickFormatter?.(tick) ?? String(tick))
        .join("|")}
      data-width={props.width}
    >
      {props.tickFormatter?.(1_500_000)}
    </div>
  ),
  Tooltip: ({ content }: any) => (
    <div data-testid="tooltip">
      {createElement(content.type, {
        active: true,
        payload: [{ value: 1_500_000 }],
        label: "03/12",
      })}
      <div data-testid="empty-tooltip">
        {createElement(content.type, { active: false, payload: [], label: "03/12" })}
      </div>
    </div>
  ),
  Area: (props: any) => (
    <div data-testid="area" data-key={props.dataKey} data-animation={props.animationDuration} />
  ),
}));

function makeHourlyRow(overrides: Partial<UsageHourlyRow> = {}): UsageHourlyRow {
  return {
    day: "2026-03-17",
    hour: 0,
    requests_total: 1,
    requests_with_usage: 1,
    requests_success: 1,
    requests_failed: 0,
    total_tokens: 1_000_000,
    ...overrides,
  };
}

describe("UsageTokensChart rendering", () => {
  it("renders aggregated token data through the chart primitives", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-18T12:00:00Z"));

    const rows: UsageHourlyRow[] = [
      makeHourlyRow({ day: "2026-03-17", hour: 0, total_tokens: 1_000_000 }),
      makeHourlyRow({ day: "2026-03-17", hour: 1, total_tokens: "500000" as unknown as number }),
      makeHourlyRow({ day: "2026-03-18", hour: 1, total_tokens: null as unknown as number }),
      makeHourlyRow({ day: "", hour: 1, total_tokens: 99_999 }),
    ];

    render(<UsageTokensChart rows={rows} days={7} className="custom-chart" />);

    const root = screen.getByTestId("responsive-container").parentElement!;
    expect(root).toHaveClass("custom-chart");
    expect(screen.getByTestId("area-chart")).toBeInTheDocument();
    expect(screen.getByTestId("area-chart")).toHaveAttribute("data-points", "7");
    expect(screen.getByTestId("x-axis").dataset.ticks).toContain("03/18");
    expect(screen.getByTestId("y-axis").textContent).toContain("1.5M");
    expect(screen.getByTestId("y-axis")).toHaveAttribute("data-width", "54");
    expect(screen.getByTestId("area")).toHaveAttribute("data-key", "tokens");
    expect(within(screen.getByTestId("tooltip")).getByText("03/12")).toBeInTheDocument();
    expect(within(screen.getByTestId("tooltip")).getByText("Tokens")).toBeInTheDocument();
    expect(screen.getByTestId("empty-tooltip")).toBeEmptyDOMElement();

    vi.useRealTimers();
  });

  it("uses billions and expands the Y axis for long tick labels", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-18T12:00:00Z"));

    render(
      <UsageTokensChart
        rows={[
          makeHourlyRow({ day: "2026-03-18", total_tokens: 12_345_000_000_000 }),
        ]}
        days={1}
      />
    );

    const yAxis = screen.getByTestId("y-axis");
    expect(yAxis.dataset.ticks).toContain("12500000000000");
    expect(yAxis.dataset.formattedTicks).toContain("12500.0B");
    expect(Number(yAxis.dataset.width)).toBeGreaterThan(45);

    vi.useRealTimers();
  });

  it("plots all 24 local hours, sums matching buckets, and excludes other dates", () => {
    const today = dayKeyFromLocalDate(new Date());
    const rows = [
      makeHourlyRow({ day: today, hour: 6, total_tokens: 900 }),
      makeHourlyRow({ day: today, hour: 6, total_tokens: 600 }),
      makeHourlyRow({ day: "2000-01-01", hour: 6, total_tokens: 550 }),
    ];
    render(<UsageTokensChart rows={rows} mode="todayHourly" />);

    const chart = screen.getByTestId("area-chart");
    expect(chart).toHaveAttribute("data-points", "24");
    const series: { label: string; tokens: number }[] = JSON.parse(chart.dataset.series!);
    expect(series[0]).toEqual({ label: "00:00", tokens: 0 });
    expect(series[6]).toEqual({ label: "06:00", tokens: 1500 });
    expect(series[23]).toEqual({ label: "23:00", tokens: 0 });
    expect(screen.getByTestId("x-axis")).toHaveAttribute(
      "data-ticks",
      "00:00|06:00|12:00|18:00|23:00"
    );
  });
});
