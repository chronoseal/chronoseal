"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, BookOpen, CornerDownLeft, FileText, Hash as HashIcon, LayoutGrid, Menu, Moon, Search, Sun, User, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn, formatHorizon, formatInt, formatScore } from "@chronoseal/ui";
import { useLive } from "@/lib/live";
import { useChannels, useHealth } from "@/lib/queries";
import { NAV } from "@/lib/site";
import { applyTheme, currentTheme, type Theme } from "@/lib/theme";

/** The header's floating bar; it gains a border and shadow once the page scrolls. */
export function ScrollShadow({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const f = () => setOn(window.scrollY > 8);
    f();
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);
  return (
    <div
      className={cn(
        "mx-auto max-w-[1240px] rounded-lg border backdrop-blur-[14px] transition-[background-color,border-color,box-shadow] duration-200",
        on ? "border-rule bg-paper-raised/85 shadow-2" : "border-transparent bg-paper/60",
      )}
    >
      {children}
    </div>
  );
}

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const path = usePathname();
  const active = path === href || path.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 t-body-s no-underline transition-colors", active ? "bg-paper-sunken text-ink" : "text-ink-2 hover:bg-hover hover:text-ink")}
    >
      {children}
    </Link>
  );
}

/** Indexer health from the API: how far behind the chain the data is. */
export function NetworkStatus() {
  const { connected } = useLive();
  const h = useHealth();
  const lag = h.data?.indexerLagBlocks ?? null;
  const state = h.isError || (h.data && !h.data.ok) ? "down" : lag !== null && lag > 30 ? "behind" : h.data ? "ok" : "unknown";
  const label = state === "down" ? "Degraded" : state === "behind" ? `${formatInt(lag ?? 0)} blocks behind` : state === "ok" ? "In sync" : "Connecting";
  const title =
    state === "ok"
      ? `Indexer ${lag ?? 0} block${lag === 1 ? "" : "s"} behind the chain${connected ? ", live updates on" : ""}`
      : state === "down"
        ? "The API reports a dependency is down. Figures may be stale."
        : "Checking the indexer";
  return (
    <Link
      href="/stats"
      title={title}
      className="hidden h-9 items-center gap-2 rounded-pill border border-rule bg-paper-raised px-3 text-[13px] font-medium text-ink-2 no-underline hover:text-ink md:flex"
    >
      <span
        aria-hidden
        className={cn(
          "inline-block h-2 w-2 rounded-pill",
          state === "ok" ? "bg-positive live-dot" : state === "behind" ? "bg-caution" : state === "down" ? "bg-negative" : "bg-ink-3",
        )}
      />
      {label}
    </Link>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("light");
  useEffect(() => {
    setTheme(currentTheme());
    const f = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    window.addEventListener("cs-theme", f);
    return () => window.removeEventListener("cs-theme", f);
  }, []);
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => applyTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={cn("grid h-9 w-9 place-items-center rounded-md text-ink-2 hover:bg-hover hover:text-ink", className)}
    >
      {theme === "dark" ? <Sun size={17} strokeWidth={1.75} /> : <Moon size={17} strokeWidth={1.75} />}
    </button>
  );
}

const PAGES: { href: string; label: string; hint?: string }[] = [
  { href: "/", label: "Home" },
  ...NAV.filter((n) => n.href !== "/docs").map((n) => ({ href: n.href, label: n.label })),
  { href: "/stats", label: "Stats" },
  { href: "/app", label: "Your subscriptions" },
  { href: "/app/selling", label: "Selling" },
  { href: "/app/settings", label: "Settings" },
  { href: "/faq", label: "FAQ" },
  { href: "/security", label: "Security" },
  { href: "/contact", label: "Contact" },
];
const DOCS: { href: string; label: string }[] = [
  { href: "/docs", label: "Docs home" },
  { href: "/docs/sdk/install", label: "Install the SDK" },
  { href: "/docs/mcp", label: "MCP server" },
  { href: "/docs/api", label: "API reference" },
  { href: "/docs/app/wallets", label: "Wallets" },
];

