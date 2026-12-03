import { eq, isNull, or, lte } from "drizzle-orm";
import { erc20Abi, getAddress, type Address, type Hex, type PublicClient } from "viem";
import type { Logger } from "pino";
import { aggregatorProxyAbi } from "@chronoseal/chain";
import { assetIdFromSymbol } from "@chronoseal/core";
import { assets, feeds, type Database } from "@chronoseal/db";
import { fetchRhAssets, shortEnum, type JsonFetcher, type RhAsset } from "./robinhood.js";

const ZERO = "0x0000000000000000000000000000000000000000";

export interface AssetRefreshResult {
  checked: number;
  named: number;
  unnamed: number;
  feeds: number;
}

/**
 * Symbols the asset could be registered under, from the feed's description ("ETH / USD") and,
 * for Stock Tokens, the token's own symbol. Only one whose keccak256 equals the onchain assetId is used.
 */
export function symbolCandidates(description: string | null, tokenSymbol: string | null): string[] {
  const out = new Set<string>();
  if (description) {
    const pair = description.replace(/\s+/g, "");
    out.add(pair);
    const base = pair.split("/")[0];
    if (base) out.add(base);
  }
  if (tokenSymbol) {
    out.add(tokenSymbol);
    out.add(tokenSymbol.replace(/^X(?=[A-Z])/, ""));
  }
  return [...out].filter((s) => s.length > 0 && s.length <= 32);
}

export function matchSymbol(assetId: string, candidates: string[]): string | null {
  return candidates.find((c) => assetIdFromSymbol(c).toLowerCase() === assetId.toLowerCase()) ?? null;
}

/** "Apple • Robinhood Token" → "Apple". */
export function displayNameOf(tokenName: string): string | null {
  const n = tokenName.replace(/\s*[•·-]\s*Robinhood Token\s*$/i, "").trim();
  return n || null;
}

/**
 * Fills in what the chain doesn't say about an asset: its symbol, its feed's description and
 * decimals, and for Stock Tokens the name, logo and status Robinhood publishes. The onchain
 * assetId decides the symbol; nothing from outside can rename an asset.
 */
export class AssetRefresher {
  constructor(
    private readonly db: Database,
    private readonly client: PublicClient,
    private readonly chainId: number,
    private readonly fetchRh?: JsonFetcher,
    private readonly log?: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Refreshes assets never named, plus every asset last refreshed before `staleBefore`. */
  async tick(staleBefore: Date): Promise<AssetRefreshResult> {
    const due = await this.db
      .select()
      .from(assets)
      .where(or(isNull(assets.symbol), lte(assets.updatedAt, staleBefore)));
    const r: AssetRefreshResult = { checked: due.length, named: 0, unnamed: 0, feeds: 0 };
    if (!due.length) return r;

    let rh: RhAsset[] = [];
    if (due.some((a) => a.class === "STOCK")) {
      try {
        rh = (await fetchRhAssets(this.fetchRh)).rows;
      } catch (e) {
        this.log?.warn({ err: String(e) }, "Robinhood assets unavailable; Stock Token names and logos wait for the next refresh");
      }
    }

    for (const a of due) {
      const feed = a.feedAddress as Address;
      let description: string | null = null;
      try {
        const [desc, decimals] = await Promise.all([
          this.client.readContract({ address: feed, abi: aggregatorProxyAbi, functionName: "description" }),
          this.client.readContract({ address: feed, abi: aggregatorProxyAbi, functionName: "decimals" }),
        ]);
        description = desc;
        await this.db
          .insert(feeds)
          .values({ address: a.feedAddress, description: desc, decimals: Number(decimals) })
          .onConflictDoUpdate({ target: feeds.address, set: { description: desc, decimals: Number(decimals) } });
        r.feeds++;
      } catch (e) {
        this.log?.warn({ feed, err: String(e) }, "feed description unavailable");
      }

      let tokenSymbol: string | null = null;
      let tokenName: string | null = null;
      if (a.tokenAddress && a.tokenAddress.toLowerCase() !== ZERO) {
        try {
          const [s, n] = await Promise.all([
            this.client.readContract({ address: a.tokenAddress as Address, abi: erc20Abi, functionName: "symbol" }),
            this.client.readContract({ address: a.tokenAddress as Address, abi: erc20Abi, functionName: "name" }),
          ]);
          tokenSymbol = s;
          tokenName = n;
        } catch {
          // not every asset's token exposes ERC-20 metadata
        }
      }

      const listing = a.class === "STOCK" ? findListing(rh, this.chainId, a.tokenAddress, a.assetId) : undefined;
      const symbol = matchSymbol(a.assetId, symbolCandidates(description, tokenSymbol ?? listing?.tokenSymbol ?? null)) ?? a.symbol;
      if (symbol) r.named++;
      else {
        r.unnamed++;
        this.log?.warn({ assetId: a.assetId, description, alert: "ASSET_UNNAMED" }, "no candidate symbol hashes to this assetId");
      }

      const set: Partial<typeof assets.$inferInsert> = { updatedAt: this.now() };
      if (symbol && symbol !== a.symbol && !(await this.symbolTaken(symbol, a.assetId))) set.symbol = symbol;
      const name = listing ? displayNameOf(listing.tokenName) : tokenName;
      if (name) set.displayName = name;
      if (listing?.logoUrl?.startsWith("https://")) set.logoUrl = listing.logoUrl;
      if (listing) set.rhStatus = shortEnum(listing.status, "ASSET_STATUS_");
      await this.db.update(assets).set(set).where(eq(assets.assetId, a.assetId));
    }
    return r;
  }

  private async symbolTaken(symbol: string, assetId: string): Promise<boolean> {
    const [row] = await this.db.select({ id: assets.assetId }).from(assets).where(eq(assets.symbol, symbol));
    return !!row && row.id !== assetId;
  }
}

/** Robinhood's listing for this Stock Token: by its address on this chain, else by a symbol that hashes to the assetId. */
export function findListing(rows: RhAsset[], chainId: number, tokenAddress: string, assetId: string): RhAsset | undefined {
  if (tokenAddress && tokenAddress.toLowerCase() !== ZERO) {
    const byAddress = rows.find((r) => r.deployments.some((d) => d.chainId === chainId && safeEq(d.contractAddress, tokenAddress)));
    if (byAddress) return byAddress;
  }
  return rows.find((r) => assetIdFromSymbol(r.tokenSymbol).toLowerCase() === assetId.toLowerCase());
}

function safeEq(a: string, b: string): boolean {
  try {
    return getAddress(a as Hex) === getAddress(b as Hex);
  } catch {
    return false;
  }
}
