import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Container } from "@/components/site/Page";
import { AppGate, AppNav } from "./AppGate";

export const metadata: Metadata = { title: "App", robots: { index: false, follow: false } };

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Container className="pt-10 md:pt-14">
      <AppNav />
      <div className="mt-10">
        <AppGate>{children}</AppGate>
      </div>
    </Container>
  );
}
