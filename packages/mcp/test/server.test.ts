import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ChronosealError, type Chronoseal } from "@chronoseal/sdk";
import { WRITE_NOTE, createServer } from "../src/server.js";

const USDG = 10n ** 6n;
const WRITE_TOOLS = ["chronoseal_subscribe", "chronoseal_settle", "chronoseal_create_channel", "chronoseal_commit_call"];

function stub() {
  const calls: { name: string; args: unknown }[] = [];
  let price = 50n * USDG;
  let subscribeError: Error | undefined;
  let nextSub = 1n;
  const record = (name: string, args: unknown) => calls.push({ name, args });
  const cs = {
    usdgDecimals: 6,
    deployment: { callBook: "0x00000000000000000000000000000000000000c1" },
    publicClient: {
      readContract: async ({ functionName }: { functionName: string }) =>
        functionName === "channel"
          ? {
              seller: "0x00000000000000000000000000000000000000aa",
              horizon: 14400,
              periodLength: 604800,
              maxCallsPerDay: 6,
              maxSubscribers: 10,
              activeSubscribers: 1,
              callCount: 5n,
              pricePerPeriod: 25n * USDG,
              fullPaySkill: 2_000_000,
              acceptingSubscribers: true,
              retired: false,
              assetSetHash: "0x",
              metadataURI: "",
              metadataHash: "0x",
            }
          : 3,
    },
    read: {
      channels: async (q: unknown) => {
        record("channels", q);
        return {
          data: [
            {
              channelId: "4",
              name: "ETH 4h",
              assets: [{ symbol: "ETH/USD", assetId: "0x1" }],
              horizonSeconds: 14400,
              periodSeconds: 604800,
              price: { formatted: "25.00", symbol: "USDG", raw: "25000000" },
              fullPayBrier: 0.23,
              accepting: true,
              retired: false,
              activeSubscribers: 1,
              maxSubscribers: 10,
              record: { verdict: "SKILL", callsResolved: 40, meanScore: 2.1, scoreCi95: [0.4, 3.9] },
            },
          ],
          nextCursor: null,
        };
      },
      channel: async (id: bigint) => ({ channelId: id.toString(), name: "ETH 4h" }),
      channelCalls: async (_id: bigint, q: unknown) => {
        record("channelCalls", q);
        return { data: [{ callId: "9", committedAt: "2026-11-01T00:00:00.000Z", revealed: { symbol: "ETH/USD", probUp: 0.7, outcome: "UP", brier: 0.09 }, score: 16000000 }] };
      },
    },
    buyer: {
      subscribe: async (p: unknown) => {
        record("subscribe", p);
        await new Promise((r) => setTimeout(r, 20));
        if (subscribeError) throw subscribeError;
        return { subId: nextSub++, txHash: "0xabc", price, deliveryKey: "0x01" };
      },
      subscriptions: async (state: unknown) => {
        record("subscriptions", state);
        return [];
      },
      calls: async (p: { since?: Date; onError?: (e: ChronosealError, row: { callId: string }) => void }) => {
        record("calls", p);
        p.onError?.(new ChronosealError("DECRYPT_FAILED", "bad box"), { callId: "77" });
        return [{ callId: 5n, probUp: 0.6, verified: true, committedAt: new Date(0) }];
      },
      settle: async (subId: bigint) => {
        record("settle", subId);
        return "0xsettled";
      },
    },
    seller: {
      createChannel: async (p: unknown) => {
        record("createChannel", p);
        return { channelId: 12n, txHash: "0x1", metadataUri: "https://x" };
      },
      commitCall: async (p: unknown) => {
        record("commitCall", p);
        return { callId: 33n, delivery: { complete: true } };
      },
      deliveryStatus: async () => [{ subId: "1", expected: 3, delivered: 2, missingCallIds: ["8"] }],
    },
    verify: { call: async (id: bigint) => ({ callId: id, ok: true, status: "RESOLVED", score: 17160000n, checks: [] }) },
  };
  return {
    cs: cs as unknown as Chronoseal,
    calls,
    setPrice: (p: bigint) => (price = p),
    failSubscribe: (e: Error | undefined) => (subscribeError = e),
  };
}

