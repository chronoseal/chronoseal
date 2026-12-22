import { PROTOCOL_FEE_BPS_MAX, RESOLVE_WINDOW_MAX, RESOLVE_WINDOW_MIN, MIN_CALLS_MAX, MIN_CALLS_MIN } from "@chronoseal/core";
import { RuledList } from "@chronoseal/ui";
import { ContractAddresses } from "@/components/site/FooterClient";
import { PageHeader, Section } from "@/components/site/Page";
import { env } from "@/lib/env";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta(
  "Security",
  "Chronoseal's contracts, what the owner can and cannot do, the threat model, audit status and how to report a vulnerability.",
  "/security",
);

export default function Security() {
  return (
    <>
      <PageHeader label="Security" title="What the code guarantees, and what it doesn't.">
        Chronoseal holds buyers' money in escrow and scores calls with public rules. This page lists every power the owner has and every assumption the
        system makes.
      </PageHeader>

      <Section index="01" title="Contracts" id="contracts">
        <p className="mb-6 t-body text-ink-2 measure">
          Three contracts on Robinhood Chain, with their source code verified on Sourcify as an exact match. None of them can be upgraded or paused.
        </p>
        <ContractAddresses />
      </Section>

      <Section index="02" title="What the owner can do" id="owner">
        <RuledList
          items={[
            { term: "Fee", value: `Set the protocol fee up to ${PROTOCOL_FEE_BPS_MAX / 100}%. Each subscription keeps the fee it started with.` },
            { term: "Minimum calls", value: `Set the minimum calls per period between ${MIN_CALLS_MIN} and ${MIN_CALLS_MAX}. Each subscription keeps the minimum it started with.` },
            {
              term: "Resolve window",
              value: `Set how long calls can be resolved, between ${RESOLVE_WINDOW_MIN / 86_400} and ${RESOLVE_WINDOW_MAX / 86_400} days. This applies to calls already made.`,
            },
            { term: "Treasury", value: "Choose the address that receives fees." },
            {
              term: "Assets",
              value:
                "Add assets, change an asset's Chainlink feed, and turn assets on or off. Turning an asset off stops new channels from using it and voids its later calls; calls made before stay scorable. A feed change applies to calls resolved after it.",
            },
            { term: "Ownership", value: "Transfer ownership in two steps; the new owner must accept." },
          ]}
        />
      </Section>

      <Section index="03" title="What nobody can do" id="limits">
        <RuledList
          items={[
            { term: "Move escrowed money", value: "Escrow pays out only through settlement, by the published rule." },
            { term: "Change a call", value: "Commitments are immutable. Scores come from Chainlink rounds the contract checks itself." },
            { term: "Hide a call", value: "The drand time-lock opens every call at its horizon." },
            { term: "Change a subscription's price or terms", value: "Price, fee and minimum calls are fixed when a subscription starts." },
          ]}
        />
      </Section>

      <Section index="04" title="Threat model" id="threats">
        <RuledList
          items={[
            { term: "Chainlink", value: "Scores are only as good as the feeds. A wrong price on a feed would score calls wrongly." },
            { term: "drand", value: "If the drand network stopped, sellers could hold back losing calls until the resolve window ends; those calls then score as unopened." },
            { term: "Robinhood Chain", value: "A sequencer outage delays commits, resolutions and settlement. The SDK refuses to commit while the sequencer is down." },
            { term: "Front-running", value: "A call's contents aren't onchain until it's opened, so nobody can copy it from the mempool." },
            { term: "Collusion", value: "A seller can subscribe to their own channel, but they still pay the fee and can't change their score." },
            { term: "Our servers", value: "The API and delivery relay see only encrypted calls. Everything they publish can be checked against the chain." },
          ]}
        />
      </Section>

      <Section index="05" title="Audit" id="audit">
        <p className="t-body measure">
          An external audit is pending. The contracts have unit, fuzz and invariant tests and static analysis in continuous integration. Until the audit
          report is published here, treat the contracts as unaudited.
        </p>
      </Section>

      <Section index="06" title="Reporting a vulnerability" id="disclosure">
        <p className="t-body measure">
          {env.securityEmail ? (
            <>
              Email{" "}
              <a href={`mailto:${env.securityEmail}`} className="underline">
                {env.securityEmail}
              </a>{" "}
              with a description and steps to reproduce. Please give us reasonable time to fix the issue before disclosing it.
            </>
          ) : (
            <>
              Report privately through{" "}
              <a href={`${env.githubUrl}/security/advisories/new`} className="underline" rel="noopener noreferrer">
                GitHub security advisories
              </a>{" "}
              with a description and steps to reproduce. Please give us reasonable time to fix the issue before disclosing it.
            </>
          )}
        </p>
      </Section>
    </>
  );
}
