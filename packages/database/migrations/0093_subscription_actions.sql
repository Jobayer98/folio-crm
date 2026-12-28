CREATE TABLE "subscription_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'DONE' NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plan_version_id" uuid,
	"provider_ref" text,
	"category" text,
	"reason" text,
	"requested_by" uuid,
	"failure_code" text,
	"occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "subscription_events_kind" CHECK ("subscription_events"."kind" in ('TRIAL_STARTED', 'TRIAL_EXTENDED', 'TRIAL_REOPENED', 'TRIAL_ENDED', 'STARTED', 'PLAN_CHANGED', 'CHANGE_PLANNED', 'CHANGE_REMOVED', 'PAYMENT_FAILED', 'RECOVERED', 'LOCKED', 'PAUSED', 'RESUMED', 'CANCEL_PLANNED', 'CANCEL_REMOVED', 'CANCELED')),
	CONSTRAINT "subscription_events_state" CHECK ("subscription_events"."state" = 'DONE' or ("subscription_events"."state" in ('SENDING', 'FAILED') and "subscription_events"."requested_by" is not null)),
	CONSTRAINT "subscription_events_details" CHECK (jsonb_typeof("subscription_events"."details") = 'object' and octet_length("subscription_events"."details"::text) <= 4096),
	CONSTRAINT "subscription_events_category" CHECK ("subscription_events"."category" in ('CUSTOMER_REQUEST', 'NON_PAYMENT', 'OTHER_PRODUCT', 'OTHER')),
	CONSTRAINT "subscription_events_reason" CHECK (char_length("subscription_events"."reason") between 10 and 500 and ("subscription_events"."reason" is null or "subscription_events"."requested_by" is not null)),
	CONSTRAINT "subscription_events_failure" CHECK (char_length("subscription_events"."failure_code") <= 100 and ("subscription_events"."failure_code" is null or "subscription_events"."state" = 'FAILED')),
	CONSTRAINT "subscription_events_provider" CHECK ("subscription_events"."provider_ref" ~ '^[A-Za-z0-9_]{1,100}$')
);
--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_state";--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "ended_as" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "planned_plan_code" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "planned_plan_version_id" uuid;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "planned_interval" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "planned_minor" bigint;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "planned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscription_events_time" ON "subscription_events" USING btree ("workspace_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_events_one_sending" ON "subscription_events" USING btree ("workspace_id") WHERE "subscription_events"."state" = 'SENDING';--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_planned_version" FOREIGN KEY ("planned_plan_code","planned_plan_version_id") REFERENCES "public"."billing_plan_versions"("plan_code","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_paused" CHECK (("subscriptions"."state" = 'PAUSED') = ("subscriptions"."paused_at" is not null));--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_ended" CHECK (("subscriptions"."ended_at" is null) = ("subscriptions"."ended_as" is null) and "subscriptions"."ended_as" in ('EXPIRED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_planned" CHECK (num_nonnulls("subscriptions"."planned_plan_code", "subscriptions"."planned_plan_version_id", "subscriptions"."planned_interval", "subscriptions"."planned_minor", "subscriptions"."planned_at") in (0, 5) and "subscriptions"."planned_interval" in ('MONTH', 'YEAR'));--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_state" CHECK ("subscriptions"."state" in ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELING', 'PAUSED', 'LOCKED'));--> statement-breakpoint
CREATE VIEW "public"."operator_subscription_events" WITH (security_invoker = true) AS (
  select e.id, e.workspace_id as business_id, e.kind, e.state, e.details, e.category, e.reason, o.name as requested_by, e.failure_code, e.occurred_at
  from subscription_events e left join operators o on o.id = e.requested_by);--> statement-breakpoint
CREATE VIEW "public"."operator_subscription_list" WITH (security_invoker = true) AS (
  select x.workspace_id as business_id, w.name as business_name, case when w.status <> 'ACTIVE' then 'ERASING' when w.suspended_at is not null then 'SUSPENDED' else 'ACTIVE' end as business_status,
    x.plan_code, p.name as plan_name, v.number as plan_version, p.currency, x.interval, x.seats, x.status, x.now_state = 'CANCELING' as ending, x.now_state in ('PAUSED', 'LOCKED') as read_only,
    case when x.now_state in ('ACTIVE', 'CANCELING', 'PAST_DUE') then round(r.recurring_minor::numeric / case x.interval when 'YEAR' then 12 else 1 end) else 0 end::double precision as mrr_minor,
    case when x.now_state = 'CANCELING' then 'ENDS' else case x.status when 'TRIALING' then 'TRIAL_ENDS' when 'ACTIVE' then case when x.period_ends_at is not null then 'RENEWS' end when 'PAST_DUE' then case when x.now_state = 'PAST_DUE' then 'READ_ONLY' end else x.status end end as next_kind,
    case x.status when 'TRIALING' then x.trial_ends_at when 'ACTIVE' then x.period_ends_at when 'PAST_DUE' then case when x.now_state = 'PAST_DUE' then x.grace_ends_at end when 'PAUSED' then x.paused_at
      when 'CANCELED' then coalesce(x.ended_at, x.period_ends_at) else coalesce(x.ended_at, x.trial_ends_at) end as next_at,
    e.kind as pending_kind, x.created_at as started_at, x.period_ends_at, x.planned_plan_code, q.name as planned_plan_name, n.number as planned_plan_version, x.planned_interval, x.planned_minor::double precision as planned_minor, x.planned_at,
    r.coupon_id, x.discount_ends_at
  from (
    select s.*, case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end as now_state,
      case case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end when 'LOCKED' then case when s.state = 'TRIALING' or s.ended_as = 'EXPIRED' then 'EXPIRED' when s.state = 'CANCELING' or s.ended_as = 'CANCELED' then 'CANCELED' else 'PAST_DUE' end
        when 'CANCELING' then 'ACTIVE' else s.state end as status
    from (select workspace_id, plan_code, plan_version_id, interval, state, seats, trial_ends_at, period_ends_at, grace_ends_at, paused_at, ended_at, ended_as, planned_plan_code, planned_plan_version_id, planned_interval, planned_minor, planned_at, discount_ends_at, created_at from subscriptions) s
  ) x
  join workspaces w on w.id = x.workspace_id join billing_plans p on p.code = x.plan_code join billing_plan_versions v on v.id = x.plan_version_id join operator_subscriptions r on r.business_id = x.workspace_id
  left join billing_plans q on q.code = x.planned_plan_code left join billing_plan_versions n on n.id = x.planned_plan_version_id
  left join subscription_events e on e.workspace_id = x.workspace_id and e.state = 'SENDING');
--> statement-breakpoint
-- Every subscription began with a trial. One that was never bought and is locked has expired. Whether a bought one was
-- canceled or is unpaid is the provider's to say, so the job asks for it.
UPDATE "subscriptions" SET "ended_at" = coalesce("trial_ends_at", "updated_at"), "ended_as" = 'EXPIRED' WHERE "state" = 'LOCKED' AND "provider_subscription_id" IS NULL;
--> statement-breakpoint
INSERT INTO "subscription_events" ("workspace_id", "kind", "occurred_at") SELECT "workspace_id", 'TRIAL_STARTED', "created_at" FROM "subscriptions";
--> statement-breakpoint
ALTER TABLE "subscription_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "subscription_events_tenant" ON "subscription_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The billing job finds the requests whose result is still unknown; it settles each one in its own workspace's context.
CREATE POLICY "subscription_events_billing_job" ON "subscription_events" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
--> statement-breakpoint
-- The history is only added to. A request changes once, from unknown to its result, and nothing but an erasure takes an entry away.
REVOKE UPDATE, DELETE, TRUNCATE ON "subscription_events" FROM folio_app;
--> statement-breakpoint
GRANT UPDATE ("state", "failure_code") ON "subscription_events" TO folio_app;
--> statement-breakpoint
REVOKE ALL ON "operator_subscription_events", "operator_subscription_list" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "subscription_events_erasure" ON "subscription_events" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "subscription_events" TO folio_erasure;
--> statement-breakpoint
CREATE POLICY "subscription_events_operator_read" ON "subscription_events" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
GRANT SELECT ON "operator_subscription_events", "operator_subscription_list" TO folio_operator;
--> statement-breakpoint
-- Everything but the payment provider's IDs.
GRANT SELECT ("id", "workspace_id", "kind", "state", "details", "category", "reason", "requested_by", "failure_code", "occurred_at") ON "subscription_events" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("paused_at", "ended_at", "ended_as", "planned_plan_code", "planned_plan_version_id", "planned_interval", "planned_minor", "planned_at", "created_at") ON "subscriptions" TO folio_operator;
