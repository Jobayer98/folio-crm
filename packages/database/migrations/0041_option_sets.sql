CREATE TABLE "option_set_options" (
	"workspace_id" uuid NOT NULL,
	"option_set_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_set_options_pkey" PRIMARY KEY("workspace_id","option_set_id","key"),
	CONSTRAINT "option_set_options_key" CHECK ("option_set_options"."key" ~ '^[A-Z0-9_]{1,40}$'),
	CONSTRAINT "option_set_options_label" CHECK (char_length("option_set_options"."label") between 1 and 60 and "option_set_options"."label" !~ '^[[:space:]]|[[:space:]]$' and "option_set_options"."label" !~ '[[:cntrl:]]'),
	CONSTRAINT "option_set_options_position" CHECK ("option_set_options"."position" >= 0),
	CONSTRAINT "option_set_options_version" CHECK ("option_set_options"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "option_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"purpose" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_sets_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "option_sets_kind" CHECK ("option_sets"."kind" in ('SYSTEM', 'FIELD')),
	CONSTRAINT "option_sets_purpose" CHECK ("option_sets"."purpose" in ('LEAD_SOURCE', 'LIFECYCLE_STAGE')),
	CONSTRAINT "option_sets_purpose_kind" CHECK (("option_sets"."kind" = 'SYSTEM') = ("option_sets"."purpose" is not null))
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "lifecycle_stage" text;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "lifecycle_stage" text;--> statement-breakpoint
ALTER TABLE "option_set_options" ADD CONSTRAINT "option_set_options_set_fk" FOREIGN KEY ("workspace_id","option_set_id") REFERENCES "public"."option_sets"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_sets" ADD CONSTRAINT "option_sets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "option_set_options_active_label" ON "option_set_options" USING btree ("workspace_id","option_set_id",lower("label")) WHERE "option_set_options"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "option_sets_one_per_purpose" ON "option_sets" USING btree ("workspace_id","purpose") WHERE "option_sets"."purpose" is not null;--> statement-breakpoint
CREATE INDEX "companies_lifecycle_stage" ON "companies" USING btree ("workspace_id","lifecycle_stage");--> statement-breakpoint
CREATE INDEX "contacts_lifecycle_stage" ON "contacts" USING btree ("workspace_id","lifecycle_stage");--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_lead_source_key" CHECK ("capture_sources"."lead_source" ~ '^[A-Z0-9_]{1,40}$');--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_lifecycle_stage_key" CHECK ("companies"."lifecycle_stage" ~ '^[A-Z0-9_]{1,40}$');--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_lifecycle_stage_key" CHECK ("contacts"."lifecycle_stage" ~ '^[A-Z0-9_]{1,40}$');--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_source_key" CHECK ("leads"."source" ~ '^[A-Z0-9_]{1,40}$');--> statement-breakpoint
-- Seed every existing workspace's system option sets (BR-CFG-013, BR-CFG-014) before the fixed lead-source checks
-- go: expand first. New workspaces get the same sets from Customization on first use.
INSERT INTO "option_sets" ("workspace_id", "kind", "purpose")
  SELECT w."id", 'SYSTEM', p."purpose" FROM "workspaces" w CROSS JOIN (VALUES ('LEAD_SOURCE'), ('LIFECYCLE_STAGE')) AS p("purpose");
--> statement-breakpoint
INSERT INTO "option_set_options" ("workspace_id", "option_set_id", "key", "label", "position")
  SELECT s."workspace_id", s."id", o."key", o."label", o."position"
  FROM "option_sets" s
  JOIN (VALUES
    ('LEAD_SOURCE', 'WEBSITE', 'Website', 0), ('LEAD_SOURCE', 'REFERRAL', 'Referral', 1), ('LEAD_SOURCE', 'PHONE', 'Phone', 2),
    ('LEAD_SOURCE', 'EMAIL', 'Email', 3), ('LEAD_SOURCE', 'WALK_IN', 'Walk-in', 4), ('LEAD_SOURCE', 'EVENT', 'Event', 5),
    ('LEAD_SOURCE', 'SOCIAL_MEDIA', 'Social media', 6), ('LEAD_SOURCE', 'ADVERTISING', 'Advertising', 7),
    ('LEAD_SOURCE', 'PARTNER', 'Partner', 8), ('LEAD_SOURCE', 'OTHER', 'Other', 9),
    ('LIFECYCLE_STAGE', 'PROSPECT', 'Prospect', 0), ('LIFECYCLE_STAGE', 'CUSTOMER', 'Customer', 1),
    ('LIFECYCLE_STAGE', 'FORMER_CUSTOMER', 'Former customer', 2)
  ) AS o("purpose", "key", "label", "position") ON o."purpose" = s."purpose";
--> statement-breakpoint
-- The fixed list gives way to the workspace's set; the key-shape checks added above stay.
ALTER TABLE "capture_sources" DROP CONSTRAINT "capture_sources_lead_source";
--> statement-breakpoint
ALTER TABLE "leads" DROP CONSTRAINT "leads_source";
--> statement-breakpoint
-- Row-level security for Customization (Customization §F; Platform §2), failing closed without a workspace.
ALTER TABLE "option_sets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "option_sets_tenant" ON "option_sets" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Sets are created with their purpose or field and removed only by the workspace's erasure.
REVOKE UPDATE, DELETE, TRUNCATE ON "option_sets" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "option_set_options" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "option_set_options_tenant" ON "option_set_options" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-CFG-001: options are archived, never deleted, so their keys are never reused.
REVOKE DELETE, TRUNCATE ON "option_set_options" FROM folio_app;
