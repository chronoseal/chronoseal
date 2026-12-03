"use client";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { apiUrl } from "./api";

export interface LiveEvent {
  type: string;
  id: string;
  data: Record<string, unknown>;
}

const LiveContext = createContext<{ connected: boolean; last: LiveEvent | null }>({ connected: false, last: null });

/** Which cached queries each public event makes stale. */
const INVALIDATES: Record<string, string[][]> = {
  "call.committed": [["calls"], ["stats"], ["channel"], ["channel-calls"]],
  "call.resolved": [["calls"], ["stats"], ["channel"], ["channel-calls"], ["channels"]],
  "subscription.created": [["stats"], ["channel"], ["channels"]],
  "subscription.settled": [["stats"], ["channel"], ["channels"]],
  "channel.created": [["stats"], ["channels"]],
};

/** One EventSource to the public stream; events invalidate the matching queries. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [last, setLast] = useState<LiveEvent | null>(null);
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(apiUrl("/stream/public"));
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    const handler = (e: MessageEvent) => {
      try {
        const ev: LiveEvent = { type: e.type, id: e.lastEventId, data: JSON.parse(e.data as string) };
        setLast(ev);
        for (const key of INVALIDATES[ev.type] ?? []) void qc.invalidateQueries({ queryKey: key });
      } catch {
        // ignore malformed events
      }
    };
    for (const t of Object.keys(INVALIDATES)) es.addEventListener(t, handler);
    return () => es.close();
  }, [qc]);
  return <LiveContext.Provider value={{ connected, last }}>{children}</LiveContext.Provider>;
}

export const useLive = () => useContext(LiveContext);
