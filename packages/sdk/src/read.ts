import type { Chronoseal } from "./client.js";

type Query = Record<string, string | number | boolean | undefined | (string | number)[]>;

/** Public reads from the API. Records are computed from the chain; verify them with `verify`. */
export class ReadApi {
  constructor(private readonly cs: Chronoseal) {}

  config() {
    return this.cs.config;
  }

  assets() {
    return this.cs.api.get<{ data: unknown[] }>("/assets");
  }

  channels(q: { asset?: string[]; horizon?: number; period?: number; verdict?: string; accepting?: boolean; maxPrice?: string; sort?: string; limit?: number; cursor?: string } = {}) {
    return this.cs.api.get<{ data: ChannelView[]; nextCursor: string | null }>("/channels", q as Query);
  }

  channel(channelId: bigint) {
    return this.cs.api.get<ChannelView>(`/channels/${channelId}`);
  }

  channelCalls(channelId: bigint, q: { status?: string; limit?: number; cursor?: string } = {}) {
    return this.cs.api.get<{ data: CallView[]; nextCursor: string | null }>(`/channels/${channelId}/calls`, q as Query);
  }

  call(callId: bigint) {
    return this.cs.api.get<CallView>(`/calls/${callId}`);
  }
}

export interface ChannelView {
  channelId: string;
  seller: string;
  name: string | null;
  description: string | null;
  assets: { assetId: string; symbol: string | null; class: string }[];
  horizonSeconds: number;
  periodSeconds: number;
  price: { raw: string; formatted: string; symbol: string };
  fullPayBrier: number;
  maxCallsPerDay: number;
  maxSubscribers: number;
  activeSubscribers: number;
  accepting: boolean;
  retired: boolean;
  callCount: string;
  record: {
    callsTotal: number;
    callsResolved: number;
    callsUnrevealed: number;
    callsVoid: number;
    meanScore: number | null;
    meanBrier: number | null;
    scoreCi95: [number, number] | null;
    verdict: string;
  };
}

export interface CallView {
  callId: string;
  channelId: string;
  seq: string;
  status: string;
  commitment: string;
  committedAt: string;
  opensAt: string;
  revealed: null | { symbol: string | null; probUp: number; outcome: "UP" | "DOWN" | null; brier: number | null };
  score: number | null;
}
