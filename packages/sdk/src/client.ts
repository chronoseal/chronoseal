import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  http,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { aggregatorProxyAbi, configAbi, customErrorName, PUBLIC_RPC_URL, robinhoodChain, type Deployment, type PreparedRequest } from "@chronoseal/chain";
import { assetIdFromSymbol } from "@chronoseal/core";
import { ApiClient } from "./api.js";
import { PINNED_DEPLOYMENTS } from "./deployments.js";
import { ChronosealError, invalid } from "./errors.js";
import { Journal } from "./journal.js";
import { DrandOpener } from "./tlock.js";
import { SellerApi } from "./seller.js";
import { BuyerApi } from "./buyer.js";
import { ReadApi } from "./read.js";
import { VerifyApi } from "./verify.js";

export const DEFAULT_DRAND_URLS = ["https://api.drand.sh", "https://drand.cloudflare.com"];

export interface ChronosealOptions {
  /** API base URL including /v1, e.g. https://api.example.com/v1 */
  apiUrl: string;
  /** Robinhood Chain RPC. Defaults to the public RPC, which is rate-limited. */
  rpcUrl?: string;
  /** The agent's own key. Used only to sign locally; never sent anywhere. */
  privateKey?: Hex;
  /** 32-byte hex X25519 secret for opening deliveries (buyers). */
  deliverySecret?: Hex;
  drandUrls?: string[];
  /** Where sellers keep call plaintexts (default ~/.chronoseal/journal). */
  journalDir?: string;
  /** Contracts to trust instead of the pinned release addresses (local chains and tests). */
  deployment?: Deployment;
  chainId?: number;
  /** Custom viem transport, for example a fallback across RPCs. */
  transport?: Transport;
  fetch?: typeof fetch;
  /** Chainlink L2 sequencer uptime feed; when set, commits are refused while it reports down. */
  sequencerUptimeFeed?: Address;
  pollingInterval?: number;
  /** How long a seller waits for the API to index a new call before delivering (ms). */
  deliveryWaitMs?: number;
}

export interface ApiConfig {
  chainId: number;
  contracts: { config: string; callBook: string; escrow: string; usdg: string };
  usdgDecimals: number;
  signIn: { domain: string; uri: string; statement: string };
  params: { feeBps: number; resolveWindowSeconds: number; minCallsPerPeriod: number };
}

export interface Session {
  address: Address;
  token: string;
  expiresAt: string;
}

export interface Sent {
  hash: Hex;
  receipt: TransactionReceipt;
}

export class Chronoseal {
  readonly seller: SellerApi;
  readonly buyer: BuyerApi;
  readonly read: ReadApi;
  readonly verify: VerifyApi;
  readonly journal: Journal;
  readonly drand: DrandOpener;
  private session: Session | undefined;

  private constructor(
    readonly opts: ChronosealOptions,
    readonly publicClient: PublicClient,
    readonly wallet: WalletClient | undefined,
    readonly account: Account | undefined,
    readonly deployment: Deployment,
    readonly config: ApiConfig,
    readonly usdgDecimals: number,
    readonly api: ApiClient,
  ) {
    this.journal = new Journal(opts.journalDir);
    this.drand = new DrandOpener(opts.drandUrls ?? DEFAULT_DRAND_URLS);
    this.seller = new SellerApi(this);
    this.buyer = new BuyerApi(this);
    this.read = new ReadApi(this);
    this.verify = new VerifyApi(this);
  }

  /** Reads CHRONOSEAL_* variables; explicit options win. */
  static fromEnv(opts: Partial<ChronosealOptions> = {}, env: NodeJS.ProcessEnv = process.env): Promise<Chronoseal> {
    const apiUrl = opts.apiUrl ?? env.CHRONOSEAL_API_URL;
    if (!apiUrl) throw invalid("Set CHRONOSEAL_API_URL to the API base URL (ending in /v1).");
    const key = opts.privateKey ?? (env.CHRONOSEAL_PRIVATE_KEY as Hex | undefined);
    const secret = opts.deliverySecret ?? (env.CHRONOSEAL_DELIVERY_SECRET as Hex | undefined);
    return Chronoseal.create({
      ...opts,
      apiUrl,
      rpcUrl: opts.rpcUrl ?? env.CHRONOSEAL_RPC_URL,
      privateKey: key ? ((key.startsWith("0x") ? key : `0x${key}`) as Hex) : undefined,
      deliverySecret: secret || undefined,
      drandUrls: opts.drandUrls ?? env.CHRONOSEAL_DRAND_URLS?.split(",").map((s) => s.trim()).filter(Boolean),
    });
  }

  static async create(opts: ChronosealOptions): Promise<Chronoseal> {
    const chainId = opts.chainId ?? robinhoodChain.id;
    const chain: Chain = { ...robinhoodChain, id: chainId };
    const transport = opts.transport ?? http(opts.rpcUrl ?? PUBLIC_RPC_URL, { retryCount: 2 });
    const publicClient = createPublicClient({ chain, transport, pollingInterval: opts.pollingInterval }) as PublicClient;
    const actual = await publicClient.getChainId();
    if (actual !== chainId) throw new ChronosealError("WRONG_CHAIN", `The RPC serves chain ${actual}, not ${chainId}.`, { expected: chainId, actual });

    let holder: Chronoseal | undefined;
    const api = new ApiClient(opts.apiUrl, opts.fetch ?? globalThis.fetch, () => holder!.signInToken());
    const config = await api.get<ApiConfig>("/config");
    const expected = opts.deployment ?? PINNED_DEPLOYMENTS[chainId];
    if (!expected) throw new ChronosealError("CONFIG_MISMATCH", `This SDK release has no pinned contracts for chain ${chainId}; pass a deployment explicitly.`);
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (
      config.chainId !== chainId ||
      !same(config.contracts.config, expected.config) ||
      !same(config.contracts.callBook, expected.callBook) ||
      !same(config.contracts.escrow, expected.escrow) ||
      !same(config.contracts.usdg, expected.usdg)
    ) {
      throw new ChronosealError("CONFIG_MISMATCH", "The API reports different contracts than this SDK trusts. Not continuing.", { api: config.contracts, expected });
    }
    const usdgDecimals = Number(await publicClient.readContract({ address: expected.usdg, abi: erc20Abi, functionName: "decimals" }));
    const account = opts.privateKey ? privateKeyToAccount(opts.privateKey) : undefined;
    const wallet = account ? createWalletClient({ account, chain, transport, pollingInterval: opts.pollingInterval }) : undefined;
    holder = new Chronoseal(opts, publicClient, wallet, account, expected, config, usdgDecimals, api);
    return holder;
  }

