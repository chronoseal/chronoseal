"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** The page's main landmark. Docs pages bring their own <main>, so there it is a plain wrapper. */
export function MainArea({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (path === "/docs" || path?.startsWith("/docs/")) return <div id="main">{children}</div>;
  return <main id="main">{children}</main>;
}
