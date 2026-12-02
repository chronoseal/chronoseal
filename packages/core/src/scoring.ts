import {
  BASELINE_BRIER,
  BPS,
  BRIER_SCALE,
  FULL_PAY_SKILL_MAX,
  FULL_PAY_SKILL_MIN,
  PROB_MAX_BPS,
  PROB_MIN_BPS,
  UNREVEALED_SCORE,
  VERDICT_MIN_RESOLVED,
  WAD,
} from "./constants.js";

export type CallStatus = "NONE" | "COMMITTED" | "RESOLVED" | "VOID" | "UNREVEALED";

/** Numeric order of CallStatus in the Solidity enum. */
export const CALL_STATUS_ORDER: readonly CallStatus[] = [
  "NONE",
  "COMMITTED",
  "RESOLVED",
  "VOID",
  "UNREVEALED",
];

export class ScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoringError";
  }
}

export function isValidProbability(probUpBps: number): boolean {
  return Number.isInteger(probUpBps) && probUpBps >= PROB_MIN_BPS && probUpBps <= PROB_MAX_BPS;
}

/** Brier score in bps squared: (p - o)^2 where o is 10_000 (up) or 0 (down). */
export function brierBps2(probUpBps: number, outcomeUp: boolean): bigint {
  if (!isValidProbability(probUpBps)) {
    throw new ScoringError(`probUpBps must be an integer in [${PROB_MIN_BPS}, ${PROB_MAX_BPS}]`);
  }
  const p = BigInt(probUpBps);
  const o = outcomeUp ? BPS : 0n;
  const d = p - o;
  return d * d;
}

/** Score of one revealed call: baseline Brier minus the call's Brier. Positive beats a coin flip. */
export function scoreFromBrier(brier: bigint): bigint {
  return BASELINE_BRIER - brier;
}

export interface CallScore {
  status: "RESOLVED" | "VOID";
  outcomeUp: boolean | null;
  brier: bigint | null;
  score: bigint;
}

/**
 * Scores a revealed call from its start and end prices.
 * Equal prices make the call VOID (score 0, excluded from counts).
 */
export function scoreCall(probUpBps: number, startAnswer: bigint, endAnswer: bigint): CallScore {
  if (startAnswer <= 0n || endAnswer <= 0n) {
    throw new ScoringError("price answers must be positive");
  }
  if (endAnswer === startAnswer) {
    if (!isValidProbability(probUpBps)) {
      throw new ScoringError(`probUpBps must be an integer in [${PROB_MIN_BPS}, ${PROB_MAX_BPS}]`);
    }
    return { status: "VOID", outcomeUp: null, brier: null, score: 0n };
  }
  const outcomeUp = endAnswer > startAnswer;
  const brier = brierBps2(probUpBps, outcomeUp);
  return { status: "RESOLVED", outcomeUp, brier, score: scoreFromBrier(brier) };
}

export { UNREVEALED_SCORE };

/**
 * Payout fraction in WAD (1e18 = 100%).
 * q = 0 when fewer than minCalls non-void calls, otherwise clamp(S / (n * fullPaySkill), 0, 1).
 */
export function payoutFractionWad(
  n: number | bigint,
  sumScore: bigint,
  fullPaySkill: number | bigint,
  minCalls: number | bigint,
): bigint {
  const nn = BigInt(n);
  const fps = BigInt(fullPaySkill);
  if (fps <= 0n) throw new ScoringError("fullPaySkill must be positive");
  if (nn < BigInt(minCalls) || nn === 0n) return 0n;
  if (sumScore <= 0n) return 0n;
  const q = (sumScore * WAD) / (nn * fps);
  return q > WAD ? WAD : q;
}

export interface SettlementSplit {
  sellerGross: bigint;
  fee: bigint;
  sellerNet: bigint;
  refund: bigint;
}

/** Splits a subscription price exactly as SubscriptionEscrow.finalize does. Sum always equals price. */
export function settlementSplit(price: bigint, qWad: bigint, feeBps: number | bigint): SettlementSplit {
  if (price < 0n) throw new ScoringError("price must be non-negative");
  if (qWad < 0n || qWad > WAD) throw new ScoringError("qWad must be within [0, 1e18]");
  const sellerGross = (price * qWad) / WAD;
  const fee = (sellerGross * BigInt(feeBps)) / BPS;
  return { sellerGross, fee, sellerNet: sellerGross - fee, refund: price - sellerGross };
}

/** Converts a Brier threshold (e.g. 0.23) to fullPaySkill units: (0.25 - brier) * 1e8. */
export function fullPaySkillFromBrier(brier: number): number {
  const skill = Math.round((0.25 - brier) * Number(BRIER_SCALE));
  if (skill < FULL_PAY_SKILL_MIN || skill > FULL_PAY_SKILL_MAX) {
    throw new ScoringError(
      `full-pay Brier must be between ${0.25 - FULL_PAY_SKILL_MAX / 1e8} and ${0.25 - FULL_PAY_SKILL_MIN / 1e8}`,
    );
  }
  return skill;
}

/** Converts fullPaySkill units back to the average Brier score that earns full payment. */
export function brierFromFullPaySkill(fullPaySkill: number | bigint): number {
  return 0.25 - Number(fullPaySkill) / Number(BRIER_SCALE);
}

/** Display convention: score units / 1e6, shown as "points above coin flip" (e.g. 17_160_000 -> 17.16). */
export function displayScore(score: bigint | number): number {
  return Number(score) / 1e6;
}

/** Brier as a decimal (bps squared / 1e8). */
export function brierToDecimal(brier: bigint): number {
  return Number(brier) / Number(BRIER_SCALE);
}

export type Verdict = "INSUFFICIENT" | "NO_EVIDENCE_OF_SKILL" | "SKILL" | "NEGATIVE";

/** Channel verdict from the count of resolved calls and the 95% interval of the mean score. */
export function verdict(resolved: number, ciLow: number | null, ciHigh: number | null): Verdict {
  if (resolved < VERDICT_MIN_RESOLVED || ciLow === null || ciHigh === null) return "INSUFFICIENT";
  if (ciLow > 0) return "SKILL";
  if (ciHigh < 0) return "NEGATIVE";
  return "NO_EVIDENCE_OF_SKILL";
}

/**
 * Projects a payout for a given average Brier score, used by the calculators on the site.
 * Matches the contract when every call has that Brier score.
 */
export function projectPayout(params: {
  price: bigint;
  calls: number;
  averageBrier: number;
  fullPaySkill: number;
  minCalls: number;
  feeBps: number;
}): SettlementSplit & { qWad: bigint } {
  const perCall = BigInt(Math.round((0.25 - params.averageBrier) * Number(BRIER_SCALE)));
  const sum = perCall * BigInt(params.calls);
  const qWad = payoutFractionWad(params.calls, sum, params.fullPaySkill, params.minCalls);
  return { ...settlementSplit(params.price, qWad, params.feeBps), qWad };
}
