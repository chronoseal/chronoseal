import { x25519 } from "@noble/curves/ed25519.js";
import { hsalsa, secretbox } from "@noble/ciphers/salsa.js";
import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes, keccak256, type Hex } from "viem";

/**
 * Opening side of libsodium's crypto_box_seal, for the browser (no Buffer). Byte-compatible with
 * the SDK and the Python client: nonce = BLAKE2b-24(epk || pk), key = HSalsa20(X25519(sk, epk), 0).
 */

const SIGMA = new Uint32Array([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);
const HEX32 = /^(0x)?[0-9a-fA-F]{64}$/;

export class DeliveryKeyError extends Error {}

function secretBytes(secret: string): Uint8Array {
  if (!HEX32.test(secret)) throw new DeliveryKeyError("A delivery secret is 32 bytes of hex.");
  return hexToBytes((secret.startsWith("0x") ? secret : `0x${secret}`) as Hex);
}

function boxKey(sk: Uint8Array, pk: Uint8Array): Uint8Array {
  const shared = x25519.getSharedSecret(sk, pk);
  if (shared.every((b) => b === 0)) throw new DeliveryKeyError("Invalid key.");
  const out = new Uint32Array(8);
  hsalsa(SIGMA, new Uint32Array(new Uint8Array(shared).buffer), new Uint32Array(4), out);
  return new Uint8Array(out.buffer);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The bytes32 public key registered with a subscription for this secret. */
export function deliveryPublicKey(secret: string): Hex {
  return bytesToHex(x25519.getPublicKey(secretBytes(secret)));
}

/** Opens one delivery; throws DeliveryKeyError when the secret doesn't match. */
export function openSealed(secret: string, ciphertextB64: string): string {
  const sk = secretBytes(secret);
  const pk = x25519.getPublicKey(sk);
  try {
    const bytes = fromBase64(ciphertextB64);
    if (bytes.length < 48) throw new Error("short");
    const epk = bytes.subarray(0, 32);
    const nonceIn = new Uint8Array(64);
    nonceIn.set(epk, 0);
    nonceIn.set(pk, 32);
    const m = secretbox(boxKey(sk, epk), blake2b(nonceIn, { dkLen: 24 })).open(bytes.subarray(32));
    return new TextDecoder("utf-8", { fatal: true }).decode(m);
  } catch {
    throw new DeliveryKeyError("This delivery can't be opened with your delivery key.");
  }
}

/** The fixed text a wallet signs to derive its delivery key. Changing it would orphan every derived key. */
export function deliveryKeyMessage(domain: string, chainId: number): string {
  return [
    "Chronoseal delivery key",
    "",
    "Signing this creates the private key that opens calls delivered to you.",
    `Only sign it on ${domain}. It does not send a transaction or cost gas.`,
    "",
    `Chain ID: ${chainId}`,
    "Version: 1",
  ].join("\n");
}

/** Delivery secret from a wallet signature over deliveryKeyMessage. Same wallet, same signature, same key. */
export function secretFromSignature(signature: Hex): Hex {
  if (!/^0x[0-9a-fA-F]{130,}$/.test(signature)) throw new DeliveryKeyError("Unexpected signature format.");
  return keccak256(signature);
}
