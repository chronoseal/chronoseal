import { readFileSync } from "node:fs";
import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { privateKeyToAccount, nonceManager } from "viem/accounts";
import { assertChain, parseDeployment, robinhoodChain } from "@chronoseal/chain";
import { connect, type Database } from "@chronoseal/db";
import pino, { type Logger } from "pino";
import type { WorkerConfig } from "./config.js";
import { TlockDecryptor, type Decryptor } from "./decrypt.js";
import { Indexer } from "./indexer/indexer.js";
import { Keepers } from "./keepers/keepers.js";
import { TxSender } from "./keepers/sender.js";
import { WebhookDispatcher } from "@chronoseal/outbound";
import { MetadataFetcher } from "./metadata.js";
import { recomputeDay, recomputeRecords } from "./stats/job.js";
import { AssetRefresher } from "./assets.js";
import { CorporateActionSync } from "./corporate.js";
import { pruneOld } from "./prune.js";
import { Reconciler } from "./reconcile.js";
import { captureError, flushMonitoring } from "./monitoring.js";

export interface WorkerParts {
  db: Database;
  client: PublicClient;
  indexer: Indexer;
  keepers?: Keepers;
  webhooks?: WebhookDispatcher;
  metadata: MetadataFetcher;
  assets: AssetRefresher;
  corporate?: CorporateActionSync;
  reconciler: Reconciler;
  log: Logger;
  close(): Promise<void>;
}

/** Wires the worker from configuration. Keepers are off when no keeper key is configured. */
export async function buildWorker(cfg: WorkerConfig, decryptor?: Decryptor): Promise<WorkerParts> {
  const log = pino({ level: cfg.LOG_LEVEL, redact: ["*.privateKey", "*.KEEPER_PRIVATE_KEY", "*.WEBHOOK_SECRET_KEK", "*.ciphertext", "*.secret"] });
  const urls = [cfg.RPC_HTTP_URL_PRIMARY, cfg.RPC_HTTP_URL_SECONDARY].filter((u): u is string => !!u);
  const chain = { ...robinhoodChain, id: cfg.CHAIN_ID };
  const client = createPublicClient({ chain, transport: fallback(urls.map((u) => http(u, { retryCount: 2 }))) }) as unknown as PublicClient;
  await assertChain(client, cfg.CHAIN_ID);
  const deployment = parseDeployment(JSON.parse(readFileSync(cfg.DEPLOYMENT_FILE, "utf8")), cfg.CHAIN_ID);
  const { db, close } = connect(cfg.DATABASE_URL);
  const contracts = { config: deployment.config, callBook: deployment.callBook, escrow: deployment.escrow };
  const indexer = new Indexer(db, client, { contracts, deploymentBlock: deployment.deploymentBlock, maxRange: cfg.INDEXER_MAX_RANGE, reorgDepth: cfg.INDEXER_REORG_DEPTH }, log.child({ part: "indexer" }));
  let keepers: Keepers | undefined;
  if (cfg.KEEPER_PRIVATE_KEY) {
    const account = privateKeyToAccount(cfg.KEEPER_PRIVATE_KEY as `0x${string}`, { nonceManager });
    const sender = new TxSender(client, account, chain, urls[0]!, cfg.KEEPER_MAX_FEE_GWEI);
    const dec = decryptor ?? new TlockDecryptor(cfg.DRAND_RELAYS.split(",").map((s) => s.trim()).filter(Boolean), cfg.DRAND_CHAIN_HASH);
    keepers = new Keepers(db, client, sender, dec, { contracts, chainId: cfg.CHAIN_ID, minBalanceEth: cfg.KEEPER_MIN_BALANCE_ETH }, log.child({ part: "keepers" }));
  } else {
    log.warn("KEEPER_PRIVATE_KEY is not set; keepers are off (resolution and settlement stay permissionless)");
  }
  let webhooks: WebhookDispatcher | undefined;
  if (cfg.WEBHOOK_SECRET_KEK) webhooks = new WebhookDispatcher(db, cfg.WEBHOOK_SECRET_KEK);
  else log.warn("WEBHOOK_SECRET_KEK is not set; webhook delivery is off");
  const metadata = new MetadataFetcher(db, undefined, undefined, log.child({ part: "metadata" }));
  const rh = cfg.ROBINHOOD_API === "on";
  const assets = new AssetRefresher(db, client, cfg.CHAIN_ID, rh ? undefined : offline, log.child({ part: "assets" }));
  const corporate = rh ? new CorporateActionSync(db, cfg.CHAIN_ID, undefined, log.child({ part: "corporate-actions" })) : undefined;
  const reconciler = new Reconciler(db, client, contracts, cfg.RECONCILE_SAMPLE, log.child({ part: "reconcile" }));
  return { db, client, indexer, keepers, webhooks, metadata, assets, corporate, reconciler, log, close };
}

