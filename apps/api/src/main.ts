import { readFileSync } from "node:fs";
import { createPublicClient, erc20Abi, fallback, http, type PublicClient } from "viem";
import pino from "pino";
import { assertChain, parseDeployment, robinhoodChain } from "@chronoseal/chain";
import { connect } from "@chronoseal/db";
import { captureError, flushMonitoring, initMonitoring } from "@chronoseal/monitoring";
import { buildApp } from "./app.js";
import { loadConfig, settingsFrom } from "./config.js";
import { MemoryKv, RedisKv, type Kv } from "./lib/kv.js";
import { DiskStore, MemoryStore, R2Store, type ObjectStore } from "./lib/store.js";

const REDACT = ["req.headers.authorization", "req.headers.cookie", "res.headers['set-cookie']", "*.signature", "*.ciphertext", "*.secret", "*.token"];

async function main() {
  const cfg = loadConfig();
  initMonitoring({ service: "api", dsn: cfg.SENTRY_DSN, environment: cfg.SENTRY_ENVIRONMENT, release: process.env.RELEASE });
  const log = pino({ level: cfg.LOG_LEVEL, redact: REDACT });
  const urls = [cfg.RPC_HTTP_URL_PRIMARY, cfg.RPC_HTTP_URL_SECONDARY].filter((u): u is string => !!u);
  const chain = { ...robinhoodChain, id: cfg.CHAIN_ID };
  const client = createPublicClient({ chain, transport: fallback(urls.map((u) => http(u, { retryCount: 2 }))) }) as unknown as PublicClient;
  await assertChain(client, cfg.CHAIN_ID);
  const deployment = parseDeployment(JSON.parse(readFileSync(cfg.DEPLOYMENT_FILE, "utf8")), cfg.CHAIN_ID);
  const usdgDecimals = Number(await client.readContract({ address: deployment.usdg, abi: erc20Abi, functionName: "decimals" }));
  const { db, close } = connect(cfg.DATABASE_URL);

  let kv: Kv;
  if (cfg.REDIS_URL) kv = new RedisKv(cfg.REDIS_URL);
  else {
    log.warn("REDIS_URL is not set; using in-process storage (single instance only)");
    kv = new MemoryKv();
  }
  let store: ObjectStore;
  if (cfg.R2_ACCOUNT_ID && cfg.R2_ACCESS_KEY_ID && cfg.R2_SECRET_ACCESS_KEY && cfg.R2_PUBLIC_BASE_URL) {
    store = new R2Store({ accountId: cfg.R2_ACCOUNT_ID, accessKeyId: cfg.R2_ACCESS_KEY_ID, secretAccessKey: cfg.R2_SECRET_ACCESS_KEY }, cfg.R2_PUBLIC_BUCKET, cfg.R2_PUBLIC_BASE_URL);
  } else if (cfg.ASSETS_DIR) {
    store = new DiskStore(cfg.ASSETS_DIR, cfg.ASSETS_BASE_URL ?? `${cfg.APP_URL.replace(/\/$/, "")}/assets`);
  } else {
    log.warn("Neither R2 nor ASSETS_DIR is configured; metadata and exports are kept in memory");
    store = new MemoryStore(`${cfg.APP_URL.replace(/\/$/, "")}/assets`);
  }

  const app = await buildApp({ settings: settingsFrom(cfg), db, kv, store, client, deployment, usdgDecimals, log, onServerError: captureError });
  const shutdown = async () => {
    await app.close();
    await kv.close();
    await close();
    await flushMonitoring();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  await app.listen({ port: cfg.PORT, host: cfg.HOST });
}

main().catch(async (e: unknown) => {
  console.error(e);
  captureError(e, { phase: "startup" });
  await flushMonitoring();
  process.exit(1);
});
