import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { http } from "viem";
import pino from "pino";
import { getSubscription } from "@chronoseal/chain";
import type { Database } from "@chronoseal/db";
import { commitCall as rawCommit, now, pushPrice, startLocalChain, warp, type LocalChain } from "@chronoseal/testkit";
import { buildApp, type App } from "../../../apps/api/src/app.js";
import { MemoryKv } from "../../../apps/api/src/lib/kv.js";
import { MemoryStore } from "../../../apps/api/src/lib/store.js";
import { recomputeRecords } from "../../../apps/worker/src/stats/job.js";
import { MetadataFetcher } from "../../../apps/worker/src/metadata.js";
import { setup } from "../../../apps/worker/test/helpers.js";
import type { Indexer } from "../../../apps/worker/src/indexer/indexer.js";
import { Chronoseal, ChronosealError, generateDeliverySecret, type DecryptedCall } from "../src/index.js";
import { run } from "../src/cli/main.js";

let chain: LocalChain;
let db: Database;
let closeDb: () => Promise<void>;
let indexer: Indexer;
let api: App;
let apiUrl: string;
let seller: Chronoseal;
let buyer: Chronoseal;
let reader: Chronoseal;
let ticker: NodeJS.Timeout;
const store = new MemoryStore();
const journalDir = mkdtempSync(join(tmpdir(), "cs-journal-"));

async function client(opts: Partial<Parameters<typeof Chronoseal.create>[0]> = {}) {
  return Chronoseal.create({ apiUrl, transport: http(chain.url), chainId: 4663, deployment: chain.deployment, pollingInterval: 50, deliveryWaitMs: 15_000, journalDir, ...opts });
}

