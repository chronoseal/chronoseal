// Writes src/abis.ts (and the Python client's abis.json) from the Foundry build artifacts.
// Run after `forge build` in packages/contracts.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../../contracts/out");
const items = [
  ["configAbi", "ChronosealConfig.sol/ChronosealConfig.json"],
  ["callBookAbi", "CallBook.sol/CallBook.json"],
  ["escrowAbi", "SubscriptionEscrow.sol/SubscriptionEscrow.json"],
  ["aggregatorProxyAbi", "IAggregator.sol/IAggregatorProxy.json"],
  ["aggregatorRoundAbi", "IAggregator.sol/IAggregatorRound.json"],
];
let ts = "// Written by scripts/gen-abis.mjs from the Foundry artifacts. Do not edit by hand.\n\n";
const py = {};
for (const [name, file] of items) {
  const abi = JSON.parse(readFileSync(resolve(out, file), "utf8")).abi;
  ts += `export const ${name} = ${JSON.stringify(abi, null, 2)} as const;\n\n`;
  py[name] = abi;
}
const erc20 = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ name: "", type: "bool" }] },
];
ts += `export const erc20Abi = ${JSON.stringify(erc20, null, 2)} as const;\n`;
py.erc20Abi = erc20;
writeFileSync(resolve(here, "../src/abis.ts"), ts);
writeFileSync(resolve(here, "../../../python/chronoseal/abis.json"), JSON.stringify(py) + "\n");
console.log("abis written");
