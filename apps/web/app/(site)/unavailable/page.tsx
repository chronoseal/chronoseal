import Link from "next/link";
import { PageHeader, Container } from "@/components/site/Page";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta("Not available in your region", "Chronoseal is not available where you are.", "/unavailable");

export default function Unavailable() {
  return (
    <>
      <PageHeader label="Unavailable" title="Chronoseal is not available in your region.">
        Chronoseal scores calls on Stock Token prices, and Stock Tokens are restricted where you are. The website is not offered in your country.
      </PageHeader>
      <Container className="mt-8">
        <p className="t-body-s text-ink-2">
          Read the <Link href="/legal/risk">risk disclosure</Link> and <Link href="/legal/terms">terms</Link>.
        </p>
      </Container>
    </>
  );
}
