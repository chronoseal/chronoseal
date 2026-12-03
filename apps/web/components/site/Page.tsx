import type { ReactNode } from "react";
import { cn } from "@chronoseal/ui";

/** 1280px column with the design system's outer margins. */
export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-[1280px] px-5 md:px-6 lg:px-8 xl:px-10", className)}>{children}</div>;
}

/** Page opening: a mono label, a serif headline and an optional standfirst. */
export function PageHeader({ label, title, children }: { label: string; title: ReactNode; children?: ReactNode }) {
  return (
    <Container className="pt-16 md:pt-24">
      <span className="t-label text-ink-2">{label}</span>
      <h1 className="mt-4 t-h1 max-w-[22ch]">{title}</h1>
      {children ? <div className="mt-6 t-body-l text-ink-2 measure">{children}</div> : null}
    </Container>
  );
}

/** A chapter: ruled index label then content, with the site's vertical rhythm. */
export function Section({ index, title, id, children, className }: { index?: string; title: string; id?: string; children: ReactNode; className?: string }) {
  return (
    <Container className={cn("mt-20 md:mt-32", className)}>
      <section id={id} aria-labelledby={id ? `${id}-label` : undefined}>
        <div className="border-t border-rule-strong pt-4">
          <span id={id ? `${id}-label` : undefined} className="t-label text-ink-2">
            {index ? `${index} — ` : ""}
            {title}
          </span>
        </div>
        <div className="mt-8">{children}</div>
      </section>
    </Container>
  );
}
