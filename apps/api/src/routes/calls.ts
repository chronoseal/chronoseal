import { z } from "zod";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import type { Address as Addr } from "viem";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { FeedReader } from "@chronoseal/chain";
import { assets, calls, channelAssets, channels, corporateActions, feedRoundCache, feeds as feedTable } from "@chronoseal/db";
import { ApiError, notFound } from "../lib/errors.js";
import { formatCall } from "../lib/format.js";
import { CallStatus, Hex32, Limit, UintParam } from "../lib/schemas.js";

export const callRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, client } = app.deps;
  const feeds = new FeedReader(client, feedRoundCache(db));

  app.get(
    "/v1/calls",
    {
      schema: {
        tags: ["public"],
        summary: "Latest calls across all channels, newest first",
        querystring: z.object({ status: CallStatus.optional(), limit: Limit(50, 20) }).strict(),
      },
    },
    async (req) => {
      const rows = await db
        .select({ call: calls, horizonS: channels.horizonS, symbol: assets.symbol, priceDecimals: feedTable.decimals, metadata: channels.metadata, metadataStatus: channels.metadataStatus })
        .from(calls)
        .innerJoin(channels, eq(channels.channelId, calls.channelId))
        .leftJoin(assets, eq(assets.assetId, calls.assetId))
        .leftJoin(feedTable, eq(feedTable.address, assets.feedAddress))
        .where(req.query.status ? eq(calls.status, req.query.status) : undefined)
        .orderBy(desc(calls.committedAt), desc(calls.callId))
        .limit(req.query.limit);
      return {
        data: rows.map((r) => ({
          ...formatCall(r.call, { horizonS: r.horizonS, symbol: r.symbol, priceDecimals: r.priceDecimals }),
          channel: { name: channelName(r.metadata, r.metadataStatus), horizonSeconds: r.horizonS },
        })),
      };
    },
  );

  const CallParams = z.object({ callId: UintParam });

  async function loadCall(callId: bigint) {
    const [r] = await db
      .select({ call: calls, horizonS: channels.horizonS, symbol: assets.symbol, priceDecimals: feedTable.decimals })
      .from(calls)
      .innerJoin(channels, eq(channels.channelId, calls.channelId))
      .leftJoin(assets, eq(assets.assetId, calls.assetId))
      .leftJoin(feedTable, eq(feedTable.address, assets.feedAddress))
      .where(eq(calls.callId, callId));
    if (!r) throw notFound("CALL_NOT_FOUND", `Call ${callId} does not exist or is not indexed yet.`);
    return r;
  }

  app.get("/v1/calls/:callId", { schema: { tags: ["public"], summary: "Call detail with lifecycle times and transactions", params: CallParams } }, async (req) => {
    const r = await loadCall(req.params.callId);
    const out = formatCall(r.call, { horizonS: r.horizonS, symbol: r.symbol, priceDecimals: r.priceDecimals });
    return { ...out, corporateActions: await actionsDuring(r.call.assetId ? r.symbol : null, r.call.committedAt, r.horizonS) };
  });

  /**
   * Stock Token corporate actions dated inside a call's horizon (UTC days, inclusive). Only for
   * opened calls: a sealed call's asset isn't known, and asking would reveal nothing anyway.
   */
  async function actionsDuring(symbol: string | null, committedAt: Date, horizonS: number) {
    if (!symbol) return [];
    const from = committedAt.toISOString().slice(0, 10);
    const to = new Date(committedAt.getTime() + horizonS * 1000).toISOString().slice(0, 10);
    const rows = await db
      .select()
      .from(corporateActions)
      .where(and(eq(corporateActions.tokenSymbol, symbol), gte(corporateActions.processDate, from), lte(corporateActions.processDate, to)))
      .orderBy(asc(corporateActions.processDate));
    return rows.map((a) => ({ id: a.id, type: a.type, status: a.status, processDate: a.processDate, details: a.details }));
  }

  app.get(
    "/v1/calls/:callId/rounds-hint",
    {
      schema: {
        tags: ["public"],
        summary: "Candidate price rounds for resolving a call by hand",
        description:
          "Uses the same first-round-at-or-after rule the contract verifies, so a wrong hint can only make the transaction revert. " +
          "Pass the asset from the opened call when the channel has more than one asset.",
        params: CallParams,
        querystring: z.object({ assetId: Hex32.optional() }).strict(),
      },
    },
    async (req) => {
      const { call, horizonS } = await loadCall(req.params.callId);
      const channelAssetRows = await db
        .select({ assetId: assets.assetId, feed: assets.feedAddress, maxStartLag: assets.maxStartLagS })
        .from(channelAssets)
        .innerJoin(assets, eq(assets.assetId, channelAssets.assetId))
        .where(eq(channelAssets.channelId, call.channelId));
      const wanted = (req.query.assetId ?? call.assetId ?? (channelAssetRows.length === 1 ? channelAssetRows[0]!.assetId : undefined))?.toLowerCase();
      if (!wanted) throw new ApiError(400, "VALIDATION_FAILED", "This channel has several assets; pass assetId from the opened call.", { issues: [{ path: ["query", "assetId"], message: "required" }] });
      const asset = channelAssetRows.find((a) => a.assetId === wanted);
      if (!asset) throw new ApiError(400, "VALIDATION_FAILED", "That asset is not part of this channel.", { issues: [{ path: ["query", "assetId"], message: "not in channel" }] });

      const base = { callId: call.callId.toString(), assetId: asset.assetId, status: call.status };
      if (call.status !== "COMMITTED") return { ...base, startRoundId: null, endRoundId: null, ready: false, reason: "ALREADY_FINAL" };
      const committedAt = BigInt(Math.floor(call.committedAt.getTime() / 1000));
      const horizonEnd = committedAt + BigInt(horizonS);
      const nowS = BigInt(Math.floor(app.now().getTime() / 1000));
      if (nowS < horizonEnd) return { ...base, startRoundId: null, endRoundId: null, ready: false, reason: "HORIZON_NOT_REACHED", opensAt: new Date(Number(horizonEnd) * 1000).toISOString() };
      const feed = asset.feed as Addr;
      const start = await feeds.findRoundAtOrAfter(feed, committedAt);
      if (!start) return { ...base, startRoundId: null, endRoundId: null, ready: false, reason: "NO_START_ROUND_YET" };
      if (start.updatedAt - committedAt > BigInt(asset.maxStartLag) || start.updatedAt >= horizonEnd) {
        return { ...base, startRoundId: start.roundId.toString(), endRoundId: "0", ready: true, reason: "VOID_START_LAG" };
      }
      const end = await feeds.findRoundAtOrAfter(feed, horizonEnd);
      if (!end) return { ...base, startRoundId: start.roundId.toString(), endRoundId: null, ready: false, reason: "NO_END_ROUND_YET" };
      return { ...base, startRoundId: start.roundId.toString(), endRoundId: end.roundId.toString(), ready: true, reason: null };
    },
  );
};

/** The channel's name, only when its metadata matched the onchain hash. */
function channelName(metadata: unknown, status: string): string | null {
  if (status !== "ok" || !metadata || typeof metadata !== "object") return null;
  const name = (metadata as Record<string, unknown>).name;
  return typeof name === "string" ? name : null;
}
