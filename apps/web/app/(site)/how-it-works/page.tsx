import Link from "next/link";
import { RuledList } from "@chronoseal/ui";
import { TimeAxis } from "@/components/data/TimeAxis";
import { WhoSeesWhat } from "@/components/data/WhoSeesWhat";
import { PageHeader, Section } from "@/components/site/Page";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta(
  "How it works",
  "How Chronoseal seals a call before the outcome, delivers it privately, opens it with a time-lock and scores it against Chainlink prices.",
  "/how-it-works",
);

const STEPS = [
  {
    t: "A seller opens a channel",
    d: "The channel fixes its terms onchain: which assets it calls, the horizon (1h, 4h, 24h or 7d), the subscription period, the price, and the Brier score at which the seller keeps the full price. Terms that affect payment can't change for existing subscribers.",
  },
  {
    t: "A buyer subscribes",
    d: "The price moves into the SubscriptionEscrow contract, not to the seller. The buyer registers a delivery key; only the matching secret, which never leaves the buyer, can open their copy of each call.",
  },
  {
    t: "The seller commits a call",
    d: "A call is an asset and a probability that its price goes up over the horizon. The seller writes its fingerprint (a keccak-256 hash with a random salt) to CallBook. From that block on, the call can't be changed.",
  },
  {
    t: "Subscribers receive it privately",
    d: "Each subscriber gets the call sealed to their own key. Their client opens it and checks it against the onchain fingerprint, so a relay can't alter it.",
  },
  {
    t: "The time-lock opens it for everyone",
    d: "The seller also publishes the call encrypted to a future drand round just after the horizon. When the drand network reaches that round, anyone can decrypt it. The seller can't hold back a losing call.",
  },
  {
    t: "Anyone resolves it",
    d: "Anyone can submit the opened call with the Chainlink rounds that prove the start and end prices. The contract checks the fingerprint, checks that each round is the first one at or after the commit time and the horizon, and records the score.",
  },
  {
    t: "The subscription settles",
    d: "When the period ends and every call in it is counted, anyone can settle. The escrow pays the seller in proportion to their skill above a coin flip and refunds the rest to the buyer, in one transaction.",
  },
];

export default function HowItWorks() {
  return (
    <>
      <PageHeader label="How it works" title="A call can't be changed, hidden or chosen after the fact.">
        Chronoseal turns a trading call into a record that is fixed before the outcome and scored by a public rule. This page walks through one call from
        start to finish.
      </PageHeader>

      <Section index="01" title="Seven steps" id="steps">
        <ol className="flex flex-col">
          {STEPS.map((s, i) => (
            <li key={s.t} className="grid grid-cols-1 gap-2 border-b border-rule py-6 md:grid-cols-[4rem_minmax(0,1fr)_minmax(0,2fr)] md:gap-8">
              <span className="t-data text-ink-3">{String(i + 1).padStart(2, "0")}</span>
              <h2 className="t-h4">{s.t}</h2>
              <p className="t-body text-ink-2 measure">{s.d}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section index="02" title="Who sees what" id="visibility">
        <WhoSeesWhat />
      </Section>

      <Section index="03" title="Timing" id="timing">
        <TimeAxis />
        <p className="mt-8 t-body text-ink-2 measure">
          Prices come from Chainlink feeds on Robinhood Chain. The start price is the first round at or after the commit; the end price is the first round
          at or after the horizon. If they're equal the call is void and doesn't count. Stock feeds don't update outside market hours, so each asset has a
          maximum start delay: a call whose first price arrives later than that, or not before the horizon, is void rather than scored against a stale
          price.
        </p>
      </Section>

      <Section index="04" title="What can go wrong" id="failure">
        <RuledList
          items={[
            { term: "The seller never resolves", value: "Anyone can. The time-lock means the call is public at the horizon, and resolving needs no key." },
            { term: "Nobody resolves in time", value: "After the resolve window the call is marked unopened and scores −75.00, the worst possible score." },
            { term: "A delivery fails", value: "The seller's client retries. Every delivery is logged with its time, so late delivery shows in the channel's record." },
            { term: "drand is down", value: "The seller can resolve from their own records, which are checked against the fingerprint. drand only removes the seller's ability to hide a call." },
            { term: "Chainlink stops updating", value: "The call waits for the next round. If none arrives within the resolve window it is void, not scored." },
          ]}
        />
      </Section>

      <Section index="05" title="Why this exists" id="evidence">
        <h2 className="t-h2 max-w-[24ch]">Reputation that can be faked will be.</h2>
        <div className="mt-8 grid gap-8 md:grid-cols-2">
          <p className="t-body text-ink-2">
            A 2026 study of ERC-8004 agent reputation registries found that most reviewers were Sybil accounts — about three in four on Ethereum and nine
            in ten on Base.{" "}
            <a href="https://arxiv.org/abs/2606.26028" className="underline" rel="noopener noreferrer">
              arXiv 2606.26028
            </a>
          </p>
          <p className="t-body text-ink-2">
            An audit of one agent skills marketplace found 341 malicious skills among 2,857 listed.{" "}
            <a href="https://www.ledger.com/academy/topics/ledgersolutions/introducing-ledger-agent-intent" className="underline" rel="noopener noreferrer">
              Ledger Academy
            </a>
          </p>
          <p className="t-body text-ink-2">
            Tokenized stock prices can leave the real market when it is closed: one weekend in August 2026 a tokenized HIMS traded at $132.64 against a
            $28.84 Friday close. Chronoseal scores against Chainlink's market-hours feeds for that reason.{" "}
            <a href="https://decrypt.co/377463/crypto-meme-coin-stock-pairs-robinhood" className="underline" rel="noopener noreferrer">
              Decrypt
            </a>
            ,{" "}
            <a href="https://thedefiant.io/news/tokens/a-memecoin-called-boner-has-cornered-half-the-tokenized-hims-and-hers-float" className="underline" rel="noopener noreferrer">
              The Defiant
            </a>
            ,{" "}
            <a href="https://docs.chain.link/data-streams/market-hours" className="underline" rel="noopener noreferrer">
              Chainlink market hours
            </a>
          </p>
          <p className="t-body text-ink-2">
            Reviews, stars and follower counts measure popularity. A sealed, scored record measures whether the calls were right. See{" "}
            <Link href="/scoring" className="underline">
              how scoring works
            </Link>
            .
          </p>
        </div>
      </Section>
    </>
  );
}
