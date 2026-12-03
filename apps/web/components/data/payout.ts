import { BRIER_SCALE, projectPayout, WAD } from "@chronoseal/core";

export interface PayoutInput {
  /** Subscription price in USDG, as a decimal string. */
  price: string;
  /** Non-void calls scored in the period. */
  calls: number;
  /** Mean Brier of those calls, 0 to 1. */
  meanBrier: number;
  /** Brier at or below which the seller keeps the full price. */
  fullPayBrier: number;
  minCalls: number;
  feeBps: number;
  decimals: number;
}

export interface PayoutResult {
  q: number;
  seller: bigint;
  fee: bigint;
  refund: bigint;
  belowMinimum: boolean;
}

/** Parses a decimal amount to base units; invalid input becomes null. */
export function toUnits(value: string, decimals: number): bigint | null {
  const m = /^\s*(\d{1,12})(?:\.(\d*))?\s*$/.exec(value);
  if (!m) return null;
  const frac = (m[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  return BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt(frac || "0");
}

/** The settlement SubscriptionEscrow.finalize performs when every call has the given Brier score. */
export function computePayout(i: PayoutInput): PayoutResult | null {
  const price = toUnits(i.price, i.decimals);
  if (price === null || !Number.isInteger(i.calls) || i.calls < 0) return null;
  if (!(i.meanBrier >= 0 && i.meanBrier <= 1) || !(i.fullPayBrier > 0 && i.fullPayBrier < 0.25)) return null;
  const fullPaySkill = Math.round((0.25 - i.fullPayBrier) * Number(BRIER_SCALE));
  const s = projectPayout({ price, calls: i.calls, averageBrier: i.meanBrier, fullPaySkill, minCalls: i.minCalls, feeBps: i.feeBps });
  const qWad = s.qWad;
  return { q: Number((qWad * 10_000n) / WAD) / 10_000, seller: s.sellerNet, fee: s.fee, refund: s.refund, belowMinimum: i.calls < i.minCalls };
}
