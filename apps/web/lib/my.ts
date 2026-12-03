"use client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { apiAuth } from "./api";
import type { Amount, Channel } from "./types";
import { useSession } from "./session";

export interface MySubscription {
  subId: string;
  channelId: string;
  buyer: string;
  deliveryKey: string;
  price: Amount;
  feeBps: number;
  minCalls: number;
  startTime: string;
  endTime: string;
  state: "ACTIVE" | "CLOSED" | "ACCUMULATING" | "SETTLED";
  callsInWindow: number;
  callsResolved: number;
  deliveriesReceived: number;
  projected: { n: number; sumScore: string; q: number; sellerAmount: Amount; feeAmount: Amount; refundAmount: Amount; note: string };
  settlement: null | { n: number; q: number; sellerAmount: Amount; feeAmount: Amount; refundAmount: Amount; settledAt: string | null; settleTx: string | null };
  subscribeTx: string;
  finality: "soft" | "final";
}

export interface DeliveryRow {
  callId: string;
  subId: string;
  channelId: string;
  ciphertext: string | null;
  receivedAt: string;
  commitment: string;
  committedAt: string;
}

export interface MyChannel extends Channel {
  delivery: { openSubscriptions: number; expected: number; delivered: number; completeness: number | null };
}

export interface SessionRow {
  id: string;
  kind: "browser" | "agent";
  createdAt: string;
  expiresAt: string;
  userAgent: string | null;
  current: boolean;
}

export const useMySubscriptions = () => {
  const { ready } = useSession();
  return useQuery({
    queryKey: ["my", "subscriptions"],
    enabled: ready,
    refetchInterval: 60_000,
    queryFn: async () => {
      const out: MySubscription[] = [];
      let cursor: string | undefined;
      do {
        const r = await apiAuth<{ data: MySubscription[]; nextCursor: string | null }>("GET", "/me/subscriptions", { query: { limit: 100, cursor } });
        out.push(...r.data);
        cursor = r.nextCursor ?? undefined;
      } while (cursor && out.length < 1000);
      return out;
    },
  });
};

/** Deliveries from the last `days` days, oldest first. */
export const useDeliveries = (days = 90) => {
  const { ready } = useSession();
  const since = new Date(Math.floor(Date.now() / 86_400_000 - days) * 86_400_000).toISOString();
  return useInfiniteQuery({
    queryKey: ["my", "deliveries", since],
    enabled: ready,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiAuth<{ data: DeliveryRow[]; nextCursor: string | null }>("GET", "/me/deliveries", { query: { limit: 100, since, cursor: pageParam ?? undefined } }),
    getNextPageParam: (last) => last.nextCursor,
  });
};

export const useMyChannels = () => {
  const { ready } = useSession();
  return useQuery({ queryKey: ["my", "channels"], enabled: ready, queryFn: () => apiAuth<{ data: MyChannel[] }>("GET", "/me/channels") });
};

export const useSessions = () => {
  const { ready } = useSession();
  return useQuery({ queryKey: ["my", "sessions"], enabled: ready, queryFn: () => apiAuth<{ data: SessionRow[] }>("GET", "/me/sessions") });
};
