"use client";
import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, connectorsForWallets, darkTheme, lightTheme, type Theme } from "@rainbow-me/rainbowkit";
import { coinbaseWallet, injectedWallet, metaMaskWallet, rabbyWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { robinhoodChain } from "@chronoseal/chain";
import { useEffect, useState, type ReactNode } from "react";
import { createConfig, http } from "wagmi";
import { env } from "./env";
import { SITE_NAME } from "./site";

const withWalletConnect = env.walletConnectProjectId !== "";

const connectors = connectorsForWallets(
  [
    {
      groupName: "Wallets",
      wallets: withWalletConnect ? [metaMaskWallet, rabbyWallet, coinbaseWallet, walletConnectWallet, injectedWallet] : [injectedWallet, rabbyWallet],
    },
  ],
  { appName: SITE_NAME, projectId: env.walletConnectProjectId || "unused", appUrl: env.appUrl },
);

export const wagmiConfig = createConfig({
  chains: [robinhoodChain],
  connectors,
  transports: { [robinhoodChain.id]: http(env.rpcUrl) },
  ssr: true,
});

/** Ledger palette for the wallet modal: square-ish, ink on paper, signal for the primary action. */
function ledgerTheme(dark: boolean): Theme {
  const base = dark ? darkTheme({ borderRadius: "small", fontStack: "system" }) : lightTheme({ borderRadius: "small", fontStack: "system" });
  return {
    ...base,
    colors: {
      ...base.colors,
      accentColor: dark ? "#ff6a35" : "#e04e1b",
      accentColorForeground: "#ffffff",
      modalBackground: dark ? "#1a1a18" : "#faf8f2",
      modalBorder: dark ? "#3a3935" : "#d9d4c7",
      profileForeground: dark ? "#1a1a18" : "#faf8f2",
    },
    fonts: { body: "var(--font-plex-sans), system-ui, sans-serif" },
    radii: { ...base.radii, actionButton: "2px", connectButton: "2px", menuButton: "2px", modal: "2px", modalMobile: "2px" },
    shadows: { ...base.shadows, dialog: "none", connectButton: "none" },
  };
}

/** Must sit inside WagmiProvider and QueryClientProvider. */
export function WalletModalProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.dataset.theme === "graphite");
    const mo = new MutationObserver(() => setDark(document.documentElement.dataset.theme === "graphite"));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return (
    <RainbowKitProvider theme={ledgerTheme(dark)} initialChain={robinhoodChain} modalSize="compact" appInfo={{ appName: SITE_NAME, learnMoreUrl: "/docs/app/wallets" }}>
      {children}
    </RainbowKitProvider>
  );
}
