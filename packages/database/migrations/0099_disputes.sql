CREATE TABLE "billing_disputes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"provider_dispute_id" text NOT NULL,
	"state" text NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reason" text,
	"respond_by" timestamp with time zone,
	"opened_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_disputes_provider" CHECK ("billing_disputes"."provider_dispute_id" ~ '^[A-Za-z0-9_]{1,100}$'),
	CONSTRAINT "billing_disputes_state" CHECK ("billing_disputes"."state" in ('INQUIRY', 'OPEN', 'WON', 'LOST', 'CLOSED')),
	CONSTRAINT "billing_disputes_amount" CHECK ("billing_disputes"."amount_minor" >= 0 and "billing_disputes"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "billing_disputes_reason" CHECK (char_length("billing_disputes"."reason") <= 100)
);
--> statement-breakpoint
DROP VIEW "public"."operator_payments";--> statement-breakpoint
DROP VIEW "public"."operator_revenue_days";--> statement-breakpoint
ALTER TABLE "billing_erased_revenue" ADD COLUMN "disputed_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_disputes" ADD CONSTRAINT "billing_disputes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_disputes" ADD CONSTRAINT "billing_disputes_payment" FOREIGN KEY ("workspace_id","payment_id") REFERENCES "public"."billing_payments"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_disputes_provider_key" ON "billing_disputes" USING btree ("provider_dispute_id");--> statement-breakpoint
CREATE INDEX "billing_disputes_of_payment" ON "billing_disputes" USING btree ("workspace_id","payment_id");--> statement-breakpoint
CREATE VIEW "public"."operator_disputes" WITH (security_invoker = true) AS (
  select d.id, d.payment_id, p.invoice_id, d.state, d.currency, d.amount_minor::double precision as amount_minor, d.reason, d.respond_by, d.opened_at
  from billing_disputes d join billing_payments p on p.id = d.payment_id);--> statement-breakpoint
CREATE VIEW "public"."operator_payments" WITH (security_invoker = true) AS (
  select p.id, p.workspace_id as business_id, w.name as business_name, p.invoice_id, i.number as invoice_number,
    case when d.open then 'DISPUTED' when d.lost then 'DISPUTE_LOST' when p.status <> 'SUCCEEDED' or r.returned = 0 then p.status when r.returned >= p.amount_minor then 'REFUNDED' else 'PARTIALLY_REFUNDED' end as status,
    p.currency, p.amount_minor::double precision as amount_minor, r.taken::double precision as refunded_minor, r.open as refund_open, p.method, p.card_brand, p.card_last4, p.failure_code, p.occurred_at
  from billing_payments p join workspaces w on w.id = p.workspace_id left join billing_invoices i on i.id = p.invoice_id
  cross join lateral (
    select coalesce(sum(x.amount_minor) filter (where x.state in ('SENDING', 'PENDING', 'SUCCEEDED')), 0) as taken, coalesce(sum(x.amount_minor) filter (where x.state in ('PENDING', 'SUCCEEDED')), 0) as returned,
      coalesce(bool_or(x.state = 'SENDING'), false) as open
    from billing_refunds x where x.workspace_id = p.workspace_id and x.payment_id = p.id
  ) r
  cross join lateral (
    select coalesce(bool_or(y.state = 'OPEN'), false) as open, coalesce(bool_or(y.state = 'LOST'), false) as lost from billing_disputes y where y.workspace_id = p.workspace_id and y.payment_id = p.id
  ) d);--> statement-breakpoint
CREATE VIEW "public"."operator_revenue_days" WITH (security_invoker = true) AS (
  select (p.occurred_at at time zone 'UTC')::date as day, p.currency, coalesce(sum(p.amount_minor) filter (where p.status = 'SUCCEEDED'), 0)::double precision as collected_minor, 0::double precision as refunded_minor,
    count(*) filter (where p.status = 'FAILED')::int as failed, coalesce(sum(p.amount_minor) filter (where p.status = 'FAILED'), 0)::double precision as failed_minor, 0::double precision as disputed_minor
  from billing_payments p group by 1, 2
  union all select (r.occurred_at at time zone 'UTC')::date, p.currency, 0, sum(r.amount_minor)::double precision, 0, 0, 0 from billing_refunds r join billing_payments p on p.id = r.payment_id where r.state = 'SUCCEEDED' group by 1, 2
  union all select (d.opened_at at time zone 'UTC')::date, d.currency, 0, 0, 0, 0, sum(d.amount_minor)::double precision from billing_disputes d where d.state in ('OPEN', 'LOST') group by 1, 2
  union all select e.day, e.currency, e.paid_minor::double precision, e.refunded_minor::double precision, 0, 0, e.disputed_minor::double precision from billing_erased_revenue e);--> statement-breakpoint
-- What disputes took from an erased business stays in the sums of its days.
CREATE FUNCTION "billing_disputes_erased"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO billing_erased_revenue (day, currency, disputed_minor) VALUES ((OLD.opened_at AT TIME ZONE 'UTC')::date, OLD.currency, OLD.amount_minor)
    ON CONFLICT (day, currency) DO UPDATE SET disputed_minor = billing_erased_revenue.disputed_minor + excluded.disputed_minor;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "billing_disputes_erased"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "billing_disputes_erased" AFTER DELETE ON "billing_disputes" FOR EACH ROW WHEN (OLD.state IN ('OPEN', 'LOST')) EXECUTE FUNCTION "billing_disputes_erased"();
--> statement-breakpoint
ALTER TABLE "billing_disputes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "billing_disputes_tenant" ON "billing_disputes" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A report about a dispute names only the payment; the billing job finds whose it is.
CREATE POLICY "billing_payments_billing_job" ON "billing_payments" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'billing');
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "billing_disputes" FROM folio_app;
--> statement-breakpoint
REVOKE ALL ON "operator_disputes", "operator_payments", "operator_revenue_days" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "billing_disputes_erasure" ON "billing_disputes" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "billing_disputes" TO folio_erasure;
--> statement-breakpoint
CREATE POLICY "billing_disputes_operator_read" ON "billing_disputes" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
GRANT SELECT ON "operator_disputes", "operator_payments", "operator_revenue_days" TO folio_operator;
--> statement-breakpoint
-- Everything but the payment provider's ID.
GRANT SELECT ("id", "workspace_id", "payment_id", "state", "currency", "amount_minor", "reason", "respond_by", "opened_at") ON "billing_disputes" TO folio_operator;
