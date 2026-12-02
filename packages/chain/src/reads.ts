import type { Address, Hex, PublicClient } from "viem";
import { CALL_STATUS_ORDER, type CallStatus } from "@chronoseal/core";
import { callBookAbi, escrowAbi } from "./abis.js";

export interface ChainChannel {
  channelId: bigint;
  seller: Address;
  horizon: number;
  periodLength: number;
  maxCallsPerDay: number;
  maxSubscribers: number;
  activeSubscribers: number;
  callCount: bigint;
  pricePerPeriod: bigint;
  fullPaySkill: number;
  acceptingSubscribers: boolean;
  retired: boolean;
  assetSetHash: Hex;
  metadataURI: string;
  metadataHash: Hex;
}

export interface ChainCall {
  callId: bigint;
  channelId: bigint;
  seq: bigint;
  committedAt: number;
  status: CallStatus;
  commitment: Hex;
  assetId: Hex;
  probUpBps: number;
  score: bigint;
  startRoundId: bigint;
  endRoundId: bigint;
  startAnswer: bigint;
  endAnswer: bigint;
}

export const SUBSCRIPTION_STATES = ["ACTIVE", "CLOSED", "ACCUMULATING", "SETTLED"] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

export interface ChainSubscription {
  subId: bigint;
  channelId: bigint;
  buyer: Address;
  deliveryKey: Hex;
  price: bigint;
  startTime: number;
  endTime: number;
  startSeq: bigint;
  endSeq: bigint;
  cursor: bigint;
  n: number;
  sumScore: bigint;
  feeBps: number;
  minCalls: number;
  state: SubscriptionState;
}

export async function getChannel(client: PublicClient, callBook: Address, channelId: bigint): Promise<ChainChannel | undefined> {
  const c = await client.readContract({ address: callBook, abi: callBookAbi, functionName: "channel", args: [channelId] });
  if (/^0x0{40}$/i.test(c.seller)) return undefined;
  return { channelId, ...c };
}

export async function getChannelAssets(client: PublicClient, callBook: Address, channelId: bigint): Promise<readonly Hex[]> {
  return client.readContract({ address: callBook, abi: callBookAbi, functionName: "channelAssets", args: [channelId] });
}

export async function getCall(client: PublicClient, callBook: Address, callId: bigint): Promise<ChainCall | undefined> {
  const k = await client.readContract({ address: callBook, abi: callBookAbi, functionName: "call_", args: [callId] });
  const status = CALL_STATUS_ORDER[k.status] ?? "NONE";
  if (status === "NONE") return undefined;
  return {
    callId,
    channelId: k.channelId,
    seq: k.seq,
    committedAt: k.committedAt,
    status,
    commitment: k.commitment,
    assetId: k.assetId,
    probUpBps: k.probUpBps,
    score: k.score,
    startRoundId: k.startRoundId,
    endRoundId: k.endRoundId,
    startAnswer: k.startAnswer,
    endAnswer: k.endAnswer,
  };
}

export async function getSubscription(client: PublicClient, escrow: Address, subId: bigint): Promise<ChainSubscription | undefined> {
  const s = await client.readContract({ address: escrow, abi: escrowAbi, functionName: "subscription", args: [subId] });
  if (/^0x0{40}$/i.test(s.buyer)) return undefined;
  return { subId, ...s, state: SUBSCRIPTION_STATES[s.state] ?? "ACTIVE" };
}

/**
 * The first seq committed at or after `endTime` (or callCount), which is the proof
 * SubscriptionEscrow.accumulate expects for a subscription's end.
 */
export async function findEndSeq(
  client: PublicClient,
  callBook: Address,
  channelId: bigint,
  startSeq: bigint,
  callCount: bigint,
  endTime: number,
): Promise<bigint> {
  let lo = startSeq;
  let hi = callCount;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    const id = await client.readContract({ address: callBook, abi: callBookAbi, functionName: "callIdAt", args: [channelId, mid] });
    const k = await client.readContract({ address: callBook, abi: callBookAbi, functionName: "call_", args: [id] });
    if (k.committedAt >= endTime) hi = mid;
    else lo = mid + 1n;
  }
  return lo;
}
