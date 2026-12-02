import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BASELINE_BRIER,
  UNREVEALED_SCORE,
  WAD,
  brierBps2,
  brierFromFullPaySkill,
  displayScore,
  fullPaySkillFromBrier,
  payoutFractionWad,
  projectPayout,
  scoreCall,
  settlementSplit,
  verdict,
} from "../src/index.js";

const fixtures = resolve(__dirname, "../../../fixtures");
const load = (p: string) => JSON.parse(readFileSync(resolve(fixtures, p), "utf8"));

describe("single call scoring", () => {
  it("matches the worked example on the scoring page", () => {
    const r = scoreCall(7200, 100n, 101n);
    expect(r.status).toBe("RESOLVED");
    expect(r.brier).toBe(7_840_000n);
    expect(r.score).toBe(17_160_000n);
    expect(displayScore(r.score)).toBeCloseTo(17.16, 10);
  });

  it("scores a 50% call at zero", () => {
    expect(scoreCall(5000, 1n, 2n).score).toBe(0n);
    expect(scoreCall(5000, 2n, 1n).score).toBe(0n);
  });

  it("makes equal prices void", () => {
    const r = scoreCall(6500, 10n, 10n);
    expect(r.status).toBe("VOID");
    expect(r.score).toBe(0n);
  });

  it("keeps scores inside the documented range", () => {
    expect(scoreCall(9900, 1n, 2n).score).toBe(24_990_000n);
    expect(scoreCall(100, 1n, 2n).score).toBe(-73_010_000n);
    expect(UNREVEALED_SCORE < -73_010_000n).toBe(true);
  });

  it("rejects probabilities outside 1% to 99%", () => {
    expect(() => brierBps2(99, true)).toThrow();
    expect(() => brierBps2(9901, true)).toThrow();
    expect(() => brierBps2(50.5, true)).toThrow();
    expect(() => scoreCall(50, 5n, 5n)).toThrow();
  });

  it("rejects non-positive prices", () => {
    expect(() => scoreCall(5000, 0n, 1n)).toThrow();
    expect(() => scoreCall(5000, 1n, -1n)).toThrow();
  });

  it("matches every shared fixture", () => {
    for (const c of load("scoring/calls.json").cases) {
      const r = scoreCall(c.probUpBps, BigInt(c.startAnswer), BigInt(c.endAnswer));
      expect(r.status === "RESOLVED" ? 2 : 3).toBe(c.status);
      expect(r.score.toString()).toBe(c.score);
    }
  });
});

describe("payout", () => {
  it("pays nothing below the minimum call count", () => {
    expect(payoutFractionWad(19, 10n ** 12n, 500_000, 20)).toBe(0n);
  });

  it("pays nothing for zero or negative skill", () => {
    expect(payoutFractionWad(60, 0n, 2_000_000, 20)).toBe(0n);
    expect(payoutFractionWad(60, -1n, 2_000_000, 20)).toBe(0n);
  });

  it("caps at 100%", () => {
    expect(payoutFractionWad(60, 10n ** 15n, 2_000_000, 20)).toBe(WAD);
  });

  it("matches the landing page calculator example (Brier 0.235, threshold 0.23 -> 75%)", () => {
    const r = projectPayout({ price: 25_000_000n, calls: 60, averageBrier: 0.235, fullPaySkill: fullPaySkillFromBrier(0.23), minCalls: 20, feeBps: 1000 });
    expect(r.qWad).toBe((WAD * 3n) / 4n);
    expect(r.sellerGross).toBe(18_750_000n);
  });

  it("always splits the full price", () => {
    for (const c of load("scoring/payouts.json").cases) {
      const q = payoutFractionWad(c.n, BigInt(c.sumScore), c.fullPaySkill, c.minCalls);
      expect(q.toString()).toBe(c.qWad);
      const s = settlementSplit(BigInt(c.price), q, c.feeBps);
      expect(s.sellerNet.toString()).toBe(c.sellerAmount);
      expect(s.fee.toString()).toBe(c.feeAmount);
      expect(s.refund.toString()).toBe(c.refundAmount);
      expect(s.sellerNet + s.fee + s.refund).toBe(BigInt(c.price));
      expect(s.refund <= BigInt(c.price)).toBe(true);
    }
  });

  it("converts full-pay thresholds both ways", () => {
    expect(fullPaySkillFromBrier(0.23)).toBe(2_000_000);
    expect(fullPaySkillFromBrier(0.245)).toBe(500_000);
    expect(fullPaySkillFromBrier(0.15)).toBe(10_000_000);
    expect(brierFromFullPaySkill(2_000_000)).toBeCloseTo(0.23, 12);
    expect(() => fullPaySkillFromBrier(0.249)).toThrow();
    expect(() => fullPaySkillFromBrier(0.1)).toThrow();
  });

  it("spamming extreme probabilities earns nothing on average", () => {
    // 10,000 simulated periods of 20 coin-flip outcomes called at 99%.
    let state = 0x12345678;
    const rand = () => ((state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    let paid = 0n;
    for (let period = 0; period < 10_000; period++) {
      let sum = 0n;
      for (let i = 0; i < 20; i++) sum += BASELINE_BRIER - brierBps2(9900, rand() < 0.5);
      paid += payoutFractionWad(20, sum, 500_000, 20);
    }
    const meanQ = Number(paid / 10_000n) / 1e18;
    expect(meanQ).toBeLessThan(0.05);
  });
});

describe("verdict", () => {
  it("follows the published rule", () => {
    expect(verdict(29, 1, 2)).toBe("INSUFFICIENT");
    expect(verdict(30, 0.1, 2)).toBe("SKILL");
    expect(verdict(30, -2, -0.1)).toBe("NEGATIVE");
    expect(verdict(30, -1, 1)).toBe("NO_EVIDENCE_OF_SKILL");
    expect(verdict(100, null, null)).toBe("INSUFFICIENT");
  });
});
