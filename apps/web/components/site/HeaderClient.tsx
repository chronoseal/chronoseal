"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLive } from "@/lib/live";
import { NAV } from "@/lib/site";

/** Bottom hairline that appears once the page has scrolled 8px. */
export function ScrollRule() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const f = () => setOn(window.scrollY > 8);
    f();
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);
  return <div aria-hidden className={`absolute inset-x-0 bottom-0 h-px ${on ? "bg-rule" : "bg-transparent"}`} />;
}

export function LiveIndicator() {
  const { connected } = useLive();
  return (
    <Link href="/stats" className="hidden items-center gap-2 no-underline sm:flex" title={connected ? "Receiving chain events" : "Connecting to chain events"}>
      <span aria-hidden className={`inline-block h-2 w-2 rounded-pill ${connected ? "bg-signal live-dot" : "bg-ink-3"}`} />
      <span className="t-label text-ink-2">{connected ? "Live" : "Offline"}</span>
    </Link>
  );
}

export function MobileMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger aria-label="Open menu" className="text-ink lg:hidden">
        <Menu size={18} strokeWidth={1.5} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content className="fixed inset-0 z-50 flex flex-col bg-paper p-5">
          <div className="flex items-center justify-between">
            <Dialog.Title className="t-label">Menu</Dialog.Title>
            <Dialog.Close aria-label="Close menu">
              <X size={18} strokeWidth={1.5} />
            </Dialog.Close>
          </div>
          <nav aria-label="Mobile" className="mt-6 flex flex-col">
            {[{ href: "/app", label: "Your subscriptions" }, ...NAV, { href: "/stats", label: "Stats" }, { href: "/faq", label: "FAQ" }, { href: "/security", label: "Security" }].map((n) => (
              <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className="border-b border-rule py-4 font-serif text-[28px] leading-8 no-underline">
                {n.label}
              </Link>
            ))}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
