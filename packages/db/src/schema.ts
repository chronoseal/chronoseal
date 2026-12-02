import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/** Arbitrary-precision unsigned integers (uint256 and friends) as bigint in TypeScript. */
const uint = (name: string, precision = 78) =>
  customType<{ data: bigint; driverData: string }>({
    dataType: () => `numeric(${precision},0)`,
    toDriver: (v) => v.toString(),
    fromDriver: (v) => BigInt(v),
  })(name);

/** Always a Buffer in TypeScript, whichever driver returned the bytes. */
const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

const ts = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });
const blockNo = (name: string) => bigint(name, { mode: "bigint" });
const finality = () => text("finality").notNull().$type<"soft" | "final">();

// ================================================================ chain infrastructure

export const indexerCursor = pgTable(
  "indexer_cursor",
  {
    id: smallint("id").primaryKey().default(1),
    lastBlock: blockNo("last_block").notNull(),
    lastFinalized: blockNo("last_finalized").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [check("indexer_cursor_single", sql`${t.id} = 1`)],
);

/** Unfinalized blocks only, for reorg detection. */
export const indexedBlocks = pgTable("indexed_blocks", {
  blockNumber: blockNo("block_number").primaryKey(),
  blockHash: text("block_hash").notNull(),
  parentHash: text("parent_hash").notNull(),
  timestamp: ts("timestamp").notNull(),
});

/** Raw decoded log archive. bigint args are stored as decimal strings. */
export const chainEvents = pgTable(
  "chain_events",
  {
    txHash: text("tx_hash").notNull(),
    logIndex: integer("log_index").notNull(),
    blockNumber: blockNo("block_number").notNull(),
    blockHash: text("block_hash").notNull(),
    blockTime: ts("block_time").notNull(),
    contract: text("contract").notNull(),
    eventName: text("event_name").notNull(),
    args: jsonb("args").notNull(),
    finality: finality(),
  },
  (t) => [
    primaryKey({ columns: [t.txHash, t.logIndex] }),
    index("chain_events_block").on(t.blockNumber),
    index("chain_events_name_block").on(t.eventName, t.blockNumber),
    check("chain_events_finality", sql`${t.finality} in ('soft','final')`),
  ],
);

// ================================================================ reference data

export const feeds = pgTable("feeds", {
  address: text("address").primaryKey(),
  description: text("description").notNull(),
  decimals: smallint("decimals").notNull(),
  heartbeatS: integer("heartbeat_s"),
});

export const assets = pgTable(
  "assets",
  {
    assetId: text("asset_id").primaryKey(),
    symbol: text("symbol").unique(),
    displayName: text("display_name"),
    class: text("class").notNull().$type<"CRYPTO" | "STOCK">(),
    feedAddress: text("feed_address").notNull(),
    tokenAddress: text("token_address").notNull(),
    maxStartLagS: integer("max_start_lag_s").notNull(),
    enabled: boolean("enabled").notNull(),
    disabledAt: ts("disabled_at"),
    logoUrl: text("logo_url"),
    rhStatus: text("rh_status"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [check("assets_class", sql`${t.class} in ('CRYPTO','STOCK')`)],
);

/** Immutable cache of getRoundData results. */
export const feedRounds = pgTable(
  "feed_rounds",
  {
    feedAddress: text("feed_address").notNull(),
    roundId: uint("round_id", 30).notNull(),
    answer: uint("answer").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.feedAddress, t.roundId] }),
    index("feed_rounds_time").on(t.feedAddress, t.updatedAt),
  ],
);

export const corporateActions = pgTable("corporate_actions", {
  id: text("id").primaryKey(),
  tokenSymbol: text("token_symbol").notNull(),
  type: text("type").notNull(),
  status: text("status").notNull(),
  processDate: date("process_date").notNull(),
  details: jsonb("details").notNull(),
  fetchedAt: ts("fetched_at").notNull(),
});

// ================================================================ domain

