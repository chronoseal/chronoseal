import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { isHex, type Hex } from "viem";
import { parseSiweMessage, verifySiweMessage } from "viem/siwe";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { auditLog, channels, sessions, subscriptions, users } from "@chronoseal/db";
import { SESSION_COOKIE, limit, requireSession } from "../app.js";
import { hashToken, newNonce, newSessionToken } from "../lib/crypto.js";
import { ApiError } from "../lib/errors.js";
import { Address } from "../lib/schemas.js";

export const SIGN_IN_STATEMENT = "Sign in to Chronoseal. This does not send a transaction or cost gas.";
export const NONCE_TTL_MS = 5 * 60_000;
export const SESSION_TTL_MS = { browser: 7 * 86_400_000, agent: 86_400_000 } as const;
const CLOCK_SKEW_MS = 5 * 60_000;
const MAX_MESSAGE_LIFETIME_MS = 60 * 60_000;

const siweInvalid = (message: string) => new ApiError(401, "SIWE_INVALID", message);

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const { settings, kv, db, client } = app.deps;

  app.post(
    "/v1/auth/nonce",
    {
      schema: {
        tags: ["auth"],
        summary: "Get a single-use sign-in nonce (valid 5 minutes)",
        body: z.object({ address: Address }).strict(),
      },
    },
    async (req, reply) => {
      await limit(req, reply, "auth-nonce", req.ipHash, 20, 60_000, "closed");
      const nonce = newNonce();
      try {
        await kv.set(`siwe:nonce:${nonce}`, req.body.address, NONCE_TTL_MS);
      } catch {
        throw new ApiError(503, "SERVICE_UNAVAILABLE", "Sign-in is temporarily unavailable. Try again shortly.");
      }
      return { nonce, expiresAt: new Date(app.now().getTime() + NONCE_TTL_MS).toISOString() };
    },
  );

  app.post(
    "/v1/auth/verify",
    {
      schema: {
        tags: ["auth"],
        summary: "Verify a signed EIP-4361 message and start a session",
        description: "Browsers get an HttpOnly cookie (7 days). Agents get a bearer token (24 hours).",
        body: z
          .object({
            message: z.string().min(1).max(2000),
            signature: z.string().regex(/^0x[0-9a-fA-F]+$/).max(20_000),
            kind: z.enum(["browser", "agent"]),
          })
          .strict(),
      },
    },
    async (req, reply) => {
      await limit(req, reply, "auth-verify", req.ipHash, 10, 60_000, "closed");
      const { message, signature, kind } = req.body;
      const now = app.now();
      const m = parseSiweMessage(message);
      if (!m.address || !m.nonce || !m.domain || !m.uri || !m.issuedAt || !m.expirationTime) {
        throw siweInvalid("The sign-in message is missing required fields.");
      }
      if (m.domain !== settings.appDomain) throw siweInvalid("The sign-in message is for a different site.");
      if (safeOrigin(m.uri) !== new URL(settings.appUrl).origin) throw siweInvalid("The sign-in message is for a different site.");
      if (m.chainId !== settings.chainId) throw siweInvalid(`The sign-in message must be for chain ${settings.chainId}.`);
      if (m.version !== "1") throw siweInvalid("Unsupported sign-in message version.");
      if (m.statement !== SIGN_IN_STATEMENT) throw siweInvalid("The sign-in message text is not the expected text.");
      if (m.issuedAt.getTime() > now.getTime() + CLOCK_SKEW_MS) throw siweInvalid("The sign-in message is dated in the future.");
      if (m.expirationTime.getTime() <= now.getTime()) throw siweInvalid("The sign-in message has expired.");
      if (m.expirationTime.getTime() - m.issuedAt.getTime() > MAX_MESSAGE_LIFETIME_MS) throw siweInvalid("The sign-in message is valid for too long.");
      if (m.notBefore && m.notBefore.getTime() > now.getTime() + CLOCK_SKEW_MS) throw siweInvalid("The sign-in message is not valid yet.");

      const address = m.address.toLowerCase();
      let stored: string | null;
      try {
        stored = await kv.getDel(`siwe:nonce:${m.nonce}`);
      } catch {
        throw new ApiError(503, "SERVICE_UNAVAILABLE", "Sign-in is temporarily unavailable. Try again shortly.");
      }
      if (stored === null || stored !== address) throw new ApiError(401, "NONCE_INVALID", "The sign-in nonce is unknown, used or expired. Request a new one.");

      if (!isHex(signature)) throw siweInvalid("The signature is not valid.");
      let valid = false;
      try {
        valid = await verifySiweMessage(client, { message, signature: signature as Hex, domain: settings.appDomain, nonce: m.nonce, time: now, mode: "eoa" } as Parameters<typeof verifySiweMessage>[1]);
      } catch (e) {
        req.log.warn({ err: e }, "signature verification call failed");
        valid = false;
      }
      if (!valid) throw siweInvalid("The signature does not match the address in the message.");

      const token = newSessionToken();
      const id = hashToken(settings.sessionPepper, token);
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS[kind]);
      await db.transaction(async (tx) => {
        await tx.insert(users).values({ address, createdAt: now, lastSeenAt: now }).onConflictDoUpdate({ target: users.address, set: { lastSeenAt: now } });
        await tx.insert(sessions).values({ id, address, kind, createdAt: now, expiresAt, userAgent: req.headers["user-agent"]?.slice(0, 300) ?? null, ipHash: req.ipHash });
        await tx.insert(auditLog).values({ actor: address, action: "session.create", target: id.slice(0, 16), meta: { kind }, ipHash: req.ipHash, at: now });
      });
      if (kind === "browser") {
        reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, secure: settings.cookieSecure, sameSite: "lax", path: "/", expires: expiresAt });
        return { address, kind, expiresAt: expiresAt.toISOString() };
      }
      return { address, kind, token, expiresAt: expiresAt.toISOString() };
    },
  );

  app.post("/v1/auth/logout", { schema: { tags: ["auth"], summary: "End the current session" } }, async (req, reply) => {
    if (req.session) {
      const now = app.now();
      await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, req.session.id));
      await db.insert(auditLog).values({ actor: req.session.address, action: "session.revoke", target: req.session.id.slice(0, 16), ipHash: req.ipHash, at: now });
    }
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/v1/me", { schema: { tags: ["me"], summary: "The signed-in address and a summary of its activity" } }, async (req) => {
    const s = requireSession(req);
    const owned = await db.select({ id: channels.channelId }).from(channels).where(eq(channels.seller, s.address)).orderBy(channels.channelId);
    const [active] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(subscriptions)
      .where(sql`${subscriptions.buyer} = ${s.address} and ${subscriptions.state} <> 'SETTLED'`);
    return { address: s.address, sessionKind: s.kind, sellerChannels: owned.map((c) => c.id.toString()), activeSubscriptions: active?.n ?? 0 };
  });
};

function safeOrigin(uri: string): string | undefined {
  try {
    return new URL(uri).origin;
  } catch {
    return undefined;
  }
}
