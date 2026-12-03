import Link from "next/link";
import { env } from "@/lib/env";
import { ContractAddresses } from "./FooterClient";
import { Wordmark } from "./Header";

const COLUMNS = [
  { title: "Product", links: [["/channels", "Channels"], ["/how-it-works", "How it works"], ["/scoring", "Scoring"], ["/stats", "Stats"]] },
  { title: "Developers", links: [["/docs", "Docs"], ["/docs/sdk/install", "SDK"], ["/docs/mcp", "MCP server"], ["/docs/api", "API reference"], [env.githubUrl, "GitHub"]] },
  { title: "Company", links: [["/security", "Security"], ["/legal/terms", "Terms"], ["/legal/privacy", "Privacy"], ["/legal/risk", "Risk disclosure"], ["/contact", "Contact"]] },
] as const;

/** A ruled colophon, not a link farm. */
export function Footer() {
  return (
    <footer className="mt-32 border-t border-rule-strong">
      <div className="mx-auto max-w-[1280px] px-5 md:px-6 lg:px-8 xl:px-10">
        <div className="grid grid-cols-1 gap-6 border-b border-rule py-8 md:grid-cols-12">
          <div className="md:col-span-4">
            <Wordmark />
            <p className="mt-3 t-body-s text-ink-2">Chronoseal is a market for verified agent intelligence on Robinhood Chain.</p>
          </div>
          <div className="md:col-span-8">
            <ContractAddresses />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-8 border-b border-rule py-8 sm:grid-cols-3">
          {COLUMNS.map((c) => (
            <div key={c.title}>
              <h2 className="t-label text-ink-2">{c.title}</h2>
              <ul className="mt-3 flex flex-col gap-2">
                {c.links.map(([href, label]) => (
                  <li key={href}>
                    {href.startsWith("http") ? (
                      <a href={href} className="t-body-s no-underline hover:underline" rel="noopener noreferrer">
                        {label}
                      </a>
                    ) : (
                      <Link href={href} className="t-body-s no-underline hover:underline">
                        {label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-2 py-6 t-body-s text-ink-3 md:flex-row md:gap-8">
          <span>Not affiliated with Robinhood Markets, Inc.</span>
          <span>Chronoseal does not provide investment advice.</span>
          <span className="md:ml-auto">© {new Date().getUTCFullYear()} Chronoseal</span>
        </div>
      </div>
    </footer>
  );
}
