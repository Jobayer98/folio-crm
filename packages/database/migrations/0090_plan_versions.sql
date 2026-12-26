CREATE TABLE "billing_plan_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_code" text NOT NULL,
	"number" integer NOT NULL,
	"state" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"monthly_minor" integer,
	"yearly_minor" integer,
	"trial_days" integer,
	"modules" text[] NOT NULL,
	"entitlements" jsonb NOT NULL,
	"sample" boolean DEFAULT false NOT NULL,
	"monthly_price_id" text,
	"yearly_price_id" text,
	"prices_live" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	CONSTRAINT "billing_plan_versions_of_plan" UNIQUE("plan_code","id"),
	CONSTRAINT "billing_plan_versions_number" CHECK ("billing_plan_versions"."number" >= 1),
	CONSTRAINT "billing_plan_versions_state" CHECK ("billing_plan_versions"."state" in ('DRAFT', 'PUBLISHED', 'SUPERSEDED')),
	CONSTRAINT "billing_plan_versions_published" CHECK (("billing_plan_versions"."state" = 'DRAFT') = ("billing_plan_versions"."published_at" is null)),
	CONSTRAINT "billing_plan_versions_name" CHECK (char_length("billing_plan_versions"."name") between 1 and 60 and "billing_plan_versions"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "billing_plan_versions_texts" CHECK (char_length("billing_plan_versions"."description") <= 160 and char_length("billing_plan_versions"."note") <= 120),
	CONSTRAINT "billing_plan_versions_prices" CHECK ("billing_plan_versions"."monthly_minor" >= 0 and "billing_plan_versions"."yearly_minor" >= 0),
	CONSTRAINT "billing_plan_versions_sold" CHECK ("billing_plan_versions"."state" = 'DRAFT' or "billing_plan_versions"."monthly_minor" is not null or "billing_plan_versions"."yearly_minor" is not null),
	CONSTRAINT "billing_plan_versions_trial" CHECK ("billing_plan_versions"."trial_days" between 0 and 90),
	CONSTRAINT "billing_plan_versions_entitlements" CHECK (jsonb_typeof("billing_plan_versions"."entitlements") = 'object'),
	CONSTRAINT "billing_plan_versions_provider_prices" CHECK ("billing_plan_versions"."monthly_price_id" ~ '^[A-Za-z0-9_]{1,100}$' and "billing_plan_versions"."yearly_price_id" ~ '^[A-Za-z0-9_]{1,100}$')
);
--> statement-breakpoint
DROP VIEW "public"."operator_businesses";--> statement-breakpoint
DROP VIEW "public"."operator_plans";--> statement-breakpoint
DROP VIEW "public"."operator_subscriptions";--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_previous";--> statement-breakpoint
DROP INDEX "subscriptions_plan";--> statement-breakpoint
ALTER TABLE "billing_plans" ALTER COLUMN "interval" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_plans" ALTER COLUMN "price_minor" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_plans" ALTER COLUMN "entitlements" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_plans" ALTER COLUMN "sample" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_plans" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "plan_version_id" uuid;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "interval" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "previous_plan_version_id" uuid;--> statement-breakpoint
-- Every plan so far becomes its own first version, with the same price and limits. It includes everything that is built,
-- because until now no plan left anything out.
INSERT INTO "billing_plan_versions" ("plan_code", "number", "state", "name", "note", "monthly_minor", "yearly_minor", "modules", "entitlements", "sample", "monthly_price_id", "yearly_price_id", "created_at", "updated_at", "published_at")
SELECT "code", 1, 'PUBLISHED', "name", 'From the plan file', CASE "interval" WHEN 'MONTH' THEN "price_minor" END, CASE "interval" WHEN 'YEAR' THEN "price_minor" END,
  ARRAY['contacts', 'leads', 'deals', 'activities', 'reports', 'customization', 'imports', 'files', 'conversations', 'lead_capture', 'automation', 'sales_operations', 'api'],
  "entitlements", "sample", CASE "interval" WHEN 'MONTH' THEN "provider_price_id" END, CASE "interval" WHEN 'YEAR' THEN "provider_price_id" END, "updated_at", "updated_at", "updated_at"
