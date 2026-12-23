CREATE TABLE "billing_events" (
	"provider_event_id" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone,
	CONSTRAINT "billing_events_id" CHECK (char_length("billing_events"."provider_event_id") between 1 and 200),
	CONSTRAINT "billing_events_type" CHECK ("billing_events"."type" ~ '^[a-z_.]{1,100}$')
);
--> statement-breakpoint
ALTER TABLE "billing_plans" ADD COLUMN "provider_price_id" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "provider_customer_id" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "provider_subscription_id" text;--> statement-breakpoint
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_events_workspace" ON "billing_events" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "billing_events_waiting" ON "billing_events" USING btree ("workspace_id") WHERE "billing_events"."applied_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_plans_provider_price_key" ON "billing_plans" USING btree ("provider_price_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_provider_customer" ON "subscriptions" USING btree ("provider_customer_id");--> statement-breakpoint
ALTER TABLE "billing_plans" ADD CONSTRAINT "billing_plans_provider_price" CHECK ("billing_plans"."provider_price_id" ~ '^[A-Za-z0-9_]{1,100}$');--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_provider" CHECK ("subscriptions"."provider_customer_id" ~ '^[A-Za-z0-9_]{1,100}$' and "subscriptions"."provider_subscription_id" ~ '^[A-Za-z0-9_]{1,100}$' and ("subscriptions"."provider_subscription_id" is null or "subscriptions"."provider_customer_id" is not null));
--> statement-breakpoint
ALTER TABLE "billing_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "billing_events_tenant" ON "billing_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The billing job finds the workspaces with news from the provider; it applies them in each one's own context.
CREATE POLICY "billing_events_billing_job" ON "billing_events" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
--> statement-breakpoint
REVOKE TRUNCATE ON "billing_events" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "billing_events_erasure" ON "billing_events" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "billing_events" TO folio_erasure;
