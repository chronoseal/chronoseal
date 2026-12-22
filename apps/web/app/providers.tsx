"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { DeliveryKeyProvider } from "@/lib/delivery-key";
import { LiveProvider } from "@/lib/live";
import { startBrowserMonitoring } from "@/lib/monitoring";
import { SessionProvider } from "@/lib/session";
import { WalletLoader, wagmiConfig } from "@/lib/wallet";

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => startBrowserMonitoring(), []);
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 2, refetchOnWindowFocus: false } } }));
  return (
    <QueryClientProvider client={qc}>
      {/* Wallets reconnect through Privy once it loads, not through wagmi on mount. */}
      <WagmiProvider config={wagmiConfig} reconnectOnMount={false}>
        <SessionProvider>
          <DeliveryKeyProvider>
            <LiveProvider>{children}</LiveProvider>
          </DeliveryKeyProvider>
        </SessionProvider>
      </WagmiProvider>
      <WalletLoader />
    </QueryClientProvider>
  );
}
