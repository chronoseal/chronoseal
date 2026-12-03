import { BASELINE_BRIER, WAD, brierFromFullPaySkill, payoutFractionWad, settlementSplit, toAmount, type Amount } from "@chronoseal/core";
import type { calls as callsTable, channelRecords, channels as channelsTable, settlements as settlementsTable, subscriptions as subsTable } from "@chronoseal/db";

type ChannelRow = typeof channelsTable.$inferSelect;
type RecordRow = typeof channelRecords.$inferSelect;
type CallRow = typeof callsTable.$inferSelect;
type SubRow = typeof subsTable.$inferSelect;
type SettlementRow = typeof settlementsTable.$inferSelect;

export interface AssetRef {
  assetId: string;
  symbol: string | null;
  class: "CRYPTO" | "STOCK";
}

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
export const usdg = (raw: bigint, decimals: number): Amount => toAmount(raw, decimals, "USDG");

export function formatRecord(r: RecordRow | undefined, decimals: number) {
  if (!r) {
    return {
      callsTotal: 0,
      callsResolved: 0,
      callsVoid: 0,
      callsUnrevealed: 0,
      callsPending: 0,
      meanBrier: null,
      meanScore: null,
      scoreCi95: null,
      hitRate: null,
      calibration: [],
      verdict: "INSUFFICIENT" as const,
      delivery: { latencyP50Ms: null, latencyP95Ms: null, completeness: null },
      subscribersActive: 0,
      subscriptionsSettled: 0,
      sellerRevenue: usdg(0n, decimals),
      buyerRefunds: usdg(0n, decimals),
      computedAt: null,
      basedOnBlock: null,
    };
  }
  return {
    callsTotal: r.callsTotal,
    callsResolved: r.callsResolved,
    callsVoid: r.callsVoid,
    callsUnrevealed: r.callsUnrevealed,
    callsPending: r.callsPending,
    meanBrier: r.meanBrier,
    meanScore: r.meanScore,
    scoreCi95: r.scoreCiLow !== null && r.scoreCiHigh !== null ? [r.scoreCiLow, r.scoreCiHigh] : null,
    hitRate: r.hitRate,
    calibration: r.calibration,
    verdict: r.verdict,
    delivery: { latencyP50Ms: r.deliveryLatencyP50Ms, latencyP95Ms: r.deliveryLatencyP95Ms, completeness: r.deliveryCompleteness },
    subscribersActive: r.subscribersActive,
    subscriptionsSettled: r.subscriptionsSettled,
    sellerRevenue: usdg(r.sellerRevenue, decimals),
    buyerRefunds: usdg(r.buyerRefunds, decimals),
    computedAt: iso(r.computedAt),
    basedOnBlock: r.basedOnBlock.toString(),
  };
}

