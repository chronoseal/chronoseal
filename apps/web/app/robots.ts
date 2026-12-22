import type { MetadataRoute } from "next";
import { env } from "@/lib/env";

/** Public pages may be indexed; the signed-in app and the API may not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/app", "/v1/", "/api/"] }],
    sitemap: `${env.appUrl}/sitemap.xml`,
    host: env.appUrl,
  };
}
