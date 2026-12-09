import { env } from "@/lib/env";
import { respond } from "@/preview/sample-data.mjs";

export const dynamic = "force-dynamic";

/**
 * The hosted preview's stand-in for the API: sample data on the site's own address, so a preview
 * deployment needs no API, database or chain. Answers only when NEXT_PUBLIC_PREVIEW=1; a real
 * deployment gets 404 here and reads the API at NEXT_PUBLIC_API_URL.
 */
export function GET(req: Request): Response {
  if (!env.preview) return Response.json({ error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
  const u = new URL(req.url);
  // 204 tells the browser's EventSource there is no live stream, so it stops reconnecting.
  if (u.pathname === "/v1/stream/public") return new Response(null, { status: 204 });
  const { status, body } = respond(u.pathname, u.searchParams);
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
