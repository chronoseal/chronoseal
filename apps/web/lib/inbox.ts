import { computeCommitment, decodePlaintext } from "@chronoseal/core";
import type { Hex } from "viem";
import type { DeliveryRow } from "./my";
import { openSealed } from "./sealed";

export type OpenedDelivery =
  | { ok: true; row: DeliveryRow; assetId: Hex; probUpBps: number; verified: boolean }
  | { ok: false; row: DeliveryRow; reason: "NO_CIPHERTEXT" | "WRONG_KEY" | "MALFORMED" };

/** Opens a delivery with the buyer's secret and checks it against the onchain fingerprint. */
export function openDelivery(row: DeliveryRow, secret: string, chainId: number, callBook: Hex): OpenedDelivery {
  if (!row.ciphertext) return { ok: false, row, reason: "NO_CIPHERTEXT" };
  let text: string;
  try {
    text = openSealed(secret, row.ciphertext);
  } catch {
    return { ok: false, row, reason: "WRONG_KEY" };
  }
  try {
    const pt = decodePlaintext(text);
    const verified =
      pt.channelId === BigInt(row.channelId) &&
      computeCommitment({ chainId, callBook, channelId: pt.channelId, assetId: pt.assetId, probUpBps: pt.probUpBps, salt: pt.salt }).toLowerCase() === row.commitment.toLowerCase();
    return { ok: true, row, assetId: pt.assetId, probUpBps: pt.probUpBps, verified };
  } catch {
    return { ok: false, row, reason: "MALFORMED" };
  }
}
