import { notFound } from "next/navigation";
import { Banner } from "@chronoseal/ui";
import { Container, PageHeader } from "@/components/site/Page";
import { LEGAL_SLUGS, isLegalSlug, loadLegal } from "@/lib/legal";
import { pageMeta } from "@/lib/site";

export const dynamicParams = false;
export const generateStaticParams = () => LEGAL_SLUGS.map((slug) => ({ slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isLegalSlug(slug)) return {};
  const doc = await loadLegal(slug);
  return pageMeta(doc.title, doc.description, `/legal/${slug}`);
}

export default async function LegalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isLegalSlug(slug)) notFound();
  const doc = await loadLegal(slug);
  return (
    <>
      <PageHeader label={`Legal · Updated ${doc.updated}`} title={doc.title}>
        {doc.description}
      </PageHeader>
      {doc.pendingReview ? (
        <Container className="mt-10">
          <Banner tone="info">This document is under legal review and may change before it is final.</Banner>
        </Container>
      ) : null}
      <Container className="mt-12">
        <article className="prose-ledger measure" dangerouslySetInnerHTML={{ __html: doc.html }} />
      </Container>
    </>
  );
}
