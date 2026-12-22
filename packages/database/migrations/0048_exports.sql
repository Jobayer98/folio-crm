CREATE TABLE "export_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"query" jsonb NOT NULL,
	"columns" jsonb NOT NULL,
	"status" text NOT NULL,
	"row_count" integer NOT NULL,
	"file_name" text NOT NULL,
	"blob_key" text,
	"byte_size" integer,
	"failure_code" text,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "export_jobs_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "export_jobs_entity" CHECK ("export_jobs"."entity" in ('COMPANY', 'CONTACT', 'DEAL', 'LEAD')),
	CONSTRAINT "export_jobs_status" CHECK ("export_jobs"."status" in ('RUNNING', 'READY', 'FAILED', 'EXPIRED')),
	CONSTRAINT "export_jobs_columns" CHECK (jsonb_typeof("export_jobs"."columns") = 'array' and jsonb_array_length("export_jobs"."columns") between 1 and 50),
	CONSTRAINT "export_jobs_query" CHECK (jsonb_typeof("export_jobs"."query") = 'object' and pg_column_size("export_jobs"."query") <= 16384),
	CONSTRAINT "export_jobs_row_count" CHECK ("export_jobs"."row_count" >= 0),
	CONSTRAINT "export_jobs_file_name" CHECK (char_length("export_jobs"."file_name") between 1 and 255),
	CONSTRAINT "export_jobs_blob_key" CHECK ("export_jobs"."blob_key" is null or "export_jobs"."blob_key" ~ '^workspaces/[0-9a-f-]{36}/export/[0-9a-f-]{36}$'),
	CONSTRAINT "export_jobs_failure" CHECK (("export_jobs"."status" = 'FAILED') = ("export_jobs"."failure_code" is not null)),
	CONSTRAINT "export_jobs_ready" CHECK ("export_jobs"."status" <> 'READY' or "export_jobs"."finished_at" is not null),
	CONSTRAINT "export_jobs_stored" CHECK ("export_jobs"."status" <> 'READY' or "export_jobs"."blob_key" is null or "export_jobs"."expires_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "outbox_events" DROP CONSTRAINT "outbox_events_type";--> statement-breakpoint
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "export_jobs_creator" ON "export_jobs" USING btree ("workspace_id","created_by_membership_id","created_at");--> statement-breakpoint
CREATE INDEX "export_jobs_expiry" ON "export_jobs" USING btree ("status","expires_at");--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_type" CHECK ("outbox_events"."type" ~ '^[a-z]+(-[a-z]+)*[.][a-z][a-z-]{0,62}$');
--> statement-breakpoint
-- Row-level security for exports (Data transfer §F; Platform §2), failing closed without a workspace.
ALTER TABLE "export_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "export_jobs_tenant" ON "export_jobs" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Jobs end as EXPIRED or FAILED, never deleted by the app; only erasure removes them.
REVOKE DELETE, TRUNCATE ON "export_jobs" FROM folio_app;
--> statement-breakpoint
-- The daily purge reads stored files past their expiry and jobs left RUNNING for a day, across workspaces. The rows it
-- leaves (EXPIRED or FAILED, without a file) stay readable to it, so its update passes this policy too.
CREATE POLICY "export_jobs_purge_read" ON "export_jobs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND (
    ("status" IN ('READY', 'EXPIRED') AND "expires_at" < now())
    OR ("status" IN ('RUNNING', 'FAILED') AND "created_at" < now() - interval '1 day')));
--> statement-breakpoint
CREATE POLICY "export_jobs_purge_write" ON "export_jobs" FOR UPDATE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND (
    ("status" = 'READY' AND "blob_key" IS NOT NULL AND "expires_at" < now())
    OR ("status" = 'RUNNING' AND "created_at" < now() - interval '1 day')))
  WITH CHECK (current_setting('app.system_job', true) = 'purge-expired' AND "status" IN ('EXPIRED', 'FAILED') AND "blob_key" IS NULL);
