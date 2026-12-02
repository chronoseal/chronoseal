import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { keccak256, toHex } from "viem";
import { auditLog, deliveries, sellers, subscriptions, webhookEvents, webhooks } from "@chronoseal/db";
import { makeApi, seed, signIn, wallet, type Seed, type TestApi } from "./helpers.js";

let t: TestApi;
let s: Seed;
const seller = wallet();
const buyer = wallet();
const other = wallet();
let HS: { authorization: string };
let HB: { authorization: string };

beforeAll(async () => {
  t = await makeApi();
  s = await seed(t.db, { seller: seller.address, buyer: buyer.address, other: other.address });
  HS = await signIn(t, seller);
  HB = await signIn(t, buyer);
});
afterAll(async () => t?.close());

const box = (fill: number, size = 120) => Buffer.alloc(size, fill).toString("base64");
const post = (items: unknown[], h = HS) => t.app.inject({ method: "POST", url: "/v1/deliveries", headers: h, payload: { items } });

describe("sealed delivery relay", () => {
  beforeEach(async () => {
    await t.db.delete(deliveries);
  });

  it("stores valid items and reports each item's status", async () => {
    const r = await post([
      { callId: "100", subId: "7", ciphertext: box(1) },
      { callId: "100", subId: "7", ciphertext: box(1) },
      { callId: "101", subId: "7", ciphertext: box(2) },
      { callId: "999", subId: "7", ciphertext: box(3) },
      { callId: "100", subId: "9", ciphertext: box(3) },
      { callId: "135", subId: "7", ciphertext: box(3) },
      { callId: "100", subId: "8", ciphertext: box(3) },
      { callId: "102", subId: "7", ciphertext: box(3, 47) },
      { callId: "102", subId: "7", ciphertext: box(3, 4097) },
      { callId: "102", subId: "7", ciphertext: "not base64!" },
    ]);
    expect(r.statusCode).toBe(200);
    expect(r.json().results.map((x: { status: string }) => x.status)).toEqual([
      "STORED",
      "DUPLICATE",
      "STORED",
      "CALL_NOT_INDEXED",
      "SUBSCRIPTION_NOT_FOUND",
      "OUTSIDE_WINDOW",
      "SUBSCRIPTION_NOT_OPEN",
      "INVALID_CIPHERTEXT",
      "INVALID_CIPHERTEXT",
      "INVALID_CIPHERTEXT",
    ]);
    expect(r.json().results[3].retryAfterMs).toBe(2000);
    const rows = await t.db.select().from(deliveries);
    expect(rows).toHaveLength(2);
    expect(rows.find((d) => d.callId === 100n)?.latencyMs).toBe(new Date("2026-11-20T12:00:00Z").getTime() - new Date("2026-11-01T00:00:00Z").getTime());
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.action, "delivery.batch"));
    expect(audit.at(-1)?.meta).toMatchObject({ items: 10, stored: 2, conflicts: 0 });
  });

  it("keeps the first ciphertext when a different one is sent for the same pair", async () => {
    await post([{ callId: "100", subId: "7", ciphertext: box(1) }]);
    const r = await post([{ callId: "100", subId: "7", ciphertext: box(9) }]);
    expect(r.json().results[0].status).toBe("CONFLICT");
    const [row] = await t.db.select().from(deliveries).where(and(eq(deliveries.callId, 100n), eq(deliveries.subId, 7n)));
    expect(row?.ciphertext?.equals(Buffer.alloc(120, 1))).toBe(true);
  });

  it("refuses calls that are not the sender's", async () => {
    const r = await post([{ callId: "100", subId: "7", ciphertext: box(1) }], HB);
    expect(r.json().results[0].status).toBe("NOT_YOUR_CALL");
    expect(await t.db.select().from(deliveries)).toHaveLength(0);
  });

  it("checks the call and subscription belong to the same channel", async () => {
    await t.db.insert(subscriptions).values({
      subId: 9n,
      channelId: 2n,
      buyer: s.buyer,
      deliveryKey: `0x${"9".repeat(64)}`,
      price: 90_000_000n,
      feeBps: 1000,
      minCalls: 20,
      startTime: new Date("2026-10-01T00:00:00Z"),
      endTime: new Date("2026-12-31T00:00:00Z"),
      startSeq: 0n,
      state: "ACTIVE",
      subscribeTx: `0x${"7".repeat(64)}`,
      finality: "soft",
    });
    const r = await post([{ callId: "100", subId: "9", ciphertext: box(1) }]);
    expect(r.json().results[0].status).toBe("WRONG_CHANNEL");
  });

  it("publishes to the buyer and writes a webhook event when the buyer listens", async () => {
    await t.db.insert(webhooks).values({ owner: s.buyer, url: "https://hooks.example.com/x", secretEnc: Buffer.alloc(40), events: ["delivery.created"] });
    const got: string[] = [];
    const off = await t.kv.subscribe(`deliveries:${s.buyer}`, (m) => got.push(m));
    await post([{ callId: "101", subId: "7", ciphertext: box(5) }]);
    await off();
    expect(got).toHaveLength(1);
    expect(JSON.parse(got[0]!)).toMatchObject({ type: "delivery.created", data: { callId: "101", subId: "7", channelId: "1", ciphertext: box(5) } });
    const [ev] = await t.db.select().from(webhookEvents).where(eq(webhookEvents.type, "delivery.created"));
    expect(ev?.owner).toBe(s.buyer);
    expect(ev?.payload).toMatchObject({ type: "delivery.created", data: { callId: "101", subId: "7" } });
  });

  it("validates batch size and refuses writes when the limit store is down", async () => {
    expect((await post([])).statusCode).toBe(400);
    expect((await post(Array.from({ length: 501 }, () => ({ callId: "100", subId: "7", ciphertext: box(1) })))).statusCode).toBe(400);
    t.kv.down = true;
    try {
      const r = await post([{ callId: "100", subId: "7", ciphertext: box(1) }]);
      expect(r.statusCode).toBe(503);
    } finally {
      t.kv.down = false;
    }
  });
});

