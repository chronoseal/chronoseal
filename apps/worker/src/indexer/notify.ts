import { and, eq, sql } from "drizzle-orm";
import { assets, calls, channels, subscriptions, type Tx } from "@chronoseal/db";
import { emitWebhookEvent, type WebhookEventType } from "@chronoseal/outbound";
import type { StoredEvent } from "./projections.js";

/**
 * Writes webhook outbox rows for a newly indexed event, after its projection has been applied.
 * Only called for live indexing, never during a replay, so history is not re-sent.
 */
export async function notifyEvent(tx: Tx, e: StoredEvent, logIndex: number): Promise<void> {
  const a = e.args;
  const send = async (owners: string[], type: WebhookEventType, data: Record<string, unknown>) => {
    for (const owner of new Set(owners.map((o) => o.toLowerCase()))) {
      await emitWebhookEvent(tx, { owner, type, data, key: `${e.txHash}:${logIndex}:${owner}`, sourceBlock: e.blockNumber, finality: e.finality, at: e.blockTime });
    }
  };
  switch (e.eventName) {
    case "CallResolved":
    case "CallExpired": {
      const callId = BigInt(String(a.callId));
      const [c] = await tx
        .select({ call: calls, symbol: assets.symbol })
        .from(calls)
        .leftJoin(assets, eq(assets.assetId, calls.assetId))
        .where(eq(calls.callId, callId));
      if (!c) return;
      const buyers = await tx
        .select({ buyer: subscriptions.buyer })
        .from(subscriptions)
        .where(and(eq(subscriptions.channelId, c.call.channelId), sql`${c.call.committedAt} >= ${subscriptions.startTime} and ${c.call.committedAt} < ${subscriptions.endTime}`));
      await send(
        buyers.map((b) => b.buyer),
        "call.resolved",
        {
          callId: callId.toString(),
          channelId: c.call.channelId.toString(),
          status: c.call.status,
          symbol: c.symbol,
          probUp: c.call.probUpBps === null ? null : c.call.probUpBps / 10_000,
          outcome: c.call.outcomeUp === null ? null : c.call.outcomeUp ? "UP" : "DOWN",
          score: c.call.score?.toString() ?? null,
          resolveTx: e.txHash,
        },
      );
      return;
    }
    case "Subscribed": {
      const channelId = BigInt(String(a.channelId));
      const [ch] = await tx.select({ seller: channels.seller }).from(channels).where(eq(channels.channelId, channelId));
      await send([String(a.buyer), ...(ch ? [ch.seller] : [])], "subscription.created", {
        subId: String(a.subId),
        channelId: String(a.channelId),
        buyer: String(a.buyer).toLowerCase(),
        price: String(a.price),
        startTime: new Date(Number(a.startTime) * 1000).toISOString(),
        endTime: new Date(Number(a.endTime) * 1000).toISOString(),
      });
      return;
    }
    case "PeriodClosed": {
      const [s] = await tx
        .select({ buyer: subscriptions.buyer, seller: channels.seller })
        .from(subscriptions)
        .innerJoin(channels, eq(channels.channelId, subscriptions.channelId))
        .where(eq(subscriptions.subId, BigInt(String(a.subId))));
      if (s) await send([s.buyer, s.seller], "subscription.period_closed", { subId: String(a.subId), channelId: String(a.channelId) });
      return;
    }
    case "Settled":
      await send([String(a.buyer), String(a.seller)], "subscription.settled", {
        subId: String(a.subId),
        channelId: String(a.channelId),
        n: Number(a.n),
        qWad: String(a.qWad),
        sellerAmount: String(a.sellerAmount),
        feeAmount: String(a.feeAmount),
        refundAmount: String(a.refundAmount),
        settleTx: e.txHash,
      });
      return;
    default:
      return;
  }
}
