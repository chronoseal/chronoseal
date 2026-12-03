import { x25519 } from "@noble/curves/ed25519.js";
import { hsalsa, secretbox } from "@noble/ciphers/salsa.js";
import { blake2b } from "@noble/hashes/blake2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { bytesToHex, hexToBytes, type Hex } from "viem";
import { ChronosealError, invalid } from "./errors.js";

/**
 * libsodium `crypto_box_seal`, byte-compatible with libsodium and PyNaCl's SealedBox:
 *   ephemeral X25519 key pair; nonce = BLAKE2b-24(epk || pk);
 *   key = HSalsa20(X25519(esk, pk), 0); output = epk || XSalsa20-Poly1305(key, nonce, m).
 */

const HEX32 = /^(0x)?[0-9a-fA-F]{64}$/;
const SIGMA = new Uint32Array([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);

function secretBytes(secret: string): Uint8Array {
  if (!HEX32.test(secret)) throw invalid("A delivery secret is 32 bytes of hex.");
  return hexToBytes((secret.startsWith("0x") ? secret : `0x${secret}`) as Hex);
}

const words = (b: Uint8Array) => new Uint32Array(new Uint8Array(b).buffer);

/** crypto_box_beforenm: HSalsa20 over the X25519 shared secret with an all-zero nonce. */
function boxKey(sk: Uint8Array, pk: Uint8Array): Uint8Array {
  const shared = x25519.getSharedSecret(sk, pk);
  if (shared.every((b) => b === 0)) throw invalid("Invalid delivery key.");
  const out = new Uint32Array(8);
  hsalsa(SIGMA, words(shared), new Uint32Array(4), out);
  return new Uint8Array(out.buffer);
}

function sealNonce(epk: Uint8Array, pk: Uint8Array): Uint8Array {
  const input = new Uint8Array(64);
  input.set(epk, 0);
  input.set(pk, 32);
  return blake2b(input, { dkLen: 24 });
}

/** A new X25519 delivery secret (32 bytes hex). Keep it private; its public key goes onchain. */
export async function generateDeliverySecret(): Promise<Hex> {
  return bytesToHex(x25519.utils.randomSecretKey());
}

/** The X25519 public key for a delivery secret, as the bytes32 stored with a subscription. */
export async function deliveryPublicKey(secret: string): Promise<Hex> {
  return bytesToHex(x25519.getPublicKey(secretBytes(secret)));
}

/** Sealed box to a subscription's delivery key; returns base64. Only the key holder can open it. */
export async function sealForSubscriber(deliveryKey: Hex, plaintext: string, ephemeralSecret: Uint8Array = randomBytes(32)): Promise<string> {
  const pk = hexToBytes(deliveryKey);
  if (pk.length !== 32) throw invalid("A delivery key is 32 bytes.");
  const epk = x25519.getPublicKey(ephemeralSecret);
  const boxed = secretbox(boxKey(ephemeralSecret, pk), sealNonce(epk, pk)).seal(new TextEncoder().encode(plaintext));
  const out = new Uint8Array(32 + boxed.length);
  out.set(epk, 0);
  out.set(boxed, 32);
  return Buffer.from(out).toString("base64");
}

/** Opens a sealed box with the subscriber's secret. */
export async function openSealed(secret: string, ciphertextB64: string): Promise<string> {
  const sk = secretBytes(secret);
  const pk = x25519.getPublicKey(sk);
  const bytes = new Uint8Array(Buffer.from(ciphertextB64, "base64"));
  try {
    if (bytes.length < 48) throw new Error("short");
    const epk = bytes.subarray(0, 32);
    const m = secretbox(boxKey(sk, epk), sealNonce(epk, pk)).open(bytes.subarray(32));
    return new TextDecoder("utf-8", { fatal: true }).decode(m);
  } catch {
    throw new ChronosealError("DECRYPT_FAILED", "This delivery could not be opened with your delivery secret.");
  }
}
