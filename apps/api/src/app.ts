import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import { hasZodFastifySchemaValidationErrors, jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { and, eq, gt, isNull } from "drizzle-orm";
import { sessions } from "@chronoseal/db";
import { FreshnessSource, RateLimiter, rateHeaders, type ApiDeps, type FailureMode, type Freshness } from "./lib/context.js";
import { hashIp, hashToken } from "./lib/crypto.js";
import { ApiError, unauthenticated } from "./lib/errors.js";
import { authRoutes } from "./routes/auth.js";
import { publicRoutes } from "./routes/public.js";
import { channelRoutes } from "./routes/channels.js";
import { callRoutes } from "./routes/calls.js";
import { meRoutes } from "./routes/me.js";
import { relayRoutes } from "./routes/relay.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { streamRoutes, StreamHub } from "./routes/stream.js";

export const SESSION_COOKIE = "cs_session";
export const BLOCK_HEADER = "X-Chronoseal-Block";

export interface Session {
  id: string;
  address: string;
  kind: "browser" | "agent";
}

declare module "fastify" {
  interface FastifyRequest {
    session: Session | null;
    ipHash: string;
    freshness: Freshness | undefined;
  }
  interface FastifyInstance {
    deps: ApiDeps;
    limiter: RateLimiter;
    freshness: FreshnessSource;
    hub: StreamHub;
    now: () => Date;
  }
}

export type App = FastifyInstance;

/** Applies a named limit to this request; throws 429 when exceeded and sets the RateLimit headers. */
export async function limit(req: FastifyRequest, reply: FastifyReply, scope: string, key: string, max: number, windowMs: number, mode: FailureMode): Promise<void> {
  const r = await req.server.limiter.check(scope, key, max, windowMs, mode);
  reply.headers(rateHeaders(r));
}

export function requireSession(req: FastifyRequest): Session {
  if (!req.session) throw unauthenticated();
  return req.session;
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export async function buildApp(deps: ApiDeps): Promise<App> {
  const now = deps.now ?? (() => new Date());
  const app = Fastify({
    loggerInstance: deps.log,
    trustProxy: deps.settings.trustProxy,
    bodyLimit: 1024 * 1024,
    genReqId: () => `req_${randomBytes(9).toString("base64url")}`,
    requestIdHeader: false,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate("deps", deps);
  app.decorate("now", now);
  app.decorate("limiter", new RateLimiter(deps.kv, now, deps.log));
  app.decorate("freshness", new FreshnessSource(deps.db, deps.settings.staleAfterMs, now));
  app.decorate("hub", new StreamHub(deps, now));
  app.decorateRequest("session", null);
  app.decorateRequest("ipHash", "");
  app.decorateRequest("freshness", undefined);
  app.addHook("onClose", async () => app.hub.stop());

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: { title: "Chronoseal API", version: "1.0.0", description: "Public records, wallet sign-in, sealed delivery relay and webhooks." },
      servers: [{ url: "/" }],
      components: {
        securitySchemes: {
          cookie: { type: "apiKey", in: "cookie", name: SESSION_COOKIE },
          bearer: { type: "http", scheme: "bearer" },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(cookie);
  await app.register(cors, {
    // The website's own origin is always allowed; CORS_ORIGINS adds more.
    origin: [...new Set([new URL(deps.settings.appUrl).origin, ...deps.settings.corsOrigins])],
    credentials: true,
    exposedHeaders: [BLOCK_HEADER, "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset", "Retry-After", "X-Request-Id"],
  });

  app.addHook("onRequest", async (req, reply) => {
    reply.header("X-Request-Id", req.id);
    reply.header("X-Content-Type-Options", "nosniff");
    req.ipHash = hashIp(deps.settings.ipHashKey, req.ip);
    req.session = await resolveSession(req, deps);

    if (MUTATING.has(req.method) && req.headers.authorization === undefined) {
      // Cookie-authenticated and browser sign-in requests must come from an allowed origin.
      const origin = req.headers.origin;
      const fromBrowser = origin !== undefined || req.cookies[SESSION_COOKIE] !== undefined;
      if (fromBrowser && (origin === undefined || !allowedOrigin(origin, deps))) {
        throw new ApiError(403, "FORBIDDEN", "Requests that change data must come from the Chronoseal app.");
      }
    }
    if (req.method === "GET" && req.url.startsWith("/v1/")) {
      if (req.session) await limit(req, reply, "auth-get", req.session.address, 600, 60_000, "open");
      else await limit(req, reply, "public-get", req.ipHash, 300, 60_000, "open");
    }
  });

  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/v1/") && !req.url.startsWith("/v1/stream") && !req.url.startsWith("/v1/me/stream")) {
      req.freshness = await app.freshness.get();
    }
  });

  app.addHook("preSerialization", async (req, reply, payload) => {
    if (req.freshness && payload && typeof payload === "object" && !Array.isArray(payload) && reply.statusCode < 400 && !("error" in payload)) {
      return { ...(payload as object), meta: req.freshness };
    }
    return payload;
  });

  app.addHook("onSend", async (req, reply) => {
    if (req.freshness?.indexedBlock) reply.header(BLOCK_HEADER, req.freshness.indexedBlock);
  });

  app.setErrorHandler((err, req, reply) => {
    const send = (status: number, code: string, message: string, details: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
      reply.headers(headers);
      return reply.status(status).send({ error: { code, message, details, requestId: req.id } });
    };
    if (err instanceof ApiError) return send(err.status, err.code, err.message, err.details, err.headers);
    if (hasZodFastifySchemaValidationErrors(err)) {
      const issues = err.validation.map((v) => ({ path: [err.validationContext, ...v.instancePath.split("/").filter(Boolean)], message: v.message }));
      return send(400, "VALIDATION_FAILED", "The request is not valid.", { issues });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.code === "FST_ERR_CTP_BODY_TOO_LARGE" || e.statusCode === 413) return send(413, "PAYLOAD_TOO_LARGE", "The request body is too large.");
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) return send(400, "VALIDATION_FAILED", e.message ?? "The request is not valid.");
    req.log.error({ err }, "request failed");
    // Only the route pattern goes with the report: no URL values, query, body or headers.
    deps.onServerError?.(err, { route: req.routeOptions?.url ?? "unknown", method: req.method, requestId: req.id });
    if (isDependencyDown(err)) return send(503, "SERVICE_UNAVAILABLE", "A service the API depends on is unavailable. Try again shortly.");
    return send(500, "INTERNAL", "Something went wrong. The error has been logged.");
  });

  app.setNotFoundHandler((req, reply) => {
    reply.status(404).send({ error: { code: "NOT_FOUND", message: `No route for ${req.method} ${req.url.split("?")[0]}.`, details: {}, requestId: req.id } });
  });

  app.get("/v1/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  await app.register(publicRoutes);
  await app.register(authRoutes);
  await app.register(channelRoutes);
  await app.register(callRoutes);
  await app.register(meRoutes);
  await app.register(relayRoutes);
  await app.register(webhookRoutes);
  await app.register(streamRoutes);
  return app as unknown as App;
}

export function allowedOrigin(origin: string, deps: ApiDeps): boolean {
  const allowed = new Set([...deps.settings.corsOrigins, new URL(deps.settings.appUrl).origin]);
  return allowed.has(origin);
}

async function resolveSession(req: FastifyRequest, deps: ApiDeps): Promise<Session | null> {
  const auth = req.headers.authorization;
  let token: string | undefined;
  if (auth !== undefined) {
    const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(auth);
    if (!m) throw unauthenticated("The Authorization header must be 'Bearer <token>'.");
    token = m[1];
  } else {
    token = req.cookies[SESSION_COOKIE];
  }
  if (!token) return null;
  const id = hashToken(deps.settings.sessionPepper, token);
  const now = deps.now?.() ?? new Date();
  const [s] = await deps.db
    .select({ id: sessions.id, address: sessions.address, kind: sessions.kind })
    .from(sessions)
    .where(and(eq(sessions.id, id), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)));
  if (!s) {
    if (auth !== undefined) throw unauthenticated("The session token is invalid or expired.");
    return null;
  }
  return s;
}

function isDependencyDown(err: unknown): boolean {
  const s = String((err as { code?: string })?.code ?? "") + " " + String((err as Error)?.message ?? "");
  return /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|57P0[1-3]|08\d\d\d|CONNECTION_|connection terminated/i.test(s);
}
