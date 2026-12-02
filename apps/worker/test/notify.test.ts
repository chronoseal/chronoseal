import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { sellers, users, webhookAttempts, webhookEvents, webhooks, type Database } from "@chronoseal/db";
import { WebhookDispatcher, encryptSecret, verifySignatureHeader, type Sender } from "@chronoseal/outbound";
import { ETH, commitCall, createChannel, now, pushPrice, startLocalChain, subscribe, warp, type LocalChain } from "@chronoseal/testkit";
import { replayAll, type Indexer } from "../src/indexer/indexer.js";
import type { Keepers } from "../src/keepers/keepers.js";
import { setup } from "./helpers.js";

const KEK = "44".repeat(32);
let chain: LocalChain;
let db: Database;
let close: () => Promise<void>;
let indexer: Indexer;
let keepers: Keepers;

beforeAll(async () => {
  chain = await startLocalChain();
  ({ db, close, indexer, keepers } = await setup(chain));
}, 180_000);

afterAll(async () => {
  await close?.();
  await chain?.stop();
});

async function listen(owner: string, events: string[]) {
  const a = owner.toLowerCase();
  await db.insert(users).values({ address: a }).onConflictDoNothing();
  await db.insert(webhooks).values({ owner: a, url: `https://hooks.example.com/${a}`, secretEnc: encryptSecret(KEK, `whsec_${a}`), events, createdAt: new Date(0) });
}

const events = () => db.select().from(webhookEvents).orderBy(asc(webhookEvents.createdAt), asc(webhookEvents.deliveryId));

describe("webhooks from chain events", () => {
  it("emits soft events, follows them with final copies, and never re-sends history on replay", { timeout: 300_000 }, async () => {
    const buyer = chain.buyer.address.toLowerCase();
    const seller = chain.seller.address.toLowerCase();
    await listen(buyer, ["subscription.created", "call.resolved", "subscription.settled"]);
    await listen(seller, ["subscription.created"]);

    const channelId = await createChannel(chain);
    await indexer.tick();
    const subId = await subscribe(chain, channelId);
    await indexer.tick();
    let rows = await events();
    expect(rows.map((r) => `${r.owner === buyer ? "buyer" : "seller"}:${r.type}:${r.finality}`).sort()).toEqual(["buyer:subscription.created:soft", "seller:subscription.created:soft"]);
    const buyerSoft = rows.find((r) => r.owner === buyer)!;
    expect(buyerSoft.payload).toMatchObject({ type: "subscription.created", finality: "soft", data: { subId: subId.toString(), channelId: channelId.toString(), buyer, price: "25000000" } });

    // a resolved call reaches the subscribed buyer
    await commitCall(chain, channelId, ETH, 7000);
    const t = await now(chain);
    await pushPrice(chain, chain.deployment.feedEth, 3000_00000000n, t + 5n);
    await warp(chain, 3640);
    await pushPrice(chain, chain.deployment.feedEth, 3001_00000000n, t + 3605n);
    await warp(chain, 60);
    await indexer.tick();
    await keepers.tick();
    await indexer.tick();
    rows = await events();
    const resolved = rows.find((r) => r.type === "call.resolved");
    expect(resolved?.owner).toBe(buyer);
    expect(resolved?.payload).toMatchObject({ data: { status: "RESOLVED", probUp: 0.7, outcome: "UP", score: "16000000" } });

    // finality: every soft event gets one final copy with the same id suffixed ":final"
    await chain.testClient.mine({ blocks: 80 });
    await indexer.tick();
    rows = await events();
    const soft = rows.filter((r) => r.finality === "soft");
    const final = rows.filter((r) => r.finality === "final");
    expect(final).toHaveLength(soft.length);
    for (const s of soft) expect(final.map((f) => f.deliveryId)).toContain(`${s.deliveryId}:final`);
    await indexer.tick();
    expect(await events()).toHaveLength(rows.length);

    // a full rebuild does not write the history again, and keeps seller profiles
    await db.update(sellers).set({ displayName: "Northbound" }).where(eq(sellers.address, seller));
    await db.transaction((tx) => replayAll(tx));
    expect(await events()).toHaveLength(rows.length);
    const [s] = await db.select().from(sellers).where(eq(sellers.address, seller));
    expect(s?.displayName).toBe("Northbound");

    // the dispatcher signs what it sends
    const sent: { headers: Record<string, string>; body: string }[] = [];
    const sender: Sender = async (_url, init) => {
      sent.push(init);
      return { status: 204 };
    };
    const d = new WebhookDispatcher(db, KEK, sender);
    const r = await d.tick();
    expect(r.sent).toBe(rows.length);
    for (const m of sent) {
      const owner = (await db.select().from(webhookEvents).where(eq(webhookEvents.deliveryId, m.headers["Chronoseal-Delivery"]!)))[0]!.owner;
      expect(verifySignatureHeader(`whsec_${owner}`, m.body, m.headers["Chronoseal-Signature"]!, Math.floor(Date.now() / 1000))).toBe(true);
    }
  });

  it("drops unsent soft events from blocks that were reorganised away", { timeout: 300_000 }, async () => {
    const channelId = await createChannel(chain);
    await indexer.tick();
    const before = (await events()).length;
    const snap = await chain.testClient.snapshot();
    await subscribe(chain, channelId);
    await indexer.tick();
    expect((await events()).length).toBe(before + 2);

    await chain.testClient.revert({ id: snap });
    await chain.testClient.mine({ blocks: 3 });
    const r = await indexer.tick();
    expect(r.reorgAt).toBeDefined();
    expect((await events()).length).toBe(before);
    expect(await db.select().from(webhookAttempts)).not.toHaveLength(0);
  });
});
