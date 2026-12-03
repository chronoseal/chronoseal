import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { assets, auditLog, channels, corporateActions, feeds, subscriptions, type Database } from "@chronoseal/db";
import { BTC, ETH, NVDA, commitCall, createChannel, sortedAssets, startLocalChain, subscribe, type LocalChain } from "@chronoseal/testkit";
import { AssetRefresher, displayNameOf, findListing, matchSymbol, symbolCandidates } from "../src/assets.js";
import { CorporateActionSync } from "../src/corporate.js";
import { Reconciler, latestReconcile } from "../src/reconcile.js";
import type { Indexer } from "../src/indexer/indexer.js";
import { setup, silent } from "./helpers.js";

let chain: LocalChain;
let db: Database;
let close: () => Promise<void>;
let indexer: Indexer;

beforeAll(async () => {
  chain = await startLocalChain();
  ({ db, close, indexer } = await setup(chain));
  await indexer.tick();
}, 180_000);

afterAll(async () => {
  await close?.();
  await chain?.stop();
});

const RH_ASSETS = {
  assets: [
    {
      id: "0x0000000000000000000000000000000002c4d1ce31ec4310b2c507c921a52b70",
      tokenSymbol: "NVDA",
      tokenName: "NVIDIA • Robinhood Token",
      deployments: [{ contractAddress: "0x00000000000000000000000000000000000000c1", chainId: 4663 }],
      currentMultiplier: "1.000000000000000000",
      pendingMultiplier: "",
      logoUrl: "https://cdn.robinhood.com/ncw_assets/logos/0x00000000000000000000000000000000000000c1.png",
      status: "ASSET_STATUS_ACTIVE",
    },
    { tokenSymbol: "broken row without id" },
  ],
};

describe("symbol matching", () => {
  it("takes only a candidate that hashes to the assetId", () => {
    expect(symbolCandidates("ETH / USD", null)).toEqual(["ETH/USD", "ETH"]);
    expect(matchSymbol(ETH, symbolCandidates("ETH / USD", null))).toBe("ETH/USD");
    expect(matchSymbol(NVDA, symbolCandidates("NVDA / USD", "XNVDA"))).toBe("NVDA");
    expect(matchSymbol(ETH, ["ETH", "WETH"])).toBeNull();
    expect(displayNameOf("Applied Digital • Robinhood Token")).toBe("Applied Digital");
  });

  it("finds Robinhood's listing by contract on this chain, else by a symbol that hashes to the asset", () => {
    const rows = [
      { id: "a", tokenSymbol: "AAPL", tokenName: "", deployments: [{ contractAddress: "0x00000000000000000000000000000000000000c2", chainId: 4663 }] },
      { id: "b", tokenSymbol: "NVDA", tokenName: "", deployments: [] },
    ];
    expect(findListing(rows, 4663, "0x00000000000000000000000000000000000000c2", NVDA)?.id).toBe("a");
    expect(findListing(rows, 1, "0x00000000000000000000000000000000000000c2", NVDA)?.id).toBe("b");
    expect(findListing(rows, 4663, "0x0000000000000000000000000000000000000000", ETH)).toBeUndefined();
  });
});

describe("asset refresh", () => {
  it("names assets from their feeds and fills Stock Token details from Robinhood", async () => {
    const before = await db.select().from(assets);
    expect(before.length).toBe(3);
    expect(before.every((a) => a.symbol === null)).toBe(true);

    let calls = 0;
    const r = new AssetRefresher(db, chain.publicClient, 4663, async () => {
      calls++;
      return RH_ASSETS;
    }, silent);
    const res = await r.tick(new Date(0));
    expect(res).toMatchObject({ checked: 3, named: 3, unnamed: 0, feeds: 3 });
    expect(calls).toBe(1);

    const rows = new Map((await db.select().from(assets)).map((a) => [a.assetId, a]));
    expect(rows.get(ETH)?.symbol).toBe("ETH/USD");
    expect(rows.get(BTC)?.symbol).toBe("BTC/USD");
    expect(rows.get(NVDA)).toMatchObject({ symbol: "NVDA", displayName: "NVIDIA", rhStatus: "ACTIVE", logoUrl: RH_ASSETS.assets[0]!.logoUrl });
    const [f] = await db.select().from(feeds).where(eq(feeds.address, rows.get(ETH)!.feedAddress));
    expect(f).toMatchObject({ description: "ETH / USD", decimals: 8 });

    // Nothing due until the refresh interval passes.
    expect((await r.tick(new Date(Date.now() - 3600_000))).checked).toBe(0);
  });

  it("keeps working when Robinhood is unreachable", async () => {
    await db.update(assets).set({ symbol: null, displayName: null }).where(eq(assets.assetId, NVDA));
    const r = new AssetRefresher(db, chain.publicClient, 4663, async () => {
      throw new Error("HTTP 503");
    }, silent);
    const res = await r.tick(new Date(Date.now() - 3600_000));
    expect(res).toMatchObject({ checked: 1, named: 1 });
    const [n] = await db.select().from(assets).where(eq(assets.assetId, NVDA));
    expect(n?.symbol).toBe("NVDA");
  });
});

