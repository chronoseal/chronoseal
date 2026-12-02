import { and, eq, ne, sql } from "drizzle-orm";
import { formatEther, type Address, type Hex, type PublicClient } from "viem";
import {
  FeedReader,
  configAbi,
  findEndSeq,
  getChannel,
  getSubscription,
  prepareAccumulate,
  prepareClosePeriod,
  prepareExpire,
  prepareFinalize,
  prepareResolve,
  type RoundCache,
} from "@chronoseal/chain";
import { computeCommitment, decodePlaintext } from "@chronoseal/core";
import { assets, calls, channelAssets, channels, feedRounds, keeperAttempts, subscriptions, type Database } from "@chronoseal/db";
import type { Logger } from "pino";
import type { Decryptor } from "../decrypt.js";
import type { TxSender } from "./sender.js";

export interface KeeperOptions {
  contracts: { config: Address; callBook: Address; escrow: Address };
  chainId: number;
  minBalanceEth: number;
  /** Seconds after the horizon before the keeper tries to resolve (time for the round to publish). */
  resolveDelay?: number;
  /** Seconds to wait before retrying a call or subscription that is not ready yet. */
  retryDelay?: number;
  /** Calls processed per accumulate transaction. */
  accumulateBatch?: number;
}

/** Errors that mean the work was already done by someone else: treated as success. */
const DONE = new Set(["NotCommitted", "AlreadySettled", "NotActive"]);

export interface KeeperTickResult {
  resolved: number;
  expired: number;
  closed: number;
  settled: number;
  waiting: number;
  failed: number;
}

/**
 * Permissionless upkeep: resolve, expire, close and settle. Work is derived from the database on
 * every tick, so nothing is lost when the worker restarts; keeper_attempts spaces out retries.
 */
export class Keepers {
  private readonly feeds: FeedReader;
  private readonly resolveDelay: number;
  private readonly retryDelay: number;
  private readonly batch: number;

  constructor(
    private readonly db: Database,
    private readonly client: PublicClient,
    private readonly sender: TxSender,
    private readonly decryptor: Decryptor,
    private readonly opts: KeeperOptions,
    private readonly log: Logger,
  ) {
    this.feeds = new FeedReader(client, dbRoundCache(db));
    this.resolveDelay = opts.resolveDelay ?? 30;
    this.retryDelay = opts.retryDelay ?? 900;
    this.batch = opts.accumulateBatch ?? 500;
  }

  private c() {
    return { callBook: this.opts.contracts.callBook, escrow: this.opts.contracts.escrow };
  }

  async tick(): Promise<KeeperTickResult> {
    const r: KeeperTickResult = { resolved: 0, expired: 0, closed: 0, settled: 0, waiting: 0, failed: 0 };
    const now = Number((await this.client.getBlock()).timestamp);
    const window = Number(
      await this.client.readContract({ address: this.opts.contracts.config, abi: configAbi, functionName: "resolveWindow" }),
    );
    await this.resolveDue(now, window, r);
    await this.expireDue(now, window, r);
    await this.closeDue(now, r);
    await this.settleDue(now, r);
    await this.gasWatch();
    return r;
  }

  // ---------------------------------------------------------------- calls

  private async resolveDue(now: number, window: number, r: KeeperTickResult): Promise<void> {
    const due = await this.db
      .select({ callId: calls.callId, channelId: calls.channelId, committedAt: calls.committedAt, commitment: calls.commitment, ciphertext: calls.tlockCiphertext, horizon: channels.horizonS })
      .from(calls)
      .innerJoin(channels, eq(calls.channelId, channels.channelId))
      .where(
        and(
          eq(calls.status, "COMMITTED"),
          sql`extract(epoch from ${calls.committedAt}) + ${channels.horizonS} + ${this.resolveDelay} <= ${now}`,
          sql`extract(epoch from ${calls.committedAt}) + ${channels.horizonS} + ${window} >= ${now}`,
        ),
      )
      .limit(200);
    for (const k of due) {
      const target = `call:${k.callId}`;
      if (!(await this.isDue("resolve", target, now))) continue;
      try {
        const outcome = await this.resolveOne(k, now);
        if (outcome === "sent") r.resolved++;
        else if (outcome === "waiting") r.waiting++;
        else r.failed++;
      } catch (e) {
        r.failed++;
        await this.record("resolve", target, now, this.retryDelay, String(e).slice(0, 300));
      }
    }
  }

