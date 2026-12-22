"use client";
import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { cn } from "./cn";
import { shortHash } from "./format";

/** Middle-truncated hash or address with copy and an optional explorer link. */
export function Hash({ value, href, full, className, label }: { value: string; href?: string; full?: boolean; className?: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable: nothing to do
    }
  };
  return (
    <span className={cn("group inline-flex items-center gap-0.5 t-data", className)}>
      <span title={value} className={full ? "break-all" : undefined}>
        {full ? value : shortHash(value)}
      </span>
      <button type="button" onClick={copy} aria-label={`Copy ${label ?? "value"}`} className="-my-1 inline-flex h-6 w-6 items-center justify-center rounded text-ink-3 hover:text-ink">
        {copied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
      </button>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" aria-label="Open in block explorer" className="-my-1 inline-flex h-6 w-6 items-center justify-center rounded text-ink-3 hover:text-ink">
          <ExternalLink size={14} strokeWidth={1.5} />
        </a>
      ) : null}
    </span>
  );
}
