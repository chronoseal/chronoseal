import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { request, type IncomingMessage } from "node:http";
import { chainEvents } from "@chronoseal/db";
import { hex, makeApi, seed, signIn, wallet, type Seed, type TestApi } from "./helpers.js";
import { MAX_STREAMS_PER_IP, toStreamEvent } from "../src/routes/stream.js";

let t: TestApi;
let s: Seed;
let base: string;
const buyer = wallet();

beforeAll(async () => {
  t = await makeApi({ streamPollMs: 20, heartbeatMs: 40 });
  s = await seed(t.db, { seller: wallet().address, buyer: buyer.address, other: wallet().address });
  base = await t.app.listen({ port: 0, host: "127.0.0.1" });
});
afterAll(async () => t?.close());

/** Opens an event stream and collects frames until `until` returns true or the timeout passes. */
function collect(path: string, headers: Record<string, string>, until: (text: string) => boolean, act?: () => Promise<void>): Promise<{ status: number; text: string; res: IncomingMessage }> {
  return new Promise((resolve, reject) => {
    const req = request(`${base}${path}`, { headers }, (res) => {
      let text = "";
      const done = () => {
        clearTimeout(timer);
        req.destroy();
        resolve({ status: res.statusCode ?? 0, text, res });
      };
      const timer = setTimeout(done, 3000);
      res.on("data", (c: Buffer) => {
        text += c.toString();
        if (until(text)) done();
      });
      res.on("end", done);
      if (res.statusCode === 200) void act?.();
    });
    req.on("error", reject);
    req.end();
  });
}

describe("server-sent events", () => {
  it("maps archived events to public stream events", () => {
    const e = toStreamEvent({ eventName: "CallResolved", args: { callId: "5", channelId: "1", status: 2, score: "16000000" }, txHash: "0xab", logIndex: 3, blockNumber: 10n, blockTime: new Date(0), finality: "soft" });
    expect(e).toMatchObject({ type: "call.resolved", id: "10-3", data: { callId: "5", status: "RESOLVED", finality: "soft" } });
    expect(toStreamEvent({ eventName: "ParamSet", args: {}, txHash: "0x", logIndex: 0, blockNumber: 1n, blockTime: new Date(0), finality: "final" })).toBeUndefined();
  });

  it("streams new chain events to public listeners with heartbeats", async () => {
    const r = await collect(
      "/v1/stream/public",
      {},
      (x) => x.includes("event: call.committed") && x.includes(": heartbeat"),
      async () => {
        await new Promise((ok) => setTimeout(ok, 50));
        await t.db.insert(chainEvents).values({
          txHash: hex(42),
          logIndex: 0,
          blockNumber: 995n,
          blockHash: hex(43),
          blockTime: new Date("2026-11-20T12:00:00Z"),
          contract: "callBook",
          eventName: "CallCommitted",
          args: { callId: "500", channelId: "1", seq: "40", seller: s.seller, commitment: hex(44) },
          finality: "soft",
        });
      },
    );
    expect(r.status).toBe(200);
    expect(r.res.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(r.text).toContain('"callId":"500"');
    expect(r.text).toContain("id: 995-0");
  });

  it("sends deliveries and your channels' resolutions on the private stream", async () => {
    const h = await signIn(t, buyer);
    const r = await collect(
      "/v1/me/stream",
      h,
      (x) => x.includes("event: delivery.created") && x.includes("event: call.resolved"),
      async () => {
        await new Promise((ok) => setTimeout(ok, 50));
        await t.kv.publish(`deliveries:${s.buyer}`, JSON.stringify({ type: "delivery.created", data: { callId: "101", subId: "7", ciphertext: "AAAA" } }));
        await t.db.insert(chainEvents).values([
          { txHash: hex(50), logIndex: 0, blockNumber: 996n, blockHash: hex(51), blockTime: new Date(), contract: "callBook", eventName: "CallResolved", args: { callId: "130", channelId: "2", status: 2 }, finality: "soft" },
          { txHash: hex(52), logIndex: 0, blockNumber: 997n, blockHash: hex(53), blockTime: new Date(), contract: "callBook", eventName: "CallResolved", args: { callId: "131", channelId: "1", status: 2 }, finality: "soft" },
        ]);
      },
    );
    expect(r.status).toBe(200);
    expect(r.text).toContain('"callId":"101"');
    expect(r.text).toContain('"callId":"131"');
    expect(r.text).not.toContain('"callId":"130"');
  });

  it("refuses one stream more than the limit from one client", async () => {
    const open: { destroy(): void }[] = [];
    for (let i = 0; i < MAX_STREAMS_PER_IP; i++) {
      await new Promise<void>((ok) => {
        const req = request(`${base}/v1/stream/public`, (res) => {
          expect(res.statusCode).toBe(200);
          ok();
        });
        req.end();
        open.push(req);
      });
    }
    const r = await collect("/v1/stream/public", {}, () => true);
    expect(r.status).toBe(429);
    for (const o of open) o.destroy();
  });
});
