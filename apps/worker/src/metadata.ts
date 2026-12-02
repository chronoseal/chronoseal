import { and, eq, lte, or, sql } from "drizzle-orm";
import { keccak256, toHex } from "viem";
import type { Logger } from "pino";
import { METADATA_MAX_BYTES, parseMetadataBytes } from "@chronoseal/core";
import { channels, keeperAttempts, type Database } from "@chronoseal/db";
import { safeRequest } from "@chronoseal/outbound";

export type DocumentFetcher = (uri: string) => Promise<Uint8Array>;

/** https only, public addresses only, 5 s, 8 KB. */
export const fetchPublicDocument: DocumentFetcher = async (uri) => {
  const r = await safeRequest(uri, { timeoutMs: 5000, maxBytes: METADATA_MAX_BYTES });
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return r.body;
};

export interface MetadataTickResult {
  ok: number;
  mismatch: number;
  unreachable: number;
}

const RETRY_S = 3600;

/**
 * Fetches channel metadata documents named onchain and keeps them only when their keccak256 matches
 * the committed hash and they pass the schema. Unreachable documents are retried hourly.
 */
export class MetadataFetcher {
  constructor(
    private readonly db: Database,
    private readonly fetch: DocumentFetcher = fetchPublicDocument,
    private readonly now: () => Date = () => new Date(),
    private readonly log?: Logger,
  ) {}

  async tick(limit = 20): Promise<MetadataTickResult> {
    const now = this.now();
    const due = await this.db
      .select({ id: channels.channelId, uri: channels.metadataUri, hash: channels.metadataHash, status: channels.metadataStatus })
      .from(channels)
      .leftJoin(keeperAttempts, and(eq(keeperAttempts.job, "metadata"), eq(keeperAttempts.target, sql`'channel:' || ${channels.channelId}::text`)))
      .where(or(eq(channels.metadataStatus, "pending"), and(eq(channels.metadataStatus, "unreachable"), or(sql`${keeperAttempts.nextAttemptAt} is null`, lte(keeperAttempts.nextAttemptAt, now)))))
      .limit(limit);
    const r: MetadataTickResult = { ok: 0, mismatch: 0, unreachable: 0 };
    for (const c of due) {
      const target = `channel:${c.id}`;
      let bytes: Uint8Array;
      try {
        bytes = await this.fetch(c.uri);
      } catch (e) {
        r.unreachable++;
        await this.setStatus(c.id, c.uri, "unreachable", null);
        const next = new Date(now.getTime() + RETRY_S * 1000);
        const values = { job: "metadata", target, attempts: 1, nextAttemptAt: next, lastError: String(e).slice(0, 300), updatedAt: now };
        await this.db
          .insert(keeperAttempts)
          .values(values)
          .onConflictDoUpdate({ target: [keeperAttempts.job, keeperAttempts.target], set: { attempts: sql`${keeperAttempts.attempts} + 1`, nextAttemptAt: next, lastError: values.lastError, updatedAt: now } });
        continue;
      }
      await this.db.delete(keeperAttempts).where(and(eq(keeperAttempts.job, "metadata"), eq(keeperAttempts.target, target)));
      const parsed = parseMetadataBytes(bytes);
      const hashOk = keccak256(toHex(bytes)).toLowerCase() === c.hash.toLowerCase();
      if (hashOk && parsed.ok && parsed.value.schema === "chronoseal.channel.v1") {
        r.ok++;
        await this.setStatus(c.id, c.uri, "ok", parsed.value);
      } else {
        r.mismatch++;
        this.log?.warn({ channelId: c.id.toString(), hashOk, issues: parsed.ok ? [] : parsed.issues }, "channel metadata does not match");
        await this.setStatus(c.id, c.uri, "mismatch", null);
      }
    }
    return r;
  }

  /** Only updates when the URI is still the one fetched, so a newer setMetadata is never overwritten. */
  private async setStatus(id: bigint, uri: string, status: "ok" | "mismatch" | "unreachable", metadata: unknown) {
    await this.db
      .update(channels)
      .set({ metadataStatus: status, metadata })
      .where(and(eq(channels.channelId, id), eq(channels.metadataUri, uri)));
  }
}

