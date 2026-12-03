/** Countries blocked from the site, from GEOBLOCK_COUNTRIES (comma-separated ISO 3166-1 alpha-2). */
export function blockedCountries(value: string | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter((c) => /^[A-Z]{2}$/.test(c)),
  );
}

/** Paths that stay reachable for blocked visitors. */
export function isExempt(path: string): boolean {
  return path === "/unavailable" || path.startsWith("/legal/") || path.startsWith("/_next/") || path === "/icon.svg" || path === "/robots.txt" || path.startsWith("/og");
}
