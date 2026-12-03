import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLog, calls, channels, deliveries, keeperAttempts, sellers, sessions, subscriptions, users, webhookAttempts, webhookEvents, webhookQueue, webhooks, type Database } from "@chronoseal/db";
import { memoryDatabase } from "@chronoseal/db/memory";
import { pruneOld } from "../src/prune.js";
import { periodic } from "../src/worker.js";
import { silent } from "./helpers.js";

let db: Database;
let close: () => Promise<void>;
const NOW = new Date("2026-12-01T00:00:00Z");
const day = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * day);
const A = "0x00000000000000000000000000000000000000aa";
const B = "0x00000000000000000000000000000000000000bb";

beforeAll(async () => {
  ({ db, close } = await memoryDatabase());
  await db.insert(sellers).values({ address: A, firstSeenAt: ago(200) });
  await db.insert(channels).values({
    channelId: 1n, seller: A, horizonS: 3600, periodS: 604800, maxCallsPerDay: 24, maxSubscribers: 10, price: 1n, fullPaySkill: 500000,
    accepting: true, metadataUri: "x", metadataHash: "0x", metadataStatus: "ok", createdBlock: 1n, createdAt: ago(200), finality: "final",
  });
  await db.insert(subscriptions).values({
    subId: 1n, channelId: 1n, buyer: B, deliveryKey: "0x", price: 1n, feeBps: 1000, minCalls: 20, startTime: ago(200), endTime: ago(193),
    startSeq: 0n, state: "SETTLED", subscribeTx: "0x", finality: "final",
  });
  for (const [id, d] of [[1n, 120], [2n, 10]] as const) {
    await db.insert(calls).values({ callId: id, channelId: 1n, seq: id - 1n, seller: A, commitment: "0x", tlockCiphertext: "0x", tlockRound: 1n, committedAt: ago(d), committedBlock: 1n, commitTx: "0x", status: "RESOLVED", finality: "final" } as never);
    await db.insert(deliveries).values({ callId: id, subId: 1n, buyer: B, ciphertext: Buffer.from("box"), receivedAt: ago(d), latencyMs: 100 });
  }
  await db.insert(users).values({ address: B });
  await db.insert(sessions).values([
    { id: "old", address: B, kind: "browser", createdAt: ago(120), expiresAt: ago(113) },
    { id: "live", address: B, kind: "browser", createdAt: ago(1), expiresAt: ago(-6) },
  ]);
  const [hook] = await db.insert(webhooks).values({ owner: B, url: "https://example.com/h", events: ["ping"], secretEnc: Buffer.from("x") }).returning();
  const [oldDone] = await db.insert(webhookEvents).values({ deliveryId: "d1", owner: B, type: "ping", payload: {}, createdAt: ago(100) }).returning();
  const [oldPending] = await db.insert(webhookEvents).values({ deliveryId: "d2", owner: B, type: "ping", payload: {}, createdAt: ago(100) }).returning();
  await db.insert(webhookQueue).values([
    { eventId: oldDone!.id, webhookId: hook!.id, nextAttemptAt: ago(100), doneAt: ago(100) },
    { eventId: oldPending!.id, webhookId: hook!.id, nextAttemptAt: ago(1) },
  ]);
  await db.insert(webhookAttempts).values([
    { eventId: oldPending!.id, webhookId: hook!.id, attempt: 1, attemptedAt: ago(95), statusCode: 500 },
    { eventId: oldPending!.id, webhookId: hook!.id, attempt: 2, attemptedAt: ago(1), statusCode: 500 },
  ]);
  await db.insert(keeperAttempts).values([
    { job: "metadata", target: "channel:1", nextAttemptAt: ago(100), updatedAt: ago(100) },
    { job: "resolve", target: "call:2", nextAttemptAt: ago(1), updatedAt: ago(1) },
  ]);
  await db.insert(auditLog).values([
    { action: "session.create", ipHash: "abc", at: ago(100) },
    { action: "session.create", ipHash: "def", at: ago(1) },
  ]);
});
afterAll(async () => close?.());

describe("90-day cleanup", () => {
  it("removes only what is older than the retention period and no longer needed", async () => {
    const r = await pruneOld(db, NOW, 90);
    expect(r).toEqual({ ciphertexts: 1, sessions: 1, webhookAttempts: 1, webhookEvents: 1, keeperAttempts: 1, ipHashes: 1 });

    const d = await db.select().from(deliveries);
    expect(d.find((x) => x.callId === 1n)?.ciphertext).toBeNull();
    expect(d.find((x) => x.callId === 1n)?.latencyMs).toBe(100);
    expect(d.find((x) => x.callId === 2n)?.ciphertext?.toString()).toBe("box");
    expect((await db.select().from(sessions)).map((s) => s.id)).toEqual(["live"]);
    expect((await db.select().from(webhookEvents)).map((e) => e.deliveryId)).toEqual(["d2"]);
    expect(await db.select().from(webhookAttempts)).toHaveLength(1);
    expect((await db.select().from(keeperAttempts)).map((k) => k.job)).toEqual(["resolve"]);
    const audit = await db.select().from(auditLog);
    expect(audit).toHaveLength(2);
    expect(audit.filter((a) => a.ipHash === null)).toHaveLength(1);

    expect(await pruneOld(db, NOW, 90)).toEqual({ ciphertexts: 0, sessions: 0, webhookAttempts: 0, webhookEvents: 0, keeperAttempts: 0, ipHashes: 0 });
  });
});

describe("periodic jobs", () => {
  it("run at most once per interval and never throw into the loop", async () => {
    let t = 0;
    let runs = 0;
    let fail = true;
    const job = periodic("test", 1000, async () => {
      runs++;
      if (fail) throw new Error("down");
    }, () => t);
    await expect(job(silent)).resolves.toBeUndefined();
    await job(silent);
    expect(runs).toBe(1);
    t = 1000;
    fail = false;
    await job(silent);
    expect(runs).toBe(2);
  });
});
