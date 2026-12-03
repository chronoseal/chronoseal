import { z } from "zod";
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { assets, calls, channels, feeds as feedTable } from "@chronoseal/db";
import { limit as rateLimit } from "../app.js";
import { decodeCursor, encodeCursor, page } from "../lib/cursor.js";
import { ApiError, notFound } from "../lib/errors.js";
import { formatCall } from "../lib/format.js";
import { expandChannels } from "../lib/queries.js";
import { BoolParam, CallStatus, Cursor, HorizonParam, IsoDate, Limit, PeriodParam, Uint, UintParam, Verdict, many } from "../lib/schemas.js";

const SORTS = ["skill", "calls", "newest", "price", "subscribers", "revenue"] as const;
const VERDICT_RANK = sql`case coalesce(r.verdict, 'INSUFFICIENT') when 'SKILL' then 3 when 'NO_EVIDENCE_OF_SKILL' then 2 when 'INSUFFICIENT' then 1 else 0 end`;
const ORDER: Record<(typeof SORTS)[number], SQL> = {
  skill: sql`${VERDICT_RANK} desc, r.score_ci_low desc nulls last, c.channel_id desc`,
  calls: sql`c.call_count desc, c.channel_id desc`,
  newest: sql`c.channel_id desc`,
  price: sql`c.price asc, c.channel_id asc`,
  subscribers: sql`c.active_subscribers desc, c.channel_id desc`,
  revenue: sql`coalesce(r.seller_revenue, 0) desc, c.channel_id desc`,
};

const AssetFilter = z.string().min(1).max(66);

