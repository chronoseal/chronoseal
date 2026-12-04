"use client";
import Link from "next/link";
import { useState } from "react";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQueryClient } from "@tanstack/react-query";
import { erc20Abi, parseEventLogs, type Address } from "viem";
import { useAccount, useReadContracts } from "wagmi";
import { escrowAbi, prepareSubscribe, robinhoodChain } from "@chronoseal/chain";
import { Button, Dialog, RuledList, formatAmount, formatBrier, formatHorizon, formatPeriod } from "@chronoseal/ui";
import { useDeliveryKey } from "@/lib/delivery-key";
import { useConfig } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { TX_LABEL, useTx } from "@/lib/tx";
import type { Channel } from "@/lib/types";

export type SubscribeStep = "connect" | "network" | "key" | "review" | "done";

/** Which step the buyer is on, from what is in place so far. */
export function subscribeStep(p: { connected: boolean; onChain: boolean; hasKey: boolean; subId: bigint | null }): SubscribeStep {
  if (p.subId !== null) return "done";
  if (!p.connected) return "connect";
  if (!p.onChain) return "network";
  if (!p.hasKey) return "key";
  return "review";
}

function KeyStep() {
  const dk = useDeliveryKey();
  const [paste, setPaste] = useState("");
  const [showImport, setShowImport] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <p className="t-body">
        Calls reach you encrypted. Your wallet signs a fixed message to make the key that opens them. No transaction, no gas. Sign the same message on
        another device to get the same key.
      </p>
      <Button onClick={() => void dk.derive()} disabled={dk.busy}>
        {dk.busy ? "Check your wallet…" : "Create my delivery key"}
      </Button>
      <button type="button" className="self-start t-body-s text-ink-2 underline" onClick={() => setShowImport((s) => !s)} aria-expanded={showImport}>
        Use a key from the command line instead
      </button>
      {showImport ? (
        <div className="flex gap-2">
          <input
            aria-label="Delivery secret (64 hex characters)"
            className="h-10 flex-1 rounded-md border border-rule-strong bg-paper-raised px-3 t-data-s"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="0x…"
            autoComplete="off"
            spellCheck={false}
          />
          <Button variant="secondary" onClick={() => dk.importSecret(paste)}>
            Use key
          </Button>
        </div>
      ) : null}
      {dk.error ? <p className="t-body-s text-negative" role="alert">{dk.error}</p> : null}
    </div>
  );
}

