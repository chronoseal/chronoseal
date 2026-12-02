import { asc, eq, gte, lte, sql } from "drizzle-orm";
import type { Address, Log, PublicClient } from "viem";
import { escrowAbi, getSubscription } from "@chronoseal/chain";
import {
  calls,
  chainEvents,
  deliveries,
  channelAssets,
  channels,
  indexedBlocks,
  indexerCursor,
  sellers,
  settlements,
  subscriptions,
  assets,
  type Database,
} from "@chronoseal/db";
import type { Logger } from "pino";
import { EventDecoder, type DecodedEvent } from "./decode.js";
import { dropOrphanedWebhookEvents, promoteWebhookEvents } from "@chronoseal/outbound";
import { notifyEvent } from "./notify.js";
import { applyEvent, promoteFinality, type StoredEvent } from "./projections.js";
import type { Tx } from "../types.js";

export interface IndexerOptions {
  contracts: { config: Address; callBook: Address; escrow: Address };
  deploymentBlock: bigint;
  maxRange: number;
  reorgDepth: number;
  /** Used when the RPC does not support the "finalized" block tag. */
  finalityDepthFallback?: number;
}

export interface TickResult {
  fromBlock: bigint;
  toBlock: bigint;
  events: number;
  reorgAt?: bigint;
}

const RANGE_ERRORS = /range|too many|limit|exceed|10000|query returned more/i;

export class Indexer {
  private readonly decoder: EventDecoder;
  private range: number;

  constructor(
    private readonly db: Database,
    private readonly client: PublicClient,
    private readonly opts: IndexerOptions,
    private readonly log: Logger,
  ) {
    this.decoder = new EventDecoder(opts.contracts);
    this.range = opts.maxRange;
  }

  async cursor(): Promise<{ lastBlock: bigint; lastFinalized: bigint } | undefined> {
    const [c] = await this.db.select().from(indexerCursor).where(eq(indexerCursor.id, 1));
    return c ? { lastBlock: c.lastBlock, lastFinalized: c.lastFinalized } : undefined;
  }

  private async finalizedBlock(latest: bigint): Promise<bigint> {
    try {
      const b = await this.client.getBlock({ blockTag: "finalized" });
      if (b.number !== null) return b.number;
    } catch {
      // fall through
    }
    const depth = BigInt(this.opts.finalityDepthFallback ?? this.opts.reorgDepth);
    return latest > depth ? latest - depth : 0n;
  }

