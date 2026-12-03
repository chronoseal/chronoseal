"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { createSiweMessage } from "viem/siwe";
import { useAccount, useSignMessage } from "wagmi";
import { ApiRequestError, apiAuth } from "./api";
import { useConfig } from "./queries";

export interface Me {
  address: string;
  sessionKind: "browser" | "agent";
  sellerChannels: string[];
  activeSubscriptions: number;
}

interface SessionState {
  me: Me | null;
  loading: boolean;
  /** Signed in, and as the wallet that is connected now. */
  ready: boolean;
  signingIn: boolean;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

/** Builds the EIP-4361 message the API expects, from the API's own sign-in settings. */
export function buildSignInMessage(p: { address: `0x${string}`; chainId: number; nonce: string; signIn: { domain: string; uri: string; statement: string }; now: Date }): string {
  return createSiweMessage({
    address: p.address,
    chainId: p.chainId,
    domain: p.signIn.domain,
    uri: p.signIn.uri,
    statement: p.signIn.statement,
    nonce: p.nonce,
    version: "1",
    issuedAt: p.now,
    expirationTime: new Date(p.now.getTime() + 10 * 60_000),
  });
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { address, isConnected } = useAccount();
  const cfg = useConfig();
  const { signMessageAsync } = useSignMessage();
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const signIn = useCallback(async () => {
    if (!address || !cfg.data) return;
    setSigningIn(true);
    setError(null);
    try {
      const { nonce } = await apiAuth<{ nonce: string }>("POST", "/auth/nonce", { body: { address: address.toLowerCase() } });
      const message = buildSignInMessage({ address, chainId: cfg.data.chainId, nonce, signIn: cfg.data.signIn, now: new Date() });
      const signature = await signMessageAsync({ message });
      await apiAuth("POST", "/auth/verify", { body: { message, signature, kind: "browser" } });
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (e) {
      const rejected = e instanceof Error && /reject|denied/i.test(e.message);
      setError(rejected ? "Sign-in was cancelled in the wallet." : e instanceof ApiRequestError ? e.message : "Sign-in failed. Try again.");
    } finally {
      setSigningIn(false);
    }
  }, [address, cfg.data, signMessageAsync, qc]);

  const signOut = useCallback(async () => {
    try {
      await apiAuth("POST", "/auth/logout");
    } finally {
      qc.setQueryData(["me"], null);
      qc.removeQueries({ queryKey: ["my"] });
    }
  }, [qc]);

  const current = me.data ?? null;
  const ready = !!current && !!address && current.address === address.toLowerCase();
  return <Ctx.Provider value={{ me: current, loading: isConnected && me.isPending, ready, signingIn, error, signIn, signOut }}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession needs SessionProvider");
  return v;
}
