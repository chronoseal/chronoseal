import { asc, count, gt, inArray, ne, sql, sum } from "drizzle-orm";
import { erc20Abi, type Address, type PublicClient } from "viem";
import type { Logger } from "pino";
import { callBookAbi, escrowAbi, getCall, getChannel, getSubscription } from "@chronoseal/chain";
import { auditLog, calls, channels, indexerCursor, subscriptions, type Database } from "@chronoseal/db";

export interface Mismatch {
  what: string;
  id?: string;
  field?: string;
  chain: string;
  db: string;
}

export interface ReconcileResult {
  block: string;
  checked: number;
  mismatches: Mismatch[];
}

interface Contracts {
  callBook: Address;
  escrow: Address;
}

/**
 * Compares the database with the chain at the block the indexer has reached: protocol totals
 * every run, and a rotating sample of channels, calls and subscriptions so every row is checked
 * over time. Differences are logged with an alert and recorded in the audit log; nothing is
 * changed, because the fix for a wrong projection is a rebuild from the event log.
 */
export class Reconciler {
  private offsets = { channel: 0n, call: 0n, sub: 0n };

  constructor(
    private readonly db: Database,
    private readonly client: PublicClient,
    private readonly contracts: Contracts,
    private readonly sample = 50,
    private readonly log?: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async run(): Promise<ReconcileResult | null> {
    const [cursor] = await this.db.select().from(indexerCursor);
    if (!cursor) return null;
    const blockNumber = cursor.lastBlock;
    const read = <T>(address: Address, abi: readonly unknown[], functionName: string, args: unknown[] = []) =>
      this.client.readContract({ address, abi, functionName, args, blockNumber } as never) as Promise<T>;
    const out: Mismatch[] = [];
    let checked = 0;
    const diff = (m: Omit<Mismatch, "chain" | "db"> & { chain: unknown; db: unknown }) => {
      checked++;
      const c = String(m.chain);
      const d = String(m.db);
      if (c !== d) out.push({ ...m, chain: c, db: d });
    };

    // Protocol totals.
    const { callBook, escrow } = this.contracts;
    const [channelCount, subscriptionCount, totalEscrowed, usdg] = await Promise.all([
      read<bigint>(callBook, callBookAbi, "channelCount"),
      read<bigint>(escrow, escrowAbi, "subscriptionCount"),
      read<bigint>(escrow, escrowAbi, "totalEscrowed"),
      read<Address>(escrow, escrowAbi, "usdg"),
    ]);
    const [[ch], [sb], [held]] = await Promise.all([
      this.db.select({ n: count() }).from(channels),
      this.db.select({ n: count() }).from(subscriptions),
      this.db.select({ v: sum(subscriptions.price) }).from(subscriptions).where(ne(subscriptions.state, "SETTLED")),
    ]);
    diff({ what: "channelCount", chain: channelCount, db: ch?.n ?? 0 });
    diff({ what: "subscriptionCount", chain: subscriptionCount, db: sb?.n ?? 0 });
    diff({ what: "totalEscrowed", chain: totalEscrowed, db: BigInt(held?.v ?? "0") });
    const balance = await read<bigint>(usdg, erc20Abi, "balanceOf", [escrow]);
    checked++;
    if (balance < totalEscrowed) out.push({ what: "escrowSolvency", chain: String(balance), db: `needs ${totalEscrowed}` });

    // Rotating samples.
    const chRows = await this.db.select().from(channels).where(gt(channels.channelId, this.offsets.channel)).orderBy(asc(channels.channelId)).limit(this.sample);
    for (const c of chRows) {
      const chain = await getChannelAt(this.client, callBook, c.channelId, blockNumber);
      if (!chain) {
        diff({ what: "channel", id: String(c.channelId), field: "exists", chain: false, db: true });
        continue;
      }
      const id = String(c.channelId);
      diff({ what: "channel", id, field: "callCount", chain: chain.callCount, db: c.callCount });
      diff({ what: "channel", id, field: "activeSubscribers", chain: chain.activeSubscribers, db: c.activeSubscribers });
      diff({ what: "channel", id, field: "price", chain: chain.pricePerPeriod, db: c.price });
      diff({ what: "channel", id, field: "accepting", chain: chain.acceptingSubscribers, db: c.accepting });
      diff({ what: "channel", id, field: "retired", chain: chain.retired, db: c.retired });
    }
    this.offsets.channel = chRows.length === this.sample ? chRows[chRows.length - 1]!.channelId : 0n;

    const callRows = await this.db
      .select({ callId: calls.callId, status: calls.status, score: calls.score })
      .from(calls)
      .where(gt(calls.callId, this.offsets.call))
      .orderBy(asc(calls.callId))
      .limit(this.sample);
    for (const k of callRows) {
      const chain = await getCallAt(this.client, callBook, k.callId, blockNumber);
      const id = String(k.callId);
      diff({ what: "call", id, field: "status", chain: chain?.status ?? "NONE", db: k.status });
      if (chain && chain.status !== "COMMITTED") diff({ what: "call", id, field: "score", chain: chain.score, db: k.score ?? 0n });
    }
    this.offsets.call = callRows.length === this.sample ? callRows[callRows.length - 1]!.callId : 0n;

    const subRows = await this.db
      .select({ subId: subscriptions.subId, state: subscriptions.state, price: subscriptions.price })
      .from(subscriptions)
      .where(gt(subscriptions.subId, this.offsets.sub))
      .orderBy(asc(subscriptions.subId))
      .limit(this.sample);
    for (const s of subRows) {
      const chain = await getSubscriptionAt(this.client, escrow, s.subId, blockNumber);
      const id = String(s.subId);
      diff({ what: "subscription", id, field: "state", chain: chain?.state ?? "NONE", db: s.state });
      diff({ what: "subscription", id, field: "price", chain: chain?.price ?? 0n, db: s.price });
    }
    this.offsets.sub = subRows.length === this.sample ? subRows[subRows.length - 1]!.subId : 0n;

    const result: ReconcileResult = { block: String(blockNumber), checked, mismatches: out };
    await this.db.insert(auditLog).values({
      actor: null,
      action: "reconcile",
      target: String(blockNumber),
      meta: { checked, mismatches: out.slice(0, 50), mismatchCount: out.length },
      at: this.now(),
    });
    if (out.length) this.log?.error({ block: String(blockNumber), mismatches: out.slice(0, 20), count: out.length, alert: "RECONCILE_MISMATCH" }, "database differs from the chain");
    return result;
  }
}

// The chain package's readers take the latest block; these pin the read to the indexed block.
async function getChannelAt(client: PublicClient, callBook: Address, id: bigint, blockNumber: bigint) {
  return getChannel(pinned(client, blockNumber), callBook, id);
}
async function getCallAt(client: PublicClient, callBook: Address, id: bigint, blockNumber: bigint) {
  return getCall(pinned(client, blockNumber), callBook, id);
}
async function getSubscriptionAt(client: PublicClient, escrow: Address, id: bigint, blockNumber: bigint) {
  return getSubscription(pinned(client, blockNumber), escrow, id);
}

/** A client whose readContract calls are all made at `blockNumber`. */
function pinned(client: PublicClient, blockNumber: bigint): PublicClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "readContract") return (args: object) => target.readContract({ ...args, blockNumber } as never);
      return Reflect.get(target, prop, receiver);
    },
  });
}

/** The latest reconciliation, for the health endpoint. */
export async function latestReconcile(db: Database) {
  const [row] = await db
    .select({ at: auditLog.at, target: auditLog.target, meta: auditLog.meta })
    .from(auditLog)
    .where(inArray(auditLog.action, ["reconcile"]))
    .orderBy(sql`${auditLog.id} desc`)
    .limit(1);
  return row ?? null;
}
