import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import type { PublicClient } from "viem";
import pino from "pino";
import type { Deployment } from "@chronoseal/chain";
import {
  assets,
  calls,
  chainEvents,
  channelAssets,
  feeds,
  channelRecords,
  channels,
  indexerCursor,
  sellers,
  settlements,
  subscriptions,
  type Database,
} from "@chronoseal/db";
import { memoryDatabase } from "@chronoseal/db/memory";
import { buildApp, type App } from "../src/app.js";
import type { ApiSettings } from "../src/config.js";
import { MemoryKv } from "../src/lib/kv.js";
import { MemoryStore } from "../src/lib/store.js";
import { SIGN_IN_STATEMENT } from "../src/routes/auth.js";

export const APP_URL = "https://app.chronoseal.test";
export const ORIGIN = APP_URL;
export const ETH = `0x${"e".repeat(64)}`;
export const BTC = `0x${"b".repeat(64)}`;
export const AAPL = `0x${"a".repeat(64)}`;
export const FEED_ETH = "0x00000000000000000000000000000000000000e1";
export const FEED_BTC = "0x00000000000000000000000000000000000000b1";
export const T0 = new Date("2026-11-01T00:00:00Z");

export const settings: ApiSettings = {
  appDomain: "app.chronoseal.test",
  appUrl: APP_URL,
  chainId: 4663,
  corsOrigins: [],
  sessionPepper: "01".repeat(32),
  webhookKek: "02".repeat(32),
  ipHashKey: "03".repeat(32),
  cookieSecure: true,
  trustProxy: false,
  staleAfterMs: 60_000,
  explorerUrl: "https://robinhoodchain.blockscout.com",
  drandChainHash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
  privy: null,
};

export const deployment: Deployment = {
  chainId: 4663,
  config: "0x00000000000000000000000000000000000000C0",
  callBook: "0x00000000000000000000000000000000000000C1",
  escrow: "0x00000000000000000000000000000000000000C2",
  timelock: "0x00000000000000000000000000000000000000C3",
  safe: "0x00000000000000000000000000000000000000C4",
  usdg: "0x00000000000000000000000000000000000000C5",
  deploymentBlock: 10n,
  commit: "",
};

export interface FakeRound {
  roundId: bigint;
  answer: bigint;
  updatedAt: bigint;
}

/** Chain reads the API makes, answered from memory: protocol params, block number and price feeds. */
export function stubClient(state: { block: bigint; feeds: Record<string, FakeRound[]>; down?: boolean }): PublicClient {
  const fail = () => {
    if (state.down) throw new Error("ECONNREFUSED rpc");
  };
  return {
    async getBlockNumber() {
      fail();
      return state.block;
    },
    async getBlock() {
      fail();
      return { number: state.block, timestamp: BigInt(Math.floor(Date.parse("2026-11-20T12:00:00Z") / 1000)) };
    },
    async readContract({ address, functionName, args }: { address: string; functionName: string; args?: unknown[] }) {
      fail();
      const rounds = state.feeds[address.toLowerCase()] ?? [];
      switch (functionName) {
        case "protocolFeeBps":
          return 1000;
        case "resolveWindow":
          return 604800n;
        case "minCallsPerPeriod":
          return 20;
        case "decimals":
          return 8;
        case "latestRoundData": {
          const r = rounds[rounds.length - 1];
          if (!r) throw new Error("no data");
          return [r.roundId, r.answer, r.updatedAt, r.updatedAt, r.roundId];
        }
        case "getRoundData": {
          const r = rounds.find((x) => x.roundId === (args![0] as bigint));
          if (!r) throw new Error("no round");
          return [r.roundId, r.answer, r.updatedAt, r.updatedAt, r.roundId];
        }
        case "phaseAggregators":
          return "0x0000000000000000000000000000000000000000";
        default:
          throw new Error(`unexpected read ${functionName}`);
      }
    },
  } as unknown as PublicClient;
}

/** Phase-1 rounds every `step` seconds starting at `from`. */
export function roundsEvery(from: Date, step: number, count: number, price = 3000_00000000n): FakeRound[] {
  const base = BigInt(Math.floor(from.getTime() / 1000));
  return Array.from({ length: count }, (_, i) => ({ roundId: (1n << 64n) | BigInt(i + 1), answer: price + BigInt(i), updatedAt: base + BigInt(i * step) }));
}

