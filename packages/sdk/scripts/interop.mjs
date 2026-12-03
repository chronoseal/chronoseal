// Cross-language helper (uses the built SDK and tlock-js):
//   node interop.mjs fixtures                 writes TypeScript-made ciphertexts for the Python tests
//   echo '{...}' | node interop.mjs tlock-open   opens a time-locked ciphertext with a beacon signature
//   echo '{...}' | node interop.mjs sealed-open  opens a sealed box with the secret sha256(seed)
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const require = createRequire(resolve(here, "../package.json"));
const { timelockDecrypt, defaultChainInfo } = require("tlock-js");
const sdk = await import(resolve(here, "../dist/index.js"));
const beacon = JSON.parse(readFileSync(resolve(root, "fixtures/tlock/quicknet-beacon.json"), "utf8"));

const offlineClient = (sig) => ({
  options: { disableBeaconVerification: true, noCache: true },
  chain: () => ({ baseUrl: "", info: async () => defaultChainInfo }),
  latest: async () => ({ round: beacon.round, signature: sig, randomness: beacon.randomness }),
  get: async (round) => ({ round, signature: sig, randomness: beacon.randomness }),
});

const input = () => JSON.parse(readFileSync(0, "utf8"));
const fixtureSecret = (seed) => `0x${createHash("sha256").update(seed).digest("hex")}`;
// tlock-js logs every beacon it receives; keep stdout for the result only.
console.log = () => undefined;
const cmd = process.argv[2];

if (cmd === "fixtures") {
  const plaintexts = [
    `{"assetId":"0x${"e".repeat(64)}","channelId":"12","probUpBps":7200,"salt":"0x${"1".repeat(64)}","v":1}`,
    "short",
    "x".repeat(1000),
  ];
  const tlock = [];
  for (const p of plaintexts) {
    const hex = await sdk.lockToRound(p, beacon.round);
    tlock.push({ plaintext: p, round: beacon.round, ciphertext: Buffer.from(hex.slice(2), "hex").toString("utf8") });
  }
  writeFileSync(
    resolve(root, "fixtures/tlock/from-typescript.json"),
    JSON.stringify({ description: "Time-locked by the TypeScript SDK (tlock-js) to the fixture beacon's round.", cases: tlock }, null, 2) + "\n",
  );
  // Keys are derived from a short label, so no key material is stored in the repository.
  const sealed = [];
  for (const [i, p] of plaintexts.slice(0, 2).entries()) {
    const seed = `sealed-box fixture ${i + 1}`;
    const pub = await sdk.deliveryPublicKey(fixtureSecret(seed));
    sealed.push({ seed, publicKey: pub, plaintext: p, ciphertext: await sdk.sealForSubscriber(pub, p) });
  }
  writeFileSync(
    resolve(root, "fixtures/sealed/from-typescript.json"),
    JSON.stringify({ description: "Sealed boxes made by the TypeScript SDK. Each delivery secret is sha256(seed).", cases: sealed }, null, 2) + "\n",
  );
} else if (cmd === "tlock-open") {
  const { ciphertext, signature } = input();
  process.stdout.write((await timelockDecrypt(ciphertext, offlineClient(signature))).toString("utf8"));
} else if (cmd === "sealed-open") {
  const { seed, ciphertext } = input();
  process.stdout.write(await sdk.openSealed(fixtureSecret(seed), ciphertext));
} else {
  console.error("usage: interop.mjs fixtures | tlock-open | sealed-open");
  process.exit(1);
}
