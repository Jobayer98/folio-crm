CREATE TABLE "quote_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"product_id" uuid,
	"sku" text,
	"name" text NOT NULL,
	"description" text,
	"unit" text,
	"quantity" numeric(12, 3) NOT NULL,
	"unit_price" numeric(15, 2) NOT NULL,
	"discount_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(15, 2) NOT NULL,
	CONSTRAINT "quote_lines_position" UNIQUE("workspace_id","quote_id","position"),
	CONSTRAINT "quote_lines_position_bounds" CHECK ("quote_lines"."position" between 1 and 200),
	CONSTRAINT "quote_lines_product" CHECK (("quote_lines"."product_id" is null) = ("quote_lines"."sku" is null)),
	CONSTRAINT "quote_lines_name_bounds" CHECK (char_length("quote_lines"."name") between 1 and 200 and "quote_lines"."name" !~ '^[[:space:]]|[[:space:]]$' and "quote_lines"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "quote_lines_unit_bounds" CHECK (char_length("quote_lines"."unit") between 1 and 20 and "quote_lines"."unit" !~ '^[[:space:]]|[[:space:]]$' and "quote_lines"."unit" !~ '[[:cntrl:]]'),
	CONSTRAINT "quote_lines_description_bounds" CHECK (char_length("quote_lines"."description") between 1 and 2000 and replace("quote_lines"."description", chr(10), '') !~ '[[:cntrl:]]'),
	CONSTRAINT "quote_lines_quantity" CHECK ("quote_lines"."quantity" > 0 and "quote_lines"."quantity" < 1000000000),
	CONSTRAINT "quote_lines_price" CHECK ("quote_lines"."unit_price" >= 0 and "quote_lines"."unit_price" < 10000000000000),
	CONSTRAINT "quote_lines_discount" CHECK ("quote_lines"."discount_percent" between 0 and 100),
	CONSTRAINT "quote_lines_total" CHECK ("quote_lines"."line_total" >= 0 and "quote_lines"."line_total" < 10000000000000)
);
--> statement-breakpoint
CREATE TABLE "quote_number_sequences" (
	"workspace_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL,
	"prefix" text NOT NULL,
	CONSTRAINT "quote_number_sequences_workspace_id_year_pk" PRIMARY KEY("workspace_id","year"),
	CONSTRAINT "quote_number_sequences_next" CHECK ("quote_number_sequences"."next_value" >= 1),
	CONSTRAINT "quote_number_sequences_prefix" CHECK ("quote_number_sequences"."prefix" ~ '^[A-Za-z0-9./_-]{1,10}$')
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"contact_id" uuid,
	"number" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"valid_until" date NOT NULL,
	"subtotal" numeric(15, 2) DEFAULT '0' NOT NULL,
	"note" text,
	"sent_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by_membership_id" uuid,
	"decision_note" text,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "quotes_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "quotes_number_version" UNIQUE("workspace_id","number","version"),
	CONSTRAINT "quotes_status" CHECK ("quotes"."status" in ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED')),
	CONSTRAINT "quotes_versions" CHECK ("quotes"."version" >= 1 and "quotes"."row_version" >= 1),
	CONSTRAINT "quotes_subtotal" CHECK ("quotes"."subtotal" >= 0 and "quotes"."subtotal" < 10000000000000),
	CONSTRAINT "quotes_note_bounds" CHECK (char_length("quotes"."note") between 1 and 500 and replace("quotes"."note", chr(10), '') !~ '[[:cntrl:]]'),
	CONSTRAINT "quotes_decision_note_bounds" CHECK (char_length("quotes"."decision_note") between 1 and 500 and replace("quotes"."decision_note", chr(10), '') !~ '[[:cntrl:]]'),
	CONSTRAINT "quotes_sent" CHECK (("quotes"."status" = 'DRAFT') = ("quotes"."sent_at" is null)),
	CONSTRAINT "quotes_decided" CHECK (("quotes"."status" in ('ACCEPTED', 'DECLINED', 'EXPIRED')) = ("quotes"."decided_at" is not null) and ("quotes"."status" in ('ACCEPTED', 'DECLINED')) = ("quotes"."decided_by_membership_id" is not null)),
	CONSTRAINT "quotes_decision_note" CHECK ("quotes"."decision_note" is null or "quotes"."status" in ('ACCEPTED', 'DECLINED'))
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind";--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_quote_fk" FOREIGN KEY ("workspace_id","quote_id") REFERENCES "public"."quotes"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_product_fk" FOREIGN KEY ("workspace_id","product_id") REFERENCES "public"."products"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_number_sequences" ADD CONSTRAINT "quote_number_sequences_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deals"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_decider_fk" FOREIGN KEY ("workspace_id","decided_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_creator_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_lines_product" ON "quote_lines" USING btree ("workspace_id","product_id") WHERE "quote_lines"."product_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_one_draft" ON "quotes" USING btree ("workspace_id","number") WHERE "quotes"."status" = 'DRAFT';--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_one_sent" ON "quotes" USING btree ("workspace_id","number") WHERE "quotes"."status" = 'SENT';--> statement-breakpoint
CREATE INDEX "quotes_deal" ON "quotes" USING btree ("workspace_id","deal_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "quotes_contact" ON "quotes" USING btree ("workspace_id","contact_id") WHERE "quotes"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "quotes_expiry" ON "quotes" USING btree ("valid_until","workspace_id") WHERE "quotes"."status" = 'SENT';--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind" CHECK ("notifications"."kind" in ('LEAD_ASSIGNED', 'DEAL_ASSIGNED', 'TASK_ASSIGNED', 'IMPORT_FINISHED', 'EXPORT_READY', 'INTEGRATION_ATTENTION', 'CONVERSATION_ASSIGNED', 'CONVERSATION_REPLY', 'AUTOMATION_NOTICE', 'AUTOMATION_PAUSED', 'QUOTE_STATUS_CHANGED'));
--> statement-breakpoint
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "quote_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "quote_number_sequences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "quotes_tenant" ON "quotes" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "quote_lines_tenant" ON "quote_lines" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "quote_number_sequences_tenant" ON "quote_number_sequences" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Finds the workspaces with quotes whose last day has passed where the day begins first (UTC+14). Each workspace then
-- decides in its own context and time zone.
CREATE POLICY "quotes_expiry_read" ON "quotes" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'quote-expiry' AND "status" = 'SENT'
    AND "valid_until" < ((statement_timestamp() AT TIME ZONE 'UTC') + interval '14 hours')::date);
--> statement-breakpoint
-- Quotes and their numbers are kept; only a workspace's erasure removes them. Lines of a draft are replaced.
REVOKE DELETE, TRUNCATE ON "quotes" FROM folio_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "quote_number_sequences" FROM folio_app;
--> statement-breakpoint
REVOKE TRUNCATE ON "quote_lines" FROM folio_app;
--> statement-breakpoint
-- BR-SOP-004: what a sent version says never changes, for any role. The contact may still move to the survivor of a merge.
CREATE FUNCTION "quotes_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."workspace_id", NEW."deal_id", NEW."number", NEW."version", NEW."created_by_membership_id", NEW."created_at")
    IS DISTINCT FROM ROW(OLD."workspace_id", OLD."deal_id", OLD."number", OLD."version", OLD."created_by_membership_id", OLD."created_at") THEN
    RAISE EXCEPTION 'A quote keeps its deal, number and version.' USING ERRCODE = '23514', CONSTRAINT = 'quotes_identity';
  END IF;
  IF OLD."status" <> 'DRAFT' AND ROW(NEW."valid_until", NEW."subtotal", NEW."note", NEW."sent_at")
    IS DISTINCT FROM ROW(OLD."valid_until", OLD."subtotal", OLD."note", OLD."sent_at") THEN
    RAISE EXCEPTION 'A sent quote never changes.' USING ERRCODE = '23514', CONSTRAINT = 'quotes_immutable';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" = 'DRAFT' AND NEW."status" = 'SENT')
    OR (OLD."status" = 'SENT' AND NEW."status" IN ('ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED'))) THEN
    RAISE EXCEPTION 'A quote does not go from % to %.', OLD."status", NEW."status" USING ERRCODE = '23514', CONSTRAINT = 'quotes_transition';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "quotes_guard" BEFORE UPDATE ON "quotes" FOR EACH ROW EXECUTE FUNCTION "quotes_guard"();
--> statement-breakpoint
CREATE FUNCTION "quote_lines_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  line "quote_lines"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'folio_erasure' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' THEN line := OLD; ELSE line := NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW."quote_id" <> OLD."quote_id" THEN
    RAISE EXCEPTION 'A line stays on its quote.' USING ERRCODE = '23514', CONSTRAINT = 'quote_lines_immutable';
  END IF;
  -- Locked, so the quote cannot be sent between this check and the line's change.
  SELECT "status" INTO state FROM "quotes" WHERE "workspace_id" = line."workspace_id" AND "id" = line."quote_id" FOR SHARE;
  IF state IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'The lines of a sent quote never change.' USING ERRCODE = '23514', CONSTRAINT = 'quote_lines_immutable';
  END IF;
  RETURN line;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "quote_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "quote_lines" FOR EACH ROW EXECUTE FUNCTION "quote_lines_guard"();
--> statement-breakpoint
CREATE POLICY "quotes_erasure" ON "quotes" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
CREATE POLICY "quote_lines_erasure" ON "quote_lines" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
CREATE POLICY "quote_number_sequences_erasure" ON "quote_number_sequences" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "quotes", "quote_lines", "quote_number_sequences" TO folio_erasure;
