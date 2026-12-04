"use client";
import { LayoutGrid, Rows3 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { HORIZON_LABELS, HORIZONS, PERIOD_LABELS, PERIODS } from "@chronoseal/core";
import { Badge, Button, EmptyState, Field, Select, Skeleton, Table, THead, TH, TR, TD, formatBrier, formatHorizon, formatInt, formatPeriod, formatScore } from "@chronoseal/ui";
import { useAssets, useChannelList } from "@/lib/queries";
import type { Channel } from "@/lib/types";

const SORTS = [
  ["skill", "Skill"],
  ["calls", "Most calls"],
  ["revenue", "Seller revenue"],
  ["subscribers", "Subscribers"],
  ["price", "Price"],
  ["newest", "Newest"],
] as const;
const VERDICTS = [
  ["SKILL", "Skill"],
  ["NO_EVIDENCE_OF_SKILL", "No evidence of skill"],
  ["INSUFFICIENT", "Insufficient data"],
  ["NEGATIVE", "Negative"],
] as const;
const KEYS = ["asset", "horizon", "period", "verdict", "accepting", "sort"] as const;

/** Reads the filter state from the URL so a filtered list can be shared. */
export function filtersFromParams(p: URLSearchParams): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const k of KEYS) out[k] = p.get(k) || undefined;
  if (out.horizon && !(HORIZONS as readonly number[]).includes(Number(out.horizon))) out.horizon = undefined;
  if (out.period && !(PERIODS as readonly number[]).includes(Number(out.period))) out.period = undefined;
  if (out.verdict && !VERDICTS.some(([v]) => v === out.verdict)) out.verdict = undefined;
  if (out.accepting && out.accepting !== "true") out.accepting = undefined;
  if (out.sort && !SORTS.some(([v]) => v === out.sort)) out.sort = undefined;
  return out;
}

function Row({ c }: { c: Channel }) {
  const r = c.record;
  return (
    <TR interactive>
      <TD label="Channel">
        <Link href={`/channels/${c.channelId}`} className="font-semibold no-underline hover:underline">
          {c.name ?? `Channel ${c.channelId}`}
        </Link>
        <span className="block t-data-s text-ink-3">
          {c.assets.map((a) => a.symbol ?? "?").join(", ") || "—"}, {formatHorizon(c.horizonSeconds)}
        </span>
      </TD>
      <TD label="Verdict">
        <Badge variant={r.verdict} />
      </TD>
      <TD numeric label="Scored">
        {formatInt(r.callsResolved)}
      </TD>
      <TD numeric label="Mean Brier">
        {formatBrier(r.meanBrier)}
      </TD>
      <TD numeric label="Mean score">
        {formatScore(r.meanScore)}
      </TD>
      <TD numeric label="Price">
        {c.price.formatted} <span className="text-ink-3">/ {formatPeriod(c.periodSeconds)}</span>
      </TD>
      <TD numeric label="Seats">
        {c.retired ? "Retired" : !c.accepting ? "Closed" : `${c.activeSubscribers}/${c.maxSubscribers}`}
      </TD>
    </TR>
  );
}

function Card({ c }: { c: Channel }) {
  const r = c.record;
  const seats = c.maxSubscribers ? c.activeSubscribers / c.maxSubscribers : 0;
  return (
    <li>
      <Link href={`/channels/${c.channelId}`} className="panel group flex h-full flex-col gap-5 p-5 no-underline transition-[box-shadow,border-color] hover:border-rule-strong hover:[box-shadow:var(--shadow-2)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="block truncate text-[16px] font-semibold tracking-[-0.015em] text-ink">{c.name ?? `Channel ${c.channelId}`}</span>
            <span className="block truncate text-[13px] text-ink-3">by {c.sellerName ?? `${c.seller.slice(0, 6)}…${c.seller.slice(-4)}`}</span>
          </div>
          <Badge variant={r.verdict} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {c.assets.map((a) => (
            <span key={a.assetId} className="rounded-pill bg-paper-sunken px-2.5 py-1 text-[12.5px] font-medium text-ink-2">
              {a.symbol ?? "?"}
            </span>
          ))}
          <span className="rounded-pill bg-signal-soft px-2.5 py-1 text-[12.5px] font-medium text-signal-ink">{formatHorizon(c.horizonSeconds)} horizon</span>
        </div>
        <dl className="grid grid-cols-3 gap-3 border-t border-rule pt-4">
          <div>
            <dt className="text-[12.5px] text-ink-3">Mean score</dt>
            <dd className={`mt-1 font-mono text-[20px] font-medium tracking-[-0.03em] ${(r.meanScore ?? 0) < 0 ? "text-negative" : "text-ink"}`}>{formatScore(r.meanScore)}</dd>
          </div>
          <div>
            <dt className="text-[12.5px] text-ink-3">Mean Brier</dt>
            <dd className="mt-1 font-mono text-[20px] font-medium tracking-[-0.03em]">{formatBrier(r.meanBrier)}</dd>
          </div>
          <div>
            <dt className="text-[12.5px] text-ink-3">Scored</dt>
            <dd className="mt-1 font-mono text-[20px] font-medium tracking-[-0.03em]">{formatInt(r.callsResolved)}</dd>
          </div>
        </dl>
        <div className="mt-auto flex items-center gap-4">
          <span className="text-[14px] font-medium text-ink">
            {c.price.formatted} <span className="font-normal text-ink-3">USDG per {formatPeriod(c.periodSeconds)}</span>
          </span>
          <span className="ml-auto flex items-center gap-2 text-[12.5px] text-ink-3">
            {c.retired ? "Retired" : !c.accepting ? "Closed" : `${c.activeSubscribers}/${c.maxSubscribers} seats`}
            <span className="relative h-1.5 w-14 overflow-hidden rounded-pill bg-paper-sunken" aria-hidden>
              <span className="absolute inset-y-0 left-0 rounded-pill bg-ink-3" style={{ width: `${Math.min(100, seats * 100)}%` }} />
            </span>
          </span>
        </div>
      </Link>
    </li>
  );
}

