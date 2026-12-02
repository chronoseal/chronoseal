import { z } from "zod";
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { auditLog, calls, channels, chainEvents, deliveries, sessions, settlements, subscriptions } from "@chronoseal/db";
import { requireSession } from "../app.js";
import { decodeCursor, page } from "../lib/cursor.js";
import { notFound } from "../lib/errors.js";
import { formatSettlement, iso, usdg } from "../lib/format.js";
import { expandChannels, expandSubscriptions } from "../lib/queries.js";
import { Cursor, IsoDate, Limit, SubState, Uint, UintParam } from "../lib/schemas.js";

export const meRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, usdgDecimals } = app.deps;

  // ------------------------------------------------------------------ buyer

  app.get(
    "/v1/me/subscriptions",
    { schema: { tags: ["me"], summary: "Your subscriptions, newest first", querystring: z.object({ state: SubState.optional(), limit: Limit(), cursor: Cursor }).strict() } },
    async (req) => {
      const s = requireSession(req);
      const cur = decodeCursor(req.query.cursor, 1);
      const conds: SQL[] = [eq(subscriptions.buyer, s.address)];
      if (req.query.state) conds.push(eq(subscriptions.state, req.query.state));
      if (cur) conds.push(lt(subscriptions.subId, BigInt(cur[0]!)));
      const rows = await db.select().from(subscriptions).where(and(...conds)).orderBy(desc(subscriptions.subId)).limit(req.query.limit + 1);
      const p = page(rows, req.query.limit, (r) => [r.subId.toString()]);
      return { data: await expandSubscriptions(db, p.data, usdgDecimals), nextCursor: p.nextCursor };
    },
  );

  app.get(
    "/v1/me/subscriptions/:subId",
    { schema: { tags: ["me"], summary: "One of your subscriptions with its projection and settlement", params: z.object({ subId: UintParam }) } },
    async (req) => {
      const s = requireSession(req);
      const [row] = await db
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.subId, req.params.subId), eq(subscriptions.buyer, s.address)));
      if (!row) throw notFound("SUBSCRIPTION_NOT_FOUND", `Subscription ${req.params.subId} is not one of yours.`);
      const [out] = await expandSubscriptions(db, [row], usdgDecimals);
      return out!;
    },
  );

  app.get(
    "/v1/me/deliveries",
    {
      schema: {
        tags: ["me"],
        summary: "Sealed calls delivered to you, oldest first",
        description: "Each ciphertext is a sealed box to your subscription's delivery key. Marks returned rows as fetched.",
        querystring: z.object({ subId: Uint.optional(), since: IsoDate.optional(), limit: Limit(), cursor: Cursor }).strict(),
      },
    },
    async (req) => {
      const s = requireSession(req);
      const q = req.query;
      const cur = decodeCursor(q.cursor, 3);
      const conds: SQL[] = [eq(deliveries.buyer, s.address)];
      if (q.subId) conds.push(eq(deliveries.subId, BigInt(q.subId)));
      if (q.since) conds.push(gt(deliveries.receivedAt, q.since));
      if (cur) {
        const at = new Date(cur[0]!);
        const callId = BigInt(cur[1]!);
        const subId = BigInt(cur[2]!);
        conds.push(sql`(${deliveries.receivedAt}, ${deliveries.callId}, ${deliveries.subId}) > (${at}, ${callId.toString()}::numeric, ${subId.toString()}::numeric)`);
      }
      const rows = await db
        .select({ d: deliveries, commitment: calls.commitment, committedAt: calls.committedAt, channelId: calls.channelId })
        .from(deliveries)
        .innerJoin(calls, eq(calls.callId, deliveries.callId))
        .where(and(...conds))
        .orderBy(asc(deliveries.receivedAt), asc(deliveries.callId), asc(deliveries.subId))
        .limit(q.limit + 1);
      const p = page(rows, q.limit, (r) => [r.d.receivedAt.toISOString(), r.d.callId.toString(), r.d.subId.toString()]);
      const unfetched = p.data.filter((r) => r.d.fetchedAt === null);
      if (unfetched.length) {
        const now = app.now();
        for (const r of unfetched) {
          await db
            .update(deliveries)
            .set({ fetchedAt: now })
            .where(and(eq(deliveries.callId, r.d.callId), eq(deliveries.subId, r.d.subId), eq(deliveries.buyer, s.address), isNull(deliveries.fetchedAt)));
        }
      }
      return {
        data: p.data.map((r) => ({
          callId: r.d.callId.toString(),
          subId: r.d.subId.toString(),
          channelId: r.channelId.toString(),
          ciphertext: r.d.ciphertext ? r.d.ciphertext.toString("base64") : null,
          receivedAt: iso(r.d.receivedAt),
          commitment: r.commitment,
          committedAt: iso(r.committedAt),
        })),
        nextCursor: p.nextCursor,
      };
    },
  );

  // ------------------------------------------------------------------ seller

  app.get("/v1/me/channels", { schema: { tags: ["me"], summary: "Your channels with delivery health" } }, async (req) => {
    const s = requireSession(req);
    const rows = await db.select().from(channels).where(eq(channels.seller, s.address)).orderBy(desc(channels.channelId));
    const formatted = await expandChannels(db, rows, usdgDecimals);
    const data = [];
    for (let i = 0; i < rows.length; i++) {
      data.push({ ...formatted[i]!, delivery: summarize(await deliveryStatus(rows[i]!.channelId)) });
    }
    return { data };
  });

  app.get(
    "/v1/me/channels/:channelId/delivery-status",
    { schema: { tags: ["me"], summary: "Per open subscription: calls owed, delivered and missing", params: z.object({ channelId: UintParam }) } },
    async (req) => {
      const s = requireSession(req);
      const [c] = await db
        .select()
        .from(channels)
        .where(and(eq(channels.channelId, req.params.channelId), eq(channels.seller, s.address)));
      if (!c) throw notFound("CHANNEL_NOT_FOUND", `Channel ${req.params.channelId} is not one of yours.`);
      const subs = await deliveryStatus(c.channelId);
      return { channelId: c.channelId.toString(), subscriptions: subs, ...summarize(subs) };
    },
  );

  /** Expected pairs are every call committed inside each open subscription's window. */
  async function deliveryStatus(channelId: bigint) {
    const subs = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.channelId, channelId), inArray(subscriptions.state, ["ACTIVE", "CLOSED"])))
      .orderBy(asc(subscriptions.subId));
    const out = [];
    for (const sub of subs) {
      const owed = await db
        .select({ callId: calls.callId, delivered: deliveries.receivedAt })
        .from(calls)
        .leftJoin(deliveries, and(eq(deliveries.callId, calls.callId), eq(deliveries.subId, sub.subId)))
        .where(and(eq(calls.channelId, channelId), sql`${calls.committedAt} >= ${sub.startTime} and ${calls.committedAt} < ${sub.endTime}`))
        .orderBy(asc(calls.seq));
      const delivered = owed.filter((o) => o.delivered !== null);
      const last = delivered.reduce<Date | null>((a, o) => (a === null || o.delivered! > a ? o.delivered! : a), null);
      out.push({
        subId: sub.subId.toString(),
        buyer: sub.buyer,
        deliveryKey: sub.deliveryKey,
        state: sub.state,
        startTime: iso(sub.startTime),
        endTime: iso(sub.endTime),
        expected: owed.length,
        delivered: delivered.length,
        lastDeliveryAt: iso(last),
        missingCallIds: owed.filter((o) => o.delivered === null).slice(0, 200).map((o) => o.callId.toString()),
      });
    }
    return out;
  }

  function summarize(subs: { expected: number; delivered: number }[]) {
    const expected = subs.reduce((a, s) => a + s.expected, 0);
    const delivered = subs.reduce((a, s) => a + s.delivered, 0);
    return { openSubscriptions: subs.length, expected, delivered, completeness: expected ? delivered / expected : null };
  }

  app.get(
    "/v1/me/earnings",
    { schema: { tags: ["me"], summary: "Settlements of subscriptions to your channels", querystring: z.object({ limit: Limit(), cursor: Cursor }).strict() } },
    async (req) => {
      const s = requireSession(req);
      const cur = decodeCursor(req.query.cursor, 1);
      const conds: SQL[] = [eq(channels.seller, s.address)];
      if (cur) conds.push(lt(settlements.subId, BigInt(cur[0]!)));
      const rows = await db
        .select({ st: settlements, channelId: subscriptions.channelId, buyer: subscriptions.buyer, price: subscriptions.price })
        .from(settlements)
        .innerJoin(subscriptions, eq(subscriptions.subId, settlements.subId))
        .innerJoin(channels, eq(channels.channelId, subscriptions.channelId))
        .where(and(...conds))
        .orderBy(desc(settlements.subId))
        .limit(req.query.limit + 1);
      const [t] = await db
        .select({
          n: sql<number>`count(*)::int`,
          seller: sql<string>`coalesce(sum(${settlements.sellerAmount}), 0)::text`,
          fees: sql<string>`coalesce(sum(${settlements.feeAmount}), 0)::text`,
          refunds: sql<string>`coalesce(sum(${settlements.refundAmount}), 0)::text`,
        })
        .from(settlements)
        .innerJoin(subscriptions, eq(subscriptions.subId, settlements.subId))
        .innerJoin(channels, eq(channels.channelId, subscriptions.channelId))
        .where(eq(channels.seller, s.address));
      const [held] = await db
        .select({ v: sql<string>`coalesce(sum(${subscriptions.price}), 0)::text` })
        .from(subscriptions)
        .innerJoin(channels, eq(channels.channelId, subscriptions.channelId))
        .where(and(eq(channels.seller, s.address), sql`${subscriptions.state} <> 'SETTLED'`));
      const p = page(rows, req.query.limit, (r) => [r.st.subId.toString()]);
      return {
        totals: {
          settled: t?.n ?? 0,
          sellerAmount: usdg(BigInt(t?.seller ?? "0"), usdgDecimals),
          feeAmount: usdg(BigInt(t?.fees ?? "0"), usdgDecimals),
          refundAmount: usdg(BigInt(t?.refunds ?? "0"), usdgDecimals),
          inEscrow: usdg(BigInt(held?.v ?? "0"), usdgDecimals),
        },
        data: p.data.map((r) => ({ subId: r.st.subId.toString(), channelId: r.channelId.toString(), buyer: r.buyer, price: usdg(r.price, usdgDecimals), ...formatSettlement(r.st, usdgDecimals)! })),
        nextCursor: p.nextCursor,
      };
    },
  );

  app.get(
    "/v1/me/activity",
    { schema: { tags: ["me"], summary: "Onchain events involving your address, newest first", querystring: z.object({ limit: Limit(), cursor: Cursor }).strict() } },
    async (req) => {
      const s = requireSession(req);
      const cur = decodeCursor(req.query.cursor, 2);
      const a = s.address;
      const mine = or(
        sql`lower(${chainEvents.args}->>'seller') = ${a}`,
        sql`lower(${chainEvents.args}->>'buyer') = ${a}`,
        sql`(${chainEvents.eventName} in ('ChannelPriceSet','ChannelAcceptingSet','ChannelMetadataSet','ChannelRetired','CallResolved','CallExpired')
             and (${chainEvents.args}->>'channelId')::numeric in (select channel_id from channels where seller = ${a}))`,
        sql`(${chainEvents.eventName} in ('PeriodClosed','Accumulated','DeliveryKeySet')
             and (${chainEvents.args}->>'subId')::numeric in (select sub_id from subscriptions where buyer = ${a}))`,
      )!;
      const conds: SQL[] = [mine];
      if (cur) conds.push(sql`(${chainEvents.blockNumber}, ${chainEvents.logIndex}) < (${BigInt(cur[0]!)}, ${Number(cur[1])})`);
      const rows = await db
        .select()
        .from(chainEvents)
        .where(and(...conds))
        .orderBy(desc(chainEvents.blockNumber), desc(chainEvents.logIndex))
        .limit(req.query.limit + 1);
      const p = page(rows, req.query.limit, (r) => [r.blockNumber.toString(), r.logIndex]);
      return {
        data: p.data.map((e) => ({
          event: e.eventName,
          contract: e.contract,
          args: publicArgs(e.args as Record<string, unknown>),
          txHash: e.txHash,
          logIndex: e.logIndex,
          blockNumber: e.blockNumber.toString(),
          at: iso(e.blockTime),
          finality: e.finality,
        })),
        nextCursor: p.nextCursor,
      };
    },
  );

  // ------------------------------------------------------------------ sessions

  app.get("/v1/me/sessions", { schema: { tags: ["me"], summary: "Your active sessions" } }, async (req) => {
    const s = requireSession(req);
    const rows = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.address, s.address), isNull(sessions.revokedAt), gt(sessions.expiresAt, app.now())))
      .orderBy(desc(sessions.createdAt));
    return {
      data: rows.map((r) => ({ id: r.id, kind: r.kind, createdAt: iso(r.createdAt), expiresAt: iso(r.expiresAt), userAgent: r.userAgent, current: r.id === s.id })),
    };
  });

  app.delete(
    "/v1/me/sessions/:id",
    { schema: { tags: ["me"], summary: "Revoke one of your sessions", params: z.object({ id: z.string().regex(/^[0-9a-f]{64}$/) }) } },
    async (req) => {
      const s = requireSession(req);
      const now = app.now();
      const rows = await db
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.id, req.params.id), eq(sessions.address, s.address), isNull(sessions.revokedAt)))
        .returning({ id: sessions.id });
      if (!rows.length) throw notFound("SESSION_NOT_FOUND", "No such active session.");
      await db.insert(auditLog).values({ actor: s.address, action: "session.revoke", target: req.params.id.slice(0, 16), ipHash: req.ipHash, at: now });
      return { ok: true };
    },
  );
};

/** Event arguments without internal enrichment fields. */
function publicArgs(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).filter(([k]) => !k.startsWith("_")));
}
