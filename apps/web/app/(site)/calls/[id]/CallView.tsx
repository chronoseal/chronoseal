"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { computeCommitment } from "@chronoseal/core";
import {
  Button,
  CallLifecycle,
  CallStatusBadge,
  Countdown,
  EmptyState,
  Hash,
  RuledList,
  Skeleton,
  formatBrier,
  formatPrice,
  formatScore,
  formatUtc,
  scorePoints,
  type Stage,
} from "@chronoseal/ui";
import { Container, Section } from "@/components/site/Page";
import { describeAction } from "@/lib/corporate";
import { explorer } from "@/lib/env";
import { useCall, useChannel, useConfig } from "@/lib/queries";
import type { Call, Config } from "@/lib/types";

export function stageOf(call: Pick<Call, "status" | "opensAt">, now: number): Stage {
  if (call.status !== "COMMITTED") return "scored";
  return now < Date.parse(call.opensAt) ? "sealed" : "opens";
}

/** Recomputes the fingerprint in the browser from the opened call; null when it can't be checked yet. */
export function fingerprintMatches(call: Call, cfg: Config | undefined): boolean | null {
  if (!cfg || !call.revealed) return null;
  try {
    return (
      computeCommitment({
        chainId: cfg.chainId,
        callBook: cfg.contracts.callBook as `0x${string}`,
        channelId: BigInt(call.channelId),
        assetId: call.revealed.assetId as `0x${string}`,
        probUpBps: call.revealed.probUpBps,
        salt: call.revealed.salt as `0x${string}`,
      }).toLowerCase() === call.commitment.toLowerCase()
    );
  } catch {
    return false;
  }
}

function headline(c: Call): string {
  const r = c.revealed;
  if (c.status === "COMMITTED") return "Sealed. Nobody outside the channel knows what this call says.";
  if (c.status === "UNREVEALED") return "Never opened in time. Scored as the worst possible call.";
  if (!r) return "Void.";
  const sym = r.symbol ?? "This asset";
  if (c.status === "VOID") return `${sym}, ${Math.round(r.probUp * 100)}% up. Void: no usable price move.`;
  return `${sym}, ${Math.round(r.probUp * 100)}% up. It went ${r.outcome === "UP" ? "up" : "down"}.`;
}

