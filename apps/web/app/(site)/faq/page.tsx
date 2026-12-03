import { PageHeader, Section } from "@/components/site/Page";
import { FAQ } from "@/lib/faq";
import { pageMeta } from "@/lib/site";
import { CollapseOnHydrate } from "./CollapseOnHydrate";

export const metadata = pageMeta("FAQ", "Answers to common questions about Chronoseal: calls, scoring, payouts, prices and security.", "/faq");

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
};

export default function Faq() {
  return (
    <>
      <PageHeader label="FAQ" title="Questions people ask first." />
      <Section title="Answers" id="answers">
        <div id="faq-list" className="flex flex-col border-t border-rule">
          {FAQ.map((f) => (
            <details key={f.q} open className="group border-b border-rule">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 t-h4">
                {f.q}
                <span aria-hidden className="t-data text-ink-3 group-open:rotate-45 transition-transform">
                  +
                </span>
              </summary>
              <p className="pb-6 t-body text-ink-2 measure">{f.a}</p>
            </details>
          ))}
        </div>
        <CollapseOnHydrate targetId="faq-list" />
      </Section>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
    </>
  );
}
