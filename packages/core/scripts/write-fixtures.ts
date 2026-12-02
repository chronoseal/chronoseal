/**
 * Writes the shared fixtures consumed by the TypeScript, Solidity and Python test suites.
 * Run with: pnpm --filter @chronoseal/core fixtures
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toBytes, type Hex } from "viem";
import {
  assetIdFromSymbol,
  computeCommitment,
  encodePlaintext,
  payoutFractionWad,
  scoreCall,
  settlementSplit,
} from "../src/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures");

function write(rel: string, data: unknown): void {
  const path = resolve(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

/** Deterministic pseudo-random sequence derived from keccak, so fixtures never change between runs. */
function seeded(label: string, i: number): bigint {
  return BigInt(keccak256(toBytes(`${label}:${i}`)));
}

// ---- scoring: single calls ----
const handPicked: Array<[number, bigint, bigint]> = [
  [7200, 100_000n, 101_000n],
  [7200, 100_000n, 99_000n],
  [3000, 250_000_000_000n, 251_000_000_000n],
  [5000, 1n, 2n],
  [100, 5_000n, 6_000n],
  [9900, 5_000n, 6_000n],
  [100, 6_000n, 5_000n],
  [9900, 6_000n, 5_000n],
  [6500, 42_000n, 42_000n],
];
const calls = handPicked.map(([p, s, e]) => ({ probUpBps: p, startAnswer: s, endAnswer: e }));
for (let i = 0; i < 40; i++) {
  const p = Number(100n + (seeded("p", i) % 9801n));
  const s = 1n + (seeded("s", i) % 10n ** 20n);
  const e = 1n + (seeded("e", i) % 10n ** 20n);
  calls.push({ probUpBps: p, startAnswer: s, endAnswer: i % 13 === 0 ? s : e });
}
write("scoring/calls.json", {
  description: "Single-call scoring cases. status: 2 = RESOLVED, 3 = VOID.",
  cases: calls.map((c) => {
    const r = scoreCall(c.probUpBps, c.startAnswer, c.endAnswer);
    return {
      probUpBps: c.probUpBps,
      startAnswer: c.startAnswer.toString(),
      endAnswer: c.endAnswer.toString(),
      status: r.status === "RESOLVED" ? 2 : 3,
      score: r.score.toString(),
    };
  }),
});

// ---- scoring: payouts and settlement ----
const payoutCases: Array<{ n: number; sumScore: bigint; fullPaySkill: number; minCalls: number; price: bigint; feeBps: number }> = [
  { n: 60, sumScore: 90_000_000n, fullPaySkill: 2_000_000, minCalls: 20, price: 25_000_000n, feeBps: 1000 },
  { n: 60, sumScore: 120_000_000n, fullPaySkill: 2_000_000, minCalls: 20, price: 25_000_000n, feeBps: 1000 },
  { n: 60, sumScore: 500_000_000n, fullPaySkill: 2_000_000, minCalls: 20, price: 25_000_000n, feeBps: 1000 },
  { n: 60, sumScore: -10_000_000n, fullPaySkill: 2_000_000, minCalls: 20, price: 25_000_000n, feeBps: 1000 },
  { n: 19, sumScore: 400_000_000n, fullPaySkill: 500_000, minCalls: 20, price: 25_000_000n, feeBps: 1000 },
  { n: 20, sumScore: 1n, fullPaySkill: 10_000_000, minCalls: 20, price: 1_000_000n, feeBps: 2000 },
  { n: 0, sumScore: 0n, fullPaySkill: 2_000_000, minCalls: 5, price: 7_777_777n, feeBps: 1000 },
  { n: 333, sumScore: 333_333_333n, fullPaySkill: 3_000_000, minCalls: 20, price: 99_999_999n, feeBps: 1500 },
];
for (let i = 0; i < 30; i++) {
  const n = Number(seeded("n", i) % 300n);
  const fps = Number(500_000n + (seeded("f", i) % 9_500_001n));
  const sum = (seeded("sum", i) % 4_000_000_000n) - 1_000_000_000n;
  const price = 1n + (seeded("price", i) % 10n ** 12n);
  const feeBps = Number(seeded("fee", i) % 2001n);
  payoutCases.push({ n, sumScore: sum, fullPaySkill: fps, minCalls: 20, price, feeBps });
}
write("scoring/payouts.json", {
  description: "Payout fraction and settlement split cases.",
  cases: payoutCases.map((c) => {
    const qWad = payoutFractionWad(c.n, c.sumScore, c.fullPaySkill, c.minCalls);
    const split = settlementSplit(c.price, qWad, c.feeBps);
    return {
      n: c.n,
      sumScore: c.sumScore.toString(),
      fullPaySkill: c.fullPaySkill,
      minCalls: c.minCalls,
      price: c.price.toString(),
      feeBps: c.feeBps,
      qWad: qWad.toString(),
      sellerAmount: split.sellerNet.toString(),
      feeAmount: split.fee.toString(),
      refundAmount: split.refund.toString(),
    };
  }),
});

// ---- commitments ----
const callBooks: Hex[] = [
  "0x1111111111111111111111111111111111111111",
  "0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f",
];
const symbols = ["ETH/USD", "BTC/USD", "NVDA", "TSLA"];
const commitments = [];
for (let i = 0; i < 24; i++) {
  const callBook = callBooks[i % callBooks.length] as Hex;
  const symbol = symbols[i % symbols.length] as string;
  const assetId = assetIdFromSymbol(symbol);
  const channelId = seeded("ch", i) % 2n ** 64n;
  const probUpBps = Number(100n + (seeded("pp", i) % 9801n));
  const salt = keccak256(toBytes(`salt:${i}`));
  const chainId = i % 3 === 0 ? 31337 : 4663;
  commitments.push({
    chainId,
    callBook,
    channelId: channelId.toString(),
    symbol,
    assetId,
    probUpBps,
    salt,
    plaintext: encodePlaintext({ v: 1, channelId, assetId, probUpBps, salt }),
    commitment: computeCommitment({ chainId, callBook, channelId, assetId, probUpBps, salt }),
  });
}
write("commitments/commitments.json", {
  description: "keccak256(abi.encode(chainId, callBook, channelId, assetId, probUpBps, salt)).",
  cases: commitments,
});

console.log("fixtures written");
