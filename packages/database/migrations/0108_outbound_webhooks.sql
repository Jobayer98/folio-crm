CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"event" text NOT NULL,
	"record_type" text,
	"record_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"retry" integer DEFAULT 0 NOT NULL,
	"failing_since" timestamp with time zone,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"status_code" smallint,
	"error_code" text,
	"duration_ms" integer,
	"next_attempt_at" timestamp with time zone,
	"attempted_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_deliveries_event" CHECK ("webhook_deliveries"."event" in ('lead.created', 'lead.converted', 'contact.created', 'deal.created', 'deal.stage-changed', 'deal.won', 'deal.lost', 'ticket.created', 'meeting.booked', 'invoice.paid', 'webhook.test')),
	CONSTRAINT "webhook_deliveries_record" CHECK (num_nulls("webhook_deliveries"."record_type", "webhook_deliveries"."record_id") = case when "webhook_deliveries"."event" = 'webhook.test' then 2 else 0 end),
	CONSTRAINT "webhook_deliveries_record_type" CHECK ("webhook_deliveries"."record_type" ~ '^[a-z]{1,30}$'),
	CONSTRAINT "webhook_deliveries_status" CHECK ("webhook_deliveries"."status" in ('PENDING', 'DELIVERED', 'FAILED')),
	CONSTRAINT "webhook_deliveries_next_attempt" CHECK (("webhook_deliveries"."status" = 'PENDING') = ("webhook_deliveries"."next_attempt_at" is not null)),
	CONSTRAINT "webhook_deliveries_attempted" CHECK (("webhook_deliveries"."status" = 'PENDING') = ("webhook_deliveries"."attempted_at" is null)),
	CONSTRAINT "webhook_deliveries_delivered" CHECK (("webhook_deliveries"."status" = 'DELIVERED') = ("webhook_deliveries"."delivered_at" is not null)),
	CONSTRAINT "webhook_deliveries_counters" CHECK ("webhook_deliveries"."attempt" >= 1 and "webhook_deliveries"."retry" >= 0 and "webhook_deliveries"."duration_ms" >= 0),
	CONSTRAINT "webhook_deliveries_error_code" CHECK ("webhook_deliveries"."error_code" ~ '^[A-Z][A-Z_]{0,49}$')
);
--> statement-breakpoint
CREATE TABLE "webhook_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"url" text NOT NULL,
	"events" text[] NOT NULL,
	"key_version" integer NOT NULL,
	"wrapped_key" "bytea" NOT NULL,
	"nonce" "bytea" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"paused_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"last_status_code" smallint,
	"last_error_code" text,
	"created_by_membership_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_subscriptions_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "webhook_subscriptions_url" CHECK ("webhook_subscriptions"."url" ~ '^https://[^[:space:][:cntrl:]]+$' and char_length("webhook_subscriptions"."url") <= 2048),
	CONSTRAINT "webhook_subscriptions_events" CHECK (cardinality("webhook_subscriptions"."events") >= 1 and "webhook_subscriptions"."events" <@ array['lead.created', 'lead.converted', 'contact.created', 'deal.created', 'deal.stage-changed', 'deal.won', 'deal.lost', 'ticket.created', 'meeting.booked', 'invoice.paid']::text[]),
	CONSTRAINT "webhook_subscriptions_key_version" CHECK ("webhook_subscriptions"."key_version" >= 1),
	CONSTRAINT "webhook_subscriptions_status" CHECK ("webhook_subscriptions"."status" in ('ACTIVE', 'PAUSED')),
	CONSTRAINT "webhook_subscriptions_paused_at" CHECK (("webhook_subscriptions"."status" = 'PAUSED') = ("webhook_subscriptions"."paused_at" is not null)),
	CONSTRAINT "webhook_subscriptions_failures" CHECK ("webhook_subscriptions"."failure_count" >= 0),
	CONSTRAINT "webhook_subscriptions_last_error_code" CHECK ("webhook_subscriptions"."last_error_code" ~ '^[A-Z][A-Z_]{0,49}$'),
	CONSTRAINT "webhook_subscriptions_version_positive" CHECK ("webhook_subscriptions"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_subscription_fk" FOREIGN KEY ("workspace_id","subscription_id") REFERENCES "public"."webhook_subscriptions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_subscriptions" ADD CONSTRAINT "webhook_subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_subscriptions" ADD CONSTRAINT "webhook_subscriptions_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_attempt_key" ON "webhook_deliveries" USING btree ("subscription_id","event_id","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_pending_key" ON "webhook_deliveries" USING btree ("subscription_id","event_id") WHERE "webhook_deliveries"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "webhook_deliveries_order" ON "webhook_deliveries" USING btree ("workspace_id","subscription_id","record_id","occurred_at","event_id") WHERE "webhook_deliveries"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due" ON "webhook_deliveries" USING btree ("next_attempt_at") WHERE "webhook_deliveries"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "webhook_deliveries_list" ON "webhook_deliveries" USING btree ("workspace_id","subscription_id","created_at","id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_created_at" ON "webhook_deliveries" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "webhook_subscriptions_list" ON "webhook_subscriptions" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "outbox_events_workspace" ON "outbox_events" USING btree ("workspace_id","occurred_at");
--> statement-breakpoint
-- hand-written:
ALTER TABLE "webhook_subscriptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "webhook_subscriptions_tenant" ON "webhook_subscriptions" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "webhook_subscriptions" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "webhook_subscriptions_erasure" ON "webhook_subscriptions" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "webhook_subscriptions" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "webhook_deliveries_tenant" ON "webhook_deliveries" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "webhook_deliveries" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "webhook_deliveries_erasure" ON "webhook_deliveries" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "webhook_deliveries" TO folio_erasure;
--> statement-breakpoint
-- The sweep that queues due deliveries reads, across workspaces, only what waits, and only active webhooks.
CREATE POLICY "webhook_deliveries_due_job" ON "webhook_deliveries" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'webhook-delivery' AND "status" = 'PENDING');
--> statement-breakpoint
CREATE POLICY "webhook_subscriptions_due_job" ON "webhook_subscriptions" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'webhook-delivery' AND "status" = 'ACTIVE');
--> statement-breakpoint
-- Key rotation re-wraps the signing secrets of every workspace; it reads and updates, and never inserts or deletes.
CREATE POLICY "webhook_subscriptions_rewrap_read" ON "webhook_subscriptions" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'secrets-rewrap');
--> statement-breakpoint
CREATE POLICY "webhook_subscriptions_rewrap_update" ON "webhook_subscriptions" FOR UPDATE TO folio_app
  USING (current_setting('app.system_job', true) = 'secrets-rewrap')
  WITH CHECK (current_setting('app.system_job', true) = 'secrets-rewrap');
--> statement-breakpoint
-- The delivery log is kept 30 days.
CREATE POLICY "webhook_deliveries_purge_read" ON "webhook_deliveries" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "created_at" < now() - interval '30 days');
--> statement-breakpoint
CREATE POLICY "webhook_deliveries_purge_delete" ON "webhook_deliveries" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "created_at" < now() - interval '30 days');
