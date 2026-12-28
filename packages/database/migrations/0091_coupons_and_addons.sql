CREATE TABLE "billing_addons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"entitlement" text NOT NULL,
	"amount" bigint NOT NULL,
	"monthly_minor" integer,
	"yearly_minor" integer,
	"monthly_price_id" text,
	"yearly_price_id" text,
	CONSTRAINT "billing_addons_name" CHECK (char_length("billing_addons"."name") between 1 and 60 and "billing_addons"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "billing_addons_entitlement" CHECK ("billing_addons"."entitlement" in ('seats', 'storage_bytes', 'campaign_emails_month', 'whatsapp_conversations_month', 'ai_credits_month', 'sites', 'automation_rules', 'automation_runs_hour', 'api_keys')),
	CONSTRAINT "billing_addons_amount" CHECK ("billing_addons"."amount" >= 1),
	CONSTRAINT "billing_addons_prices" CHECK ("billing_addons"."monthly_minor" >= 1 and "billing_addons"."yearly_minor" >= 1),
	CONSTRAINT "billing_addons_provider_prices" CHECK ("billing_addons"."monthly_price_id" ~ '^[A-Za-z0-9_]{1,100}$' and "billing_addons"."yearly_price_id" ~ '^[A-Za-z0-9_]{1,100}$')
);
--> statement-breakpoint
CREATE TABLE "billing_coupon_plans" (
	"coupon_id" uuid NOT NULL,
	"plan_code" text NOT NULL,
	CONSTRAINT "billing_coupon_plans_coupon_id_plan_code_pk" PRIMARY KEY("coupon_id","plan_code")
);
--> statement-breakpoint
CREATE TABLE "billing_coupons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"percent" integer,
	"amount_minor" integer,
	"currency" text,
	"duration" text NOT NULL,
	"months" integer,
	"valid_from" date NOT NULL,
	"valid_until" date NOT NULL,
	"max_uses" integer,
	"enabled" boolean DEFAULT true NOT NULL,
	"erased_uses" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "billing_coupons_code" CHECK ("billing_coupons"."code" ~ '^[A-Z0-9]{4,20}$'),
	CONSTRAINT "billing_coupons_name" CHECK (char_length("billing_coupons"."name") between 1 and 60 and "billing_coupons"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "billing_coupons_discount" CHECK (case "billing_coupons"."kind" when 'PERCENT' then "billing_coupons"."percent" is not null and "billing_coupons"."percent" between 1 and 100 and "billing_coupons"."amount_minor" is null and "billing_coupons"."currency" is null
        when 'AMOUNT' then "billing_coupons"."percent" is null and "billing_coupons"."amount_minor" is not null and "billing_coupons"."amount_minor" >= 1 and "billing_coupons"."currency" is not null and "billing_coupons"."currency" ~ '^[A-Z]{3}$' else false end),
	CONSTRAINT "billing_coupons_duration" CHECK (case "billing_coupons"."duration" when 'MONTHS' then "billing_coupons"."months" is not null and "billing_coupons"."months" between 1 and 36 when 'ONCE' then "billing_coupons"."months" is null when 'FOREVER' then "billing_coupons"."months" is null else false end),
	CONSTRAINT "billing_coupons_validity" CHECK ("billing_coupons"."valid_until" >= "billing_coupons"."valid_from"),
	CONSTRAINT "billing_coupons_uses" CHECK ("billing_coupons"."max_uses" >= 1 and "billing_coupons"."erased_uses" >= 0),
	CONSTRAINT "billing_coupons_version" CHECK ("billing_coupons"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "billing_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coupon_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"plan_code" text NOT NULL,
	"state" text NOT NULL,
	"reserved_until" timestamp with time zone,
	"redeemed_at" timestamp with time zone,
	CONSTRAINT "billing_redemptions_state" CHECK (case "billing_redemptions"."state" when 'RESERVED' then "billing_redemptions"."reserved_until" is not null and "billing_redemptions"."redeemed_at" is null when 'REDEEMED' then "billing_redemptions"."redeemed_at" is not null else false end)
);
--> statement-breakpoint
CREATE TABLE "subscription_addons" (
	"workspace_id" uuid NOT NULL,
	"addon_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "subscription_addons_workspace_id_addon_id_pk" PRIMARY KEY("workspace_id","addon_id"),
	CONSTRAINT "subscription_addons_quantity" CHECK ("subscription_addons"."quantity" >= 1)
);
--> statement-breakpoint
DROP VIEW "public"."operator_subscriptions";--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "coupon_id" uuid;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "discount_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_addons" ADD CONSTRAINT "billing_addons_plan_version_id_billing_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."billing_plan_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_coupon_plans" ADD CONSTRAINT "billing_coupon_plans_coupon_id_billing_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."billing_coupons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_coupon_plans" ADD CONSTRAINT "billing_coupon_plans_plan_code_billing_plans_code_fk" FOREIGN KEY ("plan_code") REFERENCES "public"."billing_plans"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_redemptions" ADD CONSTRAINT "billing_redemptions_coupon_id_billing_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."billing_coupons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_redemptions" ADD CONSTRAINT "billing_redemptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_redemptions" ADD CONSTRAINT "billing_redemptions_plan_code_billing_plans_code_fk" FOREIGN KEY ("plan_code") REFERENCES "public"."billing_plans"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_addons" ADD CONSTRAINT "subscription_addons_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_addons" ADD CONSTRAINT "subscription_addons_addon_id_billing_addons_id_fk" FOREIGN KEY ("addon_id") REFERENCES "public"."billing_addons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_addons_position_key" ON "billing_addons" USING btree ("plan_version_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_addons_name_key" ON "billing_addons" USING btree ("plan_version_id",lower("name"));--> statement-breakpoint
CREATE INDEX "billing_addons_monthly_price" ON "billing_addons" USING btree ("monthly_price_id");--> statement-breakpoint
CREATE INDEX "billing_addons_yearly_price" ON "billing_addons" USING btree ("yearly_price_id");--> statement-breakpoint
CREATE INDEX "billing_coupon_plans_plan" ON "billing_coupon_plans" USING btree ("plan_code");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_coupons_code_key" ON "billing_coupons" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_redemptions_once" ON "billing_redemptions" USING btree ("coupon_id","workspace_id");--> statement-breakpoint
CREATE INDEX "billing_redemptions_workspace" ON "billing_redemptions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "billing_redemptions_reserved" ON "billing_redemptions" USING btree ("reserved_until") WHERE "billing_redemptions"."state" = 'RESERVED';--> statement-breakpoint
CREATE INDEX "subscription_addons_addon" ON "subscription_addons" USING btree ("addon_id");--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_coupon_id_billing_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."billing_coupons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscriptions_coupon" ON "subscriptions" USING btree ("coupon_id");--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_discount" CHECK ("subscriptions"."discount_ends_at" is null or "subscriptions"."coupon_id" is not null);--> statement-breakpoint
CREATE VIEW "public"."operator_business_addons" WITH (security_invoker = true) AS (
  select h.workspace_id as business_id, a.id, a.name, a.entitlement, a.amount, h.quantity, coalesce(case s.interval when 'YEAR' then a.yearly_minor else a.monthly_minor end, 0) as price_minor
  from subscription_addons h join billing_addons a on a.id = h.addon_id join subscriptions s on s.workspace_id = h.workspace_id);--> statement-breakpoint
CREATE VIEW "public"."operator_coupon_redemptions" WITH (security_invoker = true) AS (
  select r.coupon_id, r.workspace_id as business_id, w.name, p.name as plan_name, r.redeemed_at,
    coalesce(s.coupon_id = r.coupon_id and s.state <> 'LOCKED' and (s.discount_ends_at is null or s.discount_ends_at > statement_timestamp()), false) as running,
    case when s.coupon_id = r.coupon_id then s.discount_ends_at end as ends_at
  from billing_redemptions r join workspaces w on w.id = r.workspace_id join billing_plans p on p.code = r.plan_code left join subscriptions s on s.workspace_id = r.workspace_id
  where r.state = 'REDEEMED');--> statement-breakpoint
CREATE VIEW "public"."operator_coupons" WITH (security_invoker = true) AS (
  select c.id, c.code, c.name, c.kind, c.percent, c.amount_minor, c.currency, c.duration, c.months, c.valid_from, c.valid_until, c.max_uses, c.enabled, c.created_at, c.created_by, c.updated_at, c.version,
    c.erased_uses + r.redeemed as used, r.reserved as pending,
    case when not c.enabled then 'DISABLED' when c.valid_until < (statement_timestamp() at time zone 'UTC')::date then 'EXPIRED' when c.erased_uses + r.redeemed + r.reserved >= c.max_uses then 'EXHAUSTED'
      when c.valid_from > (statement_timestamp() at time zone 'UTC')::date then 'SCHEDULED' else 'ACTIVE' end as status,
    array(select p.plan_code from billing_coupon_plans p where p.coupon_id = c.id order by p.plan_code) as plan_codes
  from billing_coupons c
  cross join lateral (
    select count(*) filter (where u.state = 'REDEEMED')::int as redeemed, count(*) filter (where u.state = 'RESERVED')::int as reserved from billing_redemptions u where u.coupon_id = c.id
  ) r);--> statement-breakpoint
CREATE VIEW "public"."operator_subscriptions" WITH (security_invoker = true) AS (
  select s.workspace_id as business_id, s.plan_code, case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end as state, s.seats, s.trial_ends_at, s.grace_ends_at,
    v.number as plan_version, s.interval, case s.interval when 'YEAR' then v.yearly_minor else v.monthly_minor end as price_minor, c.id as coupon_id,
    greatest(0, round((coalesce(case s.interval when 'YEAR' then v.yearly_minor else v.monthly_minor end, 0)::numeric * s.seats + x.minor) * case when c.duration <> 'ONCE' and c.kind = 'PERCENT' then 100 - c.percent else 100 end / 100)
      - case when c.duration <> 'ONCE' and c.kind = 'AMOUNT' then c.amount_minor else 0 end)::double precision as recurring_minor
  from subscriptions s join billing_plan_versions v on v.id = s.plan_version_id
  left join billing_coupons c on c.id = s.coupon_id and (s.discount_ends_at is null or s.discount_ends_at > statement_timestamp())
  cross join lateral (
    select coalesce(sum(h.quantity * coalesce(case s.interval when 'YEAR' then a.yearly_minor else a.monthly_minor end, 0)::numeric), 0) as minor
    from subscription_addons h join billing_addons a on a.id = h.addon_id where h.workspace_id = s.workspace_id
  ) x);
--> statement-breakpoint
-- The add-ons of a published version are part of the same promise. Only the provider's IDs of their prices are filled in later.
CREATE FUNCTION "billing_addons_keep"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['monthly_price_id', 'yearly_price_id'];
  found text;
BEGIN
  -- Without its version, the add-on goes with a draft that was deleted.
  SELECT v.state INTO found FROM billing_plan_versions v WHERE v.id = CASE TG_OP WHEN 'INSERT' THEN NEW.plan_version_id ELSE OLD.plan_version_id END;
  IF found <> 'DRAFT' AND (TG_OP <> 'UPDATE' OR to_jsonb(NEW) - free IS DISTINCT FROM to_jsonb(OLD) - free) THEN
    RAISE EXCEPTION 'The add-ons of a published plan version cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER "billing_addons_keep" BEFORE INSERT OR UPDATE OR DELETE ON "billing_addons" FOR EACH ROW EXECUTE FUNCTION "billing_addons_keep"();
--> statement-breakpoint
-- An erased business gives its use of a coupon back to nobody. The erasure role may delete rows and change none.
CREATE FUNCTION "billing_redemptions_erased"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE billing_coupons SET erased_uses = erased_uses + 1 WHERE id = OLD.coupon_id;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "billing_redemptions_erased"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "billing_redemptions_erased" AFTER DELETE ON "billing_redemptions" FOR EACH ROW WHEN (OLD.state = 'REDEEMED') EXECUTE FUNCTION "billing_redemptions_erased"();
--> statement-breakpoint
-- How many uses of a coupon are taken over all businesses. A checkout runs in one workspace and sees only its own row, so
-- it gets the number and nothing about the others.
CREATE FUNCTION "billing_coupon_uses"(coupon uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.erased_uses + (SELECT count(*)::int FROM billing_redemptions r WHERE r.coupon_id = c.id) FROM billing_coupons c WHERE c.id = coupon
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "billing_coupon_uses"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "billing_coupon_uses"(uuid) TO folio_app, folio_operator;
--> statement-breakpoint
-- The CRM reads what is sold and never writes it.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "billing_addons", "billing_coupons", "billing_coupon_plans" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "subscription_addons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_redemptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "subscription_addons_tenant" ON "subscription_addons" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "billing_redemptions_tenant" ON "billing_redemptions" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The billing job finds the reservations whose checkout ran out; it settles each one in its own workspace's context.
CREATE POLICY "billing_redemptions_billing_job" ON "billing_redemptions" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
--> statement-breakpoint
REVOKE TRUNCATE ON "subscription_addons", "billing_redemptions" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "subscription_addons_erasure" ON "subscription_addons" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
CREATE POLICY "billing_redemptions_erasure" ON "billing_redemptions" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "subscription_addons", "billing_redemptions" TO folio_erasure;
--> statement-breakpoint
CREATE POLICY "subscription_addons_operator_read" ON "subscription_addons" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
CREATE POLICY "billing_redemptions_operator_read" ON "billing_redemptions" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
REVOKE ALL ON "operator_coupons", "operator_coupon_redemptions", "operator_business_addons", "operator_subscriptions" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ON "operator_coupons", "operator_coupon_redemptions", "operator_business_addons", "operator_subscriptions", "subscription_addons", "billing_redemptions" TO folio_operator;
--> statement-breakpoint
-- As with plans, the console's role can fill in the payment provider's IDs and not read them.
GRANT SELECT ("id", "plan_version_id", "position", "name", "entitlement", "amount", "monthly_minor", "yearly_minor"), INSERT, UPDATE ("monthly_price_id", "yearly_price_id"), DELETE ON "billing_addons" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("code", "name", "kind", "percent", "amount_minor", "currency", "duration", "months", "valid_from", "valid_until", "max_uses", "enabled", "updated_at", "version") ON "billing_coupons" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "billing_coupon_plans" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("coupon_id", "discount_ends_at") ON "subscriptions" TO folio_operator;
