CREATE TABLE "capture_field_mappings" (
	"workspace_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"rules" jsonb NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capture_field_mappings_pkey" PRIMARY KEY("workspace_id","source_id","version"),
	CONSTRAINT "capture_field_mappings_version" CHECK ("capture_field_mappings"."version" >= 1),
	CONSTRAINT "capture_field_mappings_rules" CHECK (jsonb_typeof("capture_field_mappings"."rules") = 'array' and octet_length("capture_field_mappings"."rules"::text) <= 16384)
);
--> statement-breakpoint
CREATE TABLE "capture_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_form_id" text,
	"external_form_name" text,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"lead_source" text NOT NULL,
	"default_owner_membership_id" uuid,
	"current_mapping_version" integer,
	"attention_code" text,
	"created_by_membership_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "capture_sources_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "capture_sources_display_name" CHECK (char_length("capture_sources"."display_name") between 1 and 100 and "capture_sources"."display_name" !~ '^[[:space:]]|[[:space:]]$' and "capture_sources"."display_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "capture_sources_external_form_id" CHECK (char_length("capture_sources"."external_form_id") between 1 and 200),
	CONSTRAINT "capture_sources_external_form_name" CHECK (char_length("capture_sources"."external_form_name") <= 200),
	CONSTRAINT "capture_sources_status" CHECK ("capture_sources"."status" in ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED')),
	CONSTRAINT "capture_sources_lead_source" CHECK ("capture_sources"."lead_source" in ('WEBSITE', 'REFERRAL', 'PHONE', 'EMAIL', 'WALK_IN', 'EVENT', 'SOCIAL_MEDIA', 'ADVERTISING', 'PARTNER', 'OTHER')),
	CONSTRAINT "capture_sources_attention" CHECK ("capture_sources"."attention_code" in ('ASSIGNEE_INACTIVE', 'MAPPING_REJECTS')),
	CONSTRAINT "capture_sources_mapping_version" CHECK ("capture_sources"."current_mapping_version" >= 1),
	CONSTRAINT "capture_sources_active_mapped" CHECK ("capture_sources"."status" in ('DRAFT', 'ARCHIVED') or "capture_sources"."current_mapping_version" is not null),
	CONSTRAINT "capture_sources_archived_at" CHECK (("capture_sources"."status" = 'ARCHIVED') = ("capture_sources"."archived_at" is not null)),
	CONSTRAINT "capture_sources_version" CHECK ("capture_sources"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "capture_field_mappings" ADD CONSTRAINT "capture_field_mappings_source_fk" FOREIGN KEY ("workspace_id","source_id") REFERENCES "public"."capture_sources"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_field_mappings" ADD CONSTRAINT "capture_field_mappings_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_connection_fk" FOREIGN KEY ("workspace_id","connection_id") REFERENCES "public"."integration_connections"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_default_owner_fk" FOREIGN KEY ("workspace_id","default_owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "capture_sources_one_per_connection" ON "capture_sources" USING btree ("workspace_id","connection_id") WHERE "capture_sources"."external_form_id" is null and "capture_sources"."status" <> 'ARCHIVED';--> statement-breakpoint
CREATE UNIQUE INDEX "capture_sources_one_per_form" ON "capture_sources" USING btree ("workspace_id","connection_id","external_form_id") WHERE "capture_sources"."external_form_id" is not null and "capture_sources"."status" <> 'ARCHIVED';--> statement-breakpoint
CREATE INDEX "capture_sources_list" ON "capture_sources" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
-- Row-level security and grants for Acquisition (Acquisition §F; Platform §2). Each policy fails closed when the
-- workspace setting is absent or empty.
ALTER TABLE "capture_sources" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "capture_sources_tenant" ON "capture_sources" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A source is archived, never deleted, until the workspace's erasure.
REVOKE DELETE, TRUNCATE ON "capture_sources" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "capture_field_mappings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "capture_field_mappings_tenant" ON "capture_field_mappings" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-ACQ-003: a saved mapping never changes; editing adds the next version.
REVOKE UPDATE, DELETE, TRUNCATE ON "capture_field_mappings" FROM folio_app;
