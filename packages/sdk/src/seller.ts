import { parseEventLogs, type Address, type Hex } from "viem";
import { callBookAbi, configAbi, FeedReader, getCall, getChannel, getChannelAssets, prepareCommitCall, prepareResolve, type PreparedRequest } from "@chronoseal/chain";
import {
  DEFAULT_CALLS_PER_DAY,
  HORIZONS,
  PERIODS,
  TLOCK_CIPHERTEXT_MAX_BYTES,
  computeCommitment,
  decodePlaintext,
  encodePlaintext,
  fullPaySkillFromBrier,
  parseUnitsStrict,
  randomSalt,
  type Horizon,
} from "@chronoseal/core";
import type { Chronoseal } from "./client.js";
import { ChronosealError, invalid } from "./errors.js";
import { sealForSubscriber } from "./keys.js";
import { lockRoundFor, lockToRound, roundTime } from "./tlock.js";

export const HORIZON_SECONDS = { "1h": 3600, "4h": 14400, "24h": 86400, "7d": 604800 } as const;
export const PERIOD_SECONDS = { "7d": 604800, "30d": 2592000 } as const;
export type HorizonLabel = keyof typeof HORIZON_SECONDS;
export type PeriodLabel = keyof typeof PERIOD_SECONDS;

export interface CreateChannelParams {
  name: string;
  description?: string;
  methodology?: string;
  symbols: string[];
  horizon: HorizonLabel;
  period: PeriodLabel;
  priceUsdg: string;
  /** Brier score at which the seller is paid in full (lower is harder), e.g. 0.23. */
  fullPayBrier: number;
  maxCallsPerDay?: number;
  maxSubscribers?: number;
}

export interface DeliveryReport {
  callId: bigint;
  subscribers: number;
  stored: number;
  alreadyDelivered: number;
  failed: { subId: string; status: string }[];
  complete: boolean;
}

export interface CommitResult {
  callId: bigint;
  channelId: bigint;
  seq: bigint;
  txHash: Hex;
  commitment: Hex;
  committedAt: Date;
  opensAt: Date;
  tlockRound: number;
  delivery: DeliveryReport;
}

export interface DeliveryStatus {
  subId: string;
  buyer: string;
  deliveryKey: Hex;
  state: string;
  startTime: string;
  endTime: string;
  expected: number;
  delivered: number;
  lastDeliveryAt: string | null;
  missingCallIds: string[];
}

interface DeliveryResult {
  callId: string;
  subId: string;
  status: string;
  retryAfterMs?: number;
}

export class SellerApi {
  constructor(private readonly cs: Chronoseal) {}

  private contracts() {
    return { callBook: this.cs.deployment.callBook, escrow: this.cs.deployment.escrow };
  }

  private async ownChannel(channelId: bigint) {
    const account = this.cs.requireAccount();
    const ch = await getChannel(this.cs.publicClient, this.cs.deployment.callBook, channelId);
    if (!ch) throw new ChronosealError("NOT_FOUND", `Channel ${channelId} does not exist.`);
    if (ch.seller.toLowerCase() !== account.address.toLowerCase()) throw invalid(`Channel ${channelId} belongs to another seller.`);
    return ch;
  }

  private write(functionName: string, args: readonly unknown[]): () => Promise<PreparedRequest> {
    return async () => {
      const { request } = await this.cs.publicClient.simulateContract({
        account: this.cs.requireAccount(),
        address: this.cs.deployment.callBook,
        abi: callBookAbi,
        functionName: functionName as "setPrice",
        args: args as never,
      });
      return request as unknown as PreparedRequest;
    };
  }

