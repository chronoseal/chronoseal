import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT, exportJWK, exportSPKI, generateKeyPair, type CryptoKey } from "jose";
import { auditLog, sessions } from "@chronoseal/db";
import { ORIGIN, makeApi, nextIp, wallet, type TestApi } from "./helpers.js";

const APP_ID = "test-privy-app";
let t: TestApi;
let off: TestApi;
let published: TestApi;
let keyServer: Server;
let signer: CryptoKey;
let stranger: CryptoKey;
let rotated: { privateKey: CryptoKey; kid: string };
let current: { privateKey: CryptoKey; kid: string };

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  signer = pair.privateKey;
  stranger = (await generateKeyPair("ES256")).privateKey;
  t = await makeApi({ privy: { appId: APP_ID, verificationKey: await exportSPKI(pair.publicKey), keysUrl: "http://127.0.0.1:9/unused" } });
  off = await makeApi();
  // Privy publishes several keys at once while it rotates them; tokens name theirs with "kid".
  const a = await generateKeyPair("ES256");
  const b = await generateKeyPair("ES256");
  rotated = { privateKey: a.privateKey, kid: "old" };
  current = { privateKey: b.privateKey, kid: "new" };
  const keys = [
    { ...(await exportJWK(a.publicKey)), kid: "old", alg: "ES256", use: "sig" },
    { ...(await exportJWK(b.publicKey)), kid: "new", alg: "ES256", use: "sig" },
  ];
  keyServer = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys }));
  });
  await new Promise<void>((r) => keyServer.listen(0, "127.0.0.1", r));
  const { port } = keyServer.address() as AddressInfo;
  published = await makeApi({ privy: { appId: APP_ID, verificationKey: null, keysUrl: `http://127.0.0.1:${port}/jwks.json` } });
});
afterAll(async () => {
  await t?.close();
  await off?.close();
  await published?.close();
  await new Promise((r) => keyServer?.close(r));
});

interface Linked {
  type: string;
  address: string;
  chain_type: string;
  connector_type?: string;
}

async function identityToken(accounts: Linked[], o: { key?: CryptoKey; kid?: string; audience?: string; issuer?: string; expiresInS?: number } = {}) {
  const iat = Math.floor(t.clock.now.getTime() / 1000);
  return new SignJWT({ linked_accounts: JSON.stringify(accounts) })
    .setProtectedHeader(o.kid ? { alg: "ES256", kid: o.kid } : { alg: "ES256" })
    .setSubject("did:privy:test-user")
    .setIssuer(o.issuer ?? "privy.io")
    .setAudience(o.audience ?? APP_ID)
    .setIssuedAt(iat)
    .setExpirationTime(iat + (o.expiresInS ?? 3600))
    .sign(o.key ?? signer);
}

const ext = (address: string): Linked => ({ type: "wallet", address, chain_type: "ethereum", connector_type: "injected" });

const login = (api: TestApi, payload: object, headers: Record<string, string> = { origin: ORIGIN }) =>
  api.app.inject({ method: "POST", url: "/v1/auth/privy", payload, headers, remoteAddress: nextIp() });

describe("wallet login through Privy", () => {
  it("starts a browser session for the connected wallet and records how", async () => {
    const a = wallet();
    const r = await login(t, { identityToken: await identityToken([ext(a.address)]), address: a.address });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ address: a.address.toLowerCase(), kind: "browser" });
    expect(r.json().token).toBeUndefined();
    const cookie = r.cookies.find((c) => c.name === "cs_session");
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
    const me = await t.app.inject({ method: "GET", url: "/v1/me", cookies: { cs_session: cookie!.value } });
    expect(me.json().address).toBe(a.address.toLowerCase());
    const rows = await t.db.select().from(sessions).where(eq(sessions.address, a.address.toLowerCase()));
    expect(rows).toHaveLength(1);
    const audit = await t.db.select().from(auditLog).where(eq(auditLog.actor, a.address.toLowerCase()));
    expect(audit.at(-1)?.meta).toEqual({ kind: "browser", via: "privy" });
  });

  it("picks the connected wallet when several are linked", async () => {
    const [a, b] = [wallet(), wallet()];
    const r = await login(t, { identityToken: await identityToken([ext(a.address), ext(b.address)]), address: b.address });
    expect(r.statusCode).toBe(200);
    expect(r.json().address).toBe(b.address.toLowerCase());
  });

  it.each([
    ["a wallet the token doesn't list", async (addr: string) => ({ token: await identityToken([ext(wallet().address)]), address: addr })],
    ["an embedded wallet", async (addr: string) => ({ token: await identityToken([{ ...ext(addr), connector_type: "embedded" }]), address: addr })],
    ["a token signed by another key", async (addr: string) => ({ token: await identityToken([ext(addr)], { key: stranger }), address: addr })],
    ["a token for another app", async (addr: string) => ({ token: await identityToken([ext(addr)], { audience: "other-app" }), address: addr })],
    ["a token from another issuer", async (addr: string) => ({ token: await identityToken([ext(addr)], { issuer: "example.com" }), address: addr })],
    ["an expired token", async (addr: string) => ({ token: await identityToken([ext(addr)], { expiresInS: -60 }), address: addr })],
    ["a token that isn't a JWT", async (addr: string) => ({ token: "not-a-token", address: addr })],
  ])("refuses %s", async (_name, make) => {
    const a = wallet();
    const { token, address } = await make(a.address);
    const r = await login(t, { identityToken: token, address });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe("PRIVY_INVALID");
    expect(r.cookies.find((c) => c.name === "cs_session")).toBeUndefined();
  });

  it("refuses a login from another site", async () => {
    const a = wallet();
    const r = await login(t, { identityToken: await identityToken([ext(a.address)]), address: a.address }, { origin: "https://evil.example" });
    expect(r.statusCode).toBe(403);
  });

  it("checks tokens against every key Privy publishes for the app", async () => {
    for (const k of [current, rotated]) {
      const a = wallet();
      const r = await login(published, { identityToken: await identityToken([ext(a.address)], { key: k.privateKey, kid: k.kid }), address: a.address });
      expect(r.statusCode).toBe(200);
      expect(r.json().address).toBe(a.address.toLowerCase());
    }
    const a = wallet();
    const forged = await login(published, { identityToken: await identityToken([ext(a.address)], { key: stranger, kid: "new" }), address: a.address });
    expect(forged.statusCode).toBe(401);
    expect(forged.json().error.code).toBe("PRIVY_INVALID");
  });

  it("is off when no Privy app is configured", async () => {
    const a = wallet();
    const r = await login(off, { identityToken: await identityToken([ext(a.address)]), address: a.address });
    expect(r.statusCode).toBe(404);
  });
});
