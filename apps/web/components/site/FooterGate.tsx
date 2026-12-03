"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** The docs have their own full-height sidebar, so the site footer is left out there. */
export function FooterGate({ children }: { children: ReactNode }) {
  return usePathname().startsWith("/docs") ? null : <>{children}</>;
}
