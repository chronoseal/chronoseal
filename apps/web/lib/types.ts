/** Response shapes of the Chronoseal API used by the website. */

export interface Amount {
  raw: string;
  decimals: number;
  formatted: string;
  symbol: string;
}

export interface Meta {
  indexedBlock: string | null;
  finalizedBlock: string | null;
  stale: boolean;
}

export interface ChannelRecord {
  callsTotal: number;
  callsResolved: number;
  callsVoid: number;
  callsUnrevealed: number;
  callsPending: number;
  meanBrier: number | null;
  meanScore: number | null;
  scoreCi95: [number, number] | null;
  hitRate: number | null;
  calibration: { bin: number; n: number; meanP: number; freqUp: number }[];
  verdict: "SKILL" | "NO_EVIDENCE_OF_SKILL" | "NEGATIVE" | "INSUFFICIENT";
  delivery: { latencyP50Ms: number | null; latencyP95Ms: number | null; completeness: number | null };
  subscribersActive: number;
  subscriptionsSettled: number;
  sellerRevenue: Amount;
  buyerRefunds: Amount;
  computedAt: string | null;
  basedOnBlock: string | null;
}

export interface Channel {
  channelId: string;
  seller: string;
  sellerName: string | null;
  name: string | null;
  description: string | null;
  methodology: string | null;
  website: string | null;
  assets: { assetId: string; symbol: string | null; class: "CRYPTO" | "STOCK" }[];
  horizonSeconds: number;
  periodSeconds: number;
  price: Amount;
  fullPaySkill: number;
  fullPayBrier: number;
  maxCallsPerDay: number;
  maxSubscribers: number;
  activeSubscribers: number;
  accepting: boolean;
  retired: boolean;
  callCount: string;
  metadataStatus: "pending" | "ok" | "mismatch" | "unreachable";
  createdAt: string | null;
  finality: "soft" | "final";
  record: ChannelRecord;
}

export interface Call {
  callId: string;
  channelId: string;
  seq: string;
  seller: string;
  status: "COMMITTED" | "RESOLVED" | "VOID" | "UNREVEALED";
  commitment: string;
  committedAt: string;
  commitTx: string;
  opensAt: string;
  tlockRound: string | null;
  revealed: null | {
    assetId: string;
    symbol: string | null;
    /** Decimals of the asset's price feed, for start and end answers. */
    priceDecimals: number | null;
    probUp: number;
    probUpBps: number;
    salt: string;
    start: { roundId: string; answer: string | null; at: string | null } | null;
    end: { roundId: string; answer: string | null; at: string | null } | null;
    outcome: "UP" | "DOWN" | null;
    brier: number | null;
  };
  score: number | null;
  resolvedAt: string | null;
  resolveTx: string | null;
  finality: "soft" | "final";
  /** Present on the latest-calls list. */
  channel?: { name: string | null; horizonSeconds: number };
  /** Present on call detail: Stock Token corporate actions dated inside the horizon. */
  corporateActions?: CorporateAction[];
}

export interface CorporateAction {
  id: string;
  type: string;
  status: string;
  processDate: string;
  details: Record<string, unknown>;
}

export interface Stats {
  calls: number;
  callsResolved: number;
  channels: number;
  liveChannels: number;
  buyers: number;
  subscriptions: number;
  usdgEscrowed: Amount;
  usdgHeld: Amount;
  usdgPaidToSellers: Amount;
  usdgRefunded: Amount;
  usdgFees: Amount;
  meta: Meta;
}

export interface DailyStat {
  day: string;
  callsCommitted: number;
  callsResolved: number;
  subscriptionsNew: number;
  usdgEscrowed: Amount;
  usdgToSellers: Amount;
  usdgRefunded: Amount;
  usdgFees: Amount;
  activeChannels: number;
  activeBuyers: number;
}

export interface Config {
  chainId: number;
  contracts: { config: string; callBook: string; escrow: string; usdg: string };
  deploymentBlock: string;
  usdgDecimals: number;
  explorerUrl: string;
  drand: { chainHash: string; periodSeconds: number; genesisTime: number };
  signIn: { domain: string; uri: string; statement: string };
  horizons: number[];
  periods: number[];
  params: { feeBps: number; resolveWindowSeconds: number; minCallsPerPeriod: number };
}

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
  meta?: Meta;
}

export interface ScorePoint {
  at: string;
  resolvedCount: number;
  meanScore: number;
  ciLow: number | null;
  ciHigh: number | null;
}

export interface Asset {
  assetId: string;
  symbol: string | null;
  displayName: string | null;
  class: "CRYPTO" | "STOCK";
  enabled: boolean;
}

export interface Seller {
  address: string;
  displayName: string | null;
  profileUri: string | null;
  firstSeenAt: string | null;
  channels: Channel[];
}
