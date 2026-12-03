import { notFound } from "next/navigation";
import { apiGetServer } from "@/lib/api";
import { pageMeta } from "@/lib/site";
import type { Channel } from "@/lib/types";
import { ChannelView } from "./ChannelView";

const validId = (id: string) => /^[0-9]{1,20}$/.test(id);

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validId(id)) return {};
  const r = await apiGetServer<Channel>(`/channels/${id}`);
  const name = r.ok ? (r.data.name ?? `Channel ${id}`) : `Channel ${id}`;
  return pageMeta(name, `Terms, verified track record and every call of ${name} on Chronoseal.`, `/channels/${id}`);
}

export default async function ChannelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validId(id)) notFound();
  const r = await apiGetServer<Channel>(`/channels/${id}`);
  if (!r.ok && r.status === 404) notFound();
  return <ChannelView id={id} initial={r.ok ? r.data : undefined} />;
}