export const sellers = pgTable("sellers", {
  address: text("address").primaryKey(),
  firstSeenAt: ts("first_seen_at").notNull(),
  displayName: text("display_name"),
  profileUri: text("profile_uri"),
  profileHash: text("profile_hash"),
});

export const channels = pgTable(
  "channels",
  {
    channelId: blockNo("channel_id").primaryKey(),
    seller: text("seller")
      .notNull()
      .references(() => sellers.address),
    horizonS: integer("horizon_s").notNull(),
    periodS: integer("period_s").notNull(),
    maxCallsPerDay: integer("max_calls_per_day").notNull(),
    maxSubscribers: integer("max_subscribers").notNull(),
    activeSubscribers: integer("active_subscribers").notNull().default(0),
    price: uint("price").notNull(),
    fullPaySkill: integer("full_pay_skill").notNull(),
    accepting: boolean("accepting").notNull(),
    retired: boolean("retired").notNull().default(false),
    metadataUri: text("metadata_uri").notNull(),
    metadataHash: text("metadata_hash").notNull(),
    metadata: jsonb("metadata"),
    metadataStatus: text("metadata_status")
      .notNull()
      .$type<"ok" | "mismatch" | "unreachable" | "pending">(),
    callCount: blockNo("call_count")
      .notNull()
      .default(sql`0`),
    createdBlock: blockNo("created_block").notNull(),
    createdAt: ts("created_at").notNull(),
    finality: finality(),
  },
  (t) => [
    index("channels_seller").on(t.seller),
    index("channels_accepting_retired").on(t.accepting, t.retired),
    check(
      "channels_metadata_status",
      sql`${t.metadataStatus} in ('ok','mismatch','unreachable','pending')`,
    ),
  ],
);

export const channelAssets = pgTable(
  "channel_assets",
  {
    channelId: blockNo("channel_id")
      .notNull()
      .references(() => channels.channelId),
    assetId: text("asset_id")
      .notNull()
      .references(() => assets.assetId),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.assetId] })],
);

export const calls = pgTable(
  "calls",
  {
    callId: uint("call_id").primaryKey(),
    channelId: blockNo("channel_id")
      .notNull()
      .references(() => channels.channelId),
    seq: blockNo("seq").notNull(),
    seller: text("seller").notNull(),
    commitment: text("commitment").notNull(),
    tlockCiphertext: text("tlock_ciphertext").notNull(),
    tlockRound: blockNo("tlock_round"),
    committedAt: ts("committed_at").notNull(),
    committedBlock: blockNo("committed_block").notNull(),
    commitTx: text("commit_tx").notNull(),
    status: text("status")
      .notNull()
      .$type<"COMMITTED" | "RESOLVED" | "VOID" | "UNREVEALED">(),
    assetId: text("asset_id"),
    probUpBps: integer("prob_up_bps"),
    salt: text("salt"),
    startRoundId: uint("start_round_id", 30),
    endRoundId: uint("end_round_id", 30),
    startAnswer: uint("start_answer"),
    endAnswer: uint("end_answer"),
    startPriceAt: ts("start_price_at"),
    endPriceAt: ts("end_price_at"),
    outcomeUp: boolean("outcome_up"),
    score: bigint("score", { mode: "bigint" }),
    resolvedAt: ts("resolved_at"),
    resolveTx: text("resolve_tx"),
    resolvedBy: text("resolved_by"),
    finality: finality(),
  },
  (t) => [
    unique("calls_channel_seq").on(t.channelId, t.seq),
    index("calls_status_committed").on(t.status, t.committedAt),
    index("calls_channel_committed").on(t.channelId, t.committedAt.desc()),
    index("calls_asset")
      .on(t.assetId)
      .where(sql`${t.assetId} is not null`),
    check(
      "calls_status",
      sql`${t.status} in ('COMMITTED','RESOLVED','VOID','UNREVEALED')`,
    ),
  ],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    subId: uint("sub_id").primaryKey(),
    channelId: blockNo("channel_id")
      .notNull()
      .references(() => channels.channelId),
    buyer: text("buyer").notNull(),
    deliveryKey: text("delivery_key").notNull(),
    price: uint("price").notNull(),
    feeBps: integer("fee_bps").notNull(),
    minCalls: integer("min_calls").notNull(),
    startTime: ts("start_time").notNull(),
    endTime: ts("end_time").notNull(),
    startSeq: blockNo("start_seq").notNull(),
    endSeq: blockNo("end_seq"),
    state: text("state")
      .notNull()
      .$type<"ACTIVE" | "CLOSED" | "ACCUMULATING" | "SETTLED">(),
    subscribeTx: text("subscribe_tx").notNull(),
    finality: finality(),
  },
  (t) => [
    index("subscriptions_buyer_state").on(t.buyer, t.state),
    index("subscriptions_channel_state").on(t.channelId, t.state),
    index("subscriptions_open_end")
      .on(t.endTime)
      .where(sql`${t.state} <> 'SETTLED'`),
    check(
      "subscriptions_state",
      sql`${t.state} in ('ACTIVE','CLOSED','ACCUMULATING','SETTLED')`,
    ),
  ],
);

