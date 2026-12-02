import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { auditLog, sessions, users } from "@chronoseal/db";
import { ORIGIN, makeApi, nextIp, signIn, signInMessage, wallet, type TestApi } from "./helpers.js";

let t: TestApi;
beforeAll(async () => {
  t = await makeApi();
});
afterAll(async () => t?.close());

const verify = (payload: object, extra: { ip?: string; headers?: Record<string, string> } = {}) =>
  t.app.inject({ method: "POST", url: "/v1/auth/verify", payload, remoteAddress: extra.ip ?? nextIp(), headers: extra.headers });

describe("wallet sign-in", () => {
  it("issues an agent bearer token and records the session hashed", async () => {
    const a = wallet();
    const { message, signature } = await signInMessage(t, a);
    const r = await verify({ message, signature, kind: "agent" });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body).toMatchObject({ address: a.address.toLowerCase(), kind: "agent" });
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(body.expiresAt) - t.clock.now.getTime()).toBe(86_400_000);
    const rows = await t.db.select().from(sessions).where(eq(sessions.address, a.address.toLowerCase()));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toContain(body.token);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/);
    expect(await t.db.select().from(users).where(eq(users.address, a.address.toLowerCase()))).toHaveLength(1);
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.actor, a.address.toLowerCase()));
    expect(audit.map((x) => x.action)).toContain("session.create");

    const me = await t.app.inject({ url: "/v1/me", headers: { authorization: `Bearer ${body.token}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ address: a.address.toLowerCase(), sessionKind: "agent", sellerChannels: [], activeSubscriptions: 0 });
  });

  it("sets an HttpOnly, Secure, SameSite=Lax cookie for browsers", async () => {
    const a = wallet();
    const { message, signature } = await signInMessage(t, a);
    const r = await verify({ message, signature, kind: "browser" }, { headers: { origin: ORIGIN } });
    expect(r.statusCode).toBe(200);
    expect(r.json().token).toBeUndefined();
    const c = r.cookies.find((x) => x.name === "cs_session")!;
    expect(c).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    expect(Date.parse(String(c.expires)) - t.clock.now.getTime()).toBe(7 * 86_400_000);
    const me = await t.app.inject({ url: "/v1/me", cookies: { cs_session: c.value } });
    expect(me.json().address).toBe(a.address.toLowerCase());

    // logout from the browser revokes the session and clears the cookie
    const out = await t.app.inject({ method: "POST", url: "/v1/auth/logout", cookies: { cs_session: c.value }, headers: { origin: ORIGIN } });
    expect(out.statusCode).toBe(200);
    expect(out.cookies.find((x) => x.name === "cs_session")?.value).toBe("");
    expect((await t.app.inject({ url: "/v1/me", cookies: { cs_session: c.value } })).statusCode).toBe(401);
  });

  it("refuses browser sign-in from another origin", async () => {
    const a = wallet();
    const { message, signature } = await signInMessage(t, a);
    const r = await verify({ message, signature, kind: "browser" }, { headers: { origin: "https://evil.example" } });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe("FORBIDDEN");
  });

  it.each([
    ["another domain", { domain: "evil.example" }],
    ["another uri", { uri: "https://evil.example" }],
    ["another chain", { chainId: 1 }],
    ["altered text", { statement: "Sign in to win a prize." }],
    ["an expired message", { expirationTime: new Date("2026-11-20T11:59:00Z") }],
    ["a message dated in the future", { issuedAt: new Date("2026-11-20T13:00:00Z"), expirationTime: new Date("2026-11-20T13:05:00Z") }],
    ["a message valid for too long", { expirationTime: new Date("2026-11-21T12:00:00Z") }],
  ])("rejects %s with SIWE_INVALID", async (_name, over) => {
    const a = wallet();
    const { message, signature } = await signInMessage(t, a, over);
    const r = await verify({ message, signature, kind: "agent" });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe("SIWE_INVALID");
  });

  it("rejects a signature from another key", async () => {
    const a = wallet();
    const { message } = await signInMessage(t, a);
    const r = await verify({ message, signature: await wallet().signMessage({ message }), kind: "agent" });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe("SIWE_INVALID");
  });

  it("uses each nonce once and only for the address it was issued to", async () => {
    const a = wallet();
    const { message, signature } = await signInMessage(t, a);
    expect((await verify({ message, signature, kind: "agent" })).statusCode).toBe(200);
    const again = await verify({ message, signature, kind: "agent" });
    expect(again.statusCode).toBe(401);
    expect(again.json().error.code).toBe("NONCE_INVALID");

    const b = wallet();
    const r = await t.app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address: a.address }, remoteAddress: nextIp() });
    const { message: m2 } = await signInMessage(t, b);
    const swapped = m2.replace(/Nonce: \w+/, `Nonce: ${r.json().nonce}`);
    const res = await verify({ message: swapped, signature: await b.signMessage({ message: swapped }), kind: "agent" });
    expect(res.json().error.code).toBe("NONCE_INVALID");
  });

  it("expires nonces after five minutes", async () => {
    const a = wallet();
    const { message, signature } = await signInMessage(t, a);
    const saved = t.clock.now;
    t.clock.now = new Date(saved.getTime() + 5 * 60_000 + 1);
    try {
      const r = await verify({ message, signature, kind: "agent" });
      expect(r.json().error.code).toBe("NONCE_INVALID");
    } finally {
      t.clock.now = saved;
    }
  });

  it("validates bodies strictly", async () => {
    const bad = await t.app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address: "0x123" }, remoteAddress: nextIp() });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(bad.json().error.details.issues.length).toBeGreaterThan(0);
    const extra = await t.app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address: wallet().address, x: 1 }, remoteAddress: nextIp() });
    expect(extra.statusCode).toBe(400);
  });

  it("limits nonce requests per client and fails closed when the store is down", async () => {
    const ip = nextIp();
    const a = wallet();
    for (let i = 0; i < 20; i++) {
      const r = await t.app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address: a.address }, remoteAddress: ip });
      expect(r.statusCode).toBe(200);
      expect(r.headers["ratelimit-remaining"]).toBe(String(19 - i));
    }
    const over = await t.app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address: a.address }, remoteAddress: ip });
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe("RATE_LIMITED");
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);

    t.kv.down = true;
    try {
      const down = await t.app.inject({ method: "POST", url: "/v1/auth/nonce", payload: { address: a.address }, remoteAddress: nextIp() });
      expect(down.statusCode).toBe(503);
      expect(down.json().error.code).toBe("SERVICE_UNAVAILABLE");
    } finally {
      t.kv.down = false;
    }
  });

  it("treats malformed and revoked bearer tokens as unauthenticated", async () => {
    expect((await t.app.inject({ url: "/v1/me", headers: { authorization: "Basic abc" } })).json().error.code).toBe("UNAUTHENTICATED");
    expect((await t.app.inject({ url: "/v1/me", headers: { authorization: `Bearer ${"x".repeat(43)}` } })).statusCode).toBe(401);
    const h = await signIn(t, wallet());
    expect((await t.app.inject({ method: "POST", url: "/v1/auth/logout", headers: h })).statusCode).toBe(200);
    expect((await t.app.inject({ url: "/v1/me", headers: h })).statusCode).toBe(401);
  });

  it("ends agent sessions after 24 hours", async () => {
    const h = await signIn(t, wallet());
    const saved = t.clock.now;
    t.clock.now = new Date(saved.getTime() + 86_400_000 + 1000);
    try {
      expect((await t.app.inject({ url: "/v1/me", headers: h })).statusCode).toBe(401);
    } finally {
      t.clock.now = saved;
    }
  });

  it("requires an allowed origin for cookie-authenticated writes", async () => {
    const a = wallet();
    const { message, signature } = await signInMessage(t, a);
    const r = await verify({ message, signature, kind: "browser" }, { headers: { origin: ORIGIN } });
    const cookie = r.cookies.find((x) => x.name === "cs_session")!.value;
    const noOrigin = await t.app.inject({ method: "POST", url: "/v1/auth/logout", cookies: { cs_session: cookie } });
    expect(noOrigin.statusCode).toBe(403);
    const evil = await t.app.inject({ method: "POST", url: "/v1/auth/logout", cookies: { cs_session: cookie }, headers: { origin: "https://evil.example" } });
    expect(evil.statusCode).toBe(403);
    expect((await t.app.inject({ url: "/v1/me", cookies: { cs_session: cookie } })).statusCode).toBe(200);
  });
});
