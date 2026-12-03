import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { projectPayout, settlementSplit, payoutFractionWad } from "@chronoseal/core";
import { computePayout, toUnits } from "@/components/data/payout";
import { remainingShare } from "@/components/data/SealedTape";
import { SkillTable } from "@/components/data/SkillTable";
import { WhoSeesWhat, MOMENTS } from "@/components/data/WhoSeesWhat";
import { fillDays } from "@/app/(site)/stats/StatsView";
import { FAQ } from "@/lib/faq";
import { LEGAL_SLUGS, REVIEW_MARKER, parseLegal } from "@/lib/legal";
import { SCORING_FACTS } from "@/lib/scoring-facts";

describe("payout calculator", () => {
  const base = { price: "25", calls: 40, meanBrier: 0.235, fullPayBrier: 0.23, minCalls: 20, feeBps: 1000, decimals: 6 };

  it("matches the core settlement arithmetic", () => {
    const r = computePayout(base)!;
    const sum = 1_500_000n * 40n;
    const q = payoutFractionWad(40, sum, 2_000_000, 20);
    const s = settlementSplit(25_000_000n, q, 1000);
    expect(r.q).toBe(0.75);
    expect([r.seller, r.fee, r.refund]).toEqual([s.sellerNet, s.fee, s.refund]);
    expect(r.seller + r.fee + r.refund).toBe(25_000_000n);
    expect(projectPayout({ price: 25_000_000n, calls: 40, averageBrier: 0.235, fullPaySkill: 2_000_000, minCalls: 20, feeBps: 1000 }).qWad).toBe(q);
  });

  it("pays nothing below the minimum or at coin-flip level, everything at full-pay", () => {
    expect(computePayout({ ...base, calls: 19 })!).toMatchObject({ q: 0, belowMinimum: true, refund: 25_000_000n });
    expect(computePayout({ ...base, meanBrier: 0.25 })!.q).toBe(0);
    expect(computePayout({ ...base, meanBrier: 0.3 })!.q).toBe(0);
    expect(computePayout({ ...base, meanBrier: 0.2 })!.q).toBe(1);
  });

  it("rejects malformed input", () => {
    expect(computePayout({ ...base, price: "abc" })).toBeNull();
    expect(computePayout({ ...base, calls: 1.5 })).toBeNull();
    expect(computePayout({ ...base, fullPayBrier: 0.3 })).toBeNull();
    expect(toUnits("1.2345678", 6)).toBe(1_234_567n);
    expect(toUnits("-1", 6)).toBeNull();
  });
});

describe("scoring page facts", () => {
  it("derive from the protocol constants", () => {
    expect(SCORING_FACTS).toMatchObject({ probMin: 1, probMax: 99, baseline: 0.25, best: "+24.99", worst: "−73.01", unopened: "−75.00" });
    expect(SCORING_FACTS.fullPayBrierBest).toBeCloseTo(0.15);
    expect(SCORING_FACTS.fullPayBrierEasiest).toBeCloseTo(0.245);
  });

  it("skill table shows worked examples", () => {
    render(<SkillTable />);
    expect(screen.getAllByText("+16.00").length).toBe(1);
    expect(screen.getByText("0.0900")).toBeTruthy();
  });
});

describe("sealed tape", () => {
  it("shrinks the sealed bar over the horizon", () => {
    const c = { committedAt: "2026-01-01T00:00:00Z", opensAt: "2026-01-01T04:00:00Z" };
    expect(remainingShare(c, Date.parse("2026-01-01T00:00:00Z"))).toBe(1);
    expect(remainingShare(c, Date.parse("2026-01-01T01:00:00Z"))).toBe(0.75);
    expect(remainingShare(c, Date.parse("2026-01-02T00:00:00Z"))).toBe(0);
  });
});

describe("who sees what", () => {
  it("moves through the five moments from the keyboard control", () => {
    render(<WhoSeesWhat />);
    const slider = screen.getByRole("slider");
    expect(screen.getByText(MOMENTS[0]!.text)).toBeTruthy();
    fireEvent.change(slider, { target: { value: "3" } });
    expect(screen.getByText(MOMENTS[3]!.text)).toBeTruthy();
    expect(MOMENTS[2]!.cells[2]).toBe("sealed");
  });
});

describe("stats", () => {
  it("fills missing UTC days with gaps", () => {
    const out = fillDays([{ day: "2026-03-02", v: 1 }], "2026-03-01", "2026-03-03");
    expect(out).toEqual([null, { day: "2026-03-02", v: 1 }, null]);
  });
});

describe("content", () => {
  it("has 18 distinct FAQ entries", () => {
    expect(FAQ).toHaveLength(18);
    expect(new Set(FAQ.map((f) => f.q)).size).toBe(18);
  });

  it("parses every legal page and keeps the review marker out of the HTML", () => {
    for (const slug of LEGAL_SLUGS) {
      const src = readFileSync(path.join(__dirname, "..", "content", "legal", `${slug}.md`), "utf8");
      const doc = parseLegal(slug, src);
      expect(doc.title.length).toBeGreaterThan(3);
      expect(doc.pendingReview).toBe(true);
      expect(doc.html).not.toContain(REVIEW_MARKER);
      expect(doc.html).toContain("<h2");
    }
  });

  it("risk disclosure covers each required topic", () => {
    const html = parseLegal("risk", readFileSync(path.join(__dirname, "..", "content", "legal", "risk.md"), "utf8")).html;
    for (const t of ["not advice", "Smart contract", "Oracle", "Time-lock", "Network", "Stablecoin", "Key risk", "Delivery", "Regulatory", "Tax"]) {
      expect(html.toLowerCase()).toContain(t.toLowerCase());
    }
  });
});