export interface TestApi {
  app: App;
  db: Database;
  kv: MemoryKv;
  store: MemoryStore;
  chain: { block: bigint; feeds: Record<string, FakeRound[]>; down?: boolean };
  clock: { now: Date };
  /** What the app reported through onServerError. */
  serverErrors: { err: unknown; context: Record<string, unknown> }[];
  close(): Promise<void>;
}

export async function makeApi(
  opts: { fetchDocument?: (uri: string) => Promise<Uint8Array>; streamPollMs?: number; heartbeatMs?: number; privy?: ApiSettings["privy"] } = {},
): Promise<TestApi> {
  const { db, close } = await memoryDatabase();
  const clock = { now: new Date("2026-11-20T12:00:00Z") };
  const kv = new MemoryKv(() => clock.now.getTime());
  const store = new MemoryStore();
  const chain = { block: 1000n, feeds: {} as Record<string, FakeRound[]> };
  const serverErrors: { err: unknown; context: Record<string, unknown> }[] = [];
  const app = await buildApp({
    settings: opts.privy ? { ...settings, privy: opts.privy } : settings,
    db,
    kv,
    store,
    client: stubClient(chain),
    deployment,
    usdgDecimals: 6,
    log: pino({ level: "silent" }),
    now: () => clock.now,
    resolver: async (host) => (host.endsWith(".internal-test") ? [{ address: "10.0.0.5", family: 4 }] : [{ address: "93.184.216.34", family: 4 }]),
    fetchDocument: opts.fetchDocument ?? (async (uri) => store.objects.get(uri.replace("https://assets.test/", ""))?.body ?? Promise.reject(new Error("404"))),
    streamPollMs: opts.streamPollMs ?? 20,
    heartbeatMs: opts.heartbeatMs ?? 50,
    onServerError: (err, context) => serverErrors.push({ err, context }),
  });
  await app.ready();
  return {
    serverErrors,
    app,
    db,
    kv,
    store,
    chain,
    clock,
    close: async () => {
      await app.close();
      await close();
    },
  };
}

export const wallet = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());

let ipCounter = 0;
/** A distinct client address per sign-in, so per-IP sign-in limits do not interfere between tests. */
export const nextIp = () => `198.51.${Math.floor(++ipCounter / 250) % 250}.${(ipCounter % 250) + 1}`;

export async function signInMessage(t: TestApi, account: PrivateKeyAccount, over: Partial<Parameters<typeof createSiweMessage>[0]> = {}, ip = nextIp()) {
  const r = await t.app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address: account.address }, remoteAddress: ip });
  if (r.statusCode !== 200) throw new Error(`nonce failed: ${r.body}`);
  const { nonce } = r.json() as { nonce: string };
  const message = createSiweMessage({
    domain: settings.appDomain,
    address: account.address,
    statement: SIGN_IN_STATEMENT,
    uri: APP_URL,
    version: "1",
    chainId: 4663,
    nonce,
    issuedAt: t.clock.now,
    expirationTime: new Date(t.clock.now.getTime() + 10 * 60_000),
    ...over,
  });
  return { message, signature: await account.signMessage({ message }), nonce, ip };
}

/** Signs in as an agent and returns the Authorization header. */
export async function signIn(t: TestApi, account: PrivateKeyAccount): Promise<{ authorization: string }> {
  const { message, signature, ip } = await signInMessage(t, account);
  const r = await t.app.inject({ method: "POST", url: "/v1/auth/verify", payload: { message, signature, kind: "agent" }, remoteAddress: ip });
  if (r.statusCode !== 200) throw new Error(`verify failed: ${r.body}`);
  return { authorization: `Bearer ${(r.json() as { token: string }).token}` };
}

// ---------------------------------------------------------------------- seed data

export interface Seed {
  seller: string;
  buyer: string;
  other: string;
  channelId: bigint;
  channel2: bigint;
  subId: bigint;
  otherSubId: bigint;
  callIds: bigint[];
}

export const hex = (n: number | bigint, bytes = 32) => `0x${n.toString(16).padStart(bytes * 2, "0")}`;
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