async function until<T>(f: () => Promise<T | undefined | false>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

beforeAll(async () => {
  chain = await startLocalChain();
  ({ db, close: closeDb, indexer } = await setup(chain));
  api = await buildApp({
    settings: {
      appDomain: "app.chronoseal.test",
      appUrl: "https://app.chronoseal.test",
      chainId: 4663,
      corsOrigins: [],
      sessionPepper: "01".repeat(32),
      webhookKek: "02".repeat(32),
      ipHashKey: "03".repeat(32),
      cookieSecure: true,
      trustProxy: false,
      staleAfterMs: 60_000,
      explorerUrl: "https://example.invalid",
      drandChainHash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
      privy: null,
    },
    db,
    kv: new MemoryKv(),
    store,
    client: chain.publicClient,
    deployment: chain.deployment,
    usdgDecimals: 6,
    log: pino({ level: "silent" }),
    streamPollMs: 50,
    heartbeatMs: 1000,
  });
  apiUrl = `${await api.listen({ port: 0, host: "127.0.0.1" })}/v1`;
  let busy = false;
  ticker = setInterval(() => {
    if (busy) return;
    busy = true;
    void indexer.tick().finally(() => (busy = false));
  }, 100);
  seller = await client({ privateKey: chain.keys.seller });
  buyer = await client({ privateKey: chain.keys.buyer, deliverySecret: await generateDeliverySecret() });
  reader = await client();
}, 180_000);

afterAll(async () => {
  clearInterval(ticker);
  await api?.close();
  await closeDb?.();
  await chain?.stop();
});

describe("SDK against a local chain, the API and the indexer", () => {
  let channelId: bigint;
  let subId: bigint;
  const calls: bigint[] = [];

  it("refuses an API that reports other contracts, and the wrong chain", async () => {
    await expect(client({ deployment: { ...chain.deployment, callBook: "0x000000000000000000000000000000000000dEaD" } })).rejects.toMatchObject({ code: "CONFIG_MISMATCH" });
    await expect(client({ deployment: undefined })).rejects.toMatchObject({ code: "CONFIG_MISMATCH" });
    await expect(client({ chainId: 1 })).rejects.toMatchObject({ code: "WRONG_CHAIN" });
  });

  it("creates a channel with stored metadata", { timeout: 60_000 }, async () => {
    const r = await seller.seller.createChannel({ name: "ETH 1h momentum", description: "Test channel", symbols: ["ETH/USD", "BTC/USD"], horizon: "1h", period: "7d", priceUsdg: "25", fullPayBrier: 0.23, maxCallsPerDay: 24 });
    channelId = r.channelId;
    expect(r.metadataUri).toMatch(/^https:\/\/assets\.test\/metadata\//);
    await until(() => reader.read.channel(channelId));
    const fetcher = new MetadataFetcher(db, async (uri) => store.objects.get(uri.replace("https://assets.test/", ""))!.body);
    expect((await fetcher.tick()).ok).toBe(1);
    const ch = await reader.read.channel(channelId);
    expect(ch).toMatchObject({ name: "ETH 1h momentum", description: "Test channel" });
    expect(ch).toMatchObject({ horizonSeconds: 3600, periodSeconds: 604800, price: { raw: "25000000" }, fullPayBrier: 0.23 });
    expect(ch.assets.map((a) => a.assetId).length).toBe(2);
  });

  it("validates seller input before sending anything", async () => {
    await expect(seller.seller.commitCall({ channelId, symbol: "ETH/USD", probUp: 1.2 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(seller.seller.commitCall({ channelId, symbol: "NVDA", probUp: 0.6 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(seller.seller.commitCall({ channelId, symbol: "DOGE/USD", probUp: 0.6 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(buyer.seller.commitCall({ channelId, symbol: "ETH/USD", probUp: 0.6 })).rejects.toThrow(/another seller/);
    await expect(reader.seller.commitCall({ channelId, symbol: "ETH/USD", probUp: 0.6 })).rejects.toMatchObject({ code: "MISSING_KEY" });
  });

  it("subscribes with an exact approval and the delivery key", { timeout: 60_000 }, async () => {
    await expect(buyer.buyer.subscribe({ channelId, maxPriceUsdg: "24.99" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const r = await buyer.buyer.subscribe({ channelId, maxPriceUsdg: "25" });
    subId = r.subId;
    const sub = await getSubscription(chain.publicClient, chain.deployment.escrow, subId);
    expect(sub?.deliveryKey).toBe(r.deliveryKey);
    await until(async () => (await buyer.buyer.subscriptions()).length === 1);
  });

  it("commits a call, delivers it sealed, and the buyer opens and verifies it", { timeout: 60_000 }, async () => {
    const r = await seller.seller.commitCall({ channelId, symbol: "ETH/USD", probUp: 0.72 });
    calls.push(r.callId);
    expect(r.delivery).toMatchObject({ subscribers: 1, stored: 1, failed: [], complete: true });
    expect(r.opensAt.getTime()).toBeGreaterThanOrEqual(r.committedAt.getTime() + 3600_000);
    const journal = readFileSync(join(journalDir, `${channelId}.jsonl`), "utf8").trim().split("\n");
    expect(journal).toHaveLength(2);
    expect(JSON.parse(journal[1]!)).toMatchObject({ callId: r.callId.toString(), commitment: r.commitment });

    const got = await buyer.buyer.calls();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ callId: r.callId, subId, channelId, probUp: 0.72, verified: true, commitment: r.commitment });

    // the time-locked copy onchain carries no readable plaintext
    const ev = await chain.publicClient.getTransaction({ hash: r.txHash });
    expect(Buffer.from(ev.input.slice(2), "hex").toString("latin1")).not.toContain("probUpBps");

    // a redelivery finds nothing missing
    expect(await seller.seller.redeliver({ callId: r.callId })).toMatchObject({ stored: 0, alreadyDelivered: 1, complete: true });
  });

  it("streams new deliveries live", { timeout: 60_000 }, async () => {
    const received: DecryptedCall[] = [];
    const stop = buyer.buyer.stream((c) => received.push(c), { subId });
    await new Promise((r) => setTimeout(r, 500));
    const r = await seller.seller.commitCall({ channelId, symbol: "BTC/USD", probUp: 0.4 });
    calls.push(r.callId);
    await until(async () => received.length === 1);
    stop();
    expect(received[0]).toMatchObject({ callId: r.callId, probUp: 0.4, verified: true });
  });

  it("resolves its own calls from the journal and every check passes from the chain", { timeout: 120_000 }, async () => {
    const t = await now(chain);
    await pushPrice(chain, chain.deployment.feedEth, 3000_00000000n, t + 5n);
    await pushPrice(chain, chain.deployment.feedBtc, 90000_00000000n, t + 5n);
    await warp(chain, 3700);
    await pushPrice(chain, chain.deployment.feedEth, 3010_00000000n, t + 3700n);
    await pushPrice(chain, chain.deployment.feedBtc, 89000_00000000n, t + 3700n);
    for (const id of calls) await seller.seller.resolveOwn({ callId: id });
    const v = await reader.verify.call(calls[0]!);
    expect(v.status).toBe("RESOLVED");
    expect(v.checks.map((c) => c.name)).toEqual([
      "revealed call matches its commitment",
      "start round is the first at or after the commit",
      "end round is the first at or after the horizon",
      "prices match the feed",
      "score follows from probability and prices",
    ]);
    expect(v.ok).toBe(true);
    // 0.72 up and it went up: Brier 0.0784 -> score 0.25 - 0.0784
    expect(v.score).toBe(17_160_000n);
    expect((await reader.verify.call(calls[1]!)).score).toBe(25_000_000n - 1_600_0000n);
  });

  it("settles after the period and the channel verifies against the API record", { timeout: 180_000 }, async () => {
    // a third call that the seller never reveals, scored as unrevealed by expiry
    await rawCommit(chain, channelId, (await seller.asset("ETH/USD")).assetId, 6000);
    await warp(chain, 8 * 86400 + 3600);
    const { callBookAbi } = await import("@chronoseal/chain");
    const count = await chain.publicClient.readContract({ address: chain.deployment.callBook, abi: callBookAbi, functionName: "callCount" });
    const lastId = count;
    const w = chain.wallet(chain.keeper);
    const hash = await w.writeContract({ address: chain.deployment.callBook, abi: callBookAbi, functionName: "expire", args: [lastId], chain: w.chain, account: chain.keeper });
    await chain.publicClient.waitForTransactionReceipt({ hash });

    await buyer.buyer.settle(subId);
    const sub = await getSubscription(chain.publicClient, chain.deployment.escrow, subId);
    expect(sub?.state).toBe("SETTLED");
    await expect(buyer.buyer.settle(subId)).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await until(async () => {
      const list = (await reader.read.channelCalls(channelId)).data;
      return list.length === 3 && list.every((c) => c.status !== "COMMITTED");
    });
    await recomputeRecords(db);
    const r = await reader.verify.channel(channelId);
    // BTC had no price after the third call's horizon, so its expiry is VOID rather than a penalty
    expect(r).toMatchObject({ ok: true, calls: 3, scored: 2, apiMismatches: [] });
    const third = await reader.verify.call(3n);
    expect(third).toMatchObject({ status: "VOID", ok: true });
    expect(third.checks.map((c) => c.name)).toContain("void because an asset had no price after the horizon");
  });

  it("runs the CLI against the same setup", { timeout: 60_000 }, async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = (c: Chronoseal) => ({ out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: {}, client: async () => c });
    expect(await run(["verify", "--call", calls[0]!.toString(), "--json"], io(reader))).toBe(0);
    expect(JSON.parse(out.pop()!)).toMatchObject({ ok: true, status: "RESOLVED" });
    expect(await run(["verify", "--channel", channelId.toString()], io(reader))).toBe(0);
    expect(out.pop()).toMatch(/^Channel \d+: OK/);
    expect(await run(["channel", "show", channelId.toString()], io(reader))).toBe(0);
    expect(out.pop()).toContain("ETH 1h momentum");
    expect(await run(["channel", "list"], io(seller))).toBe(0);
    expect(out.pop()).toContain("ETH 1h momentum");
    expect(await run(["inbox", "--sub", subId.toString()], io(buyer))).toBe(0);
    expect(out.slice(-2).every((l) => l.includes("verified"))).toBe(true);
    expect(await run(["channel", "price", channelId.toString(), "30"], io(seller))).toBe(0);
    expect(await run(["channel", "pause", channelId.toString()], io(seller))).toBe(0);
    expect(await run(["subscribe", channelId.toString()], io(buyer))).toBe(2);
    expect(err.pop()).toMatch(/CONTRACT_REVERT|NotAccepting/);
    expect(await run(["call", channelId.toString(), "ETH/USD", "2"], io(seller))).toBe(2);
    expect(err.pop()).toMatch(/INVALID_INPUT/);
    expect(await run(["nonsense"], io(reader))).toBe(1);
  });

  it("wraps API errors with their codes", async () => {
    const e = await reader.read.channel(999n).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ChronosealError);
    expect(e).toMatchObject({ code: "API_ERROR", details: { status: 404, apiCode: "CHANNEL_NOT_FOUND" } });
  });
});
