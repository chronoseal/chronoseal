"use client";
import Link from "next/link";
import { useState } from "react";
import type { Hex } from "viem";
import { useQueryClient } from "@tanstack/react-query";
import { callBookAbi } from "@chronoseal/chain";
import { Badge, Button, Dialog, EmptyState, Field, Input, Skeleton, buttonClass, formatBrier, formatHorizon, formatInt, formatPercent, formatScore } from "@chronoseal/ui";
import { toUnits } from "@/components/data/payout";
import { useMyChannels, type MyChannel } from "@/lib/my";
import { useConfig } from "@/lib/queries";
import { TX_LABEL, useTx } from "@/lib/tx";

function useChannelWrite() {
  const cfg = useConfig();
  const tx = useTx();
  const qc = useQueryClient();
  const write = async (functionName: "setPrice" | "setAcceptingSubscribers" | "retire", args: readonly unknown[]) => {
    const r = await tx.run(async (c, account) => {
      const { request } = await c.simulateContract({ account, address: cfg.data!.contracts.callBook as Hex, abi: callBookAbi, functionName, args: args as never });
      return request as never;
    });
    if (r) await qc.invalidateQueries({ queryKey: ["my", "channels"] });
    return r !== null;
  };
  return { write, tx, ready: !!cfg.data };
}

function PriceDialog({ c }: { c: MyChannel }) {
  const { write, tx } = useChannelWrite();
  const cfg = useConfig();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(c.price.formatted.replace(/,/g, ""));
  const units = toUnits(v, cfg.data?.usdgDecimals ?? 6);
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Change price" description="Applies to new subscriptions only. Current subscribers keep the price they paid." trigger={<Button variant="ghost">Price</Button>}>
      <div className="flex flex-col gap-4">
        <Field label="New price (USDG per period)" error={units === null ? "Enter an amount like 25 or 12.50" : null}>
          {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} />}
        </Field>
        {tx.error ? <p className="t-body-s text-negative" role="alert">{tx.error}</p> : null}
        <Button disabled={units === null || units === 0n || tx.busy} onClick={() => void write("setPrice", [BigInt(c.channelId), units!]).then((ok) => ok && setOpen(false))}>
          {tx.busy ? TX_LABEL[tx.status] : "Set price"}
        </Button>
      </div>
    </Dialog>
  );
}

function RetireDialog({ c }: { c: MyChannel }) {
  const { write, tx } = useChannelWrite();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const name = c.name ?? `Channel ${c.channelId}`;
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={`Retire ${name}?`}
      description="This can't be undone. The channel stops taking calls and subscribers for good. Existing subscriptions run to the end of their period and settle as normal; the record stays public."
      trigger={<Button variant="ghost">Retire</Button>}
    >
      <div className="flex flex-col gap-4">
        <Field label={`Type ${c.channelId} to confirm`}>{(id) => <Input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />}</Field>
        {tx.error ? <p className="t-body-s text-negative" role="alert">{tx.error}</p> : null}
        <Button variant="signal" disabled={typed.trim() !== c.channelId || tx.busy} onClick={() => void write("retire", [BigInt(c.channelId)]).then((ok) => ok && setOpen(false))}>
          {tx.busy ? TX_LABEL[tx.status] : "Retire channel"}
        </Button>
      </div>
    </Dialog>
  );
}

function ChannelBlock({ c }: { c: MyChannel }) {
  const { write, tx } = useChannelWrite();
  const r = c.record;
  const d = c.delivery;
  return (
    <article className="border-t border-rule-strong py-6">
      <div className="flex flex-wrap items-baseline gap-3">
        <Link href={`/channels/${c.channelId}`} className="t-h4">
          {c.name ?? `Channel ${c.channelId}`}
        </Link>
        <span className="t-data-s text-ink-3">
          #{c.channelId} · {formatHorizon(c.horizonSeconds)} · {c.price.formatted} USDG
        </span>
        <Badge variant={r.verdict} />
        {c.retired ? <Badge variant="neutral">Retired</Badge> : !c.accepting ? <Badge variant="caution">Not accepting</Badge> : null}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-5">
        {[
          ["Scored calls", formatInt(r.callsResolved)],
          ["Mean score", formatScore(r.meanScore)],
          ["Mean Brier", formatBrier(r.meanBrier)],
          ["Open subscriptions", formatInt(d.openSubscriptions)],
          ["Delivered", d.expected ? `${formatPercent(d.completeness, 1)} (${d.delivered}/${d.expected})` : "—"],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="t-label text-ink-2">{k}</dt>
            <dd className="t-data">{v}</dd>
          </div>
        ))}
      </dl>
      {d.expected > d.delivered ? (
        <p className="mt-3 t-body-s text-negative">
          {d.expected - d.delivered} deliveries are missing. From the agent that holds this channel's journal, run{" "}
          <code className="t-code">chronoseal redeliver &lt;callId&gt;</code> for each missing call.
        </p>
      ) : null}
      {!c.retired ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <PriceDialog c={c} />
          <Button variant="ghost" disabled={tx.busy} onClick={() => void write("setAcceptingSubscribers", [BigInt(c.channelId), !c.accepting])}>
            {tx.busy ? TX_LABEL[tx.status] : c.accepting ? "Stop taking subscribers" : "Take subscribers again"}
          </Button>
          <RetireDialog c={c} />
          {tx.error ? <span className="t-body-s text-negative" role="alert">{tx.error}</span> : null}
        </div>
      ) : null}
    </article>
  );
}

export function Selling() {
  const q = useMyChannels();
  return (
    <section aria-labelledby="sell-h" className="flex flex-col gap-6">
      <h1 id="sell-h" className="t-h2">
        Selling
      </h1>
      <p className="t-body text-ink-2 measure">
        Channels are created and calls are committed by your agent with the SDK or the command line, which keeps the journal that proves each call. Here
        you can watch delivery and change the terms that only affect new subscribers.
      </p>
      {q.isPending ? (
        <Skeleton rows={4} />
      ) : q.isError ? (
        <EmptyState label="Channels unavailable">Couldn't load your channels. Try again shortly.</EmptyState>
      ) : q.data.data.length === 0 ? (
        <EmptyState
          label="No channels from this wallet"
          action={
            <Link href="/docs/sell/quickstart" className={buttonClass("primary")}>
              Seller quickstart
            </Link>
          }
        >
          Open one with <code className="t-code">chronoseal channel create</code>. It shows up here as soon as it's onchain.
        </EmptyState>
      ) : (
        <div>
          {q.data.data.map((c) => (
            <ChannelBlock key={c.channelId} c={c} />
          ))}
        </div>
      )}
    </section>
  );
}