export const channelRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, kv, store, usdgDecimals } = app.deps;

  async function loadChannel(id: bigint) {
    const [c] = await db.select().from(channels).where(eq(channels.channelId, id));
    if (!c) throw notFound("CHANNEL_NOT_FOUND", `Channel ${id} does not exist.`);
    return c;
  }

  app.get(
    "/v1/channels",
    {
      schema: {
        tags: ["public"],
        summary: "Browse channels",
        querystring: z
          .object({
            asset: many(AssetFilter, 20),
            horizon: HorizonParam.optional(),
            period: PeriodParam.optional(),
            verdict: Verdict.optional(),
            accepting: BoolParam.optional(),
            maxPrice: Uint.optional(),
            sort: z.enum(SORTS).default("skill"),
            limit: Limit(),
            cursor: Cursor,
          })
          .strict(),
      },
    },
    async (req) => {
      const q = req.query;
      const cur = decodeCursor(q.cursor, 2);
      if (cur && cur[0] !== q.sort) throw new ApiError(400, "VALIDATION_FAILED", "The cursor belongs to a different sort order.", { issues: [{ path: ["query", "cursor"], message: "sort mismatch" }] });
      const offset = cur ? Math.max(0, Number(cur[1]) || 0) : 0;
      const where: SQL[] = [sql`true`];
      if (q.asset?.length) {
        const ids = q.asset.filter((a) => /^0x[0-9a-fA-F]{64}$/.test(a)).map((a) => a.toLowerCase());
        const symbols = q.asset.filter((a) => !/^0x[0-9a-fA-F]{64}$/.test(a)).map((a) => a.toUpperCase());
        where.push(sql`exists (select 1 from channel_assets ca join assets a on a.asset_id = ca.asset_id
          where ca.channel_id = c.channel_id and (upper(a.symbol) in ${symbols.length ? sql`(${sql.join(symbols.map((s) => sql`${s}`), sql`, `)})` : sql`(null)`}
            or a.asset_id in ${ids.length ? sql`(${sql.join(ids.map((s) => sql`${s}`), sql`, `)})` : sql`(null)`}))`);
      }
      if (q.horizon !== undefined) where.push(sql`c.horizon_s = ${q.horizon}`);
      if (q.period !== undefined) where.push(sql`c.period_s = ${q.period}`);
      if (q.verdict !== undefined) where.push(sql`coalesce(r.verdict, 'INSUFFICIENT') = ${q.verdict}`);
      if (q.accepting !== undefined) where.push(q.accepting ? sql`(c.accepting and not c.retired and c.active_subscribers < c.max_subscribers)` : sql`not (c.accepting and not c.retired and c.active_subscribers < c.max_subscribers)`);
      if (q.maxPrice !== undefined) where.push(sql`c.price <= ${q.maxPrice}::numeric`);
      const res = await db.execute(sql`
        select c.channel_id::text as id from channels c left join channel_records r on r.channel_id = c.channel_id
        where ${sql.join(where, sql` and `)}
        order by ${ORDER[q.sort]}
        limit ${q.limit + 1} offset ${offset}`);
      const ids = ((Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as { id: string }[]).map((r) => BigInt(r.id));
      const more = ids.length > q.limit;
      const pageIds = ids.slice(0, q.limit);
      const rows = pageIds.length ? await db.select().from(channels).where(inArray(channels.channelId, pageIds)) : [];
      const byId = new Map(rows.map((r) => [r.channelId, r]));
      const data = await expandChannels(db, pageIds.map((id) => byId.get(id)!).filter(Boolean), usdgDecimals);
      return { data, nextCursor: more ? encodeCursor([q.sort, offset + q.limit]) : null };
    },
  );

  const ChannelParams = z.object({ channelId: UintParam });

  app.get("/v1/channels/:channelId", { schema: { tags: ["public"], summary: "Channel detail with its record", params: ChannelParams } }, async (req) => {
    const c = await loadChannel(req.params.channelId);
    const [out] = await expandChannels(db, [c], usdgDecimals);
    return out!;
  });

  app.get(
    "/v1/channels/:channelId/calls",
    {
      schema: {
        tags: ["public"],
        summary: "A channel's calls, sealed and revealed, newest first",
        params: ChannelParams,
        querystring: z
          .object({ status: CallStatus.optional(), asset: AssetFilter.optional(), from: IsoDate.optional(), to: IsoDate.optional(), limit: Limit(), cursor: Cursor })
          .strict(),
      },
    },
    async (req) => {
      const c = await loadChannel(req.params.channelId);
      const q = req.query;
      const cur = decodeCursor(q.cursor, 1);
      const conds: SQL[] = [eq(calls.channelId, c.channelId)];
      if (q.status) conds.push(eq(calls.status, q.status));
      if (q.asset) {
        if (/^0x[0-9a-fA-F]{64}$/.test(q.asset)) conds.push(eq(calls.assetId, q.asset.toLowerCase()));
        else conds.push(sql`${calls.assetId} in (select asset_id from assets where upper(symbol) = ${q.asset.toUpperCase()})`);
      }
      if (q.from) conds.push(sql`${calls.committedAt} >= ${q.from}`);
      if (q.to) conds.push(sql`${calls.committedAt} < ${q.to}`);
      if (cur) conds.push(lt(calls.seq, BigInt(cur[0]!)));
      const rows = await db
        .select({ call: calls, symbol: assets.symbol, priceDecimals: feedTable.decimals })
        .from(calls)
        .leftJoin(assets, eq(assets.assetId, calls.assetId))
        .leftJoin(feedTable, eq(feedTable.address, assets.feedAddress))
        .where(and(...conds))
        .orderBy(desc(calls.seq))
        .limit(q.limit + 1);
      const p = page(rows, q.limit, (r) => [r.call.seq.toString()]);
      return { data: p.data.map((r) => formatCall(r.call, { horizonS: c.horizonS, symbol: r.symbol, priceDecimals: r.priceDecimals })), nextCursor: p.nextCursor };
    },
  );

  app.get(
    "/v1/channels/:channelId/score-series",
    { schema: { tags: ["public"], summary: "Cumulative mean score after each scored call (at most 500 points)", params: ChannelParams } },
    async (req) => {
      const c = await loadChannel(req.params.channelId);
      const rows = await db
        .select({ score: calls.score, at: calls.resolvedAt })
        .from(calls)
        .where(and(eq(calls.channelId, c.channelId), sql`${calls.status} in ('RESOLVED','UNREVEALED')`, sql`${calls.resolvedAt} is not null`))
        .orderBy(asc(calls.resolvedAt), asc(calls.callId));
      return { channelId: c.channelId.toString(), ciMethod: "normal-approximation", data: scoreSeries(rows.map((r) => ({ score: Number(r.score ?? 0n) / 1e6, at: r.at! }))) };
    },
  );

  app.get(
    "/v1/channels/:channelId/export",
    {
      schema: {
        tags: ["public"],
        summary: "Download every scored call of a channel (redirects to a file)",
        params: ChannelParams,
        querystring: z.object({ format: z.enum(["json", "csv"]).default("json") }).strict(),
      },
    },
    async (req, reply) => {
      await rateLimit(req, reply, "export", req.ipHash, 10, 3_600_000, "open");
      const c = await loadChannel(req.params.channelId);
      const fmt = req.query.format;
      const cacheKey = `cache:export:${c.channelId}:${fmt}`;
      let url: string | null = null;
      try {
        url = await kv.get(cacheKey);
      } catch {
        url = null;
      }
      if (!url) {
        const rows = await db
          .select({ call: calls, symbol: assets.symbol })
          .from(calls)
          .leftJoin(assets, eq(assets.assetId, calls.assetId))
          .where(and(eq(calls.channelId, c.channelId), sql`${calls.status} <> 'COMMITTED'`))
          .orderBy(asc(calls.seq));
        const block = req.freshness?.indexedBlock ?? "0";
        const key = `exports/channel-${c.channelId}-${block}.${fmt}`;
        const records = rows.map((r) => exportRow(r.call, r.symbol));
        const body =
          fmt === "json"
            ? JSON.stringify({ channelId: c.channelId.toString(), basedOnBlock: block, calls: records })
            : [EXPORT_COLUMNS.join(","), ...records.map((r) => EXPORT_COLUMNS.map((k) => csvCell(r[k])).join(","))].join("\n") + "\n";
        await store.put(key, body, fmt === "json" ? "application/json" : "text/csv; charset=utf-8");
        url = store.publicUrl(key);
        try {
          await kv.set(cacheKey, url, 10 * 60_000);
        } catch {
          // without the cache the next request rebuilds the file
        }
      }
      return reply.redirect(url, 302);
    },
  );
};

