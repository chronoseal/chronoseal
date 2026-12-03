import type { Metadata } from "next";

export const SITE_NAME = "Chronoseal";

export const NAV = [
  { href: "/channels", label: "Channels" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/scoring", label: "Scoring" },
  { href: "/sell", label: "Sell" },
  { href: "/buy", label: "Buy" },
  { href: "/docs", label: "Docs" },
] as const;

/** Title, description and an Open Graph image drawn from the page title. */
export function pageMeta(title: string, description: string, path = "/"): Metadata {
  const og = `/og?title=${encodeURIComponent(title)}`;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: SITE_NAME, images: [{ url: og, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [og] },
  };
}

export const ELIGIBILITY_TEXT =
  "Chronoseal scores calls on Stock Token prices. Stock Tokens are not available to US persons and are restricted in some countries. Chronoseal never transfers Stock Tokens, but you are responsible for complying with your local rules.";
