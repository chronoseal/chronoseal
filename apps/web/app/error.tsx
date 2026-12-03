"use client";
import { useEffect } from "react";
import { Button } from "@chronoseal/ui";
import { Container } from "@/components/site/Page";
import { reportError } from "@/lib/monitoring";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportError(error, "page"), [error]);
  return (
    <Container className="py-24 md:py-32">
      <span className="t-label text-ink-2">500</span>
      <h1 className="mt-4 t-h1">Something failed on our side. Onchain data is unaffected.</h1>
      <Button className="mt-8" onClick={reset}>
        Retry
      </Button>
    </Container>
  );
}