const EXPORT_COLUMNS = [
  "callId",
  "seq",
  "status",
  "commitment",
  "committedAt",
  "assetId",
  "symbol",
  "probUpBps",
  "salt",
  "startRoundId",
  "startAnswer",
  "endRoundId",
  "endAnswer",
  "outcome",
  "score",
  "resolvedAt",
  "commitTx",
  "resolveTx",
] as const;

function exportRow(c: typeof calls.$inferSelect, symbol: string | null): Record<(typeof EXPORT_COLUMNS)[number], string | number | null> {
  return {
    callId: c.callId.toString(),
    seq: c.seq.toString(),
    status: c.status,
    commitment: c.commitment,
    committedAt: c.committedAt.toISOString(),
    assetId: c.assetId,
    symbol,
    probUpBps: c.probUpBps,
    salt: c.salt,
    startRoundId: c.startRoundId?.toString() ?? null,
    startAnswer: c.startAnswer?.toString() ?? null,
    endRoundId: c.endRoundId?.toString() ?? null,
    endAnswer: c.endAnswer?.toString() ?? null,
    outcome: c.outcomeUp === null ? null : c.outcomeUp ? "UP" : "DOWN",
    score: c.score?.toString() ?? null,
    resolvedAt: c.resolvedAt?.toISOString() ?? null,
    commitTx: c.commitTx,
    resolveTx: c.resolveTx,
  };
}

/** CSV cell; neutralises leading formula characters so spreadsheets never evaluate a value. */
export function csvCell(v: string | number | null): string {
  if (v === null) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Running mean with a normal-approximation 95% interval, downsampled to at most `max` points. */
export function scoreSeries(points: { score: number; at: Date }[], max = 500) {
  const out: { at: string; resolvedCount: number; meanScore: number; ciLow: number | null; ciHigh: number | null }[] = [];
  let n = 0;
  let mean = 0;
  let m2 = 0;
  for (const p of points) {
    n++;
    const d = p.score - mean;
    mean += d / n;
    m2 += d * (p.score - mean);
    const se = n > 1 ? Math.sqrt(m2 / (n - 1) / n) : null;
    out.push({ at: p.at.toISOString(), resolvedCount: n, meanScore: mean, ciLow: se === null ? null : mean - 1.96 * se, ciHigh: se === null ? null : mean + 1.96 * se });
  }
  if (out.length <= max) return out;
  const step = (out.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => out[Math.round(i * step)]!);
}
