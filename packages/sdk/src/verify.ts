import type { Address } from "viem";
import { aggregatorProxyAbi, callBookAbi, configAbi, FeedReader, getCall, getChannel, getChannelAssets } from "@chronoseal/chain";
import { UNREVEALED_SCORE, computeCommitment, scoreCall } from "@chronoseal/core";
import type { Chronoseal } from "./client.js";
import { ChronosealError } from "./errors.js";

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface VerifyResult {
  callId: bigint;
  status: string;
  /** True when every applicable check passed. Pending calls have nothing to check yet. */
  ok: boolean;
  checks: Check[];
  score: bigint | null;
}

export interface ChannelVerifyResult {
  channelId: bigint;
  ok: boolean;
  calls: number;
  scored: number;
  failed: VerifyResult[];
  meanScore: number | null;
  /** Differences between the chain and the API's published record. */
  apiMismatches: string[];
}

/**
 * Checks published results from the chain alone: the revealed call matches its commitment, the
 * price rounds are the first at or after the commit time and the horizon, and the score follows.
 */
export class VerifyApi {
  private readonly feeds: FeedReader;
  constructor(private readonly cs: Chronoseal) {
    this.feeds = new FeedReader(cs.publicClient);
  }

  async call(callId: bigint): Promise<VerifyResult> {
    const c = await getCall(this.cs.publicClient, this.cs.deployment.callBook, callId);
    if (!c) throw new ChronosealError("NOT_FOUND", `Call ${callId} does not exist.`);
    const checks: Check[] = [];
    const check = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
    if (c.status === "COMMITTED") return { callId, status: c.status, ok: true, checks, score: null };
    const ch = await getChannel(this.cs.publicClient, this.cs.deployment.callBook, c.channelId);
    const expired = await this.cs.publicClient.getContractEvents({
      address: this.cs.deployment.callBook,
      abi: callBookAbi,
      eventName: "CallExpired",
      args: { callId },
      fromBlock: this.cs.deployment.deploymentBlock,
    });
    if (expired[0] && ch) {
      // Never revealed. VOID when some channel asset had no price at or after the horizon at expiry,
      // otherwise UNREVEALED with the fixed penalty. Checked against feed state at the expiry block.
      const target = BigInt(c.committedAt + ch.horizon);
      const blockNumber = expired[0].blockNumber;
      let missingPrice = false;
      for (const assetId of await getChannelAssets(this.cs.publicClient, this.cs.deployment.callBook, c.channelId)) {
        const a = (await this.cs.publicClient.readContract({ address: this.cs.deployment.config, abi: configAbi, functionName: "asset", args: [assetId], blockNumber })) as { feed: Address };
        const [, , , updatedAt] = await this.cs.publicClient.readContract({ address: a.feed, abi: aggregatorProxyAbi, functionName: "latestRoundData", blockNumber });
        if (updatedAt < target) missingPrice = true;
      }
      if (c.status === "VOID") {
        check("void because an asset had no price after the horizon", missingPrice);
        check("void scores zero", c.score === 0n);
      } else {
        check("unrevealed while every asset had a price", !missingPrice);
        check("unrevealed score is the fixed penalty", c.score === UNREVEALED_SCORE, c.score.toString());
      }
      return { callId, status: c.status, ok: checks.every((x) => x.ok), checks, score: c.score };
    }
    const logs = await this.cs.publicClient.getContractEvents({
      address: this.cs.deployment.callBook,
      abi: callBookAbi,
      eventName: "CallResolved",
      args: { callId },
      fromBlock: this.cs.deployment.deploymentBlock,
    });
    const ev = logs[0]?.args;
    if (!ev || !ch) {
      check("resolution event found", false);
      return { callId, status: c.status, ok: false, checks, score: c.score };
    }
    const commitment = computeCommitment({ chainId: this.cs.config.chainId, callBook: this.cs.deployment.callBook, channelId: c.channelId, assetId: ev.assetId!, probUpBps: ev.probUpBps!, salt: ev.salt! });
    check("revealed call matches its commitment", commitment.toLowerCase() === c.commitment.toLowerCase());
    const asset = (await this.cs.publicClient.readContract({ address: this.cs.deployment.config, abi: configAbi, functionName: "asset", args: [ev.assetId!] })) as { feed: Address; maxStartLag: number };
    const committedAt = BigInt(c.committedAt);
    const horizonEnd = committedAt + BigInt(ch.horizon);
    const start = await this.feeds.findRoundAtOrAfter(asset.feed, committedAt);
    check("start round is the first at or after the commit", !!start && start.roundId === ev.startRoundId, `${start?.roundId} vs ${ev.startRoundId}`);
    if (c.status === "VOID") {
      const lagged = !!start && (start.updatedAt - committedAt > BigInt(asset.maxStartLag) || start.updatedAt >= horizonEnd);
      check("void because the first price came too late", lagged);
      check("void scores zero", c.score === 0n);
      return { callId, status: c.status, ok: checks.every((x) => x.ok), checks, score: c.score };
    }
    const end = await this.feeds.findRoundAtOrAfter(asset.feed, horizonEnd);
    check("end round is the first at or after the horizon", !!end && end.roundId === ev.endRoundId, `${end?.roundId} vs ${ev.endRoundId}`);
    check("prices match the feed", !!start && !!end && start.answer === ev.startAnswer && end.answer === ev.endAnswer);
    const expected = scoreCall(ev.probUpBps!, ev.startAnswer!, ev.endAnswer!);
    check("score follows from probability and prices", expected.score === c.score, `${expected.score} vs ${c.score}`);
    return { callId, status: c.status, ok: checks.every((x) => x.ok), checks, score: c.score };
  }

