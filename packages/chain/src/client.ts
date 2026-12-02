import { createPublicClient, fallback, http, type Chain, type PublicClient } from "viem";
import { robinhoodChain } from "./robinhood.js";

export class WrongChainError extends Error {
  readonly code = "WRONG_CHAIN";
  constructor(expected: number, actual: number) {
    super(`Connected to chain ${actual}; expected ${expected}.`);
    this.name = "WrongChainError";
  }
}

export interface ClientOptions {
  /** RPC URLs in priority order. The first healthy one is used; the rest are fallbacks. */
  rpcUrls: string[];
  /** Expected chain ID. Defaults to 4663. Local forks keep 4663 too. */
  chainId?: number;
  /** Chain definition to use. Defaults to Robinhood Chain with the expected chain ID. */
  chain?: Chain;
  /** Batch JSON-RPC calls in one HTTP request. */
  batch?: boolean;
}

/** Creates a public client with fallback transports. Call `assertChain` before trusting it. */
export function createChainClient(opts: ClientOptions): PublicClient {
  if (opts.rpcUrls.length === 0) throw new Error("at least one RPC URL is required");
  const chainId = opts.chainId ?? robinhoodChain.id;
  const chain = opts.chain ?? { ...robinhoodChain, id: chainId };
  const transports = opts.rpcUrls.map((url) => http(url, { batch: opts.batch ?? true, retryCount: 2 }));
  return createPublicClient({
    chain,
    transport: transports.length === 1 ? transports[0]! : fallback(transports, { rank: false }),
  }) as PublicClient;
}

/** Throws WrongChainError unless the RPC reports the expected chain ID. */
export async function assertChain(client: PublicClient, expected: number = robinhoodChain.id): Promise<void> {
  const actual = await client.getChainId();
  if (actual !== expected) throw new WrongChainError(expected, actual);
}
