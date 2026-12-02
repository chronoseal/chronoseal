import { and, eq, gte, lte, sql } from "drizzle-orm";
import { webhookEvents, webhooks, type Tx } from "@chronoseal/db";
import { uuidFromKey } from "./signing.js";

export const WEBHOOK_EVENT_TYPES = [
  "delivery.created",
  "call.resolved",
  "subscription.created",
  "subscription.period_closed",
  "subscription.settled",
  "ping",
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export interface EmitInput {
  owner: string;
  type: WebhookEventType;
  data: Record<string, unknown>;
  /** Stable identity of the source (for chain events: tx hash, log index, owner). */
  key: string;
  /** Chain-derived events carry their block, so a "final" copy follows once it is finalized. */
  sourceBlock?: bigint;
  finality?: "soft" | "final";
  at?: Date;
}

function payload(deliveryId: string, type: string, at: Date, finality: "soft" | "final", data: Record<string, unknown>) {
  return { id: deliveryId, type, createdAt: at.toISOString(), finality, data };
}

/**
 * Writes an event to the outbox if the owner has an enabled webhook for its type. Idempotent:
 * the same key always produces the same delivery id.
 */
export async function emitWebhookEvent(tx: Tx, e: EmitInput): Promise<boolean> {
  const owner = e.owner.toLowerCase();
  const [hook] = await tx
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.owner, owner), eq(webhooks.enabled, true), sql`${e.type} = any(${webhooks.events})`))
    .limit(1);
  if (!hook) return false;
  const finality = e.finality ?? "soft";
  const base = uuidFromKey(e.key);
  const deliveryId = finality === "final" ? `${base}:final` : base;
  const at = e.at ?? new Date();
  const rows = await tx
    .insert(webhookEvents)
    .values({
      id: finality === "final" ? uuidFromKey(`${e.key}:final`) : base,
      deliveryId,
      owner,
      type: e.type,
      payload: payload(deliveryId, e.type, at, finality, e.data),
      finality: e.sourceBlock === undefined ? null : finality,
      sourceBlock: e.sourceBlock ?? null,
      createdAt: at,
    })
    .onConflictDoNothing()
    .returning({ id: webhookEvents.id });
  return rows.length > 0;
}

/** Writes the "final" copy of every soft chain event at or below the finalized block. */
export async function promoteWebhookEvents(tx: Tx, finalized: bigint, at = new Date()): Promise<number> {
  const soft = await tx
    .select()
    .from(webhookEvents)
    .where(
      and(
        eq(webhookEvents.finality, "soft"),
        lte(webhookEvents.sourceBlock, finalized),
        sql`not exists (select 1 from webhook_events f where f.delivery_id = ${webhookEvents.deliveryId} || ':final')`,
      ),
    );
  let n = 0;
  for (const s of soft) {
    const deliveryId = `${s.deliveryId}:final`;
    const p = s.payload as { data: Record<string, unknown> };
    const rows = await tx
      .insert(webhookEvents)
      .values({
        id: uuidFromKey(`final:${s.id}`),
        deliveryId,
        owner: s.owner,
        type: s.type,
        payload: payload(deliveryId, s.type, at, "final", p.data),
        finality: "final",
        sourceBlock: s.sourceBlock,
        createdAt: at,
      })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });
    n += rows.length;
  }
  return n;
}

/**
 * After a reorg, removes soft events from orphaned blocks that have not been attempted yet.
 * Anything already sent stays sent: that is what "soft" tells the receiver.
 */
export async function dropOrphanedWebhookEvents(tx: Tx, fromBlock: bigint): Promise<number> {
  const rows = await tx
    .delete(webhookEvents)
    .where(
      and(
        eq(webhookEvents.finality, "soft"),
        gte(webhookEvents.sourceBlock, fromBlock),
        sql`not exists (select 1 from webhook_attempts a where a.event_id = ${webhookEvents.id})`,
      ),
    )
    .returning({ id: webhookEvents.id });
  return rows.length;
}
