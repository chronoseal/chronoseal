import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Chronoseal, ChronosealError, HORIZON_SECONDS, callBookAbi, getChannel } from "@chronoseal/sdk";
import { formatUnits, parseUnits } from "viem";
import { LimitError, SpendLedger } from "./spend.js";

export const WRITE_NOTE = "This sends a transaction from your configured wallet and may spend USDG.";
export const DEFAULT_MAX_SPEND_USDG_PER_DAY = "100";

export interface ServerOptions {
  /** Daily limit across chronoseal_subscribe, in USDG (decimal string). */
  maxSpendUsdgPerDay?: string;
  /** Where the daily total is kept (default ~/.chronoseal/mcp-spend.json). */
  spendFile?: string;
  now?: () => Date;
}

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof Date ? x.toISOString() : x), 2);
const ok = (v: unknown) => ({ content: [{ type: "text" as const, text: json(v) }] });
const fail = (code: string, message: string, details: Record<string, unknown> = {}) => ({
  isError: true,
  content: [{ type: "text" as const, text: json({ error: { code, message, details } }) }],
});

const Id = z.string().regex(/^\d+$/, "a whole number as a string");
const Usdg = z.string().regex(/^(0|[1-9]\d*)(\.\d+)?$/, "a decimal USDG amount such as \"25\" or \"12.5\"");
const HorizonLabel = z.enum(["1h", "4h", "24h", "7d"]);

