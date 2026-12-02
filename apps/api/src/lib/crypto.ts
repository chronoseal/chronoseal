import { createHash, createHmac, randomBytes } from "node:crypto";

/** Session tokens are 32 random bytes; only a peppered hash is stored. */
export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(pepperHex: string, token: string): string {
  return createHmac("sha256", Buffer.from(pepperHex, "hex")).update(token).digest("hex");
}

/** IP addresses are never stored; only HMAC-SHA256(IP_HASH_KEY, ip). */
export function hashIp(keyHex: string, ip: string): string {
  return createHmac("sha256", Buffer.from(keyHex, "hex")).update(ip).digest("hex");
}

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Single-use sign-in nonce: 24 alphanumeric characters. */
export function newNonce(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(24);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
