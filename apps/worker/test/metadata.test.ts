import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { keccak256, toHex } from "viem";
import { channels, keeperAttempts, sellers, type Database } from "@chronoseal/db";
import { memoryDatabase } from "@chronoseal/db/memory";
import { MetadataFetcher } from "../src/metadata.js";

const SELLER = "0x00000000000000000000000000000000000000aa";
const doc = (o: object) => new TextEncoder().encode(JSON.stringify(o));
const good = doc({ schema: "chronoseal.channel.v1", name: "ETH 4h", description: "Momentum" });

let db: Database;
let close: () => Promise<void>;
let clock = new Date("2026-11-20T00:00:00Z");
const served = new Map<string, Uint8Array>();
const fetcher = new MetadataFetcher(
  {} as Database,
  async (uri) => {
    const b = served.get(uri);
    if (!b) throw new Error("HTTP 404");
    return b;
  },
  () => clock,
);

beforeAll(async () => {
  ({ db, close } = await memoryDatabase());
  (fetcher as unknown as { db: Database }).db = db;
  await db.insert(sellers).values({ address: SELLER, firstSeenAt: clock });
});
afterAll(async () => close?.());
beforeEach(async () => {
  await db.delete(keeperAttempts);
  await db.delete(channels);
  served.clear();
  clock = new Date("2026-11-20T00:00:00Z");
});

async function channel(id: bigint, uri: string, hash: string) {
  await db.insert(channels).values({
    channelId: id,
    seller: SELLER,
    horizonS: 3600,
    periodS: 604800,
    maxCallsPerDay: 24,
    maxSubscribers: 10,
    price: 1n,
    fullPaySkill: 1_000_000,
    accepting: true,
    metadataUri: uri,
    metadataHash: hash,
    metadataStatus: "pending",
    createdBlock: 1n,
    createdAt: clock,
    finality: "final",
  });
}
const status = async (id: bigint) => (await db.select().from(channels).where(eq(channels.channelId, id)))[0]!;

describe("channel metadata", () => {
  it("keeps documents whose hash and schema match", async () => {
    served.set("https://a.example/1.json", good);
    await channel(1n, "https://a.example/1.json", keccak256(toHex(good)));
    expect(await fetcher.tick()).toEqual({ ok: 1, mismatch: 0, unreachable: 0 });
    expect(await status(1n)).toMatchObject({ metadataStatus: "ok", metadata: { name: "ETH 4h" } });
    expect(await fetcher.tick()).toEqual({ ok: 0, mismatch: 0, unreachable: 0 });
  });

  it("marks a document that differs from the committed hash, or fails the schema, as a mismatch", async () => {
    served.set("https://a.example/2.json", good);
    await channel(2n, "https://a.example/2.json", keccak256(toHex("something else")));
    const bad = doc({ schema: "chronoseal.channel.v1", name: "x" });
    served.set("https://a.example/3.json", bad);
    await channel(3n, "https://a.example/3.json", keccak256(toHex(bad)));
    expect(await fetcher.tick()).toEqual({ ok: 0, mismatch: 2, unreachable: 0 });
    expect(await status(2n)).toMatchObject({ metadataStatus: "mismatch", metadata: null });
  });

  it("retries unreachable documents hourly", async () => {
    await channel(4n, "https://a.example/4.json", keccak256(toHex(good)));
    expect((await fetcher.tick()).unreachable).toBe(1);
    expect((await status(4n)).metadataStatus).toBe("unreachable");
    served.set("https://a.example/4.json", good);
    clock = new Date(clock.getTime() + 30 * 60_000);
    expect(await fetcher.tick()).toEqual({ ok: 0, mismatch: 0, unreachable: 0 });
    clock = new Date(clock.getTime() + 31 * 60_000);
    expect((await fetcher.tick()).ok).toBe(1);
    expect(await db.select().from(keeperAttempts)).toHaveLength(0);
  });

  it("never overwrites a newer URI set while a fetch was in flight", async () => {
    served.set("https://a.example/5.json", good);
    await channel(5n, "https://a.example/5.json", keccak256(toHex(good)));
    const slow = new MetadataFetcher(
      db,
      async (uri) => {
        await db.update(channels).set({ metadataUri: "https://a.example/new.json", metadataStatus: "pending" }).where(eq(channels.channelId, 5n));
        return served.get(uri)!;
      },
      () => clock,
    );
    await slow.tick();
    expect(await status(5n)).toMatchObject({ metadataUri: "https://a.example/new.json", metadataStatus: "pending" });
  });
});