  private async resolveOne(
    k: { callId: bigint; channelId: bigint; committedAt: Date; commitment: string; ciphertext: string; horizon: number },
    now: number,
  ): Promise<"sent" | "waiting" | "skipped"> {
    const target = `call:${k.callId}`;
    const plaintext = await this.decryptor.decrypt(k.ciphertext as Hex);
    if (plaintext === undefined) {
      await this.record("resolve", target, now, 60, "time-lock not open yet");
      return "waiting";
    }
    let p;
    try {
      p = decodePlaintext(plaintext);
    } catch (e) {
      // A ciphertext that does not open to a valid call is left to expire as UNREVEALED.
      await this.record("resolve", target, now, 86_400 * 30, `invalid plaintext: ${String(e).slice(0, 200)}`);
      return "skipped";
    }
    const commitment = computeCommitment({ chainId: this.opts.chainId, callBook: this.opts.contracts.callBook, channelId: p.channelId, assetId: p.assetId, probUpBps: p.probUpBps, salt: p.salt });
    if (commitment.toLowerCase() !== k.commitment.toLowerCase() || p.channelId !== k.channelId) {
      await this.record("resolve", target, now, 86_400 * 30, "plaintext does not match the commitment");
      return "skipped";
    }
    const [asset] = await this.db
      .select({ feed: assets.feedAddress, maxStartLag: assets.maxStartLagS })
      .from(channelAssets)
      .innerJoin(assets, eq(channelAssets.assetId, assets.assetId))
      .where(and(eq(channelAssets.channelId, k.channelId), eq(channelAssets.assetId, p.assetId.toLowerCase())));
    if (!asset) {
      await this.record("resolve", target, now, 86_400 * 30, "asset is not part of the channel");
      return "skipped";
    }
    const committedAt = BigInt(Math.floor(k.committedAt.getTime() / 1000));
    const horizonEnd = committedAt + BigInt(k.horizon);
    const feed = asset.feed as Address;
    const start = await this.feeds.findRoundAtOrAfter(feed, committedAt);
    if (!start) {
      await this.record("resolve", target, now, this.retryDelay, "no price round after the commit yet");
      return "waiting";
    }
    let endRoundId = 0n;
    const voidByLag = start.updatedAt - committedAt > BigInt(asset.maxStartLag) || start.updatedAt >= horizonEnd;
    if (!voidByLag) {
      const end = await this.feeds.findRoundAtOrAfter(feed, horizonEnd);
      if (!end) {
        await this.record("resolve", target, now, this.retryDelay, "no price round after the horizon yet");
        return "waiting";
      }
      endRoundId = end.roundId;
    }
    const res = await this.sender.send(() =>
      prepareResolve(this.client, this.sender.account, this.c(), { callId: k.callId, assetId: p.assetId, probUpBps: p.probUpBps, salt: p.salt, startRoundId: start.roundId, endRoundId }),
    );
    if (res.ok || DONE.has(res.error ?? "")) {
      await this.clear("resolve", target, res.hash);
      return "sent";
    }
    await this.record("resolve", target, now, this.retryDelay, res.error);
    return "skipped";
  }

  private async expireDue(now: number, window: number, r: KeeperTickResult): Promise<void> {
    const due = await this.db
      .select({ callId: calls.callId })
      .from(calls)
      .innerJoin(channels, eq(calls.channelId, channels.channelId))
      .where(and(eq(calls.status, "COMMITTED"), sql`extract(epoch from ${calls.committedAt}) + ${channels.horizonS} + ${window} + 60 <= ${now}`))
      .limit(200);
    for (const k of due) {
      const target = `call:${k.callId}`;
      if (!(await this.isDue("expire", target, now))) continue;
      const res = await this.sender.send(() => prepareExpire(this.client, this.sender.account, this.c(), k.callId));
      if (res.ok || DONE.has(res.error ?? "")) {
        r.expired++;
        await this.clear("expire", target, res.hash);
      } else {
        r.failed++;
        await this.record("expire", target, now, this.retryDelay, res.error);
      }
    }
  }

  // ---------------------------------------------------------------- subscriptions

  private async closeDue(now: number, r: KeeperTickResult): Promise<void> {
    const due = await this.db
      .select({ subId: subscriptions.subId })
      .from(subscriptions)
      .where(and(eq(subscriptions.state, "ACTIVE"), sql`extract(epoch from ${subscriptions.endTime}) + 10 <= ${now}`))
      .limit(200);
    for (const s of due) {
      const target = `sub:${s.subId}`;
      if (!(await this.isDue("closePeriod", target, now))) continue;
      const res = await this.sender.send(() => prepareClosePeriod(this.client, this.sender.account, this.c(), s.subId));
      if (res.ok || DONE.has(res.error ?? "")) {
        r.closed++;
        await this.clear("closePeriod", target, res.hash);
      } else {
        r.failed++;
        await this.record("closePeriod", target, now, 300, res.error);
      }
    }
  }

