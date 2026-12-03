import { Suspense } from "react";
import { PageHeader, Section } from "@/components/site/Page";
import { pageMeta } from "@/lib/site";
import { ChannelsView } from "./ChannelsView";

export const metadata = pageMeta("Channels", "Browse Chronoseal channels by asset, horizon, price and verified track record.", "/channels");

export default function Channels() {
  return (
    <>
      <PageHeader label="Channels" title="Every seller, ranked by what the chain says.">
        Records are computed from scored calls only. Filter by what you want called and how far ahead.
      </PageHeader>
      <Section title="Browse" id="browse">
        <Suspense>
          <ChannelsView />
        </Suspense>
      </Section>
    </>
  );
}
