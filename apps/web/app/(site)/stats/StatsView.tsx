"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState, Skeleton, Table, THead, TH, TR, TD, formatBrier, formatInt } from "@chronoseal/ui";
import { BarChart } from "@/components/data/BarChart";
import { LedgerLine } from "@/components/data/LedgerLine";
import { useChannels, useDaily, useStats } from "@/lib/queries";

const RANGES = [
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "1 year" },
] as const;

const day = (d: Date) => d.toISOString().slice(0, 10);
const usdg = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;

/** Fills missing UTC days with zeros so gaps read as quiet days, not as missing bars. */
export function fillDays<T extends { day: string }>(rows: T[], from: string, to: string): (T | null)[] {
  const byDay = new Map(rows.map((r) => [r.day.slice(0, 10), r]));
  const out: (T | null)[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(byDay.get(day(new Date(t))) ?? null);
  return out;
}

export function StatsView() {
  const [range, setRange] = useState<number>(30);
  const to = day(new Date());
  const from = day(new Date(Date.now() - (range - 1) * 86_400_000));
  const stats = useStats();
  const daily = useDaily(from, to);
  const top = useChannels({ sort: "revenue", limit: 20 });

  const chart = useMemo(() => {
    const rows = fillDays(daily.data?.data ?? [], from, to);
    const labels: string[] = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); labels.length < rows.length; t += 86_400_000) labels.push(day(new Date(t)));
    const dec = (r: (typeof rows)[number]) => r?.usdgToSellers.decimals ?? 6;
    return {
      labels,
      calls: rows.map((r) => r?.callsCommitted ?? 0),
      subs: rows.map((r) => r?.subscriptionsNew ?? 0),
      sellers: rows.map((r) => (r ? usdg(r.usdgToSellers.raw, dec(r)) : 0)),
      refunds: rows.map((r) => (r ? usdg(r.usdgRefunded.raw, dec(r)) : 0)),
    };
  }, [daily.data, from, to]);

  const money = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(v < 10 && v > 0 ? 2 : 0));

  return (
    <div className="flex flex-col gap-16">
      <LedgerLine tone="paper" />
      {stats.isError ? (
        <EmptyState label="Totals unavailable">Couldn't load the totals. Try again shortly.</EmptyState>
      ) : stats.data ? (
        <dl className="grid grid-cols-2 gap-6 md:grid-cols-4">
          {[
            ["Channels", formatInt(stats.data.channels)],
            ["Accepting subscribers", formatInt(stats.data.liveChannels)],
            ["Buyers", formatInt(stats.data.buyers)],
            ["Subscriptions", formatInt(stats.data.subscriptions)],
            ["Held in escrow", `${stats.data.usdgHeld.formatted} USDG`],
            ["Protocol fees", `${stats.data.usdgFees.formatted} USDG`],
          ].map(([k, v]) => (
            <div key={k} className="panel p-5">
              <dt className="t-label text-ink-2">{k}</dt>
              <dd className="mt-1 t-data-l">{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="flex flex-col gap-8">
        <div role="group" aria-label="Date range" className="inline-flex w-fit gap-1 rounded-md bg-paper-sunken p-1">
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              aria-pressed={range === r.days}
              onClick={() => setRange(r.days)}
              className={`h-8 rounded-sm px-3 t-body-s ${range === r.days ? "bg-paper-raised text-ink shadow-1" : "text-ink-2 hover:text-ink"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
        {daily.isError ? (
          <EmptyState label="Activity unavailable">Couldn't load daily figures. Try again shortly.</EmptyState>
        ) : !daily.data ? (
          <div role="status" aria-label="Loading activity">
            <Skeleton rows={4} />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
            <BarChart title="Calls committed per day" labels={chart.labels} series={[{ key: "calls", label: "Calls", color: "var(--chart-1)", values: chart.calls }]} />
            <BarChart title="New subscriptions per day" labels={chart.labels} series={[{ key: "subs", label: "Subscriptions", color: "var(--chart-1)", values: chart.subs }]} />
            <div className="lg:col-span-2">
              <BarChart
                title="Settled USDG per day"
                labels={chart.labels}
                format={money}
                series={[
                  { key: "sellers", label: "To sellers", color: "var(--chart-2)", values: chart.sellers },
                  { key: "refunds", label: "Refunded", color: "var(--chart-3)", values: chart.refunds },
                ]}
              />
            </div>
          </div>
        )}
      </div>

      <div>
        <h2 className="t-h3">Top channels by seller revenue</h2>
        <div className="mt-6">
          {top.isError ? (
            <EmptyState label="Channels unavailable">Couldn't load channels. Try again shortly.</EmptyState>
          ) : top.data && top.data.data.length === 0 ? (
            <EmptyState label="No channels yet">Channels appear here once they settle their first subscription.</EmptyState>
          ) : (
            <Table caption="Top 20 channels by seller revenue">
              <THead>
                <TR>
                  <TH>Channel</TH>
                  <TH numeric>Resolved</TH>
                  <TH numeric>Mean Brier</TH>
                  <TH numeric>Revenue</TH>
                  <TH numeric>Refunded</TH>
                </TR>
              </THead>
              <tbody>
                {(top.data?.data ?? []).map((c) => (
                  <TR key={c.channelId} interactive>
                    <TD label="Channel">
                      <Link href={`/channels/${c.channelId}`}>{c.name ?? `Channel ${c.channelId}`}</Link>
                    </TD>
                    <TD numeric label="Resolved">
                      {formatInt(c.record.callsResolved)}
                    </TD>
                    <TD numeric label="Mean Brier">
                      {formatBrier(c.record.meanBrier)}
                    </TD>
                    <TD numeric label="Revenue">
                      {c.record.sellerRevenue.formatted}
                    </TD>
                    <TD numeric label="Refunded">
                      {c.record.buyerRefunds.formatted}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </div>
    </div>
  );
}
