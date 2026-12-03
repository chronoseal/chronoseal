"use client";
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
        <Link href={`/channels/${c.channelId}`} className="font-semibold">
          {c.name ?? `Channel ${c.channelId}`}
        </Link>
        <span className="block t-data-s text-ink-3">
          {c.assets.map((a) => a.symbol ?? "?").join(" · ") || "—"} · {formatHorizon(c.horizonSeconds)}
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
