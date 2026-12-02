import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { RedisKv } from "../src/lib/kv.js";

// Runs against a real Redis when REDIS_URL is set (CI starts one).
describe.skipIf(!process.env.REDIS_URL)("Redis store", () => {
  let kv: RedisKv;
  const p = `test:${randomUUID()}:`;
  beforeAll(() => {
    kv = new RedisKv(process.env.REDIS_URL!);
  });
  afterAll(async () => kv?.close());

  it("stores with expiry and hands out values once", async () => {
    await kv.set(`${p}a`, "1", 60_000);
    expect(await kv.get(`${p}a`)).toBe("1");
    expect(await kv.getDel(`${p}a`)).toBe("1");
    expect(await kv.getDel(`${p}a`)).toBeNull();
    await kv.set(`${p}b`, "2", 20);
    await new Promise((r) => setTimeout(r, 60));
    expect(await kv.get(`${p}b`)).toBeNull();
    expect(await kv.ping()).toBe(true);
  });

  it("counts hits in a sliding window", async () => {
    const t = 1_000_000;
    expect((await kv.hit(`${p}rl`, 1000, t)).count).toBe(1);
    expect((await kv.hit(`${p}rl`, 1000, t + 10)).count).toBe(2);
    const r = await kv.hit(`${p}rl`, 1000, t + 1005);
    expect(r).toEqual({ count: 2, oldestMs: t + 10 });
  });

  it("delivers published messages to subscribers until they leave", async () => {
    const got: string[] = [];
    const off = await kv.subscribe(`${p}ch`, (m) => got.push(m));
    await kv.publish(`${p}ch`, "hello");
    await new Promise((r) => setTimeout(r, 100));
    await off();
    await kv.publish(`${p}ch`, "after");
    await new Promise((r) => setTimeout(r, 100));
    expect(got).toEqual(["hello"]);
  });
});

describe.skipIf(!process.env.REDIS_URL)("Redis outage", () => {
  it("fails within about a second instead of hanging", async () => {
    const kv = new RedisKv("redis://127.0.0.1:1");
    const started = Date.now();
    await expect(kv.hit("x", 1000, Date.now())).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await kv.ping()).toBe(false);
    await kv.close();
  });
});