/** Metadata is shown only when its hash matched the onchain hash. */
function metadataText(c: ChannelRow): { name: string | null; description: string | null; methodology: string | null; website: string | null } {
  const m = c.metadataStatus === "ok" && c.metadata && typeof c.metadata === "object" ? (c.metadata as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return { name: str(m.name), description: str(m.description), methodology: str(m.methodology), website: str(m.website) };
}

export function formatChannel(c: ChannelRow, extra: { sellerName: string | null; assets: AssetRef[]; record: RecordRow | undefined; decimals: number }) {
  return {
    channelId: c.channelId.toString(),
    seller: c.seller,
    sellerName: extra.sellerName,
    ...metadataText(c),
    assets: extra.assets,
    horizonSeconds: c.horizonS,
    periodSeconds: c.periodS,
    price: usdg(c.price, extra.decimals),
    fullPaySkill: c.fullPaySkill,
    fullPayBrier: Number(brierFromFullPaySkill(c.fullPaySkill).toFixed(6)),
    maxCallsPerDay: c.maxCallsPerDay,
    maxSubscribers: c.maxSubscribers,
    activeSubscribers: c.activeSubscribers,
    accepting: c.accepting,
    retired: c.retired,
    callCount: c.callCount.toString(),
    metadataUri: c.metadataUri,
    metadataHash: c.metadataHash,
    metadataStatus: c.metadataStatus,
    createdAt: iso(c.createdAt),
    finality: c.finality,
    record: formatRecord(extra.record, extra.decimals),
  };
}

export function formatCall(c: CallRow, extra: { horizonS: number; symbol: string | null; priceDecimals?: number | null }) {
  const opensAt = new Date(c.committedAt.getTime() + extra.horizonS * 1000);
  const revealed =
    c.status === "COMMITTED" || c.probUpBps === null
      ? null
      : {
          assetId: c.assetId,
          symbol: extra.symbol,
          priceDecimals: extra.priceDecimals ?? null,
          probUp: c.probUpBps / 10_000,
          probUpBps: c.probUpBps,
          salt: c.salt,
          start: c.startRoundId && c.startRoundId > 0n ? { roundId: c.startRoundId.toString(), answer: c.startAnswer?.toString() ?? null, at: iso(c.startPriceAt) } : null,
          end: c.endRoundId && c.endRoundId > 0n ? { roundId: c.endRoundId.toString(), answer: c.endAnswer?.toString() ?? null, at: iso(c.endPriceAt) } : null,
          outcome: c.outcomeUp === null ? null : c.outcomeUp ? ("UP" as const) : ("DOWN" as const),
          brier: c.status === "RESOLVED" && c.score !== null ? Number(BASELINE_BRIER - c.score) / 1e8 : null,
        };
  return {
    callId: c.callId.toString(),
    channelId: c.channelId.toString(),
    seq: c.seq.toString(),
    seller: c.seller,
    status: c.status,
    commitment: c.commitment,
    committedAt: iso(c.committedAt),
    commitTx: c.commitTx,
    opensAt: iso(opensAt),
    tlockRound: c.tlockRound?.toString() ?? null,
    revealed,
    score: c.score === null ? null : Number(c.score),
    resolvedAt: iso(c.resolvedAt),
    resolveTx: c.resolveTx,
    finality: c.finality,
  };
}

export function formatSettlement(s: SettlementRow | undefined, decimals: number) {
  if (!s) return null;
  return {
    n: s.n,
    sumScore: s.sumScore,
    q: Number(s.qWad) / Number(WAD),
    qWad: s.qWad.toString(),
    sellerAmount: usdg(s.sellerAmount, decimals),
    feeAmount: usdg(s.feeAmount, decimals),
    refundAmount: usdg(s.refundAmount, decimals),
    settledAt: iso(s.settledAt),
    settleTx: s.settleTx,
    finality: s.finality,
  };
}

export interface WindowCounts {
  callsInWindow: number;
  callsResolved: number;
  scored: number;
  sumScore: bigint;
  deliveriesReceived: number;
}

export function formatSubscription(s: SubRow, extra: { counts: WindowCounts; fullPaySkill: number; settlement: SettlementRow | undefined; decimals: number }) {
  const { counts } = extra;
  const qWad = payoutFractionWad(counts.scored, counts.sumScore, extra.fullPaySkill, s.minCalls);
  const split = settlementSplit(s.price, qWad, s.feeBps);
  return {
    subId: s.subId.toString(),
    channelId: s.channelId.toString(),
    buyer: s.buyer,
    deliveryKey: s.deliveryKey,
    price: usdg(s.price, extra.decimals),
    feeBps: s.feeBps,
    minCalls: s.minCalls,
    startTime: iso(s.startTime),
    endTime: iso(s.endTime),
    state: s.state,
    callsInWindow: counts.callsInWindow,
    callsResolved: counts.callsResolved,
    deliveriesReceived: counts.deliveriesReceived,
    projected: {
      n: counts.scored,
      sumScore: counts.sumScore.toString(),
      q: Number(qWad) / Number(WAD),
      sellerAmount: usdg(split.sellerNet, extra.decimals),
      feeAmount: usdg(split.fee, extra.decimals),
      refundAmount: usdg(split.refund, extra.decimals),
      note: "Projection from resolved calls so far; final only at settlement.",
    },
    settlement: formatSettlement(extra.settlement, extra.decimals),
    subscribeTx: s.subscribeTx,
    finality: s.finality,
  };
}
