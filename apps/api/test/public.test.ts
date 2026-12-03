import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLog, corporateActions, indexedBlocks } from "@chronoseal/db";
import { APP_URL, BTC, ETH, FEED_BTC, FEED_ETH, T0, makeApi, nextIp, roundsEvery, seed, wallet, type Seed, type TestApi } from "./helpers.js";
import { csvCell, scoreSeries } from "../src/routes/channels.js";

let t: TestApi;
let s: Seed;
beforeAll(async () => {
  t = await makeApi();
  s = await seed(t.db, { seller: wallet().address, buyer: wallet().address, other: wallet().address });
  t.chain.feeds[FEED_ETH.toLowerCase()] = roundsEvery(T0, 600, 1000);
  t.chain.feeds[FEED_BTC.toLowerCase()] = roundsEvery(T0, 600, 3, 90_000_00000000n);
});
afterAll(async () => t?.close());

const get = (url: string, ip = "203.0.113.9") => t.app.inject({ method: "GET", url, remoteAddress: ip });

describe("conventions", () => {
  it("reports server errors with the route pattern only", async () => {
    const original = t.db.select.bind(t.db);
    (t.db as { select: unknown }).select = () => {
      throw new Error("query failed");
    };
    try {
      const r = await get("/v1/sellers/0x00000000000000000000000000000000000000aa?ref=secret", nextIp());
      expect(r.statusCode).toBe(500);
      expect(r.json().error.code).toBe("INTERNAL");
    } finally {
      (t.db as { select: unknown }).select = original;
    }
    const last = t.serverErrors.at(-1)!;
    expect(last.context).toEqual({ route: "/v1/sellers/:address", method: "GET", requestId: expect.stringMatching(/^req_/) });
    expect(JSON.stringify(last.context)).not.toContain("secret");
  });

  it("lets the website read with credentials and refuses other origins", async () => {
    const ok = await t.app.inject({ method: "GET", url: "/v1/stats", headers: { origin: APP_URL } });
    expect(ok.headers["access-control-allow-origin"]).toBe(APP_URL);
    expect(ok.headers["access-control-allow-credentials"]).toBe("true");
    const other = await t.app.inject({ method: "GET", url: "/v1/stats", headers: { origin: "https://elsewhere.example" } });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("adds freshness to bodies and the indexed block to headers", async () => {
    const r = await get("/v1/channels");
    expect(r.headers["x-chronoseal-block"]).toBe("990");
    expect(r.headers["x-request-id"]).toMatch(/^req_/);
    expect(r.json().meta).toEqual({ indexedBlock: "990", finalizedBlock: "900", stale: false });
  });

  it("marks data stale when the indexer stopped moving", async () => {
    const saved = t.clock.now;
    t.clock.now = new Date(saved.getTime() + 10 * 60_000);
    try {
      expect((await get("/v1/stats")).json().meta.stale).toBe(true);
    } finally {
      t.clock.now = saved;
    }
  });

  it("uses one error envelope", async () => {
    const r = await get("/v1/channels?sort=nope");
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ error: { code: "VALIDATION_FAILED", requestId: expect.stringMatching(/^req_/) } });
    expect((await get("/v1/channels?unknown=1")).statusCode).toBe(400);
    const nf = await get("/v1/nothing-here");
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe("NOT_FOUND");
  });

  it("limits public reads per client and keeps serving when the store is down", async () => {
    const ip = "203.0.113.200";
    for (let i = 0; i < 300; i++) expect((await get("/v1/health", ip)).statusCode).not.toBe(429);
    const over = await get("/v1/health", ip);
    expect(over.statusCode).toBe(429);
    expect(over.headers["ratelimit-limit"]).toBe("300");
    t.kv.down = true;
    try {
      const r = await get("/v1/channels", "203.0.113.201");
      expect(r.statusCode).toBe(200);
      expect(r.headers["ratelimit-remaining"]).toBe("299");
    } finally {
      t.kv.down = false;
    }
  });
});

