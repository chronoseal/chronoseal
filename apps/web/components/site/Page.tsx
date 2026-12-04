import type { ReactNode } from "react";
import { cn } from "@chronoseal/ui";

/** 1240px column with the design system's outer margins. */
export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-[1240px] px-5 md:px-6 lg:px-8", className)}>{children}</div>;
}

/** Page opening: a short label, the headline and an optional standfirst, above a faint horizon. */
export function PageHeader({ label, title, children }: { label: string; title: ReactNode; children?: ReactNode }) {
  return (
    <Container className="rise pt-14 md:pt-20">
      <span className="inline-flex h-7 items-center rounded-pill border border-rule bg-paper-raised px-3 text-[13px] font-medium text-ink-2">{label}</span>
      <h1 className="mt-5 t-h1 max-w-[22ch]">{title}</h1>
      {children ? <div className="mt-5 t-body-l text-ink-2 measure">{children}</div> : null}
      <div aria-hidden className="horizon-line mt-10 opacity-60 md:mt-12" />
    </Container>
  );
}

/** A chapter with the site's vertical rhythm. `index` is kept for anchors only; chapters are not numbered. */
export function Section({ title, id, children, className }: { index?: string; title: string; id?: string; children: ReactNode; className?: string }) {
  return (
    <Container className={cn("mt-20 md:mt-28", className)}>
      <section id={id} aria-labelledby={id ? `${id}-label` : undefined} className="scroll-mt-24">
        <span id={id ? `${id}-label` : undefined} className="inline-flex items-center gap-2 text-[14px] font-medium text-signal-ink">
          <span aria-hidden className="h-1.5 w-1.5 rounded-pill bg-signal" />
          {title}
        </span>
        <div className="mt-5">{children}</div>
      </section>
    </Container>
  );
}
