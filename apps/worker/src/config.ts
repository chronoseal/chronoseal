import { z } from "zod";

const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  RPC_HTTP_URL_PRIMARY: z.string().url(),
  RPC_HTTP_URL_SECONDARY: z.string().url().optional(),
  CHAIN_ID: z.coerce.number().int().positive().default(4663),
  DEPLOYMENT_FILE: z.string().default("deployments/4663.json"),
  KEEPER_PRIVATE_KEY: hex32.optional(),
  KEEPER_MAX_FEE_GWEI: z.coerce.number().positive().default(1),
  KEEPER_MIN_BALANCE_ETH: z.coerce.number().nonnegative().default(0.05),
  INDEXER_POLL_MS: z.coerce.number().int().positive().default(1000),
  INDEXER_MAX_RANGE: z.coerce.number().int().positive().default(2000),
  INDEXER_REORG_DEPTH: z.coerce.number().int().positive().default(64),
  STATS_INTERVAL_MS: z.coerce.number().int().positive().default(300_000),
  WEBHOOK_SECRET_KEK: z.string().regex(/^[0-9a-fA-F]{64}$/, "must be 32 bytes of hex").optional(),
  DRAND_CHAIN_HASH: z.string().default("52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"),
  DRAND_RELAYS: z.string().default("https://api.drand.sh"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
});

export type WorkerConfig = z.infer<typeof schema>;

/** Parses and validates the worker environment. Throws with every problem listed. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const r = schema.safeParse(env);
  if (!r.success) {
    throw new Error(`Invalid worker configuration:\n${r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`);
  }
  return r.data;
}