async function connect(cs: Chronoseal, opts: Parameters<typeof createServer>[1]) {
  const server = createServer(cs, opts);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { isError: !!r.isError, body: JSON.parse(r.content[0]!.text) as Record<string, any> };
  };
  return { client, call, close: () => client.close() };
}

let dir: string;
let s: ReturnType<typeof stub>;
let clock: Date;
let conn: Awaited<ReturnType<typeof connect>>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "cs-mcp-"));
  s = stub();
  clock = new Date("2026-12-03T10:00:00Z");
  conn = await connect(s.cs, { maxSpendUsdgPerDay: "100", spendFile: join(dir, "spend.json"), now: () => clock });
});
afterEach(async () => conn?.close());

describe("tool list", () => {
  it("offers the ten tools and marks the ones that spend", async () => {
    const { tools } = await conn.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "chronoseal_channel_status",
        "chronoseal_commit_call",
        "chronoseal_create_channel",
        "chronoseal_get_calls",
        "chronoseal_get_channel",
        "chronoseal_list_channels",
        "chronoseal_my_subscriptions",
        "chronoseal_settle",
        "chronoseal_subscribe",
        "chronoseal_verify_call",
      ].sort(),
    );
    for (const t of tools) {
      if (WRITE_TOOLS.includes(t.name)) {
        expect(t.description).toContain(WRITE_NOTE);
        expect(t.annotations?.readOnlyHint).toBe(false);
      } else {
        expect(t.description).not.toContain(WRITE_NOTE);
        expect(t.annotations?.readOnlyHint).toBe(true);
      }
    }
    const sub = tools.find((t) => t.name === "chronoseal_subscribe")!;
    expect(sub.inputSchema.required).toEqual(expect.arrayContaining(["channelId", "maxPriceUsdg"]));
  });
});

describe("reads", () => {
  it("maps filters to the API and returns a compact list", async () => {
    const r = await conn.call("chronoseal_list_channels", { symbols: ["ETH/USD"], horizon: "4h", maxPriceUsdg: "30", sort: "skill" });
    expect(r.isError).toBe(false);
    expect(s.calls.find((c) => c.name === "channels")?.args).toMatchObject({ asset: ["ETH/USD"], horizon: 14400, maxPrice: "30000000", sort: "skill", limit: 20 });
    expect(r.body.channels[0]).toMatchObject({ channelId: "4", price: "25.00 USDG", horizonHours: 4, verdict: "SKILL", accepting: true });
  });

  it("returns a channel with its last resolved calls", async () => {
    const r = await conn.call("chronoseal_get_channel", { channelId: "4" });
    expect(r.body.lastResolvedCalls[0]).toMatchObject({ callId: "9", symbol: "ETH/USD", outcome: "UP" });
    expect(s.calls.find((c) => c.name === "channelCalls")?.args).toEqual({ status: "RESOLVED", limit: 20 });
  });

  it("returns decrypted calls and the ones that could not be opened", async () => {
    const r = await conn.call("chronoseal_get_calls", { subId: "3", sinceMinutes: 60 });
    expect(r.body.calls[0]).toMatchObject({ callId: "5", verified: true });
    expect(r.body.errors).toEqual([{ callId: "77", error: "bad box" }]);
    const args = s.calls.find((c) => c.name === "calls")?.args as { subId: bigint; since: Date };
    expect(args.subId).toBe(3n);
    expect(Date.now() - args.since.getTime()).toBeGreaterThanOrEqual(3_600_000 - 1000);
  });

  it("reports channel status and verifies calls", async () => {
    const st = await conn.call("chronoseal_channel_status", { channelId: "4" });
    expect(st.body).toEqual({
      channelId: "4",
      callsToday: 3,
      maxCallsPerDay: 6,
      activeSubscribers: 1,
      maxSubscribers: 10,
      accepting: true,
      delivery: { expected: 3, delivered: 2, missing: [{ subId: "1", callId: "8" }] },
    });
    const v = await conn.call("chronoseal_verify_call", { callId: "9" });
    expect(v.body).toMatchObject({ callId: "9", ok: true, score: "17160000" });
  });

  it("rejects malformed input before doing anything", async () => {
    const r = await conn.client.callTool({ name: "chronoseal_get_channel", arguments: { channelId: "abc" } });
    expect(r.isError).toBe(true);
    const p = await conn.client.callTool({ name: "chronoseal_commit_call", arguments: { channelId: "1", symbol: "ETH/USD", probUp: 1.5 } });
    expect(p.isError).toBe(true);
    expect(s.calls.find((c) => c.name === "commitCall")).toBeUndefined();
  });
});

