import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { memoryDatabase } from "../src/memory.js";
import { assets, calls, channels, indexerCursor, sellers, subscriptions, type Database } from "../src/index.js";

let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await memoryDatabase());
});
afterAll(async () => close());

describe("migrations", () => {
  it("create every table", async () => {
    const r = await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`);
    const names = (r as unknown as { rows: { table_name: string }[] }).rows.map((x) => x.table_name);
    for (const t of ["indexer_cursor", "indexed_blocks", "chain_events", "feeds", "assets", "feed_rounds", "corporate_actions", "sellers", "channels", "channel_assets", "calls", "subscriptions", "settlements", "deliveries", "channel_records", "protocol_stats_daily", "users", "sessions", "webhooks", "webhook_events", "webhook_attempts", "audit_log", "keeper_attempts"]) {
      expect(names).toContain(t);
    }
  });

  it("keeps uint256 values exact", async () => {
    const big = 2n ** 255n + 12345n;
    await db.insert(assets).values({ assetId: "0xa", class: "CRYPTO", feedAddress: "0xf", tokenAddress: "0x0", maxStartLagS: 7200, enabled: true });
    await db.insert(sellers).values({ address: "0xs", firstSeenAt: new Date() });
    await db.insert(channels).values({ channelId: 1n, seller: "0xs", horizonS: 3600, periodS: 604800, maxCallsPerDay: 12, maxSubscribers: 50, price: big, fullPaySkill: 500000, accepting: true, metadataUri: "u", metadataHash: "h", metadataStatus: "pending", createdBlock: 1n, createdAt: new Date(), finality: "soft" });
    const [c] = await db.select().from(channels).where(eq(channels.channelId, 1n));
    expect(c!.price).toBe(big);
    await db.insert(calls).values({ callId: big, channelId: 1n, seq: 0n, seller: "0xs", commitment: "0x", tlockCiphertext: "0x", committedAt: new Date(), committedBlock: 1n, commitTx: "0x", status: "COMMITTED", score: -75_000_000n, finality: "soft" });
    const [k] = await db.select().from(calls);
    expect(k!.callId).toBe(big);
    expect(k!.score).toBe(-75_000_000n);
  });

  it("enforces checks", async () => {
    await expect(db.insert(indexerCursor).values({ id: 2, lastBlock: 0n, lastFinalized: 0n })).rejects.toThrow();
    await expect(db.insert(subscriptions).values({ subId: 1n, channelId: 1n, buyer: "0xb", deliveryKey: "0x", price: 1n, feeBps: 0, minCalls: 20, startTime: new Date(), endTime: new Date(), startSeq: 0n, state: "WRONG" as never, subscribeTx: "0x", finality: "soft" })).rejects.toThrow();
  });
});