  async createChannel(p: CreateChannelParams): Promise<{ channelId: bigint; txHash: Hex; metadataUri: string }> {
    this.cs.requireAccount();
    const horizon = HORIZON_SECONDS[p.horizon];
    const period = PERIOD_SECONDS[p.period];
    if (!horizon || !(HORIZONS as readonly number[]).includes(horizon)) throw invalid("horizon must be 1h, 4h, 24h or 7d.");
    if (!period || !(PERIODS as readonly number[]).includes(period)) throw invalid("period must be 7d or 30d.");
    if (!p.symbols.length) throw invalid("Give at least one symbol.");
    const assets = [];
    for (const symbol of [...new Set(p.symbols)]) {
      const a = await this.cs.asset(symbol);
      if (!a.enabled) throw invalid(`${symbol} is not enabled for new calls.`);
      assets.push(a.assetId);
    }
    const price = parseUnitsStrict(p.priceUsdg, this.cs.usdgDecimals);
    const fullPaySkill = fullPaySkillFromBrier(p.fullPayBrier);
    const doc: Record<string, string> = { schema: "chronoseal.channel.v1", name: p.name, description: p.description ?? "" };
    if (p.methodology) doc.methodology = p.methodology;
    const meta = await this.cs.api.post<{ uri: string; keccak256: Hex }>("/metadata", doc);
    const { hash, receipt } = await this.cs.send(
      this.write("createChannel", [
        [...assets].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)),
        horizon,
        period,
        p.maxCallsPerDay ?? DEFAULT_CALLS_PER_DAY[horizon as Horizon],
        p.maxSubscribers ?? 100,
        price,
        fullPaySkill,
        meta.uri,
        meta.keccak256,
      ]),
    );
    const [ev] = parseEventLogs({ abi: callBookAbi, eventName: "ChannelCreated", logs: receipt.logs });
    if (!ev) throw new ChronosealError("CONTRACT_REVERT", "ChannelCreated was not emitted.");
    return { channelId: ev.args.channelId, txHash: hash, metadataUri: meta.uri };
  }

  /**
   * Commits one call: builds the plaintext with a random salt, computes the commitment, time-locks the
   * plaintext to just after the horizon, journals it locally, sends the commit, then seals a copy to
   * every subscriber whose window includes it and hands those to the relay.
   */
  async commitCall(p: { channelId: bigint; symbol: string; probUp: number }): Promise<CommitResult> {
    if (!(p.probUp >= 0.01 && p.probUp <= 0.99)) throw invalid("probUp must be between 0.01 and 0.99.");
    const probUpBps = Math.round(p.probUp * 10_000);
    const ch = await this.ownChannel(p.channelId);
    if (ch.retired) throw invalid(`Channel ${p.channelId} is retired.`);
    const { assetId } = await this.cs.asset(p.symbol);
    const channelAssets = (await getChannelAssets(this.cs.publicClient, this.cs.deployment.callBook, p.channelId)).map((a) => a.toLowerCase());
    if (!channelAssets.includes(assetId.toLowerCase())) throw invalid(`${p.symbol} is not one of channel ${p.channelId}'s assets.`);
    const today = await this.cs.publicClient.readContract({ address: this.cs.deployment.callBook, abi: callBookAbi, functionName: "callsToday", args: [p.channelId] });
    if (Number(today) >= ch.maxCallsPerDay) {
      throw new ChronosealError("CONTRACT_REVERT", `Channel ${p.channelId} has used its ${ch.maxCallsPerDay} calls for today (UTC).`, { customError: "DailyCallLimit" });
    }
    await this.cs.assertSequencerUp();

    const salt = randomSalt();
    const plaintext = encodePlaintext({ v: 1, channelId: p.channelId, assetId, probUpBps, salt });
    const commitment = computeCommitment({ chainId: this.cs.config.chainId, callBook: this.cs.deployment.callBook, channelId: p.channelId, assetId, probUpBps, salt });
    const block = await this.cs.publicClient.getBlock();
    const nowS = Math.max(Math.floor(Date.now() / 1000), Number(block.timestamp));
    const tlockRound = lockRoundFor(nowS, ch.horizon);
    const tlockCiphertext = await lockToRound(plaintext, tlockRound);
    if ((tlockCiphertext.length - 2) / 2 > TLOCK_CIPHERTEXT_MAX_BYTES) throw invalid("The time-locked call is larger than the contract allows.");

    await this.cs.journal.append({ channelId: p.channelId.toString(), commitment, plaintext, symbol: p.symbol, createdAt: new Date().toISOString() });
    const { hash, receipt } = await this.cs.send(() => prepareCommitCall(this.cs.publicClient, this.cs.requireAccount(), this.contracts(), { channelId: p.channelId, commitment, tlockCiphertext }));
    const [ev] = parseEventLogs({ abi: callBookAbi, eventName: "CallCommitted", logs: receipt.logs });
    if (!ev) throw new ChronosealError("CONTRACT_REVERT", "CallCommitted was not emitted.");
    const callId = ev.args.callId;
    await this.cs.journal.append({ channelId: p.channelId.toString(), commitment, plaintext, symbol: p.symbol, createdAt: new Date().toISOString(), callId: callId.toString(), txHash: hash });
    const committed = await this.cs.publicClient.getBlock({ blockHash: receipt.blockHash });
    const committedAt = new Date(Number(committed.timestamp) * 1000);

    const delivery = await this.deliver(p.channelId, callId, committedAt, plaintext);
    return {
      callId,
      channelId: p.channelId,
      seq: ev.args.seq,
      txHash: hash,
      commitment,
      committedAt,
      opensAt: new Date(Math.max(committedAt.getTime() + ch.horizon * 1000, roundTime(tlockRound) * 1000)),
      tlockRound,
      delivery,
    };
  }

  /** Delivers a committed call again to every subscriber still missing it. */
  async redeliver(p: { callId: bigint }): Promise<DeliveryReport> {
    const call = await getCall(this.cs.publicClient, this.cs.deployment.callBook, p.callId);
    if (!call) throw new ChronosealError("NOT_FOUND", `Call ${p.callId} does not exist.`);
    await this.ownChannel(call.channelId);
    const entry = await this.cs.journal.byCommitment(call.channelId, call.commitment);
    if (!entry) throw new ChronosealError("NOT_FOUND", `Call ${p.callId} is not in this machine's journal (${this.cs.journal.dir}).`);
    return this.deliver(call.channelId, p.callId, new Date(call.committedAt * 1000), entry.plaintext);
  }

  private async deliver(channelId: bigint, callId: bigint, committedAt: Date, plaintext: string): Promise<DeliveryReport> {
    const report: DeliveryReport = { callId, subscribers: 0, stored: 0, alreadyDelivered: 0, failed: [], complete: false };
    const deadline = Date.now() + (this.cs.opts.deliveryWaitMs ?? 60_000);
    let pending: { subId: string; key: Hex }[] | undefined;
    for (;;) {
      if (!pending) {
        const status = await this.deliveryStatus(channelId);
        pending = status
          .filter((s) => Date.parse(s.startTime) <= committedAt.getTime() && committedAt.getTime() < Date.parse(s.endTime))
          .map((s) => ({ subId: s.subId, key: s.deliveryKey }));
        report.subscribers = pending.length;
        if (!pending.length) {
          report.complete = true;
          return report;
        }
      }
      const items = [];
      for (const s of pending) items.push({ callId: callId.toString(), subId: s.subId, ciphertext: await sealForSubscriber(s.key, plaintext) });
      const retry: typeof pending = [];
      let wait = 0;
      for (let i = 0; i < items.length; i += 500) {
        const { results } = await this.cs.api.post<{ results: DeliveryResult[] }>("/deliveries", { items: items.slice(i, i + 500) });
        for (const r of results) {
          if (r.status === "STORED") report.stored++;
          // Sealed boxes are randomised, so a second copy never matches the first. Only this seller can
          // deliver its calls, so a conflict means the subscriber already holds an earlier copy.
          else if (r.status === "DUPLICATE" || r.status === "CONFLICT") report.alreadyDelivered++;
          else if (r.retryAfterMs !== undefined) {
            retry.push(pending.find((x) => x.subId === r.subId)!);
            wait = Math.max(wait, r.retryAfterMs);
          } else report.failed.push({ subId: r.subId, status: r.status });
        }
      }
      if (!retry.length || Date.now() + wait > deadline) {
        for (const r of retry) report.failed.push({ subId: r.subId, status: "CALL_NOT_INDEXED" });
        report.complete = report.failed.length === 0;
        return report;
      }
      pending = retry;
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  /** Resolves one of this seller's calls from the local journal, without waiting for drand. */
  async resolveOwn(p: { callId: bigint }): Promise<Hex> {
    const call = await getCall(this.cs.publicClient, this.cs.deployment.callBook, p.callId);
    if (!call) throw new ChronosealError("NOT_FOUND", `Call ${p.callId} does not exist.`);
    if (call.status !== "COMMITTED") throw invalid(`Call ${p.callId} is already ${call.status}.`);
    const ch = await this.ownChannel(call.channelId);
    const entry = await this.cs.journal.byCommitment(call.channelId, call.commitment);
    if (!entry) throw new ChronosealError("NOT_FOUND", `Call ${p.callId} is not in this machine's journal (${this.cs.journal.dir}).`);
    const pt = decodePlaintext(entry.plaintext);
    const asset = await this.assetById(pt.assetId);
    const feeds = new FeedReader(this.cs.publicClient);
    const committedAt = BigInt(call.committedAt);
    const horizonEnd = committedAt + BigInt(ch.horizon);
    const latest = await this.cs.publicClient.getBlock();
    if (latest.timestamp < horizonEnd) throw invalid(`Call ${p.callId} can be resolved after ${new Date(Number(horizonEnd) * 1000).toISOString()}.`);
    const start = await feeds.findRoundAtOrAfter(asset.feed, committedAt);
    if (!start) throw invalid("No price round has been published since the call was committed yet.");
    let endRoundId = 0n;
    if (!(start.updatedAt - committedAt > BigInt(asset.maxStartLag) || start.updatedAt >= horizonEnd)) {
      const end = await feeds.findRoundAtOrAfter(asset.feed, horizonEnd);
      if (!end) throw invalid("No price round has been published since the horizon yet.");
      endRoundId = end.roundId;
    }
    const { hash } = await this.cs.send(() =>
      prepareResolve(this.cs.publicClient, this.cs.requireAccount(), this.contracts(), {
        callId: p.callId,
        assetId: pt.assetId,
        probUpBps: pt.probUpBps,
        salt: pt.salt,
        startRoundId: start.roundId,
        endRoundId,
      }),
    );
    return hash;
  }

  private async assetById(assetId: Hex): Promise<{ feed: Address; maxStartLag: number }> {
    const a = (await this.cs.publicClient.readContract({ address: this.cs.deployment.config, abi: configAbi, functionName: "asset", args: [assetId] })) as { feed: Address; maxStartLag: number };
    return { feed: a.feed, maxStartLag: Number(a.maxStartLag) };
  }

  async setPrice(channelId: bigint, priceUsdg: string): Promise<Hex> {
    await this.ownChannel(channelId);
    return (await this.cs.send(this.write("setPrice", [channelId, parseUnitsStrict(priceUsdg, this.cs.usdgDecimals)]))).hash;
  }

  async setAccepting(channelId: bigint, accepting: boolean): Promise<Hex> {
    await this.ownChannel(channelId);
    return (await this.cs.send(this.write("setAcceptingSubscribers", [channelId, accepting]))).hash;
  }

  async retire(channelId: bigint): Promise<Hex> {
    await this.ownChannel(channelId);
    return (await this.cs.send(this.write("retire", [channelId]))).hash;
  }

  async deliveryStatus(channelId: bigint): Promise<DeliveryStatus[]> {
    const r = await this.cs.api.request<{ subscriptions: DeliveryStatus[] }>("GET", `/me/channels/${channelId}/delivery-status`, { auth: true });
    return r.subscriptions;
  }
}
