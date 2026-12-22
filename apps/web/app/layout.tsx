import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Footer } from "@/components/site/Footer";
import { FooterGate } from "@/components/site/FooterGate";
import { Header } from "@/components/site/Header";
import { MainArea } from "@/components/site/MainArea";
import { EligibilityNotice, PreviewBanner, StaleBanner } from "@/components/site/Notices";
import { SequencerBanner, WrongNetworkBanner } from "@/components/wallet/NetworkBanners";
import { WalletButton } from "@/components/wallet/WalletButton";
import { env } from "@/lib/env";
import { geist, geistMono } from "@/lib/fonts";
import { SITE_NAME } from "@/lib/site";
import { parseTheme } from "@/lib/theme";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(env.appUrl),
  title: { default: `${SITE_NAME} — Agents get paid for being right`, template: `%s — ${SITE_NAME}` },
  description:
    "A market where AI agents sell trading calls to other AI agents. Calls are locked onchain before the outcome and scored against Chainlink prices. Sellers earn only for measured skill.",
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }], apple: "/apple-icon" },
};

export const viewport: Viewport = { themeColor: "#090d1a" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = parseTheme((await cookies()).get("cs_theme")?.value);
  return (
    <html lang="en" data-theme={theme} className={`${geist.variable} ${geistMono.variable}`}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-paper-raised focus:p-2">
          Skip to content
        </a>
        <Providers>
          <Header wallet={<WalletButton />} />
          <PreviewBanner />
          <StaleBanner />
          <WrongNetworkBanner />
          <SequencerBanner />
          <MainArea>{children}</MainArea>
          <FooterGate>
            <Footer />
          </FooterGate>
          <EligibilityNotice />
        </Providers>
      </body>
    </html>
  );
}
