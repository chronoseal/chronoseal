import Link from "next/link";
import type { ReactNode } from "react";
import { Wordmark as Mark } from "@/components/brand/Logo";
import { NAV } from "@/lib/site";
import { CommandPalette, MobileMenu, NavLink, NetworkStatus, ScrollShadow, ThemeToggle } from "./HeaderClient";

export function Wordmark() {
  return (
    <Link href="/" className="rounded-md no-underline" aria-label="Chronoseal home">
      <Mark />
    </Link>
  );
}

/** A floating header: brand, main pages, search, network status, theme and the wallet. */
export function Header({ wallet, subnav }: { wallet?: ReactNode; subnav?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 px-3 pt-3 md:px-4">
      <ScrollShadow>
        <div className="flex h-14 items-center gap-4 pl-3 sm:gap-6 sm:pl-4 pr-2 md:pl-5 lg:pl-[31px] lg:pr-[10px]">
          <Wordmark />
          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
            {NAV.map((n) => (
              <NavLink key={n.href} href={n.href}>
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <CommandPalette />
            <NetworkStatus />
            <ThemeToggle className="max-sm:hidden" />
            {wallet}
            <MobileMenu />
          </div>
        </div>
      </ScrollShadow>
      {subnav}
    </header>
  );
}
