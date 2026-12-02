import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { toHex } from "viem";
import { callBookAbi } from "@chronoseal/chain";
import { computeCommitment, payoutFractionWad, randomSalt, settlementSplit } from "@chronoseal/core";
import { calls, channelRecords, channels, chainEvents, settlements, subscriptions, type Database } from "@chronoseal/db";
import { BTC, ETH, commitCall, createChannel, now, pushPrice, sortedAssets, startLocalChain, subscribe, usdgBalance, warp, type LocalChain } from "@chronoseal/testkit";
import { replayAll, type Indexer } from "../src/indexer/indexer.js";
import type { Keepers } from "../src/keepers/keepers.js";
import { recomputeDay, recomputeRecords } from "../src/stats/job.js";
import { setup } from "./helpers.js";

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

async function runUntilIdle(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await indexer.tick();
    const k = await keepers.tick();
    await indexer.tick();
    if (k.resolved + k.expired + k.closed + k.settled === 0) return k;
  }
  return undefined;
}

describe("full lifecycle on a local chain", () => {
  it("indexes, resolves, expires, closes and settles exactly as the contracts do", { timeout: 600_000 }, async () => {
    const channelId = await createChannel(chain, { assets: sortedAssets(ETH, BTC), horizon: 3600, period: 604800, fullPaySkill: 500_000 });
    const subId = await subscribe(chain, channelId);
    await indexer.tick();
    const [ch] = await db.select().from(channels).where(eq(channels.channelId, channelId));
    expect(ch?.activeSubscribers).toBe(1);

    // 22 calls at 70%: 18 right, 4 wrong
    for (let i = 0; i < 22; i++) {
      const c = await commitCall(chain, channelId, ETH, 7000);
      const t = await now(chain);
      await pushPrice(chain, chain.deployment.feedEth, 3000_00000000n, t + 5n);
      await warp(chain, 3640);
      await pushPrice(chain, chain.deployment.feedEth, i % 5 === 0 ? 2999_00000000n : 3001_00000000n, t + 3605n);
      expect(c.callId).toBeGreaterThan(0n);
    }

    // one call whose ciphertext never opens to its commitment
    const bad = computeCommitment({ chainId: 4663, callBook: chain.deployment.callBook, channelId, assetId: ETH, probUpBps: 9900, salt: randomSalt() });
    const w = chain.wallet(chain.seller);
    const hash = await w.writeContract({ address: chain.deployment.callBook, abi: callBookAbi, functionName: "commitCall", args: [channelId, bad, toHex("not a call")], chain: w.chain, account: chain.seller });
    await chain.publicClient.waitForTransactionReceipt({ hash });

    await warp(chain, 3700);
    await runUntilIdle();
    const resolved = await db.select().from(calls).where(eq(calls.status, "RESOLVED"));
    expect(resolved.length).toBe(22);
    expect(resolved.filter((r) => r.outcomeUp).length).toBe(17);

    // period ends; the bad call keeps the subscription from settling until its resolve window closes
    await warp(chain, 6 * 86400 + 7200);
    await runUntilIdle();
    const [closed] = await db.select().from(subscriptions).where(eq(subscriptions.subId, subId));
    expect(closed?.state).not.toBe("SETTLED");

    const sellerBefore = await usdgBalance(chain, chain.seller.address);
    await warp(chain, 2 * 86400);
    await pushPrice(chain, chain.deployment.feedEth, 3002_00000000n, await now(chain));
    await pushPrice(chain, chain.deployment.feedBtc, 90_000_00000000n, await now(chain));
    await runUntilIdle(10);

    const [unrevealed] = await db.select().from(calls).where(eq(calls.status, "UNREVEALED"));
    expect(unrevealed?.score).toBe(-75_000_000n);

    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.subId, subId));
    expect(sub?.state).toBe("SETTLED");
    expect(sub?.feeBps).toBe(1000);
    expect(sub?.minCalls).toBe(20);
    const [st] = await db.select().from(settlements).where(eq(settlements.subId, subId));
    expect(st?.n).toBe(23);

    // settlement matches the shared scoring code exactly
    const all = await db.select().from(calls).where(eq(calls.channelId, channelId));
    const sum = all.filter((c) => c.status !== "VOID").reduce((a, c) => a + (c.score ?? 0n), 0n);
    expect(st?.sumScore).toBe(sum.toString());
    const q = payoutFractionWad(23, sum, 500_000, 20);
    const split = settlementSplit(25_000_000n, q, 1000);
    expect(st?.qWad).toBe(q);
    expect(st?.sellerAmount).toBe(split.sellerNet);
    expect(st?.refundAmount).toBe(split.refund);
    expect((await usdgBalance(chain, chain.seller.address)) - sellerBefore).toBe(split.sellerNet);
    expect(await usdgBalance(chain, chain.treasury)).toBe(split.fee);

    // records
    await recomputeRecords(db);
    await recomputeDay(db, new Date(Number(await now(chain)) * 1000));
    const [rec] = await db.select().from(channelRecords).where(eq(channelRecords.channelId, channelId));
    expect(rec?.callsResolved).toBe(22);
    expect(rec?.callsUnrevealed).toBe(1);
    expect(rec?.verdict).toBe("INSUFFICIENT");
    expect(rec?.sellerRevenue).toBe(split.sellerNet);
    expect(rec?.subscriptionsSettled).toBe(1);

    // a full replay of the event log rebuilds identical domain tables
    const before = JSON.stringify(await snapshot(db), big);
    const replayed = await db.transaction((tx) => replayAll(tx));
    expect(replayed).toBeGreaterThan(50);
    expect(JSON.stringify(await snapshot(db), big)).toBe(before);
  });
});

describe("reorgs", () => {
  it("rolls back events from orphaned blocks and re-indexes the new branch", async () => {
    const channelId = await createChannel(chain);
    await indexer.tick();
    const snap = await chain.testClient.snapshot();
    const orphan = await commitCall(chain, channelId, ETH, 6000);
    await indexer.tick();
    expect((await db.select().from(calls).where(eq(calls.callId, orphan.callId))).length).toBe(1);

    await chain.testClient.revert({ id: snap });
    await chain.testClient.mine({ blocks: 2 });
    const replacement = await commitCall(chain, channelId, BTC, 4000);
    const r = await indexer.tick();
    expect(r.reorgAt).toBeDefined();
    const rows = await db.select().from(calls).where(eq(calls.channelId, channelId));
    expect(rows.length).toBe(1);
    expect(rows[0]!.callId).toBe(replacement.callId);
    expect(rows[0]!.commitTx).not.toBe(undefined);
    const events = await db.select().from(chainEvents).orderBy(asc(chainEvents.blockNumber));
    const hashes = new Set(events.map((e) => e.blockHash));
    for (const h of hashes) {
      const b = await chain.publicClient.getBlock({ blockHash: h as `0x${string}` }).catch(() => undefined);
      expect(b, `event from a block that is no longer on the chain: ${h}`).toBeDefined();
    }
  });
});

async function snapshot(db: Database) {
  return {
    channels: await db.select().from(channels).orderBy(asc(channels.channelId)),
    calls: await db.select().from(calls).orderBy(asc(calls.callId)),
    subscriptions: await db.select().from(subscriptions).orderBy(asc(subscriptions.subId)),
    settlements: await db.select().from(settlements).orderBy(asc(settlements.subId)),
  };
}

function big(_k: string, v: unknown) {
  return typeof v === "bigint" ? v.toString() : v;
}