describe("health and config", () => {
  it("reports dependencies and indexer lag", async () => {
    const r = await get("/v1/health", nextIp());
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, db: true, redis: true, rpc: true, indexerLagBlocks: 10, indexerLagSeconds: null });
    await t.db.insert(indexedBlocks).values({ blockNumber: 990n, blockHash: "0x01", parentHash: "0x00", timestamp: new Date("2026-11-20T11:58:30Z") });
    expect((await get("/v1/health", nextIp())).json().indexerLagSeconds).toBe(90);
    expect((await get("/v1/health", nextIp())).json().reconcile).toBeNull();
    await t.db.insert(auditLog).values({ action: "reconcile", target: "990", meta: { checked: 40, mismatches: [], mismatchCount: 2 }, at: new Date("2026-11-20T11:00:00Z") });
    expect((await get("/v1/health", nextIp())).json().reconcile).toEqual({ at: "2026-11-20T11:00:00.000Z", block: "990", mismatches: 2 });
    t.kv.down = true;
    try {
      const down = await get("/v1/health", nextIp());
      expect(down.statusCode).toBe(503);
      expect(down.json()).toMatchObject({ ok: false, redis: false });
    } finally {
      t.kv.down = false;
    }
  });

  it("serves chain, contract and protocol configuration", async () => {
    const r = (await get("/v1/config")).json();
    expect(r).toMatchObject({
      chainId: 4663,
      usdgDecimals: 6,
      horizons: [3600, 14400, 86400, 604800],
      periods: [604800, 2592000],
      params: { feeBps: 1000, resolveWindowSeconds: 604800, minCallsPerPeriod: 20 },
      drand: { periodSeconds: 3, genesisTime: 1692803367 },
    });
    expect(r.contracts.callBook).toBe("0x00000000000000000000000000000000000000c1");
    expect(r.signIn).toEqual({ domain: "app.chronoseal.test", uri: "https://app.chronoseal.test", statement: "Sign in to Chronoseal. This does not send a transaction or cost gas." });
  });

  it("lists assets with cached latest prices", async () => {
    const r = (await get("/v1/assets")).json();
    expect(r.data.map((a: { symbol: string }) => a.symbol)).toEqual(["AAPL", "BTC/USD", "ETH/USD"]);
    const eth = r.data.find((a: { symbol: string }) => a.symbol === "ETH/USD");
    expect(eth.price).toMatchObject({ answer: String(3000_00000000n + 999n), decimals: 8 });
    expect(r.data.find((a: { symbol: string }) => a.symbol === "AAPL")).toMatchObject({ enabled: false, price: null });
  });
});

