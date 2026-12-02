import { and, eq, lte, sql } from "drizzle-orm";
import { assets, calls, channelAssets, channels, sellers, settlements, subscriptions } from "@chronoseal/db";
import type { Json } from "./decode.js";
import { parseTlockRound } from "../decrypt.js";
import type { Hex } from "viem";
import type { Tx } from "../types.js";

/** One stored chain event, as read back from chain_events. */
export interface StoredEvent {
  eventName: string;
  args: Record<string, Json>;
  blockNumber: bigint;
  blockTime: Date;
  txHash: string;
  finality: "soft" | "final";
}

const ASSET_CLASSES = ["CRYPTO", "STOCK"] as const;
const CALL_STATUSES = ["NONE", "COMMITTED", "RESOLVED", "VOID", "UNREVEALED"] as const;

const s = (v: Json | undefined): string => String(v ?? "");
const n = (v: Json | undefined): number => Number(v ?? 0);
const b = (v: Json | undefined): bigint => BigInt(String(v ?? "0"));

/**
 * Applies one event to the domain tables. Every handler is idempotent and depends only on the
 * event and earlier events, so a full replay of chain_events rebuilds identical tables.
 */
export async function applyEvent(tx: Tx, e: StoredEvent): Promise<void> {
  const a = e.args;
  switch (e.eventName) {
    case "AssetSet": {
      const values = {
        assetId: s(a.assetId),
        class: ASSET_CLASSES[n(a.class_)] ?? "CRYPTO",
        feedAddress: s(a.feed),
        tokenAddress: s(a.token),
        maxStartLagS: n(a.maxStartLag),
        enabled: a.enabled === true,
        updatedAt: e.blockTime,
      };
      await tx.insert(assets).values(values).onConflictDoUpdate({ target: assets.assetId, set: values });
      return;
    }
    case "AssetEnabledSet": {
      const disabledAt = b(a.disabledAt);
      await tx
        .update(assets)
        .set({ enabled: a.enabled === true, disabledAt: disabledAt === 0n ? null : new Date(Number(disabledAt) * 1000), updatedAt: e.blockTime })
        .where(eq(assets.assetId, s(a.assetId)));
      return;
    }
    case "ChannelCreated": {
      const seller = s(a.seller);
      await tx.insert(sellers).values({ address: seller, firstSeenAt: e.blockTime }).onConflictDoNothing();
      const channelId = b(a.channelId);
      const values = {
        channelId,
        seller,
        horizonS: n(a.horizon),
        periodS: n(a.periodLength),
        maxCallsPerDay: n(a.maxCallsPerDay),
        maxSubscribers: n(a.maxSubscribers),
        price: b(a.pricePerPeriod),
        fullPaySkill: n(a.fullPaySkill),
        accepting: true,
        retired: false,
        metadataUri: s(a.metadataURI),
        metadataHash: s(a.metadataHash),
        metadataStatus: "pending" as const,
        createdBlock: e.blockNumber,
        createdAt: e.blockTime,
        finality: e.finality,
      };
      await tx.insert(channels).values(values).onConflictDoNothing();
      const ids = (a.assetIds as Json[] | undefined) ?? [];
      if (ids.length) await tx.insert(channelAssets).values(ids.map((id) => ({ channelId, assetId: s(id) }))).onConflictDoNothing();
      return;
    }
    case "ChannelPriceSet":
      await tx.update(channels).set({ price: b(a.price) }).where(eq(channels.channelId, b(a.channelId)));
      return;
    case "ChannelAcceptingSet":
      await tx.update(channels).set({ accepting: a.accepting === true }).where(eq(channels.channelId, b(a.channelId)));
      return;
    case "ChannelMetadataSet":
      await tx
        .update(channels)
        .set({ metadataUri: s(a.uri), metadataHash: s(a.hash), metadata: null, metadataStatus: "pending" })
        .where(eq(channels.channelId, b(a.channelId)));
      return;
    case "ChannelRetired":
      await tx.update(channels).set({ retired: true, accepting: false }).where(eq(channels.channelId, b(a.channelId)));
      return;
    case "ChannelSubscribersChanged":
      await tx.update(channels).set({ activeSubscribers: n(a.activeSubscribers) }).where(eq(channels.channelId, b(a.channelId)));
      return;
    case "CallCommitted": {
      const channelId = b(a.channelId);
      const seq = b(a.seq);
      const ciphertext = s(a.tlockCiphertext) as Hex;
      await tx
        .insert(calls)
        .values({
          callId: b(a.callId),
          channelId,
          seq,
          seller: s(a.seller),
          commitment: s(a.commitment),
          tlockCiphertext: ciphertext,
          tlockRound: parseTlockRound(ciphertext) ?? null,
          committedAt: e.blockTime,
          committedBlock: e.blockNumber,
          commitTx: e.txHash,
          status: "COMMITTED",
          finality: e.finality,
        })
        .onConflictDoNothing();
      await tx
        .update(channels)
        .set({ callCount: sql`greatest(${channels.callCount}, ${seq + 1n})` })
        .where(eq(channels.channelId, channelId));
      return;
    }
    case "CallResolved": {
      const status = CALL_STATUSES[n(a.status)] ?? "RESOLVED";
      const start = b(a.startAnswer);
      const end = b(a.endAnswer);
      await tx
        .update(calls)
        .set({
          status: status as "RESOLVED" | "VOID",
          assetId: s(a.assetId),
          probUpBps: n(a.probUpBps),
          salt: s(a.salt),
          startRoundId: b(a.startRoundId),
          endRoundId: b(a.endRoundId),
          startAnswer: start > 0n ? start : null,
          endAnswer: end > 0n ? end : null,
          outcomeUp: status === "RESOLVED" ? end > start : null,
          score: b(a.score),
          resolvedAt: e.blockTime,
          resolveTx: e.txHash,
        })
        .where(eq(calls.callId, b(a.callId)));
      return;
    }
    case "CallExpired": {
      const status = CALL_STATUSES[n(a.status)] ?? "UNREVEALED";
      await tx
        .update(calls)
        .set({ status: status as "UNREVEALED" | "VOID", score: b(a.score), resolvedAt: e.blockTime, resolveTx: e.txHash })
        .where(eq(calls.callId, b(a.callId)));
      return;
    }
    case "Subscribed": {
      await tx
        .insert(subscriptions)
        .values({
          subId: b(a.subId),
          channelId: b(a.channelId),
          buyer: s(a.buyer),
          deliveryKey: s(a.deliveryKey),
          price: b(a.price),
          feeBps: n(a._feeBps),
          minCalls: n(a._minCalls),
          startTime: new Date(n(a.startTime) * 1000),
          endTime: new Date(n(a.endTime) * 1000),
          startSeq: b(a.startSeq),
          state: "ACTIVE",
          subscribeTx: e.txHash,
          finality: e.finality,
        })
        .onConflictDoNothing();
      return;
    }
    case "DeliveryKeySet":
      await tx.update(subscriptions).set({ deliveryKey: s(a.deliveryKey) }).where(eq(subscriptions.subId, b(a.subId)));
      return;
    case "PeriodClosed":
      await tx
        .update(subscriptions)
        .set({ state: "CLOSED" })
        .where(and(eq(subscriptions.subId, b(a.subId)), eq(subscriptions.state, "ACTIVE")));
      return;
    case "Accumulated":
      await tx
        .update(subscriptions)
        .set({ state: "ACCUMULATING", endSeq: a._endSeq === undefined ? undefined : b(a._endSeq) })
        .where(and(eq(subscriptions.subId, b(a.subId)), sql`${subscriptions.state} in ('ACTIVE','CLOSED')`));
      return;
    case "Settled": {
      const subId = b(a.subId);
      await tx.update(subscriptions).set({ state: "SETTLED" }).where(eq(subscriptions.subId, subId));
      await tx
        .insert(settlements)
        .values({
          subId,
          n: n(a.n),
          sumScore: s(a.sumScore),
          qWad: b(a.qWad),
          sellerAmount: b(a.sellerAmount),
          feeAmount: b(a.feeAmount),
          refundAmount: b(a.refundAmount),
          settledAt: e.blockTime,
          settleTx: e.txHash,
          finality: e.finality,
        })
        .onConflictDoNothing();
      return;
    }
    default:
      // Parameter, treasury, escrow-wiring and ownership events are archived in chain_events only.
      return;
  }
}

/** Marks projection rows final once their source block is at or below the finalized block. */
export async function promoteFinality(tx: Tx, finalized: bigint): Promise<void> {
  await tx.update(channels).set({ finality: "final" }).where(and(eq(channels.finality, "soft"), lte(channels.createdBlock, finalized)));
  await tx.update(calls).set({ finality: "final" }).where(and(eq(calls.finality, "soft"), lte(calls.committedBlock, finalized)));
  await tx.execute(sql`
    update subscriptions set finality = 'final'
    where finality = 'soft' and subscribe_tx in (
      select tx_hash from chain_events where event_name = 'Subscribed' and block_number <= ${finalized})`);
  await tx.execute(sql`
    update settlements set finality = 'final'
    where finality = 'soft' and settle_tx in (
      select tx_hash from chain_events where event_name = 'Settled' and block_number <= ${finalized})`);
}
