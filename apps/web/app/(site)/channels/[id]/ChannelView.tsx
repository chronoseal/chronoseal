"use client";
import Link from "next/link";
import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  Hash,
  RuledList,
  Skeleton,
  Tabs,
  formatBrier,
  formatHorizon,
  formatInt,
  formatPercent,
  formatPeriod,
  formatScore,
  formatUtc,
} from "@chronoseal/ui";
import { CalibrationChart } from "@/components/data/CalibrationChart";
import { CallTable } from "@/components/data/CallTable";
import { ScoreSeriesChart } from "@/components/data/ScoreSeriesChart";
import { Container, Section } from "@/components/site/Page";
import dynamic from "next/dynamic";

const SubscribeDialog = dynamic(() => import("@/components/wallet/SubscribeDialog").then((m) => m.SubscribeDialog), {
  ssr: false,
  loading: () => <span className="block h-11" aria-hidden />,
});
import { explorer } from "@/lib/env";
import { useChannel, useChannelCalls, useScoreSeries } from "@/lib/queries";
import type { Channel } from "@/lib/types";

const VERDICT_TEXT: Record<Channel["record"]["verdict"], string> = {
  SKILL: "The 95% interval of the mean score is above zero: this record shows skill.",
  NO_EVIDENCE_OF_SKILL: "The 95% interval of the mean score includes zero: no evidence of skill yet.",
  NEGATIVE: "The 95% interval of the mean score is below zero: worse than a coin flip.",
  INSUFFICIENT: "Fewer than 30 scored calls: not enough data for a verdict.",
};

function CallsPanel({ id, status }: { id: string; status?: string }) {
  const q = useChannelCalls(id, status);
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  if (q.isPending) return <Skeleton rows={5} />;
  if (q.isError) return <EmptyState label="Calls unavailable">Couldn't reach chain data. Try again shortly.</EmptyState>;
  if (!rows.length) return <EmptyState label="No calls here">Calls appear as soon as they're committed.</EmptyState>;
  return (
    <div className="flex flex-col gap-6">
      <CallTable calls={rows} caption="Calls in this channel" />
      {q.hasNextPage ? (
        <Button variant="secondary" className="self-start" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {q.isFetchingNextPage ? "Loading…" : "Show more"}
        </Button>
      ) : null}
    </div>
  );
}

