import { createWalletClient, http, parseGwei, type Account, type Chain, type Hash, type PublicClient, type WalletClient } from "viem";
import { customErrorName, type PreparedRequest } from "@chronoseal/chain";

export interface SendResult {
  hash?: Hash;
  /** Custom error name when the simulation or the transaction reverted. */
  error?: string;
  ok: boolean;
}

/**
 * Sends keeper transactions from one account, one at a time (the worker is the only process using
 * this key). Every request is simulated before it gets here; the fee cap bounds what a spike can cost.
 */
export class TxSender {
  readonly wallet: WalletClient;

  constructor(
    readonly publicClient: PublicClient,
    readonly account: Account,
    chain: Chain,
    rpcUrl: string,
    private readonly maxFeeGwei: number,
  ) {
    this.wallet = createWalletClient({ account, chain, transport: http(rpcUrl) });
  }

  async send(prepare: () => Promise<PreparedRequest>): Promise<SendResult> {
    let request: PreparedRequest;
    try {
      request = await prepare();
    } catch (e) {
      return { ok: false, error: customErrorName(e) ?? short(e) };
    }
    const fees = await this.publicClient.estimateFeesPerGas().catch(() => undefined);
    const cap = parseGwei(String(this.maxFeeGwei));
    const maxFeePerGas = fees?.maxFeePerGas !== undefined && fees.maxFeePerGas < cap ? fees.maxFeePerGas : cap;
    const maxPriorityFeePerGas = fees?.maxPriorityFeePerGas !== undefined && fees.maxPriorityFeePerGas < maxFeePerGas ? fees.maxPriorityFeePerGas : 0n;
    const hash = await this.wallet.writeContract({
      ...request,
      type: "eip1559",
      account: this.account,
      chain: this.wallet.chain,
      maxFeePerGas,
      maxPriorityFeePerGas,
    } as unknown as Parameters<WalletClient["writeContract"]>[0]);
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    return receipt.status === "success" ? { ok: true, hash } : { ok: false, hash, error: "reverted" };
  }
}

function short(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.split("\n")[0]!.slice(0, 300);
}