  /** Index one batch: detect reorgs, fetch logs up to `latest` in chunks, project, promote finality. */
  async tick(): Promise<TickResult> {
    const latest = await this.client.getBlockNumber({ cacheTime: 0 });
    const finalized = await this.finalizedBlock(latest);
    const reorgAt = await this.detectReorg();
    if (reorgAt !== undefined) {
      this.log.warn({ reorgAt: reorgAt.toString() }, "reorg detected; rolling back and replaying");
      await this.rollback(reorgAt);
    }

    const cur = await this.cursor();
    let from = cur ? cur.lastBlock + 1n : this.opts.deploymentBlock;
    const start = from;
    let total = 0;
    while (from <= latest) {
      const to = from + BigInt(this.range) - 1n < latest ? from + BigInt(this.range) - 1n : latest;
      let logs: Log[];
      try {
        logs = await this.client.getLogs({ address: this.decoder.addresses, fromBlock: from, toBlock: to });
      } catch (e) {
        if (RANGE_ERRORS.test(String(e)) && this.range > 1) {
          this.range = Math.max(1, Math.floor(this.range / 2));
          this.log.info({ range: this.range }, "reducing getLogs range");
          continue;
        }
        throw e;
      }
      const decoded = logs.map((l) => this.decoder.decode(l)).filter((x): x is DecodedEvent => x !== undefined);
      decoded.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
      const times = await this.blockTimes(decoded);
      await this.enrich(decoded);
      const headers = await this.unfinalizedHeaders(to, finalized);

      await this.db.transaction(async (tx) => {
        for (const d of decoded) {
          const stored: StoredEvent = {
            eventName: d.eventName,
            args: d.args,
            blockNumber: d.blockNumber,
            blockTime: times.get(d.blockNumber)!,
            txHash: d.txHash,
            finality: d.blockNumber <= finalized ? "final" : "soft",
          };
          const inserted = await tx
            .insert(chainEvents)
            .values({
              txHash: d.txHash,
              logIndex: d.logIndex,
              blockNumber: d.blockNumber,
              blockHash: d.blockHash,
              blockTime: stored.blockTime,
              contract: d.contract,
              eventName: d.eventName,
              args: d.args,
              finality: stored.finality,
            })
            .onConflictDoNothing()
            .returning({ tx: chainEvents.txHash });
          if (inserted.length) {
            await applyEvent(tx, stored);
            await notifyEvent(tx, stored, d.logIndex);
          }
        }
        for (const h of headers) {
          await tx.insert(indexedBlocks).values(h).onConflictDoUpdate({ target: indexedBlocks.blockNumber, set: h });
        }
        await this.writeCursor(tx, to, finalized);
      });
      total += decoded.length;
      from = to + 1n;
    }

    await this.db.transaction(async (tx) => {
      await tx.update(chainEvents).set({ finality: "final" }).where(sql`${chainEvents.finality} = 'soft' and ${chainEvents.blockNumber} <= ${finalized}`);
      await promoteFinality(tx, finalized);
      await promoteWebhookEvents(tx, finalized);
      await tx.delete(indexedBlocks).where(lte(indexedBlocks.blockNumber, finalized));
      const [c] = await tx.select().from(indexerCursor).where(eq(indexerCursor.id, 1));
      if (c) await this.writeCursor(tx, c.lastBlock, finalized);
    });

    return { fromBlock: start, toBlock: latest, events: total, reorgAt };
  }

  private async writeCursor(tx: Tx, lastBlock: bigint, lastFinalized: bigint): Promise<void> {
    const v = { id: 1, lastBlock, lastFinalized, updatedAt: new Date() };
    await tx.insert(indexerCursor).values(v).onConflictDoUpdate({ target: indexerCursor.id, set: v });
  }

  private async blockTimes(events: DecodedEvent[]): Promise<Map<bigint, Date>> {
    const out = new Map<bigint, Date>();
    for (const n of new Set(events.map((e) => e.blockNumber))) {
      const b = await this.client.getBlock({ blockNumber: n });
      out.set(n, new Date(Number(b.timestamp) * 1000));
    }
    return out;
  }

  /** Adds values that are fixed onchain at the event's block but not in the event itself. */
  private async enrich(events: DecodedEvent[]): Promise<void> {
    for (const e of events) {
      if (e.eventName !== "Subscribed" && e.eventName !== "Accumulated") continue;
      const sub = await getSubscriptionAt(this.client, this.opts.contracts.escrow, BigInt(String(e.args.subId)), e.blockNumber);
      if (!sub) continue;
      if (e.eventName === "Subscribed") {
        e.args._feeBps = sub.feeBps;
        e.args._minCalls = sub.minCalls;
      } else {
        e.args._endSeq = sub.endSeq.toString();
      }
    }
  }

  /** Headers of the last `reorgDepth` blocks of a range that are still above finality. */
  private async unfinalizedHeaders(to: bigint, finalized: bigint) {
    const depth = BigInt(this.opts.reorgDepth);
    const lowest = to - depth + 1n > finalized + 1n ? to - depth + 1n : finalized + 1n;
    const out = [];
    for (let n = lowest; n <= to; n++) {
      const b = await this.client.getBlock({ blockNumber: n });
      out.push({ blockNumber: n, blockHash: b.hash!.toLowerCase(), parentHash: b.parentHash.toLowerCase(), timestamp: new Date(Number(b.timestamp) * 1000) });
    }
    return out;
  }

