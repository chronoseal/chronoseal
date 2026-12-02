import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { deliveries, sessions } from "@chronoseal/db";
import { makeApi, seed, signIn, wallet, type Seed, type TestApi } from "./helpers.js";

let t: TestApi;
let s: Seed;
const seller = wallet();
const buyer = wallet();
const other = wallet();
const stranger = wallet();
let H: { seller: { authorization: string }; buyer: { authorization: string }; other: { authorization: string }; stranger: { authorization: string } };

beforeAll(async () => {
  t = await makeApi();
  s = await seed(t.db, { seller: seller.address, buyer: buyer.address, other: other.address });
  H = { seller: await signIn(t, seller), buyer: await signIn(t, buyer), other: await signIn(t, other), stranger: await signIn(t, stranger) };
  await t.db.insert(deliveries).values([
    { callId: s.callIds[0]!, subId: s.subId, buyer: s.buyer, ciphertext: Buffer.alloc(64, 1), receivedAt: new Date("2026-11-01T00:00:05Z"), latencyMs: 5000 },
    { callId: s.callIds[1]!, subId: s.subId, buyer: s.buyer, ciphertext: Buffer.alloc(64, 2), receivedAt: new Date("2026-11-01T01:00:07Z"), latencyMs: 7000 },
    { callId: s.callIds[0]!, subId: s.otherSubId, buyer: s.other, ciphertext: Buffer.alloc(64, 3), receivedAt: new Date("2026-11-01T00:00:09Z"), latencyMs: 9000 },
  ]);
});
afterAll(async () => t?.close());

const get = (url: string, h: { authorization: string }) => t.app.inject({ method: "GET", url, headers: h });

describe("every signed-in endpoint", () => {
  it.each([
    ["GET", "/v1/me"],
    ["GET", "/v1/me/subscriptions"],
    ["GET", "/v1/me/subscriptions/7"],
    ["GET", "/v1/me/deliveries"],
    ["GET", "/v1/me/channels"],
    ["GET", "/v1/me/channels/1/delivery-status"],
    ["GET", "/v1/me/earnings"],
    ["GET", "/v1/me/activity"],
    ["GET", "/v1/me/sessions"],
    ["DELETE", `/v1/me/sessions/${"a".repeat(64)}`],
    ["GET", "/v1/me/webhooks"],
    ["POST", "/v1/me/webhooks"],
    ["DELETE", "/v1/me/webhooks/00000000-0000-4000-8000-000000000000"],
    ["POST", "/v1/me/webhooks/00000000-0000-4000-8000-000000000000/test"],
    ["GET", "/v1/me/webhooks/00000000-0000-4000-8000-000000000000/attempts"],
    ["GET", "/v1/me/stream"],
    ["POST", "/v1/deliveries"],
    ["POST", "/v1/metadata"],
    ["POST", "/v1/sellers/profile"],
  ])("%s %s needs a session", async (method, url) => {
    const r = await t.app.inject({ method: method as "GET", url, payload: method === "POST" ? {} : undefined });
    expect([400, 401]).toContain(r.statusCode);
    if (r.statusCode === 400) expect(r.json().error.code).toBe("VALIDATION_FAILED");
    else expect(r.json().error.code).toBe("UNAUTHENTICATED");
  });
});

