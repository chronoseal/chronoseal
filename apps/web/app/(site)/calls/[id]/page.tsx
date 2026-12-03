import { notFound } from "next/navigation";
import { apiGetServer } from "@/lib/api";
import { pageMeta } from "@/lib/site";
import type { Call } from "@/lib/types";
import { CallView } from "./CallView";

const validId = (id: string) => /^[0-9]{1,20}$/.test(id);

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validId(id)) return {};
  return pageMeta(`Call #${id}`, `The fingerprint, opening, prices and score of call #${id} on Chronoseal, each linked to the chain.`, `/calls/${id}`);
}

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validId(id)) notFound();
  const r = await apiGetServer<Call>(`/calls/${id}`);
  if (!r.ok && r.status === 404) notFound();
  return <CallView id={id} initial={r.ok ? r.data : undefined} />;
}
