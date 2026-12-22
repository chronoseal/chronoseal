"use client";
import { PrivyProvider, useIdentityToken, usePrivy } from "@privy-io/react-auth";
import { WagmiProvider } from "@privy-io/wagmi";
import { useEffect, useState } from "react";
import { env } from "./env";
import { loginStore } from "./login-store";
import { privyConfig, wagmiConfig } from "./wallet";

/** Hands Privy's state and actions to the rest of the site. */
function Publish() {
  const p = usePrivy();
  const { identityToken } = useIdentityToken();
  useEffect(() => {
    loginStore.publish(
      { ready: p.ready, authenticated: p.authenticated, identityToken },
      { login: () => p.login(), connectWallet: () => p.connectWallet(), logout: p.logout },
    );
  }, [p, p.ready, p.authenticated, identityToken]);
  return null;
}

/**
 * Privy's wallet window and its link to wagmi. It shares the site's wagmi config, so the wallet it
 * connects shows up in every wagmi hook. Loaded only when needed; it renders nothing itself.
 */
export default function PrivyBridge() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.dataset.theme === "dark");
    const mo = new MutationObserver(() => setDark(document.documentElement.dataset.theme === "dark"));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return (
    <PrivyProvider appId={env.privyAppId} {...(env.privyClientId ? { clientId: env.privyClientId } : {})} config={privyConfig(dark)}>
      <WagmiProvider config={wagmiConfig}>
        <Publish />
      </WagmiProvider>
    </PrivyProvider>
  );
}
