"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { usePublicClient } from "wagmi";
import { escrowAbi, robinhoodChain } from "@chronoseal/chain";
import { Badge, Button, Countdown, EmptyState, Hash, Skeleton, Table, THead, TH, TR, TD, buttonClass, formatPercent, formatUtc } from "@chronoseal/ui";
import { useQueryClient } from "@tanstack/react-query";
import { explorer } from "@/lib/env";
import { useDeliveryKey } from "@/lib/delivery-key";
import { useMySubscriptions, type MySubscription } from "@/lib/my";
import { useChannel, useConfig } from "@/lib/queries";
import { contractsFrom, useSettle } from "@/lib/settle";
import { TX_LABEL, useTx } from "@/lib/tx";

const STATE_TEXT: Record<MySubscription["state"], string> = {
  ACTIVE: "Active",
  CLOSED: "Period ended",
  ACCUMULATING: "Counting calls",
  SETTLED: "Settled",
};

function ChannelName({ id }: { id: string }) {
  const q = useChannel(id);
  return (
    <Link href={`/channels/${id}`} className="font-semibold">
      {q.data?.name ?? `Channel ${id}`}
    </Link>
  );
}

function Actions({ s, now }: { s: MySubscription; now: number }) {
  const cfg = useConfig();
  const client = usePublicClient({ chainId: robinhoodChain.id });
  const dk = useDeliveryKey();
  const qc = useQueryClient();
  const { settle, step, tx } = useSettle(contractsFrom(cfg.data), client);
  const keyTx = useTx();
  const ended = Date.parse(s.endTime) <= now;
  const keyMismatch = s.state === "ACTIVE" && dk.publicKey !== null && dk.publicKey.toLowerCase() !== s.deliveryKey.toLowerCase();
  const refresh = () => void qc.invalidateQueries({ queryKey: ["my"] });

  if (s.state === "SETTLED") {
    return s.settlement?.settleTx ? <Hash value={s.settlement.settleTx} href={explorer.tx(s.settlement.settleTx)} label="Settlement transaction" /> : <span className="t-data-s text-ink-3">Settled</span>;
  }
  return (
    <div className="flex flex-col items-end gap-2">
      {ended ? (
        <Button variant="secondary" disabled={tx.busy} onClick={() => void settle(BigInt(s.subId)).then(refresh)}>
          {tx.busy ? `Settling (${step})…` : "Settle"}
        </Button>
      ) : null}
      {keyMismatch ? (
        <Button
          variant="ghost"
          disabled={keyTx.busy}
          onClick={() =>
            void keyTx
              .run(async (c, account) => {
                const { request } = await c.simulateContract({
                  account,
                  address: cfg.data!.contracts.escrow as Hex,
                  abi: escrowAbi,
                  functionName: "setDeliveryKey",
                  args: [BigInt(s.subId), dk.publicKey!],
                });
                return request as never;
              })
              .then(refresh)
          }
        >
          {keyTx.busy ? TX_LABEL[keyTx.status] : "Use my current key"}
        </Button>
      ) : null}
      {tx.error || keyTx.error ? <span className="max-w-[28ch] text-right t-body-s text-negative" role="alert">{tx.error ?? keyTx.error}</span> : null}
    </div>
  );
}

export function Subscriptions() {
  const q = useMySubscriptions();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (q.isPending) return <Skeleton rows={4} />;
  if (q.isError) return <EmptyState label="Subscriptions unavailable">Couldn't load your subscriptions. Try again shortly.</EmptyState>;
  const subs = q.data;
  return (
    <section aria-labelledby="subs-h" className="flex flex-col gap-6">
      <h1 id="subs-h" className="t-h2">
        Subscriptions
      </h1>
      {subs.length === 0 ? (
        <EmptyState
          label="No subscriptions yet"
          action={
            <Link href="/channels" className={buttonClass("primary")}>
              Browse channels
            </Link>
          }
        >
          Subscribe to a channel and its calls will arrive in your inbox.
        </EmptyState>
      ) : (
        <Table caption="Your subscriptions">
          <THead>
            <TR>
              <TH>Channel</TH>
              <TH>Status</TH>
              <TH>Period</TH>
              <TH numeric>Calls</TH>
              <TH numeric>Seller earns</TH>
              <TH numeric>Back to you</TH>
              <TH numeric>
                <span className="sr-only">Actions</span>
              </TH>
            </TR>
          </THead>
          <tbody>
            {subs.map((s) => {
              const final = s.settlement;
              return (
                <TR key={s.subId}>
                  <TD label="Channel">
                    <ChannelName id={s.channelId} />
                    <span className="block t-data-s text-ink-3">
                      #{s.subId} · {s.price.formatted} USDG
                    </span>
                  </TD>
                  <TD label="Status">
                    <Badge variant={s.state === "SETTLED" ? "neutral" : s.state === "ACTIVE" ? "positive" : "caution"}>{STATE_TEXT[s.state]}</Badge>
                  </TD>
                  <TD label="Period" className="t-data-s">
                    {s.state === "ACTIVE" && Date.parse(s.endTime) > now ? (
                      <>
                        ends in <Countdown to={s.endTime} />
                      </>
                    ) : (
                      `ended ${formatUtc(s.endTime)}`
                    )}
                  </TD>
                  <TD numeric label="Calls">
                    {s.callsResolved}/{s.callsInWindow}
                    <span className="block t-data-s text-ink-3">{s.deliveriesReceived} delivered</span>
                  </TD>
                  <TD numeric label="Seller earns">
                    {formatPercent(final ? final.q : s.projected.q)}
                    <span className="block t-data-s text-ink-3">{final ? "final" : "so far"}</span>
                  </TD>
                  <TD numeric label="Back to you">
                    {(final ?? s.projected).refundAmount.formatted}
                  </TD>
                  <TD numeric label="Actions">
                    <Actions s={s} now={now} />
                  </TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      )}
      <p className="t-body-s text-ink-2 measure">
        Until settlement the split is a projection from the calls scored so far. Fewer than the minimum calls in a period means a full refund.
      </p>
    </section>
  );
}
