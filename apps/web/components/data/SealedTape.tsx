"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Countdown, cn, formatHorizon, formatScore } from "@chronoseal/ui";
import { useLatestCalls } from "@/lib/queries";
import type { Call } from "@/lib/types";

/** Share of the sealed time still to run, for the shrinking hatched bar. */
export function remainingShare(call: Pick<Call, "committedAt" | "opensAt">, now: number): number {
  const start = Date.parse(call.committedAt);
  const end = Date.parse(call.opensAt);
  if (end <= start) return 0;
  return Math.min(1, Math.max(0, (end - now) / (end - start)));
}

const score = (c: Call) => formatScore(c.score === null ? null : c.score / 1e6);

function Outcome({ call }: { call: Call }) {
  const r = call.revealed;
  if (call.status === "VOID") return <span className="t-data-s text-ink-3">Void, 0.00</span>;
  if (call.status === "UNREVEALED") return <span className="t-data-s text-negative">Never opened, {score(call)}</span>;
  if (!r) return null;
  const good = (call.score ?? 0) >= 0;
  return (
    <span className="flex items-center justify-end gap-2">
      <span className="t-data-s text-ink-2">
        {r.outcome === "UP" ? "▲" : "▼"} {Math.round(r.probUp * 100)}%
      </span>
      <span className={cn("rounded-pill px-2 py-0.5 t-data-s", good ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative")}>{score(call)}</span>
    </span>
  );
}

function Row({ call, now, fresh }: { call: Call; now: number; fresh: boolean }) {
  const sealed = call.status === "COMMITTED";
  const share = remainingShare(call, now);
  return (
    <li className={cn(fresh && "tape-enter")}>
      <Link href={`/calls/${call.callId}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-md px-3 py-3 no-underline transition-colors hover:bg-hover">
        <span className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-sm text-[13px]", sealed ? "hatch text-signal-ink" : "bg-dawn-soft text-[#b86a00]")}
          >
            {sealed ? "◆" : "◇"}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[14.5px] font-medium text-ink">{call.channel?.name ?? `Channel ${call.channelId}`}</span>
            <span className="block truncate t-data-s text-ink-3">
              #{call.callId}, {formatHorizon(call.channel?.horizonSeconds ?? 0)}
            </span>
          </span>
        </span>
        <span className="text-right">
          {sealed ? (
            <span className="flex flex-col items-end gap-1.5">
              <span className="text-[12.5px] text-ink-3">
                Opens in <Countdown to={call.opensAt} className="t-data-s text-ink" />
              </span>
              <span className="relative block h-1.5 w-24 overflow-hidden rounded-pill bg-paper-sunken" aria-hidden>
                <span className="absolute inset-y-0 left-0 rounded-pill bg-signal" style={{ width: `${share * 100}%` }} />
              </span>
            </span>
          ) : (
            <Outcome call={call} />
          )}
        </span>
      </Link>
    </li>
  );
}

/** The latest commitments, updated as they land. Sealed rows count down to opening; opened rows show their outcome. */
export function SealedTape({ rows = 6, className }: { rows?: number; className?: string }) {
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
  const sealedCount = calls.filter((c) => c.status === "COMMITTED").length;

  return (
    <section aria-labelledby="tape-label" className={cn("panel-raised overflow-hidden text-ink", className)}>
      <div className="flex items-center gap-2.5 border-b border-rule px-5 py-4">
        {calls.length > 0 ? <span aria-hidden className="live-dot inline-block h-2 w-2 rounded-pill bg-positive" /> : null}
        <h2 id="tape-label" className="text-[15px] font-semibold tracking-[-0.01em]">
          Latest calls
        </h2>
        <span className="ml-auto text-[13px] text-ink-3">{q.data ? `${sealedCount} sealed now` : ""}</span>
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <div className="p-2">
        {q.isPending ? (
          <ul aria-hidden>
            {Array.from({ length: rows }, (_, i) => (
              <li key={i} className="flex h-[60px] items-center gap-3 px-3">
                <span className="h-8 w-8 rounded-sm bg-paper-sunken" />
                <span className="h-3 w-40 rounded-pill bg-paper-sunken" />
                <span className="ml-auto h-3 w-20 rounded-pill bg-paper-sunken" />
              </li>
            ))}
          </ul>
        ) : q.isError ? (
          <p className="px-3 py-10 text-center t-body-s text-ink-2">Couldn't reach chain data. Retrying.</p>
        ) : calls.length === 0 ? (
          <p className="px-3 py-10 text-center t-body-s text-ink-2">The first call committed on Chronoseal will appear here within seconds of its block.</p>
        ) : (
          <ul>
            {calls.map((c, i) => (
              <div key={c.callId} className={cn(i >= 4 && "max-md:hidden")}>
                <Row call={c} now={now} fresh={fresh.has(c.callId)} />
              </div>
            ))}
          </ul>
        )}
      </div>
      <Link href="/channels" className="flex items-center justify-between border-t border-rule px-5 py-3 text-[13.5px] font-medium text-signal-ink no-underline hover:bg-hover">
        Browse every channel
        <span aria-hidden>→</span>
      </Link>
    </section>
  );
}
