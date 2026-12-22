import { z } from "zod";
import { privyKeysUrl, type PrivySettings } from "./lib/privy.js";

const hexKey = z.string().regex(/^[0-9a-fA-F]{64}$/, "must be 32 bytes of hex");
const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  RPC_HTTP_URL_PRIMARY: z.string().url(),
  RPC_HTTP_URL_SECONDARY: z.string().url().optional(),
  CHAIN_ID: z.coerce.number().int().positive().default(4663),
  DEPLOYMENT_FILE: z.string().default("deployments/4663.json"),
  APP_URL: z.string().url(),
  APP_DOMAIN: z.string().min(1),
  CORS_ORIGINS: z.string().default(""),
  SESSION_PEPPER: hexKey,
  WEBHOOK_SECRET_KEK: hexKey,
  IP_HASH_KEY: hexKey,
  COOKIE_SECURE: bool.default(true),
  TRUST_PROXY: bool.default(false),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_PUBLIC_BUCKET: z.string().default("chronoseal-public"),
  R2_PUBLIC_BASE_URL: z.string().url().optional(),
  /** Without R2: a folder that the web server publishes at ASSETS_BASE_URL (default APP_URL/assets). */
  ASSETS_DIR: z.string().optional(),
  ASSETS_BASE_URL: z.string().url().optional(),
  EXPLORER_URL: z.string().url().default("https://robinhoodchain.blockscout.com"),
  DRAND_CHAIN_HASH: z.string().default("52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"),
  STALE_AFTER_MS: z.coerce.number().int().positive().default(60_000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Privy app for wallet login in the browser; unset switches that login off. */
  PRIVY_APP_ID: z.string().optional(),
  /**
   * Optional fixed public verification key (PEM, from the Privy dashboard; "\n" may stand for line
   * breaks). Unset: the keys Privy publishes for the app are used, which follows key rotation.
   */
  PRIVY_VERIFICATION_KEY: z.string().optional(),
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_ENVIRONMENT: z.string().default("production"),
});

export type ApiConfig = z.infer<typeof schema>;

/** Parses and validates the API environment. Throws with every problem listed. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  // An empty value means "not set", as .env.example describes.
  const r = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== "")));
  if (!r.success) {
    throw new Error(`Invalid API configuration:\n${r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`);
  }
  return r.data;
}

/** The settings route handlers use, independent of where they came from. */
export interface ApiSettings {
  appDomain: string;
  appUrl: string;
  chainId: number;
  corsOrigins: string[];
  sessionPepper: string;
  webhookKek: string;
  ipHashKey: string;
  cookieSecure: boolean;
  trustProxy: boolean;
  staleAfterMs: number;
  explorerUrl: string;
  drandChainHash: string;
  /** Wallet login through Privy; null when it isn't configured. */
  privy: PrivySettings | null;
}

export function settingsFrom(cfg: ApiConfig): ApiSettings {
  return {
    appDomain: cfg.APP_DOMAIN,
    appUrl: cfg.APP_URL,
    chainId: cfg.CHAIN_ID,
    corsOrigins: cfg.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
    sessionPepper: cfg.SESSION_PEPPER,
    webhookKek: cfg.WEBHOOK_SECRET_KEK,
    ipHashKey: cfg.IP_HASH_KEY,
    cookieSecure: cfg.COOKIE_SECURE,
    trustProxy: cfg.TRUST_PROXY,
    staleAfterMs: cfg.STALE_AFTER_MS,
    explorerUrl: cfg.EXPLORER_URL,
    drandChainHash: cfg.DRAND_CHAIN_HASH,
    privy: cfg.PRIVY_APP_ID
      ? { appId: cfg.PRIVY_APP_ID, verificationKey: cfg.PRIVY_VERIFICATION_KEY?.replace(/\\n/g, "\n") ?? null, keysUrl: privyKeysUrl(cfg.PRIVY_APP_ID) }
      : null,
  };
}
