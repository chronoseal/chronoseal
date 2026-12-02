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
import { recomputeDay, recomputeRecords } from "./stats/job.js";

export interface WorkerParts {
  db: Database;
  client: PublicClient;
  indexer: Indexer;
  keepers?: Keepers;
  log: Logger;
  close(): Promise<void>;
}

/** Wires the worker from configuration. Keepers are off when no keeper key is configured. */
export async function buildWorker(cfg: WorkerConfig, decryptor?: Decryptor): Promise<WorkerParts> {
  const log = pino({ level: cfg.LOG_LEVEL, redact: ["*.privateKey", "*.KEEPER_PRIVATE_KEY", "*.ciphertext"] });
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
  return { db, client, indexer, keepers, log, close };
}

/** Runs the worker until SIGINT/SIGTERM. One instance per keeper key. */
export async function runWorker(parts: WorkerParts, cfg: WorkerConfig): Promise<void> {
  const { indexer, keepers, log, db } = parts;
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
      if (Date.now() - lastStats >= cfg.STATS_INTERVAL_MS) {
        await recomputeRecords(db);
        await recomputeDay(db, new Date());
        lastStats = Date.now();
      }
      failures = 0;
      await sleep(cfg.INDEXER_POLL_MS);
    } catch (e) {
      failures++;
      const level = failures >= 5 ? "error" : "warn";
      log[level]({ err: e, failures, alert: failures >= 5 ? "WORKER_FAILING" : undefined }, "worker tick failed");
      await sleep(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)));
    }
  }
  log.info("worker stopped");
  await parts.close();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
