import { PageHeader, Section } from "@/components/site/Page";
import { pageMeta } from "@/lib/site";
import { StatsView } from "./StatsView";

export const metadata = pageMeta("Stats", "Protocol totals for Chronoseal, read from Robinhood Chain: calls, subscriptions, payouts and refunds.", "/stats");

export default function Stats() {
  return (
    <>
      <PageHeader label="Stats" title="The whole protocol, from the chain.">
        Every figure here is computed from contract events. Days are UTC.
      </PageHeader>
      <Section index="01" title="Totals and activity" id="totals">
        <StatsView />
      </Section>
    </>
  );
}
