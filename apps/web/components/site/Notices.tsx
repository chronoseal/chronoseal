"use client";
import { Banner, Button } from "@chronoseal/ui";
import { useEffect, useState } from "react";
import { env, PREVIEW_WALLET_TEXT } from "@/lib/env";
import { useHealth } from "@/lib/queries";
import { ELIGIBILITY_TEXT } from "@/lib/site";

/** Shown while the API's chain data is behind or the indexer has stopped. */
export function StaleBanner() {
  const { data } = useHealth();
  if (!data) return null;
  const lag = data.indexerLagSeconds;
  const behind = (data.indexerLagBlocks ?? 0) > 60 || (lag !== null && lag > 60);
  if (!behind && data.db && data.rpc) return null;
  if (!data.db || !data.rpc) return <Banner>Chain data is temporarily unavailable. Onchain records are unaffected.</Banner>;
  return <Banner>Chain data is delayed by about {lag ?? "—"} seconds.</Banner>;
}

/** Shown on every page of a hosted preview, so nobody takes the sample data for the live market. */
export function PreviewBanner() {
  if (!env.preview) return null;
  return <Banner>Preview with sample data. Nothing here is live. {PREVIEW_WALLET_TEXT}</Banner>;
}

const COOKIE = "cs_notice";

/** Non-blocking first-visit notice about Stock Token eligibility; dismissal is kept in a cookie. */
export function EligibilityNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(!document.cookie.split("; ").some((c) => c === `${COOKIE}=1`));
  }, []);
  if (!show) return null;
  const dismiss = () => {
    document.cookie = `${COOKIE}=1; Max-Age=${365 * 86400}; Path=/; SameSite=Lax; Secure`;
    setShow(false);
  };
  return (
    <aside
      aria-label="Eligibility"
      className="rise fixed bottom-3 left-3 right-3 z-40 rounded-lg border border-rule bg-paper-raised/95 backdrop-blur-[10px] [box-shadow:var(--shadow-overlay)] md:bottom-5 md:left-auto md:right-5 md:max-w-[460px]"
    >
      <div className="flex flex-col gap-4 p-5">
        <p className="t-body-s text-ink-2">{ELIGIBILITY_TEXT}</p>
        <Button variant="secondary" size="sm" onClick={dismiss} className="self-start">
          Understood
        </Button>
      </div>
    </aside>
  );
}
