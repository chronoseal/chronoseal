"use client";
import Link from "next/link";
import { EmptyState, Hash, RuledList, formatBrier, formatPrice, formatScore, formatUtc, scorePoints, buttonClass } from "@chronoseal/ui";
import { explorer } from "@/lib/env";
import { useLatestResolvedCall } from "@/lib/queries";

/** The most recent resolved call with every piece of evidence linked to the chain. */
export function Receipts() {
  const { data: call, isPending, isError } = useLatestResolvedCall();
  if (isPending) return <div className="h-64 animate-pulse rounded-lg bg-paper-sunken" aria-hidden />;
  if (isError) return <EmptyState label="Receipt unavailable">Couldn't reach chain data. Try again shortly.</EmptyState>;
  if (!call || !call.revealed) return <EmptyState label="No resolved calls yet">The first scored call will appear here with its full proof.</EmptyState>;
  const r = call.revealed;
  return (
    <div className="panel flex flex-col gap-4 px-5 pb-5 pt-1">
      <RuledList
        items={[
          { term: "Call", value: <span className="t-data">#{call.callId}</span> },
          { term: "Fingerprint", value: <Hash value={call.commitment} href={explorer.tx(call.commitTx)} /> },
          { term: "Committed", value: <span className="t-data">{formatUtc(call.committedAt)}</span> },
          { term: "The call", value: <span className="t-data">{r.symbol ?? r.assetId}, {Math.round(r.probUp * 100)}% up</span> },
          { term: "Start price", value: <span className="t-data">{formatPrice(r.start?.answer, r.priceDecimals)} <span className="text-ink-3">round {r.start?.roundId ?? "—"}</span></span> },
          { term: "End price", value: <span className="t-data">{formatPrice(r.end?.answer, r.priceDecimals)} <span className="text-ink-3">round {r.end?.roundId ?? "—"}</span></span> },
          { term: "Outcome", value: <span className="t-data">{r.outcome === "UP" ? "▲ Up" : r.outcome === "DOWN" ? "▼ Down" : "—"}</span> },
          { term: "Brier", value: <span className="t-data">{formatBrier(r.brier)}</span> },
          { term: "Score", value: <span className="t-data">{formatScore(call.score === null ? null : scorePoints(call.score))}</span> },
          { term: "Resolved", value: call.resolveTx ? <Hash value={call.resolveTx} href={explorer.tx(call.resolveTx)} /> : <span className="t-data">—</span> },
        ]}
      />
      <Link href={`/calls/${call.callId}`} className={buttonClass("secondary", "md", "self-start")}>
        See this call
      </Link>
    </div>
  );
}
