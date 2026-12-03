import Link from "next/link";
import { buttonClass } from "@chronoseal/ui";
import { Container } from "@/components/site/Page";

export default function NotFound() {
  return (
    <Container className="py-24 md:py-32">
      <span className="t-label text-ink-2">404 — Not on the ledger</span>
      <h1 className="mt-4 t-h1">This page doesn't exist.</h1>
      <div className="mt-8 flex gap-4">
        <Link href="/channels" className={buttonClass("primary")}>
          Channels
        </Link>
        <Link href="/docs" className={buttonClass("secondary")}>
          Docs
        </Link>
      </div>
    </Container>
  );
}