export const settlements = pgTable("settlements", {
  subId: uint("sub_id")
    .primaryKey()
    .references(() => subscriptions.subId),
  n: integer("n").notNull(),
  sumScore: numeric("sum_score", { precision: 40, scale: 0 }).notNull(),
  qWad: uint("q_wad").notNull(),
  sellerAmount: uint("seller_amount").notNull(),
  feeAmount: uint("fee_amount").notNull(),
  refundAmount: uint("refund_amount").notNull(),
  settledAt: ts("settled_at").notNull(),
  settleTx: text("settle_tx").notNull(),
  finality: finality(),
});

export const deliveries = pgTable(
  "deliveries",
  {
    callId: uint("call_id")
      .notNull()
      .references(() => calls.callId),
    subId: uint("sub_id")
      .notNull()
      .references(() => subscriptions.subId),
    buyer: text("buyer").notNull(),
    ciphertext: bytea("ciphertext"),
    receivedAt: ts("received_at").notNull().defaultNow(),
    latencyMs: integer("latency_ms").notNull(),
    fetchedAt: ts("fetched_at"),
  },
  (t) => [
    primaryKey({ columns: [t.callId, t.subId] }),
    index("deliveries_buyer_received").on(t.buyer, t.receivedAt.desc()),
  ],
);

// ================================================================ derived statistics

export const channelRecords = pgTable(
  "channel_records",
  {
    channelId: blockNo("channel_id")
      .primaryKey()
      .references(() => channels.channelId),
    callsTotal: integer("calls_total").notNull(),
    callsResolved: integer("calls_resolved").notNull(),
    callsVoid: integer("calls_void").notNull(),
    callsUnrevealed: integer("calls_unrevealed").notNull(),
    callsPending: integer("calls_pending").notNull(),
    meanBrier: doublePrecision("mean_brier"),
    meanScore: doublePrecision("mean_score"),
    scoreCiLow: doublePrecision("score_ci_low"),
    scoreCiHigh: doublePrecision("score_ci_high"),
    hitRate: doublePrecision("hit_rate"),
    calibration: jsonb("calibration").notNull(),
    verdict: text("verdict")
      .notNull()
      .$type<"INSUFFICIENT" | "NO_EVIDENCE_OF_SKILL" | "SKILL" | "NEGATIVE">(),
    deliveryLatencyP50Ms: integer("delivery_latency_p50_ms"),
    deliveryLatencyP95Ms: integer("delivery_latency_p95_ms"),
    deliveryCompleteness: doublePrecision("delivery_completeness"),
    subscribersActive: integer("subscribers_active").notNull(),
    subscriptionsSettled: integer("subscriptions_settled").notNull(),
    sellerRevenue: uint("seller_revenue").notNull(),
    buyerRefunds: uint("buyer_refunds").notNull(),
    computedAt: ts("computed_at").notNull(),
    basedOnBlock: blockNo("based_on_block").notNull(),
  },
  (t) => [
    check(
      "channel_records_verdict",
      sql`${t.verdict} in ('INSUFFICIENT','NO_EVIDENCE_OF_SKILL','SKILL','NEGATIVE')`,
    ),
  ],
);

