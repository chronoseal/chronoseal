import { erc20Abi, parseEventLogs, type Hex } from "viem";
import { escrowAbi, findEndSeq, getCall, getChannel, getSubscription, prepareAccumulate, prepareClosePeriod, prepareFinalize, prepareSubscribe } from "@chronoseal/chain";
import { computeCommitment, decodePlaintext, parseUnitsStrict, type Amount } from "@chronoseal/core";
import { readEvents } from "./api.js";
import type { Chronoseal } from "./client.js";
import { ChronosealError, invalid } from "./errors.js";
import { deliveryPublicKey, openSealed } from "./keys.js";

export type SubState = "ACTIVE" | "CLOSED" | "ACCUMULATING" | "SETTLED";

export interface DecryptedCall {
  callId: bigint;
  channelId: bigint;
  subId: bigint;
  symbol: string;
  assetId: Hex;
  probUp: number;
  committedAt: Date;
  opensAt: Date;
  commitment: Hex;
  /** keccak of the decrypted plaintext equals the commitment stored onchain. */
  verified: boolean;
  receivedAt: Date;
}

export interface Subscription {
  subId: string;
  channelId: string;
  state: SubState;
  price: Amount;
  startTime: string;
  endTime: string;
  callsInWindow: number;
  callsResolved: number;
  deliveriesReceived: number;
  projected: { n: number; q: number; sellerAmount: Amount; refundAmount: Amount };
  settlement: null | { q: number; sellerAmount: Amount; refundAmount: Amount; settleTx: string };
}

interface DeliveryRow {
  callId: string;
  subId: string;
  channelId: string;
  ciphertext: string | null;
  receivedAt: string;
  commitment: Hex;
  committedAt: string;
}

export class BuyerApi {
  private readonly horizons = new Map<bigint, number>();
  private symbols: Map<string, string> | undefined;

  constructor(private readonly cs: Chronoseal) {}

  private contracts() {
    return { callBook: this.cs.deployment.callBook, escrow: this.cs.deployment.escrow };
  }

  /** Approves the exact price if needed, then subscribes with the delivery secret's public key. */
  async subscribe(p: { channelId: bigint; maxPriceUsdg?: string }): Promise<{ subId: bigint; txHash: Hex; price: bigint; deliveryKey: Hex }> {
    const account = this.cs.requireAccount();
    const deliveryKey = await deliveryPublicKey(this.cs.requireDeliverySecret());
    const ch = await getChannel(this.cs.publicClient, this.cs.deployment.callBook, p.channelId);
    if (!ch) throw new ChronosealError("NOT_FOUND", `Channel ${p.channelId} does not exist.`);
    const price = ch.pricePerPeriod;
    const maxPrice = p.maxPriceUsdg === undefined ? price : parseUnitsStrict(p.maxPriceUsdg, this.cs.usdgDecimals);
    if (price > maxPrice) throw invalid(`Channel ${p.channelId} now costs more than your maximum price.`, { price: price.toString(), maxPrice: maxPrice.toString() });
    const balance = await this.cs.usdgBalance(account.address);
    if (balance < price) throw new ChronosealError("INSUFFICIENT_USDG", "The wallet does not hold enough USDG for this subscription.", { balance: balance.toString(), price: price.toString() });
    const allowance = await this.cs.publicClient.readContract({ address: this.cs.deployment.usdg, abi: erc20Abi, functionName: "allowance", args: [account.address, this.cs.deployment.escrow] });
    if (allowance < price) {
      await this.cs.send(async () => {
        const { request } = await this.cs.publicClient.simulateContract({ account, address: this.cs.deployment.usdg, abi: erc20Abi, functionName: "approve", args: [this.cs.deployment.escrow, price] });
        return request as never;
      });
    }
    const { hash, receipt } = await this.cs.send(() => prepareSubscribe(this.cs.publicClient, account, this.contracts(), { channelId: p.channelId, deliveryKey, maxPrice }));
    const [ev] = parseEventLogs({ abi: escrowAbi, eventName: "Subscribed", logs: receipt.logs });
    if (!ev) throw new ChronosealError("CONTRACT_REVERT", "Subscribed was not emitted.");
    return { subId: ev.args.subId, txHash: hash, price, deliveryKey };
  }

  private async symbolOf(assetId: Hex): Promise<string> {
    if (!this.symbols) {
      const r = await this.cs.api.get<{ data: { assetId: string; symbol: string | null }[] }>("/assets");
      this.symbols = new Map(r.data.map((a) => [a.assetId.toLowerCase(), a.symbol ?? a.assetId]));
    }
    return this.symbols.get(assetId.toLowerCase()) ?? assetId;
  }

  private async horizonOf(channelId: bigint): Promise<number> {
    let h = this.horizons.get(channelId);
    if (h === undefined) {
      const ch = await getChannel(this.cs.publicClient, this.cs.deployment.callBook, channelId);
      h = ch?.horizon ?? 0;
      this.horizons.set(channelId, h);
    }
    return h;
  }

