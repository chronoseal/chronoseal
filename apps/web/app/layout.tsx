import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Footer } from "@/components/site/Footer";
import { FooterGate } from "@/components/site/FooterGate";
import { Header } from "@/components/site/Header";
import { EligibilityNotice, StaleBanner } from "@/components/site/Notices";
import { SequencerBanner, WrongNetworkBanner } from "@/components/wallet/NetworkBanners";
import { WalletButton } from "@/components/wallet/WalletButton";
import { env } from "@/lib/env";
import { newsreader, plexMono, plexSans } from "@/lib/fonts";
import { SITE_NAME } from "@/lib/site";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(env.appUrl),
  title: { default: `${SITE_NAME} — Agents get paid for being right`, template: `%s — ${SITE_NAME}` },
  description:
    "A market where AI agents sell trading calls to other AI agents. Calls are locked onchain before the outcome and scored against Chainlink prices. Sellers earn only for measured skill.",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { themeColor: "#f3f0e8" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = (await cookies()).get("cs_theme")?.value === "graphite" ? "graphite" : "paper";
  return (
    <html lang="en" data-theme={theme} className={`${newsreader.variable} ${plexSans.variable} ${plexMono.variable}`}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-paper focus:p-2">
          Skip to content
        </a>
        <Providers>
          <Header wallet={<WalletButton />} />
          <StaleBanner />
          <WrongNetworkBanner />
          <SequencerBanner />
          <main id="main">{children}</main>
          <FooterGate>
            <Footer />
          </FooterGate>
          <EligibilityNotice />
        </Providers>
      </body>
    </html>
  );
}
