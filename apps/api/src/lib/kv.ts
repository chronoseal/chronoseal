import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";

/**
 * The small key-value surface the API needs: single-use nonces, short caches, sliding-window
 * counters and pub/sub. Backed by Redis in production and by memory in tests and local runs.
 */
export interface Kv {
  set(key: string, value: string, ttlMs: number): Promise<void>;
  get(key: string): Promise<string | null>;
  /** Returns and deletes in one step, so a value can be used once only. */
  getDel(key: string): Promise<string | null>;
  del(key: string): Promise<void>;
  /** Records a hit in a sliding window and returns the hits now inside it, this one included. */
  hit(key: string, windowMs: number, nowMs: number): Promise<{ count: number; oldestMs: number }>;
  publish(channel: string, message: string): Promise<void>;
  /** Returns an unsubscribe function. */
  subscribe(channel: string, onMessage: (message: string) => void): Promise<() => Promise<void>>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export class MemoryKv implements Kv {
  private readonly values = new Map<string, { v: string; exp: number }>();
  private readonly windows = new Map<string, number[]>();
  private readonly subs = new Map<string, Set<(m: string) => void>>();
  /** Lets tests simulate an outage. */
  down = false;

  constructor(private readonly clock: () => number = Date.now) {}

  private check() {
    if (this.down) throw new Error("kv unavailable");
  }

  async set(key: string, value: string, ttlMs: number) {
    this.check();
    this.values.set(key, { v: value, exp: this.clock() + ttlMs });
  }
  async get(key: string) {
    this.check();
    const e = this.values.get(key);
    if (!e) return null;
    if (e.exp <= this.clock()) {
      this.values.delete(key);
      return null;
    }
    return e.v;
  }
  async getDel(key: string) {
    const v = await this.get(key);
    this.values.delete(key);
    return v;
  }
  async del(key: string) {
    this.check();
    this.values.delete(key);
  }
  async hit(key: string, windowMs: number, nowMs: number) {
    this.check();
    const list = (this.windows.get(key) ?? []).filter((t) => t > nowMs - windowMs);
    list.push(nowMs);
    this.windows.set(key, list);
    return { count: list.length, oldestMs: list[0]! };
  }
  async publish(channel: string, message: string) {
    this.check();
    for (const fn of this.subs.get(channel) ?? []) fn(message);
  }
  async subscribe(channel: string, onMessage: (m: string) => void) {
    this.check();
    const set = this.subs.get(channel) ?? new Set();
    set.add(onMessage);
    this.subs.set(channel, set);
    return async () => {
      set.delete(onMessage);
    };
  }
  async ping() {
    return !this.down;
  }
  async close() {}
}

export class RedisKv implements Kv {
  private readonly redis: Redis;
  private sub: Redis | undefined;
  private readonly handlers = new Map<string, Set<(m: string) => void>>();

  constructor(url: string) {
    // Commands wait briefly for a (re)connect, then fail fast so limits can fail open or closed.
    this.redis = new Redis(url, { maxRetriesPerRequest: 1, commandTimeout: 1000, connectTimeout: 5000 });
    this.redis.on("error", () => undefined);
  }

  async set(key: string, value: string, ttlMs: number) {
    await this.redis.set(key, value, "PX", ttlMs);
  }
  async get(key: string) {
    return this.redis.get(key);
  }
  async getDel(key: string) {
    return this.redis.getdel(key);
  }
  async del(key: string) {
    await this.redis.del(key);
  }
  async hit(key: string, windowMs: number, nowMs: number) {
    const r = await this.redis
      .multi()
      .zremrangebyscore(key, 0, nowMs - windowMs)
      .zadd(key, nowMs, `${nowMs}:${randomUUID()}`)
      .zcard(key)
      .zrange(key, 0, 0, "WITHSCORES")
      .pexpire(key, windowMs)
      .exec();
    if (!r) throw new Error("rate limit transaction aborted");
    const count = Number(r[2]![1]);
    const oldest = r[3]![1] as string[];
    return { count, oldestMs: Number(oldest[1] ?? nowMs) };
  }
  async publish(channel: string, message: string) {
    await this.redis.publish(channel, message);
  }
  async subscribe(channel: string, onMessage: (m: string) => void) {
    if (!this.sub) {
      this.sub = this.redis.duplicate({ commandTimeout: undefined });
      this.sub.on("error", () => undefined);
      this.sub.on("message", (ch: string, msg: string) => {
        for (const fn of this.handlers.get(ch) ?? []) fn(msg);
      });
    }
    const set = this.handlers.get(channel) ?? new Set();
    const first = set.size === 0;
    set.add(onMessage);
    this.handlers.set(channel, set);
    if (first) await this.sub.subscribe(channel);
    return async () => {
      set.delete(onMessage);
      if (set.size === 0) {
        this.handlers.delete(channel);
        await this.sub?.unsubscribe(channel).catch(() => undefined);
      }
    };
  }
  async ping() {
    try {
      return (await this.redis.ping()) === "PONG";
    } catch {
      return false;
    }
  }
  async close() {
    this.sub?.disconnect();
    this.redis.disconnect();
  }
}
