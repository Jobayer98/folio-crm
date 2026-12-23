CREATE TABLE "billing_plans" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"interval" text NOT NULL,
	"price_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"entitlements" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sample" boolean NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_plans_code" CHECK ("billing_plans"."code" ~ '^[a-z][a-z0-9-]{0,39}$'),
	CONSTRAINT "billing_plans_name" CHECK (char_length("billing_plans"."name") between 1 and 60 and "billing_plans"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "billing_plans_interval" CHECK ("billing_plans"."interval" in ('MONTH', 'YEAR')),
	CONSTRAINT "billing_plans_price" CHECK ("billing_plans"."price_minor" >= 0 and "billing_plans"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "billing_plans_entitlements" CHECK (jsonb_typeof("billing_plans"."entitlements") = 'object'),
	CONSTRAINT "billing_plans_default" CHECK ("billing_plans"."active" or not "billing_plans"."is_default")
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"plan_code" text NOT NULL,
	"state" text NOT NULL,
	"seats" integer NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"period_ends_at" timestamp with time zone,
	"grace_ends_at" timestamp with time zone,
	"previous_plan_code" text,
	"plan_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "subscriptions_state" CHECK ("subscriptions"."state" in ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELING', 'LOCKED')),
	CONSTRAINT "subscriptions_dates" CHECK (("subscriptions"."state" <> 'TRIALING' or "subscriptions"."trial_ends_at" is not null) and ("subscriptions"."state" <> 'PAST_DUE' or "subscriptions"."grace_ends_at" is not null) and ("subscriptions"."state" <> 'CANCELING' or "subscriptions"."period_ends_at" is not null)),
	CONSTRAINT "subscriptions_previous" CHECK (("subscriptions"."previous_plan_code" is null) = ("subscriptions"."plan_changed_at" is null)),
	CONSTRAINT "subscriptions_seats" CHECK ("subscriptions"."seats" >= 1),
	CONSTRAINT "subscriptions_version" CHECK ("subscriptions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "usage_meters" (
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"period" text NOT NULL,
	"used" bigint NOT NULL,
	CONSTRAINT "usage_meters_workspace_id_key_period_pk" PRIMARY KEY("workspace_id","key","period"),
	CONSTRAINT "usage_meters_key" CHECK ("usage_meters"."key" in ('campaign_emails_month', 'whatsapp_conversations_month', 'ai_credits_month')),
	CONSTRAINT "usage_meters_period" CHECK ("usage_meters"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "usage_meters_used" CHECK ("usage_meters"."used" >= 0)
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_code_billing_plans_code_fk" FOREIGN KEY ("plan_code") REFERENCES "public"."billing_plans"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_previous_plan_code_billing_plans_code_fk" FOREIGN KEY ("previous_plan_code") REFERENCES "public"."billing_plans"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_meters" ADD CONSTRAINT "usage_meters_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_plans_one_default" ON "billing_plans" USING btree ("is_default") WHERE "billing_plans"."is_default";--> statement-breakpoint
CREATE INDEX "subscriptions_plan" ON "subscriptions" USING btree ("plan_code");
--> statement-breakpoint
-- What Folio sells is the same for every workspace; only the plan command, as the migration role, writes it.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "billing_plans" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "subscriptions_tenant" ON "subscriptions" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The billing job finds the trials and grace periods that are over; it changes each one in its own workspace's context.
CREATE POLICY "subscriptions_billing_job" ON "subscriptions" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
--> statement-breakpoint
REVOKE TRUNCATE ON "subscriptions" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "usage_meters" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "usage_meters_tenant" ON "usage_meters" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "usage_meters" FROM folio_app;
--> statement-breakpoint
-- The same job finds the workspaces that have no subscription yet.
CREATE POLICY "workspaces_billing_job" ON "workspaces" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
