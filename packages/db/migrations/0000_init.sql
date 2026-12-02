CREATE TABLE "assets" (
	"asset_id" text PRIMARY KEY NOT NULL,
	"symbol" text,
	"display_name" text,
	"class" text NOT NULL,
	"feed_address" text NOT NULL,
	"token_address" text NOT NULL,
	"max_start_lag_s" integer NOT NULL,
	"enabled" boolean NOT NULL,
	"disabled_at" timestamp with time zone,
	"logo_url" text,
	"rh_status" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_symbol_unique" UNIQUE("symbol"),
	CONSTRAINT "assets_class" CHECK ("assets"."class" in ('CRYPTO','STOCK'))
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor" text,
	"action" text NOT NULL,
	"target" text,
	"meta" jsonb,
	"ip_hash" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calls" (
	"call_id" numeric(78,0) PRIMARY KEY NOT NULL,
	"channel_id" bigint NOT NULL,
	"seq" bigint NOT NULL,
	"seller" text NOT NULL,
	"commitment" text NOT NULL,
	"tlock_ciphertext" text NOT NULL,
	"tlock_round" bigint,
	"committed_at" timestamp with time zone NOT NULL,
	"committed_block" bigint NOT NULL,
	"commit_tx" text NOT NULL,
	"status" text NOT NULL,
	"asset_id" text,
	"prob_up_bps" integer,
	"salt" text,
	"start_round_id" numeric(30,0),
	"end_round_id" numeric(30,0),
	"start_answer" numeric(78,0),
	"end_answer" numeric(78,0),
	"start_price_at" timestamp with time zone,
	"end_price_at" timestamp with time zone,
	"outcome_up" boolean,
	"score" bigint,
	"resolved_at" timestamp with time zone,
	"resolve_tx" text,
	"resolved_by" text,
	"finality" text NOT NULL,
	CONSTRAINT "calls_channel_seq" UNIQUE("channel_id","seq"),
	CONSTRAINT "calls_status" CHECK ("calls"."status" in ('COMMITTED','RESOLVED','VOID','UNREVEALED'))
);
--> statement-breakpoint
CREATE TABLE "chain_events" (
	"tx_hash" text NOT NULL,
	"log_index" integer NOT NULL,
	"block_number" bigint NOT NULL,
	"block_hash" text NOT NULL,
	"block_time" timestamp with time zone NOT NULL,
	"contract" text NOT NULL,
	"event_name" text NOT NULL,
	"args" jsonb NOT NULL,
	"finality" text NOT NULL,
	CONSTRAINT "chain_events_tx_hash_log_index_pk" PRIMARY KEY("tx_hash","log_index"),
	CONSTRAINT "chain_events_finality" CHECK ("chain_events"."finality" in ('soft','final'))
);
--> statement-breakpoint
CREATE TABLE "channel_assets" (
	"channel_id" bigint NOT NULL,
	"asset_id" text NOT NULL,
	CONSTRAINT "channel_assets_channel_id_asset_id_pk" PRIMARY KEY("channel_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "channel_records" (
	"channel_id" bigint PRIMARY KEY NOT NULL,
	"calls_total" integer NOT NULL,
	"calls_resolved" integer NOT NULL,
	"calls_void" integer NOT NULL,
	"calls_unrevealed" integer NOT NULL,
	"calls_pending" integer NOT NULL,
	"mean_brier" double precision,
	"mean_score" double precision,
	"score_ci_low" double precision,
	"score_ci_high" double precision,
	"hit_rate" double precision,
	"calibration" jsonb NOT NULL,
	"verdict" text NOT NULL,
	"delivery_latency_p50_ms" integer,
	"delivery_latency_p95_ms" integer,
	"delivery_completeness" double precision,
	"subscribers_active" integer NOT NULL,
	"subscriptions_settled" integer NOT NULL,
	"seller_revenue" numeric(78,0) NOT NULL,
	"buyer_refunds" numeric(78,0) NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"based_on_block" bigint NOT NULL,
	CONSTRAINT "channel_records_verdict" CHECK ("channel_records"."verdict" in ('INSUFFICIENT','NO_EVIDENCE_OF_SKILL','SKILL','NEGATIVE'))
);
--> statement-breakpoint
CREATE TABLE "channels" (
	"channel_id" bigint PRIMARY KEY NOT NULL,
	"seller" text NOT NULL,
	"horizon_s" integer NOT NULL,
	"period_s" integer NOT NULL,
	"max_calls_per_day" integer NOT NULL,
	"max_subscribers" integer NOT NULL,
	"active_subscribers" integer DEFAULT 0 NOT NULL,
	"price" numeric(78,0) NOT NULL,
	"full_pay_skill" integer NOT NULL,
	"accepting" boolean NOT NULL,
	"retired" boolean DEFAULT false NOT NULL,
	"metadata_uri" text NOT NULL,
	"metadata_hash" text NOT NULL,
	"metadata" jsonb,
	"metadata_status" text NOT NULL,
	"call_count" bigint DEFAULT 0 NOT NULL,
	"created_block" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"finality" text NOT NULL,
	CONSTRAINT "channels_metadata_status" CHECK ("channels"."metadata_status" in ('ok','mismatch','unreachable','pending'))
);
--> statement-breakpoint
CREATE TABLE "corporate_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"token_symbol" text NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"process_date" date NOT NULL,
	"details" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"call_id" numeric(78,0) NOT NULL,
	"sub_id" numeric(78,0) NOT NULL,
	"buyer" text NOT NULL,
	"ciphertext" "bytea",
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"latency_ms" integer NOT NULL,
	"fetched_at" timestamp with time zone,
	CONSTRAINT "deliveries_call_id_sub_id_pk" PRIMARY KEY("call_id","sub_id")
);
--> statement-breakpoint
CREATE TABLE "feed_rounds" (
	"feed_address" text NOT NULL,
	"round_id" numeric(30,0) NOT NULL,
	"answer" numeric(78,0) NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "feed_rounds_feed_address_round_id_pk" PRIMARY KEY("feed_address","round_id")
);
--> statement-breakpoint
CREATE TABLE "feeds" (
	"address" text PRIMARY KEY NOT NULL,
	"description" text NOT NULL,
	"decimals" smallint NOT NULL,
	"heartbeat_s" integer
);
--> statement-breakpoint
CREATE TABLE "indexed_blocks" (
	"block_number" bigint PRIMARY KEY NOT NULL,
	"block_hash" text NOT NULL,
	"parent_hash" text NOT NULL,
	"timestamp" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "indexer_cursor" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"last_block" bigint NOT NULL,
	"last_finalized" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "indexer_cursor_single" CHECK ("indexer_cursor"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "keeper_attempts" (
	"job" text NOT NULL,
	"target" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"last_error" text,
	"last_tx" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "keeper_attempts_job_target_pk" PRIMARY KEY("job","target")
);
--> statement-breakpoint
CREATE TABLE "protocol_stats_daily" (
	"day" date PRIMARY KEY NOT NULL,
	"calls_committed" integer NOT NULL,
	"calls_resolved" integer NOT NULL,
	"subscriptions_new" integer NOT NULL,
	"usdg_escrowed" numeric(78,0) NOT NULL,
	"usdg_to_sellers" numeric(78,0) NOT NULL,
	"usdg_refunded" numeric(78,0) NOT NULL,
	"usdg_fees" numeric(78,0) NOT NULL,
	"active_channels" integer NOT NULL,
	"active_buyers" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sellers" (
	"address" text PRIMARY KEY NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"display_name" text,
	"profile_uri" text,
	"profile_hash" text
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"address" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"user_agent" text,
	"ip_hash" text,
	CONSTRAINT "sessions_kind" CHECK ("sessions"."kind" in ('browser','agent'))
);
--> statement-breakpoint
CREATE TABLE "settlements" (
	"sub_id" numeric(78,0) PRIMARY KEY NOT NULL,
	"n" integer NOT NULL,
	"sum_score" numeric(40, 0) NOT NULL,
	"q_wad" numeric(78,0) NOT NULL,
	"seller_amount" numeric(78,0) NOT NULL,
	"fee_amount" numeric(78,0) NOT NULL,
	"refund_amount" numeric(78,0) NOT NULL,
	"settled_at" timestamp with time zone NOT NULL,
	"settle_tx" text NOT NULL,
	"finality" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"sub_id" numeric(78,0) PRIMARY KEY NOT NULL,
	"channel_id" bigint NOT NULL,
	"buyer" text NOT NULL,
	"delivery_key" text NOT NULL,
	"price" numeric(78,0) NOT NULL,
	"fee_bps" integer NOT NULL,
	"min_calls" integer NOT NULL,
	"start_time" timestamp with time zone NOT NULL,
	"end_time" timestamp with time zone NOT NULL,
	"start_seq" bigint NOT NULL,
	"end_seq" bigint,
	"state" text NOT NULL,
	"subscribe_tx" text NOT NULL,
	"finality" text NOT NULL,
	CONSTRAINT "subscriptions_state" CHECK ("subscriptions"."state" in ('ACTIVE','CLOSED','ACCUMULATING','SETTLED'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"address" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_attempts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"webhook_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"status_code" integer,
	"error" text,
	"duration_ms" integer,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"url" text NOT NULL,
	"secret_enc" "bytea" NOT NULL,
	"events" text[] NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_channel_id_channels_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_assets" ADD CONSTRAINT "channel_assets_channel_id_channels_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_assets" ADD CONSTRAINT "channel_assets_asset_id_assets_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("asset_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_records" ADD CONSTRAINT "channel_records_channel_id_channels_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_seller_sellers_address_fk" FOREIGN KEY ("seller") REFERENCES "public"."sellers"("address") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_call_id_calls_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("call_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_sub_id_subscriptions_sub_id_fk" FOREIGN KEY ("sub_id") REFERENCES "public"."subscriptions"("sub_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_address_users_address_fk" FOREIGN KEY ("address") REFERENCES "public"."users"("address") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_sub_id_subscriptions_sub_id_fk" FOREIGN KEY ("sub_id") REFERENCES "public"."subscriptions"("sub_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_channel_id_channels_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_attempts" ADD CONSTRAINT "webhook_attempts_event_id_webhook_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."webhook_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_attempts" ADD CONSTRAINT "webhook_attempts_webhook_id_webhooks_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."webhooks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_owner_users_address_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("address") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calls_status_committed" ON "calls" USING btree ("status","committed_at");--> statement-breakpoint
CREATE INDEX "calls_channel_committed" ON "calls" USING btree ("channel_id","committed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "calls_asset" ON "calls" USING btree ("asset_id") WHERE "calls"."asset_id" is not null;--> statement-breakpoint
CREATE INDEX "chain_events_block" ON "chain_events" USING btree ("block_number");--> statement-breakpoint
CREATE INDEX "chain_events_name_block" ON "chain_events" USING btree ("event_name","block_number");--> statement-breakpoint
CREATE INDEX "channels_seller" ON "channels" USING btree ("seller");--> statement-breakpoint
CREATE INDEX "channels_accepting_retired" ON "channels" USING btree ("accepting","retired");--> statement-breakpoint
CREATE INDEX "deliveries_buyer_received" ON "deliveries" USING btree ("buyer","received_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "feed_rounds_time" ON "feed_rounds" USING btree ("feed_address","updated_at");--> statement-breakpoint
CREATE INDEX "sessions_address" ON "sessions" USING btree ("address");--> statement-breakpoint
CREATE INDEX "subscriptions_buyer_state" ON "subscriptions" USING btree ("buyer","state");--> statement-breakpoint
CREATE INDEX "subscriptions_channel_state" ON "subscriptions" USING btree ("channel_id","state");--> statement-breakpoint
CREATE INDEX "subscriptions_open_end" ON "subscriptions" USING btree ("end_time") WHERE "subscriptions"."state" <> 'SETTLED';--> statement-breakpoint
CREATE INDEX "webhook_events_owner_created" ON "webhook_events" USING btree ("owner","created_at");