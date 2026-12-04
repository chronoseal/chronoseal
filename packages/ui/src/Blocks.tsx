import type { ReactNode } from "react";
import { cn } from "./cn";

/** A section's quiet name, above its heading. The index is kept for anchors, not shown. */
export function SectionRule({ title, className, id }: { index?: string; title: string; className?: string; id?: string }) {
  return (
    <div id={id} className={cn("flex items-center gap-3", className)}>
      <span className="h-1.5 w-1.5 rounded-full bg-signal" aria-hidden />
      <span className="t-label text-ink-2">{title}</span>
    </div>
  );
}

/** Left-aligned empty state: a mono label, one sentence, one action. */
export function EmptyState({ label, children, action, className }: { label: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-start gap-3 rounded-lg border border-dashed border-rule-strong bg-paper-raised/60 px-6 py-8", className)}>
      <span className="t-h4 text-ink">{label}</span>
      <p className="t-body text-ink-2 measure">{children}</p>
      {action}
    </div>
  );
}

/** Placeholder rows while data loads (no shimmer). */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col", className)} aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-12 items-center gap-4 border-b border-rule last:border-0">
          <div className="h-3 w-1/3 rounded-pill bg-paper-sunken" />
          <div className="h-3 w-1/4 rounded-pill bg-paper-sunken" />
          <div className="ml-auto h-3 w-16 rounded-pill bg-paper-sunken" />
        </div>
      ))}
    </div>
  );
}

/** A notice strip. Caution notices cannot be dismissed while the condition holds. */
export function Banner({ tone = "caution", children, action }: { tone?: "caution" | "info"; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="w-full px-4 pt-3 md:px-8">
      <div
        className={cn(
          "mx-auto flex max-w-[1240px] items-center gap-4 rounded-lg border px-4 py-2.5 t-body-s",
          tone === "caution" ? "border-caution/30 bg-caution-bg text-caution" : "border-rule bg-paper-raised text-ink-2",
        )}
      >
        <span className="flex-1">{children}</span>
        {action}
      </div>
    </div>
  );
}

/** Two-column list of terms and values. */
export function RuledList({ items, className }: { items: { term: ReactNode; value: ReactNode }[]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]", className)}>
      {items.map((it, i) => (
        <div key={i} className="contents">
          <dt className="border-b border-rule py-3 t-body-s text-ink-2">{it.term}</dt>
          <dd className="border-b border-rule py-3 text-right t-data">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
