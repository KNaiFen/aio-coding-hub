import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GatewayErrorCodes } from "../../../constants/gatewayErrorCodes";
import { FastModeBadge, FreeBadge, SessionReuseBadge } from "../LogBadges";
import { getErrorCodeLabel } from "../requestLogErrorLabels";

describe("components/home/LogBadges", () => {
  it("renders small badges with tooltips and labels", () => {
    render(
      <div>
        <SessionReuseBadge showCustomTooltip={false} />
        <SessionReuseBadge showCustomTooltip />
        <FastModeBadge showCustomTooltip={false} />
        <FastModeBadge showCustomTooltip />
        <FreeBadge />
      </div>
    );

    expect(screen.getAllByText("会话复用")[0]).toHaveAttribute(
      "title",
      expect.stringContaining("session_id")
    );
    expect(screen.getAllByText("会话复用")[0]).toHaveClass("cursor-help");
    expect(screen.getAllByText("fast")[0]).toHaveAttribute("title");
    expect(screen.getByText("免费")).toBeInTheDocument();
    expect(getErrorCodeLabel(GatewayErrorCodes.UPSTREAM_TIMEOUT)).toBe("上游超时");
  });
});
