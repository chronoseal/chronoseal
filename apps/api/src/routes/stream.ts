import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { chainEvents, subscriptions } from "@chronoseal/db";
import { requireSession } from "../app.js";
import type { ApiDeps } from "../lib/context.js";
import { ApiError } from "../lib/errors.js";

export interface StreamEvent {
  type: string;
  id: string;
  data: Record<string, unknown>;
  /** Addresses and channel the event concerns, for filtering on private streams. */
  scope: { channelId?: string; buyer?: string; seller?: string };
}

const PUBLIC_TYPES: Record<string, string> = {
  CallCommitted: "call.committed",
  CallResolved: "call.resolved",
  CallExpired: "call.resolved",
  Subscribed: "subscription.created",
  Settled: "subscription.settled",
  ChannelCreated: "channel.created",
};

const STATUS = ["NONE", "COMMITTED", "RESOLVED", "VOID", "UNREVEALED"];
/** Open streams per client. Generous, because proxies and tunnels can hold a closed tab's stream for a minute or two. */
export const MAX_STREAMS_PER_IP = 20;

/** Maps an archived chain event to its public stream event. */
export function toStreamEvent(e: { eventName: string; args: Record<string, unknown>; txHash: string; logIndex: number; blockNumber: bigint; blockTime: Date; finality: string }): StreamEvent | undefined {
  const type = PUBLIC_TYPES[e.eventName];
  if (!type) return undefined;
  const a = e.args;
  const str = (v: unknown) => (v === undefined || v === null ? undefined : String(v));
  const base = { txHash: e.txHash, blockNumber: e.blockNumber.toString(), at: e.blockTime.toISOString(), finality: e.finality };
  let data: Record<string, unknown>;
  switch (e.eventName) {
    case "CallCommitted":
      data = { callId: str(a.callId), channelId: str(a.channelId), seq: str(a.seq), seller: str(a.seller), commitment: str(a.commitment) };
      break;
    case "CallResolved":
    case "CallExpired":
      data = { callId: str(a.callId), channelId: str(a.channelId), status: STATUS[Number(a.status)] ?? "RESOLVED", score: str(a.score) };
      break;
    case "Subscribed":
      data = { subId: str(a.subId), channelId: str(a.channelId), buyer: str(a.buyer), startTime: str(a.startTime), endTime: str(a.endTime) };
      break;
    case "Settled":
      data = { subId: str(a.subId), channelId: str(a.channelId), buyer: str(a.buyer), seller: str(a.seller), qWad: str(a.qWad) };
      break;
    default:
      data = { channelId: str(a.channelId), seller: str(a.seller) };
  }
  return {
    type,
    id: `${e.blockNumber}-${e.logIndex}`,
    data: { ...data, ...base },
    scope: { channelId: str(a.channelId), buyer: str(a.buyer)?.toLowerCase(), seller: str(a.seller)?.toLowerCase() },
  };
}

type Listener = (e: StreamEvent) => void;

/**
 * Polls the event archive while anyone is listening and fans events out to stream clients.
 * Each API instance polls on its own; the archive is the single source.
 */
export class StreamHub {
  private readonly listeners = new Set<Listener>();
  private timer: NodeJS.Timeout | undefined;
  private cursor: { block: bigint; log: number } | undefined;
  private polling = false;
  readonly perIp = new Map<string, number>();

  constructor(
    private readonly deps: ApiDeps,
    private readonly now: () => Date,
  ) {}

  async add(fn: Listener): Promise<() => void> {
    if (this.cursor === undefined) await this.initCursor();
    this.listeners.add(fn);
    if (!this.timer) this.timer = setInterval(() => void this.poll(), this.deps.streamPollMs ?? 1000);
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    };
  }

  private async initCursor() {
    const [last] = await this.deps.db
      .select({ block: chainEvents.blockNumber, log: chainEvents.logIndex })
      .from(chainEvents)
      .orderBy(sql`${chainEvents.blockNumber} desc, ${chainEvents.logIndex} desc`)
      .limit(1);
    this.cursor = last ? { block: last.block, log: last.log } : { block: -1n, log: -1 };
  }

  async poll(): Promise<number> {
    if (this.polling || !this.cursor) return 0;
    this.polling = true;
    try {
      const c = this.cursor;
      const rows = await this.deps.db
        .select()
        .from(chainEvents)
        .where(sql`(${chainEvents.blockNumber}, ${chainEvents.logIndex}) > (${c.block}, ${c.log})`)
        .orderBy(asc(chainEvents.blockNumber), asc(chainEvents.logIndex))
        .limit(500);
      for (const r of rows) {
        this.cursor = { block: r.blockNumber, log: r.logIndex };
        const ev = toStreamEvent({ ...r, args: r.args as Record<string, unknown> });
        if (ev) for (const l of this.listeners) l(ev);
      }
      return rows.length;
    } catch (e) {
      this.deps.log?.warn({ err: e }, "stream poll failed");
      return 0;
    } finally {
      this.polling = false;
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.listeners.clear();
  }
}

