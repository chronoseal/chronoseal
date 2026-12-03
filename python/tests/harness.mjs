// Starts a local chain with the contracts, the API and the indexer, prints one JSON line describing
// them, and keeps them running until stdin closes. Used by the Python end-to-end tests.
// Needs the workspace built (pnpm turbo run build) and Foundry.
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const at = (p) => resolve(root, p);
const { default: pino } = await import(pathToFileURL(createRequire(at("apps/api/package.json")).resolve("pino")).href);
const { startLocalChain, mockFeedAbi } = await import(at("packages/testkit/src/index.ts"));
const { memoryDatabase } = await import(at("packages/db/dist/memory.js"));
const { buildApp } = await import(at("apps/api/dist/app.js"));
const { MemoryKv } = await import(at("apps/api/dist/lib/kv.js"));
const { MemoryStore } = await import(at("apps/api/dist/lib/store.js"));
const { Indexer } = await import(at("apps/worker/dist/indexer/indexer.js"));
const { MetadataFetcher } = await import(at("apps/worker/dist/metadata.js"));
const { recomputeRecords } = await import(at("apps/worker/dist/stats/job.js"));

const log = pino({ level: "silent" });
const chain = await startLocalChain();
const { db, close } = await memoryDatabase();
const contracts = { config: chain.deployment.config, callBook: chain.deployment.callBook, escrow: chain.deployment.escrow };
const indexer = new Indexer(db, chain.publicClient, { contracts, deploymentBlock: 0n, maxRange: 50, reorgDepth: 16, finalityDepthFallback: 16 }, log);
const store = new MemoryStore();
const metadata = new MetadataFetcher(db, async (uri) => store.objects.get(uri.replace("https://assets.test/", "")).body);
const app = await buildApp({
  settings: {
    appDomain: "app.chronoseal.test",
    appUrl: "https://app.chronoseal.test",
    chainId: 4663,
    corsOrigins: [],
    sessionPepper: "01".repeat(32),
    webhookKek: "02".repeat(32),
    ipHashKey: "03".repeat(32),
    cookieSecure: true,
    trustProxy: false,
    staleAfterMs: 60_000,
    explorerUrl: "https://example.invalid",
    drandChainHash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
  },
  db,
  kv: new MemoryKv(),
  store,
  client: chain.publicClient,
  deployment: chain.deployment,
  usdgDecimals: 6,
  log,
  streamPollMs: 50,
  heartbeatMs: 1000,
});
const apiUrl = `${await app.listen({ port: 0, host: "127.0.0.1" })}/v1`;

let busy = false;
const timer = setInterval(async () => {
  if (busy) return;
  busy = true;
  try {
    await indexer.tick();
    await metadata.tick();
    await recomputeRecords(db);
  } catch (e) {
    console.error(e);
  } finally {
    busy = false;
  }
}, 150);

const d = chain.deployment;
process.stdout.write(
  JSON.stringify({
    apiUrl,
    rpcUrl: chain.url,
    deployment: { config: d.config, callBook: d.callBook, escrow: d.escrow, usdg: d.usdg, deploymentBlock: "0" },
    keys: chain.keys,
    feeds: { "ETH/USD": d.feedEth, "BTC/USD": d.feedBtc, NVDA: d.feedNvda },
    mockFeedAbi,
  }) + "\n",
);

const stop = async () => {
  clearInterval(timer);
  await app.close();
  await close();
  await chain.stop();
  process.exit(0);
};
process.stdin.on("end", stop);
process.stdin.resume();
process.on("SIGTERM", stop);