export const protocolStatsDaily = pgTable("protocol_stats_daily", {
  day: date("day").primaryKey(),
  callsCommitted: integer("calls_committed").notNull(),
  callsResolved: integer("calls_resolved").notNull(),
  subscriptionsNew: integer("subscriptions_new").notNull(),
  usdgEscrowed: uint("usdg_escrowed").notNull(),
  usdgToSellers: uint("usdg_to_sellers").notNull(),
  usdgRefunded: uint("usdg_refunded").notNull(),
  usdgFees: uint("usdg_fees").notNull(),
  activeChannels: integer("active_channels").notNull(),
  activeBuyers: integer("active_buyers").notNull(),
});

// ================================================================ users, sessions, webhooks

export const users = pgTable("users", {
  address: text("address").primaryKey(),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    address: text("address")
      .notNull()
      .references(() => users.address),
    kind: text("kind").notNull().$type<"browser" | "agent">(),
    createdAt: ts("created_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
    userAgent: text("user_agent"),
    ipHash: text("ip_hash"),
  },
  (t) => [
    index("sessions_address").on(t.address),
    check("sessions_kind", sql`${t.kind} in ('browser','agent')`),
  ],
);

export const webhooks = pgTable("webhooks", {
  id: uuid("id").primaryKey().defaultRandom(),
  owner: text("owner")
    .notNull()
    .references(() => users.address),
  url: text("url").notNull(),
  secretEnc: bytea("secret_enc").notNull(),
  events: text("events").array().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * Outbox of events to send to webhooks. `deliveryId` is the receiver's idempotency key; chain-derived
 * events are written once as "soft" and again as "final" with the same id suffixed ":final".
 */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: text("delivery_id").notNull().unique(),
    owner: text("owner").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    finality: text("finality").$type<"soft" | "final">(),
    sourceBlock: blockNo("source_block"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("webhook_events_owner_created").on(t.owner, t.createdAt),
    index("webhook_events_soft_block")
      .on(t.sourceBlock)
      .where(sql`${t.finality} = 'soft'`),
  ],
);

/** One row per event and matching webhook: what the dispatcher still has to send. */
export const webhookQueue = pgTable(
  "webhook_queue",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => webhookEvents.id, { onDelete: "cascade" }),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at").notNull(),
    doneAt: ts("done_at"),
    gaveUpAt: ts("gave_up_at"),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.webhookId] }),
    index("webhook_queue_due")
      .on(t.nextAttemptAt)
      .where(sql`${t.doneAt} is null and ${t.gaveUpAt} is null`),
  ],
);

export const webhookAttempts = pgTable(
  "webhook_attempts",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => webhookEvents.id, { onDelete: "cascade" }),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    attempt: integer("attempt").notNull(),
    statusCode: integer("status_code"),
    error: text("error"),
    durationMs: integer("duration_ms"),
    attemptedAt: ts("attempted_at").notNull().defaultNow(),
  },
  (t) => [
    index("webhook_attempts_webhook_at").on(t.webhookId, t.attemptedAt.desc()),
  ],
);

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  actor: text("actor"),
  action: text("action").notNull(),
  target: text("target"),
  meta: jsonb("meta"),
  ipHash: text("ip_hash"),
  at: ts("at").notNull().defaultNow(),
});

// ================================================================ keeper bookkeeping

/** Last keeper attempt per target, so retries back off and failures are visible. */
export const keeperAttempts = pgTable(
  "keeper_attempts",
  {
    job: text("job").notNull(),
    target: text("target").notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at").notNull(),
    lastError: text("last_error"),
    lastTx: text("last_tx"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.job, t.target] })],
);
