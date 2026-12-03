import type { PublicClient } from "viem";
import type { Logger } from "pino";
import type { Deployment } from "@chronoseal/chain";
import { indexerCursor, type Database } from "@chronoseal/db";
import type { Resolver } from "@chronoseal/outbound";
import type { ApiSettings } from "../config.js";
import { ApiError } from "./errors.js";
import type { Kv } from "./kv.js";
import type { ObjectStore } from "./store.js";

export interface ApiDeps {
  settings: ApiSettings;
  db: Database;
  kv: Kv;
  store: ObjectStore;
  client: PublicClient;
  deployment: Deployment;
  /** Read from the USDG contract at startup. */
  usdgDecimals: number;
  log?: Logger;
  now?: () => Date;
  /** Called for every 5xx with the error and the route pattern, for error reporting. */
  onServerError?: (err: unknown, context: Record<string, unknown>) => void;
  /** DNS resolver for webhook URL checks (tests replace it). */
  resolver?: Resolver;
  /** How often the public stream polls for new chain events. */
  streamPollMs?: number;
  /** SSE heartbeat interval. */
  heartbeatMs?: number;
  /** Fetches a stored profile document (tests replace it). */
  fetchDocument?: (uri: string) => Promise<Uint8Array>;
}

export interface Freshness {
  indexedBlock: string | null;
  finalizedBlock: string | null;
  stale: boolean;
}

/** Latest indexed and finalized block, cached for a second; stale when the indexer stopped moving. */
export class FreshnessSource {
  private cached: { at: number; value: Freshness } | undefined;
  constructor(
    private readonly db: Database,
    private readonly staleAfterMs: number,
    private readonly now: () => Date,
  ) {}

  async get(): Promise<Freshness> {
    const t = this.now().getTime();
    if (this.cached && t - this.cached.at < 1000) return this.cached.value;
    try {
      const [c] = await this.db.select().from(indexerCursor);
      const value: Freshness = c
        ? { indexedBlock: c.lastBlock.toString(), finalizedBlock: c.lastFinalized.toString(), stale: t - c.updatedAt.getTime() > this.staleAfterMs }
        : { indexedBlock: null, finalizedBlock: null, stale: true };
      this.cached = { at: t, value };
      return value;
    } catch {
      return this.cached ? { ...this.cached.value, stale: true } : { indexedBlock: null, finalizedBlock: null, stale: true };
    }
  }
}

export type FailureMode = "open" | "closed";

export interface LimitResult {
  limit: number;
  remaining: number;
  resetSeconds: number;
}

/**
 * Sliding-window limits shared across API instances through the key-value store. If the store is
 * down, public reads fall back to a per-process window (fail open) and writes are refused (fail closed).
 */
export class RateLimiter {
  private readonly local = new Map<string, number[]>();

  constructor(
    private readonly kv: Kv,
    private readonly now: () => Date,
    private readonly log?: Logger,
  ) {}

  async check(scope: string, key: string, limit: number, windowMs: number, mode: FailureMode): Promise<LimitResult> {
    const nowMs = this.now().getTime();
    const k = `rl:${scope}:${key}`;
    let count: number;
    let oldest: number;
    try {
      ({ count, oldestMs: oldest } = await this.kv.hit(k, windowMs, nowMs));
    } catch (e) {
      if (mode === "closed") {
        this.log?.error({ err: e, scope }, "rate limit store unavailable; refusing write");
        throw new ApiError(503, "SERVICE_UNAVAILABLE", "This action is temporarily unavailable. Try again shortly.");
      }
      const list = (this.local.get(k) ?? []).filter((x) => x > nowMs - windowMs);
      list.push(nowMs);
      this.local.set(k, list);
      if (this.local.size > 50_000) this.local.clear();
      count = list.length;
      oldest = list[0]!;
    }
    const resetSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    const result = { limit, remaining: Math.max(0, limit - count), resetSeconds };
    if (count > limit) {
      throw new ApiError(429, "RATE_LIMITED", "Too many requests. Slow down and try again.", { scope }, rateHeaders(result, true));
    }
    return result;
  }
}

export function rateHeaders(r: LimitResult, retry = false): Record<string, string> {
  const h: Record<string, string> = {
    "RateLimit-Limit": String(r.limit),
    "RateLimit-Remaining": String(r.remaining),
    "RateLimit-Reset": String(r.resetSeconds),
  };
  if (retry) h["Retry-After"] = String(r.resetSeconds);
  return h;
}
