import { z } from "zod";
import { asc, desc, eq, sql } from "drizzle-orm";
import type { Address as Addr } from "viem";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { FeedReader, aggregatorProxyAbi, configAbi } from "@chronoseal/chain";
import { HORIZONS, PERIODS } from "@chronoseal/core";
import { assets, auditLog, channels, feeds as feedTable, indexedBlocks, indexerCursor, protocolStatsDaily, sellers } from "@chronoseal/db";
import { notFound, ApiError } from "../lib/errors.js";
import { usdg, iso } from "../lib/format.js";
import { expandChannels } from "../lib/queries.js";
import { Address } from "../lib/schemas.js";
import { SIGN_IN_STATEMENT } from "./auth.js";

/** drand quicknet: 3-second rounds from this genesis. */
const DRAND = { periodSeconds: 3, genesisTime: 1692803367 };

export const publicRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, kv, client, deployment, settings, usdgDecimals } = app.deps;
  const feeds = new FeedReader(client);

  async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    try {
      const hit = await kv.get(key);
      if (hit) return JSON.parse(hit) as T;
    } catch {
      // cache unavailable: load directly
    }
    const v = await load();
    try {
      await kv.set(key, JSON.stringify(v), ttlMs);
    } catch {
      // ignore
    }
    return v;
  }

  app.get("/v1/health", { schema: { tags: ["public"], summary: "Liveness and dependency status" } }, async (_req, reply) => {
    const timeout = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 2000))]);
    const [dbOk, cursor] = await timeout(db.select().from(indexerCursor))
      .then((r) => [true, r[0]] as const)
      .catch(() => [false, undefined] as const);
    const redisOk = await timeout(kv.ping()).catch(() => false);
    const head = await timeout(client.getBlock({ blockTag: "latest" })).catch(() => undefined);
    const latest = head?.number ?? undefined;
    const [indexed] = dbOk
      ? await db
          .select({ t: sql<Date | string | null>`max(${indexedBlocks.timestamp})` })
          .from(indexedBlocks)
          .catch(() => [{ t: null }])
      : [{ t: null }];
    const indexedAt = indexed?.t ? new Date(indexed.t).getTime() / 1000 : null;
    const [rec] = dbOk
      ? await db
          .select({ at: auditLog.at, target: auditLog.target, meta: auditLog.meta })
          .from(auditLog)
          .where(eq(auditLog.action, "reconcile"))
          .orderBy(desc(auditLog.id))
          .limit(1)
          .catch(() => [])
      : [];
    const body = {
      ok: dbOk && redisOk && latest !== undefined,
      db: dbOk,
      redis: redisOk,
      rpc: latest !== undefined,
      indexerLagBlocks: latest !== undefined && latest !== null && cursor ? Number(latest - cursor.lastBlock) : null,
      /** How far chain data behind the API is, from block timestamps. */
      indexerLagSeconds: head && indexedAt !== null ? Math.max(0, Math.round(Number(head.timestamp) - indexedAt)) : null,
      /** The worker's last comparison of the database with the chain. Differences don't fail the check: the data is still served. */
      reconcile: rec
        ? { at: rec.at.toISOString(), block: rec.target, mismatches: Number((rec.meta as { mismatchCount?: number } | null)?.mismatchCount ?? 0) }
        : null,
    };
    return reply.status(body.ok ? 200 : 503).send(body);
  });

  app.get("/v1/config", { schema: { tags: ["public"], summary: "Chain, contract and protocol configuration for clients" } }, async () => {
    const params = await cached("cache:config-params", 60_000, async () => {
      const read = (functionName: "protocolFeeBps" | "resolveWindow" | "minCallsPerPeriod") =>
        client.readContract({ address: deployment.config, abi: configAbi, functionName }).then(Number);
      const [feeBps, resolveWindowSeconds, minCallsPerPeriod] = await Promise.all([read("protocolFeeBps"), read("resolveWindow"), read("minCallsPerPeriod")]);
      return { feeBps, resolveWindowSeconds, minCallsPerPeriod };
    });
    return {
      chainId: settings.chainId,
      contracts: {
        config: deployment.config.toLowerCase(),
        callBook: deployment.callBook.toLowerCase(),
        escrow: deployment.escrow.toLowerCase(),
        usdg: deployment.usdg.toLowerCase(),
      },
      deploymentBlock: deployment.deploymentBlock.toString(),
      usdgDecimals,
      explorerUrl: settings.explorerUrl,
      drand: { chainHash: settings.drandChainHash, ...DRAND },
      signIn: { domain: settings.appDomain, uri: settings.appUrl, statement: SIGN_IN_STATEMENT },
      horizons: [...HORIZONS],
      periods: [...PERIODS],
      params,
    };
  });

  app.get("/v1/assets", { schema: { tags: ["public"], summary: "Assets with their price feeds and latest prices" } }, async () => {
    const rows = await db
      .select({ a: assets, decimals: feedTable.decimals })
      .from(assets)
      .leftJoin(feedTable, eq(feedTable.address, assets.feedAddress))
      .orderBy(asc(assets.symbol), asc(assets.assetId));
    const data = [];
    for (const { a, decimals } of rows) {
      const price = await cached(`cache:price:${a.feedAddress}`, 30_000, async () => {
        try {
          const r = await feeds.latest(a.feedAddress as Addr);
          const d = decimals ?? (await client.readContract({ address: a.feedAddress as Addr, abi: aggregatorProxyAbi, functionName: "decimals" }));
          return { answer: r.answer.toString(), decimals: Number(d), updatedAt: new Date(Number(r.updatedAt) * 1000).toISOString() };
        } catch {
          return null;
        }
      });
      data.push({
        assetId: a.assetId,
        symbol: a.symbol,
        displayName: a.displayName,
        class: a.class,
        feedAddress: a.feedAddress,
        tokenAddress: a.tokenAddress,
        maxStartLagSeconds: a.maxStartLagS,
        enabled: a.enabled,
        disabledAt: iso(a.disabledAt),
        logoUrl: a.logoUrl,
        /** Robinhood's status for a Stock Token (ACTIVE or INACTIVE); null for crypto. */
        issuerStatus: a.rhStatus,
        price,
      });
    }
    return { data };
  });

  app.get("/v1/stats", { schema: { tags: ["public"], summary: "Protocol totals" } }, async () => {
    const t = await cached("cache:stats", 60_000, async () => {
      const r = await db.execute(sql`
        select
          (select count(*) from calls)::int as calls,
          (select count(*) from calls where status <> 'COMMITTED')::int as resolved,
          (select count(*) from channels)::int as channels,
          (select count(*) from channels where not retired)::int as live_channels,
          (select count(distinct buyer) from subscriptions)::int as buyers,
          (select count(*) from subscriptions)::int as subscriptions,
          (select coalesce(sum(price), 0) from subscriptions)::text as escrowed,
          (select coalesce(sum(price), 0) from subscriptions where state <> 'SETTLED')::text as held,
          (select coalesce(sum(seller_amount), 0) from settlements)::text as paid,
          (select coalesce(sum(refund_amount), 0) from settlements)::text as refunded,
          (select coalesce(sum(fee_amount), 0) from settlements)::text as fees`);
      const rows = (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Record<string, string | number>[];
      return rows[0]!;
    });
    const amt = (k: string) => usdg(BigInt(String(t[k] ?? "0")), usdgDecimals);
    return {
      calls: Number(t.calls),
      callsResolved: Number(t.resolved),
      channels: Number(t.channels),
      liveChannels: Number(t.live_channels),
      buyers: Number(t.buyers),
      subscriptions: Number(t.subscriptions),
      usdgEscrowed: amt("escrowed"),
      usdgHeld: amt("held"),
      usdgPaidToSellers: amt("paid"),
      usdgRefunded: amt("refunded"),
      usdgFees: amt("fees"),
    };
  });

  app.get(
    "/v1/stats/daily",
    {
      schema: {
        tags: ["public"],
        summary: "Daily protocol series (UTC days)",
        querystring: z
          .object({
            from: z.iso.date().optional(),
            to: z.iso.date().optional(),
          })
          .strict(),
      },
    },
    async (req) => {
      const to = req.query.to ?? app.now().toISOString().slice(0, 10);
      const from = req.query.from ?? new Date(Date.parse(to) - 89 * 86_400_000).toISOString().slice(0, 10);
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      if (days < 0 || days > 400) throw new ApiError(400, "VALIDATION_FAILED", "Use a range of 0 to 400 days with from <= to.", { issues: [{ path: ["query", "from"], message: "range" }] });
      const rows = await db
        .select()
        .from(protocolStatsDaily)
        .where(sql`${protocolStatsDaily.day} between ${from} and ${to}`)
        .orderBy(asc(protocolStatsDaily.day));
      return {
        from,
        to,
        data: rows.map((r) => ({
          day: r.day,
          callsCommitted: r.callsCommitted,
          callsResolved: r.callsResolved,
          subscriptionsNew: r.subscriptionsNew,
          usdgEscrowed: usdg(r.usdgEscrowed, usdgDecimals),
          usdgToSellers: usdg(r.usdgToSellers, usdgDecimals),
          usdgRefunded: usdg(r.usdgRefunded, usdgDecimals),
          usdgFees: usdg(r.usdgFees, usdgDecimals),
          activeChannels: r.activeChannels,
          activeBuyers: r.activeBuyers,
        })),
      };
    },
  );

  app.get(
    "/v1/sellers/:address",
    { schema: { tags: ["public"], summary: "Seller profile and channels", params: z.object({ address: Address }) } },
    async (req) => {
      const [s] = await db.select().from(sellers).where(eq(sellers.address, req.params.address));
      const rows = await db.select().from(channels).where(eq(channels.seller, req.params.address)).orderBy(desc(channels.channelId));
      if (!s || !rows.length) throw notFound("SELLER_NOT_FOUND", `No channels for seller ${req.params.address}.`);
      return {
        address: s.address,
        displayName: s.displayName,
        profileUri: s.profileUri,
        profileHash: s.profileHash,
        firstSeenAt: iso(s.firstSeenAt),
        channels: await expandChannels(db, rows, usdgDecimals),
      };
    },
  );
};