describe("channels", () => {
  it("formats a channel with its record and only verified metadata", async () => {
    const r = (await get("/v1/channels/1")).json();
    expect(r).toMatchObject({
      channelId: "1",
      seller: s.seller,
      sellerName: "Northbound",
      name: "ETH & BTC 1h",
      description: "Momentum <b>model</b>",
      horizonSeconds: 3600,
      price: { raw: "25000000", decimals: 6, formatted: "25.00", symbol: "USDG" },
      fullPayBrier: 0.23,
      record: { verdict: "SKILL", scoreCi95: [0.5, 5.7], callsResolved: 35, sellerRevenue: { formatted: "6.75" } },
      finality: "final",
    });
    expect(r.assets.map((a: { symbol: string }) => a.symbol).sort()).toEqual(["BTC/USD", "ETH/USD"]);
    const two = (await get("/v1/channels/2")).json();
    expect(two).toMatchObject({ name: null, metadataStatus: "mismatch", record: { verdict: "INSUFFICIENT", callsTotal: 0 } });
    expect((await get("/v1/channels/99")).json().error.code).toBe("CHANNEL_NOT_FOUND");
    expect((await get("/v1/channels/abc")).statusCode).toBe(400);
  });

  it("filters and sorts", async () => {
    const ids = async (q: string) => (await get(`/v1/channels${q}`)).json().data.map((c: { channelId: string }) => c.channelId);
    expect(await ids("")).toEqual(["1", "2"]);
    expect(await ids("?sort=price")).toEqual(["1", "2"]);
    expect(await ids("?sort=newest")).toEqual(["2", "1"]);
    expect(await ids("?sort=revenue")).toEqual(["1", "2"]);
    expect(await ids("?asset=AAPL")).toEqual(["2"]);
    expect(await ids("?asset=eth%2Fusd&asset=AAPL")).toEqual(["1", "2"]);
    expect(await ids(`?asset=${BTC}`)).toEqual(["1"]);
    expect(await ids("?horizon=86400")).toEqual(["2"]);
    expect(await ids("?period=604800")).toEqual(["1"]);
    expect(await ids("?verdict=SKILL")).toEqual(["1"]);
    expect(await ids("?verdict=INSUFFICIENT")).toEqual(["2"]);
    expect(await ids("?accepting=true")).toEqual(["1"]);
    expect(await ids("?accepting=false")).toEqual(["2"]);
    expect(await ids("?maxPrice=30000000")).toEqual(["1"]);
    expect((await get("/v1/channels?horizon=60")).statusCode).toBe(400);
  });

  it("paginates with an opaque cursor tied to the sort", async () => {
    const p1 = (await get("/v1/channels?limit=1&sort=newest")).json();
    expect(p1.data.map((c: { channelId: string }) => c.channelId)).toEqual(["2"]);
    const p2 = (await get(`/v1/channels?limit=1&sort=newest&cursor=${p1.nextCursor}`)).json();
    expect(p2.data.map((c: { channelId: string }) => c.channelId)).toEqual(["1"]);
    expect(p2.nextCursor).toBeNull();
    expect((await get(`/v1/channels?limit=1&sort=price&cursor=${p1.nextCursor}`)).statusCode).toBe(400);
    expect((await get("/v1/channels?cursor=bm90LWpzb24")).statusCode).toBe(400);
  });

  it("lists a channel's calls newest first with filters", async () => {
    const p1 = (await get("/v1/channels/1/calls?limit=5")).json();
    expect(p1.data.map((c: { seq: string }) => c.seq)).toEqual(["39", "38", "37", "36", "35"]);
    expect(p1.data[0]).toMatchObject({ status: "COMMITTED", revealed: null, score: null, finality: "soft" });
    expect(p1.data[0].opensAt).toBe(new Date(T0.getTime() + (39 * 60 + 60) * 60_000).toISOString());
    const p2 = (await get(`/v1/channels/1/calls?limit=5&cursor=${p1.nextCursor}`)).json();
    expect(p2.data[0].seq).toBe("34");
    expect(p2.data[0].revealed).toMatchObject({ symbol: "ETH/USD", priceDecimals: 8, probUp: 0.7, outcome: "UP", brier: 0.09 });
    const unrevealed = (await get("/v1/channels/1/calls?status=UNREVEALED")).json().data;
    expect(unrevealed.map((c: { seq: string; score: number }) => [c.seq, c.score])).toEqual([
      ["36", -75000000],
      ["35", -75000000],
    ]);
    expect((await get("/v1/channels/1/calls?asset=BTC%2FUSD&limit=100")).json().data.every((c: { revealed: { symbol: string } }) => c.revealed.symbol === "BTC/USD")).toBe(true);
    const ranged = (await get(`/v1/channels/1/calls?from=${new Date(T0.getTime() + 60 * 60_000).toISOString()}&to=${new Date(T0.getTime() + 3 * 60 * 60_000).toISOString()}`)).json();
    expect(ranged.data.map((c: { seq: string }) => c.seq)).toEqual(["2", "1"]);
  });

  it("gives a cumulative score series", async () => {
    const r = (await get("/v1/channels/1/score-series")).json();
    expect(r.data).toHaveLength(37);
    const last = r.data[36];
    expect(last.resolvedCount).toBe(37);
    const expected = (26 * 16 + 9 * -24 + 2 * -75) / 37;
    expect(last.meanScore).toBeCloseTo(expected, 9);
    expect(last.ciLow).toBeLessThan(last.meanScore);
    expect(r.data[0].ciLow).toBeNull();
    const many = scoreSeries(Array.from({ length: 2000 }, (_, i) => ({ score: i % 2 ? 1 : -1, at: new Date(i * 1000) })));
    expect(many).toHaveLength(500);
    expect(many[499]!.resolvedCount).toBe(2000);
  });

  it("exports scored calls to object storage and redirects there", async () => {
    const r = await get("/v1/channels/1/export?format=csv", "203.0.113.50");
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe("https://assets.test/exports/channel-1-990.csv");
    const csv = t.store.objects.get("exports/channel-1-990.csv")!.body.toString();
    const lines = csv.trim().split("\n");
    expect(lines[0]!.startsWith("callId,seq,status,commitment")).toBe(true);
    expect(lines).toHaveLength(39);
    const again = await get("/v1/channels/1/export?format=csv", "203.0.113.50");
    expect(again.headers.location).toBe(r.headers.location);
    const json = await get("/v1/channels/1/export", "203.0.113.50");
    const doc = JSON.parse(t.store.objects.get("exports/channel-1-990.json")!.body.toString());
    expect(json.statusCode).toBe(302);
    expect(doc.calls).toHaveLength(38);
    expect(csvCell("=HYPERLINK()")).toBe("'=HYPERLINK()");
    expect(csvCell("-24000000")).toBe("-24000000");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    for (let i = 0; i < 7; i++) await get("/v1/channels/1/export", "203.0.113.50");
    expect((await get("/v1/channels/1/export", "203.0.113.50")).statusCode).toBe(429);
  });
});