  /** Opens a delivery and checks it against the commitment onchain (not the API's copy). */
  async open(row: DeliveryRow): Promise<DecryptedCall> {
    if (!row.ciphertext) throw new ChronosealError("DECRYPT_FAILED", "This delivery has expired from the relay.");
    const text = await openSealed(this.cs.requireDeliverySecret(), row.ciphertext);
    const pt = decodePlaintext(text);
    const callId = BigInt(row.callId);
    if (pt.channelId !== BigInt(row.channelId)) throw new ChronosealError("COMMITMENT_MISMATCH", "The delivery is for a different channel than the call.");
    const onchain = await getCall(this.cs.publicClient, this.cs.deployment.callBook, callId);
    const commitment = computeCommitment({ chainId: this.cs.config.chainId, callBook: this.cs.deployment.callBook, channelId: pt.channelId, assetId: pt.assetId, probUpBps: pt.probUpBps, salt: pt.salt });
    const verified = !!onchain && onchain.commitment.toLowerCase() === commitment.toLowerCase();
    const committedAt = onchain ? new Date(onchain.committedAt * 1000) : new Date(row.committedAt);
    return {
      callId,
      channelId: pt.channelId,
      subId: BigInt(row.subId),
      symbol: await this.symbolOf(pt.assetId),
      assetId: pt.assetId,
      probUp: pt.probUpBps / 10_000,
      committedAt,
      opensAt: new Date(committedAt.getTime() + (await this.horizonOf(pt.channelId)) * 1000),
      commitment: onchain?.commitment ?? row.commitment,
      verified,
      receivedAt: new Date(row.receivedAt),
    };
  }

  /** Every delivery to you (optionally one subscription, optionally since a time), opened and verified. */
  async calls(p: { subId?: bigint; since?: Date; onError?: (e: ChronosealError, row: DeliveryRow) => void } = {}): Promise<DecryptedCall[]> {
    const out: DecryptedCall[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.cs.api.request<{ data: DeliveryRow[]; nextCursor: string | null }>("GET", "/me/deliveries", {
        auth: true,
        query: { subId: p.subId?.toString(), since: p.since?.toISOString(), limit: 100, cursor },
      });
      for (const row of page.data) {
        try {
          out.push(await this.open(row));
        } catch (e) {
          const err = e instanceof ChronosealError ? e : new ChronosealError("DECRYPT_FAILED", String(e));
          p.onError?.(err, row);
        }
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return out;
  }

  /**
   * Live deliveries over server-sent events, reconnecting with backoff. After every reconnect it
   * catches up from the last delivery it saw, so nothing is missed. Returns a stop function.
   */
  stream(onCall: (c: DecryptedCall) => void, opts: { subId?: bigint; onError?: (e: unknown) => void } = {}): () => void {
    const controller = new AbortController();
    let since = new Date();
    const seen = new Set<string>();
    const emit = (c: DecryptedCall) => {
      const k = `${c.callId}:${c.subId}`;
      if (seen.has(k)) return;
      seen.add(k);
      if (c.receivedAt > since) since = c.receivedAt;
      onCall(c);
    };
    void (async () => {
      let backoff = 1000;
      let first = true;
      while (!controller.signal.aborted) {
        try {
          const res = await this.cs.api.stream("/me/stream", controller.signal);
          if (!first) for (const c of await this.calls({ subId: opts.subId, since: new Date(since.getTime() - 1) })) emit(c);
          first = false;
          backoff = 1000;
          for await (const ev of readEvents(res)) {
            if (ev.event !== "delivery.created") continue;
            const d = JSON.parse(ev.data) as DeliveryRow & { receivedAt?: string };
            if (opts.subId !== undefined && BigInt(d.subId) !== opts.subId) continue;
            try {
              emit(await this.open({ ...d, receivedAt: d.receivedAt ?? new Date().toISOString(), commitment: d.commitment ?? "0x" }));
            } catch (e) {
              opts.onError?.(e);
            }
          }
        } catch (e) {
          if (controller.signal.aborted) return;
          opts.onError?.(e);
        }
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30_000);
      }
    })();
    return () => controller.abort();
  }

  /**
   * Settles a subscription: closes the period if it has ended, accumulates scores in batches as calls
   * become final, then finalizes. Anyone may call this. Returns the last transaction hash.
   */
  async settle(subId: bigint, opts: { batch?: number } = {}): Promise<Hex> {
    const account = this.cs.requireAccount();
    let last: Hex | undefined;
    for (let i = 0; i < 200; i++) {
      const sub = await getSubscription(this.cs.publicClient, this.cs.deployment.escrow, subId);
      if (!sub) throw new ChronosealError("NOT_FOUND", `Subscription ${subId} does not exist.`);
      if (sub.state === "SETTLED") {
        if (!last) throw invalid(`Subscription ${subId} is already settled.`);
        return last;
      }
      if (sub.state === "ACTIVE") {
        last = (await this.cs.send(() => prepareClosePeriod(this.cs.publicClient, account, this.contracts(), subId))).hash;
        continue;
      }
      if (sub.state === "ACCUMULATING" && sub.cursor === sub.endSeq) {
        last = (await this.cs.send(() => prepareFinalize(this.cs.publicClient, account, this.contracts(), subId))).hash;
        continue;
      }
      let endSeq = sub.endSeq;
      if (sub.state !== "ACCUMULATING") {
        const ch = await getChannel(this.cs.publicClient, this.cs.deployment.callBook, sub.channelId);
        endSeq = await findEndSeq(this.cs.publicClient, this.cs.deployment.callBook, sub.channelId, sub.startSeq, ch!.callCount, sub.endTime);
      }
      last = (await this.cs.send(() => prepareAccumulate(this.cs.publicClient, account, this.contracts(), subId, endSeq, opts.batch ?? 200))).hash;
    }
    throw new ChronosealError("CONTRACT_REVERT", `Subscription ${subId} did not settle within 200 transactions.`);
  }

  async subscriptions(state?: SubState): Promise<Subscription[]> {
    const out: Subscription[] = [];
    let cursor: string | undefined;
    do {
      const r = await this.cs.api.request<{ data: Subscription[]; nextCursor: string | null }>("GET", "/me/subscriptions", { auth: true, query: { state, limit: 100, cursor } });
      out.push(...r.data);
      cursor = r.nextCursor ?? undefined;
    } while (cursor);
    return out;
  }
}
