"use client";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiUrl } from "./api";
import type { Call, Channel, Config, DailyStat, Page, Stats } from "./types";

export const useConfig = () => useQuery({ queryKey: ["config"], queryFn: () => apiGet<Config>("/config"), staleTime: 5 * 60_000 });
export const useStats = () => useQuery({ queryKey: ["stats"], queryFn: () => apiGet<Stats>("/stats"), refetchInterval: 60_000 });
export const useLatestCalls = (limit: number) =>
  useQuery({ queryKey: ["calls", "latest", limit], queryFn: () => apiGet<{ data: Call[] }>("/calls", { limit }), refetchInterval: 30_000, retry: false });
export const useLatestResolvedCall = () => useQuery({ queryKey: ["calls", "latest-resolved"], retry: 1, queryFn: async () => (await apiGet<{ data: Call[] }>("/calls", { limit: 1, status: "RESOLVED" })).data[0] ?? null });
export const useChannels = (q: Record<string, string | number | boolean | undefined | string[]>) =>
  useQuery({ queryKey: ["channels", q], queryFn: () => apiGet<Page<Channel>>("/channels", q) });
export const useDaily = (from: string, to: string) => useQuery({ queryKey: ["stats", "daily", from, to], queryFn: () => apiGet<{ data: DailyStat[] }>("/stats/daily", { from, to }) });
export interface Health {
  ok: boolean;
  db: boolean;
  rpc: boolean;
  indexerLagBlocks: number | null;
  indexerLagSeconds: number | null;
}

/** Health answers 503 with the same body when a dependency is down, so the body is read either way. */
export const useHealth = () =>
  useQuery({
    queryKey: ["health"],
    queryFn: async (): Promise<Health> => (await fetch(apiUrl("/health"))).json() as Promise<Health>,
    refetchInterval: 30_000,
    retry: false,
  });
