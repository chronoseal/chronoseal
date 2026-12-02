import type { Address, PublicClient } from "viem";
import { aggregatorProxyAbi, aggregatorRoundAbi } from "./abis.js";

export interface RoundData {
  roundId: bigint;
  answer: bigint;
  updatedAt: bigint;
}

/** Optional cache for immutable round data (the worker backs this with the feed_rounds table). */
export interface RoundCache {
  get(feed: Address, roundId: bigint): Promise<RoundData | undefined>;
  set(feed: Address, round: RoundData): Promise<void>;
}

const AGG_MASK = (1n << 64n) - 1n;

export const phaseOf = (roundId: bigint): bigint => roundId >> 64n;
export const aggRoundOf = (roundId: bigint): bigint => roundId & AGG_MASK;
export const makeRoundId = (phase: bigint, aggRound: bigint): bigint => (phase << 64n) | aggRound;

export class FeedReader {
  constructor(
    private readonly client: PublicClient,
    private readonly cache?: RoundCache,
  ) {}

  async latest(feed: Address): Promise<RoundData> {
    const [roundId, answer, , updatedAt] = await this.client.readContract({
      address: feed,
      abi: aggregatorProxyAbi,
      functionName: "latestRoundData",
    });
    return { roundId, answer, updatedAt };
  }

  /** Round data, or undefined when the round does not exist. */
  async round(feed: Address, roundId: bigint): Promise<RoundData | undefined> {
    const cached = await this.cache?.get(feed, roundId);
    if (cached) return cached;
    try {
      const [, answer, , updatedAt] = await this.client.readContract({
        address: feed,
        abi: aggregatorProxyAbi,
        functionName: "getRoundData",
        args: [roundId],
      });
      if (updatedAt === 0n) return undefined;
      const r = { roundId, answer, updatedAt };
      await this.cache?.set(feed, r);
      return r;
    } catch {
      return undefined;
    }
  }

  /** Number of the last round in a phase, or 0 when the phase has no aggregator or no rounds. */
  async lastRoundOfPhase(feed: Address, phase: bigint): Promise<bigint> {
    if (phase < 1n) return 0n;
    const agg = await this.client.readContract({
      address: feed,
      abi: aggregatorProxyAbi,
      functionName: "phaseAggregators",
      args: [Number(phase)],
    });
    if (/^0x0{40}$/i.test(agg)) return 0n;
    return this.client.readContract({ address: agg, abi: aggregatorRoundAbi, functionName: "latestRound" });
  }

  /**
   * Update time of the round before `roundId`, using exactly the rule CallBook uses in its proofs:
   * the previous round in the same phase, or the last round of the previous phase for a phase's first round.
   */
  async previousUpdatedAt(feed: Address, roundId: bigint): Promise<bigint> {
    const phase = phaseOf(roundId);
    const agg = aggRoundOf(roundId);
    if (agg > 1n) return (await this.round(feed, roundId - 1n))?.updatedAt ?? 0n;
    if (phase <= 1n) return 0n;
    const last = await this.lastRoundOfPhase(feed, phase - 1n);
    if (last === 0n) return 0n;
    return (await this.round(feed, makeRoundId(phase - 1n, last)))?.updatedAt ?? 0n;
  }

  /**
   * The first round updated at or after `t`, as CallBook.resolve will verify it.
   * Returns undefined when the feed has no such round yet.
   */
  async findRoundAtOrAfter(feed: Address, t: bigint): Promise<RoundData | undefined> {
    const latest = await this.latest(feed);
    if (latest.updatedAt < t) return undefined;
    let phase = phaseOf(latest.roundId);
    let hi = aggRoundOf(latest.roundId);
    for (;;) {
      const found = await this.searchPhase(feed, phase, hi, t);
      if (!found) return undefined;
      if (aggRoundOf(found.roundId) > 1n) return found;
      const prev = await this.previousUpdatedAt(feed, found.roundId);
      if (prev < t) return found;
      // The previous phase already had a round at or after t: the answer is in that phase.
      phase -= 1n;
      hi = await this.lastRoundOfPhase(feed, phase);
      if (hi === 0n) return found;
    }
  }

  /** Smallest round in [1, hi] of `phase` with updatedAt >= t (rounds are ordered by time). */
  private async searchPhase(feed: Address, phase: bigint, hi: bigint, t: bigint): Promise<RoundData | undefined> {
    let lo = 1n;
    let best: RoundData | undefined;
    while (lo <= hi) {
      const mid = (lo + hi) / 2n;
      const r = await this.round(feed, makeRoundId(phase, mid));
      if (r && r.updatedAt >= t) {
        best = r;
        hi = mid - 1n;
      } else {
        lo = mid + 1n;
      }
    }
    return best;
  }
}
