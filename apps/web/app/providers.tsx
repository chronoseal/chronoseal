"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { DeliveryKeyProvider } from "@/lib/delivery-key";
import { LiveProvider } from "@/lib/live";
import { SessionProvider } from "@/lib/session";
import { WalletModalProvider, wagmiConfig } from "@/lib/wallet";

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 2, refetchOnWindowFocus: false } } }));
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <WalletModalProvider>
          <SessionProvider>
            <DeliveryKeyProvider>
              <LiveProvider>{children}</LiveProvider>
            </DeliveryKeyProvider>
          </SessionProvider>
        </WalletModalProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
