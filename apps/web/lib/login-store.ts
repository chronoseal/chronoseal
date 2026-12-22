"use client";
import { useSyncExternalStore } from "react";

/**
 * The wallet window's state, shared between the lazily loaded Privy bridge and the rest of the site.
 * Privy's code is only fetched when someone connects, or straight away for a returning visitor.
 */
export interface LoginState {
  /** Privy's code should be on the page. */
  wanted: boolean;
  /** Privy has loaded and knows whether the visitor is logged in. */
  ready: boolean;
  authenticated: boolean;
  identityToken: string | null;
}

export interface LoginActions {
  login: () => void;
  connectWallet: () => void;
  logout: () => Promise<void>;
}

let state: LoginState = { wanted: false, ready: false, authenticated: false, identityToken: null };
let actions: LoginActions | null = null;
let pending: "login" | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<LoginState>) {
  const merged = { ...state, ...next };
  if ((Object.keys(merged) as (keyof LoginState)[]).every((k) => merged[k] === state[k])) return;
  state = merged;
  for (const l of listeners) l();
}

export const loginStore = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Loads Privy's code if it isn't on the page yet. */
  load() {
    set({ wanted: true });
  },
  /** Opens the wallet window, loading Privy first when needed. */
  login() {
    if (state.ready && actions) {
      if (state.authenticated) actions.connectWallet();
      else actions.login();
      return;
    }
    pending = "login";
    set({ wanted: true });
  },
  async logout() {
    pending = null;
    if (actions) await actions.logout();
  },
  /** Called by the Privy bridge whenever Privy's state changes. */
  publish(next: Omit<LoginState, "wanted">, a: LoginActions) {
    actions = a;
    set(next);
    if (next.ready && pending === "login") {
      pending = null;
      if (next.authenticated) a.connectWallet();
      else a.login();
    }
  },
  /** Back to the start; for tests. */
  reset() {
    state = { wanted: false, ready: false, authenticated: false, identityToken: null };
    actions = null;
    pending = null;
    for (const l of listeners) l();
  },
};

const server: LoginState = { wanted: false, ready: false, authenticated: false, identityToken: null };

export function useLoginState(): LoginState {
  return useSyncExternalStore(loginStore.subscribe, loginStore.get, () => server);
}

/** A visitor who logged in through Privy before has its keys in this browser's storage. */
export function hasPrivySession(storage: Pick<Storage, "length" | "key"> | undefined): boolean {
  if (!storage) return false;
  for (let i = 0; i < storage.length; i++) if (storage.key(i)?.startsWith("privy:")) return true;
  return false;
}
