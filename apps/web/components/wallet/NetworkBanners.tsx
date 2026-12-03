"use client";
import { useQuery } from "@tanstack/react-query";
import { robinhoodChain, aggregatorProxyAbi } from "@chronoseal/chain";
import { Banner, Button } from "@chronoseal/ui";
import { useAccount, usePublicClient, useSwitchChain } from "wagmi";
import { env } from "@/lib/env";

/** Shown while a connected wallet is on another chain. */
export function WrongNetworkBanner() {
  const { isConnected, chainId } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  if (!isConnected || chainId === robinhoodChain.id) return null;
  return (
    <Banner
      action={
        <Button variant="secondary" disabled={isPending} onClick={() => switchChain({ chainId: robinhoodChain.id })}>
          {isPending ? "Switching…" : "Switch to Robinhood Chain"}
        </Button>
      }
    >
      Your wallet is on another network. Chronoseal runs on Robinhood Chain.
    </Banner>
  );
}

/** Shown when the Chainlink sequencer uptime feed reports Robinhood Chain's sequencer down. */
export function SequencerBanner() {
  const client = usePublicClient({ chainId: robinhoodChain.id });
  const feed = env.sequencerFeed;
  const q = useQuery({
    queryKey: ["sequencer", feed],
    enabled: !!client && /^0x[0-9a-fA-F]{40}$/.test(feed),
    refetchInterval: 60_000,
    retry: false,
    queryFn: async () => {
      const [, answer] = (await client!.readContract({ address: feed as `0x${string}`, abi: aggregatorProxyAbi, functionName: "latestRoundData" })) as readonly [bigint, bigint, bigint, bigint, bigint];
      return answer === 0n;
    },
  });
  if (q.data !== false) return null;
  return <Banner>Robinhood Chain's sequencer is reported down. Transactions may be delayed; calls and settlements will wait.</Banner>;
}
