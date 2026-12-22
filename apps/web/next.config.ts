import type { NextConfig } from "next";
import { createMDX } from "fumadocs-mdx/next";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";
const apiOrigin = new URL(api).origin;
const rpcOrigin = new URL(process.env.NEXT_PUBLIC_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com").origin;
const walletConnect = (process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "") !== "";
// WalletConnect relays, its wallet registry and the verify frame, only when a project is configured.
const wcConnect = walletConnect ? " https://*.walletconnect.com wss://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.org https://*.reown.com wss://*.reown.com" : "";
const wcImages = walletConnect ? " https://*.walletconnect.com https://*.reown.com" : "";
const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";
// Browser error reports go to the DSN's own host only.
const sentryConnect = sentryDsn ? ` ${new URL(sentryDsn).origin}` : "";
/**
 * Where /v1 (and /assets) on the site's own address are forwarded. API_ORIGIN is the API server's
 * origin when it runs on its own host, so browsers stay on one origin. SAMPLE_API is the sample-data
 * server in the Codespaces preview. Both unset: the site doesn't forward anything.
 */
const apiProxy = (process.env.API_ORIGIN || process.env.SAMPLE_API || "").replace(/\/$/, "");
const wcFrames = walletConnect ? "frame-src https://verify.walletconnect.com https://verify.walletconnect.org" : "frame-src 'none'";

/** Content Security Policy: same-origin scripts and styles, data from the API, no framing. */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob:${wcImages}`,
  "font-src 'self'",
  `connect-src 'self' ${apiOrigin} ${rpcOrigin}${wcConnect}${sentryConnect}`,
  wcFrames,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@chronoseal/ui", "@chronoseal/core"],
  // Server-side error reporting stays a plain Node dependency, outside the bundles.
  serverExternalPackages: ["@chronoseal/monitoring", "@sentry/node"],
  // Optional peer modules of the wallet libraries that the browser build doesn't need.
  webpack: (cfg) => {
    cfg.externals = [...(Array.isArray(cfg.externals) ? cfg.externals : []), "pino-pretty", "lokijs", "encoding"];
    cfg.resolve.alias = { ...cfg.resolve.alias, "@react-native-async-storage/async-storage": false };
    return cfg;
  },
  // The Open Graph route reads these fonts at runtime.
  outputFileTracingIncludes: {
    "/legal/[slug]": ["./content/legal/*.md"],
    "/og": ["./node_modules/@fontsource/geist/files/geist-latin-400-normal.woff", "./node_modules/@fontsource/geist/files/geist-latin-600-normal.woff"],
  },
  // Before the site's own routes, so the hosted-preview handler at app/v1 never shadows the API.
  async rewrites() {
    const forward = apiProxy
      ? [
          { source: "/v1/:path*", destination: `${apiProxy}/v1/:path*` },
          { source: "/assets/:path*", destination: `${apiProxy}/assets/:path*` },
        ]
      : [];
    return { beforeFiles: forward, afterFiles: [], fallback: [] };
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
    ];
  },
};

export default createMDX()(config);
