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

/** The site palette for the wallet modal: rounded panels, signal blue for the primary action. */
function siteTheme(dark: boolean): Theme {
  const base = dark ? darkTheme({ borderRadius: "large", fontStack: "system" }) : lightTheme({ borderRadius: "large", fontStack: "system" });
  return {
    ...base,
    colors: {
      ...base.colors,
      accentColor: dark ? "#6d8bff" : "#2f5bff",
      accentColorForeground: "#ffffff",
      modalBackground: dark ? "#121933" : "#ffffff",
      modalBorder: dark ? "#253056" : "#e2e6ee",
      profileForeground: dark ? "#121933" : "#ffffff",
    },
    fonts: { body: "var(--font-geist), system-ui, sans-serif" },
    radii: { ...base.radii, actionButton: "10px", connectButton: "10px", menuButton: "10px", modal: "20px", modalMobile: "20px" },
    shadows: { ...base.shadows, connectButton: "none" },
  };
}

/** Must sit inside WagmiProvider and QueryClientProvider. */
export function WalletModalProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.dataset.theme === "dark");
    const mo = new MutationObserver(() => setDark(document.documentElement.dataset.theme === "dark"));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return (
    <RainbowKitProvider theme={siteTheme(dark)} initialChain={robinhoodChain} modalSize="compact" appInfo={{ appName: SITE_NAME, learnMoreUrl: "/docs/app/wallets" }}>
      {children}
    </RainbowKitProvider>
  );
}
