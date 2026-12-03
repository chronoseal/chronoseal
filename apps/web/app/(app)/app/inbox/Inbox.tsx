"use client";
import Link from "next/link";
import { useEffect, useMemo } from "react";
import type { Hex } from "viem";
import { useQueryClient } from "@tanstack/react-query";
import { Button, EmptyState, Skeleton, Table, THead, TH, TR, TD, formatUtc, shortHash } from "@chronoseal/ui";
import { apiUrl } from "@/lib/api";
import { useDeliveryKey } from "@/lib/delivery-key";
import { openDelivery } from "@/lib/inbox";
import { useDeliveries } from "@/lib/my";
import { useAssets, useConfig } from "@/lib/queries";

const REASON = { NO_CIPHERTEXT: "Expired from the relay — the call is public now", WRONG_KEY: "Sealed to a different key", MALFORMED: "Unreadable" } as const;

/** Refreshes the inbox when the API pushes a delivery for this account. */
function useDeliveryStream() {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(apiUrl("/me/stream"), { withCredentials: true });
    const onDelivery = () => void qc.invalidateQueries({ queryKey: ["my", "deliveries"] });
    es.addEventListener("delivery.created", onDelivery);
    return () => es.close();
  }, [qc]);
}

function KeyNeeded() {
  const dk = useDeliveryKey();
  return (
    <EmptyState
      label="Your delivery key is needed"
      action={
        <Button onClick={() => void dk.derive()} disabled={dk.busy}>
          {dk.busy ? "Check your wallet…" : "Unlock with my wallet"}
        </Button>
      }
    >
      Calls are encrypted to your key. Sign the same message you signed when subscribing to open them here. If you used a key from the command line, add
      it in <Link href="/app/settings" className="underline">settings</Link>.
    </EmptyState>
  );
}

export function Inbox() {
  useDeliveryStream();
  const dk = useDeliveryKey();
  const cfg = useConfig();
  const assets = useAssets();
  const q = useDeliveries();
  // Deliveries page oldest first, so keep reading until the newest are in.
  const pages = q.data?.pages.length ?? 0;
  useEffect(() => {
    if (q.hasNextPage && !q.isFetchingNextPage && pages < 50) void q.fetchNextPage();
  }, [q, pages]);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const symbols = useMemo(() => new Map((assets.data?.data ?? []).map((a) => [a.assetId.toLowerCase(), a.symbol ?? shortHash(a.assetId)])), [assets.data]);
  const opened = useMemo(() => {
    if (!dk.secret || !cfg.data) return [];
    return rows.map((r) => openDelivery(r, dk.secret!, cfg.data!.chainId, cfg.data!.contracts.callBook as Hex)).reverse();
  }, [rows, dk.secret, cfg.data]);

  return (
    <section aria-labelledby="inbox-h" className="flex flex-col gap-6">
      <h1 id="inbox-h" className="t-h2">
        Inbox
      </h1>
      {!dk.secret ? (
        <KeyNeeded />
      ) : q.isPending ? (
        <Skeleton rows={6} />
      ) : q.isError ? (
        <EmptyState label="Inbox unavailable">Couldn't load your deliveries. Try again shortly.</EmptyState>
      ) : opened.length === 0 ? (
        <EmptyState label="Nothing yet">Calls appear here within seconds of the seller committing them.</EmptyState>
      ) : (
        <>
          <Table caption="Calls delivered to you, newest first">
            <THead>
              <TR>
                <TH>Call</TH>
                <TH>Committed</TH>
                <TH>Asset</TH>
                <TH numeric>Chance up</TH>
                <TH>Check</TH>
              </TR>
            </THead>
            <tbody>
              {opened.map((o) => (
                <TR key={`${o.row.callId}:${o.row.subId}`}>
                  <TD label="Call">
                    <Link href={`/calls/${o.row.callId}`} className="t-data">
                      #{o.row.callId}
                    </Link>
                    <Link href={`/channels/${o.row.channelId}`} className="ml-2 t-data-s text-ink-3">
                      channel {o.row.channelId}
                    </Link>
                  </TD>
                  <TD label="Committed" className="t-data-s">
                    {formatUtc(o.row.committedAt)}
                  </TD>
                  <TD label="Asset" className="t-data">
                    {o.ok ? (symbols.get(o.assetId.toLowerCase()) ?? shortHash(o.assetId)) : <span className="text-ink-3">{REASON[o.reason]}</span>}
                  </TD>
                  <TD numeric label="Chance up" className="t-data-l">
                    {o.ok ? `${(o.probUpBps / 100).toFixed(o.probUpBps % 100 ? 2 : 0)}%` : "—"}
                  </TD>
                  <TD label="Check" className="t-data-s">
                    {o.ok ? (o.verified ? "✓ matches onchain fingerprint" : <span className="text-negative">Doesn't match the fingerprint — don't rely on it</span>) : "—"}
                  </TD>
                </TR>
              ))}
            </tbody>
          </Table>
          <p className="t-body-s text-ink-2">
            Showing the last 90 days. Sealed copies are removed after that; by then every call has long been public on its call page.
          </p>
        </>
      )}
    </section>
  );
}