/** Opens a server-sent event stream and returns a writer, or throws when the IP has too many open. */
function openStream(req: FastifyRequest, reply: FastifyReply, hub: StreamHub, heartbeatMs: number) {
  const open = hub.perIp.get(req.ipHash) ?? 0;
  if (open >= MAX_STREAMS_PER_IP) throw new ApiError(429, "RATE_LIMITED", `At most ${MAX_STREAMS_PER_IP} open streams per client.`, { scope: "stream" });
  hub.perIp.set(req.ipHash, open + 1);
  reply.hijack();
  const headers: Record<string, string | string[] | number> = {};
  for (const [k, v] of Object.entries(reply.getHeaders())) if (v !== undefined) headers[k] = v as string | string[] | number;
  reply.raw.writeHead(200, {
    ...headers,
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  reply.raw.write(": connected\n\n");
  const cleanups: (() => void | Promise<void>)[] = [];
  const hb = setInterval(() => reply.raw.write(": heartbeat\n\n"), heartbeatMs);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(hb);
    const n = (hub.perIp.get(req.ipHash) ?? 1) - 1;
    if (n <= 0) hub.perIp.delete(req.ipHash);
    else hub.perIp.set(req.ipHash, n);
    for (const c of cleanups) void c();
  };
  req.raw.on("close", close);
  return {
    send(type: string, id: string, data: unknown) {
      if (!closed) reply.raw.write(`event: ${type}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    onClose(fn: () => void | Promise<void>) {
      cleanups.push(fn);
    },
  };
}

export const streamRoutes: FastifyPluginAsyncZod = async (app) => {
  const heartbeatMs = app.deps.heartbeatMs ?? 15_000;

  app.get(
    "/v1/stream/public",
    { schema: { tags: ["public"], summary: "Server-sent events: call.committed, call.resolved, subscription.created, subscription.settled, channel.created" } },
    async (req, reply) => {
      const s = openStream(req, reply, app.hub, heartbeatMs);
      const off = await app.hub.add((e) => s.send(e.type, e.id, e.data));
      s.onClose(off);
    },
  );

  app.get(
    "/v1/me/stream",
    { schema: { tags: ["me"], summary: "Server-sent events for you: delivery.created, call.resolved for your channels and subscriptions, subscription.settled" } },
    async (req, reply) => {
      const session = requireSession(req);
      const me = session.address;
      const { db, kv } = app.deps;
      let watched = new Set<string>();
      const refresh = async () => {
        const subs = await db
          .select({ id: subscriptions.channelId })
          .from(subscriptions)
          .where(and(eq(subscriptions.buyer, me), inArray(subscriptions.state, ["ACTIVE", "CLOSED", "ACCUMULATING"])));
        const owned = await db.execute(sql`select channel_id::text as id from channels where seller = ${me}`);
        const ownedRows = (Array.isArray(owned) ? owned : (owned as { rows: unknown[] }).rows) as { id: string }[];
        watched = new Set([...subs.map((x) => x.id.toString()), ...ownedRows.map((r) => r.id)]);
      };
      await refresh();
      const s = openStream(req, reply, app.hub, heartbeatMs);
      const timer = setInterval(() => void refresh().catch(() => undefined), 60_000);
      s.onClose(() => clearInterval(timer));
      const off = await app.hub.add((e) => {
        if (e.type === "call.resolved" && e.scope.channelId && watched.has(e.scope.channelId)) s.send(e.type, e.id, e.data);
        else if ((e.type === "subscription.settled" || e.type === "subscription.created") && (e.scope.buyer === me || e.scope.seller === me || (e.scope.channelId && watched.has(e.scope.channelId)))) s.send(e.type, e.id, e.data);
      });
      s.onClose(off);
      try {
        const unsub = await kv.subscribe(`deliveries:${me}`, (msg) => {
          try {
            const m = JSON.parse(msg) as { type: string; data: { callId: string; subId: string } };
            s.send(m.type, `${m.data.callId}-${m.data.subId}`, m.data);
          } catch {
            // ignore malformed messages
          }
        });
        s.onClose(unsub);
      } catch (e) {
        req.log.warn({ err: e }, "delivery subscription unavailable; stream carries chain events only");
      }
    },
  );
};