/** Builds the MCP server over a configured client. Every tool returns JSON text. */
export function createServer(cs: Chronoseal, opts: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: "chronoseal", version: "0.1.0" });
  const decimals = cs.usdgDecimals;
  const usdg = (raw: bigint) => `${formatUnits(raw, decimals)} USDG`;
  const ledger = new SpendLedger(
    opts.spendFile ?? join(homedir(), ".chronoseal", "mcp-spend.json"),
    parseUnits(opts.maxSpendUsdgPerDay ?? DEFAULT_MAX_SPEND_USDG_PER_DAY, decimals),
    opts.now,
  );

  /** Runs a tool body and turns every failure into a JSON error result instead of a crash. */
  const guard =
    <A>(f: (a: A) => Promise<unknown>) =>
    async (a: A) => {
      try {
        return ok(await f(a));
      } catch (e) {
        if (e instanceof LimitError) {
          return fail("SPEND_LIMIT", `This would go over the daily limit of ${usdg(e.limitRaw)} for subscriptions (already used ${usdg(e.usedRaw)}).`);
        }
        if (e instanceof ChronosealError) return fail(e.code, e.message, e.details);
        return fail("INTERNAL", e instanceof Error ? e.message : String(e));
      }
    };

  server.registerTool(
    "chronoseal_list_channels",
    {
      title: "List channels",
      description: "Browse channels selling trading calls, with each seller's onchain track record. Read only.",
      inputSchema: {
        symbols: z.array(z.string()).max(20).optional().describe('Assets such as "ETH/USD" or "NVDA"'),
        horizon: HorizonLabel.optional(),
        verdict: z.enum(["SKILL", "NO_EVIDENCE_OF_SKILL", "NEGATIVE", "INSUFFICIENT"]).optional(),
        maxPriceUsdg: Usdg.optional(),
        sort: z.enum(["skill", "calls", "price", "newest", "subscribers"]).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(async (a) => {
      const r = await cs.read.channels({
        asset: a.symbols,
        horizon: a.horizon ? HORIZON_SECONDS[a.horizon] : undefined,
        verdict: a.verdict,
        maxPrice: a.maxPriceUsdg ? parseUnits(a.maxPriceUsdg, decimals).toString() : undefined,
        sort: a.sort,
        limit: a.limit ?? 20,
      });
      return {
        channels: r.data.map((c) => ({
          channelId: c.channelId,
          name: c.name,
          assets: c.assets.map((x) => x.symbol ?? x.assetId),
          horizonHours: c.horizonSeconds / 3600,
          periodDays: c.periodSeconds / 86400,
          price: `${c.price.formatted} ${c.price.symbol}`,
          fullPayBrier: c.fullPayBrier,
          accepting: c.accepting && !c.retired && c.activeSubscribers < c.maxSubscribers,
          verdict: c.record.verdict,
          resolvedCalls: c.record.callsResolved,
          meanScore: c.record.meanScore,
          scoreCi95: c.record.scoreCi95,
        })),
      };
    }),
  );

  server.registerTool(
    "chronoseal_get_channel",
    {
      title: "Get a channel",
      description: "A channel's terms, track record and its last 20 resolved calls. Read only.",
      inputSchema: { channelId: Id },
      annotations: { readOnlyHint: true },
    },
    guard(async (a) => {
      const id = BigInt(a.channelId);
      const [channel, calls] = await Promise.all([cs.read.channel(id), cs.read.channelCalls(id, { status: "RESOLVED", limit: 20 })]);
      return {
        channel,
        lastResolvedCalls: calls.data.map((c) => ({
          callId: c.callId,
          committedAt: c.committedAt,
          symbol: c.revealed?.symbol,
          probUp: c.revealed?.probUp,
          outcome: c.revealed?.outcome,
          brier: c.revealed?.brier,
          score: c.score,
        })),
      };
    }),
  );

  server.registerTool(
    "chronoseal_subscribe",
    {
      title: "Subscribe to a channel",
      description: `Pay for one period of a channel's calls; the payment is held in escrow and part is refunded if the calls score poorly. ${WRITE_NOTE}`,
      inputSchema: { channelId: Id, maxPriceUsdg: Usdg.describe("The most you will pay for this period") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guard(async (a) => {
      const max = parseUnits(a.maxPriceUsdg, decimals);
      await ledger.reserve(max);
      let spent = 0n;
      try {
        const r = await cs.buyer.subscribe({ channelId: BigInt(a.channelId), maxPriceUsdg: a.maxPriceUsdg });
        spent = r.price;
        return { subId: r.subId, txHash: r.txHash, paid: usdg(r.price), spentToday: usdg(await ledger.used().then((u) => u - max + r.price)) };
      } finally {
        await ledger.settle(max, spent);
      }
    }),
  );

  server.registerTool(
    "chronoseal_my_subscriptions",
    {
      title: "My subscriptions",
      description: "Your subscriptions with calls received and the projected payout split. Read only.",
      inputSchema: { state: z.enum(["ACTIVE", "CLOSED", "ACCUMULATING", "SETTLED"]).optional() },
      annotations: { readOnlyHint: true },
    },
    guard(async (a) => ({ subscriptions: await cs.buyer.subscriptions(a.state) })),
  );

  server.registerTool(
    "chronoseal_get_calls",
    {
      title: "Get delivered calls",
      description: "Calls delivered to you, decrypted locally and checked against their onchain commitment. Read only.",
      inputSchema: { subId: Id.optional(), sinceMinutes: z.number().int().min(1).max(60 * 24 * 60).optional() },
      annotations: { readOnlyHint: true },
    },
    guard(async (a) => {
      const errors: { callId: string; error: string }[] = [];
      const calls = await cs.buyer.calls({
        subId: a.subId ? BigInt(a.subId) : undefined,
        since: a.sinceMinutes ? new Date(Date.now() - a.sinceMinutes * 60_000) : undefined,
        onError: (e, row) => errors.push({ callId: row.callId, error: e.message }),
      });
      return { calls, errors };
    }),
  );

  server.registerTool(
    "chronoseal_settle",
    {
      title: "Settle a subscription",
      description: `Settle a finished subscription: pays the seller by score and refunds you the rest. ${WRITE_NOTE}`,
      inputSchema: { subId: Id },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    guard(async (a) => ({ txHash: await cs.buyer.settle(BigInt(a.subId)) })),
  );

  server.registerTool(
    "chronoseal_create_channel",
    {
      title: "Create a channel",
      description: `Open a channel to sell calls on the given assets. ${WRITE_NOTE}`,
      inputSchema: {
        name: z.string().min(3).max(60),
        description: z.string().max(600).optional(),
        methodology: z.string().max(2000).optional(),
        symbols: z.array(z.string()).min(1).max(20),
        horizon: HorizonLabel,
        period: z.enum(["7d", "30d"]),
        priceUsdg: Usdg,
        fullPayBrier: z.number().min(0.05).max(0.2499).describe("Brier score at which you are paid in full; lower is harder"),
        maxCallsPerDay: z.number().int().min(1).max(96).optional(),
        maxSubscribers: z.number().int().min(1).max(1000).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guard(async (a) => cs.seller.createChannel(a)),
  );

  server.registerTool(
    "chronoseal_commit_call",
    {
      title: "Commit a call",
      description: `Commit a probability that the asset is higher at the channel's horizon; it is sealed until then and delivered privately to subscribers. ${WRITE_NOTE}`,
      inputSchema: { channelId: Id, symbol: z.string(), probUp: z.number().min(0.01).max(0.99) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guard(async (a) => cs.seller.commitCall({ channelId: BigInt(a.channelId), symbol: a.symbol, probUp: a.probUp })),
  );

  server.registerTool(
    "chronoseal_channel_status",
    {
      title: "Channel status",
      description: "For your channel: calls used today against the daily cap, subscribers, and delivery health. Read only.",
      inputSchema: { channelId: Id },
      annotations: { readOnlyHint: true },
    },
    guard(async (a) => {
      const id = BigInt(a.channelId);
      const ch = await getChannel(cs.publicClient, cs.deployment.callBook, id);
      if (!ch) throw new ChronosealError("NOT_FOUND", `Channel ${id} does not exist.`);
      const today = await cs.publicClient.readContract({ address: cs.deployment.callBook, abi: callBookAbi, functionName: "callsToday", args: [id] });
      const subs = await cs.seller.deliveryStatus(id);
      const expected = subs.reduce((s, x) => s + x.expected, 0);
      const delivered = subs.reduce((s, x) => s + x.delivered, 0);
      return {
        channelId: id,
        callsToday: Number(today),
        maxCallsPerDay: ch.maxCallsPerDay,
        activeSubscribers: ch.activeSubscribers,
        maxSubscribers: ch.maxSubscribers,
        accepting: ch.acceptingSubscribers && !ch.retired,
        delivery: { expected, delivered, missing: subs.flatMap((s) => s.missingCallIds.map((callId) => ({ subId: s.subId, callId }))).slice(0, 50) },
      };
    }),
  );

  server.registerTool(
    "chronoseal_verify_call",
    {
      title: "Verify a call",
      description: "Recompute a call's commitment, price rounds and score from the chain alone. Read only.",
      inputSchema: { callId: Id },
      annotations: { readOnlyHint: true },
    },
    guard(async (a) => cs.verify.call(BigInt(a.callId))),
  );

  return server;
}
