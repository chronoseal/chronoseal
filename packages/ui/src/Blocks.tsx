import type { ReactNode } from "react";
import { cn } from "./cn";

/** Full-width ink rule with a numbered mono label, opening a section like a chapter. */
export function SectionRule({ index, title, className, id }: { index?: string; title: string; className?: string; id?: string }) {
  return (
    <div id={id} className={cn("border-t border-rule-strong pt-4", className)}>
      <span className="t-label text-ink-2">
        {index ? `${index} — ` : ""}
        {title}
      </span>
    </div>
  );
}

/** Left-aligned empty state: a mono label, one sentence, one action. */
export function EmptyState({ label, children, action, className }: { label: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-start gap-3 border-t border-rule py-8", className)}>
      <span className="t-label text-ink">{label}</span>
      <p className="t-body text-ink-2 measure">{children}</p>
      {action}
    </div>
  );
}

/** Static hairline-ruled skeleton rows (no shimmer). */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col", className)} aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-11 items-center gap-4 border-b border-rule">
          <div className="h-3 w-1/3 rounded-sm bg-paper-sunken" />
          <div className="h-3 w-1/4 rounded-sm bg-paper-sunken" />
          <div className="ml-auto h-3 w-16 rounded-sm bg-paper-sunken" />
        </div>
      ))}
    </div>
  );
}

/** Full-width bar under the header. Caution banners cannot be dismissed while the condition holds. */
export function Banner({ tone = "caution", children, action }: { tone?: "caution" | "info"; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className={cn("w-full border-b", tone === "caution" ? "border-caution bg-caution-bg text-caution" : "border-rule bg-paper-raised text-ink-2")}>
      <div className="mx-auto flex max-w-[1280px] items-center gap-4 px-5 py-2.5 t-body-s md:px-10">
        <span className="flex-1">{children}</span>
        {action}
      </div>
    </div>
  );
}

/** Two-column ruled list of terms, as on a printed statement. */
export function RuledList({ items, className }: { items: { term: ReactNode; value: ReactNode }[]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]", className)}>
      {items.map((it, i) => (
        <div key={i} className="contents">
          <dt className="border-b border-rule py-2.5 t-label text-ink-2">{it.term}</dt>
          <dd className="border-b border-rule py-2.5 text-right t-data">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
