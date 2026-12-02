import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { webhookAttempts, webhookEvents, webhookQueue, webhooks } from "@chronoseal/db";
import { decryptSecret } from "@chronoseal/outbound";
import { makeApi, settings, signIn, wallet, type TestApi } from "./helpers.js";

let t: TestApi;
let A: { authorization: string };
let B: { authorization: string };
const a = wallet();

beforeAll(async () => {
  t = await makeApi();
  A = await signIn(t, a);
  B = await signIn(t, wallet());
});
afterAll(async () => t?.close());

const create = (payload: object, h = A) => t.app.inject({ method: "POST", url: "/v1/me/webhooks", headers: h, payload });

describe("webhook management", () => {
  it("creates a webhook and shows the secret once, encrypted at rest", async () => {
    const r = await create({ url: "https://hooks.example.com/chronoseal", events: ["delivery.created", "call.resolved"] });
    expect(r.statusCode).toBe(201);
    const body = r.json();
    expect(body.secret).toMatch(/^whsec_/);
    const [row] = await t.db.select().from(webhooks).where(eq(webhooks.id, body.id));
    expect(row!.secretEnc.includes(Buffer.from(body.secret))).toBe(false);
    expect(decryptSecret(settings.webhookKek, row!.secretEnc)).toBe(body.secret);
    const list = (await t.app.inject({ url: "/v1/me/webhooks", headers: A })).json().data;
    expect(list).toHaveLength(1);
    expect(list[0].secret).toBeUndefined();
    expect(JSON.stringify(list)).not.toContain(body.secret);
  });

  it.each([
    ["http://hooks.example.com/x", "https"],
    ["https://10.0.0.1/x", "IP address"],
    ["https://localhost/x", "Local"],
    ["https://svc.internal-test/x", "private"],
  ])("refuses %s", async (url, msg) => {
    const r = await create({ url, events: ["ping"] });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("WEBHOOK_URL_INVALID");
    expect(r.json().error.message).toMatch(msg);
  });

  it("validates event lists", async () => {
    expect((await create({ url: "https://hooks.example.com/x", events: [] })).statusCode).toBe(400);
    expect((await create({ url: "https://hooks.example.com/x", events: ["nope"] })).statusCode).toBe(400);
    expect((await create({ url: "https://hooks.example.com/x", events: ["ping", "ping"] })).statusCode).toBe(400);
  });

  it("allows at most five webhooks per address", async () => {
    const h = await signIn(t, wallet());
    for (let i = 0; i < 5; i++) expect((await create({ url: `https://hooks.example.com/${i}`, events: ["ping"] }, h)).statusCode).toBe(201);
    const r = await create({ url: "https://hooks.example.com/6", events: ["ping"] }, h);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe("LIMIT_REACHED");
  });

  it("queues a test ping for one webhook and lists attempts", async () => {
    const w = (await create({ url: "https://hooks.example.com/ping", events: ["call.resolved"] })).json();
    const r = await t.app.inject({ method: "POST", url: `/v1/me/webhooks/${w.id}/test`, headers: A });
    expect(r.statusCode).toBe(202);
    const [q] = await t.db.select().from(webhookQueue).where(eq(webhookQueue.webhookId, w.id));
    expect(q).toBeDefined();
    const [ev] = await t.db.select().from(webhookEvents).where(eq(webhookEvents.id, q!.eventId));
    expect(ev).toMatchObject({ type: "ping", deliveryId: r.json().deliveryId });
    await t.db.insert(webhookAttempts).values({ eventId: ev!.id, webhookId: w.id, attempt: 1, statusCode: 204, durationMs: 12 });
    const at = (await t.app.inject({ url: `/v1/me/webhooks/${w.id}/attempts`, headers: A })).json().data;
    expect(at).toEqual([expect.objectContaining({ type: "ping", attempt: 1, statusCode: 204, deliveryId: ev!.deliveryId })]);
  });

  it("never lets another address see, test or delete a webhook", async () => {
    const w = (await create({ url: "https://hooks.example.com/mine", events: ["ping"] })).json();
    for (const [method, url] of [
      ["DELETE", `/v1/me/webhooks/${w.id}`],
      ["POST", `/v1/me/webhooks/${w.id}/test`],
      ["GET", `/v1/me/webhooks/${w.id}/attempts`],
    ] as const) {
      const r = await t.app.inject({ method, url, headers: B });
      expect(r.statusCode).toBe(404);
      expect(r.json().error.code).toBe("WEBHOOK_NOT_FOUND");
    }
    expect((await t.app.inject({ url: "/v1/me/webhooks", headers: B })).json().data).toEqual([]);
    const del = await t.app.inject({ method: "DELETE", url: `/v1/me/webhooks/${w.id}`, headers: A });
    expect(del.statusCode).toBe(200);
    expect(await t.db.select().from(webhooks).where(eq(webhooks.id, w.id))).toEqual([]);
  });

  it("limits management actions to 30 an hour", async () => {
    const h = await signIn(t, wallet());
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await t.app.inject({ method: "DELETE", url: "/v1/me/webhooks/00000000-0000-4000-8000-000000000000", headers: h })).statusCode;
    expect(last).toBe(429);
  });
});
