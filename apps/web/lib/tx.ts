"use client";
import { useCallback, useState } from "react";
import { customErrorName, robinhoodChain, type PreparedRequest } from "@chronoseal/chain";
import type { Hex, PublicClient, TransactionReceipt } from "viem";
import { useAccount, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import { env, PREVIEW_WALLET_TEXT } from "./env";

/** Plain-language reasons for the contracts' custom errors. */
export const ERROR_TEXT: Record<string, string> = {
  PriceAboveMax: "The channel's price went up since you opened this. Review the new price.",
  ChannelFull: "Every seat in this channel is taken.",
  NotAccepting: "This channel isn't accepting subscribers right now.",
  ChannelIsRetired: "This channel has been retired.",
  ChannelNotFound: "This channel doesn't exist.",
  InvalidDeliveryKey: "The delivery key is missing or invalid.",
  NotBuyer: "Only the subscriber can do this.",
  NotSeller: "Only the channel's seller can do this.",
  TooEarly: "The subscription period hasn't ended yet.",
  CallNotFinal: "Some calls in the period aren't scored yet. Settlement is possible once each is resolved, voided or expired.",
  NotAccumulated: "The calls in this period haven't all been counted yet.",
  AlreadySettled: "This subscription is already settled.",
  NotActive: "This subscription isn't active.",
  ParamOutOfBounds: "A value is outside the allowed range.",
  InvalidChannelTerms: "Those channel terms aren't allowed.",
};

export function explainTxError(e: unknown): string {
  const name = customErrorName(e);
  if (name) return ERROR_TEXT[name] ?? `The contract refused this transaction (${name}).`;
  const msg = e instanceof Error ? e.message : String(e);
  if (/user rejected|denied|rejected the request/i.test(msg)) return "You cancelled the transaction in your wallet.";
  if (/insufficient funds/i.test(msg)) return "Not enough ETH in this wallet to pay for gas.";
  if (/exceeds balance|transfer amount exceeds/i.test(msg)) return "Not enough USDG in this wallet.";
  return "The transaction failed. Nothing was charged except any gas already spent.";
}

export type TxStatus = "idle" | "switching" | "preparing" | "signing" | "confirming" | "done" | "error";

/**
 * Runs one contract write: switch to Robinhood Chain if needed, simulate (so reverts are explained
 * before signing), ask the wallet to sign, then wait for the receipt.
 */
export function useTx() {
  const { address, chainId } = useAccount();
  const publicClient = usePublicClient({ chainId: robinhoodChain.id });
  const { data: wallet } = useWalletClient({ chainId: robinhoodChain.id });
  const { switchChainAsync } = useSwitchChain();
  const [status, setStatus] = useState<TxStatus>("idle");
  const [hash, setHash] = useState<Hex | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (prepare: (client: PublicClient, account: `0x${string}`) => Promise<PreparedRequest>): Promise<TransactionReceipt | null> => {
      if (env.preview) {
        setError(PREVIEW_WALLET_TEXT);
        setStatus("error");
        return null;
      }
      if (!address || !publicClient) return null;
      setError(null);
      setHash(null);
      try {
        if (chainId !== robinhoodChain.id) {
          setStatus("switching");
          await switchChainAsync({ chainId: robinhoodChain.id });
        }
        setStatus("preparing");
        const request = await prepare(publicClient as PublicClient, address);
        if (!wallet) throw new Error("Wallet not ready");
        setStatus("signing");
        const h = await wallet.writeContract(request as never);
        setHash(h);
        setStatus("confirming");
        const receipt = await publicClient.waitForTransactionReceipt({ hash: h });
        if (receipt.status !== "success") throw new Error("reverted");
        setStatus("done");
        return receipt;
      } catch (e) {
        setError(explainTxError(e));
        setStatus("error");
        return null;
      }
    },
    [address, chainId, publicClient, wallet, switchChainAsync],
  );

  const reset = useCallback(() => {
    setStatus("idle");
    setError(null);
    setHash(null);
  }, []);

  return { run, status, hash, error, reset, busy: status === "switching" || status === "preparing" || status === "signing" || status === "confirming" };
}

export const TX_LABEL: Record<TxStatus, string> = {
  idle: "",
  switching: "Switching to Robinhood Chain…",
  preparing: "Checking the transaction…",
  signing: "Confirm in your wallet…",
  confirming: "Waiting for the block…",
  done: "Confirmed",
  error: "",
};
