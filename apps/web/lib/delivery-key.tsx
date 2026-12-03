"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { useAccount, useSignMessage } from "wagmi";
import { useConfig } from "./queries";
import { DeliveryKeyError, deliveryKeyMessage, deliveryPublicKey, secretFromSignature } from "./sealed";

const storeKey = (address: string) => `cs_delivery_${address.toLowerCase()}`;

function readStored(address: string): Hex | null {
  try {
    const v = window.localStorage.getItem(storeKey(address));
    return v && /^0x[0-9a-f]{64}$/.test(v) ? (v as Hex) : null;
  } catch {
    return null;
  }
}

interface DeliveryKeyState {
  secret: Hex | null;
  publicKey: Hex | null;
  remembered: boolean;
  busy: boolean;
  error: string | null;
  /** Signs the fixed message and derives the key. Returns the secret, or null if the wallet refused. */
  derive: () => Promise<Hex | null>;
  /** Uses a secret made elsewhere, e.g. by `chronoseal keys init`. */
  importSecret: (hex: string) => void;
  setRemembered: (on: boolean) => void;
  forget: () => void;
}

const Ctx = createContext<DeliveryKeyState | null>(null);

export function DeliveryKeyProvider({ children }: { children: ReactNode }) {
  const { address } = useAccount();
  const cfg = useConfig();
  const { signMessageAsync } = useSignMessage();
  const [secret, setSecret] = useState<Hex | null>(null);
  const [remembered, setRememberedState] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!address) {
      setSecret(null);
      setRememberedState(false);
      return;
    }
    const stored = readStored(address);
    setSecret(stored);
    setRememberedState(stored !== null);
  }, [address]);

  const persist = useCallback(
    (s: Hex | null, keep: boolean) => {
      if (!address) return;
      try {
        if (s && keep) window.localStorage.setItem(storeKey(address), s);
        else window.localStorage.removeItem(storeKey(address));
      } catch {
        // storage unavailable: the key stays in memory for this tab
      }
    },
    [address],
  );

  const derive = useCallback(async () => {
    if (!address || !cfg.data) return null;
    setBusy(true);
    setError(null);
    try {
      const sig = await signMessageAsync({ message: deliveryKeyMessage(cfg.data.signIn.domain, cfg.data.chainId) });
      const s = secretFromSignature(sig);
      setSecret(s);
      persist(s, remembered);
      return s;
    } catch (e) {
      setError(e instanceof DeliveryKeyError ? e.message : "The wallet didn't sign, so no key was made.");
      return null;
    } finally {
      setBusy(false);
    }
  }, [address, cfg.data, signMessageAsync, persist, remembered]);

  const importSecret = useCallback(
    (hex: string) => {
      const v = (hex.trim().startsWith("0x") ? hex.trim() : `0x${hex.trim()}`).toLowerCase();
      try {
        deliveryPublicKey(v);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Not a valid secret.");
        return;
      }
      setError(null);
      setSecret(v as Hex);
      persist(v as Hex, remembered);
    },
    [persist, remembered],
  );

  const setRemembered = useCallback(
    (on: boolean) => {
      setRememberedState(on);
      persist(secret, on);
    },
    [persist, secret],
  );

  const forget = useCallback(() => {
    setSecret(null);
    persist(null, false);
    setRememberedState(false);
  }, [persist]);

  return (
    <Ctx.Provider value={{ secret, publicKey: secret ? deliveryPublicKey(secret) : null, remembered, busy, error, derive, importSecret, setRemembered, forget }}>
      {children}
    </Ctx.Provider>
  );
}

export function useDeliveryKey(): DeliveryKeyState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDeliveryKey needs DeliveryKeyProvider");
  return v;
}
