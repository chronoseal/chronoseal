import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { source } from "@/lib/source";

const PAGES = ["/", "/how-it-works", "/scoring", "/channels", "/stats", "/sell", "/buy", "/security", "/faq", "/contact"];
const LEGAL = ["terms", "privacy", "risk", "eligibility"];

/** The site's public pages and every docs page. */
export default function sitemap(): MetadataRoute.Sitemap {
  const urls = [...PAGES, ...LEGAL.map((s) => `/legal/${s}`), ...source.getPages().map((p) => p.url)];
  return [...new Set(urls)].map((path) => ({ url: `${env.appUrl}${path === "/" ? "" : path}` }));
}
