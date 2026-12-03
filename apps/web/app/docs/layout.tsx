import type { ReactNode } from "react";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider";
import { source } from "@/lib/source";

/** Docs sit under the site header; the sidebar and table of contents start below it. */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RootProvider theme={{ enabled: false }} search={{ options: { api: "/api/search" } }}>
      <div style={{ "--fd-banner-height": "64px" } as React.CSSProperties}>
        <DocsLayout tree={source.pageTree} nav={{ title: <span className="t-label">Documentation</span>, url: "/docs" }} sidebar={{ collapsible: false }} themeSwitch={{ enabled: false }}>
          {children}
        </DocsLayout>
      </div>
    </RootProvider>
  );
}
