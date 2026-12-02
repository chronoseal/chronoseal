import type { Abi, Account, Address, Hex, PublicClient } from "viem";
import { callBookAbi, escrowAbi } from "./abis.js";

/**
 * Prepared (simulated) write requests. The website, the SDK and the keepers all call these, so
 * every path simulates first and gets the same decoded custom errors before anything is signed.
 */
export interface Contracts {
  callBook: Address;
  escrow: Address;
}

/** A simulated request, ready to pass to a wallet client's writeContract. */
export type PreparedRequest = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] } & Record<string, unknown>;

export async function prepareResolve(
  client: PublicClient,
  account: Account | Address,
  c: Contracts,
  args: { callId: bigint; assetId: Hex; probUpBps: number; salt: Hex; startRoundId: bigint; endRoundId: bigint },
): Promise<PreparedRequest> {
  const { request } = await client.simulateContract({
    account,
    address: c.callBook,
    abi: callBookAbi,
    functionName: "resolve",
    args: [args.callId, args.assetId, args.probUpBps, args.salt, args.startRoundId, args.endRoundId],
  });
  return request as unknown as PreparedRequest;
}

export async function prepareExpire(client: PublicClient, account: Account | Address, c: Contracts, callId: bigint): Promise<PreparedRequest> {
  const { request } = await client.simulateContract({ account, address: c.callBook, abi: callBookAbi, functionName: "expire", args: [callId] });
  return request as unknown as PreparedRequest;
}

export async function prepareClosePeriod(client: PublicClient, account: Account | Address, c: Contracts, subId: bigint): Promise<PreparedRequest> {
  const { request } = await client.simulateContract({ account, address: c.escrow, abi: escrowAbi, functionName: "closePeriod", args: [subId] });
  return request as unknown as PreparedRequest;
}

export async function prepareAccumulate(
  client: PublicClient,
  account: Account | Address,
  c: Contracts,
  subId: bigint,
  endSeq: bigint,
  maxIterations: number,
): Promise<PreparedRequest> {
  const { request } = await client.simulateContract({
    account,
    address: c.escrow,
    abi: escrowAbi,
    functionName: "accumulate",
    args: [subId, endSeq, maxIterations],
  });
  return request as unknown as PreparedRequest;
}

export async function prepareFinalize(client: PublicClient, account: Account | Address, c: Contracts, subId: bigint): Promise<PreparedRequest> {
  const { request } = await client.simulateContract({ account, address: c.escrow, abi: escrowAbi, functionName: "finalize", args: [subId] });
  return request as unknown as PreparedRequest;
}

export async function prepareCommitCall(
  client: PublicClient,
  account: Account | Address,
  c: Contracts,
  args: { channelId: bigint; commitment: Hex; tlockCiphertext: Hex },
): Promise<PreparedRequest> {
  const { request } = await client.simulateContract({
    account,
    address: c.callBook,
    abi: callBookAbi,
    functionName: "commitCall",
    args: [args.channelId, args.commitment, args.tlockCiphertext],
  });
  return request as unknown as PreparedRequest;
}

export async function prepareSubscribe(
  client: PublicClient,
  account: Account | Address,
  c: Contracts,
  args: { channelId: bigint; deliveryKey: Hex; maxPrice: bigint },
): Promise<PreparedRequest> {
  const { request } = await client.simulateContract({
    account,
    address: c.escrow,
    abi: escrowAbi,
    functionName: "subscribe",
    args: [args.channelId, args.deliveryKey, args.maxPrice],
  });
  return request as unknown as PreparedRequest;
}

/** Extracts the custom error name from a viem contract error, if there is one. */
export function customErrorName(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 8 && e; i++) {
    const data = (e as { data?: { errorName?: string } }).data;
    if (data?.errorName) return data.errorName;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
