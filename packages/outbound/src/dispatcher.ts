import { and, asc, eq, isNull, lte, sql } from "drizzle-orm";
import { webhookAttempts, webhookEvents, webhookQueue, webhooks, type Database } from "@chronoseal/db";
import { safeRequest } from "./net.js";
import { decryptSecret, signatureHeader } from "./signing.js";

/** Delay before each retry after a failed attempt: 30s, 2m, 10m, 30m, 2h, 6h, 12h, 24h. */
export const RETRY_DELAYS_MS = [30e3, 120e3, 600e3, 1800e3, 7200e3, 21600e3, 43200e3, 86400e3] as const;
/** An endpoint is switched off after this many failed attempts in a row. */
export const DISABLE_AFTER_FAILURES = 50;

export type Sender = (url: string, init: { headers: Record<string, string>; body: string }) => Promise<{ status: number }>;

/** Production sender: public addresses only, no redirects, 5 s timeout. */
export const httpsSender: Sender = async (url, init) => {
  const r = await safeRequest(url, { method: "POST", headers: init.headers, body: init.body, timeoutMs: 5000, maxBytes: 64 * 1024 });
  return { status: r.status };
};

export interface DispatchResult {
  queued: number;
  sent: number;
  failed: number;
  disabled: number;
}

export class WebhookDispatcher {
  constructor(
    private readonly db: Database,
    private readonly kekHex: string,
    private readonly send: Sender = httpsSender,
    private readonly now: () => Date = () => new Date(),
    private readonly batch = 50,
  ) {}

  /** Matches new events to the owner's webhooks. Test pings are queued directly by the API. */
  async fanOut(): Promise<number> {
    const now = this.now();
    const rows = await this.db.execute(sql`
      insert into webhook_queue (event_id, webhook_id, next_attempt_at)
      select e.id, w.id, ${now}
      from webhook_events e
      join webhooks w on w.owner = e.owner and w.enabled and e.type = any(w.events) and e.created_at >= w.created_at
      where e.type <> 'ping' and e.created_at > ${new Date(now.getTime() - 3 * 86400e3)}
      on conflict do nothing
      returning event_id`);
    return Array.isArray(rows) ? rows.length : ((rows as { rows?: unknown[] }).rows?.length ?? 0);
  }

  async tick(): Promise<DispatchResult> {
    const result: DispatchResult = { queued: await this.fanOut(), sent: 0, failed: 0, disabled: 0 };
    const now = this.now();
    const due = await this.db
      .select({ q: webhookQueue, e: webhookEvents, w: webhooks })
      .from(webhookQueue)
      .innerJoin(webhookEvents, eq(webhookEvents.id, webhookQueue.eventId))
      .innerJoin(webhooks, eq(webhooks.id, webhookQueue.webhookId))
      .where(and(isNull(webhookQueue.doneAt), isNull(webhookQueue.gaveUpAt), lte(webhookQueue.nextAttemptAt, now), eq(webhooks.enabled, true)))
      .orderBy(asc(webhookQueue.nextAttemptAt))
      .limit(this.batch);

    for (const { q, e, w } of due) {
      const body = JSON.stringify(e.payload);
      const started = Date.now();
      let status: number | undefined;
      let error: string | undefined;
      try {
        const secret = decryptSecret(this.kekHex, w.secretEnc);
        const r = await this.send(w.url, {
          headers: {
            "Content-Type": "application/json",
            "User-Agent": "Chronoseal-Webhooks/1",
            "Chronoseal-Event": e.type,
            "Chronoseal-Delivery": e.deliveryId,
            "Chronoseal-Signature": signatureHeader(secret, body, Math.floor(this.now().getTime() / 1000)),
          },
          body,
        });
        status = r.status;
        if (status < 200 || status >= 300) error = `HTTP ${status}`;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      const attempt = q.attempts + 1;
      const ok = error === undefined;
      await this.db.transaction(async (tx) => {
        await tx.insert(webhookAttempts).values({
          eventId: e.id,
          webhookId: w.id,
          attempt,
          statusCode: status ?? null,
          error: error?.slice(0, 500) ?? null,
          durationMs: Date.now() - started,
          attemptedAt: now,
        });
        const where = and(eq(webhookQueue.eventId, e.id), eq(webhookQueue.webhookId, w.id));
        if (ok) {
          await tx.update(webhookQueue).set({ attempts: attempt, doneAt: now }).where(where);
          await tx.update(webhooks).set({ consecutiveFailures: 0 }).where(eq(webhooks.id, w.id));
          return;
        }
        const delay = RETRY_DELAYS_MS[attempt - 1];
        await tx
          .update(webhookQueue)
          .set(delay === undefined ? { attempts: attempt, gaveUpAt: now } : { attempts: attempt, nextAttemptAt: new Date(now.getTime() + delay) })
          .where(where);
        const [hook] = await tx
          .update(webhooks)
          .set({ consecutiveFailures: sql`${webhooks.consecutiveFailures} + 1` })
          .where(eq(webhooks.id, w.id))
          .returning({ failures: webhooks.consecutiveFailures });
        if (hook && hook.failures >= DISABLE_AFTER_FAILURES) {
          await tx.update(webhooks).set({ enabled: false }).where(eq(webhooks.id, w.id));
          result.disabled++;
        }
      });
      if (ok) result.sent++;
      else result.failed++;
    }
    return result;
  }
}
