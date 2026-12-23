CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"parent_type" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"detected_type" text,
	"byte_size" bigint NOT NULL,
	"sha256" text,
	"blob_key" text,
	"origin" text NOT NULL,
	"scan_status" text DEFAULT 'UPLOADING' NOT NULL,
	"scan_attempts" smallint DEFAULT 0 NOT NULL,
	"uploaded_by_membership_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "files_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "files_parent_type" CHECK ("files"."parent_type" in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL', 'MESSAGE', 'QUOTE')),
	CONSTRAINT "files_name_bounds" CHECK (char_length("files"."name") between 1 and 200 and "files"."name" !~ '[[:cntrl:]/\\]' and "files"."name" !~ '^[[:space:]]|[[:space:]]$'),
	CONSTRAINT "files_size" CHECK ("files"."byte_size" >= 0),
	CONSTRAINT "files_origin" CHECK ("files"."origin" in ('UPLOADED', 'RECEIVED', 'GENERATED') and ("files"."origin" = 'UPLOADED') = ("files"."uploaded_by_membership_id" is not null)),
	CONSTRAINT "files_status" CHECK ("files"."scan_status" in ('UPLOADING', 'PENDING', 'CLEAN', 'INFECTED', 'FAILED', 'PENDING_DELETE')),
	CONSTRAINT "files_known" CHECK ("files"."scan_status" in ('UPLOADING', 'PENDING_DELETE') or ("files"."detected_type" is not null and "files"."byte_size" > 0 and "files"."sha256" ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "files_bytes" CHECK ("files"."blob_key" is not null or "files"."scan_status" in ('INFECTED', 'PENDING_DELETE')),
	CONSTRAINT "files_attempts" CHECK ("files"."scan_attempts" between 0 and 5),
	CONSTRAINT "files_version" CHECK ("files"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploader_fk" FOREIGN KEY ("workspace_id","uploaded_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "files_parent" ON "files" USING btree ("workspace_id","parent_type","parent_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "files_unsettled" ON "files" USING btree ("updated_at") WHERE "files"."scan_status" <> 'CLEAN';
--> statement-breakpoint
ALTER TABLE "files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "files_tenant" ON "files" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The worker finds files whose scan or removal was left unfinished, across workspaces. It then works on each one in that
-- file's own workspace.
CREATE POLICY "files_sweep_read" ON "files" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'file-sweep' AND "scan_status" <> 'CLEAN');
--> statement-breakpoint
REVOKE TRUNCATE ON "files" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "files_erasure" ON "files" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "files" TO folio_erasure;
