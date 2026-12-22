"use client";
import { PrivyProvider, type PrivyClientConfig } from "@privy-io/react-auth";
import { createConfig } from "@privy-io/wagmi";
import { robinhoodChain } from "@chronoseal/chain";
import { useEffect, useState, type ReactNode } from "react";
import { http } from "wagmi";
import { env } from "./env";

/** Wallet connection runs through Privy; without an app ID the site keeps working read-only. */
export const walletsEnabled = env.privyAppId !== "" && !env.preview;

export const wagmiConfig = createConfig({
  chains: [robinhoodChain],
  transports: { [robinhoodChain.id]: http(env.rpcUrl) },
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

/** Privy's wallet window, styled to follow the site's light or dark theme. Wraps the query and wagmi providers. */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.dataset.theme === "dark");
    const mo = new MutationObserver(() => setDark(document.documentElement.dataset.theme === "dark"));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  if (!walletsEnabled) return <>{children}</>;
  return (
    <PrivyProvider appId={env.privyAppId} {...(env.privyClientId ? { clientId: env.privyClientId } : {})} config={privyConfig(dark)}>
      {children}
    </PrivyProvider>
  );
}
