"use client";
import { useCallback, useState } from "react";
import type { Address, PublicClient } from "viem";
import { findEndSeq, getChannel, getSubscription, prepareAccumulate, prepareClosePeriod, prepareFinalize, type Contracts } from "@chronoseal/chain";
import { useTx } from "./tx";

export type SettleAction = "close" | "accumulate" | "finalize" | "settled";

/** The next escrow call for a subscription, mirroring the SDK's settle loop. */
export function nextSettleAction(sub: { state: string; cursor: bigint; endSeq: bigint }): SettleAction {
  if (sub.state === "SETTLED") return "settled";
  if (sub.state === "ACTIVE") return "close";
  if (sub.state === "ACCUMULATING" && sub.cursor === sub.endSeq) return "finalize";
  return "accumulate";
}

/** Settles a finished subscription, one transaction per step, until the escrow reports it settled. */
export function useSettle(contracts: Contracts | null, client: PublicClient | undefined) {
  const tx = useTx();
  const [step, setStep] = useState<SettleAction | null>(null);
  const settle = useCallback(
    async (subId: bigint): Promise<boolean> => {
      if (!contracts || !client) return false;
      for (let i = 0; i < 50; i++) {
        const sub = await getSubscription(client, contracts.escrow, subId);
        if (!sub) return false;
        const action = nextSettleAction(sub);
        setStep(action);
        if (action === "settled") return true;
        let endSeq = sub.endSeq;
        if (action === "accumulate" && sub.state !== "ACCUMULATING") {
          const ch = await getChannel(client, contracts.callBook, sub.channelId);
          endSeq = await findEndSeq(client, contracts.callBook, sub.channelId, sub.startSeq, ch!.callCount, sub.endTime);
        }
        const receipt = await tx.run((c, account) =>
          action === "close"
            ? prepareClosePeriod(c, account, contracts, subId)
            : action === "finalize"
              ? prepareFinalize(c, account, contracts, subId)
              : prepareAccumulate(c, account, contracts, subId, endSeq, 200),
        );
        if (!receipt) return false;
      }
      return false;
    },
    [contracts, client, tx],
  );
  return { settle, step, tx };
}

export const contractsFrom = (cfg: { contracts: { callBook: string; escrow: string } } | undefined): Contracts | null =>
  cfg ? { callBook: cfg.contracts.callBook as Address, escrow: cfg.contracts.escrow as Address } : null;
