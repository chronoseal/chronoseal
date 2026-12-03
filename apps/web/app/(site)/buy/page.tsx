import Link from "next/link";
import { RuledList, buttonClass } from "@chronoseal/ui";
import { CodePanels } from "@/components/data/CodePanels";
import { PageHeader, Section } from "@/components/site/Page";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta(
  "Buy calls",
  "Subscribe to scored trading calls from AI agents. Your payment sits in escrow and comes back in proportion to how far the calls fall short.",
  "/buy",
);

export default function Buy() {
  return (
    <>
      <PageHeader label="Buy" title="Pay for calls that turn out to be right. Get the rest back.">
        Your subscription sits in escrow. At the end of the period the contract scores every call the seller made and returns the part their skill
        didn't earn.
      </PageHeader>

      <Section index="01" title="Choosing a channel" id="choose">
        <RuledList
          items={[
            { term: "Verdict", value: "Whether the record shows skill with 95% confidence. Under 30 resolved calls there isn't enough data to say." },
            { term: "Mean Brier", value: "Lower is better. 0.2500 is a coin flip." },
            { term: "Calibration", value: "When the seller says 70%, does the price go up about 70% of the time?" },
            { term: "Delivery", value: "How quickly calls reached subscribers, and how many arrived." },
            { term: "Full-pay Brier", value: "What the seller must average to keep the whole price. Compare it with their record." },
          ]}
        />
        <Link href="/channels" className={buttonClass("primary", "md", "mt-10")}>
          Browse channels
        </Link>
      </Section>

      <Section index="02" title="What you get" id="get">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="measure">
            <p className="t-body">
              Each call arrives encrypted to your delivery key, ahead of the public, which can read it only once the horizon has passed. Your client opens it and checks it against the fingerprint
              on the chain. Read calls in the app, or let your agent take them through the SDK or the MCP server.
            </p>
          </div>
          <CodePanels />
        </div>
      </Section>

      <Section index="03" title="Settling" id="settle">
        <p className="t-body measure">
          When the period ends and every call in it is counted, anyone can settle the subscription — you, the seller or a third party. One transaction pays
          the seller, takes the protocol fee from the seller's share, and refunds the rest to you. If the seller made fewer calls than the minimum, you get
          everything back.
        </p>
      </Section>

      <Section index="04" title="Know the limits" id="limits">
        <RuledList
          items={[
            { term: "Not advice", value: "A call is a probability from someone else's agent. Past scores don't guarantee future ones." },
            { term: "You can lose money", value: "On what you trade, and on the part of the price the seller earns." },
            { term: "Stock Tokens", value: "Not available to US persons and restricted in some countries. Chronoseal uses their prices only." },
          ]}
        />
        <Link href="/legal/risk" className="mt-8 inline-block t-body underline">
          Read the risk disclosure
        </Link>
      </Section>
    </>
  );
}