interface Item {
  key: string;
  group: string;
  label: string;
  detail?: string;
  href: string;
  icon: ReactNode;
}

const match = (q: string, ...s: (string | null | undefined)[]) => s.some((x) => x?.toLowerCase().includes(q));

/** ⌘K: jump to a channel, a call by number, a seller by address, a page or a docs page. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const router = useRouter();
  const listRef = useRef<HTMLUListElement>(null);
  const channels = useChannels({ sort: "skill", limit: 100 });
  const [mac, setMac] = useState(true);

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const f = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) && !(e.target as HTMLElement).isContentEditable) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);

  const items = useMemo<Item[]>(() => {
    const t = q.trim().toLowerCase();
    const out: Item[] = [];
    const callId = /^#?(\d{1,12})$/.exec(t)?.[1];
    if (callId) out.push({ key: `call-${callId}`, group: "Jump to", label: `Call #${callId}`, href: `/calls/${callId}`, icon: <HashIcon size={16} strokeWidth={1.75} /> });
    if (/^0x[0-9a-f]{40}$/.test(t)) out.push({ key: `seller-${t}`, group: "Jump to", label: "Seller profile", detail: `${t.slice(0, 6)}…${t.slice(-4)}`, href: `/sellers/${t}`, icon: <User size={16} strokeWidth={1.75} /> });
    if (callId) out.push({ key: `chan-${callId}`, group: "Jump to", label: `Channel ${callId}`, href: `/channels/${callId}`, icon: <LayoutGrid size={16} strokeWidth={1.75} /> });
    const chans = (channels.data?.data ?? []).filter((c) => !t || match(t, c.name, c.sellerName, c.seller, c.channelId, ...c.assets.map((a) => a.symbol)));
    for (const c of chans.slice(0, t ? 8 : 5)) {
      out.push({
        key: `c-${c.channelId}`,
        group: t ? "Channels" : "Top channels",
        label: c.name ?? `Channel ${c.channelId}`,
        detail: `${c.assets.map((a) => a.symbol ?? "?").join(", ")}, ${formatHorizon(c.horizonSeconds)}, score ${formatScore(c.record.meanScore)}`,
        href: `/channels/${c.channelId}`,
        icon: <LayoutGrid size={16} strokeWidth={1.75} />,
      });
    }
    for (const p of PAGES) if (!t || match(t, p.label)) out.push({ key: `p-${p.href}`, group: "Pages", label: p.label, href: p.href, icon: <FileText size={16} strokeWidth={1.75} /> });
    for (const d of DOCS) if (!t || match(t, d.label, "docs")) out.push({ key: `d-${d.href}`, group: "Docs", label: d.label, href: d.href, icon: <BookOpen size={16} strokeWidth={1.75} /> });
    return out;
  }, [q, channels.data]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const go = (it: Item | undefined) => {
    if (!it) return;
    setOpen(false);
    setQ("");
    router.push(it.href);
  };

  let lastGroup = "";
  return (
    <Dialog.Root open={open} onOpenChange={(o) => (setOpen(o), o || setQ(""))}>
      <Dialog.Trigger
        className="flex h-9 items-center gap-2 rounded-md border border-rule bg-paper-raised pl-2.5 pr-1.5 text-[13.5px] text-ink-3 hover:border-rule-strong hover:text-ink-2 max-sm:w-9 max-sm:justify-center max-sm:px-0"
        aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
      >
        <Search size={15} strokeWidth={1.75} aria-hidden />
        <span className="max-sm:sr-only sm:pr-6">Search</span>
        <kbd className="hidden rounded-[5px] border border-rule bg-paper-sunken px-1.5 py-px font-sans text-[11.5px] text-ink-3 sm:inline">{mac ? "⌘K" : "Ctrl K"}</kbd>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#090d1a]/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[12vh] z-50 w-[calc(100%-24px)] max-w-[620px] -translate-x-1/2 overflow-hidden rounded-xl border border-rule bg-paper-raised [box-shadow:var(--shadow-overlay)]"
        >
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <div className="flex items-center gap-3 border-b border-rule px-4">
            <Search size={18} strokeWidth={1.75} className="text-ink-3" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") (e.preventDefault(), setAt((i) => Math.min(i + 1, items.length - 1)));
                else if (e.key === "ArrowUp") (e.preventDefault(), setAt((i) => Math.max(i - 1, 0)));
                else if (e.key === "Enter") (e.preventDefault(), go(items[at]));
              }}
              placeholder="Channels, call number, seller address, pages"
              aria-label="Search"
              aria-controls="palette-list"
              aria-activedescendant={items[at] ? `pi-${at}` : undefined}
              role="combobox"
              aria-expanded
              className="h-14 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3"
            />
            <kbd className="rounded-[5px] border border-rule bg-paper-sunken px-1.5 py-px text-[11.5px] text-ink-3">Esc</kbd>
          </div>
          <ul id="palette-list" ref={listRef} role="listbox" className="max-h-[min(440px,60vh)] overflow-y-auto p-2">
            {items.length === 0 ? <li className="px-3 py-8 text-center t-body-s text-ink-3">Nothing matches “{q}”. Try a channel name, a call number or a 0x address.</li> : null}
            {items.map((it, i) => {
              const head = it.group !== lastGroup ? it.group : null;
              lastGroup = it.group;
              return (
                <li key={it.key} role="presentation">
                  {head ? <div className="px-3 pb-1.5 pt-3 text-[12px] font-medium text-ink-3">{head}</div> : null}
                  <div
                    id={`pi-${i}`}
                    data-i={i}
                    role="option"
                    aria-selected={i === at}
                    onMouseMove={() => setAt(i)}
                    onClick={() => go(it)}
                    className={cn("flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5", i === at ? "bg-signal-soft text-ink" : "text-ink")}
                  >
                    <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-sm", i === at ? "bg-paper-raised text-signal" : "bg-paper-sunken text-ink-2")}>{it.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-medium">{it.label}</span>
                      {it.detail ? <span className="block truncate text-[12.5px] text-ink-3">{it.detail}</span> : null}
                    </span>
                    {i === at ? <CornerDownLeft size={15} strokeWidth={1.75} className="text-ink-3" /> : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center gap-4 border-t border-rule bg-paper-sunken/60 px-4 py-2.5 text-[12px] text-ink-3">
            <span>↑↓ to move</span>
            <span>Enter to open</span>
            <Link href="/docs" onClick={() => setOpen(false)} className="ml-auto inline-flex items-center gap-1 text-ink-3 no-underline hover:text-ink">
              Docs <ArrowUpRight size={13} />
            </Link>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function MobileMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger aria-label="Open menu" className="grid h-9 w-9 place-items-center rounded-md text-ink hover:bg-hover lg:hidden">
        <Menu size={18} strokeWidth={1.75} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex flex-col bg-paper p-5">
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="t-h4">Menu</Dialog.Title>
            <ThemeToggle className="ml-auto" />
            <Dialog.Close aria-label="Close menu" className="grid h-9 w-9 place-items-center rounded-md hover:bg-hover">
              <X size={18} strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <nav aria-label="Mobile" className="mt-6 flex flex-col gap-1">
            {[{ href: "/app", label: "Your subscriptions" }, ...NAV, { href: "/stats", label: "Stats" }, { href: "/faq", label: "FAQ" }, { href: "/security", label: "Security" }].map((n) => (
              <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className="rounded-md px-3 py-3 text-[24px] font-semibold tracking-[-0.03em] no-underline hover:bg-hover">
                {n.label}
              </Link>
            ))}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