describe("buyer views", () => {
  it("lists only your own subscriptions, with a projection", async () => {
    const r = (await get("/v1/me/subscriptions", H.buyer)).json();
    expect(r.data).toHaveLength(1);
    const sub = r.data[0];
    // window covers calls 0..29: 30 resolved; 22 up at +16, 8 down at -24
    expect(sub).toMatchObject({ subId: "7", state: "ACTIVE", callsInWindow: 30, callsResolved: 30, deliveriesReceived: 2, settlement: null });
    const sum = 22 * 16_000_000 - 8 * 24_000_000;
    expect(sub.projected.sumScore).toBe(String(sum));
    expect(sub.projected.q).toBeCloseTo(Math.min(1, sum / (30 * 2_000_000)), 12);
    expect(Number(sub.projected.sellerAmount.raw) + Number(sub.projected.feeAmount.raw) + Number(sub.projected.refundAmount.raw)).toBe(25_000_000);
    expect((await get("/v1/me/subscriptions", H.stranger)).json().data).toEqual([]);
    expect((await get("/v1/me/subscriptions?state=SETTLED", H.other)).json().data[0].settlement).toMatchObject({ n: 10, sellerAmount: { raw: "6750000" } });
  });

  it("hides other buyers' subscriptions", async () => {
    expect((await get("/v1/me/subscriptions/7", H.buyer)).statusCode).toBe(200);
    for (const h of [H.other, H.seller, H.stranger]) {
      const r = await get("/v1/me/subscriptions/7", h);
      expect(r.statusCode).toBe(404);
      expect(r.json().error.code).toBe("SUBSCRIPTION_NOT_FOUND");
    }
  });

  it("returns only your deliveries, oldest first, and marks them fetched", async () => {
    const r = (await get("/v1/me/deliveries?limit=1", H.buyer)).json();
    expect(r.data).toHaveLength(1);
    expect(r.data[0]).toMatchObject({ callId: "100", subId: "7", channelId: "1", ciphertext: Buffer.alloc(64, 1).toString("base64") });
    const r2 = (await get(`/v1/me/deliveries?limit=1&cursor=${r.nextCursor}`, H.buyer)).json();
    expect(r2.data.map((d: { callId: string }) => d.callId)).toEqual(["101"]);
    expect(r2.nextCursor).toBeNull();
    const rows = await t.db.select().from(deliveries).where(eq(deliveries.subId, s.subId));
    expect(rows.every((d) => d.fetchedAt !== null)).toBe(true);
    const [theirs] = await t.db.select().from(deliveries).where(eq(deliveries.subId, s.otherSubId));
    expect(theirs?.fetchedAt).toBeNull();
    expect((await get("/v1/me/deliveries?subId=8", H.buyer)).json().data).toEqual([]);
    expect((await get(`/v1/me/deliveries?since=${encodeURIComponent("2026-11-01T00:00:06Z")}`, H.buyer)).json().data.map((d: { callId: string }) => d.callId)).toEqual(["101"]);
  });

  it("shows activity that involves your address only", async () => {
    const mine = (await get("/v1/me/activity", H.buyer)).json().data.map((e: { event: string; args: { subId?: string } }) => `${e.event}:${e.args.subId ?? ""}`);
    expect(mine).toEqual(["Subscribed:7"]);
    const sellerEvents = (await get("/v1/me/activity", H.seller)).json().data.map((e: { event: string }) => e.event);
    expect(sellerEvents).toEqual(["CallResolved", "CallCommitted", "ChannelCreated"]);
    const r = (await get("/v1/me/activity?limit=1", H.seller)).json();
    expect(r.data[0].args._feeBps).toBeUndefined();
    expect((await get(`/v1/me/activity?limit=5&cursor=${r.nextCursor}`, H.seller)).json().data).toHaveLength(2);
    expect((await get("/v1/me/activity", H.stranger)).json().data).toEqual([]);
  });

  it("summarises the signed-in address", async () => {
    expect((await get("/v1/me", H.seller)).json()).toMatchObject({ sellerChannels: ["1", "2"], activeSubscriptions: 0 });
    expect((await get("/v1/me", H.buyer)).json()).toMatchObject({ sellerChannels: [], activeSubscriptions: 1 });
  });
});

describe("seller views", () => {
  it("lists your channels with delivery health", async () => {
    const r = (await get("/v1/me/channels", H.seller)).json();
    expect(r.data.map((c: { channelId: string }) => c.channelId)).toEqual(["2", "1"]);
    const ch1 = r.data.find((c: { channelId: string }) => c.channelId === "1");
    expect(ch1.delivery).toMatchObject({ openSubscriptions: 1, expected: 30, delivered: 2 });
    expect(ch1.delivery.completeness).toBeCloseTo(2 / 30);
    expect((await get("/v1/me/channels", H.buyer)).json().data).toEqual([]);
  });

  it("shows what each open subscription is still owed", async () => {
    const r = (await get("/v1/me/channels/1/delivery-status", H.seller)).json();
    expect(r.subscriptions).toHaveLength(1);
    expect(r.subscriptions[0]).toMatchObject({ subId: "7", buyer: s.buyer, expected: 30, delivered: 2, lastDeliveryAt: "2026-11-01T01:00:07.000Z" });
    expect(r.subscriptions[0].missingCallIds).toHaveLength(28);
    expect(r.subscriptions[0].missingCallIds[0]).toBe("102");
    for (const h of [H.buyer, H.stranger]) expect((await get("/v1/me/channels/1/delivery-status", h)).json().error.code).toBe("CHANNEL_NOT_FOUND");
  });

  it("totals earnings from settled subscriptions", async () => {
    const r = (await get("/v1/me/earnings", H.seller)).json();
    expect(r.totals).toMatchObject({ settled: 1, sellerAmount: { raw: "6750000" }, feeAmount: { raw: "750000" }, refundAmount: { raw: "17500000" }, inEscrow: { raw: "25000000" } });
    expect(r.data[0]).toMatchObject({ subId: "8", buyer: s.other, q: 0.3 });
    expect((await get("/v1/me/earnings", H.buyer)).json().totals.settled).toBe(0);
  });
});

describe("sessions", () => {
  it("lists and revokes your sessions but never someone else's", async () => {
    const second = await signIn(t, buyer);
    const list = (await get("/v1/me/sessions", H.buyer)).json().data;
    expect(list).toHaveLength(2);
    expect(list.filter((x: { current: boolean }) => x.current)).toHaveLength(1);
    const target = list.find((x: { current: boolean }) => !x.current).id;
    const cross = await t.app.inject({ method: "DELETE", url: `/v1/me/sessions/${target}`, headers: H.stranger });
    expect(cross.statusCode).toBe(404);
    expect((await get("/v1/me", second)).statusCode).toBe(200);
    const ok = await t.app.inject({ method: "DELETE", url: `/v1/me/sessions/${target}`, headers: H.buyer });
    expect(ok.statusCode).toBe(200);
    expect((await get("/v1/me", second)).statusCode).toBe(401);
    const [row] = await t.db.select().from(sessions).where(and(eq(sessions.id, target)));
    expect(row?.revokedAt).not.toBeNull();
  });
});
