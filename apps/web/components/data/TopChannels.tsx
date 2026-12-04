"use client";
import Link from "next/link";
import { Badge, formatHorizon, formatInt, formatPeriod, formatScore } from "@chronoseal/ui";
import { useChannels } from "@/lib/queries";
import type { Channel } from "@/lib/types";

/** Where the mean score sits between the worst and best channel shown, as a bar from the zero line. */
function ScoreBar({ v, max }: { v: number | null; max: number }) {
  if (v === null) return <span className="block h-1.5 w-full rounded-pill bg-paper-sunken" aria-hidden />;
  const share = Math.min(1, Math.abs(v) / (max || 1));
  return (
    <span className="relative block h-1.5 w-full overflow-hidden rounded-pill bg-paper-sunken" aria-hidden>
      <span className={`absolute inset-y-0 left-0 rounded-pill ${v >= 0 ? "bg-signal" : "bg-negative"}`} style={{ width: `${Math.max(4, share * 100)}%` }} />
    </span>
  );
}

function Row({ c, rank, max }: { c: Channel; rank: number; max: number }) {
  return (
    <li>
      <Link
        href={`/channels/${c.channelId}`}
        className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-md px-3 py-3.5 no-underline transition-colors hover:bg-hover md:grid-cols-[28px_minmax(0,1.6fr)_120px_minmax(0,1fr)_110px]"
      >
        <span className="font-mono text-[13px] text-ink-3 tabular-nums">{rank}</span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-medium text-ink">{c.name ?? `Channel ${c.channelId}`}</span>
          <span className="block truncate text-[13px] text-ink-3">
            {c.assets.map((a) => a.symbol ?? "?").join(", ")} over {formatHorizon(c.horizonSeconds)}, {formatInt(c.record.callsResolved)} scored
          </span>
        </span>
        <span className="max-md:hidden">
          <Badge variant={c.record.verdict} />
        </span>
        <span className="flex items-center gap-3 max-md:hidden">
          <ScoreBar v={c.record.meanScore} max={max} />
        </span>
        <span className="text-right">
          <span className={`block font-mono text-[15px] font-medium tabular-nums ${(c.record.meanScore ?? 0) < 0 ? "text-negative" : "text-ink"}`}>{formatScore(c.record.meanScore)}</span>
          <span className="block text-[12.5px] text-ink-3">
            {c.price.formatted} / {formatPeriod(c.periodSeconds)}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** The five channels with the strongest measured skill right now. */
export function TopChannels() {
  const q = useChannels({ sort: "skill", limit: 5 });
  const list = q.data?.data ?? [];
  const max = Math.max(0, ...list.map((c) => Math.abs(c.record.meanScore ?? 0)));
  return (
    <div className="panel overflow-hidden">
      <div className="hidden grid-cols-[28px_minmax(0,1.6fr)_120px_minmax(0,1fr)_110px] gap-x-4 border-b border-rule bg-paper-sunken/60 px-5 py-2.5 text-[12.5px] font-medium text-ink-2 md:grid">
        <span>#</span>
        <span>Channel</span>
        <span>Verdict</span>
        <span>Mean score</span>
        <span className="text-right">Score, price</span>
      </div>
      <ol className="p-2">
        {q.isPending
          ? Array.from({ length: 5 }, (_, i) => (
              <li key={i} className="flex h-[66px] items-center gap-4 px-3" aria-hidden>
                <span className="h-3 w-4 rounded-pill bg-paper-sunken" />
                <span className="h-3 w-48 rounded-pill bg-paper-sunken" />
                <span className="ml-auto h-3 w-16 rounded-pill bg-paper-sunken" />
              </li>
            ))
          : list.map((c, i) => <Row key={c.channelId} c={c} rank={i + 1} max={max} />)}
        {q.isError ? <li className="px-3 py-8 text-center t-body-s text-ink-2">Channel rankings are unavailable right now.</li> : null}
        {q.data && list.length === 0 ? <li className="px-3 py-8 text-center t-body-s text-ink-2">No channels have scored calls yet.</li> : null}
      </ol>
    </div>
  );
}
