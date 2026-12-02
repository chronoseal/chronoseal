import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { auditLog, webhookAttempts, webhookEvents, webhookQueue, webhooks } from "@chronoseal/db";
import { UnsafeUrlError, WEBHOOK_EVENT_TYPES, checkUrlForm, encryptSecret, newWebhookSecret, resolvePublic, uuidFromKey } from "@chronoseal/outbound";
import { limit, requireSession } from "../app.js";
import { ApiError, notFound } from "../lib/errors.js";
import { iso } from "../lib/format.js";

export const MAX_WEBHOOKS_PER_USER = 5;

export const webhookRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, settings } = app.deps;
  const Params = z.object({ id: z.uuid() });

  const mgmt = async (req: Parameters<typeof limit>[0], reply: Parameters<typeof limit>[1], address: string) =>
    limit(req, reply, "webhooks", address, 30, 3_600_000, "closed");

  async function own(id: string, owner: string) {
    const [w] = await db
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.id, id), eq(webhooks.owner, owner)));
    if (!w) throw notFound("WEBHOOK_NOT_FOUND", "No such webhook.");
    return w;
  }

  const view = (w: typeof webhooks.$inferSelect) => ({
    id: w.id,
    url: w.url,
    events: w.events,
    enabled: w.enabled,
    consecutiveFailures: w.consecutiveFailures,
    createdAt: iso(w.createdAt),
  });

  app.post(
    "/v1/me/webhooks",
    {
      schema: {
        tags: ["webhooks"],
        summary: "Create a webhook. The signing secret is returned once.",
        body: z
          .object({
            url: z.string().max(500),
            events: z
              .array(z.enum(WEBHOOK_EVENT_TYPES))
              .min(1)
              .max(WEBHOOK_EVENT_TYPES.length)
              .refine((e) => new Set(e).size === e.length, "events must not repeat"),
          })
          .strict(),
      },
    },
    async (req, reply) => {
      const s = requireSession(req);
      await mgmt(req, reply, s.address);
      let url: URL;
      try {
        url = checkUrlForm(req.body.url);
        await resolvePublic(url.hostname, app.deps.resolver);
      } catch (e) {
        if (e instanceof UnsafeUrlError) throw new ApiError(400, "WEBHOOK_URL_INVALID", e.message);
        throw e;
      }
      const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(webhooks).where(eq(webhooks.owner, s.address));
      if ((count?.n ?? 0) >= MAX_WEBHOOKS_PER_USER) throw new ApiError(409, "LIMIT_REACHED", `You can have at most ${MAX_WEBHOOKS_PER_USER} webhooks.`);
      const secret = newWebhookSecret();
      const now = app.now();
      const [w] = await db
        .insert(webhooks)
        .values({ owner: s.address, url: url.toString(), secretEnc: encryptSecret(settings.webhookKek, secret), events: req.body.events, createdAt: now })
        .returning();
      await db.insert(auditLog).values({ actor: s.address, action: "webhook.create", target: w!.id, meta: { host: url.hostname, events: req.body.events }, ipHash: req.ipHash, at: now });
      return reply.status(201).send({ ...view(w!), secret });
    },
  );

  app.get("/v1/me/webhooks", { schema: { tags: ["webhooks"], summary: "Your webhooks (secrets are never shown again)" } }, async (req) => {
    const s = requireSession(req);
    const rows = await db.select().from(webhooks).where(eq(webhooks.owner, s.address)).orderBy(desc(webhooks.createdAt));
    return { data: rows.map(view) };
  });

  app.delete("/v1/me/webhooks/:id", { schema: { tags: ["webhooks"], summary: "Delete a webhook", params: Params } }, async (req, reply) => {
    const s = requireSession(req);
    await mgmt(req, reply, s.address);
    const w = await own(req.params.id, s.address);
    await db.delete(webhooks).where(and(eq(webhooks.id, w.id), eq(webhooks.owner, s.address)));
    await db.insert(auditLog).values({ actor: s.address, action: "webhook.delete", target: w.id, ipHash: req.ipHash, at: app.now() });
    return { ok: true };
  });

  app.post("/v1/me/webhooks/:id/test", { schema: { tags: ["webhooks"], summary: "Queue a ping event to this webhook", params: Params } }, async (req, reply) => {
    const s = requireSession(req);
    await mgmt(req, reply, s.address);
    const w = await own(req.params.id, s.address);
    const now = app.now();
    const key = `ping:${w.id}:${randomUUID()}`;
    const id = uuidFromKey(key);
    await db.transaction(async (tx) => {
      await tx.insert(webhookEvents).values({ id, deliveryId: id, owner: s.address, type: "ping", payload: { id, type: "ping", createdAt: now.toISOString(), finality: "final", data: {} }, createdAt: now });
      await tx.insert(webhookQueue).values({ eventId: id, webhookId: w.id, nextAttemptAt: now });
    });
    return reply.status(202).send({ queued: true, deliveryId: id, enabled: w.enabled });
  });

  app.get("/v1/me/webhooks/:id/attempts", { schema: { tags: ["webhooks"], summary: "The last 100 delivery attempts", params: Params } }, async (req) => {
    const s = requireSession(req);
    const w = await own(req.params.id, s.address);
    const rows = await db
      .select({ a: webhookAttempts, type: webhookEvents.type, deliveryId: webhookEvents.deliveryId })
      .from(webhookAttempts)
      .innerJoin(webhookEvents, eq(webhookEvents.id, webhookAttempts.eventId))
      .where(eq(webhookAttempts.webhookId, w.id))
      .orderBy(desc(webhookAttempts.attemptedAt), desc(webhookAttempts.id))
      .limit(100);
    return {
      data: rows.map((r) => ({
        deliveryId: r.deliveryId,
        type: r.type,
        attempt: r.a.attempt,
        statusCode: r.a.statusCode,
        error: r.a.error,
        durationMs: r.a.durationMs,
        attemptedAt: iso(r.a.attemptedAt),
      })),
    };
  });
};
