"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider as PrivyWagmiProvider } from "@privy-io/wagmi";
import { useEffect, useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { DeliveryKeyProvider } from "@/lib/delivery-key";
import { LiveProvider } from "@/lib/live";
import { startBrowserMonitoring } from "@/lib/monitoring";
import { SessionProvider } from "@/lib/session";
import { WalletProvider, wagmiConfig, walletsEnabled } from "@/lib/wallet";

// Privy's wagmi provider keeps wagmi in step with the wallet connected through Privy.
const Wagmi = walletsEnabled ? PrivyWagmiProvider : WagmiProvider;

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => startBrowserMonitoring(), []);
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 2, refetchOnWindowFocus: false } } }));
  return (
    <WalletProvider>
      <QueryClientProvider client={qc}>
        <Wagmi config={wagmiConfig}>
          <SessionProvider>
            <DeliveryKeyProvider>
              <LiveProvider>{children}</LiveProvider>
            </DeliveryKeyProvider>
          </SessionProvider>
        </Wagmi>
      </QueryClientProvider>
    </WalletProvider>
  );
}