describe("calls", () => {
  it("lists the latest calls across channels and shows one call", async () => {
    const r = (await get("/v1/calls?limit=3")).json();
    expect(r.data.map((c: { callId: string }) => c.callId)).toEqual(["139", "138", "137"]);
    expect(r.data[0].channel).toEqual({ name: "ETH & BTC 1h", horizonSeconds: 3600 });
    expect((await get("/v1/calls?limit=51")).statusCode).toBe(400);
    expect((await get("/v1/calls?status=VOID")).json().data.map((c: { callId: string }) => c.callId)).toEqual(["137"]);
    const one = (await get("/v1/calls/100")).json();
    expect(one).toMatchObject({ callId: "100", channelId: "1", seq: "0", status: "RESOLVED", resolveTx: expect.stringMatching(/^0x/) });
    expect(one.revealed.start.roundId).toBe(((1n << 64n) | 10n).toString());
    expect(one.revealed.priceDecimals).toBe(8);
    expect(one.corporateActions).toEqual([]);
    const day = one.committedAt.slice(0, 10);
    await t.db.insert(corporateActions).values([
      { id: "0xa1", tokenSymbol: "ETH/USD", type: "CASH_DIVIDEND", status: "COMPLETED", processDate: day, details: { cashDividend: { rate: "0.25" } }, fetchedAt: T0 },
      { id: "0xa2", tokenSymbol: "ETH/USD", type: "FORWARD_SPLIT", status: "COMPLETED", processDate: "2020-01-01", details: {}, fetchedAt: T0 },
    ]);
    expect((await get("/v1/calls/100")).json().corporateActions).toEqual([
      { id: "0xa1", type: "CASH_DIVIDEND", status: "COMPLETED", processDate: day, details: { cashDividend: { rate: "0.25" } } },
    ]);
    // A sealed call names no asset, so nothing is matched against it.
    expect((await get("/v1/calls/139")).json().corporateActions).toEqual([]);
    expect((await get("/v1/calls/999")).json().error.code).toBe("CALL_NOT_FOUND");
  });

  it("hints the rounds the contract will accept", async () => {
    // call 139 committed at T0 + 39h; rounds every 10 minutes from T0
    const committed = T0.getTime() + 39 * 3600_000;
    const saved = t.clock.now;
    try {
      t.clock.now = new Date(committed + 1800_000);
      expect((await get(`/v1/calls/139/rounds-hint?assetId=${ETH}`)).json()).toMatchObject({ ready: false, reason: "HORIZON_NOT_REACHED" });
      t.clock.now = new Date(committed + 3700_000);
      expect((await get("/v1/calls/139/rounds-hint")).statusCode).toBe(400);
      expect((await get(`/v1/calls/139/rounds-hint?assetId=${"0x" + "c".repeat(64)}`)).statusCode).toBe(400);
      const ok = (await get(`/v1/calls/139/rounds-hint?assetId=${ETH}`)).json();
      const startIdx = 39 * 6 + 1; // first round at or after the commit
      expect(ok).toMatchObject({ ready: true, reason: null, startRoundId: ((1n << 64n) | BigInt(startIdx)).toString(), endRoundId: ((1n << 64n) | BigInt(startIdx + 6)).toString() });
      const btc = (await get(`/v1/calls/139/rounds-hint?assetId=${BTC}`)).json();
      expect(btc).toMatchObject({ ready: false, reason: "NO_START_ROUND_YET" });
      expect((await get("/v1/calls/100/rounds-hint")).json()).toMatchObject({ reason: "ALREADY_FINAL" });
    } finally {
      t.clock.now = saved;
    }
  });
});

