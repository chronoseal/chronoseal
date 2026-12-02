import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { keccak256, toHex } from "viem";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { METADATA_MAX_BYTES, parseMetadataBytes } from "@chronoseal/core";
import { auditLog, calls, channels, deliveries, sellers, subscriptions } from "@chronoseal/db";
import { emitWebhookEvent, safeRequest } from "@chronoseal/outbound";
import { limit, requireSession } from "../app.js";
import { sha256Hex } from "../lib/crypto.js";
import { ApiError, forbidden } from "../lib/errors.js";
import { Hex32, Uint } from "../lib/schemas.js";

/** A sealed box adds 48 bytes to the plaintext; calls are small JSON documents. */
export const CIPHERTEXT_MIN_BYTES = 48;
export const CIPHERTEXT_MAX_BYTES = 4096;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

type ItemStatus =
  | "STORED"
  | "DUPLICATE"
  | "CONFLICT"
  | "CALL_NOT_INDEXED"
  | "NOT_YOUR_CALL"
  | "SUBSCRIPTION_NOT_FOUND"
  | "WRONG_CHANNEL"
  | "SUBSCRIPTION_NOT_OPEN"
  | "OUTSIDE_WINDOW"
  | "INVALID_CIPHERTEXT";

export type DocumentFetcher = (uri: string) => Promise<Uint8Array>;

