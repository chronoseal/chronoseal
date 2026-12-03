"use client";
import Link from "next/link";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Button, buttonClass } from "@chronoseal/ui";
import { useSession } from "@/lib/session";

/** Header control: connect, then sign in, then a link to the app. Wallet details open the wallet's own menu. */
export function WalletButton() {
  const session = useSession();
  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, openConnectModal, openAccountModal, openChainModal }) => {
        if (!mounted) return <span className="inline-block h-11 w-[132px]" aria-hidden />;
        if (!account) {
          return (
            <Button variant="secondary" onClick={openConnectModal}>
              Connect wallet
            </Button>
          );
        }
        if (chain?.unsupported) {
          return (
            <Button variant="signal" onClick={openChainModal}>
              Wrong network
            </Button>
          );
        }
        return (
          <span className="flex items-center gap-2">
            {session.ready ? (
              <Link href="/app" className={buttonClass("ghost", "md", "max-sm:hidden")}>
                App
              </Link>
            ) : (
              <Button variant="primary" onClick={() => void session.signIn()} disabled={session.signingIn} className="max-sm:hidden">
                {session.signingIn ? "Check wallet…" : "Sign in"}
              </Button>
            )}
            <button type="button" onClick={openAccountModal} className="h-11 rounded-sm border border-rule px-3 t-data-s hover:bg-hover" aria-label={`Wallet ${account.address}`}>
              {account.displayName}
            </button>
          </span>
        );
      }}
    </ConnectButton.Custom>
  );
}
