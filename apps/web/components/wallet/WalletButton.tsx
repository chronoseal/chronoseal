"use client";
import Link from "next/link";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Button, buttonClass } from "@chronoseal/ui";
import { env, PREVIEW_WALLET_TEXT } from "@/lib/env";
import { useSession } from "@/lib/session";

/** Header control: connect, then sign in, then a link to the app. Wallet details open the wallet's own menu. */
export function WalletButton() {
  const session = useSession();
  if (env.preview) {
    return (
      <Button variant="secondary" size="sm" disabled title={PREVIEW_WALLET_TEXT}>
        Wallet off in preview
      </Button>
    );
  }
  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, openConnectModal, openAccountModal, openChainModal }) => {
        if (!mounted) return <span className="inline-block h-9 w-[132px]" aria-hidden />;
        if (!account) {
          return (
            <Button variant="primary" size="sm" onClick={openConnectModal}>
              <span className="sm:hidden">Connect</span>
              <span className="max-sm:hidden">Connect wallet</span>
            </Button>
          );
        }
        if (chain?.unsupported) {
          return (
            <Button variant="signal" size="sm" onClick={openChainModal}>
              Wrong network
            </Button>
          );
        }
        return (
          <span className="flex items-center gap-2">
            {session.ready ? (
              <Link href="/app" className={buttonClass("ghost", "sm", "max-sm:hidden")}>
                App
              </Link>
            ) : (
              <Button variant="primary" size="sm" onClick={() => void session.signIn()} disabled={session.signingIn} className="max-sm:hidden">
                {session.signingIn ? "Check wallet…" : "Sign in"}
              </Button>
            )}
            <button type="button" onClick={openAccountModal} className="flex h-9 items-center gap-2 rounded-pill border border-rule bg-paper-raised pl-1.5 pr-3 t-data-s hover:bg-hover" aria-label={`Wallet ${account.address}`}>
              <span aria-hidden className="h-6 w-6 rounded-pill" style={{ background: `conic-gradient(from ${parseInt(account.address.slice(2, 6), 16) % 360}deg, #2f5bff, #8a63f2, #ff9f1c, #2f5bff)` }} />
              {account.displayName}
            </button>
          </span>
        );
      }}
    </ConnectButton.Custom>
  );
}