  get address(): Address | undefined {
    return this.account?.address;
  }

  requireAccount(): Account {
    if (!this.account || !this.wallet) throw new ChronosealError("MISSING_KEY", "This needs a private key (CHRONOSEAL_PRIVATE_KEY).");
    return this.account;
  }

  requireDeliverySecret(): Hex {
    if (!this.opts.deliverySecret) throw new ChronosealError("MISSING_KEY", "This needs a delivery secret (CHRONOSEAL_DELIVERY_SECRET). Create one with `chronoseal keys init`.");
    return this.opts.deliverySecret;
  }

  /** Signs in with the agent's key (EIP-4361) and keeps the token in memory. */
  async signIn(): Promise<Session> {
    await this.signInToken();
    return this.session!;
  }

  private async signInToken(): Promise<string> {
    const account = this.requireAccount();
    const { nonce } = await this.api.request<{ nonce: string }>("POST", "/auth/nonce", { body: { address: account.address } });
    const now = new Date();
    const message = createSiweMessage({
      domain: this.config.signIn.domain,
      uri: this.config.signIn.uri,
      statement: this.config.signIn.statement,
      address: account.address,
      version: "1",
      chainId: this.config.chainId,
      nonce,
      issuedAt: now,
      expirationTime: new Date(now.getTime() + 10 * 60_000),
    });
    const signature = await account.signMessage!({ message });
    const r = await this.api.request<{ token: string; expiresAt: string; address: Address }>("POST", "/auth/verify", { body: { message, signature, kind: "agent" } });
    this.session = { address: r.address, token: r.token, expiresAt: r.expiresAt };
    this.api.token = r.token;
    return r.token;
  }

  /** Simulates, signs, sends and waits for a transaction, turning failures into ChronosealError. */
  async send(prepare: () => Promise<PreparedRequest>): Promise<Sent> {
    const account = this.requireAccount();
    let request: PreparedRequest;
    try {
      request = await prepare();
    } catch (e) {
      throw this.txError(e);
    }
    let hash: Hex;
    try {
      hash = await this.wallet!.writeContract({ ...(request as Parameters<WalletClient["writeContract"]>[0]), account, chain: this.publicClient.chain });
    } catch (e) {
      throw this.txError(e);
    }
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new ChronosealError("CONTRACT_REVERT", `Transaction ${hash} reverted.`, { txHash: hash });
    return { hash, receipt };
  }

  txError(e: unknown): ChronosealError {
    if (e instanceof ChronosealError) return e;
    const name = customErrorName(e);
    if (name) return new ChronosealError("CONTRACT_REVERT", `The contract refused: ${name}.`, { customError: name, args: (e as { cause?: { data?: { args?: unknown } } }).cause?.data?.args });
    const text = String((e as Error)?.message ?? e);
    if (/insufficient funds/i.test(text)) return new ChronosealError("INSUFFICIENT_GAS", "The wallet does not have enough ETH for gas.");
    return new ChronosealError("CONTRACT_REVERT", text.split("\n")[0] ?? "Transaction failed.");
  }

  /** assetId for a symbol, checked against the onchain asset registry. */
  async asset(symbol: string): Promise<{ assetId: Hex; feed: Address; maxStartLag: number; enabled: boolean; class: "CRYPTO" | "STOCK" }> {
    const assetId = assetIdFromSymbol(symbol);
    const a = (await this.publicClient.readContract({ address: this.deployment.config, abi: configAbi, functionName: "asset", args: [assetId] })) as {
      feed: Address;
      class_: number;
      maxStartLag: number;
      enabled: boolean;
    };
    if (/^0x0{40}$/.test(a.feed)) throw invalid(`${symbol} is not a Chronoseal asset.`, { symbol, assetId });
    return { assetId, feed: a.feed, maxStartLag: Number(a.maxStartLag), enabled: a.enabled, class: a.class_ === 1 ? "STOCK" : "CRYPTO" };
  }

  /** Refuses when the configured L2 sequencer uptime feed reports the sequencer down. */
  async assertSequencerUp(): Promise<void> {
    const feed = this.opts.sequencerUptimeFeed;
    if (!feed) return;
    const [, answer] = await this.publicClient.readContract({ address: feed, abi: aggregatorProxyAbi, functionName: "latestRoundData" });
    if (answer !== 0n) throw new ChronosealError("SEQUENCER_DOWN", "The chain's sequencer is reported down; not committing now.");
  }

  async usdgBalance(address: Address): Promise<bigint> {
    return this.publicClient.readContract({ address: this.deployment.usdg, abi: erc20Abi, functionName: "balanceOf", args: [address] });
  }
}
