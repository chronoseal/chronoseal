"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useAccount } from "wagmi";
import { Button, Skeleton, cn } from "@chronoseal/ui";
import { useSession } from "@/lib/session";

const TABS = [
  ["/app", "Subscriptions"],
  ["/app/inbox", "Inbox"],
  ["/app/selling", "Selling"],
  ["/app/settings", "Settings"],
] as const;

export function AppNav() {
  const path = usePathname();
  return (
    <nav aria-label="App" className="flex gap-6 overflow-x-auto border-b border-rule">
      {TABS.map(([href, label]) => {
        const active = path === href;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn("-mb-px whitespace-nowrap border-b-2 py-3 t-label no-underline", active ? "border-ink text-ink" : "border-transparent text-ink-2 hover:text-ink")}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The app needs a connected wallet that has signed in as itself. */
export function AppGate({ children }: { children: ReactNode }) {
  const { isConnected, address } = useAccount();
  const { openConnectModal } = useConnectModal();
  const s = useSession();
  if (!isConnected) {
    return (
      <Gate title="Connect your wallet">
        <p className="t-body text-ink-2 measure">Your subscriptions, calls and channels are tied to your wallet address.</p>
        <Button onClick={openConnectModal}>Connect wallet</Button>
      </Gate>
    );
  }
  if (s.loading) return <Skeleton rows={4} />;
  if (!s.ready) {
    return (
      <Gate title={s.me ? "Sign in as this wallet" : "Sign in"}>
        <p className="t-body text-ink-2 measure">
          {s.me
            ? `You're signed in as ${s.me.address.slice(0, 6)}…${s.me.address.slice(-4)} but connected as ${address?.slice(0, 6)}…${address?.slice(-4)}.`
            : "Sign a message to prove this wallet is yours. It doesn't send a transaction or cost gas."}
        </p>
        <Button onClick={() => void s.signIn()} disabled={s.signingIn}>
          {s.signingIn ? "Check your wallet…" : "Sign in"}
        </Button>
        {s.error ? <p className="t-body-s text-negative" role="alert">{s.error}</p> : null}
      </Gate>
    );
  }
  return <>{children}</>;
}

function Gate({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col items-start gap-5 py-10">
      <h1 className="t-h2">{title}</h1>
      {children}
    </section>
  );
}
