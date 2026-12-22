CREATE TABLE "import_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"file_name" text NOT NULL,
	"status" text DEFAULT 'UPLOADED' NOT NULL,
	"headers" jsonb NOT NULL,
	"mapping" jsonb,
	"row_count" integer NOT NULL,
	"ready_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"created_by_membership_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"cells_purged_at" timestamp with time zone,
	CONSTRAINT "import_jobs_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "import_jobs_entity" CHECK ("import_jobs"."entity" in ('COMPANY', 'CONTACT', 'LEAD')),
	CONSTRAINT "import_jobs_status" CHECK ("import_jobs"."status" in ('UPLOADED', 'MAPPED', 'VALIDATING', 'VALIDATED', 'COMMITTING', 'COMPLETED', 'FAILED', 'CANCELLED')),
	CONSTRAINT "import_jobs_file_name" CHECK (char_length("import_jobs"."file_name") between 1 and 255),
	CONSTRAINT "import_jobs_headers" CHECK (jsonb_typeof("import_jobs"."headers") = 'array' and jsonb_array_length("import_jobs"."headers") between 1 and 100),
	CONSTRAINT "import_jobs_counts" CHECK ("import_jobs"."row_count" between 1 and 10000 and "import_jobs"."ready_count" >= 0 and "import_jobs"."duplicate_count" >= 0 and "import_jobs"."error_count" >= 0 and "import_jobs"."created_count" >= 0),
	CONSTRAINT "import_jobs_failure" CHECK (("import_jobs"."status" = 'FAILED') = ("import_jobs"."failure_code" is not null)),
	CONSTRAINT "import_jobs_version" CHECK ("import_jobs"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "import_rows" (
	"workspace_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"row_no" integer NOT NULL,
	"cells" jsonb,
	"verdict" text,
	"result" text,
	"error_code" text,
	"error_field" text,
	"warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"duplicate_of_id" uuid,
	"target_id" uuid,
	CONSTRAINT "import_rows_pk" PRIMARY KEY("workspace_id","job_id","row_no"),
	CONSTRAINT "import_rows_row_no" CHECK ("import_rows"."row_no" between 1 and 10000),
	CONSTRAINT "import_rows_verdict" CHECK ("import_rows"."verdict" is null or "import_rows"."verdict" in ('READY', 'DUPLICATE', 'ERROR')),
	CONSTRAINT "import_rows_result" CHECK ("import_rows"."result" is null or "import_rows"."result" in ('CREATED', 'SKIPPED', 'ERROR')),
	CONSTRAINT "import_rows_cells" CHECK ("import_rows"."cells" is null or (jsonb_typeof("import_rows"."cells") = 'array' and jsonb_array_length("import_rows"."cells") <= 100))
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_job_fk" FOREIGN KEY ("workspace_id","job_id") REFERENCES "public"."import_jobs"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_jobs_recent" ON "import_jobs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "import_jobs_status" ON "import_jobs" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "import_rows_verdict" ON "import_rows" USING btree ("workspace_id","job_id","verdict");--> statement-breakpoint
CREATE INDEX "companies_import_job" ON "companies" USING btree ("workspace_id","import_job_id") WHERE "companies"."import_job_id" is not null;--> statement-breakpoint
CREATE INDEX "contacts_import_job" ON "contacts" USING btree ("workspace_id","import_job_id") WHERE "contacts"."import_job_id" is not null;--> statement-breakpoint
CREATE INDEX "leads_import_job" ON "leads" USING btree ("workspace_id","import_job_id") WHERE "leads"."import_job_id" is not null;--> statement-breakpoint
-- Row-level security for Data transfer (Data transfer §F; Platform §2), failing closed without a workspace.
ALTER TABLE "import_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "import_jobs_tenant" ON "import_jobs" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "import_rows" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "import_rows_tenant" ON "import_rows" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Jobs end as COMPLETED or CANCELLED, never deleted by the app; staged rows go only with erasure.
REVOKE DELETE, TRUNCATE ON "import_jobs", "import_rows" FROM folio_app;
