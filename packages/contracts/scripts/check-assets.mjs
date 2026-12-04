#!/usr/bin/env node
// Reads every entry in config/assets.4663.json from the chain and checks it before deployment:
// chain id, feed description and decimals, a recent latestRoundData(), and each token's symbol().
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RPC = process.argv[2] ?? "https://rpc.mainnet.chain.robinhood.com";
const MAX_AGE = { CRYPTO: 26 * 3600, STOCK: 4 * 86400 };
const ZERO = "0x0000000000000000000000000000000000000000";
const file = fileURLToPath(new URL("../config/assets.4663.json", import.meta.url));
const { assets } = JSON.parse(readFileSync(file, "utf8"));

let id = 0;
async function rpc(method, params) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
const word = (h, i) => h.slice(2 + i * 64, 2 + (i + 1) * 64);
function str(h) {
  const len = parseInt(word(h, 1), 16);
  return Buffer.from(h.slice(130, 130 + len * 2), "hex").toString("utf8");
}

const chainId = parseInt(await rpc("eth_chainId", []), 16);
if (chainId !== 4663) {
  console.error(`Wrong chain: ${chainId}, expected 4663`);
  process.exit(1);
}

const now = Math.floor(Date.now() / 1000);
const seen = new Set();
let failed = 0;
for (const a of assets) {
  const problems = [];
  if (seen.has(a.symbol)) problems.push("duplicate symbol");
  seen.add(a.symbol);
  const base = a.symbol.split("/")[0];
  try {
    const desc = str(await call(a.feed, "0x7284e416"));
    const decimals = parseInt(await call(a.feed, "0x313ce567"), 16);
    const round = await call(a.feed, "0xfeaf968c");
    const answer = BigInt(`0x${word(round, 1)}`);
    const age = now - parseInt(word(round, 3), 16);
    if (!desc.replace(/\s+/g, "").toUpperCase().includes(base.toUpperCase())) problems.push(`feed describes "${desc}"`);
    if (decimals === 0) problems.push("feed decimals are 0");
    if (answer <= 0n) problems.push("feed answer is not positive");
    if (age > MAX_AGE[a.class]) problems.push(`last update ${Math.round(age / 3600)} h ago`);
    let token = "-";
    if (a.contract !== ZERO) {
      token = str(await call(a.contract, "0x95d89b41"));
      if (a.class === "STOCK" && token !== a.symbol) problems.push(`token symbol is ${token}`);
    } else if (a.class === "STOCK") problems.push("a Stock Token entry needs its contract address");
    console.log(`${problems.length ? "FAIL" : "ok  "} ${a.symbol.padEnd(8)} ${desc.padEnd(24)} ${(Number(answer) / 10 ** decimals).toFixed(2).padStart(12)}  ${String(Math.round(age / 60)).padStart(5)} min  ${token}`);
  } catch (e) {
    problems.push(String(e.message ?? e));
    console.log(`FAIL ${a.symbol}`);
  }
  if (problems.length) {
    failed++;
    for (const p of problems) console.log(`     ${p}`);
  }
}
console.log(failed ? `\n${failed} of ${assets.length} entries failed.` : `\nAll ${assets.length} entries passed.`);
process.exit(failed ? 1 : 0);