export function CallView({ id, initial }: { id: string; initial?: Call }) {
  const q = useCall(id, initial);
  const cfg = useConfig();
  const c = q.data;
  const channel = useChannel(c?.channelId ?? "", undefined);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  const match = useMemo(() => (c ? fingerprintMatches(c, cfg.data) : null), [c, cfg.data]);

  if (!c) {
    return (
      <Container className="pt-16 md:pt-24">
        <h1 className="mb-8 t-h1">Call #{id}</h1>
        {q.isError ? (
          <EmptyState label="Call unavailable" action={<Button variant="secondary" onClick={() => void q.refetch()}>Try again</Button>}>
            Couldn't reach chain data.
          </EmptyState>
        ) : (
          <Skeleton rows={8} />
        )}
      </Container>
    );
  }
  const r = c.revealed;
  const stage = stageOf(c, now);
  const chName = channel.data?.name ?? `Channel ${c.channelId}`;

  return (
    <>
      <Container className="rise pt-14 md:pt-20">
        <span className="inline-flex h-7 items-center gap-1 rounded-pill border border-rule bg-paper-raised px-3 text-[13px] text-ink-2">
          Call #{c.callId}, number {Number(c.seq) + 1} in{" "}
          <Link href={`/channels/${c.channelId}`} className="font-medium text-ink underline">
            {chName}
          </Link>
        </span>
        <h1 className="mt-4 t-h1 max-w-[24ch]">{headline(c)}</h1>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <CallStatusBadge status={c.status} outcome={r?.outcome} />
          {c.score !== null ? (
            <span className={`t-data-l ${c.score > 0 ? "text-positive" : c.score < 0 ? "text-negative" : ""}`}>{formatScore(scorePoints(c.score))}</span>
          ) : null}
          {c.finality === "soft" ? <span className="t-data-s text-ink-3">awaiting finality</span> : null}
        </div>
        <CallLifecycle
          className="mt-12"
          current={stage}
          times={{ committed: c.committedAt, opens: c.opensAt, scored: c.resolvedAt }}
        />
      </Container>

      {c.status === "COMMITTED" ? (
        <Section index="01" title="Sealed" id="sealed">
          <div className="hatch flex flex-col gap-3 border border-ink p-8">
            <span className="t-label">{stage === "sealed" ? "Opens to everyone in" : "Opening"}</span>
            <span className="t-display-l">
              <Countdown to={c.opensAt} doneLabel="Opening now" />
            </span>
            <span className="t-data-s text-ink-2">
              {formatUtc(c.opensAt)}
              {c.tlockRound ? `, drand round ${c.tlockRound}` : ""}
            </span>
          </div>
          <p className="mt-6 t-body text-ink-2 measure">
            Subscribers already have this call. Everyone else sees only its fingerprint until the horizon, when the drand time-lock opens it. Then
            anyone can resolve it against Chainlink prices.
          </p>
        </Section>
      ) : null}

      <Section index={c.status === "COMMITTED" ? "02" : "01"} title="Evidence" id="evidence">
        <RuledList
          items={[
            { term: "Fingerprint", value: <Hash value={c.commitment} href={explorer.tx(c.commitTx)} full /> },
            { term: "Committed", value: <span className="t-data">{formatUtc(c.committedAt)}</span> },
            { term: "Commit transaction", value: <Hash value={c.commitTx} href={explorer.tx(c.commitTx)} /> },
            { term: "Time-lock", value: <span className="t-data">{c.tlockRound ? `drand quicknet round ${c.tlockRound}` : "—"}</span> },
            ...(r
              ? [
                  { term: "Asset", value: <span className="t-data">{r.symbol ?? r.assetId}</span> },
                  { term: "Chance of up", value: <span className="t-data">{(r.probUpBps / 100).toFixed(2)}%</span> },
                  { term: "Salt", value: <Hash value={r.salt} full /> },
                  {
                    term: "Fingerprint check",
                    value: (
                      <span className={`t-data ${match === false ? "text-negative" : ""}`}>
                        {match === null ? "Checking…" : match ? "Matches the opened call (checked in your browser)" : "Does not match"}
                      </span>
                    ),
                  },
                  {
                    term: "Start price",
                    value: r.start ? (
                      <span className="t-data">
                        {formatPrice(r.start.answer, r.priceDecimals)} <span className="text-ink-3">at {formatUtc(r.start.at)}, round {r.start.roundId}</span>
                      </span>
                    ) : (
                      <span className="t-data">—</span>
                    ),
                  },
                  {
                    term: "End price",
                    value: r.end ? (
                      <span className="t-data">
                        {formatPrice(r.end.answer, r.priceDecimals)} <span className="text-ink-3">at {formatUtc(r.end.at)}, round {r.end.roundId}</span>
                      </span>
                    ) : (
                      <span className="t-data">—</span>
                    ),
                  },
                  { term: "Outcome", value: <span className="t-data">{r.outcome === "UP" ? "▲ Up" : r.outcome === "DOWN" ? "▼ Down" : "—"}</span> },
                  { term: "Brier", value: <span className="t-data">{formatBrier(r.brier)}</span> },
                ]
              : []),
            { term: "Score", value: <span className="t-data">{c.score === null ? "—" : formatScore(scorePoints(c.score))}</span> },
            { term: "Resolved", value: <span className="t-data">{formatUtc(c.resolvedAt)}</span> },
            { term: "Resolve transaction", value: c.resolveTx ? <Hash value={c.resolveTx} href={explorer.tx(c.resolveTx)} /> : <span className="t-data">—</span> },
          ]}
        />
        {c.corporateActions?.length ? (
          <div className="mt-8 border-l-2 border-caution pl-4 measure" role="note">
            <p className="t-body-s font-semibold">Corporate action during this call</p>
            <ul className="mt-1 t-body-s text-ink-2">
              {c.corporateActions.map((a) => (
                <li key={a.id}>{describeAction(a)}</li>
              ))}
            </ul>
            <p className="mt-2 t-body-s text-ink-2">
              The score stands as the contract recorded it. Chainlink prices this Stock Token including its share multiplier, so a split doesn't move
              the price; a reinvested dividend raises it slightly. Robinhood may pause the feed while an action is applied.
            </p>
          </div>
        ) : null}
        <p className="mt-8 t-body-s text-ink-2 measure">
          Check it from the chain with no key: <code className="t-code">chronoseal verify --call {c.callId}</code>. It recomputes the fingerprint, checks
          that each price is the first Chainlink round at or after the commit time and the horizon, and recomputes the score.
        </p>
      </Section>
    </>
  );
}
