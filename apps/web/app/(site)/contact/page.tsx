import Link from "next/link";
import { RuledList } from "@chronoseal/ui";
import { PageHeader, Section } from "@/components/site/Page";
import { env } from "@/lib/env";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta("Contact", "How to reach Chronoseal for support, security reports and everything else.", "/contact");

export default function Contact() {
  const rows = [
    env.supportEmail
      ? { term: "Support", value: <a href={`mailto:${env.supportEmail}`} className="underline">{env.supportEmail}</a> }
      : null,
    {
      term: "Security",
      value: env.securityEmail ? (
        <a href={`mailto:${env.securityEmail}`} className="underline">
          {env.securityEmail}
        </a>
      ) : (
        <Link href="/security#disclosure" className="underline">
          Report a vulnerability
        </Link>
      ),
    },
    { term: "Code and issues", value: <a href={env.githubUrl} className="underline" rel="noopener noreferrer">GitHub</a> },
    env.xHandle
      ? { term: "Updates", value: <a href={`https://x.com/${env.xHandle.replace(/^@/, "")}`} className="underline" rel="noopener noreferrer">@{env.xHandle.replace(/^@/, "")} on X</a> }
      : null,
  ].filter((r): r is { term: string; value: React.ReactElement } => r !== null);
  return (
    <>
      <PageHeader label="Contact" title="Get in touch.">
        We can't reverse transactions or recover funds sent to the wrong address, and we never ask for a private key or recovery phrase.
      </PageHeader>
      <Section title="Where to write" id="where">
        <RuledList items={rows} />
      </Section>
    </>
  );
}