  /** Returns the lowest stored block whose hash no longer matches the chain, if any. */
  private async detectReorg(): Promise<bigint | undefined> {
    const stored = await this.db.select().from(indexedBlocks).orderBy(asc(indexedBlocks.blockNumber));
    let mismatch: bigint | undefined;
    for (const s of stored) {
      let hash: string | undefined;
      try {
        hash = (await this.client.getBlock({ blockNumber: s.blockNumber })).hash?.toLowerCase();
      } catch {
        hash = undefined;
      }
      if (hash !== s.blockHash) {
        mismatch = s.blockNumber;
        break;
      }
    }
    return mismatch;
  }

  /** Deletes events at or above `block`, rebuilds every projection from the remaining events, rewinds the cursor. */
  async rollback(block: bigint): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(chainEvents).where(gte(chainEvents.blockNumber, block));
      await tx.delete(indexedBlocks).where(gte(indexedBlocks.blockNumber, block));
      await dropOrphanedWebhookEvents(tx, block);
      await replayAll(tx);
      const [c] = await tx.select().from(indexerCursor).where(eq(indexerCursor.id, 1));
      const last = block - 1n;
      await this.writeCursor(tx, last, c && c.lastFinalized < last ? c.lastFinalized : last);
    });
  }
}

/**
 * Rebuilds all projection tables from chain_events, in chain order. Relay deliveries and seller
 * profiles are not chain data, so they are kept and restored wherever their call, subscription or
 * seller still exists afterwards.
 */
export async function replayAll(tx: Tx): Promise<number> {
  const kept = await tx.select().from(deliveries);
  const profiles = await tx
    .select()
    .from(sellers)
    .where(sql`${sellers.displayName} is not null or ${sellers.profileUri} is not null`);
  await tx.delete(deliveries);
  await tx.delete(settlements);
  await tx.execute(sql`delete from channel_records`);
  await tx.delete(subscriptions);
  await tx.delete(calls);
  await tx.delete(channelAssets);
  await tx.delete(channels);
  await tx.delete(sellers);
  await tx.delete(assets);
  const rows = await tx.select().from(chainEvents).orderBy(asc(chainEvents.blockNumber), asc(chainEvents.logIndex));
  for (const r of rows) {
    await applyEvent(tx, {
      eventName: r.eventName,
      args: r.args as StoredEvent["args"],
      blockNumber: r.blockNumber,
      blockTime: r.blockTime,
      txHash: r.txHash,
      finality: r.finality,
    });
  }
  if (kept.length) {
    for (const d of kept) {
      await tx.execute(sql`
        insert into deliveries (call_id, sub_id, buyer, ciphertext, received_at, latency_ms, fetched_at)
        select ${d.callId.toString()}::numeric, ${d.subId.toString()}::numeric, ${d.buyer}, ${d.ciphertext}, ${d.receivedAt}, ${d.latencyMs}, ${d.fetchedAt}
        where exists (select 1 from calls where call_id = ${d.callId.toString()}::numeric)
          and exists (select 1 from subscriptions where sub_id = ${d.subId.toString()}::numeric)`);
    }
  }
  for (const p of profiles) {
    await tx
      .update(sellers)
      .set({ displayName: p.displayName, profileUri: p.profileUri, profileHash: p.profileHash })
      .where(eq(sellers.address, p.address));
  }
  return rows.length;
}

async function getSubscriptionAt(client: PublicClient, escrow: Address, subId: bigint, blockNumber: bigint) {
  try {
    const s = await client.readContract({ address: escrow, abi: escrowAbi, functionName: "subscription", args: [subId], blockNumber });
    return { feeBps: s.feeBps, minCalls: s.minCalls, endSeq: s.endSeq };
  } catch {
    const s = await getSubscription(client, escrow, subId);
    return s ? { feeBps: s.feeBps, minCalls: s.minCalls, endSeq: s.endSeq } : undefined;
  }
}