describe("corporate actions", () => {
  it("stores dated actions for this chain and updates them in place", async () => {
    let status = "CORPORATE_ACTION_STATUS_IN_PROGRESS";
    const body = () => ({
      corpActions: [
        {
          id: "0x00000000000000000000000000000000C2425BE3658540DD8E2424CBF3C5C649",
          type: "CORPORATE_ACTION_TYPE_FORWARD_SPLIT",
          status,
          processDate: { year: 2026, month: 6, day: 15 },
          tokenSymbol: "NVDA",
          deployments: [{ contractAddress: "0x00000000000000000000000000000000000000c2", chainId: 4663 }],
          details: { forwardSplit: { underlyingSymbol: "NVDA", oldRate: "1", newRate: "4" } },
        },
        { id: "0x01", type: "CORPORATE_ACTION_TYPE_CASH_DIVIDEND", status, processDate: null, tokenSymbol: "NVDA", deployments: [], details: {} },
        { id: "0x02", type: "CORPORATE_ACTION_TYPE_CASH_DIVIDEND", status, processDate: { year: 2026, month: 7, day: 1 }, tokenSymbol: "TSM", deployments: [{ contractAddress: "0x00000000000000000000000000000000000000c3", chainId: 1 }], details: {} },
        { nonsense: true },
      ],
    });
    const sync = new CorporateActionSync(db, 4663, async () => body(), silent);
    expect(await sync.tick()).toEqual({ stored: 1, skipped: 3 });
    status = "CORPORATE_ACTION_STATUS_COMPLETED";
    await sync.tick();
    const rows = await db.select().from(corporateActions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649",
      tokenSymbol: "NVDA",
      type: "FORWARD_SPLIT",
      status: "COMPLETED",
      processDate: "2026-06-15",
      details: { forwardSplit: { underlyingSymbol: "NVDA", oldRate: "1", newRate: "4" } },
    });
  });
});

describe("reconciliation", () => {
  it("finds no difference after indexing, then reports a tampered row", async () => {
    const channelId = await createChannel(chain, { assets: sortedAssets(ETH, BTC) });
    await subscribe(chain, channelId);
    await commitCall(chain, channelId, ETH, 7000);
    await indexer.tick();

    const rec = new Reconciler(db, chain.publicClient, { callBook: chain.deployment.callBook, escrow: chain.deployment.escrow }, 50, silent);
    const clean = await rec.run();
    expect(clean?.mismatches).toEqual([]);
    expect(clean!.checked).toBeGreaterThan(10);

    await db.update(channels).set({ activeSubscribers: 7 }).where(eq(channels.channelId, channelId));
    await db.update(subscriptions).set({ price: 1n });
    const dirty = await rec.run();
    expect(dirty!.mismatches).toEqual(
      expect.arrayContaining([
        { what: "channel", id: String(channelId), field: "activeSubscribers", chain: "1", db: "7" },
        { what: "totalEscrowed", chain: "25000000", db: "1" },
        expect.objectContaining({ what: "subscription", field: "price", chain: "25000000", db: "1" }),
      ]),
    );
    const latest = await latestReconcile(db);
    expect(latest?.meta).toMatchObject({ mismatchCount: dirty!.mismatches.length });
    expect((await db.select().from(auditLog).where(eq(auditLog.action, "reconcile"))).length).toBe(2);
  });
});
