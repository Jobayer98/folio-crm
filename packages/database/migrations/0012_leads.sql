CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"first_name" text,
	"last_name" text,
	"company_name" text,
	"email" text,
	"normalized_email" text GENERATED ALWAYS AS (lower(email)) STORED,
	"phone" text,
	"source" text,
	"status" text DEFAULT 'NEW' NOT NULL,
	"disqualification_reason" text,
	"owner_membership_id" uuid,
	"converted_at" timestamp with time zone,
	"converted_contact_id" uuid,
	"converted_company_id" uuid,
	"converted_deal_id" uuid,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leads_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "leads_first_name_bounds" CHECK (char_length("leads"."first_name") between 1 and 200 and "leads"."first_name" !~ '^[[:space:]]|[[:space:]]$' and "leads"."first_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "leads_last_name_bounds" CHECK (char_length("leads"."last_name") between 1 and 200 and "leads"."last_name" !~ '^[[:space:]]|[[:space:]]$' and "leads"."last_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "leads_company_name_bounds" CHECK (char_length("leads"."company_name") between 1 and 200 and "leads"."company_name" !~ '^[[:space:]]|[[:space:]]$' and "leads"."company_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "leads_identified" CHECK (coalesce("leads"."first_name", "leads"."last_name", "leads"."company_name", "leads"."email", "leads"."phone") is not null),
	CONSTRAINT "leads_email_form" CHECK (octet_length("leads"."email") <= 254 and "leads"."email" ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'),
	CONSTRAINT "leads_phone_e164" CHECK ("leads"."phone" ~ '^\+[1-9][0-9]{1,14}$'),
	CONSTRAINT "leads_source" CHECK ("leads"."source" in ('WEBSITE', 'REFERRAL', 'PHONE', 'EMAIL', 'WALK_IN', 'EVENT', 'SOCIAL_MEDIA', 'ADVERTISING', 'PARTNER', 'OTHER')),
	CONSTRAINT "leads_status" CHECK ("leads"."status" in ('NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'DISQUALIFIED')),
	CONSTRAINT "leads_reason_bounds" CHECK (char_length("leads"."disqualification_reason") between 1 and 500 and "leads"."disqualification_reason" !~ '^[[:space:]]|[[:space:]]$' and "leads"."disqualification_reason" !~ '[\x01-\x09\x0b-\x1f\x7f]'),
	CONSTRAINT "leads_reason_when_disqualified" CHECK (("leads"."status" = 'DISQUALIFIED') = ("leads"."disqualification_reason" is not null)),
	CONSTRAINT "leads_converted_when_converted" CHECK (("leads"."status" = 'CONVERTED') = ("leads"."converted_at" is not null) and ("leads"."status" = 'CONVERTED') = ("leads"."converted_contact_id" is not null)),
	CONSTRAINT "leads_converted_records_only_when_converted" CHECK ("leads"."status" = 'CONVERTED' or ("leads"."converted_company_id" is null and "leads"."converted_deal_id" is null)),
	CONSTRAINT "leads_version" CHECK ("leads"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_status" ON "leads" USING btree ("workspace_id","status","created_at","id");--> statement-breakpoint
CREATE INDEX "leads_owner" ON "leads" USING btree ("workspace_id","owner_membership_id","created_at","id");--> statement-breakpoint
CREATE INDEX "leads_email" ON "leads" USING btree ("workspace_id","normalized_email") WHERE "leads"."normalized_email" is not null;--> statement-breakpoint
CREATE INDEX "leads_phone" ON "leads" USING btree ("workspace_id","phone") WHERE "leads"."phone" is not null;--> statement-breakpoint
CREATE INDEX "leads_converted_contact" ON "leads" USING btree ("workspace_id","converted_contact_id");--> statement-breakpoint
CREATE INDEX "leads_converted_company" ON "leads" USING btree ("workspace_id","converted_company_id");