import { and, eq, inArray, sql } from "drizzle-orm";
import { assets, calls, channelAssets, channelRecords, channels, deliveries, sellers, settlements, subscriptions, type Database } from "@chronoseal/db";
import { formatChannel, formatSubscription, type AssetRef, type WindowCounts } from "./format.js";

type ChannelRow = typeof channels.$inferSelect;
type SubRow = typeof subscriptions.$inferSelect;

/** Formats channels with their assets, seller names and records in three queries. */
export async function expandChannels(db: Database, rows: ChannelRow[], decimals: number) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.channelId);
  const sellerAddrs = [...new Set(rows.map((r) => r.seller))];
  const [assetRows, sellerRows, recordRows] = await Promise.all([
    db
      .select({ channelId: channelAssets.channelId, assetId: assets.assetId, symbol: assets.symbol, class: assets.class })
      .from(channelAssets)
      .innerJoin(assets, eq(assets.assetId, channelAssets.assetId))
      .where(inArray(channelAssets.channelId, ids)),
    db.select({ address: sellers.address, name: sellers.displayName }).from(sellers).where(inArray(sellers.address, sellerAddrs)),
    db.select().from(channelRecords).where(inArray(channelRecords.channelId, ids)),
  ]);
  const byChannel = new Map<bigint, AssetRef[]>();
  for (const a of assetRows) {
    const list = byChannel.get(a.channelId) ?? [];
    list.push({ assetId: a.assetId, symbol: a.symbol, class: a.class });
    byChannel.set(a.channelId, list);
  }
  const names = new Map(sellerRows.map((s) => [s.address, s.name]));
  const records = new Map(recordRows.map((r) => [r.channelId, r]));
  return rows.map((c) =>
    formatChannel(c, {
      sellerName: names.get(c.seller) ?? null,
      assets: (byChannel.get(c.channelId) ?? []).sort((a, b) => a.assetId.localeCompare(b.assetId)),
      record: records.get(c.channelId),
      decimals,
    }),
  );
}

/** Calls committed inside a subscription's window, with what has been scored and delivered so far. */
export async function windowCounts(db: Database, s: SubRow): Promise<WindowCounts> {
  const [r] = await db
    .select({
      inWindow: sql<number>`count(*)::int`,
      resolved: sql<number>`count(*) filter (where ${calls.status} = 'RESOLVED')::int`,
      scored: sql<number>`count(*) filter (where ${calls.status} in ('RESOLVED','UNREVEALED'))::int`,
      sum: sql<string>`coalesce(sum(${calls.score}) filter (where ${calls.status} in ('RESOLVED','UNREVEALED')), 0)::text`,
    })
    .from(calls)
    .where(and(eq(calls.channelId, s.channelId), sql`${calls.committedAt} >= ${s.startTime} and ${calls.committedAt} < ${s.endTime}`));
  const [d] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(deliveries)
    .where(eq(deliveries.subId, s.subId));
  return { callsInWindow: r?.inWindow ?? 0, callsResolved: r?.resolved ?? 0, scored: r?.scored ?? 0, sumScore: BigInt(r?.sum ?? "0"), deliveriesReceived: d?.n ?? 0 };
}

export async function expandSubscriptions(db: Database, rows: SubRow[], decimals: number) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.subId);
  const chIds = [...new Set(rows.map((r) => r.channelId))];
  const [chs, sts] = await Promise.all([
    db.select({ id: channels.channelId, fps: channels.fullPaySkill }).from(channels).where(inArray(channels.channelId, chIds)),
    db.select().from(settlements).where(inArray(settlements.subId, ids)),
  ]);
  const fps = new Map(chs.map((c) => [c.id, c.fps]));
  const st = new Map(sts.map((s) => [s.subId, s]));
  const out = [];
  for (const s of rows) {
    out.push(formatSubscription(s, { counts: await windowCounts(db, s), fullPaySkill: fps.get(s.channelId) ?? 1, settlement: st.get(s.subId), decimals }));
  }
  return out;
}