  private async settleDue(now: number, r: KeeperTickResult): Promise<void> {
    const due = await this.db
      .select({ subId: subscriptions.subId, channelId: subscriptions.channelId })
      .from(subscriptions)
      .innerJoin(channels, eq(subscriptions.channelId, channels.channelId))
      .where(and(ne(subscriptions.state, "SETTLED"), sql`extract(epoch from ${subscriptions.endTime}) + ${channels.horizonS} + 60 <= ${now}`))
      .limit(100);
    for (const s of due) {
      const target = `sub:${s.subId}`;
      if (!(await this.isDue("settle", target, now))) continue;
      const outcome = await this.settleOne(s.subId, s.channelId, now);
      if (outcome === "settled") r.settled++;
      else if (outcome === "waiting") r.waiting++;
      else r.failed++;
    }
  }

  private async settleOne(subId: bigint, channelId: bigint, now: number): Promise<"settled" | "waiting" | "failed"> {
    const target = `sub:${subId}`;
    for (let i = 0; i < 100; i++) {
      const sub = await getSubscription(this.client, this.opts.contracts.escrow, subId);
      if (!sub) return "failed";
      if (sub.state === "SETTLED") {
        await this.clear("settle", target);
        return "settled";
      }
      if (sub.state === "ACCUMULATING" && sub.cursor === sub.endSeq) {
        const res = await this.sender.send(() => prepareFinalize(this.client, this.sender.account, this.c(), subId));
        if (!res.ok && !DONE.has(res.error ?? "")) {
          await this.record("settle", target, now, this.retryDelay, res.error);
          return "failed";
        }
        continue;
      }
      let endSeq = sub.endSeq;
      if (sub.state !== "ACCUMULATING") {
        const ch = await getChannel(this.client, this.opts.contracts.callBook, channelId);
        endSeq = await findEndSeq(this.client, this.opts.contracts.callBook, channelId, sub.startSeq, ch!.callCount, sub.endTime);
      }
      const res = await this.sender.send(() => prepareAccumulate(this.client, this.sender.account, this.c(), subId, endSeq, this.batch));
      if (!res.ok) {
        const waiting = res.error === "CallNotFinal" || res.error === "TooEarly";
        await this.record("settle", target, now, this.retryDelay, res.error);
        return waiting ? "waiting" : "failed";
      }
    }
    return "failed";
  }

  // ---------------------------------------------------------------- health

  private lowBalanceLogged = false;

  private async gasWatch(): Promise<void> {
    const balance = await this.client.getBalance({ address: this.sender.account.address });
    const eth = Number(formatEther(balance));
    if (eth < this.opts.minBalanceEth) {
      this.log.error({ balanceEth: eth, minEth: this.opts.minBalanceEth, alert: "KEEPER_LOW_BALANCE" }, "keeper balance below minimum");
      this.lowBalanceLogged = true;
    } else if (this.lowBalanceLogged) {
      this.log.info({ balanceEth: eth }, "keeper balance restored");
      this.lowBalanceLogged = false;
    }
  }

  // ---------------------------------------------------------------- retry bookkeeping

  private async isDue(job: string, target: string, now: number): Promise<boolean> {
    const [a] = await this.db
      .select({ next: keeperAttempts.nextAttemptAt })
      .from(keeperAttempts)
      .where(and(eq(keeperAttempts.job, job), eq(keeperAttempts.target, target)));
    return !a || a.next.getTime() / 1000 <= now;
  }

  private async record(job: string, target: string, now: number, delaySeconds: number, error?: string): Promise<void> {
    const next = new Date((now + delaySeconds) * 1000);
    await this.db
      .insert(keeperAttempts)
      .values({ job, target, attempts: 1, nextAttemptAt: next, lastError: error ?? null })
      .onConflictDoUpdate({
        target: [keeperAttempts.job, keeperAttempts.target],
        set: { attempts: sql`${keeperAttempts.attempts} + 1`, nextAttemptAt: next, lastError: error ?? null, updatedAt: new Date() },
      });
    if (error) this.log.debug({ job, target, error }, "keeper will retry");
  }

  private async clear(job: string, target: string, tx?: Hex): Promise<void> {
    await this.db.delete(keeperAttempts).where(and(eq(keeperAttempts.job, job), eq(keeperAttempts.target, target)));
    if (tx) this.log.info({ job, target, tx }, "keeper transaction confirmed");
  }
}

/** Round data never changes once published, so the feed_rounds table caches it forever. */
export function dbRoundCache(db: Database): RoundCache {
  return {
    async get(feed, roundId) {
      const [r] = await db
        .select()
        .from(feedRounds)
        .where(and(eq(feedRounds.feedAddress, feed.toLowerCase()), eq(feedRounds.roundId, roundId)));
      return r ? { roundId: r.roundId, answer: r.answer, updatedAt: BigInt(Math.floor(r.updatedAt.getTime() / 1000)) } : undefined;
    },
    async set(feed, r) {
      if (r.answer < 0n) return;
      await db
        .insert(feedRounds)
        .values({ feedAddress: feed.toLowerCase(), roundId: r.roundId, answer: r.answer, updatedAt: new Date(Number(r.updatedAt) * 1000) })
        .onConflictDoNothing();
    },
  };
}