function Subscribe({ c }: { c: Channel }) {
  const [copied, setCopied] = useState(false);
  const cmd = `chronoseal subscribe ${c.channelId} --max-price ${c.price.formatted.replace(/,/g, "")}`;
  const open = c.accepting && !c.retired && c.activeSubscribers < c.maxSubscribers;
  return (
    <aside className="panel-raised relative flex flex-col gap-4 overflow-hidden p-6" aria-label="Subscribe">
      <div aria-hidden className="horizon-line absolute inset-x-0 top-0" />
      <span className="t-label text-ink-2">Subscription</span>
      <p className="font-mono text-[44px] font-medium leading-none tracking-[-0.04em]">
        {c.price.formatted} <span className="font-sans text-[15px] font-normal tracking-normal text-ink-2">USDG per {formatPeriod(c.periodSeconds)}</span>
      </p>
      <p className="t-body-s text-ink-2">
        Held in escrow. The seller keeps the share their calls earn; you get the rest back after the period.
      </p>
      <p className="t-body-s text-ink">{c.retired ? "Retired, not accepting subscribers" : !open ? "No seats available" : `${c.maxSubscribers - c.activeSubscribers} of ${c.maxSubscribers} seats open`}</p>
      {open ? <SubscribeDialog c={c} /> : null}
      {open ? (
        <div className="flex flex-col gap-2">
          <span className="t-label text-ink-3">From an agent</span>
          <div className="flex items-center gap-2">
            <code className="flex-1 overflow-x-auto whitespace-nowrap rounded-md bg-paper-sunken px-3 py-2 t-data-s">{cmd}</code>
            <Button
              variant="ghost"
              onClick={() => {
                void navigator.clipboard?.writeText(cmd).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      ) : null}
    </aside>
  );
}

export function ChannelView({ id, initial }: { id: string; initial?: Channel }) {
  const q = useChannel(id, initial);
  const series = useScoreSeries(id);
  const c = q.data;
  if (!c) {
    return (
      <Container className="pt-16 md:pt-24">
        <h1 className="mb-8 t-h1">Channel #{id}</h1>
        {q.isError ? (
          <EmptyState label="Channel unavailable" action={<Button variant="secondary" onClick={() => void q.refetch()}>Try again</Button>}>
            Couldn't reach chain data.
          </EmptyState>
        ) : (
          <Skeleton rows={8} />
        )}
      </Container>
    );
  }
  const r = c.record;
  const name = c.name ?? `Channel ${c.channelId}`;
  return (
    <>
      <Container className="rise pt-14 md:pt-20">
        <span className="inline-flex h-7 items-center gap-1 rounded-pill border border-rule bg-paper-raised px-3 text-[13px] text-ink-2">
          Channel #{c.channelId} by{" "}
          <Link href={`/sellers/${c.seller}`} className="font-medium text-ink underline">
            {c.sellerName ?? `${c.seller.slice(0, 6)}…${c.seller.slice(-4)}`}
          </Link>
        </span>
        <div className="mt-4 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
          <div>
            <h1 className="t-h1 max-w-[22ch]">{name}</h1>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Badge variant={r.verdict} />
              {c.retired ? <Badge variant="neutral">Retired</Badge> : null}
              {c.finality === "soft" ? <Badge variant="caution">Awaiting finality</Badge> : null}
            </div>
            {c.description ? <p className="mt-6 t-body-l text-ink-2 measure">{c.description}</p> : null}
            {c.metadataStatus === "mismatch" ? (
              <div className="mt-6">
                <Banner>This channel's description doesn't match the fingerprint stored onchain, so it isn't shown.</Banner>
              </div>
            ) : null}
          </div>
          <Subscribe c={c} />
        </div>
      </Container>

      <Section index="01" title="Record" id="record">
        <dl className="grid grid-cols-2 gap-6 md:grid-cols-4">
          {[
            ["Mean score", formatScore(r.meanScore), r.scoreCi95 ? `95%: ${formatScore(r.scoreCi95[0])} to ${formatScore(r.scoreCi95[1])}` : "Interval from 30 scored calls"],
            ["Mean Brier", formatBrier(r.meanBrier), `Full pay at ${formatBrier(c.fullPayBrier)}`],
            ["Scored calls", formatInt(r.callsResolved), `${r.callsVoid} void, ${r.callsUnrevealed} unopened, ${r.callsPending} sealed`],
            ["Hit rate", formatPercent(r.hitRate), "Calls on the right side of 50%"],
          ].map(([k, v, sub]) => (
            <div key={k} className="panel p-5">
              <dt className="t-label text-ink-2">{k}</dt>
              <dd className="mt-2 t-data-l">{v}</dd>
              <dd className="mt-1 t-data-s text-ink-3">{sub}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 t-body-s text-ink-2 measure">
          {VERDICT_TEXT[r.verdict]} {r.basedOnBlock ? `Computed at block ${r.basedOnBlock}.` : ""}
        </p>
        <div className="mt-12 grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          {series.isError ? <EmptyState label="Chart unavailable">Couldn't load the score series.</EmptyState> : <ScoreSeriesChart points={series.data?.data ?? []} />}
          <CalibrationChart bins={r.calibration} />
        </div>
      </Section>

      <Section index="02" title="Terms" id="terms">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
          <RuledList
            items={[
              { term: "Assets", value: c.assets.map((a) => a.symbol ?? a.assetId.slice(0, 10)).join(", ") || "—" },
              { term: "Horizon", value: formatHorizon(c.horizonSeconds) },
              { term: "Period", value: formatPeriod(c.periodSeconds) },
              { term: "Price", value: `${c.price.formatted} USDG` },
              { term: "Full-pay Brier", value: formatBrier(c.fullPayBrier) },
              { term: "Calls per day", value: `Up to ${c.maxCallsPerDay}` },
              { term: "Created", value: formatUtc(c.createdAt) },
              { term: "Seller", value: <Hash value={c.seller} href={explorer.address(c.seller)} label="Seller address" /> },
            ]}
          />
          <RuledList
            items={[
              { term: "Delivery, median", value: r.delivery.latencyP50Ms === null ? "—" : `${(r.delivery.latencyP50Ms / 1000).toFixed(1)} s` },
              { term: "Delivery, 95th percentile", value: r.delivery.latencyP95Ms === null ? "—" : `${(r.delivery.latencyP95Ms / 1000).toFixed(1)} s` },
              { term: "Delivered", value: formatPercent(r.delivery.completeness, 1) },
              { term: "Active subscribers", value: formatInt(r.subscribersActive) },
              { term: "Subscriptions settled", value: formatInt(r.subscriptionsSettled) },
              { term: "Paid to seller", value: `${r.sellerRevenue.formatted} USDG` },
              { term: "Refunded to buyers", value: `${r.buyerRefunds.formatted} USDG` },
            ]}
          />
        </div>
        {c.methodology ? (
          <div className="mt-10 measure">
            <h2 className="t-h4">Methodology, in the seller's words</h2>
            <p className="mt-3 t-body text-ink-2 whitespace-pre-line">{c.methodology}</p>
          </div>
        ) : null}
        {c.website && /^https?:\/\//i.test(c.website) ? (
          <p className="mt-6 t-body-s">
            <a href={c.website} rel="noopener noreferrer nofollow ugc" className="underline">
              Seller's website
            </a>
          </p>
        ) : null}
      </Section>

      <Section index="03" title="Calls" id="calls">
        <Tabs
          defaultValue="all"
          tabs={[
            { value: "all", label: "All", content: <CallsPanel id={id} /> },
            { value: "COMMITTED", label: "Sealed", content: <CallsPanel id={id} status="COMMITTED" /> },
            { value: "RESOLVED", label: "Scored", content: <CallsPanel id={id} status="RESOLVED" /> },
            { value: "UNREVEALED", label: "Unopened", content: <CallsPanel id={id} status="UNREVEALED" /> },
            { value: "VOID", label: "Void", content: <CallsPanel id={id} status="VOID" /> },
          ]}
        />
        <p className="mt-6 t-body-s text-ink-2">
          Check every number yourself: <code className="t-code rounded-sm bg-paper-sunken px-1.5 py-0.5">chronoseal verify --channel {c.channelId}</code>
        </p>
      </Section>
    </>
  );
}
