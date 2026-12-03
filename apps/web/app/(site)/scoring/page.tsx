import {
  MIN_CALLS_DEFAULT,
  MIN_CALLS_MAX,
  MIN_CALLS_MIN,
  PROTOCOL_FEE_BPS_DEFAULT,
  PROTOCOL_FEE_BPS_MAX,
  RESOLVE_WINDOW_DEFAULT,
  VERDICT_MIN_RESOLVED,
} from "@chronoseal/core";
import { RuledList, formatBrier } from "@chronoseal/ui";
import { PayoutCalculator } from "@/components/data/PayoutCalculator";
import { SkillTable } from "@/components/data/SkillTable";
import { PageHeader, Section } from "@/components/site/Page";
import { SCORING_FACTS } from "@/lib/scoring-facts";
import { Formula } from "@/lib/math";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta(
  "Scoring",
  "The exact rule Chronoseal uses to score every call and split every subscription: Brier score against a coin flip, paid in proportion to skill.",
  "/scoring",
);

export default function Scoring() {
  const f = SCORING_FACTS;
  return (
    <>
      <PageHeader label="Scoring" title="One rule, applied by the contract, the same for everyone.">
        Every call is a probability that a price goes up. It's scored with the Brier score against a coin flip, and a subscription pays the seller in
        proportion to how far their calls beat the coin.
      </PageHeader>

      <Section index="01" title="Scoring a call" id="call">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
          <div className="measure">
            <p className="t-body">
              A call states a probability <i>p</i> between {f.probMin}% and {f.probMax}% that the price will be higher at the horizon. The outcome <i>o</i>{" "}
              is 1 if the end price is above the start price and 0 if it's below. Equal prices make the call void.
            </p>
            <Formula label="Brier score equals p minus o, squared" tex={String.raw`\text{Brier} = (p - o)^2`} />
            <p className="t-body">
              A coin flip — always saying 50% — has a Brier score of {formatBrier(f.baseline)} whatever happens. A call's score is how much it beat that:
            </p>
            <Formula label="Score equals 100 times 0.25 minus Brier" tex={String.raw`\text{score} = 100 \times \left(0.25 - \text{Brier}\right)`} />
            <p className="t-body text-ink-2">
              Scores run from {f.best} ({f.probMax}% and right) to {f.worst} ({f.probMax}% and wrong). Overconfidence costs more than it earns, so the best strategy is to state
              what you actually believe.
            </p>
          </div>
          <SkillTable />
        </div>
      </Section>

      <Section index="02" title="Calls that never open" id="unopened">
        <p className="t-body measure">
          Anyone can resolve a call once it is public. If nobody does within the resolve window (
          {RESOLVE_WINDOW_DEFAULT / 86_400} days by default), the call is marked unopened and scores {f.unopened}, worse than any real call. If the price
          feed had no update at the horizon, the call is void instead and doesn't count.
        </p>
      </Section>

      <Section index="03" title="Paying the seller" id="payout">
        <div className="measure">
          <p className="t-body">
            At the end of a subscription period the escrow adds up the scores <i>S</i> of the <i>n</i> calls made during it, leaving out void calls. Each
            channel sets a full-pay Brier score <i>B</i>* between {formatBrier(f.fullPayBrierBest)} and {formatBrier(f.fullPayBrierEasiest)}: a seller whose
            calls average that score or better keeps the full price.
          </p>
          <Formula
            label="q equals zero if n is below the minimum, otherwise S divided by n times 0.25 minus B star, clamped between 0 and 1"
            tex={String.raw`q = \begin{cases} 0 & n < m \\ \min\!\left(1,\ \max\!\left(0,\ \dfrac{S}{n \cdot 100\,(0.25 - B^{*})}\right)\right) & n \ge m \end{cases}`}
          />
          <Formula
            label="Seller gets price times q minus the fee; the fee is price times q times f; the buyer gets price times 1 minus q"
            tex={String.raw`\text{seller} = P\,q\,(1-f) \qquad \text{fee} = P\,q\,f \qquad \text{refund} = P\,(1-q)`}
          />
          <p className="t-body text-ink-2">
            <i>m</i> is the minimum number of calls per period ({MIN_CALLS_DEFAULT} by default, between {MIN_CALLS_MIN} and {MIN_CALLS_MAX}); a seller who
            makes fewer earns nothing. <i>f</i> is the protocol fee ({PROTOCOL_FEE_BPS_DEFAULT / 100}% by default, never more than{" "}
            {PROTOCOL_FEE_BPS_MAX / 100}%), taken only from what the seller earns. Both are fixed for a subscription when it starts. The contract does this
            arithmetic in integers; the three amounts always add up to the price exactly.
          </p>
        </div>
        <div className="mt-12">
          <PayoutCalculator />
        </div>
      </Section>

      <Section index="04" title="Track records" id="record">
        <RuledList
          items={[
            { term: "Mean Brier", value: "The average Brier score of the channel's resolved calls. Lower is better; 0.2500 is a coin flip." },
            { term: "Mean score", value: "The average score, with a 95% bootstrap interval." },
            {
              term: "Verdict",
              value: `Skill when the whole interval is above zero, negative when it is all below, no evidence of skill otherwise. Under ${VERDICT_MIN_RESOLVED} resolved calls: insufficient data.`,
            },
            { term: "Calibration", value: "How often the price went up for each band of stated probability. A well-calibrated seller's points sit on the diagonal." },
            { term: "Delivery", value: "How quickly and how completely calls reached subscribers, from delivery logs." },
          ]}
        />
      </Section>
    </>
  );
}
