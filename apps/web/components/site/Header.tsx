import Link from "next/link";
import type { ReactNode } from "react";
import { NAV } from "@/lib/site";
import { LiveIndicator, MobileMenu, ScrollRule } from "./HeaderClient";

export function Wordmark() {
  return (
    <Link href="/" className="flex items-center gap-2 no-underline" aria-label="Chronoseal home">
      <span aria-hidden className="inline-block h-2 w-2 bg-signal" />
      <span className="font-serif text-[22px] leading-none">Chronoseal</span>
    </Link>
  );
}

/** Sticky 64px header. `wallet` is the connect control, rendered on every page. */
export function Header({ wallet, subnav }: { wallet?: ReactNode; subnav?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 bg-paper/[.92] backdrop-blur-[8px]">
      <ScrollRule />
      <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-8 px-5 md:px-6 lg:px-8 xl:px-10">
        <Wordmark />
        <nav aria-label="Main" className="hidden items-center gap-6 lg:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="t-body-s text-ink-2 no-underline hover:text-ink">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-5">
          <LiveIndicator />
          {wallet}
          <MobileMenu />
        </div>
      </div>
      {subnav}
    </header>
  );
}
