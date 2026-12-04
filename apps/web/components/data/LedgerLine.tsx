"use client";
import { formatInt } from "@chronoseal/ui";
import { useDaily, useStats } from "@/lib/queries";
import type { DailyStat } from "@/lib/types";
import { Sparkline } from "./Sparkline";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const num = (a: { raw: string; decimals: number }) => Number(a.raw) / 10 ** a.decimals;

/** Protocol totals, each with its last 30 days as a trend line. Zeros are shown as zeros. */
export function LedgerLine({ tone = "night" }: { tone?: "night" | "paper" }) {
  const { data, isError } = useStats();
  const now = Date.now();
  const daily = useDaily(iso(now - 30 * DAY), iso(now));
  const series = (f: (d: DailyStat) => number) => (daily.data?.data ?? []).map(f);
  const items: { k: string; v: string; unit?: string; s: number[] }[] = [
    { k: "Calls committed", v: data ? formatInt(data.calls) : "—", s: series((d) => d.callsCommitted) },
    { k: "Calls scored", v: data ? formatInt(data.callsResolved) : "—", s: series((d) => d.callsResolved) },
    { k: "Paid to sellers", v: data ? data.usdgPaidToSellers.formatted : "—", unit: "USDG", s: series((d) => num(d.usdgToSellers)) },
    { k: "Refunded to buyers", v: data ? data.usdgRefunded.formatted : "—", unit: "USDG", s: series((d) => num(d.usdgRefunded)) },
  ];
  const night = tone === "night";
  return (
    <div>
      <dl className={`grid grid-cols-2 overflow-hidden rounded-lg border lg:grid-cols-4 ${night ? "border-night-rule bg-white/[.035]" : "border-rule bg-paper-raised shadow-1"}`}>
        {items.map((it, i) => (
          <div key={it.k} className={`flex flex-col gap-3 p-5 ${i % 2 ? (night ? "border-l border-night-rule" : "border-l border-rule") : ""} ${i > 1 ? (night ? "max-lg:border-t max-lg:border-night-rule" : "max-lg:border-t max-lg:border-rule") : ""} ${i === 2 ? (night ? "lg:border-l lg:border-night-rule" : "lg:border-l lg:border-rule") : ""}`}>
            <dt className={`text-[13px] ${night ? "text-night-ink-2" : "text-ink-2"}`}>{it.k}</dt>
            <dd className="flex items-end justify-between gap-3">
              <span className="font-mono text-[26px] font-medium leading-none tracking-[-0.03em] tabular-nums md:text-[30px]">
                {it.v}
                {it.unit && data ? <span className={`ml-1.5 text-[13px] font-normal tracking-normal ${night ? "text-night-ink-2" : "text-ink-3"}`}>{it.unit}</span> : null}
              </span>
              <Sparkline values={it.s} label={`${it.k}, last 30 days`} tone={night ? "night" : "signal"} className="max-sm:hidden" />
            </dd>
          </div>
        ))}
      </dl>
      <p className={`mt-3 text-[12.5px] ${night ? "text-night-ink-2" : "text-ink-3"}`}>
        {isError ? "Totals unavailable right now." : data?.meta.indexedBlock ? `Indexed to block ${formatInt(data.meta.indexedBlock)}. Trend lines show the last 30 days.` : " "}
      </p>
    </div>
  );
}
