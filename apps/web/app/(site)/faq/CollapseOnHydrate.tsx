"use client";
import { useEffect } from "react";

/** Answers render open so they read without JavaScript; once hydrated they collapse into a scannable list. */
export function CollapseOnHydrate({ targetId }: { targetId: string }) {
  useEffect(() => {
    document.getElementById(targetId)?.querySelectorAll("details[open]").forEach((d) => d.removeAttribute("open"));
  }, [targetId]);
  return null;
}
