CREATE TABLE "billing_erased_revenue" (
	"day" date NOT NULL,
	"currency" text NOT NULL,
	"paid_minor" bigint DEFAULT 0 NOT NULL,
	"refunded_minor" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "billing_erased_revenue_day_currency_pk" PRIMARY KEY("day","currency")
);
--> statement-breakpoint
CREATE TABLE "billing_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"provider_invoice_id" text NOT NULL,
	"number" text,
	"status" text NOT NULL,
	"currency" text NOT NULL,
	"subtotal_minor" bigint NOT NULL,
	"discount_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"due_minor" bigint NOT NULL,
	"coupon_id" uuid,
	"coupon_minor" bigint DEFAULT 0 NOT NULL,
	"lines" jsonb NOT NULL,
	"more_lines" boolean DEFAULT false NOT NULL,
	"attempts" integer NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"issued_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"retry_id" uuid,
	"retry_asked_at" timestamp with time zone,
	CONSTRAINT "billing_invoices_of_workspace" UNIQUE("workspace_id","id"),
	CONSTRAINT "billing_invoices_provider" CHECK ("billing_invoices"."provider_invoice_id" ~ '^[A-Za-z0-9_]{1,100}$'),
	CONSTRAINT "billing_invoices_number" CHECK (char_length("billing_invoices"."number") between 1 and 100),
	CONSTRAINT "billing_invoices_status" CHECK ("billing_invoices"."status" in ('OPEN', 'PAID', 'VOID', 'UNCOLLECTIBLE')),
	CONSTRAINT "billing_invoices_currency" CHECK ("billing_invoices"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "billing_invoices_amounts" CHECK ("billing_invoices"."discount_minor" >= 0 and "billing_invoices"."due_minor" >= 0 and "billing_invoices"."coupon_minor" >= 0 and "billing_invoices"."attempts" >= 0),
	CONSTRAINT "billing_invoices_lines" CHECK (jsonb_typeof("billing_invoices"."lines") = 'array' and octet_length("billing_invoices"."lines"::text) <= 65536),
	CONSTRAINT "billing_invoices_retry" CHECK (("billing_invoices"."retry_id" is null) = ("billing_invoices"."retry_asked_at" is null))
);
--> statement-breakpoint
CREATE TABLE "billing_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"invoice_id" uuid,
	"provider_charge_id" text NOT NULL,
	"status" text NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"method" text,
	"card_brand" text,
	"card_last4" text,
	"failure_code" text,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_payments_of_workspace" UNIQUE("workspace_id","id"),
	CONSTRAINT "billing_payments_provider" CHECK ("billing_payments"."provider_charge_id" ~ '^[A-Za-z0-9_]{1,100}$'),
	CONSTRAINT "billing_payments_status" CHECK ("billing_payments"."status" in ('SUCCEEDED', 'PENDING', 'FAILED')),
	CONSTRAINT "billing_payments_amount" CHECK ("billing_payments"."amount_minor" >= 0 and "billing_payments"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "billing_payments_card" CHECK ("billing_payments"."card_last4" ~ '^[0-9]{4}$' and char_length("billing_payments"."card_brand") <= 40 and char_length("billing_payments"."method") <= 40),
	CONSTRAINT "billing_payments_failure" CHECK (char_length("billing_payments"."failure_code") <= 100)
);
--> statement-breakpoint
CREATE TABLE "billing_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"provider_refund_id" text,
	"state" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reason" text,
	"requested_by" uuid,
	"failure_code" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_refunds_provider" CHECK ("billing_refunds"."provider_refund_id" ~ '^[A-Za-z0-9_]{1,100}$'),
	CONSTRAINT "billing_refunds_state" CHECK ("billing_refunds"."state" in ('SENDING', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELED')),
	CONSTRAINT "billing_refunds_known" CHECK ("billing_refunds"."provider_refund_id" is not null or "billing_refunds"."state" in ('SENDING', 'FAILED')),
	CONSTRAINT "billing_refunds_amount" CHECK ("billing_refunds"."amount_minor" >= 1),
	CONSTRAINT "billing_refunds_asked" CHECK (("billing_refunds"."requested_by" is null) = ("billing_refunds"."reason" is null) and char_length("billing_refunds"."reason") between 10 and 300),
	CONSTRAINT "billing_refunds_failure" CHECK (char_length("billing_refunds"."failure_code") <= 100)
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "money_due_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "money_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_coupon_id_billing_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."billing_coupons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_invoice" FOREIGN KEY ("workspace_id","invoice_id") REFERENCES "public"."billing_invoices"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_refunds" ADD CONSTRAINT "billing_refunds_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_refunds" ADD CONSTRAINT "billing_refunds_payment" FOREIGN KEY ("workspace_id","payment_id") REFERENCES "public"."billing_payments"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_provider_key" ON "billing_invoices" USING btree ("provider_invoice_id");--> statement-breakpoint
CREATE INDEX "billing_invoices_issued" ON "billing_invoices" USING btree ("issued_at","id");--> statement-breakpoint
CREATE INDEX "billing_invoices_coupon" ON "billing_invoices" USING btree ("coupon_id");--> statement-breakpoint
CREATE INDEX "billing_invoices_open" ON "billing_invoices" USING btree ("workspace_id") WHERE "billing_invoices"."status" = 'OPEN';--> statement-breakpoint
CREATE INDEX "billing_invoices_retry" ON "billing_invoices" USING btree ("workspace_id") WHERE "billing_invoices"."retry_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_payments_provider_key" ON "billing_payments" USING btree ("provider_charge_id");--> statement-breakpoint
CREATE INDEX "billing_payments_invoice_time" ON "billing_payments" USING btree ("workspace_id","invoice_id","occurred_at");--> statement-breakpoint
CREATE INDEX "billing_payments_time" ON "billing_payments" USING btree ("occurred_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_refunds_provider_key" ON "billing_refunds" USING btree ("provider_refund_id");--> statement-breakpoint
CREATE INDEX "billing_refunds_of_payment" ON "billing_refunds" USING btree ("workspace_id","payment_id");--> statement-breakpoint
CREATE INDEX "billing_refunds_time" ON "billing_refunds" USING btree ("occurred_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_refunds_one_sending" ON "billing_refunds" USING btree ("payment_id") WHERE "billing_refunds"."state" = 'SENDING';--> statement-breakpoint
CREATE VIEW "public"."operator_invoices" WITH (security_invoker = true) AS (
  select i.id, i.workspace_id as business_id, w.name as business_name, i.number, i.status, i.currency, i.subtotal_minor::double precision as subtotal_minor, i.discount_minor::double precision as discount_minor,
    i.total_minor::double precision as total_minor, i.due_minor::double precision as due_minor, i.coupon_id, c.code as coupon_code, i.coupon_minor::double precision as coupon_minor, i.lines, i.more_lines,
    greatest(i.attempts, f.failures) as attempts, i.next_attempt_at, i.issued_at, i.due_at, i.paid_at, i.retry_asked_at, f.failed_at, f.failure_code
  from billing_invoices i join workspaces w on w.id = i.workspace_id left join billing_coupons c on c.id = i.coupon_id
  cross join lateral (
    select count(*)::int as failures, max(p.occurred_at) as failed_at, (array_agg(p.failure_code order by p.occurred_at desc, p.id))[1] as failure_code
    from billing_payments p where p.workspace_id = i.workspace_id and p.invoice_id = i.id and p.status = 'FAILED'
  ) f);--> statement-breakpoint
CREATE VIEW "public"."operator_payments" WITH (security_invoker = true) AS (
  select p.id, p.workspace_id as business_id, w.name as business_name, p.invoice_id, i.number as invoice_number,
    case when p.status <> 'SUCCEEDED' or r.returned = 0 then p.status when r.returned >= p.amount_minor then 'REFUNDED' else 'PARTIALLY_REFUNDED' end as status,
    p.currency, p.amount_minor::double precision as amount_minor, r.taken::double precision as refunded_minor, r.open as refund_open, p.method, p.card_brand, p.card_last4, p.failure_code, p.occurred_at
  from billing_payments p join workspaces w on w.id = p.workspace_id left join billing_invoices i on i.id = p.invoice_id
  cross join lateral (
    select coalesce(sum(x.amount_minor) filter (where x.state in ('SENDING', 'PENDING', 'SUCCEEDED')), 0) as taken, coalesce(sum(x.amount_minor) filter (where x.state in ('PENDING', 'SUCCEEDED')), 0) as returned,
      coalesce(bool_or(x.state = 'SENDING'), false) as open
    from billing_refunds x where x.workspace_id = p.workspace_id and x.payment_id = p.id
  ) r);--> statement-breakpoint
CREATE VIEW "public"."operator_refunds" WITH (security_invoker = true) AS (
  select r.id, r.workspace_id as business_id, w.name as business_name, r.payment_id, p.invoice_id, i.number as invoice_number, case r.state when 'SENDING' then 'UNKNOWN' else r.state end as state,
    p.currency, r.amount_minor::double precision as amount_minor, r.reason, o.name as requested_by, r.failure_code, r.occurred_at
  from billing_refunds r join billing_payments p on p.id = r.payment_id join workspaces w on w.id = r.workspace_id left join billing_invoices i on i.id = p.invoice_id left join operators o on o.id = r.requested_by);--> statement-breakpoint
CREATE VIEW "public"."operator_revenue_days" WITH (security_invoker = true) AS (
  select (p.occurred_at at time zone 'UTC')::date as day, p.currency, coalesce(sum(p.amount_minor) filter (where p.status = 'SUCCEEDED'), 0)::double precision as collected_minor, 0::double precision as refunded_minor,
    count(*) filter (where p.status = 'FAILED')::int as failed, coalesce(sum(p.amount_minor) filter (where p.status = 'FAILED'), 0)::double precision as failed_minor
  from billing_payments p group by 1, 2
  union all select (r.occurred_at at time zone 'UTC')::date, p.currency, 0, sum(r.amount_minor)::double precision, 0, 0 from billing_refunds r join billing_payments p on p.id = r.payment_id where r.state = 'SUCCEEDED' group by 1, 2
  union all select e.day, e.currency, e.paid_minor::double precision, e.refunded_minor::double precision, 0, 0 from billing_erased_revenue e);--> statement-breakpoint
-- What an erased business paid and got back stays in the sums of its days. The erasure role may delete rows and add none.
CREATE FUNCTION "billing_payments_erased"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO billing_erased_revenue (day, currency, paid_minor) VALUES ((OLD.occurred_at AT TIME ZONE 'UTC')::date, OLD.currency, OLD.amount_minor)
    ON CONFLICT (day, currency) DO UPDATE SET paid_minor = billing_erased_revenue.paid_minor + excluded.paid_minor;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION "billing_refunds_erased"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO billing_erased_revenue (day, currency, refunded_minor)
    SELECT (OLD.occurred_at AT TIME ZONE 'UTC')::date, p.currency, OLD.amount_minor FROM billing_payments p WHERE p.id = OLD.payment_id
    ON CONFLICT (day, currency) DO UPDATE SET refunded_minor = billing_erased_revenue.refunded_minor + excluded.refunded_minor;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "billing_payments_erased"(), "billing_refunds_erased"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "billing_payments_erased" AFTER DELETE ON "billing_payments" FOR EACH ROW WHEN (OLD.status = 'SUCCEEDED') EXECUTE FUNCTION "billing_payments_erased"();
--> statement-breakpoint
CREATE TRIGGER "billing_refunds_erased" AFTER DELETE ON "billing_refunds" FOR EACH ROW WHEN (OLD.state = 'SUCCEEDED') EXECUTE FUNCTION "billing_refunds_erased"();
--> statement-breakpoint
ALTER TABLE "billing_invoices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_refunds" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "billing_invoices_tenant" ON "billing_invoices" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "billing_payments_tenant" ON "billing_payments" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "billing_refunds_tenant" ON "billing_refunds" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The billing job finds the requests whose result is still unknown; it settles each one in its own workspace's context.
CREATE POLICY "billing_invoices_billing_job" ON "billing_invoices" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
--> statement-breakpoint
CREATE POLICY "billing_refunds_billing_job" ON "billing_refunds" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
--> statement-breakpoint
-- The application never takes a copy away: only an erasure does.
REVOKE DELETE, TRUNCATE ON "billing_invoices", "billing_payments", "billing_refunds" FROM folio_app;
--> statement-breakpoint
REVOKE ALL ON "billing_erased_revenue", "operator_invoices", "operator_payments", "operator_refunds", "operator_revenue_days" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "billing_invoices_erasure" ON "billing_invoices" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
CREATE POLICY "billing_payments_erasure" ON "billing_payments" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
CREATE POLICY "billing_refunds_erasure" ON "billing_refunds" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "billing_invoices", "billing_payments", "billing_refunds" TO folio_erasure;
--> statement-breakpoint
CREATE POLICY "billing_invoices_operator_read" ON "billing_invoices" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
CREATE POLICY "billing_payments_operator_read" ON "billing_payments" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
CREATE POLICY "billing_refunds_operator_read" ON "billing_refunds" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
GRANT SELECT ON "operator_invoices", "operator_payments", "operator_refunds", "operator_revenue_days", "billing_erased_revenue" TO folio_operator;
--> statement-breakpoint
-- Everything but the payment provider's IDs.
GRANT SELECT ("id", "workspace_id", "number", "status", "currency", "subtotal_minor", "discount_minor", "total_minor", "due_minor", "coupon_id", "coupon_minor", "lines", "more_lines", "attempts", "next_attempt_at", "issued_at", "due_at", "paid_at", "retry_asked_at") ON "billing_invoices" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("id", "workspace_id", "invoice_id", "status", "currency", "amount_minor", "method", "card_brand", "card_last4", "failure_code", "occurred_at") ON "billing_payments" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("id", "workspace_id", "payment_id", "state", "amount_minor", "reason", "requested_by", "failure_code", "occurred_at") ON "billing_refunds" TO folio_operator;
