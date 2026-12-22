CREATE TABLE "merge_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"survivor_id" uuid NOT NULL,
	"loser_id" uuid NOT NULL,
	"resolution" jsonb NOT NULL,
	"survivor_snapshot" jsonb,
	"survivor_version" integer NOT NULL,
	"loser_version" integer NOT NULL,
	"status" text DEFAULT 'RUNNING' NOT NULL,
	"failure_code" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"cursors" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"preview_counts" jsonb NOT NULL,
	"moved_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"undo_until" timestamp with time zone NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"undone_at" timestamp with time zone,
	CONSTRAINT "merge_jobs_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "merge_jobs_entity" CHECK ("merge_jobs"."entity" in ('CONTACT', 'COMPANY')),
	CONSTRAINT "merge_jobs_status" CHECK ("merge_jobs"."status" in ('RUNNING', 'COMPLETED', 'FAILED', 'UNDONE')),
	CONSTRAINT "merge_jobs_two_records" CHECK ("merge_jobs"."survivor_id" <> "merge_jobs"."loser_id"),
	CONSTRAINT "merge_jobs_failure" CHECK (("merge_jobs"."status" = 'FAILED') = ("merge_jobs"."failure_code" is not null)),
	CONSTRAINT "merge_jobs_undone" CHECK (("merge_jobs"."status" = 'UNDONE') = ("merge_jobs"."undone_at" is not null)),
	CONSTRAINT "merge_jobs_attempts" CHECK ("merge_jobs"."attempts" >= 0),
	CONSTRAINT "merge_jobs_version" CHECK ("merge_jobs"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "merge_moves" (
	"workspace_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"participant" text NOT NULL,
	"row_id" uuid NOT NULL,
	"row_version" integer,
	"detail" jsonb,
	CONSTRAINT "merge_moves_pkey" PRIMARY KEY("workspace_id","job_id","participant","row_id"),
	CONSTRAINT "merge_moves_participant" CHECK ("merge_moves"."participant" ~ '^[a-z]+(-[a-z]+)*[.][a-z][a-z-]{0,62}$')
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "archived_reason" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "archived_reason" text;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "merge_jobs" ADD CONSTRAINT "merge_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_jobs" ADD CONSTRAINT "merge_jobs_creator_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_moves" ADD CONSTRAINT "merge_moves_job_fk" FOREIGN KEY ("workspace_id","job_id") REFERENCES "public"."merge_jobs"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merge_jobs_records" ON "merge_jobs" USING btree ("workspace_id","survivor_id");--> statement-breakpoint
CREATE INDEX "merge_jobs_losers" ON "merge_jobs" USING btree ("workspace_id","loser_id");--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_merged_into_fk" FOREIGN KEY ("workspace_id","merged_into_id") REFERENCES "public"."companies"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_merged_into_fk" FOREIGN KEY ("workspace_id","merged_into_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_archived_reason" CHECK ("companies"."archived_reason" = 'MERGED');--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_merged" CHECK (("companies"."archived_reason" is not null) = ("companies"."merged_into_id" is not null) and ("companies"."archived_reason" is null or "companies"."archived_at" is not null));--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_not_merged_into_self" CHECK ("companies"."merged_into_id" <> "companies"."id");--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_archived_reason" CHECK ("contacts"."archived_reason" = 'MERGED');--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_merged" CHECK (("contacts"."archived_reason" is not null) = ("contacts"."merged_into_id" is not null) and ("contacts"."archived_reason" is null or "contacts"."archived_at" is not null));--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_not_merged_into_self" CHECK ("contacts"."merged_into_id" <> "contacts"."id");--> statement-breakpoint
-- Row-level security for merges (Customers W1 database; Platform §2), failing closed without a workspace.
ALTER TABLE "merge_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "merge_jobs_tenant" ON "merge_jobs" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Jobs end as COMPLETED, FAILED or UNDONE; only erasure removes them.
REVOKE DELETE, TRUNCATE ON "merge_jobs" FROM folio_app;
--> statement-breakpoint
-- The recovery task finds jobs left RUNNING for ten minutes, or FAILED with attempts left, across workspaces.
CREATE POLICY "merge_jobs_recovery_read" ON "merge_jobs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'merge-recovery' AND (
    ("status" = 'RUNNING' AND "updated_at" < now() - interval '10 minutes')
    OR ("status" = 'FAILED' AND "attempts" < 5)));
--> statement-breakpoint
-- The daily purge forgets the undo data of merges whose window ended: the snapshot here, the move list below.
CREATE POLICY "merge_jobs_purge_read" ON "merge_jobs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "undo_until" < now());
--> statement-breakpoint
CREATE POLICY "merge_jobs_purge_write" ON "merge_jobs" FOR UPDATE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "undo_until" < now())
  WITH CHECK (current_setting('app.system_job', true) = 'purge-expired' AND "survivor_snapshot" IS NULL);
--> statement-breakpoint
ALTER TABLE "merge_moves" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Moves are read and written in the workspace; only the purge deletes them, once the job's undo window ended.
CREATE POLICY "merge_moves_tenant_read" ON "merge_moves" FOR SELECT TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "merge_moves_tenant_insert" ON "merge_moves" FOR INSERT TO folio_app
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON "merge_moves" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "merge_moves_purge_read" ON "merge_moves" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired');
--> statement-breakpoint
CREATE POLICY "merge_moves_purge_delete" ON "merge_moves" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND EXISTS (
    SELECT 1 FROM "merge_jobs" j WHERE j."workspace_id" = "merge_moves"."workspace_id" AND j."id" = "merge_moves"."job_id"
      AND j."undo_until" < now()));