FROM "billing_plans";
--> statement-breakpoint
-- Each subscription keeps what it has. Its own version stays, so whatever was read before this still fits.
UPDATE "subscriptions" s SET "plan_version_id" = v."id", "interval" = p."interval"
FROM "billing_plans" p JOIN "billing_plan_versions" v ON v."plan_code" = p."code" WHERE p."code" = s."plan_code";
--> statement-breakpoint
UPDATE "subscriptions" s SET "previous_plan_version_id" = v."id" FROM "billing_plan_versions" v WHERE v."plan_code" = s."previous_plan_code";
--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "plan_version_id" SET NOT NULL, ALTER COLUMN "interval" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "billing_plan_versions" ADD CONSTRAINT "billing_plan_versions_plan_code_billing_plans_code_fk" FOREIGN KEY ("plan_code") REFERENCES "public"."billing_plans"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_plan_versions_number_key" ON "billing_plan_versions" USING btree ("plan_code","number");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_plan_versions_one_draft" ON "billing_plan_versions" USING btree ("plan_code") WHERE "billing_plan_versions"."state" = 'DRAFT';--> statement-breakpoint
CREATE UNIQUE INDEX "billing_plan_versions_one_published" ON "billing_plan_versions" USING btree ("plan_code") WHERE "billing_plan_versions"."state" = 'PUBLISHED';--> statement-breakpoint
CREATE INDEX "billing_plan_versions_monthly_price" ON "billing_plan_versions" USING btree ("monthly_price_id");--> statement-breakpoint
CREATE INDEX "billing_plan_versions_yearly_price" ON "billing_plan_versions" USING btree ("yearly_price_id");--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_previous_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("previous_plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_version" FOREIGN KEY ("plan_code","plan_version_id") REFERENCES "public"."billing_plan_versions"("plan_code","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscriptions_plan" ON "subscriptions" USING btree ("plan_code","plan_version_id");--> statement-breakpoint
ALTER TABLE "billing_plans" ADD CONSTRAINT "billing_plans_version" CHECK ("billing_plans"."version" >= 1);--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_interval" CHECK ("subscriptions"."interval" in ('MONTH', 'YEAR'));--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_previous" CHECK (("subscriptions"."previous_plan_code" is null) = ("subscriptions"."plan_changed_at" is null) and ("subscriptions"."previous_plan_code" is null) = ("subscriptions"."previous_plan_version_id" is null));--> statement-breakpoint
CREATE VIEW "public"."operator_businesses" WITH (security_invoker = true) AS (
  select w.id, w.name, w.created_at, w.version,
    case when w.status <> 'ACTIVE' then 'ERASING' when w.suspended_at is not null then 'SUSPENDED' else 'ACTIVE' end as status,
    w.suspended_at, w.suspension_category, w.suspension_note, w.suspended_by, w.erasure_due_at,
    o.id as owner_id, o.name as owner_name, o.normalized_email as owner_email,
    (select count(*)::int from workspace_memberships m where m.workspace_id = w.id and m.status = 'ACTIVE') as members,
    s.plan_code, p.name as plan_name, s.interval as plan_interval, case s.interval when 'YEAR' then v.yearly_minor else v.monthly_minor end as price_minor, p.currency as price_currency, v.entitlements,
    case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end as subscription_state, s.seats, s.trial_ends_at, s.period_ends_at, s.grace_ends_at,
    d.day as counted_day, d.contacts, d.companies, d.leads, d.deals, d.storage_bytes, d.automation_rules, d.api_keys, d.last_activity_at,
    v.number as plan_version
  from workspaces w
  left join lateral (
    select u.id, u.name, u.normalized_email from workspace_memberships m join users u on u.id = m.user_id
    where m.workspace_id = w.id and m.role = 'OWNER' and m.status = 'ACTIVE' order by m.created_at, m.id limit 1
  ) o on true
  left join subscriptions s on s.workspace_id = w.id
  left join billing_plans p on p.code = s.plan_code
  left join billing_plan_versions v on v.id = s.plan_version_id
  left join lateral (select * from workspace_statistics c where c.workspace_id = w.id order by c.day desc limit 1) d on true);--> statement-breakpoint
CREATE VIEW "public"."operator_plans" WITH (security_invoker = true) AS (
  select p.code, p.name, p.currency, p.is_default, p.version, p.updated_at,
    case when v.state = 'DRAFT' then 'DRAFT' when p.active then 'ACTIVE' else 'ARCHIVED' end as status,
    v.number, v.description, v.monthly_minor, v.yearly_minor, v.trial_days, v.sample, d.number as draft_number
  from billing_plans p
  left join billing_plan_versions d on d.plan_code = p.code and d.state = 'DRAFT'
  join lateral (
    select c.state, c.number, c.description, c.monthly_minor, c.yearly_minor, c.trial_days, c.sample from billing_plan_versions c
    where c.plan_code = p.code and c.state in ('PUBLISHED', 'DRAFT') order by c.state desc limit 1
  ) v on true);--> statement-breakpoint
CREATE VIEW "public"."operator_subscriptions" WITH (security_invoker = true) AS (
  select s.workspace_id as business_id, s.plan_code, case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end as state, s.seats, s.trial_ends_at, s.grace_ends_at,
    v.number as plan_version, s.interval, case s.interval when 'YEAR' then v.yearly_minor else v.monthly_minor end as price_minor
  from subscriptions s join billing_plan_versions v on v.id = s.plan_version_id);
--> statement-breakpoint
-- A published version is a promise to whoever bought it. This holds for every role, the owner of the table included.
CREATE FUNCTION "billing_plan_versions_keep"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE free text[] := ARRAY['state', 'monthly_price_id', 'yearly_price_id', 'prices_live'];
BEGIN
  IF OLD.state = 'DRAFT' THEN RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - free IS DISTINCT FROM to_jsonb(OLD) - free
    OR (NEW.state <> OLD.state AND NOT (OLD.state = 'PUBLISHED' AND NEW.state = 'SUPERSEDED')) THEN
    RAISE EXCEPTION 'A published plan version cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "billing_plan_versions_keep" BEFORE UPDATE OR DELETE ON "billing_plan_versions" FOR EACH ROW EXECUTE FUNCTION "billing_plan_versions_keep"();
--> statement-breakpoint
-- The CRM reads what is sold and never writes it.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "billing_plan_versions" FROM folio_app;
--> statement-breakpoint
REVOKE ALL ON "operator_businesses", "operator_plans", "operator_subscriptions" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ON "operator_businesses", "operator_plans", "operator_subscriptions" TO folio_operator;
--> statement-breakpoint
-- Plans belong to no workspace, so the console's role writes them itself. It can fill in the payment provider's IDs, not read them.
GRANT SELECT ("is_default", "active", "version", "updated_at"), INSERT, UPDATE ("name", "active", "version", "updated_at"), DELETE ON "billing_plans" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("id", "plan_code", "number", "state", "name", "description", "note", "monthly_minor", "yearly_minor", "trial_days", "modules", "entitlements", "sample", "created_at", "updated_at", "published_at", "published_by"),
  INSERT,
  UPDATE ("state", "name", "description", "note", "monthly_minor", "yearly_minor", "trial_days", "modules", "entitlements", "monthly_price_id", "yearly_price_id", "prices_live", "updated_at", "published_at", "published_by"),
  DELETE ON "billing_plan_versions" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("plan_version_id", "interval") ON "subscriptions" TO folio_operator;
