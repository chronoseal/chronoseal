"use client";
import { useState } from "react";
import { MIN_CALLS_DEFAULT, PROTOCOL_FEE_BPS_DEFAULT } from "@chronoseal/core";
import { Field, Input, SettlementBreakdown, formatPercent } from "@chronoseal/ui";
import { useConfig } from "@/lib/queries";
import { computePayout } from "./payout";

/** Try the settlement rule with your own numbers. Uses the live fee and minimum from the chain when available. */
export function PayoutCalculator() {
  const { data: cfg } = useConfig();
  const [price, setPrice] = useState("25");
  const [calls, setCalls] = useState("40");
  const [brier, setBrier] = useState("0.235");
  const [full, setFull] = useState("0.23");
  const feeBps = cfg?.params.feeBps ?? PROTOCOL_FEE_BPS_DEFAULT;
  const minCalls = cfg?.params.minCallsPerPeriod ?? MIN_CALLS_DEFAULT;
  const decimals = cfg?.usdgDecimals ?? 6;
  const r = computePayout({ price, calls: Number(calls), meanBrier: Number(brier), fullPayBrier: Number(full), minCalls, feeBps, decimals });

  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="grid grid-cols-2 gap-5">
        <Field label="Price (USDG)">{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
        <Field label="Calls scored">{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={calls} onChange={(e) => setCalls(e.target.value)} />}</Field>
        <Field label="Mean Brier">{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={brier} onChange={(e) => setBrier(e.target.value)} />}</Field>
        <Field label="Full-pay Brier">{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={full} onChange={(e) => setFull(e.target.value)} />}</Field>
        <p className="col-span-2 t-body-s text-ink-2">
          A coin flip scores 0.2500. Fee {(feeBps / 100).toFixed(1)}% of what the seller earns; minimum {minCalls} calls per period.
        </p>
      </div>
      <div aria-live="polite">
        {r ? (
          <>
            <p className="t-label text-ink-2">Seller earns</p>
            <p className="mt-2 t-display-l">{formatPercent(r.q, 1)}</p>
            <p className="mt-2 t-body-s text-ink-2">
              {r.belowMinimum ? `Fewer than ${minCalls} calls: the whole price goes back to the buyer.` : r.q >= 1 ? "At or better than the full-pay Brier: the seller keeps the full price." : r.q === 0 ? "No better than a coin flip: the buyer gets everything back." : "Paid in proportion to skill above a coin flip."}
            </p>
            <SettlementBreakdown className="mt-6" seller={r.seller} fee={r.fee} refund={r.refund} decimals={decimals} />
          </>
        ) : (
          <p className="t-body text-ink-2">Enter a price, a whole number of calls, a mean Brier between 0 and 1 and a full-pay Brier below 0.25.</p>
        )}
      </div>
    </div>
  );
}
