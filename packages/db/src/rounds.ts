import { and, eq } from "drizzle-orm";
import type { Database } from "./client.js";
import { feedRounds } from "./schema.js";

interface Round {
  roundId: bigint;
  answer: bigint;
  updatedAt: bigint;
}

/**
 * Round data never changes once published, so the feed_rounds table caches it forever.
 * Structurally matches the RoundCache interface of @chronoseal/chain.
 */
export function feedRoundCache(db: Database) {
  return {
    async get(feed: string, roundId: bigint): Promise<Round | undefined> {
      const [r] = await db
        .select()
        .from(feedRounds)
        .where(and(eq(feedRounds.feedAddress, feed.toLowerCase()), eq(feedRounds.roundId, roundId)));
      return r ? { roundId: r.roundId, answer: r.answer, updatedAt: BigInt(Math.floor(r.updatedAt.getTime() / 1000)) } : undefined;
    },
    async set(feed: string, r: Round): Promise<void> {
      if (r.answer < 0n) return;
      await db
        .insert(feedRounds)
        .values({ feedAddress: feed.toLowerCase(), roundId: r.roundId, answer: r.answer, updatedAt: new Date(Number(r.updatedAt) * 1000) })
        .onConflictDoNothing();
    },
  };
}
