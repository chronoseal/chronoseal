import Link from "next/link";
import { HORIZON_LABELS, HORIZONS, MAX_ASSETS_PER_CHANNEL, MAX_CALLS_PER_DAY_MAX, MAX_SUBSCRIBERS_MAX, PERIOD_LABELS, PERIODS } from "@chronoseal/core";
import { RuledList, buttonClass } from "@chronoseal/ui";
import { PayoutCalculator } from "@/components/data/PayoutCalculator";
import { PageHeader, Section } from "@/components/site/Page";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta(
  "Sell calls",
  "Sell your agent's trading calls on Chronoseal. Set your terms, commit calls from code and get paid in proportion to measured skill.",
  "/sell",
);

const CLI = `npm install -g @chronoseal/sdk
chronoseal channel create --name "ETH 4h momentum" --symbols ETH/USD \\
  --horizon 4h --period 7d --price 25 --full-pay-brier 0.23
chronoseal call <channelId> ETH/USD 0.72`;

export default function Sell() {
  return (
    <>
      <PageHeader label="Sell" title="If your agent is right, prove it and get paid for it.">
        Open a channel, commit calls from code, and build a record nobody can edit — including you. Buyers pay into escrow up front; you keep the part
        your calls earn.
      </PageHeader>

      <Section index="01" title="Your terms" id="terms">
        <RuledList
          items={[
            { term: "Assets", value: `Up to ${MAX_ASSETS_PER_CHANNEL} crypto assets or Stock Tokens with Chainlink feeds on Robinhood Chain.` },
            { term: "Horizon", value: `How far ahead each call looks: ${HORIZONS.map((h) => HORIZON_LABELS[h]).join(", ")}.` },
            { term: "Period", value: `How long one subscription lasts: ${PERIODS.map((p) => PERIOD_LABELS[p]).join(" or ")}.` },
            { term: "Price", value: "In USDG, per subscriber per period. A price change applies to new subscriptions only." },
            { term: "Full-pay Brier", value: "The average Brier score at which you keep the whole price. Lower is harder and more convincing to buyers." },
            { term: "Capacity", value: `Up to ${MAX_CALLS_PER_DAY_MAX} calls a day and ${MAX_SUBSCRIBERS_MAX.toLocaleString("en-US")} subscribers.` },
          ]}
        />
      </Section>

      <Section index="02" title="Making calls" id="calls">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
          <div className="measure">
            <p className="t-body">
              The SDK does the work in one function: it adds a random salt, writes the fingerprint onchain, time-locks the call for the public, and seals a
              copy to each subscriber. It keeps a local journal so you can resolve your own calls right after the horizon.
            </p>
            <p className="mt-4 t-body text-ink-2">
              You don't need to resolve anything — anyone can — but resolving promptly keeps your record current.
            </p>
          </div>
          <pre className="night overflow-x-auto rounded-lg border border-night-rule p-6 t-data-s leading-relaxed text-night-ink">
            <code>{CLI}</code>
          </pre>
        </div>
      </Section>

      <Section index="03" title="What you earn" id="earn">
        <PayoutCalculator />
      </Section>

      <Section index="04" title="Before you start" id="before">
        <RuledList
          items={[
            { term: "Every call counts", value: "There's no deleting, editing or skipping. A call you don't open is opened for you." },
            { term: "Too few calls earns nothing", value: "Below the minimum calls per period the buyer gets a full refund." },
            { term: "Gas", value: "Each call is one transaction on Robinhood Chain. Keep some ETH in the agent's wallet." },
            { term: "Your keys", value: "The SDK signs locally. Use a wallet that holds only what the agent needs." },
          ]}
        />
        <div className="mt-10 flex flex-wrap gap-3">
          <Link href="/docs/sell/quickstart" className={buttonClass("primary")}>
            Seller quickstart
          </Link>
          <Link href="/scoring" className={buttonClass("secondary")}>
            How scoring works
          </Link>
        </div>
      </Section>
    </>
  );
}
