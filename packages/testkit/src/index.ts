import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  http,
  parseEther,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TestClient,
  type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { callBookAbi, erc20Abi, escrowAbi, parseDeployment, type Deployment } from "@chronoseal/chain";
import { assetIdFromSymbol, computeCommitment, encodePlaintext, randomSalt } from "@chronoseal/core";

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "../../..");
const contractsDir = resolve(repoRoot, "packages/contracts");

/** Mock feed ABI from the Foundry artifacts (test-only contract). */
export const mockFeedAbi = JSON.parse(
  readFileSync(resolve(contractsDir, "out/MockAggregator.sol/MockAggregatorProxy.json"), "utf8"),
).abi as readonly unknown[];

export const localChain: Chain = defineChain({
  id: 4663,
  name: "Robinhood Chain (local)",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});

export interface LocalDeployment extends Deployment {
  feedEth: Address;
  feedBtc: Address;
  feedNvda: Address;
}

export interface LocalChain {
  url: string;
  publicClient: PublicClient;
  testClient: TestClient;
  deployment: LocalDeployment;
  seller: PrivateKeyAccount;
  buyer: PrivateKeyAccount;
  keeper: PrivateKeyAccount;
  /** Private keys of the seller and buyer, for clients that sign on their own (SDK tests). */
  keys: { seller: Hex; buyer: Hex };
  treasury: Address;
  wallet(account: PrivateKeyAccount): WalletClient;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => ok(port));
    });
    s.on("error", fail);
  });
}

async function waitForRpc(url: string, proc: ChildProcess): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw new Error("anvil exited early");
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' });
      if (r.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("anvil did not start");
}