/**
 * Two channels by one seller. Channel 1 (ETH+BTC, 1h) has 40 calls: 35 resolved, 2 unrevealed,
 * 1 void, 2 still sealed. One buyer subscription covers the first 30 calls; another buyer has one too.
 */
export async function seed(db: Database, addrs: { seller: string; buyer: string; other: string }): Promise<Seed> {
  const seller = addrs.seller.toLowerCase();
  const buyer = addrs.buyer.toLowerCase();
  const other = addrs.other.toLowerCase();
  await db.insert(indexerCursor).values({ id: 1, lastBlock: 990n, lastFinalized: 900n, updatedAt: new Date("2026-11-20T11:59:50Z") });
  await db.insert(feeds).values([
    { address: FEED_ETH, description: "ETH / USD", decimals: 8 },
    { address: FEED_BTC, description: "BTC / USD", decimals: 8 },
  ]);
  await db.insert(assets).values([
    { assetId: ETH, symbol: "ETH/USD", class: "CRYPTO", feedAddress: FEED_ETH, tokenAddress: hex(1, 20), maxStartLagS: 3600, enabled: true },
    { assetId: BTC, symbol: "BTC/USD", class: "CRYPTO", feedAddress: FEED_BTC, tokenAddress: hex(2, 20), maxStartLagS: 3600, enabled: true },
    { assetId: AAPL, symbol: "AAPL", class: "STOCK", feedAddress: hex(3, 20), tokenAddress: hex(4, 20), maxStartLagS: 86400, enabled: false },
  ]);
  await db.insert(sellers).values({ address: seller, firstSeenAt: at(0), displayName: "Northbound" });
  await db.insert(channels).values([
    {
      channelId: 1n,
      seller,
      horizonS: 3600,
      periodS: 604800,
      maxCallsPerDay: 24,
      maxSubscribers: 50,
      activeSubscribers: 2,
      price: 25_000_000n,
      fullPaySkill: 2_000_000,
      accepting: true,
      metadataUri: "https://assets.test/metadata/x.json",
      metadataHash: hex(9),
      metadata: { schema: "chronoseal.channel.v1", name: "ETH & BTC 1h", description: "Momentum <b>model</b>" },
      metadataStatus: "ok",
      callCount: 40n,
      createdBlock: 100n,
      createdAt: at(0),
      finality: "final",
    },
    {
      channelId: 2n,
      seller,
      horizonS: 86400,
      periodS: 2592000,
      maxCallsPerDay: 4,
      maxSubscribers: 10,
      price: 90_000_000n,
      fullPaySkill: 1_000_000,
      accepting: false,
      metadataUri: "https://assets.test/metadata/y.json",
      metadataHash: hex(8),
      metadata: { schema: "chronoseal.channel.v1", name: "Should not show" },
      metadataStatus: "mismatch",
      createdBlock: 200n,
      createdAt: at(10),
      finality: "soft",
    },
  ]);
  await db.insert(channelAssets).values([
    { channelId: 1n, assetId: ETH },
    { channelId: 1n, assetId: BTC },
    { channelId: 2n, assetId: AAPL },
  ]);
  const callIds: bigint[] = [];
  for (let i = 0; i < 40; i++) {
    const callId = 100n + BigInt(i);
    callIds.push(callId);
    const status = i < 35 ? "RESOLVED" : i < 37 ? "UNREVEALED" : i === 37 ? "VOID" : "COMMITTED";
    const up = i % 4 !== 0;
    await db.insert(calls).values({
      callId,
      channelId: 1n,
      seq: BigInt(i),
      seller,
      commitment: hex(1000 + i),
      tlockCiphertext: "0x00",
      tlockRound: 5_000_000n + BigInt(i),
      committedAt: at(60 * i),
      committedBlock: 300n + BigInt(i),
      commitTx: hex(5000 + i),
      status,
      assetId: status === "RESOLVED" || status === "VOID" ? (i % 2 ? BTC : ETH) : null,
      probUpBps: status === "RESOLVED" || status === "VOID" ? 7000 : null,
      salt: status === "RESOLVED" || status === "VOID" ? hex(7000 + i) : null,
      startRoundId: status === "RESOLVED" ? (1n << 64n) | BigInt(10 + i) : null,
      endRoundId: status === "RESOLVED" ? (1n << 64n) | BigInt(20 + i) : null,
      startAnswer: status === "RESOLVED" ? 3000_00000000n : null,
      endAnswer: status === "RESOLVED" ? (up ? 3001_00000000n : 2999_00000000n) : null,
      outcomeUp: status === "RESOLVED" ? up : null,
      score: status === "RESOLVED" ? (up ? 16_000_000n : -24_000_000n) : status === "UNREVEALED" ? -75_000_000n : status === "VOID" ? 0n : null,
      resolvedAt: status === "COMMITTED" ? null : at(60 * i + 61),
      resolveTx: status === "COMMITTED" ? null : hex(6000 + i),
      finality: i < 30 ? "final" : "soft",
    });
  }
  await db.insert(subscriptions).values([
    {
      subId: 7n,
      channelId: 1n,
      buyer,
      deliveryKey: hex(77),
      price: 25_000_000n,
      feeBps: 1000,
      minCalls: 20,
      startTime: at(0),
      endTime: at(60 * 30),
      startSeq: 0n,
      state: "ACTIVE",
      subscribeTx: hex(8000),
      finality: "final",
    },
    {
      subId: 8n,
      channelId: 1n,
      buyer: other,
      deliveryKey: hex(88),
      price: 25_000_000n,
      feeBps: 1000,
      minCalls: 20,
      startTime: at(0),
      endTime: at(60 * 10),
      startSeq: 0n,
      state: "SETTLED",
      subscribeTx: hex(8001),
      finality: "final",
    },
  ]);
  await db.insert(settlements).values({
    subId: 8n,
    n: 10,
    sumScore: "60000000",
    qWad: 300_000_000_000_000_000n,
    sellerAmount: 6_750_000n,
    feeAmount: 750_000n,
    refundAmount: 17_500_000n,
    settledAt: at(60 * 12),
    settleTx: hex(9000),
    finality: "final",
  });
  await db.insert(channelRecords).values({
    channelId: 1n,
    callsTotal: 40,
    callsResolved: 35,
    callsVoid: 1,
    callsUnrevealed: 2,
    callsPending: 2,
    meanBrier: 0.19,
    meanScore: 3.1,
    scoreCiLow: 0.5,
    scoreCiHigh: 5.7,
    hitRate: 0.74,
    calibration: [{ bin: 7, n: 35, meanP: 0.7, freqUp: 0.74 }],
    verdict: "SKILL",
    subscribersActive: 1,
    subscriptionsSettled: 1,
    sellerRevenue: 6_750_000n,
    buyerRefunds: 17_500_000n,
    computedAt: at(60 * 41),
    basedOnBlock: 990n,
  });
  await db.insert(chainEvents).values([
    { txHash: hex(1), logIndex: 0, blockNumber: 100n, blockHash: hex(11), blockTime: at(0), contract: "callBook", eventName: "ChannelCreated", args: { channelId: "1", seller }, finality: "final" },
    { txHash: hex(8000), logIndex: 0, blockNumber: 120n, blockHash: hex(12), blockTime: at(1), contract: "escrow", eventName: "Subscribed", args: { subId: "7", channelId: "1", buyer, _feeBps: 1000 }, finality: "final" },
    { txHash: hex(8001), logIndex: 0, blockNumber: 121n, blockHash: hex(13), blockTime: at(2), contract: "escrow", eventName: "Subscribed", args: { subId: "8", channelId: "1", buyer: other }, finality: "final" },
    { txHash: hex(5000), logIndex: 1, blockNumber: 300n, blockHash: hex(14), blockTime: at(3), contract: "callBook", eventName: "CallCommitted", args: { callId: "100", channelId: "1", seller }, finality: "final" },
    { txHash: hex(6000), logIndex: 0, blockNumber: 400n, blockHash: hex(15), blockTime: at(70), contract: "callBook", eventName: "CallResolved", args: { callId: "100", channelId: "1", status: 2 }, finality: "final" },
  ]);
  return { seller, buyer, other, channelId: 1n, channel2: 2n, subId: 7n, otherSubId: 8n, callIds };
}
