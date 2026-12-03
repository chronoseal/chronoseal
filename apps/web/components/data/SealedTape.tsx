"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Countdown, EmptyState, cn, formatHorizon, formatScore, shortHash } from "@chronoseal/ui";
import { useLatestCalls } from "@/lib/queries";
import type { Call } from "@/lib/types";

/** Share of the sealed time still to run, for the shrinking hatched bar. */
export function remainingShare(call: Pick<Call, "committedAt" | "opensAt">, now: number): number {
  const start = Date.parse(call.committedAt);
  const end = Date.parse(call.opensAt);
  if (end <= start) return 0;
  return Math.min(1, Math.max(0, (end - now) / (end - start)));
}

function Outcome({ call }: { call: Call }) {
  const r = call.revealed;
  if (call.status === "VOID") return <span className="t-data-s text-ink-3">VOID · 0.00</span>;
  if (call.status === "UNREVEALED") return <span className="t-data-s text-negative">UNOPENED · {formatScore(call.score === null ? null : call.score / 1e6)}</span>;
  if (!r) return null;
  const up = r.outcome === "UP";
  return (
    <span className={cn("t-data-s", (call.score ?? 0) >= 0 ? "text-positive" : "text-negative")}>
      {up ? "▲ UP" : "▼ DOWN"} {Math.round(r.probUp * 100)}% · {formatScore(call.score === null ? null : call.score / 1e6)}
    </span>
  );
}

function Row({ call, now, fresh }: { call: Call; now: number; fresh: boolean }) {
  const sealed = call.status === "COMMITTED";
  const share = remainingShare(call, now);
  return (
    <li className={cn("border-b border-rule", fresh && "tape-enter")}>
      <Link href={`/calls/${call.callId}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1 py-3 no-underline hover:bg-hover">
        <span className="t-data text-ink-2">#{call.callId}</span>
        <span className="t-data truncate">{shortHash(call.commitment)}</span>
        <span className="t-data-s text-right text-ink-2">
          {sealed ? (
            <>
              sealed <Countdown to={call.opensAt} />
            </>
          ) : (
            <Outcome call={call} />
          )}
        </span>
        <span className="col-span-2 t-data-s truncate text-ink-3">
          {call.channel?.name ?? `Channel ${call.channelId}`} · {formatHorizon(call.channel?.horizonSeconds ?? 0)}
        </span>
        <span className="relative h-2 w-24 justify-self-end overflow-hidden rounded-sm border border-rule" aria-hidden>
          {sealed ? <span className="hatch absolute inset-y-0 left-0" style={{ width: `${share * 100}%` }} /> : null}
        </span>
      </Link>
    </li>
  );
}

/** The latest commitments, live. Sealed rows count down to opening; resolved rows show their outcome. */
export function SealedTape({ rows = 8 }: { rows?: number }) {
  const q = useLatestCalls(rows);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef(new Set<string>());
  const [announce, setAnnounce] = useState("");
  const lastAnnounce = useRef(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (q.isError) {
      const t = setTimeout(() => void q.refetch(), 10_000);
      return () => clearTimeout(t);
    }
  }, [q.isError, q]);
  const calls = q.data?.data ?? [];
  const fresh = new Set(calls.filter((c) => seen.current.size > 0 && !seen.current.has(c.callId)).map((c) => c.callId));
  useEffect(() => {
    for (const c of calls) seen.current.add(c.callId);
    if (fresh.size && Date.now() - lastAnnounce.current > 10_000) {
      lastAnnounce.current = Date.now();
      setAnnounce(`${fresh.size} new call${fresh.size > 1 ? "s" : ""} committed.`);
    }
  });

  return (
    <section aria-labelledby="tape-label" className="border-t border-rule-strong">
      <div className="flex items-center gap-2 py-3">
        <span aria-hidden className="live-dot inline-block h-2 w-2 rounded-pill bg-signal" />
        <h2 id="tape-label" className="t-label">
          Live — calls sealed on Robinhood Chain
        </h2>
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {q.isPending ? (
        <ul aria-hidden>
          {Array.from({ length: rows }, (_, i) => (
            <li key={i} className="flex h-[62px] items-center gap-4 border-b border-rule">
              <span className="h-3 w-12 rounded-sm bg-paper-sunken" />
              <span className="h-3 w-40 rounded-sm bg-paper-sunken" />
              <span className="ml-auto h-3 w-20 rounded-sm bg-paper-sunken" />
            </li>
          ))}
        </ul>
      ) : q.isError ? (
        <EmptyState label="Tape unavailable">Couldn't reach chain data. Retrying.</EmptyState>
      ) : calls.length === 0 ? (
        <EmptyState label="No calls yet">The first call committed on Chronoseal will appear here within seconds of its block.</EmptyState>
      ) : (
        <ul>
          {calls.map((c, i) => (
            <div key={c.callId} className={cn(i >= 5 && "max-md:hidden")}>
              <Row call={c} now={now} fresh={fresh.has(c.callId)} />
            </div>
          ))}
        </ul>
      )}
    </section>
  );
}
