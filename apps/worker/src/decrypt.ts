import { HttpCachingChain, HttpChainClient, timelockDecrypt, type ChainClient } from "tlock-js";
import { hexToBytes, type Hex } from "viem";

/** Opens a call's time-locked ciphertext. Returns undefined while the drand round is not yet published. */
export interface Decryptor {
  decrypt(ciphertext: Hex): Promise<string | undefined>;
}

/** drand quicknet public key; beacons are verified against it, so relays are untrusted. */
export const QUICKNET_PUBLIC_KEY =
  "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a";
export const QUICKNET_GENESIS = 1692803367;
export const QUICKNET_PERIOD = 3;

/** First drand quicknet round published at or after unix time `t`. */
export function roundAtOrAfter(t: number): number {
  if (t <= QUICKNET_GENESIS) return 1;
  return Math.ceil((t - QUICKNET_GENESIS) / QUICKNET_PERIOD) + 1;
}

/** Unix time at which a quicknet round is published. */
export function roundTimeOf(round: number): number {
  return QUICKNET_GENESIS + (round - 1) * QUICKNET_PERIOD;
}

/** The ciphertext as the armored text the seller SDK emitted (bytes are UTF-8 text). */
export function ciphertextText(ciphertext: Hex): string {
  return new TextDecoder().decode(hexToBytes(ciphertext));
}

/**
 * Reads the round from an age/tlock stanza ("-> tlock <round> <chainHash>").
 * Works on raw and on armored ciphertexts. Returns undefined when absent.
 */
export function parseTlockRound(ciphertext: Hex): bigint | undefined {
  let text = ciphertextText(ciphertext);
  const armored = /-----BEGIN AGE ENCRYPTED FILE-----([\s\S]*?)-----END AGE ENCRYPTED FILE-----/.exec(text);
  if (armored) {
    try {
      text = Buffer.from(armored[1]!.replace(/\s+/g, ""), "base64").toString("latin1");
    } catch {
      return undefined;
    }
  }
  const m = /-> tlock (\d+) ([0-9a-f]{64})/.exec(text);
  return m ? BigInt(m[1]!) : undefined;
}

/** Decrypts with tlock-js against drand quicknet, rotating through relays. */
export class TlockDecryptor implements Decryptor {
  private readonly clients: ChainClient[];

  constructor(relays: string[], chainHash: string) {
    const opts = { disableBeaconVerification: false, noCache: false, chainVerificationParams: { chainHash, publicKey: QUICKNET_PUBLIC_KEY } };
    this.clients = relays.map((r) => new HttpChainClient(new HttpCachingChain(`${r.replace(/\/$/, "")}/${chainHash}`, opts), opts));
  }

  async decrypt(ciphertext: Hex): Promise<string | undefined> {
    const round = parseTlockRound(ciphertext);
    if (round !== undefined && roundTimeOf(Number(round)) > Date.now() / 1000) return undefined;
    const text = ciphertextText(ciphertext);
    let lastError: unknown;
    for (const client of this.clients) {
      try {
        return (await timelockDecrypt(text, client)).toString("utf8");
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("drand unavailable");
  }
}
