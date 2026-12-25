CREATE TABLE "workspace_statistics" (
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"members" integer NOT NULL,
	"contacts" integer NOT NULL,
	"companies" integer NOT NULL,
	"leads" integer NOT NULL,
	"deals" integer NOT NULL,
	"storage_bytes" bigint NOT NULL,
	"automation_rules" integer NOT NULL,
	"api_keys" integer NOT NULL,
	"last_activity_at" timestamp with time zone,
	"counted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_statistics_pk" PRIMARY KEY("workspace_id","day"),
	CONSTRAINT "workspace_statistics_counts" CHECK (least("workspace_statistics"."members", "workspace_statistics"."contacts", "workspace_statistics"."companies", "workspace_statistics"."leads", "workspace_statistics"."deals", "workspace_statistics"."storage_bytes", "workspace_statistics"."automation_rules", "workspace_statistics"."api_keys") >= 0)
);
--> statement-breakpoint
ALTER TABLE "reminders" DROP CONSTRAINT "reminders_cancel_reason_value";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "queued_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "suspension_category" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "suspension_note" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "suspended_by" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "reactivated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_statistics" ADD CONSTRAINT "workspace_statistics_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_statistics_day" ON "workspace_statistics" USING btree ("day");--> statement-breakpoint
CREATE INDEX "workspaces_registered" ON "workspaces" USING btree ("created_at","id");--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_cancel_reason_value" CHECK ("reminders"."cancel_reason" in ('member', 'reassigned', 'task_finished', 'assignee_inactive', 'target_not_visible', 'workspace_suspended'));--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_suspension" CHECK (num_nonnulls("workspaces"."suspended_at", "workspaces"."suspension_category", "workspaces"."suspension_note", "workspaces"."suspended_by") in (0, 4));--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_suspension_category" CHECK ("workspaces"."suspension_category" in ('TERMS_VIOLATION', 'PAYMENT_ABUSE', 'SECURITY_INCIDENT', 'OWNER_REQUEST', 'OTHER'));--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_suspension_note" CHECK (char_length("workspaces"."suspension_note") between 1 and 500);--> statement-breakpoint
CREATE VIEW "public"."operator_business_connections" WITH (security_invoker = true) AS (
  select c.id, c.workspace_id as business_id, c.provider, c.scope, c.status, u.id as connected_by_id, u.name as connected_by,
    c.created_at, c.last_success_at, c.last_error_at, c.last_error_code
  from integration_connections c
  join workspace_memberships m on m.workspace_id = c.workspace_id and m.id = c.created_by_membership_id
  join users u on u.id = m.user_id);--> statement-breakpoint
CREATE VIEW "public"."operator_business_members" WITH (security_invoker = true) AS (
  select m.id, m.workspace_id as business_id, m.user_id, u.name, u.normalized_email as email, u.verified_at is not null as verified,
    m.role, m.status, m.created_at as joined_at
  from workspace_memberships m join users u on u.id = m.user_id);--> statement-breakpoint
CREATE VIEW "public"."operator_business_meters" WITH (security_invoker = true) AS (select workspace_id as business_id, key, period, used from usage_meters);--> statement-breakpoint
CREATE VIEW "public"."operator_businesses" WITH (security_invoker = true) AS (
  select w.id, w.name, w.created_at, w.version,
    case when w.status <> 'ACTIVE' then 'ERASING' when w.suspended_at is not null then 'SUSPENDED' else 'ACTIVE' end as status,
    w.suspended_at, w.suspension_category, w.suspension_note, w.suspended_by, w.erasure_due_at,
    o.id as owner_id, o.name as owner_name, o.normalized_email as owner_email,
    (select count(*)::int from workspace_memberships m where m.workspace_id = w.id and m.status = 'ACTIVE') as members,
    s.plan_code, p.name as plan_name, p.interval as plan_interval, p.price_minor, p.currency as price_currency, p.entitlements,
    case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end as subscription_state, s.seats, s.trial_ends_at, s.period_ends_at, s.grace_ends_at,
    d.day as counted_day, d.contacts, d.companies, d.leads, d.deals, d.storage_bytes, d.automation_rules, d.api_keys, d.last_activity_at
  from workspaces w
  left join lateral (
    select u.id, u.name, u.normalized_email from workspace_memberships m join users u on u.id = m.user_id
    where m.workspace_id = w.id and m.role = 'OWNER' and m.status = 'ACTIVE' order by m.created_at, m.id limit 1
  ) o on true
  left join subscriptions s on s.workspace_id = w.id
  left join billing_plans p on p.code = s.plan_code
  left join lateral (select * from workspace_statistics c where c.workspace_id = w.id order by c.day desc limit 1) d on true);
--> statement-breakpoint
-- The worker counts a business in its own context; the console reads the counts of all.
ALTER TABLE "workspace_statistics" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspace_statistics_tenant" ON "workspace_statistics" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON "workspace_statistics" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "workspace_statistics_erasure" ON "workspace_statistics" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "workspace_statistics" TO folio_erasure;
--> statement-breakpoint
CREATE POLICY "workspace_statistics_operator" ON "workspace_statistics" TO folio_operator USING (true) WITH CHECK (false);
--> statement-breakpoint
-- The console also removes counts that are too old to be of use.
GRANT SELECT, DELETE ON "workspace_statistics" TO folio_operator;
--> statement-breakpoint
-- The views run with the rights of whoever asks. Only the console's role may ask, and it sees the columns named here:
-- no password hash, no payment provider's ID, no credential, no outside account.
REVOKE ALL ON "operator_businesses", "operator_business_members", "operator_business_connections", "operator_business_meters" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ON "operator_businesses", "operator_business_members", "operator_business_connections", "operator_business_meters" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("created_at", "version", "status", "erasure_due_at", "suspended_at", "suspension_category", "suspension_note", "suspended_by") ON "workspaces" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("id", "workspace_id", "user_id", "role", "status", "created_at") ON "workspace_memberships" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "workspace_memberships_operator_read" ON "workspace_memberships" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
GRANT SELECT ("id", "name", "normalized_email", "verified_at") ON "users" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("workspace_id", "plan_code", "state", "seats", "trial_ends_at", "period_ends_at", "grace_ends_at") ON "subscriptions" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "subscriptions_operator_read" ON "subscriptions" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
GRANT SELECT ("code", "name", "interval", "price_minor", "currency", "entitlements") ON "billing_plans" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ON "usage_meters" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "usage_meters_operator_read" ON "usage_meters" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
GRANT SELECT ("id", "workspace_id", "provider", "scope", "status", "created_by_membership_id", "created_at", "last_success_at", "last_error_at", "last_error_code") ON "integration_connections" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "integration_connections_operator_read" ON "integration_connections" FOR SELECT TO folio_operator USING (true);
