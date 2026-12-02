import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FeedReader, aggRoundOf, findEndSeq, getCall, getChannel, getSubscription, makeRoundId, phaseOf, prepareResolve, customErrorName, assertChain, WrongChainError, parseDeployment, sameContracts } from "@chronoseal/chain";
import { BTC, ETH, commitCall, createChannel, mockFeedAbi, now, pushPrice, startLocalChain, subscribe, warp, type LocalChain } from "../src/index.js";

let chain: LocalChain;

beforeAll(async () => {
  chain = await startLocalChain();
}, 120_000);

afterAll(async () => {
  await chain?.stop();
});

describe("round ids", () => {
  it("splits and joins phase and aggregator round", () => {
    const id = makeRoundId(3n, 77n);
    expect(phaseOf(id)).toBe(3n);
    expect(aggRoundOf(id)).toBe(77n);
  });
});

describe("FeedReader.findRoundAtOrAfter", () => {
  it("finds the first round at or after a time and agrees with the contract's proof rule", async () => {
    const feed = chain.deployment.feedEth;
    const t0 = await now(chain);
    for (let i = 1n; i <= 9n; i++) await pushPrice(chain, feed, 3000_00000000n + i, t0 + i * 100n);
    const reader = new FeedReader(chain.publicClient);
    const r = await reader.findRoundAtOrAfter(feed, t0 + 450n);
    expect(r?.updatedAt).toBe(t0 + 500n);
    expect(await reader.previousUpdatedAt(feed, r!.roundId)).toBeLessThan(t0 + 450n);
    expect(await reader.findRoundAtOrAfter(feed, t0 + 900n)).toMatchObject({ updatedAt: t0 + 900n });
    expect(await reader.findRoundAtOrAfter(feed, t0 + 901n)).toBeUndefined();
  });

  it("walks back across a phase boundary", async () => {
    const feed = chain.deployment.feedBtc;
    const t0 = await now(chain);
    await pushPrice(chain, feed, 1n, t0 + 10n);
    await pushPrice(chain, feed, 2n, t0 + 20n);
    const w = chain.wallet(chain.seller);
    await chain.publicClient.waitForTransactionReceipt({ hash: await w.writeContract({ address: feed, abi: mockFeedAbi, functionName: "newPhase", chain: w.chain, account: chain.seller }) });
    await pushPrice(chain, feed, 3n, t0 + 30n);
    const reader = new FeedReader(chain.publicClient);
    const inOld = await reader.findRoundAtOrAfter(feed, t0 + 15n);
    expect(inOld?.updatedAt).toBe(t0 + 20n);
    expect(phaseOf(inOld!.roundId)).toBe(1n);
    const inNew = await reader.findRoundAtOrAfter(feed, t0 + 25n);
    expect(inNew?.updatedAt).toBe(t0 + 30n);
    expect(phaseOf(inNew!.roundId)).toBe(2n);
    expect(aggRoundOf(inNew!.roundId)).toBe(1n);
  });

  it("uses the cache for repeated reads", async () => {
    const store = new Map<string, { roundId: bigint; answer: bigint; updatedAt: bigint }>();
    let hits = 0;
    const reader = new FeedReader(chain.publicClient, {
      get: async (f, id) => {
        const v = store.get(`${f}:${id}`);
        if (v) hits++;
        return v;
      },
      set: async (f, r) => void store.set(`${f}:${r.roundId}`, r),
    });
    const t = await now(chain);
    await reader.findRoundAtOrAfter(chain.deployment.feedEth, t - 500n);
    await reader.findRoundAtOrAfter(chain.deployment.feedEth, t - 500n);
    expect(hits).toBeGreaterThan(0);
  });
});

describe("reads and prepared writes", () => {
  it("reads channels, calls and subscriptions and resolves a call with found rounds", async () => {
    await assertChain(chain.publicClient, 4663);
    await expect(assertChain(chain.publicClient, 1)).rejects.toBeInstanceOf(WrongChainError);

    const channelId = await createChannel(chain);
    const ch = await getChannel(chain.publicClient, chain.deployment.callBook, channelId);
    expect(ch?.seller.toLowerCase()).toBe(chain.seller.address.toLowerCase());
    expect(await getChannel(chain.publicClient, chain.deployment.callBook, 999n)).toBeUndefined();

    const subId = await subscribe(chain, channelId);
    const sub = await getSubscription(chain.publicClient, chain.deployment.escrow, subId);
    expect(sub?.state).toBe("ACTIVE");

    const c = await commitCall(chain, channelId, ETH, 7200);
    const k = await getCall(chain.publicClient, chain.deployment.callBook, c.callId);
    expect(k?.status).toBe("COMMITTED");
    const committedAt = BigInt(k!.committedAt);
    await pushPrice(chain, chain.deployment.feedEth, 3000_00000000n, committedAt + 5n);
    await pushPrice(chain, chain.deployment.feedEth, 3010_00000000n, committedAt + 3600n + 5n);
    await warp(chain, 3700);

    const reader = new FeedReader(chain.publicClient);
    const start = await reader.findRoundAtOrAfter(chain.deployment.feedEth, committedAt);
    const end = await reader.findRoundAtOrAfter(chain.deployment.feedEth, committedAt + 3600n);
    const contracts = { callBook: chain.deployment.callBook, escrow: chain.deployment.escrow };

    await expect(
      prepareResolve(chain.publicClient, chain.keeper.address, contracts, { ...c, startRoundId: start!.roundId, endRoundId: start!.roundId }),
    ).rejects.toSatisfy((e: unknown) => customErrorName(e) === "BadRound");

    const req = await prepareResolve(chain.publicClient, chain.keeper.address, contracts, { ...c, startRoundId: start!.roundId, endRoundId: end!.roundId });
    const w = chain.wallet(chain.keeper);
    await chain.publicClient.waitForTransactionReceipt({ hash: await w.writeContract({ ...req, account: chain.keeper, chain: w.chain } as unknown as Parameters<typeof w.writeContract>[0]) });
    const resolved = await getCall(chain.publicClient, chain.deployment.callBook, c.callId);
    expect(resolved?.status).toBe("RESOLVED");
    expect(resolved?.score).toBe(17_160_000n);

    // end-seq proof
    await commitCall(chain, channelId, BTC, 6000);
    const count = (await getChannel(chain.publicClient, chain.deployment.callBook, channelId))!.callCount;
    expect(await findEndSeq(chain.publicClient, chain.deployment.callBook, channelId, 0n, count, sub!.endTime)).toBe(count);
    expect(await findEndSeq(chain.publicClient, chain.deployment.callBook, channelId, 0n, count, Number(committedAt))).toBe(0n);
  });
});

describe("deployment files", () => {
  it("validates and compares", () => {
    const d = parseDeployment({ ...chain.deployment, deploymentBlock: "5" }, 4663);
    expect(d.deploymentBlock).toBe(5n);
    expect(sameContracts(d, chain.deployment)).toBe(true);
    expect(() => parseDeployment({ ...chain.deployment, config: "0x12" })).toThrow();
    expect(() => parseDeployment({ ...chain.deployment, deploymentBlock: 1 }, 1)).toThrow();
  });
});