/** Starts Anvil with chain ID 4663, deploys the contracts with mock feeds and funds three test accounts. */
export async function startLocalChain(opts: { blockTime?: number } = {}): Promise<LocalChain> {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const args = ["--port", String(port), "--chain-id", "4663", "--silent", "--timestamp", "1800000000"];
  if (opts.blockTime) args.push("--block-time", String(opts.blockTime));
  const proc = spawn("anvil", args, { stdio: "ignore" });
  await waitForRpc(url, proc);

  const chain = { ...localChain, rpcUrls: { default: { http: [url] } } };
  const publicClient = createPublicClient({ chain, transport: http(url), pollingInterval: 50 }) as PublicClient;
  const testClient = createTestClient({ chain, mode: "anvil", transport: http(url) });

  const sellerKey = generatePrivateKey();
  const buyerKey = generatePrivateKey();
  const seller = privateKeyToAccount(sellerKey);
  const buyer = privateKeyToAccount(buyerKey);
  const keeper = privateKeyToAccount(generatePrivateKey());
  const deployerKey = generatePrivateKey();
  const deployer = privateKeyToAccount(deployerKey);
  const treasury = privateKeyToAccount(generatePrivateKey()).address;
  for (const a of [seller, buyer, keeper, deployer]) {
    await testClient.setBalance({ address: a.address, value: parseEther("100") });
  }

  const outDir = resolve(repoRoot, ".local");
  mkdirSync(outDir, { recursive: true });
  const out = resolve(outDir, `deployment-${port}.json`);
  await run(
    "forge",
    ["script", "script/DeployLocal.s.sol", "--rpc-url", url, "--broadcast", "--private-key", deployerKey, "--offline", "--slow"],
    {
      cwd: contractsDir,
      env: { ...process.env, LOCAL_DEPLOYMENT_OUT: out, LOCAL_FUNDED: [seller.address, buyer.address].join(","), LOCAL_TREASURY: treasury },
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const raw = JSON.parse(readFileSync(out, "utf8"));
  const deployment: LocalDeployment = { ...parseDeployment(raw, 4663), feedEth: raw.feedEth, feedBtc: raw.feedBtc, feedNvda: raw.feedNvda };

  return {
    url,
    publicClient,
    testClient,
    deployment,
    seller,
    buyer,
    keeper,
    keys: { seller: sellerKey, buyer: buyerKey },
    treasury,
    wallet: (account) => createWalletClient({ account, chain, transport: http(url) }),
    stop: async () => {
      proc.kill("SIGTERM");
    },
  };
}

// ---------------------------------------------------------------- scenario helpers

export const ETH = assetIdFromSymbol("ETH/USD");
export const BTC = assetIdFromSymbol("BTC/USD");
export const NVDA = assetIdFromSymbol("NVDA");

export function sortedAssets(...ids: Hex[]): Hex[] {
  return [...ids].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
}

export async function mine(chain: LocalChain): Promise<void> {
  await chain.testClient.mine({ blocks: 1 });
}

export async function now(chain: LocalChain): Promise<bigint> {
  return (await chain.publicClient.getBlock()).timestamp;
}

/** Moves chain time forward and mines a block. */
export async function warp(chain: LocalChain, seconds: number): Promise<void> {
  await chain.testClient.increaseTime({ seconds });
  await chain.testClient.mine({ blocks: 1 });
}

export async function pushPrice(chain: LocalChain, feed: Address, answer: bigint, updatedAt: bigint): Promise<void> {
  const w = chain.wallet(chain.seller);
  const hash = await w.writeContract({ address: feed, abi: mockFeedAbi, functionName: "push", args: [answer, updatedAt], chain: w.chain, account: chain.seller });
  await chain.publicClient.waitForTransactionReceipt({ hash });
}

export async function createChannel(
  chain: LocalChain,
  opts: { assets?: Hex[]; horizon?: number; period?: number; perDay?: number; maxSubs?: number; price?: bigint; fullPaySkill?: number } = {},
): Promise<bigint> {
  const w = chain.wallet(chain.seller);
  const { request, result } = await chain.publicClient.simulateContract({
    account: chain.seller,
    address: chain.deployment.callBook,
    abi: callBookAbi,
    functionName: "createChannel",
    args: [
      opts.assets ?? sortedAssets(ETH, BTC),
      opts.horizon ?? 3600,
      opts.period ?? 604800,
      opts.perDay ?? 96,
      opts.maxSubs ?? 50,
      opts.price ?? 25_000_000n,
      opts.fullPaySkill ?? 500_000,
      "https://assets.example/metadata/m.json",
      "0x1111111111111111111111111111111111111111111111111111111111111111",
    ],
  });
  await chain.publicClient.waitForTransactionReceipt({ hash: await w.writeContract(request) });
  return result;
}

export interface CommittedCall {
  callId: bigint;
  assetId: Hex;
  probUpBps: number;
  salt: Hex;
  plaintext: string;
}

/** Commits a call. The "ciphertext" is the plaintext bytes; tests decrypt it with an identity decryptor. */
export async function commitCall(chain: LocalChain, channelId: bigint, assetId: Hex, probUpBps: number): Promise<CommittedCall> {
  const salt = randomSalt();
  const commitment = computeCommitment({ chainId: 4663, callBook: chain.deployment.callBook, channelId, assetId, probUpBps, salt });
  const plaintext = encodePlaintext({ v: 1, channelId, assetId, probUpBps, salt });
  const ciphertext = `0x${Buffer.from(plaintext, "utf8").toString("hex")}` as Hex;
  const w = chain.wallet(chain.seller);
  const { request, result } = await chain.publicClient.simulateContract({
    account: chain.seller,
    address: chain.deployment.callBook,
    abi: callBookAbi,
    functionName: "commitCall",
    args: [channelId, commitment, ciphertext],
  });
  await chain.publicClient.waitForTransactionReceipt({ hash: await w.writeContract(request) });
  return { callId: result, assetId, probUpBps, salt, plaintext };
}

export async function subscribe(chain: LocalChain, channelId: bigint, price = 25_000_000n): Promise<bigint> {
  const w = chain.wallet(chain.buyer);
  const approve = await w.writeContract({ address: chain.deployment.usdg, abi: erc20Abi, functionName: "approve", args: [chain.deployment.escrow, price], chain: w.chain, account: chain.buyer });
  await chain.publicClient.waitForTransactionReceipt({ hash: approve });
  const { request, result } = await chain.publicClient.simulateContract({
    account: chain.buyer,
    address: chain.deployment.escrow,
    abi: escrowAbi,
    functionName: "subscribe",
    args: [channelId, `0x${"ab".repeat(32)}`, price],
  });
  await chain.publicClient.waitForTransactionReceipt({ hash: await w.writeContract(request) });
  return result;
}

export async function usdgBalance(chain: LocalChain, who: Address): Promise<bigint> {
  return chain.publicClient.readContract({ address: chain.deployment.usdg, abi: erc20Abi, functionName: "balanceOf", args: [who] });
}
