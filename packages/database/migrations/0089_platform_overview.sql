CREATE TABLE "operator_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"business_id" uuid,
	"created_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "operator_notifications_kind" CHECK ("operator_notifications"."kind" in ('NEW_BUSINESS', 'PAYMENT_FAILED', 'BUSINESS_SUSPENDED', 'BUSINESS_REACTIVATED', 'INCIDENT', 'DEAD_JOB', 'WEEKLY_SUMMARY')),
	CONSTRAINT "operator_notifications_subject_bounds" CHECK (char_length("operator_notifications"."subject") between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "subscription_statistics" (
	"day" date NOT NULL,
	"plan_code" text NOT NULL,
	"currency" text NOT NULL,
	"trialing" integer NOT NULL,
	"active" integer NOT NULL,
	"past_due" integer NOT NULL,
	"mrr_minor" bigint NOT NULL,
	"counted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_statistics_pk" PRIMARY KEY("day","plan_code"),
	CONSTRAINT "subscription_statistics_counts" CHECK (least("subscription_statistics"."trialing", "subscription_statistics"."active", "subscription_statistics"."past_due", "subscription_statistics"."mrr_minor") >= 0)
);
--> statement-breakpoint
ALTER TABLE "erasure_ledger" ADD COLUMN "registered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "operator_notifications" ADD CONSTRAINT "operator_notifications_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "operator_notifications_once" ON "operator_notifications" USING btree ("operator_id","kind","subject");--> statement-breakpoint
CREATE INDEX "operator_notifications_recent" ON "operator_notifications" USING btree ("operator_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "operator_notifications_subject" ON "operator_notifications" USING btree ("kind","subject");--> statement-breakpoint
CREATE INDEX "operator_notifications_age" ON "operator_notifications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "workspace_statistics_activity" ON "workspace_statistics" USING btree ("workspace_id","last_activity_at");--> statement-breakpoint
CREATE VIEW "public"."operator_business_lives" WITH (security_invoker = true) AS (
  select w.id, w.created_at as registered_at, null::timestamptz as erased_at from workspaces w
  union all select l.workspace_id, l.registered_at, l.completed_at from erasure_ledger l where l.completed_at is not null);--> statement-breakpoint
CREATE VIEW "public"."operator_plans" WITH (security_invoker = true) AS (select code, name, interval, price_minor, currency from billing_plans);--> statement-breakpoint
CREATE VIEW "public"."operator_subscriptions" WITH (security_invoker = true) AS (
  select s.workspace_id as business_id, s.plan_code, case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end as state, s.seats, s.trial_ends_at, s.grace_ends_at from subscriptions s);
--> statement-breakpoint
-- Notices and figures belong to the console alone. The application's role has no part in them.
REVOKE ALL ON "operator_notifications", "subscription_statistics", "operator_business_lives", "operator_plans", "operator_subscriptions" FROM folio_app;
--> statement-breakpoint
-- What a notice says never changes; it can be read, and it goes when it is old.
GRANT SELECT, INSERT, DELETE, UPDATE ("read_at") ON "operator_notifications" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "subscription_statistics" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ON "operator_business_lives", "operator_plans", "operator_subscriptions" TO folio_operator;
--> statement-breakpoint
-- That a business existed and when it was erased, not who asked for it.
GRANT SELECT ("workspace_id", "registered_at", "completed_at") ON "erasure_ledger" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "erasure_ledger_operator_read" ON "erasure_ledger" FOR SELECT TO folio_operator USING ("completed_at" IS NOT NULL);