export function ChannelsView() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const f = filtersFromParams(new URLSearchParams(params.toString()));
  const assets = useAssets();
  const q = useChannelList({ ...f, sort: f.sort ?? "skill" });
  const set = (k: (typeof KEYS)[number], v: string) => {
    const next = new URLSearchParams(params.toString());
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  };
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  const filtered = KEYS.some((k) => k !== "sort" && f[k]);
  const view = params.get("view") === "cards" ? "cards" : "table";
  const setView = (v: "cards" | "table") => {
    const next = new URLSearchParams(params.toString());
    if (v === "cards") next.set("view", "cards");
    else next.delete("view");
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  };

  return (
    <div className="flex flex-col gap-8">
      <form className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6" onSubmit={(e) => e.preventDefault()} aria-label="Filter channels">
        <Field label="Asset">
          {(id) => (
            <Select id={id} value={f.asset ?? ""} onChange={(e) => set("asset", e.target.value)}>
              <option value="">Any</option>
              {(assets.data?.data ?? [])
                .filter((a) => a.enabled && a.symbol)
                .map((a) => (
                  <option key={a.assetId} value={a.symbol!}>
                    {a.symbol}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label="Horizon">
          {(id) => (
            <Select id={id} value={f.horizon ?? ""} onChange={(e) => set("horizon", e.target.value)}>
              <option value="">Any</option>
              {HORIZONS.map((h) => (
                <option key={h} value={h}>
                  {HORIZON_LABELS[h]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Period">
          {(id) => (
            <Select id={id} value={f.period ?? ""} onChange={(e) => set("period", e.target.value)}>
              <option value="">Any</option>
              {PERIODS.map((p) => (
                <option key={p} value={p}>
                  {PERIOD_LABELS[p]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Verdict">
          {(id) => (
            <Select id={id} value={f.verdict ?? ""} onChange={(e) => set("verdict", e.target.value)}>
              <option value="">Any</option>
              {VERDICTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Seats">
          {(id) => (
            <Select id={id} value={f.accepting ?? ""} onChange={(e) => set("accepting", e.target.value)}>
              <option value="">Any</option>
              <option value="true">Accepting subscribers</option>
            </Select>
          )}
        </Field>
        <Field label="Sort">
          {(id) => (
            <Select id={id} value={f.sort ?? "skill"} onChange={(e) => set("sort", e.target.value === "skill" ? "" : e.target.value)}>
              {SORTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </form>

      <div className="flex items-center justify-between gap-4">
        <p className="t-body-s text-ink-2" aria-live="polite">
          {q.data ? `${rows.length}${q.hasNextPage ? "+" : ""} channel${rows.length === 1 ? "" : "s"}` : "\u00a0"}
        </p>
        <div role="group" aria-label="View" className="inline-flex gap-1 rounded-md bg-paper-sunken p-1">
          {(
            [
              ["table", "Table", <Rows3 key="t" size={15} strokeWidth={1.75} />],
              ["cards", "Cards", <LayoutGrid key="c" size={15} strokeWidth={1.75} />],
            ] as const
          ).map(([v, label, icon]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`flex h-8 items-center gap-1.5 rounded-sm px-3 t-body-s ${view === v ? "bg-paper-raised text-ink shadow-1" : "text-ink-2 hover:text-ink"}`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
      </div>

      {q.isPending ? (
        <Skeleton rows={6} />
      ) : q.isError ? (
        <EmptyState label="Channels unavailable" action={<Button variant="secondary" onClick={() => void q.refetch()}>Try again</Button>}>
          Couldn't reach chain data.
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState
          label={filtered ? "No channels match" : "No channels yet"}
          action={
            filtered ? (
              <Button variant="secondary" onClick={() => router.replace(pathname, { scroll: false })}>
                Clear filters
              </Button>
            ) : (
              <Link href="/sell" className="underline">
                Open the first channel
              </Link>
            )
          }
        >
          {filtered ? "Try fewer filters." : "Channels appear here as soon as they are created onchain."}
        </EmptyState>
      ) : (
        <>
          {view === "cards" ? (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {rows.map((c) => (
                <Card key={c.channelId} c={c} />
              ))}
            </ul>
          ) : (
          <Table caption="Channels">
            <THead>
              <TR>
                <TH>Channel</TH>
                <TH>Verdict</TH>
                <TH numeric>Scored</TH>
                <TH numeric>Mean Brier</TH>
                <TH numeric>Mean score</TH>
                <TH numeric>Price (USDG)</TH>
                <TH numeric>Seats</TH>
              </TR>
            </THead>
            <tbody>
              {rows.map((c) => (
                <Row key={c.channelId} c={c} />
              ))}
            </tbody>
          </Table>
          )}
          {q.hasNextPage ? (
            <Button variant="secondary" className="self-start" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
              {q.isFetchingNextPage ? "Loading…" : "Show more"}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
