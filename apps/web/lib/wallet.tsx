"use client";
import type { PrivyClientConfig } from "@privy-io/react-auth";
import { robinhoodChain } from "@chronoseal/chain";
import { lazy, Suspense, useEffect } from "react";
import { createConfig, http } from "wagmi";
import { env } from "./env";
import { hasPrivySession, loginStore, useLoginState } from "./login-store";

/** Wallet connection runs through Privy; without an app ID the site keeps working read-only. */
export const walletsEnabled = env.privyAppId !== "" && !env.preview;

/**
 * The site's one wagmi config. Privy adds the wallet it connects as a connector, so there are none
 * here and no wallet discovery of wagmi's own (the same settings Privy's createConfig uses).
 */
export const wagmiConfig = createConfig({
  chains: [robinhoodChain],
  transports: { [robinhoodChain.id]: http(env.rpcUrl) },
  connectors: [],
  multiInjectedProviderDiscovery: false,
  ssr: true,
});

/** Wallet login only: no email, no social accounts and no wallets created by Privy. */
export function privyConfig(dark: boolean): PrivyClientConfig {
  return {
    loginMethods: ["wallet"],
    appearance: {
      theme: dark ? "dark" : "light",
      accentColor: dark ? "#6d8bff" : "#2f5bff",
      walletChainType: "ethereum-only",
      showWalletLoginFirst: true,
      landingHeader: "Connect your wallet",
      // Rabby and other browser wallets appear under the detected wallets.
      walletList: ["metamask", "phantom", "coinbase_wallet", "detected_ethereum_wallets", "wallet_connect"],
    },
    embeddedWallets: { ethereum: { createOnLogin: "off" } },
    defaultChain: robinhoodChain,
    supportedChains: [robinhoodChain],
    ...(env.walletConnectProjectId ? { walletConnectCloudProjectId: env.walletConnectProjectId } : {}),
    legal: { termsAndConditionsUrl: `${env.appUrl}/legal/terms`, privacyPolicyUrl: `${env.appUrl}/legal/privacy` },
  };
}

const PrivyBridge = lazy(() => import("./privy-bridge"));

/**
 * Puts Privy on the page when it's needed: when someone chooses Connect wallet, or soon after load
 * for a visitor who logged in before, so their wallet reconnects. Everyone else never downloads it.
 */
export function WalletLoader() {
  const { wanted } = useLoginState();
  useEffect(() => {
    if (!walletsEnabled || !hasPrivySession(window.localStorage)) return;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200));
    idle(() => loginStore.load());
  }, []);
  if (!walletsEnabled || !wanted) return null;
  return (
    <Suspense fallback={null}>
      <PrivyBridge />
    </Suspense>
  );
}
