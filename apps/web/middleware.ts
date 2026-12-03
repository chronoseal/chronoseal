import { NextResponse, type NextRequest } from "next/server";
import { blockedCountries, isExempt } from "./lib/geoblock";

const BLOCKED = blockedCountries(process.env.GEOBLOCK_COUNTRIES);

/** Sends visitors from blocked countries to /unavailable. The country comes from the hosting edge. */
export function middleware(req: NextRequest) {
  if (BLOCKED.size === 0 || isExempt(req.nextUrl.pathname)) return NextResponse.next();
  const country = req.headers.get("x-vercel-ip-country")?.toUpperCase();
  if (country && BLOCKED.has(country)) {
    const url = req.nextUrl.clone();
    url.pathname = "/unavailable";
    url.search = "";
    return NextResponse.rewrite(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
