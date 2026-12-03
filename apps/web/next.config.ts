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
 * Preview only: when SAMPLE_API is set (the Codespaces preview), /v1 on the site's own address is
 * passed to the sample-data server, so one forwarded port serves both. Unset in every real deployment.
 */
const sampleApi = process.env.SAMPLE_API ?? "";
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
    "/og": ["./node_modules/@fontsource/newsreader/files/newsreader-latin-400-normal.woff", "./node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff"],
  },
  async rewrites() {
    return sampleApi ? [{ source: "/v1/:path*", destination: `${sampleApi.replace(/\/$/, "")}/v1/:path*` }] : [];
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
