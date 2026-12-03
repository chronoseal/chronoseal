import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, EmptyState, Hash, Table, THead, TH, TR, TD, formatBrier, formatHorizon, formatInt, formatScore, formatUtc } from "@chronoseal/ui";
import { Container, PageHeader, Section } from "@/components/site/Page";
import { apiGetServer } from "@/lib/api";
import { explorer } from "@/lib/env";
import { pageMeta } from "@/lib/site";
import type { Seller } from "@/lib/types";

const valid = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a);

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!valid(address)) return {};
  const r = await apiGetServer<Seller>(`/sellers/${address.toLowerCase()}`);
  const name = r.ok && r.data.displayName ? r.data.displayName : `${address.slice(0, 6)}…${address.slice(-4)}`;
  return pageMeta(`Seller ${name}`, `Every Chronoseal channel run by ${name}, with verified records.`, `/sellers/${address.toLowerCase()}`);
}

export default async function SellerPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!valid(address)) notFound();
  const r = await apiGetServer<Seller>(`/sellers/${address.toLowerCase()}`, undefined, 30);
  if (!r.ok && r.status === 404) notFound();
  if (!r.ok) {
    return (
      <Container className="pt-16 md:pt-24">
        <h1 className="mb-8 t-h1">Seller {`${address.slice(0, 6)}…${address.slice(-4)}`}</h1>
        <EmptyState label="Seller unavailable">Couldn't reach chain data. Reload to try again.</EmptyState>
      </Container>
    );
  }
  const s = r.data;
  const calls = s.channels.reduce((n, c) => n + c.record.callsResolved, 0);
  return (
    <>
      <PageHeader label="Seller" title={s.displayName ?? `${s.address.slice(0, 6)}…${s.address.slice(-4)}`}>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Hash value={s.address} href={explorer.address(s.address)} label="Seller address" />
          <span className="t-data-s text-ink-3">
            First seen {formatUtc(s.firstSeenAt)} · {formatInt(s.channels.length)} channels · {formatInt(calls)} scored calls
          </span>
        </span>
      </PageHeader>
      <Section title="Channels" id="channels">
        <Table caption="Channels by this seller">
          <THead>
            <TR>
              <TH>Channel</TH>
              <TH>Verdict</TH>
              <TH numeric>Scored</TH>
              <TH numeric>Mean Brier</TH>
              <TH numeric>Mean score</TH>
              <TH numeric>Paid to seller</TH>
            </TR>
          </THead>
          <tbody>
            {s.channels.map((c) => (
              <TR key={c.channelId} interactive>
                <TD label="Channel">
                  <Link href={`/channels/${c.channelId}`} className="font-semibold">
                    {c.name ?? `Channel ${c.channelId}`}
                  </Link>
                  <span className="block t-data-s text-ink-3">
                    {formatHorizon(c.horizonSeconds)}
                    {c.retired ? " · retired" : ""}
                  </span>
                </TD>
                <TD label="Verdict">
                  <Badge variant={c.record.verdict} />
                </TD>
                <TD numeric label="Scored">
                  {formatInt(c.record.callsResolved)}
                </TD>
                <TD numeric label="Mean Brier">
                  {formatBrier(c.record.meanBrier)}
                </TD>
                <TD numeric label="Mean score">
                  {formatScore(c.record.meanScore)}
                </TD>
                <TD numeric label="Paid to seller">
                  {c.record.sellerRevenue.formatted}
                </TD>
              </TR>
            ))}
          </tbody>
        </Table>
        <p className="mt-6 t-body-s text-ink-2 measure">
          A seller can run several channels. Each channel's record stands alone; there is no combined score, so a weak channel can't hide behind a strong one.
        </p>
      </Section>
    </>
  );
}