describe("daily spending limit", () => {
  it("refuses subscriptions that would pass the limit and keeps the total across restarts", async () => {
    expect((await conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "60" })).body).toMatchObject({ subId: "1", paid: "50 USDG", spentToday: "50 USDG" });
    const over = await conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "60" });
    expect(over.isError).toBe(true);
    expect(over.body.error.code).toBe("SPEND_LIMIT");
    expect(over.body.error.message).toContain("100 USDG");
    expect(s.calls.filter((c) => c.name === "subscribe")).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, "spend.json"), "utf8"))).toEqual({ day: "2026-12-03", spentRaw: "50000000" });

    // a new server on the same file still knows today's total
    await conn.close();
    conn = await connect(s.cs, { maxSpendUsdgPerDay: "100", spendFile: join(dir, "spend.json"), now: () => clock });
    expect((await conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "51" })).body.error.code).toBe("SPEND_LIMIT");
    expect((await conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "50" })).isError).toBe(false);

    // the next UTC day starts from zero
    clock = new Date("2026-12-04T00:00:01Z");
    expect((await conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "100" })).isError).toBe(false);
  });

  it("counts parallel requests together", async () => {
    const [a, b] = await Promise.all([conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "60" }), conn.call("chronoseal_subscribe", { channelId: "5", maxPriceUsdg: "60" })]);
    expect([a.isError, b.isError].sort()).toEqual([false, true]);
  });

  it("releases the reservation when the subscription fails", async () => {
    s.failSubscribe(new ChronosealError("INSUFFICIENT_USDG", "not enough USDG", { balance: "1" }));
    const r = await conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "90" });
    expect(r.body.error).toMatchObject({ code: "INSUFFICIENT_USDG", details: { balance: "1" } });
    s.failSubscribe(undefined);
    expect((await conn.call("chronoseal_subscribe", { channelId: "4", maxPriceUsdg: "90" })).isError).toBe(false);
  });
});

describe("writes", () => {
  it("passes seller and settlement requests through", async () => {
    const c = await conn.call("chronoseal_create_channel", { name: "ETH 4h", symbols: ["ETH/USD"], horizon: "4h", period: "7d", priceUsdg: "25", fullPayBrier: 0.23 });
    expect(c.body).toMatchObject({ channelId: "12" });
    const k = await conn.call("chronoseal_commit_call", { channelId: "12", symbol: "ETH/USD", probUp: 0.72 });
    expect(k.body).toMatchObject({ callId: "33" });
    expect(s.calls.find((x) => x.name === "commitCall")?.args).toEqual({ channelId: 12n, symbol: "ETH/USD", probUp: 0.72 });
    expect((await conn.call("chronoseal_settle", { subId: "7" })).body).toEqual({ txHash: "0xsettled" });
  });
});

describe("stdio entry point", () => {
  it("writes nothing to stdout and explains on stderr when not configured", () => {
    const r = spawnSync(process.execPath, [join(__dirname, "../dist/main.js")], { env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("CHRONOSEAL_API_URL");
  });
});
