"use client";
import { Banner, Button } from "@chronoseal/ui";
import { useEffect, useState } from "react";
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
    <aside aria-label="Eligibility" className="fixed inset-x-0 bottom-0 z-40 border-t border-rule-strong bg-paper-raised">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:gap-8 md:px-10">
        <p className="t-body-s text-ink-2 measure">{ELIGIBILITY_TEXT}</p>
        <Button variant="secondary" onClick={dismiss} className="md:ml-auto">
          Understood
        </Button>
      </div>
    </aside>
  );
}
