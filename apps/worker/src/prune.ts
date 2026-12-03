import { and, isNotNull, lt, or, sql } from "drizzle-orm";
import { auditLog, deliveries, keeperAttempts, sessions, webhookAttempts, webhookEvents, webhookQueue, type Database } from "@chronoseal/db";

export const RETENTION_DAYS = 90;

export interface PruneResult {
  ciphertexts: number;
  sessions: number;
  webhookAttempts: number;
  webhookEvents: number;
  keeperAttempts: number;
  ipHashes: number;
}

/**
 * Removes what isn't needed after 90 days. Nothing here affects a score or a payment, all of
 * which live onchain.
 *
 * - Sealed delivery boxes: every call is public by then (horizons are at most 7 days), so the
 *   box adds nothing. The delivery row and its timing stay for the delivery record.
 * - Sessions that expired or were ended.
 * - Webhook attempts, and webhook events whose every delivery is finished.
 * - Keeper bookkeeping for targets untouched since.
 * - IP hashes in the audit log (the entries stay).
 */
export async function pruneOld(db: Database, now: Date, days = RETENTION_DAYS): Promise<PruneResult> {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const n = (rows: unknown[]) => rows.length;

  const ciphertexts = n(
    await db
      .update(deliveries)
      .set({ ciphertext: null })
      .where(and(lt(deliveries.receivedAt, cutoff), isNotNull(deliveries.ciphertext)))
      .returning({ callId: deliveries.callId }),
  );
  const sess = n(
    await db
      .delete(sessions)
      .where(or(lt(sessions.expiresAt, cutoff), lt(sessions.revokedAt, cutoff)))
      .returning({ id: sessions.id }),
  );
  const attempts = n(await db.delete(webhookAttempts).where(lt(webhookAttempts.attemptedAt, cutoff)).returning({ id: webhookAttempts.id }));
  const events = n(
    await db
      .delete(webhookEvents)
      .where(
        and(
          lt(webhookEvents.createdAt, cutoff),
          sql`not exists (select 1 from ${webhookQueue} q where q.event_id = ${webhookEvents.id} and q.done_at is null and q.gave_up_at is null)`,
        ),
      )
      .returning({ id: webhookEvents.id }),
  );
  const keepers = n(await db.delete(keeperAttempts).where(lt(keeperAttempts.updatedAt, cutoff)).returning({ job: keeperAttempts.job }));
  const ips = n(
    await db
      .update(auditLog)
      .set({ ipHash: null })
      .where(and(lt(auditLog.at, cutoff), isNotNull(auditLog.ipHash)))
      .returning({ id: auditLog.id }),
  );
  return { ciphertexts, sessions: sess, webhookAttempts: attempts, webhookEvents: events, keeperAttempts: keepers, ipHashes: ips };
}
