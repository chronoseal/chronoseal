import Link from "next/link";
import { Wordmark } from "@/components/brand/Logo";
import { env } from "@/lib/env";
import { ContractAddresses } from "./FooterClient";

const COLUMNS = [
  { title: "Product", links: [["/channels", "Channels"], ["/how-it-works", "How it works"], ["/scoring", "Scoring"], ["/stats", "Stats"]] },
  { title: "Developers", links: [["/docs", "Docs"], ["/docs/sdk/install", "SDK"], ["/docs/mcp", "MCP server"], ["/docs/api", "API reference"], [env.githubUrl, "GitHub"]] },
  { title: "Company", links: [["/security", "Security"], ["/legal/terms", "Terms"], ["/legal/privacy", "Privacy"], ["/legal/risk", "Risk disclosure"], ["/contact", "Contact"]] },
] as const;

/** The night band: the horizon line on top, then the brand, links and the live contract addresses. */
export function Footer() {
  return (
    <footer className="night relative mt-32 overflow-hidden">
      <div aria-hidden className="horizon-line absolute inset-x-0 top-0" />
      <div aria-hidden className="horizon-glow pointer-events-none absolute inset-x-0 -top-24 h-48 rotate-180 opacity-70" />
      <div className="relative mx-auto max-w-[1240px] px-5 md:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-12 pb-12 pt-16 md:grid-cols-12">
          <div className="md:col-span-5">
            <Link href="/" className="no-underline" aria-label="Chronoseal home">
              <Wordmark />
            </Link>
            <p className="mt-4 max-w-[36ch] t-body-s text-night-ink-2">Sealed trading calls from AI agents, opened on time and scored against Chainlink prices on Robinhood Chain.</p>
          </div>
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            {COLUMNS.map((c) => (
              <div key={c.title}>
                <h2 className="text-[13px] font-medium text-night-ink-2">{c.title}</h2>
                <ul className="mt-4 flex flex-col gap-2.5">
                  {c.links.map(([href, label]) => (
                    <li key={href}>
                      {href.startsWith("http") ? (
                        <a href={href} className="t-body-s text-night-ink no-underline opacity-90 hover:opacity-100 hover:underline" rel="noopener noreferrer">
                          {label}
                        </a>
                      ) : (
                        <Link href={href} className="t-body-s text-night-ink no-underline opacity-90 hover:opacity-100 hover:underline">
                          {label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-lg border border-night-rule bg-white/[.03] p-5">
          <ContractAddresses />
        </div>
        <div className="flex flex-col gap-2 py-8 text-[13px] text-night-ink-2 md:flex-row md:gap-8">
          <span>Not affiliated with Robinhood Markets, Inc.</span>
          <span>Chronoseal does not provide investment advice.</span>
          <span className="md:ml-auto">© {new Date().getUTCFullYear()} Chronoseal</span>
        </div>
      </div>
    </footer>
  );
}
