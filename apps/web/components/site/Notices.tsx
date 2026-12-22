"use client";
import { Banner } from "@chronoseal/ui";
import { env, PREVIEW_WALLET_TEXT } from "@/lib/env";
import { useHealth } from "@/lib/queries";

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