export const relayRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, kv, store } = app.deps;
  const fetchDocument: DocumentFetcher =
    app.deps.fetchDocument ??
    (async (uri) => {
      const r = await safeRequest(uri, { timeoutMs: 5000, maxBytes: METADATA_MAX_BYTES });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      return r.body;
    });

  app.post(
    "/v1/deliveries",
    {
      bodyLimit: 2.5 * 1024 * 1024,
      schema: {
        tags: ["relay"],
        summary: "Deliver sealed calls to subscribers (sellers only)",
        description:
          "Each ciphertext is a libsodium sealed box to the subscription's delivery key; the relay never sees plaintext. " +
          "Items are checked one by one: a batch can partly succeed. Resending identical ciphertext is a no-op; different ciphertext for the same call and subscription is refused.",
        body: z
          .object({
            items: z
              .array(z.object({ callId: Uint, subId: Uint, ciphertext: z.string().min(1).max(8192) }).strict())
              .min(1)
              .max(500),
          })
          .strict(),
      },
    },
    async (req, reply) => {
      const s = requireSession(req);
      await limit(req, reply, "deliveries", s.address, 120, 60_000, "closed");
      const items = req.body.items;
      const callIds = [...new Set(items.map((i) => BigInt(i.callId)))];
      const subIds = [...new Set(items.map((i) => BigInt(i.subId)))];
      const [callRows, subRows] = await Promise.all([
        db.select().from(calls).where(inArray(calls.callId, callIds)),
        db.select().from(subscriptions).where(inArray(subscriptions.subId, subIds)),
      ]);
      const callMap = new Map(callRows.map((c) => [c.callId, c]));
      const subMap = new Map(subRows.map((x) => [x.subId, x]));
      const now = app.now();
      const results: { callId: string; subId: string; status: ItemStatus; retryAfterMs?: number }[] = [];
      const stored: { buyer: string; callId: bigint; subId: bigint; channelId: bigint; committedAt: Date; ciphertext: string }[] = [];
      let conflicts = 0;

      await db.transaction(async (tx) => {
        for (const item of items) {
          const callId = BigInt(item.callId);
          const subId = BigInt(item.subId);
          const res = (status: ItemStatus, extra: { retryAfterMs?: number } = {}) => results.push({ callId: item.callId, subId: item.subId, status, ...extra });
          if (!BASE64.test(item.ciphertext)) {
            res("INVALID_CIPHERTEXT");
            continue;
          }
          const bytes = Buffer.from(item.ciphertext, "base64");
          if (bytes.length < CIPHERTEXT_MIN_BYTES || bytes.length > CIPHERTEXT_MAX_BYTES) {
            res("INVALID_CIPHERTEXT");
            continue;
          }
          const call = callMap.get(callId);
          if (!call) {
            res("CALL_NOT_INDEXED", { retryAfterMs: 2000 });
            continue;
          }
          if (call.seller !== s.address) {
            res("NOT_YOUR_CALL");
            continue;
          }
          const sub = subMap.get(subId);
          if (!sub) {
            res("SUBSCRIPTION_NOT_FOUND", { retryAfterMs: 2000 });
            continue;
          }
          if (sub.channelId !== call.channelId) {
            res("WRONG_CHANNEL");
            continue;
          }
          if (sub.state !== "ACTIVE" && sub.state !== "CLOSED") {
            res("SUBSCRIPTION_NOT_OPEN");
            continue;
          }
          if (!(sub.startTime <= call.committedAt && call.committedAt < sub.endTime)) {
            res("OUTSIDE_WINDOW");
            continue;
          }
          const inserted = await tx
            .insert(deliveries)
            .values({ callId, subId, buyer: sub.buyer, ciphertext: bytes, receivedAt: now, latencyMs: Math.max(0, now.getTime() - call.committedAt.getTime()) })
            .onConflictDoNothing()
            .returning({ callId: deliveries.callId });
          if (inserted.length) {
            res("STORED");
            stored.push({ buyer: sub.buyer, callId, subId, channelId: call.channelId, committedAt: call.committedAt, ciphertext: item.ciphertext });
            await emitWebhookEvent(tx, {
              owner: sub.buyer,
              type: "delivery.created",
              key: `delivery:${callId}:${subId}`,
              at: now,
              data: { callId: item.callId, subId: item.subId, channelId: call.channelId.toString(), committedAt: call.committedAt.toISOString(), ciphertext: item.ciphertext },
            });
            continue;
          }
          const [existing] = await tx
            .select({ c: deliveries.ciphertext })
            .from(deliveries)
            .where(and(eq(deliveries.callId, callId), eq(deliveries.subId, subId)));
          if (existing?.c && Buffer.compare(existing.c, bytes) === 0) res("DUPLICATE");
          else {
            res("CONFLICT");
            conflicts++;
          }
        }
        await tx.insert(auditLog).values({
          actor: s.address,
          action: "delivery.batch",
          target: null,
          meta: { items: items.length, stored: stored.length, conflicts },
          ipHash: req.ipHash,
          at: now,
        });
      });

      for (const d of stored) {
        const msg = JSON.stringify({ type: "delivery.created", data: { callId: d.callId.toString(), subId: d.subId.toString(), channelId: d.channelId.toString(), committedAt: d.committedAt.toISOString(), ciphertext: d.ciphertext, receivedAt: now.toISOString() } });
        await kv.publish(`deliveries:${d.buyer}`, msg).catch((e: unknown) => req.log.warn({ err: e }, "delivery publish failed"));
      }
      return { results };
    },
  );

  app.post(
    "/v1/metadata",
    {
      bodyLimit: METADATA_MAX_BYTES,
      schema: {
        tags: ["relay"],
        summary: "Store a channel or seller profile document",
        description: "Validated, stored content-addressed, and returned with the keccak256 to pass to createChannel or setMetadata.",
        body: z.unknown(),
      },
    },
    async (req, reply) => {
      const s = requireSession(req);
      await limit(req, reply, "metadata", s.address, 20, 3_600_000, "closed");
      const parsed = parseMetadataBytes(Buffer.from(JSON.stringify(req.body ?? null)));
      if (!parsed.ok) throw new ApiError(422, "METADATA_SCHEMA", "The document does not match the metadata schema.", { issues: parsed.issues });
      const bytes = Buffer.from(JSON.stringify(parsed.value));
      if (bytes.length > METADATA_MAX_BYTES) throw new ApiError(413, "PAYLOAD_TOO_LARGE", `Metadata must be at most ${METADATA_MAX_BYTES} bytes.`);
      const key = `metadata/${sha256Hex(bytes)}.json`;
      await store.put(key, bytes, "application/json");
      const hash = keccak256(toHex(bytes));
      await db.insert(auditLog).values({ actor: s.address, action: "metadata.upload", target: key, meta: { schema: parsed.value.schema }, ipHash: req.ipHash, at: app.now() });
      return { uri: store.publicUrl(key), keccak256: hash, document: parsed.value };
    },
  );

  app.post(
    "/v1/sellers/profile",
    {
      schema: {
        tags: ["relay"],
        summary: "Set your seller profile from a stored profile document",
        body: z.object({ uri: z.url({ protocol: /^https$/ }).max(500), hash: Hex32 }).strict(),
      },
    },
    async (req, reply) => {
      const s = requireSession(req);
      await limit(req, reply, "metadata", s.address, 20, 3_600_000, "closed");
      const [owns] = await db.select({ n: sql<number>`count(*)::int` }).from(channels).where(eq(channels.seller, s.address));
      if (!owns?.n) throw forbidden("Create a channel before setting a seller profile.");
      let bytes: Uint8Array;
      try {
        bytes = await fetchDocument(req.body.uri);
      } catch {
        throw new ApiError(422, "METADATA_SCHEMA", "The profile document could not be fetched.");
      }
      if (keccak256(toHex(bytes)).toLowerCase() !== req.body.hash.toLowerCase()) throw new ApiError(422, "METADATA_SCHEMA", "The document's keccak256 does not match the hash given.");
      const parsed = parseMetadataBytes(bytes);
      if (!parsed.ok || parsed.value.schema !== "chronoseal.seller.v1") {
        throw new ApiError(422, "METADATA_SCHEMA", "The document is not a valid seller profile.", { issues: parsed.ok ? ["schema must be chronoseal.seller.v1"] : parsed.issues });
      }
      await db
        .update(sellers)
        .set({ displayName: parsed.value.displayName, profileUri: req.body.uri, profileHash: req.body.hash.toLowerCase() })
        .where(eq(sellers.address, s.address));
      await db.insert(auditLog).values({ actor: s.address, action: "seller.profile", target: s.address, ipHash: req.ipHash, at: app.now() });
      return { address: s.address, displayName: parsed.value.displayName, profileUri: req.body.uri, profileHash: req.body.hash.toLowerCase() };
    },
  );
};
