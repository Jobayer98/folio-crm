CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"website" text,
	"industry" text,
	"phone" text,
	"address" text,
	"owner_membership_id" uuid,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "companies_name_bounds" CHECK (char_length("companies"."name") between 1 and 200 and "companies"."name" !~ '^[[:space:]]|[[:space:]]$' and "companies"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "companies_domain_hostname" CHECK (char_length("companies"."domain") <= 253 and "companies"."domain" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'),
	CONSTRAINT "companies_website_url" CHECK (char_length("companies"."website") <= 2048 and "companies"."website" ~* '^https?://[^[:space:][:cntrl:]]+$'),
	CONSTRAINT "companies_industry_bounds" CHECK (char_length("companies"."industry") between 1 and 100 and "companies"."industry" !~ '^[[:space:]]|[[:space:]]$' and "companies"."industry" !~ '[[:cntrl:]]'),
	CONSTRAINT "companies_phone_e164" CHECK ("companies"."phone" ~ '^\+[1-9][0-9]{1,14}$'),
	CONSTRAINT "companies_address_bounds" CHECK (char_length("companies"."address") between 1 and 500 and "companies"."address" !~ '^[[:space:]]|[[:space:]]$' and "companies"."address" !~ '[\x01-\x09\x0b-\x1f\x7f]'),
	CONSTRAINT "companies_version" CHECK ("companies"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "companies_owner" ON "companies" USING btree ("workspace_id","owner_membership_id","created_at","id");--> statement-breakpoint
CREATE INDEX "companies_domain" ON "companies" USING btree ("workspace_id","domain") WHERE "companies"."domain" is not null;