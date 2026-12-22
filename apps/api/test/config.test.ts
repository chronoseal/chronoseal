import { describe, expect, it } from "vitest";
import { loadConfig, settingsFrom } from "../src/config.js";

const key = "ab".repeat(32);
const required = {
  DATABASE_URL: "postgres://x",
  RPC_HTTP_URL_PRIMARY: "https://rpc.example",
  APP_URL: "https://example.org",
  APP_DOMAIN: "example.org",
  SESSION_PEPPER: key,
  WEBHOOK_SECRET_KEK: key,
  IP_HASH_KEY: key,
};

describe("configuration", () => {
  it("lists every missing setting", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL[\s\S]*SESSION_PEPPER/);
  });

  it("treats empty values as not set", () => {
    const c = loadConfig({ ...required, RPC_HTTP_URL_SECONDARY: "", SENTRY_DSN: "", REDIS_URL: "", ASSETS_DIR: "", ASSETS_BASE_URL: "", PORT: "" });
    expect(c.RPC_HTTP_URL_SECONDARY).toBeUndefined();
    expect(c.SENTRY_DSN).toBeUndefined();
    expect(c.REDIS_URL).toBeUndefined();
    expect(c.ASSETS_DIR).toBeUndefined();
    expect(c.PORT).toBe(4000);
  });

  it("still rejects a value that is set but wrong", () => {
    expect(() => loadConfig({ ...required, SENTRY_DSN: "not a url" })).toThrow(/SENTRY_DSN/);
  });

  it("turns Privy login on with the app ID, using Privy's published keys unless a fixed key is set", () => {
    expect(settingsFrom(loadConfig(required)).privy).toBeNull();
    expect(settingsFrom(loadConfig({ ...required, PRIVY_APP_ID: "app" })).privy).toEqual({
      appId: "app",
      verificationKey: null,
      keysUrl: "https://auth.privy.io/api/v1/apps/app/jwks.json",
    });
    const s = settingsFrom(loadConfig({ ...required, PRIVY_APP_ID: "app", PRIVY_VERIFICATION_KEY: "-----BEGIN PUBLIC KEY-----\\nABC\\n-----END PUBLIC KEY-----" }));
    expect(s.privy?.verificationKey).toBe("-----BEGIN PUBLIC KEY-----\nABC\n-----END PUBLIC KEY-----");
  });
});