describe("sellers and stats", () => {
  it("shows a seller with channels and 404s otherwise", async () => {
    const r = (await get(`/v1/sellers/${s.seller}`)).json();
    expect(r).toMatchObject({ address: s.seller, displayName: "Northbound" });
    expect(r.channels.map((c: { channelId: string }) => c.channelId)).toEqual(["2", "1"]);
    expect((await get(`/v1/sellers/${s.buyer}`)).json().error.code).toBe("SELLER_NOT_FOUND");
  });

  it("totals the protocol", async () => {
    const r = (await get("/v1/stats")).json();
    expect(r).toMatchObject({
      calls: 40,
      callsResolved: 38,
      channels: 2,
      buyers: 2,
      usdgEscrowed: { raw: "50000000" },
      usdgHeld: { raw: "25000000" },
      usdgPaidToSellers: { raw: "6750000" },
      usdgRefunded: { raw: "17500000" },
      usdgFees: { raw: "750000" },
    });
  });

  it("serves daily series in a bounded range", async () => {
    expect((await get("/v1/stats/daily")).json()).toMatchObject({ from: "2026-08-23", to: "2026-11-20", data: [] });
    expect((await get("/v1/stats/daily?from=2025-01-01&to=2026-11-20")).statusCode).toBe(400);
    expect((await get("/v1/stats/daily?from=bad")).statusCode).toBe(400);
  });
});

describe("openapi", () => {
  it("documents every endpoint", async () => {
    const doc = (await get("/v1/openapi.json")).json();
    const paths = Object.keys(doc.paths);
    for (const p of [
      "/v1/health",
      "/v1/config",
      "/v1/assets",
      "/v1/channels",
      "/v1/channels/{channelId}",
      "/v1/channels/{channelId}/calls",
      "/v1/channels/{channelId}/score-series",
      "/v1/channels/{channelId}/export",
      "/v1/calls",
      "/v1/calls/{callId}",
      "/v1/calls/{callId}/rounds-hint",
      "/v1/sellers/{address}",
      "/v1/stats",
      "/v1/stats/daily",
      "/v1/stream/public",
      "/v1/auth/nonce",
      "/v1/auth/verify",
      "/v1/auth/logout",
      "/v1/me",
      "/v1/me/subscriptions",
      "/v1/me/subscriptions/{subId}",
      "/v1/me/deliveries",
      "/v1/me/stream",
      "/v1/me/channels",
      "/v1/me/channels/{channelId}/delivery-status",
      "/v1/me/earnings",
      "/v1/me/activity",
      "/v1/me/webhooks",
      "/v1/me/webhooks/{id}",
      "/v1/me/webhooks/{id}/test",
      "/v1/me/webhooks/{id}/attempts",
      "/v1/me/sessions",
      "/v1/me/sessions/{id}",
      "/v1/metadata",
      "/v1/deliveries",
      "/v1/sellers/profile",
    ]) {
      expect(paths, p).toContain(p);
    }
  });
});

