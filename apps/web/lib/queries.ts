"use client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { apiGet, apiUrl } from "./api";
import type { Asset, Call, Channel, Config, DailyStat, Page, ScorePoint, Stats } from "./types";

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

export const useAssets = () => useQuery({ queryKey: ["assets"], queryFn: () => apiGet<{ data: Asset[] }>("/assets"), staleTime: 5 * 60_000 });

type Filters = Record<string, string | number | boolean | undefined | string[]>;

export const useChannelList = (filters: Filters) =>
  useInfiniteQuery({
    queryKey: ["channels", "list", filters],
    queryFn: ({ pageParam }) => apiGet<Page<Channel>>("/channels", { ...filters, limit: 25, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

export const useChannel = (id: string, initialData?: Channel) =>
  useQuery({ queryKey: ["channel", id], queryFn: () => apiGet<Channel>(`/channels/${id}`), initialData, staleTime: initialData ? 15_000 : 0, enabled: id !== "" });

export const useChannelCalls = (id: string, status?: string) =>
  useInfiniteQuery({
    queryKey: ["channel-calls", id, status ?? "all"],
    queryFn: ({ pageParam }) => apiGet<Page<Call>>(`/channels/${id}/calls`, { status, limit: 25, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

export const useScoreSeries = (id: string) =>
  useQuery({ queryKey: ["channel", id, "series"], queryFn: () => apiGet<{ data: ScorePoint[] }>(`/channels/${id}/score-series`) });

export const useCall = (id: string, initialData?: Call) =>
  useQuery({
    queryKey: ["calls", "one", id],
    queryFn: () => apiGet<Call>(`/calls/${id}`),
    initialData,
    staleTime: initialData ? 15_000 : 0,
    refetchInterval: (q) => (q.state.data?.status === "COMMITTED" ? 30_000 : false),
  });
