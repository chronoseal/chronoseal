"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { robinhoodChain } from "@chronoseal/chain";
import { Button, buttonClass } from "@chronoseal/ui";
import { PREVIEW_WALLET_TEXT, env, explorer } from "@/lib/env";
import { useLoginState } from "@/lib/login-store";
import { useSession } from "@/lib/session";
import { walletsEnabled } from "@/lib/wallet";

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Header control: connect (one step, through the wallet window), then the app link and the wallet menu. */
export function WalletButton() {
  if (env.preview) {
    return (
      <Button variant="secondary" size="sm" disabled title={PREVIEW_WALLET_TEXT}>
        Wallet off in preview
      </Button>
    );
  }
  if (!walletsEnabled) {
    return (
      <Button variant="secondary" size="sm" disabled title="Wallet connection isn't set up on this site yet.">
        Wallet unavailable
      </Button>
    );
  }
  return <Connected />;
}

function Connected() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected, chainId } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  const session = useSession();
  const login = useLoginState();
  if (!mounted) return <span className="inline-block h-9 w-[132px]" aria-hidden />;
  if (!isConnected && login.wanted && !login.ready) {
    // The wallet window's code is loading, or a returning visitor's wallet is reconnecting.
    return (
      <Button variant="secondary" size="sm" disabled>
        Connecting…
      </Button>
    );
  }
  if (!isConnected || !address || session.step === "connect") {
    return (
      <Button variant="primary" size="sm" onClick={session.connect}>
        <span className="sm:hidden">Connect</span>
        <span className="max-sm:hidden">Connect wallet</span>
      </Button>
    );
  }
  if (chainId !== robinhoodChain.id) {
    return (
      <Button variant="signal" size="sm" disabled={isPending} onClick={() => switchChain({ chainId: robinhoodChain.id })}>
        {isPending ? "Switching…" : "Wrong network"}
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-2">
      {session.ready ? (
        <Link href="/app" className={buttonClass("ghost", "sm", "max-sm:hidden")}>
          App
        </Link>
      ) : null}
      <WalletMenu address={address} onDisconnect={() => void session.disconnect()} />
    </span>
  );
}

function WalletMenu({ address, onDisconnect }: { address: string; onDisconnect: () => void }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const item = "block w-full px-4 py-2.5 text-left t-body-s hover:bg-hover no-underline";
  return (
    <span ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex h-9 items-center gap-2 rounded-pill border border-rule bg-paper-raised pl-1.5 pr-3 t-data-s hover:bg-hover"
        aria-label={`${shortAddress(address)} wallet menu`}
      >
        <span aria-hidden className="h-6 w-6 rounded-pill" style={{ background: `conic-gradient(from ${parseInt(address.slice(2, 6), 16) % 360}deg, #2f5bff, #8a63f2, #ff9f1c, #2f5bff)` }} />
        {shortAddress(address)}
      </button>
      {open ? (
        <span role="menu" className="absolute right-0 top-11 z-50 w-56 overflow-hidden rounded-lg border border-rule bg-paper-raised py-1 shadow-lg">
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              void navigator.clipboard?.writeText(address).then(() => setCopied(true));
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy address"}
          </button>
          <a role="menuitem" className={item} href={explorer.address(address)} target="_blank" rel="noreferrer">
            View on explorer
          </a>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              onDisconnect();
            }}
          >
            Disconnect
          </button>
        </span>
      ) : null}
    </span>
  );
}
