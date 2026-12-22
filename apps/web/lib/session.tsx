"use client";
import { useIdentityToken, usePrivy } from "@privy-io/react-auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { ApiRequestError, apiAuth } from "./api";
import { walletsEnabled } from "./wallet";

export interface Me {
  address: string;
  sessionKind: "browser" | "agent";
  sellerChannels: string[];
  activeSubscriptions: number;
}

interface SessionState {
  me: Me | null;
  /** Where the connected wallet stands; "connect" means it still has to log in through the wallet window. */
  step: SessionStep;
  /** Working out whether the connected wallet has a session, or starting one. */
  loading: boolean;
  /** The connected wallet has a session as itself. */
  ready: boolean;
  error: string | null;
  /** Opens the wallet window; connecting is the whole login. */
  connect: () => void;
  /** Ends the session and disconnects the wallet. */
  disconnect: () => Promise<void>;
  /** Tries the last failed step again. */
  retry: () => void;
}

const Ctx = createContext<SessionState | null>(null);

interface Login {
  ready: boolean;
  authenticated: boolean;
  identityToken: string | null;
  login: () => void;
  connectWallet: () => void;
  logout: () => Promise<void>;
}

const noLogin: Login = { ready: true, authenticated: false, identityToken: null, login: () => {}, connectWallet: () => {}, logout: async () => {} };

// walletsEnabled is fixed at build time, so the same hooks run on every render.
const useLogin: () => Login = walletsEnabled
  ? () => {
      const p = usePrivy();
      const { identityToken } = useIdentityToken();
      return { ready: p.ready, authenticated: p.authenticated, identityToken, login: () => p.login(), connectWallet: () => p.connectWallet(), logout: p.logout };
    }
  : () => noLogin;

export type SessionStep = "none" | "connect" | "wait" | "start" | "ready" | "failed";

/** What the session layer should do next for the wallet that is connected now. */
export function sessionStep(s: { connected: boolean; loginReady: boolean; authenticated: boolean; hasToken: boolean; meLoaded: boolean; ready: boolean; failed: boolean }): SessionStep {
  if (!s.connected) return "none";
  if (s.ready) return "ready";
  if (s.failed) return "failed";
  if (!s.meLoaded || !s.loginReady) return "wait";
  if (!s.authenticated) return "connect";
  if (!s.hasToken) return "wait";
  return "start";
}

/** How long to wait for Privy's identity token before saying the login isn't set up. */
const TOKEN_WAIT_MS = 15_000;

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { address, isConnected } = useAccount();
  const login = useLogin();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tried = useRef<string | null>(null);
  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await apiAuth<Me>("GET", "/me");
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) return null;
        throw e;
      }
    },
    // No wallet, no session worth asking about; this also spares a request on every public page.
    enabled: isConnected,
    retry: false,
    staleTime: 60_000,
  });

  const current = me.data ?? null;
  const ready = !!current && !!address && current.address === address.toLowerCase();
  const step = sessionStep({ connected: isConnected && !!address, loginReady: login.ready, authenticated: login.authenticated, hasToken: !!login.identityToken, meLoaded: !me.isPending, ready, failed: error !== null });

  // Right after the wallet connects through Privy, trade Privy's proof for this site's session.
  useEffect(() => {
    if (step !== "start" || starting || !address || !login.identityToken) return;
    const attempt = `${address}:${login.identityToken}`;
    if (tried.current === attempt) return;
    tried.current = attempt;
    setStarting(true);
    apiAuth("POST", "/auth/privy", { body: { identityToken: login.identityToken, address: address.toLowerCase() } })
      .then(() => qc.invalidateQueries({ queryKey: ["me"] }))
      .catch((e: unknown) => setError(e instanceof ApiRequestError ? e.message : "Couldn't confirm your wallet. Try again."))
      .finally(() => setStarting(false));
  }, [step, starting, address, login.identityToken, qc]);

  // Logged in but no identity token: Privy isn't sending one, so say so instead of waiting forever.
  useEffect(() => {
    if (step !== "wait" || !login.authenticated || login.identityToken) return;
    const t = setTimeout(() => setError("Wallet login isn't fully set up on this site yet. Try again later."), TOKEN_WAIT_MS);
    return () => clearTimeout(t);
  }, [step, login.authenticated, login.identityToken]);

  // A different wallet, or a fresh login, gets a fresh attempt.
  useEffect(() => {
    setError(null);
  }, [address, login.identityToken]);

  const connect = useCallback(() => {
    setError(null);
    if (login.authenticated) login.connectWallet();
    else login.login();
  }, [login]);

  const disconnect = useCallback(async () => {
    try {
      await apiAuth("POST", "/auth/logout");
    } catch {
      // The wallet still disconnects; the session cookie expires on its own.
    }
    qc.setQueryData(["me"], null);
    qc.removeQueries({ queryKey: ["my"] });
    tried.current = null;
    setError(null);
    await login.logout();
  }, [qc, login]);

  const retry = useCallback(() => {
    tried.current = null;
    setError(null);
    void qc.invalidateQueries({ queryKey: ["me"] });
  }, [qc]);

  const loading = isConnected && (step === "wait" || step === "start" || starting);
  return <Ctx.Provider value={{ me: current, step, loading, ready, error, connect, disconnect, retry }}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession needs SessionProvider");
  return v;
}