describe("metadata documents", () => {
  it("stores valid documents content-addressed and returns the onchain hash", async () => {
    const doc = { schema: "chronoseal.channel.v1", name: "  ETH 4h  ", description: "Line one\nLine two" };
    const r = await t.app.inject({ method: "POST", url: "/v1/metadata", headers: HS, payload: doc });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.uri).toMatch(/^https:\/\/assets\.test\/metadata\/[0-9a-f]{64}\.json$/);
    const stored = t.store.objects.get(body.uri.replace("https://assets.test/", ""))!;
    expect(stored.contentType).toBe("application/json");
    expect(keccak256(toHex(stored.body))).toBe(body.keccak256);
    expect(JSON.parse(stored.body.toString()).name).toBe("ETH 4h");
  });

  it("rejects documents that do not match the schema", async () => {
    const r = await t.app.inject({ method: "POST", url: "/v1/metadata", headers: HS, payload: { schema: "chronoseal.channel.v1", name: "x", script: "<script>" } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe("METADATA_SCHEMA");
    expect(r.json().error.details.issues.join(" ")).toMatch(/unknown field script/);
    const big = await t.app.inject({ method: "POST", url: "/v1/metadata", headers: HS, payload: { schema: "chronoseal.channel.v1", name: "x".repeat(9000) } });
    expect(big.statusCode).toBe(413);
  });

  it("sets a seller profile only from a document whose hash matches", async () => {
    const up = (await t.app.inject({ method: "POST", url: "/v1/metadata", headers: HS, payload: { schema: "chronoseal.seller.v1", displayName: "North Star", bio: "" } })).json();
    const bad = await t.app.inject({ method: "POST", url: "/v1/sellers/profile", headers: HS, payload: { uri: up.uri, hash: `0x${"0".repeat(64)}` } });
    expect(bad.statusCode).toBe(422);
    const ok = await t.app.inject({ method: "POST", url: "/v1/sellers/profile", headers: HS, payload: { uri: up.uri, hash: up.keccak256 } });
    expect(ok.statusCode).toBe(200);
    const [row] = await t.db.select().from(sellers).where(eq(sellers.address, s.seller));
    expect(row?.displayName).toBe("North Star");
    const notSeller = await t.app.inject({ method: "POST", url: "/v1/sellers/profile", headers: HB, payload: { uri: up.uri, hash: up.keccak256 } });
    expect(notSeller.statusCode).toBe(403);
    const channelDoc = (await t.app.inject({ method: "POST", url: "/v1/metadata", headers: HS, payload: { schema: "chronoseal.channel.v1", name: "A channel" } })).json();
    const wrongKind = await t.app.inject({ method: "POST", url: "/v1/sellers/profile", headers: HS, payload: { uri: channelDoc.uri, hash: channelDoc.keccak256 } });
    expect(wrongKind.statusCode).toBe(422);
  });
});
