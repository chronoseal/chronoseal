import type { Hex } from "viem";
import { isValidProbability } from "./scoring.js";

/** The decoded content of a call, as carried inside the time-lock and sealed-box ciphertexts. */
export interface CallPlaintext {
  v: 1;
  channelId: bigint;
  assetId: Hex;
  probUpBps: number;
  salt: Hex;
}

export class PlaintextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlaintextError";
  }
}

const HEX32 = /^0x[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]{0,19})$/;
const UINT64_MAX = 2n ** 64n - 1n;

/**
 * Canonical JSON: keys sorted, no whitespace, lowercase hex, channelId as a decimal string.
 * {"assetId":"0x..","channelId":"12","probUpBps":7200,"salt":"0x..","v":1}
 */
export function encodePlaintext(p: CallPlaintext): string {
  validate(p);
  return (
    `{"assetId":"${p.assetId.toLowerCase()}","channelId":"${p.channelId.toString()}",` +
    `"probUpBps":${p.probUpBps},"salt":"${p.salt.toLowerCase()}","v":1}`
  );
}

export function decodePlaintext(text: string): CallPlaintext {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new PlaintextError("plaintext is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new PlaintextError("plaintext must be a JSON object");
  }
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).sort();
  if (keys.join(",") !== "assetId,channelId,probUpBps,salt,v") {
    throw new PlaintextError("plaintext must contain exactly assetId, channelId, probUpBps, salt, v");
  }
  if (o.v !== 1) throw new PlaintextError("unsupported plaintext version");
  if (typeof o.channelId !== "string" || !DECIMAL.test(o.channelId)) {
    throw new PlaintextError("channelId must be a decimal string");
  }
  const channelId = BigInt(o.channelId);
  if (channelId > UINT64_MAX) throw new PlaintextError("channelId must fit uint64");
  if (typeof o.assetId !== "string" || !HEX32.test(o.assetId.toLowerCase())) {
    throw new PlaintextError("assetId must be 0x-prefixed 32-byte hex");
  }
  if (typeof o.salt !== "string" || !HEX32.test(o.salt.toLowerCase())) {
    throw new PlaintextError("salt must be 0x-prefixed 32-byte hex");
  }
  if (typeof o.probUpBps !== "number" || !isValidProbability(o.probUpBps)) {
    throw new PlaintextError("probUpBps must be an integer between 100 and 9900");
  }
  return {
    v: 1,
    channelId,
    assetId: o.assetId.toLowerCase() as Hex,
    probUpBps: o.probUpBps,
    salt: o.salt.toLowerCase() as Hex,
  };
}

function validate(p: CallPlaintext): void {
  if (p.v !== 1) throw new PlaintextError("unsupported plaintext version");
  if (p.channelId < 0n || p.channelId > UINT64_MAX) throw new PlaintextError("channelId must fit uint64");
  if (!HEX32.test(p.assetId.toLowerCase())) throw new PlaintextError("assetId must be 32-byte hex");
  if (!HEX32.test(p.salt.toLowerCase())) throw new PlaintextError("salt must be 32-byte hex");
  if (!isValidProbability(p.probUpBps)) throw new PlaintextError("probUpBps out of range");
}
