CREATE TABLE "segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"entity" text NOT NULL,
	"filter" jsonb NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "segments_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "segments_name" CHECK (char_length("segments"."name") between 1 and 80 and "segments"."name" !~ '^[[:space:]]|[[:space:]]$' and "segments"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "segments_entity" CHECK ("segments"."entity" in ('CONTACT', 'LEAD')),
	CONSTRAINT "segments_filter" CHECK (jsonb_typeof("segments"."filter") = 'object'),
	CONSTRAINT "segments_version_positive" CHECK ("segments"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "segments" ADD CONSTRAINT "segments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "segments" ADD CONSTRAINT "segments_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- hand-written:
ALTER TABLE "segments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "segments_tenant" ON "segments" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "segments" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "segments_erasure" ON "segments" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "segments" TO folio_erasure;
