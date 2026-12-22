"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useAccount } from "wagmi";
import { Button, Skeleton, cn } from "@chronoseal/ui";
import { useSession } from "@/lib/session";
import { walletsEnabled } from "@/lib/wallet";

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

/** The app needs a connected wallet with a session as itself; connecting starts the session. */
export function AppGate({ children }: { children: ReactNode }) {
  const { isConnected } = useAccount();
  const s = useSession();
  if (!walletsEnabled) {
    return (
      <Gate title="Wallet unavailable">
        <p className="t-body text-ink-2 measure">Wallet connection isn't set up on this site yet.</p>
      </Gate>
    );
  }
  if (!isConnected || s.step === "connect") {
    return (
      <Gate title="Connect your wallet">
        <p className="t-body text-ink-2 measure">Your subscriptions, calls and channels are tied to your wallet address. Connecting doesn't send a transaction or cost gas.</p>
        <Button onClick={s.connect}>Connect wallet</Button>
      </Gate>
    );
  }
  if (s.error) {
    return (
      <Gate title="Couldn't confirm your wallet">
        <p className="t-body text-ink-2 measure" role="alert">
          {s.error}
        </p>
        <span className="flex gap-3">
          <Button onClick={s.retry}>Try again</Button>
          <Button variant="secondary" onClick={() => void s.disconnect()}>
            Disconnect
          </Button>
        </span>
      </Gate>
    );
  }
  if (!s.ready) {
    return (
      <div role="status" aria-label="Confirming your wallet">
        <Skeleton rows={4} />
      </div>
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
