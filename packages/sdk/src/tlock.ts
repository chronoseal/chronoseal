import { HttpCachingChain, HttpChainClient, defaultChainInfo, timelockDecrypt, timelockEncrypt, type ChainClient } from "tlock-js";
import { Buffer } from "node:buffer";
import { bytesToHex, hexToBytes, type Hex } from "viem";
import { ChronosealError } from "./errors.js";

/** drand quicknet: beacons are checked against this key, so relays need not be trusted. */
export const QUICKNET = {
  chainHash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
  publicKey: defaultChainInfo.public_key,
  genesisTime: 1692803367,
  periodSeconds: 3,
} as const;

/** Seconds added after the horizon so a call can never open before its onchain horizon ends. */
export const OPEN_MARGIN_SECONDS = 30;

export function roundAtOrAfter(unixSeconds: number): number {
  if (unixSeconds <= QUICKNET.genesisTime) return 1;
  return Math.ceil((unixSeconds - QUICKNET.genesisTime) / QUICKNET.periodSeconds) + 1;
}

export function roundTime(round: number): number {
  return QUICKNET.genesisTime + (round - 1) * QUICKNET.periodSeconds;
}

/** The round a call committed now is locked to: first round at or after now + horizon + margin. */
export function lockRoundFor(nowSeconds: number, horizonSeconds: number): number {
  return roundAtOrAfter(nowSeconds + horizonSeconds + OPEN_MARGIN_SECONDS);
}

/** Encryption needs only the network's public parameters, so it works offline. */
const offlineClient = {
  options: { disableBeaconVerification: false, noCache: false },
  chain: () => ({ baseUrl: "", info: async () => defaultChainInfo }),
  latest: async () => {
    throw new Error("offline");
  },
  get: async () => {
    throw new Error("offline");
  },
} as unknown as ChainClient;

/** Time-locks text to a drand round. Returns the armored ciphertext as bytes for the contract. */
export async function lockToRound(plaintext: string, round: number): Promise<Hex> {
  const armored = await timelockEncrypt(round, Buffer.from(plaintext, "utf8"), offlineClient);
  return bytesToHex(new TextEncoder().encode(armored));
}

/** Reads the drand round from a ciphertext's tlock stanza. */
export function lockedRound(ciphertext: Hex): number | undefined {
  let text = new TextDecoder().decode(hexToBytes(ciphertext));
  const armored = /-----BEGIN AGE ENCRYPTED FILE-----([\s\S]*?)-----END AGE ENCRYPTED FILE-----/.exec(text);
  if (armored) text = Buffer.from(armored[1]!.replace(/\s+/g, ""), "base64").toString("latin1");
  const m = /-> tlock (\d+) ([0-9a-f]{64})/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** Opens time-locked calls once their round is published, trying each relay in turn. */
export class DrandOpener {
  private readonly clients: ChainClient[];
  constructor(relays: string[]) {
    const opts = { disableBeaconVerification: false, noCache: false, chainVerificationParams: { chainHash: QUICKNET.chainHash, publicKey: QUICKNET.publicKey } };
    this.clients = relays.map((r) => new HttpChainClient(new HttpCachingChain(`${r.replace(/\/$/, "")}/${QUICKNET.chainHash}`, opts), opts));
  }

  /** Undefined while the round is still in the future. */
  async open(ciphertext: Hex, nowSeconds = Date.now() / 1000): Promise<string | undefined> {
    const round = lockedRound(ciphertext);
    if (round !== undefined && roundTime(round) > nowSeconds) return undefined;
    const text = new TextDecoder().decode(hexToBytes(ciphertext));
    let last: unknown;
    for (const c of this.clients) {
      try {
        return (await timelockDecrypt(text, c)).toString("utf8");
      } catch (e) {
        last = e;
      }
    }
    throw new ChronosealError("DRAND_UNAVAILABLE", "No drand relay could open this call.", { cause: String(last) });
  }
}