  async channel(channelId: bigint): Promise<ChannelVerifyResult> {
    const ch = await getChannel(this.cs.publicClient, this.cs.deployment.callBook, channelId);
    if (!ch) throw new ChronosealError("NOT_FOUND", `Channel ${channelId} does not exist.`);
    const failed: VerifyResult[] = [];
    const scores: bigint[] = [];
    let resolved = 0;
    let unrevealed = 0;
    let voids = 0;
    for (let seq = 0n; seq < ch.callCount; seq++) {
      const id = await this.cs.publicClient.readContract({ address: this.cs.deployment.callBook, abi: callBookAbi, functionName: "callIdAt", args: [channelId, seq] });
      const r = await this.call(id);
      if (!r.ok) failed.push(r);
      if (r.status === "RESOLVED") resolved++;
      if (r.status === "UNREVEALED") unrevealed++;
      if (r.status === "VOID") voids++;
      if ((r.status === "RESOLVED" || r.status === "UNREVEALED") && r.score !== null) scores.push(r.score);
    }
    const meanScore = scores.length ? Number(scores.reduce((a, b) => a + b, 0n)) / scores.length / 1e6 : null;
    const apiMismatches: string[] = [];
    try {
      const api = await this.cs.read.channel(channelId);
      const rec = api.record;
      if (rec.callsResolved !== resolved) apiMismatches.push(`resolved calls: chain ${resolved}, API ${rec.callsResolved}`);
      if (rec.callsUnrevealed !== unrevealed) apiMismatches.push(`unrevealed calls: chain ${unrevealed}, API ${rec.callsUnrevealed}`);
      if (rec.callsVoid !== voids) apiMismatches.push(`void calls: chain ${voids}, API ${rec.callsVoid}`);
      if (meanScore !== null && rec.meanScore !== null && Math.abs(rec.meanScore - meanScore) > 1e-6) apiMismatches.push(`mean score: chain ${meanScore}, API ${rec.meanScore}`);
    } catch (e) {
      apiMismatches.push(`API record unavailable: ${(e as Error).message}`);
    }
    return { channelId, ok: failed.length === 0, calls: Number(ch.callCount), scored: scores.length, failed, meanScore, apiMismatches };
  }
}

