// Checks that the custom errors in the compiled contracts match packages/core/src/errors.ts exactly.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const contracts = ["ChronosealConfig", "CallBook", "SubscriptionEscrow"];
const external = new Set([
  "OwnableUnauthorizedAccount",
  "OwnableInvalidOwner",
  "SafeERC20FailedOperation",
  "SafeERC20FailedDecreaseAllowance",
  "ReentrancyGuardReentrantCall",
]);

const abiErrors = new Set();
for (const name of contracts) {
  const artifact = JSON.parse(readFileSync(resolve(here, `../out/${name}.sol/${name}.json`), "utf8"));
  for (const item of artifact.abi) if (item.type === "error" && !external.has(item.name)) abiErrors.add(item.name);
}

const source = readFileSync(resolve(here, "../../core/src/errors.ts"), "utf8");
const block = source.slice(source.indexOf("CONTRACT_ERROR_MESSAGES = {"), source.indexOf("} as const"));
const mapped = new Set([...block.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]));

const missingMessage = [...abiErrors].filter((e) => !mapped.has(e));
const unusedMessage = [...mapped].filter((e) => !abiErrors.has(e));
if (missingMessage.length || unusedMessage.length) {
  console.error("Contract errors and core messages differ.");
  if (missingMessage.length) console.error("  In contracts, missing a message:", missingMessage.join(", "));
  if (unusedMessage.length) console.error("  Message with no contract error:", unusedMessage.join(", "));
  process.exit(1);
}
console.log(`errors match: ${abiErrors.size} custom errors`);
