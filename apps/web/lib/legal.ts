import { readFile } from "node:fs/promises";
import path from "node:path";
import { Marked } from "marked";

export const LEGAL_SLUGS = ["terms", "privacy", "risk", "eligibility"] as const;
export type LegalSlug = (typeof LEGAL_SLUGS)[number];
export const REVIEW_MARKER = "<!-- COUNSEL-REVIEW-REQUIRED -->";

export interface LegalDoc {
  slug: LegalSlug;
  title: string;
  description: string;
  updated: string;
  html: string;
  pendingReview: boolean;
}

const marked = new Marked({ gfm: true });

export function isLegalSlug(s: string): s is LegalSlug {
  return (LEGAL_SLUGS as readonly string[]).includes(s);
}

/** Parses a small `key: value` front matter block followed by Markdown. Content is repository text only. */
export function parseLegal(slug: LegalSlug, source: string): LegalDoc {
  // Windows checkouts may turn line endings into CRLF; the format is the same either way.
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, "\n"));
  if (!m) throw new Error(`content/legal/${slug}.md has no front matter`);
  const meta = Object.fromEntries(
    m[1]!.split("\n").map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
  for (const k of ["title", "description", "updated"]) if (!meta[k]) throw new Error(`content/legal/${slug}.md is missing ${k}`);
  const body = m[2]!;
  return {
    slug,
    title: meta.title!,
    description: meta.description!,
    updated: meta.updated!,
    pendingReview: body.includes(REVIEW_MARKER),
    html: marked.parse(body.replace(REVIEW_MARKER, ""), { async: false }) as string,
  };
}

export async function loadLegal(slug: LegalSlug): Promise<LegalDoc> {
  const file = path.join(process.cwd(), "content", "legal", `${slug}.md`);
  return parseLegal(slug, await readFile(file, "utf8"));
}
