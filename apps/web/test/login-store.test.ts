import { afterEach, describe, expect, it, vi } from "vitest";
import { hasPrivySession, loginStore } from "@/lib/login-store";

const storage = (keys: string[]) => ({ length: keys.length, key: (i: number) => keys[i] ?? null });

describe("wallet window loading", () => {
  afterEach(() => loginStore.reset());

  it("loads Privy at once only for a visitor who logged in before", () => {
    expect(hasPrivySession(storage(["cs_theme", "privy:token"]))).toBe(true);
    expect(hasPrivySession(storage(["cs_theme"]))).toBe(false);
    expect(hasPrivySession(undefined)).toBe(false);
  });

  it("asks for Privy on Connect and opens the window as soon as it is ready", () => {
    loginStore.login();
    expect(loginStore.get().wanted).toBe(true);
    const actions = { login: vi.fn(), connectWallet: vi.fn(), logout: vi.fn(async () => {}) };
    loginStore.publish({ ready: false, authenticated: false, identityToken: null }, actions);
    expect(actions.login).not.toHaveBeenCalled();
    loginStore.publish({ ready: true, authenticated: false, identityToken: null }, actions);
    expect(actions.login).toHaveBeenCalledTimes(1);
    loginStore.publish({ ready: true, authenticated: true, identityToken: "t" }, actions);
    expect(actions.login).toHaveBeenCalledTimes(1);
  });

  it("reconnects the wallet of a visitor who is still logged in", () => {
    const actions = { login: vi.fn(), connectWallet: vi.fn(), logout: vi.fn(async () => {}) };
    loginStore.publish({ ready: true, authenticated: true, identityToken: "t" }, actions);
    loginStore.login();
    expect(actions.connectWallet).toHaveBeenCalledTimes(1);
    expect(actions.login).not.toHaveBeenCalled();
  });
});
