import { and, eq, gte, lt, sql } from "drizzle-orm";
import { calls, channelRecords, channels, indexerCursor, protocolStatsDaily, settlements, subscriptions, type Database } from "@chronoseal/db";
import { computeRecord } from "./records.js";

/** Recomputes channel_records for every channel. Deterministic for a given set of indexed calls. */
export async function recomputeRecords(db: Database, at: Date = new Date()): Promise<number> {
  const [cursor] = await db.select().from(indexerCursor).where(eq(indexerCursor.id, 1));
  const basedOnBlock = cursor?.lastBlock ?? 0n;
  const chans = await db.select({ channelId: channels.channelId, active: channels.activeSubscribers }).from(channels);
  for (const ch of chans) {
    const rows = await db
      .select({ status: calls.status, probUpBps: calls.probUpBps, outcomeUp: calls.outcomeUp, score: calls.score })
      .from(calls)
      .where(eq(calls.channelId, ch.channelId));
    const rec = computeRecord(ch.channelId, rows);
    const [money] = await db
      .select({
        settled: sql<number>`count(*)::int`,
        revenue: sql<string>`coalesce(sum(${settlements.sellerAmount}), 0)::text`,
        refunds: sql<string>`coalesce(sum(${settlements.refundAmount}), 0)::text`,
      })
      .from(settlements)
      .innerJoin(subscriptions, eq(settlements.subId, subscriptions.subId))
      .where(eq(subscriptions.channelId, ch.channelId));
    const delivery = await deliveryStats(db, ch.channelId);
    const values = {
      channelId: ch.channelId,
      ...rec,
      deliveryLatencyP50Ms: delivery.p50,
      deliveryLatencyP95Ms: delivery.p95,
      deliveryCompleteness: delivery.completeness,
      subscribersActive: ch.active,
      subscriptionsSettled: money?.settled ?? 0,
      sellerRevenue: BigInt(money?.revenue ?? "0"),
      buyerRefunds: BigInt(money?.refunds ?? "0"),
      computedAt: at,
      basedOnBlock,
    };
    await db.insert(channelRecords).values(values).onConflictDoUpdate({ target: channelRecords.channelId, set: values });
  }
  return chans.length;
}

/** Latency percentiles and completeness (delivered pairs / expected pairs) from relay data. */
async function deliveryStats(db: Database, channelId: bigint): Promise<{ p50: number | null; p95: number | null; completeness: number | null }> {
  const r = await db.execute(sql`
    with expected as (
      select c.call_id, s.sub_id
      from calls c
      join subscriptions s on s.channel_id = c.channel_id
       and c.committed_at >= s.start_time and c.committed_at < s.end_time
      where c.channel_id = ${channelId}
    )
    select
      (select count(*) from expected)::int as expected,
      (select count(*) from deliveries d join expected e on e.call_id = d.call_id and e.sub_id = d.sub_id)::int as delivered,
      (select percentile_cont(0.5) within group (order by d.latency_ms) from deliveries d join calls c on c.call_id = d.call_id where c.channel_id = ${channelId}) as p50,
      (select percentile_cont(0.95) within group (order by d.latency_ms) from deliveries d join calls c on c.call_id = d.call_id where c.channel_id = ${channelId}) as p95`);
  const row = ((r as unknown as { rows?: Record<string, unknown>[] }).rows ?? (r as unknown as Record<string, unknown>[]))[0] ?? {};
  const expected = Number(row.expected ?? 0);
  const delivered = Number(row.delivered ?? 0);
  return {
    p50: row.p50 === null || row.p50 === undefined ? null : Math.round(Number(row.p50)),
    p95: row.p95 === null || row.p95 === undefined ? null : Math.round(Number(row.p95)),
    completeness: expected === 0 ? null : delivered / expected,
  };
}

/** Recomputes one UTC day of protocol totals. */
export async function recomputeDay(db: Database, day: Date): Promise<void> {
  const start = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
  const end = new Date(start.getTime() + 86_400_000);
  const count = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const committed = await count(db.select({ n: sql<number>`count(*)::int` }).from(calls).where(and(gte(calls.committedAt, start), lt(calls.committedAt, end))));
  const resolved = await count(
    db.select({ n: sql<number>`count(*)::int` }).from(calls).where(and(gte(calls.resolvedAt, start), lt(calls.resolvedAt, end), eq(calls.status, "RESOLVED"))),
  );
  const subsNew = await count(db.select({ n: sql<number>`count(*)::int` }).from(subscriptions).where(and(gte(subscriptions.startTime, start), lt(subscriptions.startTime, end))));
  const [escrowed] = await db
    .select({ v: sql<string>`coalesce(sum(${subscriptions.price}), 0)::text` })
    .from(subscriptions)
    .where(and(gte(subscriptions.startTime, start), lt(subscriptions.startTime, end)));
  const [paid] = await db
    .select({
      seller: sql<string>`coalesce(sum(${settlements.sellerAmount}), 0)::text`,
      refund: sql<string>`coalesce(sum(${settlements.refundAmount}), 0)::text`,
      fee: sql<string>`coalesce(sum(${settlements.feeAmount}), 0)::text`,
    })
    .from(settlements)
    .where(and(gte(settlements.settledAt, start), lt(settlements.settledAt, end)));
  const activeChannels = await count(
    db.select({ n: sql<number>`count(distinct ${calls.channelId})::int` }).from(calls).where(and(gte(calls.committedAt, start), lt(calls.committedAt, end))),
  );
  const activeBuyers = await count(
    db
      .select({ n: sql<number>`count(distinct ${subscriptions.buyer})::int` })
      .from(subscriptions)
      .where(and(lt(subscriptions.startTime, end), gte(subscriptions.endTime, start))),
  );
  const values = {
    day: start.toISOString().slice(0, 10),
    callsCommitted: committed,
    callsResolved: resolved,
    subscriptionsNew: subsNew,
    usdgEscrowed: BigInt(escrowed?.v ?? "0"),
    usdgToSellers: BigInt(paid?.seller ?? "0"),
    usdgRefunded: BigInt(paid?.refund ?? "0"),
    usdgFees: BigInt(paid?.fee ?? "0"),
    activeChannels,
    activeBuyers,
  };
  await db.insert(protocolStatsDaily).values(values).onConflictDoUpdate({ target: protocolStatsDaily.day, set: values });
}