/** Runs the worker until SIGINT/SIGTERM. One instance per keeper key. */
export async function runWorker(parts: WorkerParts, cfg: WorkerConfig): Promise<void> {
  const { indexer, keepers, webhooks, metadata, assets, corporate, reconciler, log, db } = parts;
  // Housekeeping runs on its own timers and its failures never hold up indexing or keepers.
  const jobs = [
    periodic("assets", cfg.ASSET_CHECK_INTERVAL_MS, async () => {
      const r = await assets.tick(new Date(Date.now() - cfg.ASSET_REFRESH_INTERVAL_MS));
      if (r.checked) log.info(r, "assets refreshed");
    }),
    ...(corporate
      ? [
          periodic("corporate-actions", cfg.CORPORATE_ACTIONS_INTERVAL_MS, async () => {
            const r = await corporate.tick();
            if (r.stored) log.info(r, "corporate actions");
          }),
        ]
      : []),
    periodic("reconcile", cfg.RECONCILE_INTERVAL_MS, async () => {
      const r = await reconciler.run();
      if (r && !r.mismatches.length) log.info({ block: r.block, checked: r.checked }, "database matches the chain");
    }),
    periodic("prune", cfg.PRUNE_INTERVAL_MS, async () => {
      const r = await pruneOld(db, new Date(), cfg.RETENTION_DAYS);
      log.info(r, "old data removed");
    }),
  ];
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  let failures = 0;
  let lastStats = 0;
  while (!stopping) {
    try {
      const r = await indexer.tick();
      if (r.events) log.info({ events: r.events, to: r.toBlock.toString() }, "indexed");
      if (keepers) {
        const k = await keepers.tick();
        if (k.resolved + k.expired + k.closed + k.settled + k.failed > 0) log.info(k, "keepers");
      }
      if (webhooks) {
        const w = await webhooks.tick();
        if (w.sent + w.failed > 0) log.info(w, "webhooks");
        if (w.disabled > 0) log.warn({ disabled: w.disabled, alert: "WEBHOOK_DISABLED" }, "webhook endpoints switched off after repeated failures");
      }
      const m = await metadata.tick();
      if (m.ok + m.mismatch + m.unreachable > 0) log.info(m, "channel metadata");
      if (Date.now() - lastStats >= cfg.STATS_INTERVAL_MS) {
        await recomputeRecords(db);
        await recomputeDay(db, new Date());
        lastStats = Date.now();
      }
      for (const job of jobs) await job(log);
      failures = 0;
      await sleep(cfg.INDEXER_POLL_MS);
    } catch (e) {
      failures++;
      const level = failures >= 5 ? "error" : "warn";
      log[level]({ err: e, failures, alert: failures >= 5 ? "WORKER_FAILING" : undefined }, "worker tick failed");
      if (failures >= 5) captureError(e, { part: "worker", failures });
      await sleep(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)));
    }
  }
  log.info("worker stopped");
  await flushMonitoring();
  await parts.close();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Robinhood lookups switched off: Stock Token names and logos stay empty. */
const offline = async (): Promise<unknown> => {
  throw new Error("Robinhood API switched off (ROBINHOOD_API=off)");
};

/**
 * A job that runs at most once per interval. A failure is logged and reported, then retried at
 * the next interval; it never throws into the main loop.
 */
export function periodic(name: string, intervalMs: number, fn: () => Promise<void>, clock: () => number = Date.now) {
  let last = -Infinity;
  let failures = 0;
  return async (log: Logger): Promise<void> => {
    const now = clock();
    if (now - last < intervalMs) return;
    last = now;
    try {
      await fn();
      failures = 0;
    } catch (e) {
      failures++;
      log.warn({ job: name, err: e, failures, alert: failures >= 3 ? "JOB_FAILING" : undefined }, `${name} failed; retrying next interval`);
      if (failures >= 3) captureError(e, { job: name, failures });
    }
  };
}
