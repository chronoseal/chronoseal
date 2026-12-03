import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Amount, Badge, CallLifecycle, CallStatusBadge, EmptyState, SettlementBreakdown, formatAmount, formatBrier, formatCountdown, formatHorizon, formatPrice, formatScore, formatScoreUnits, shortHash } from "../src";

describe("formatting", () => {
  it("shows scores as signed points above a coin flip", () => {
    expect(formatScoreUnits(17_160_000n)).toBe("+17.16");
    expect(formatScoreUnits(-75_000_000)).toBe("−75.00");
    expect(formatScoreUnits("0")).toBe("0.00");
    expect(formatScore(3.124)).toBe("+3.12");
    expect(formatScore(-0.001)).toBe("0.00");
    expect(formatScore(null)).toBe("—");
  });

  it("formats Brier, amounts, hashes, horizons and countdowns", () => {
    expect(formatBrier(0.0784)).toBe("0.0784");
    expect(formatAmount(1_234_567_891n, 6)).toBe("1,234.56");
    expect(formatPrice("341255000000", 8)).toBe("3,412.55");
    expect(formatPrice("12345678", 8)).toBe("0.123456");
    expect(formatPrice("5", null)).toBe("5");
    expect(formatPrice(null, 8)).toBe("—");
    expect(shortHash("0x3f2a00000000000000000000000000000000009c1e")).toBe("0x3f2a…9c1e");
    expect([3600, 14400, 86400, 604800].map(formatHorizon)).toEqual(["1h", "4h", "24h", "7d"]);
    expect(formatCountdown(2 * 3600_000 + 41 * 60_000 + 9_000)).toBe("02:41:09");
    expect(formatCountdown(3 * 86400_000 + 4 * 3600_000 + 5)).toBe("3d 04h");
    expect(formatCountdown(-1)).toBe("00:00:00");
  });
});

describe("components", () => {
  it("renders amounts with the symbol after the value", () => {
    render(<Amount raw={25_000_000n} decimals={6} />);
    expect(screen.getByText("25.00").textContent).toBe("25.00 USDG");
  });

  it("never relies on colour alone for outcomes", () => {
    const { container } = render(
      <>
        <CallStatusBadge status="RESOLVED" outcome="UP" />
        <CallStatusBadge status="RESOLVED" outcome="DOWN" />
        <CallStatusBadge status="COMMITTED" />
        <Badge variant="SKILL" />
      </>,
    );
    expect(container.textContent).toContain("▲ Up");
    expect(container.textContent).toContain("▼ Down");
    expect(container.textContent).toContain("Sealed");
    expect(container.textContent).toContain("Skill");
  });

  it("splits a settlement into three parts that add up", () => {
    render(<SettlementBreakdown seller={16_875_000n} fee={1_875_000n} refund={6_250_000n} decimals={6} />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Seller 67.5%, Protocol fee 7.5%, Refund to buyer 25%");
    expect(screen.getByText("16.87")).toBeTruthy();
  });

  it("marks the current lifecycle stage", () => {
    const { container } = render(<CallLifecycle current="opens" times={{ committed: "2026-12-03T09:00:00Z" }} />);
    expect(container.querySelector('[aria-current="step"]')?.textContent).toContain("Opens");
    expect(container.textContent).toContain("2026-12-03 09:00 UTC");
  });

  it("left-aligns empty states with a label and one sentence", () => {
    render(<EmptyState label="NO CALLS YET">This channel hasn't committed any calls.</EmptyState>);
    expect(screen.getByText("NO CALLS YET")).toBeTruthy();
  });
});
