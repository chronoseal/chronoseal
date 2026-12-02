import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { users, webhookAttempts, webhookEvents, webhookQueue, webhooks, type Database } from "@chronoseal/db";
import { memoryDatabase } from "@chronoseal/db/memory";
import {
  DISABLE_AFTER_FAILURES,
  RETRY_DELAYS_MS,
  UnsafeUrlError,
  WebhookDispatcher,
  checkUrlForm,
  decryptSecret,
  dropOrphanedWebhookEvents,
  emitWebhookEvent,
  encryptSecret,
  isPublicAddress,
  promoteWebhookEvents,
  resolvePublic,
  safeRequest,
  signatureHeader,
  uuidFromKey,
  verifySignatureHeader,
  type Sender,
} from "../src/index.js";

const KEK = "11".repeat(32);
const OWNER = "0x00000000000000000000000000000000000000aa";

describe("address checks", () => {
  it.each([
    "10.0.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.5.4",
    "192.168.1.1",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::10.0.0.1",
    "2001:db8::1",
    "not an ip",
  ])("blocks %s", (ip) => expect(isPublicAddress(ip)).toBe(false));

  it.each(["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows %s", (ip) => expect(isPublicAddress(ip)).toBe(true));

  it.each([
    ["http://example.com/hook", /https/],
    ["https://1.2.3.4/hook", /IP address/],
    ["https://[::1]/hook", /IP address/],
    ["https://localhost/hook", /Local/],
    ["https://box.internal/hook", /Local/],
    ["https://intranet/hook", /Local/],
    ["https://user:pw@example.com/hook", /credentials/],
    ["nope", /valid/],
  ])("rejects the form of %s", (url, msg) => expect(() => checkUrlForm(url)).toThrow(msg));

  it("accepts a public https name", () => expect(checkUrlForm("https://hooks.example.com/x").hostname).toBe("hooks.example.com"));

  it("refuses names that resolve to any private address", async () => {
    await expect(resolvePublic("a.example.com", async () => [{ address: "8.8.8.8", family: 4 }, { address: "10.1.1.1", family: 4 }])).rejects.toThrow(UnsafeUrlError);
    await expect(resolvePublic("a.example.com", async () => [])).rejects.toThrow(/resolve/);
    await expect(resolvePublic("a.example.com", async () => [{ address: "8.8.8.8", family: 4 }])).resolves.toHaveLength(1);
  });

  it("never connects when the name resolves to a private address (rebinding)", async () => {
    await expect(safeRequest("https://rebind.example.com/", { resolver: async () => [{ address: "127.0.0.1", family: 4 }] })).rejects.toThrow(UnsafeUrlError);
  });
});

describe("signing and secrets", () => {
  it("signs t.body and verifies within five minutes only", () => {
    const h = signatureHeader("whsec_x", '{"a":1}', 1_765_400_000);
    expect(h).toMatch(/^t=1765400000,v1=[0-9a-f]{64}$/);
    expect(verifySignatureHeader("whsec_x", '{"a":1}', h, 1_765_400_100)).toBe(true);
    expect(verifySignatureHeader("whsec_x", '{"a":2}', h, 1_765_400_100)).toBe(false);
    expect(verifySignatureHeader("whsec_y", '{"a":1}', h, 1_765_400_100)).toBe(false);
    expect(verifySignatureHeader("whsec_x", '{"a":1}', h, 1_765_400_301)).toBe(false);
  });

  it("encrypts secrets at rest with AES-256-GCM", () => {
    const blob = encryptSecret(KEK, "whsec_abc");
    expect(blob.includes(Buffer.from("whsec_abc"))).toBe(false);
    expect(decryptSecret(KEK, blob)).toBe("whsec_abc");
    blob[blob.length - 1]! ^= 1;
    expect(() => decryptSecret(KEK, blob)).toThrow();
    expect(() => encryptSecret("00", "x")).toThrow(/32 bytes/);
  });

  it("derives stable ids", () => {
    expect(uuidFromKey("a")).toBe(uuidFromKey("a"));
    expect(uuidFromKey("a")).not.toBe(uuidFromKey("b"));
    expect(uuidFromKey("a")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("outbox and dispatcher", () => {
  let db: Database;
  let close: () => Promise<void>;
  let clock = new Date("2026-12-01T00:00:00Z");
  const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
  let reply = 200;
  const sender: Sender = async (url, init) => {
    sent.push({ url, ...init });
    if (reply === 0) throw new Error("connection refused");
    return { status: reply };
  };

  beforeAll(async () => {
    ({ db, close } = await memoryDatabase());
  });
  afterAll(async () => close?.());
  beforeEach(async () => {
    await db.delete(webhookAttempts);
    await db.delete(webhookQueue);
    await db.delete(webhookEvents);
    await db.delete(webhooks);
    await db.insert(users).values({ address: OWNER }).onConflictDoNothing();
    sent.length = 0;
    reply = 200;
    clock = new Date("2026-12-01T00:00:00Z");
  });

  async function hook(events: string[] = ["call.resolved", "delivery.created"]) {
    const [w] = await db
      .insert(webhooks)
      .values({ owner: OWNER, url: "https://hooks.example.com/in", secretEnc: encryptSecret(KEK, "whsec_test"), events, createdAt: new Date("2026-11-30T00:00:00Z") })
      .returning();
    return w!;
  }

  it("writes events only for owners listening to that type, once per key", async () => {
    expect(await emitWebhookEvent(db, { owner: OWNER, type: "call.resolved", data: {}, key: "k1" })).toBe(false);
    await hook(["call.resolved"]);
    expect(await emitWebhookEvent(db, { owner: OWNER.toUpperCase().replace("0X", "0x"), type: "call.resolved", data: { callId: "1" }, key: "k1" })).toBe(true);
    expect(await emitWebhookEvent(db, { owner: OWNER, type: "call.resolved", data: { callId: "1" }, key: "k1" })).toBe(false);
    expect(await emitWebhookEvent(db, { owner: OWNER, type: "subscription.settled", data: {}, key: "k2" })).toBe(false);
    expect(await db.select().from(webhookEvents)).toHaveLength(1);
  });

  it("sends signed events and records the attempt", async () => {
    await hook();
    await emitWebhookEvent(db, { owner: OWNER, type: "delivery.created", data: { callId: "4" }, key: "d1", at: clock });
    const d = new WebhookDispatcher(db, KEK, sender, () => clock);
    const r = await d.tick();
    expect(r).toMatchObject({ queued: 1, sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    const body = JSON.parse(m.body);
    expect(body).toMatchObject({ type: "delivery.created", finality: "soft", data: { callId: "4" } });
    expect(m.headers["Chronoseal-Event"]).toBe("delivery.created");
    expect(m.headers["Chronoseal-Delivery"]).toBe(body.id);
    expect(verifySignatureHeader("whsec_test", m.body, m.headers["Chronoseal-Signature"]!, clock.getTime() / 1000)).toBe(true);
    expect(await d.tick()).toMatchObject({ queued: 0, sent: 0 });
    const [a] = await db.select().from(webhookAttempts);
    expect(a).toMatchObject({ attempt: 1, statusCode: 200, error: null });
  });

  it("retries on the documented schedule and then gives up", async () => {
    await hook();
    await emitWebhookEvent(db, { owner: OWNER, type: "delivery.created", data: {}, key: "d2", at: clock });
    const d = new WebhookDispatcher(db, KEK, sender, () => clock);
    reply = 500;
    await d.tick();
    for (const delay of RETRY_DELAYS_MS) {
      clock = new Date(clock.getTime() + delay - 1000);
      expect((await d.tick()).failed).toBe(0);
      clock = new Date(clock.getTime() + 1000);
      expect((await d.tick()).failed).toBe(1);
    }
    clock = new Date(clock.getTime() + 7 * 86400e3);
    expect((await d.tick()).failed).toBe(0);
    const [q] = await db.select().from(webhookQueue);
    expect(q?.attempts).toBe(RETRY_DELAYS_MS.length + 1);
    expect(q?.gaveUpAt).not.toBeNull();
  });

  it("switches an endpoint off after repeated failures and resets the count on success", async () => {
    const w = await hook();
    const d = new WebhookDispatcher(db, KEK, sender, () => clock, 100);
    reply = 0;
    for (let i = 0; i < DISABLE_AFTER_FAILURES - 1; i++) await emitWebhookEvent(db, { owner: OWNER, type: "delivery.created", data: {}, key: `f${i}`, at: clock });
    expect((await d.tick()).failed).toBe(DISABLE_AFTER_FAILURES - 1);
    reply = 200;
    await emitWebhookEvent(db, { owner: OWNER, type: "delivery.created", data: {}, key: "ok", at: clock });
    clock = new Date(clock.getTime() + 1000);
    expect((await d.tick()).sent).toBe(1);
    let [row] = await db.select().from(webhooks).where(eq(webhooks.id, w.id));
    expect(row?.consecutiveFailures).toBe(0);

    reply = 0;
    for (let i = 0; i < DISABLE_AFTER_FAILURES; i++) await emitWebhookEvent(db, { owner: OWNER, type: "delivery.created", data: {}, key: `g${i}`, at: clock });
    const r = await d.tick();
    expect(r.disabled).toBe(1);
    [row] = await db.select().from(webhooks).where(eq(webhooks.id, w.id));
    expect(row?.enabled).toBe(false);
    clock = new Date(clock.getTime() + 86400e3 * 2);
    expect((await d.tick()).failed).toBe(0);
  });

  it("follows soft chain events with a final copy and drops unsent orphans after a reorg", async () => {
    await hook();
    await emitWebhookEvent(db, { owner: OWNER, type: "call.resolved", data: { callId: "1" }, key: "c1", sourceBlock: 10n, at: clock });
    await emitWebhookEvent(db, { owner: OWNER, type: "call.resolved", data: { callId: "2" }, key: "c2", sourceBlock: 20n, at: clock });
    const d = new WebhookDispatcher(db, KEK, sender, () => clock);
    await d.tick();
    await emitWebhookEvent(db, { owner: OWNER, type: "call.resolved", data: { callId: "3" }, key: "c3", sourceBlock: 30n, at: clock });

    expect(await promoteWebhookEvents(db, 15n, clock)).toBe(1);
    expect(await promoteWebhookEvents(db, 15n, clock)).toBe(0);
    expect(await dropOrphanedWebhookEvents(db, 20n)).toBe(1); // c2 was already sent; c3 was not
    await d.tick();
    const ids = sent.map((s) => JSON.parse(s.body)).map((b) => `${b.data.callId}:${b.finality}:${b.id.endsWith(":final")}`);
    expect(ids.sort()).toEqual(["1:final:true", "1:soft:false", "2:soft:false"]);
    const soft = JSON.parse(sent.find((s) => s.body.includes('"soft"') && s.body.includes('"1"'))!.body);
    const fin = JSON.parse(sent.find((s) => s.body.includes('"final"'))!.body);
    expect(fin.id).toBe(`${soft.id}:final`);
  });
});