function ReviewStep({ c, onDone }: { c: Channel; onDone: (subId: bigint) => void }) {
  const cfg = useConfig();
  const dk = useDeliveryKey();
  const { address } = useAccount();
  const approveTx = useTx();
  const subTx = useTx();
  const [ack, setAck] = useState(false);
  const usdg = cfg.data?.contracts.usdg as Address | undefined;
  const escrow = cfg.data?.contracts.escrow as Address | undefined;
  const price = BigInt(c.price.raw);
  const reads = useReadContracts({
    allowFailure: false,
    query: { enabled: !!usdg && !!address && !!escrow, refetchInterval: 15_000 },
    contracts: [
      { chainId: robinhoodChain.id, address: usdg!, abi: erc20Abi, functionName: "balanceOf", args: [address!] },
      { chainId: robinhoodChain.id, address: usdg!, abi: erc20Abi, functionName: "allowance", args: [address!, escrow!] },
    ],
  });
  const [balance, allowance] = (reads.data ?? [null, null]) as [bigint | null, bigint | null];
  const short = balance !== null && balance < price;
  const needsApproval = allowance !== null && allowance < price;
  const busy = approveTx.busy || subTx.busy;

  const go = async () => {
    if (!usdg || !escrow || !dk.publicKey || !cfg.data) return;
    if (needsApproval) {
      const r = await approveTx.run(async (client, account) => {
        const { request } = await client.simulateContract({ account, address: usdg, abi: erc20Abi, functionName: "approve", args: [escrow, price] });
        return request as never;
      });
      if (!r) return;
      await reads.refetch();
    }
    const contracts = { callBook: cfg.data.contracts.callBook as Address, escrow };
    const receipt = await subTx.run((client, account) => prepareSubscribe(client, account, contracts, { channelId: BigInt(c.channelId), deliveryKey: dk.publicKey!, maxPrice: price }));
    if (!receipt) return;
    const [ev] = parseEventLogs({ abi: escrowAbi, eventName: "Subscribed", logs: receipt.logs });
    if (ev) onDone((ev.args as { subId: bigint }).subId);
  };

  const status = subTx.status !== "idle" ? subTx : approveTx;
  return (
    <div className="flex flex-col gap-5">
      <RuledList
        items={[
          { term: "Price", value: <span className="t-data">{c.price.formatted} USDG</span> },
          { term: "Period", value: <span className="t-data">{formatPeriod(c.periodSeconds)}, starting now</span> },
          { term: "Horizon", value: <span className="t-data">{formatHorizon(c.horizonSeconds)} per call</span> },
          { term: "Full pay at Brier", value: <span className="t-data">{formatBrier(c.fullPayBrier)}</span> },
          { term: "Your USDG", value: <span className="t-data">{balance === null ? "…" : `${formatAmount(balance, cfg.data?.usdgDecimals ?? 6)}`}</span> },
        ]}
      />
      <p className="t-body-s text-ink-2">
        The price goes into escrow. After the period, anyone can settle: the seller gets the share their calls earned, minus the protocol fee, and you get
        the rest back. {needsApproval ? "Your wallet will ask twice: once to allow exactly this amount, once to subscribe." : ""}
      </p>
      <label className="flex items-start gap-3 t-body-s">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--ink)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        <span>
          I understand calls are not advice, I may get back less than I pay, and I've read the{" "}
          <Link href="/legal/risk" className="underline" target="_blank">
            risk disclosure
          </Link>
          .
        </span>
      </label>
      {short ? <p className="t-body-s text-negative" role="alert">This wallet doesn't hold enough USDG for this subscription.</p> : null}
      {status.error ? <p className="t-body-s text-negative" role="alert">{status.error}</p> : null}
      {busy ? <p className="t-data-s text-ink-2" aria-live="polite">{TX_LABEL[status.status]}</p> : null}
      <Button variant="primary" disabled={!ack || short || busy || balance === null} onClick={() => void go()}>
        {needsApproval ? `Allow and subscribe for ${c.price.formatted} USDG` : `Subscribe for ${c.price.formatted} USDG`}
      </Button>
      <p className="t-data-s text-ink-3 break-all">Delivery key {dk.publicKey}</p>
    </div>
  );
}

export function SubscribeDialog({ c }: { c: Channel }) {
  const [open, setOpen] = useState(false);
  const [subId, setSubId] = useState<bigint | null>(null);
  const { isConnected, chainId } = useAccount();
  const { openConnectModal } = useConnectModal();
  const dk = useDeliveryKey();
  const session = useSession();
  const qc = useQueryClient();
  const step = subscribeStep({ connected: isConnected, onChain: chainId === robinhoodChain.id, hasKey: !!dk.secret, subId });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o && subId !== null) setSubId(null);
      }}
      title={`Subscribe to ${c.name ?? `channel ${c.channelId}`}`}
      description="Four steps: wallet, network, delivery key, then the subscription itself."
      trigger={<Button variant="primary" className="w-full">Subscribe</Button>}
    >
      {step === "connect" ? (
        <div className="flex flex-col gap-4">
          <p className="t-body">Connect the wallet that will pay and receive the calls.</p>
          <Button
            onClick={() => {
              // The wallet picker is its own modal; close this one so it can take focus.
              setOpen(false);
              openConnectModal?.();
            }}
          >
            Connect wallet
          </Button>
        </div>
      ) : step === "network" ? (
        <p className="t-body">Switch your wallet to Robinhood Chain using the banner at the top of the page, then come back here.</p>
      ) : step === "key" ? (
        <KeyStep />
      ) : step === "review" ? (
        <ReviewStep
          c={c}
          onDone={(id) => {
            setSubId(id);
            void qc.invalidateQueries({ queryKey: ["channel", c.channelId] });
            void qc.invalidateQueries({ queryKey: ["my"] });
          }}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="t-body">Subscription #{subId?.toString()} is active. Calls start arriving with the seller's next commit.</p>
          {session.ready ? null : (
            <Button variant="secondary" onClick={() => void session.signIn()} disabled={session.signingIn}>
              {session.signingIn ? "Check your wallet…" : "Sign in to read calls here"}
            </Button>
          )}
          <Link href="/app/inbox" className="underline">
            Open your inbox
          </Link>
        </div>
      )}
    </Dialog>
  );
}
