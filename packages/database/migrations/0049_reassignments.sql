CREATE TABLE "reassignment_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"source_membership_id" uuid NOT NULL,
	"target_membership_id" uuid NOT NULL,
	"entities" text[] NOT NULL,
	"open_only" boolean NOT NULL,
	"status" text DEFAULT 'QUEUED' NOT NULL,
	"cursors" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"preview_counts" jsonb NOT NULL,
	"moved_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"skipped_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"failure_code" text,
	"created_by_membership_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "reassignment_jobs_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "reassignment_jobs_status" CHECK ("reassignment_jobs"."status" in ('QUEUED', 'RUNNING', 'COMPLETED', 'CANCELLED', 'FAILED')),
	CONSTRAINT "reassignment_jobs_entities" CHECK (cardinality("reassignment_jobs"."entities") between 1 and 5 and "reassignment_jobs"."entities" <@ array['LEAD', 'CONTACT', 'COMPANY', 'DEAL', 'TASK']::text[]),
	CONSTRAINT "reassignment_jobs_people" CHECK ("reassignment_jobs"."source_membership_id" <> "reassignment_jobs"."target_membership_id"),
	CONSTRAINT "reassignment_jobs_failure" CHECK (("reassignment_jobs"."status" = 'FAILED') = ("reassignment_jobs"."failure_code" is not null)),
	CONSTRAINT "reassignment_jobs_version" CHECK ("reassignment_jobs"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "reassignment_jobs" ADD CONSTRAINT "reassignment_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reassignment_jobs" ADD CONSTRAINT "reassignment_jobs_source_fk" FOREIGN KEY ("workspace_id","source_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reassignment_jobs" ADD CONSTRAINT "reassignment_jobs_target_fk" FOREIGN KEY ("workspace_id","target_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reassignment_jobs" ADD CONSTRAINT "reassignment_jobs_creator_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reassignment_jobs_recent" ON "reassignment_jobs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reassignment_jobs_one_running" ON "reassignment_jobs" USING btree ("workspace_id","source_membership_id") WHERE "reassignment_jobs"."status" in ('QUEUED', 'RUNNING');--> statement-breakpoint
-- Row-level security for reassignment jobs (Tenancy W1 database; Platform §2), failing closed without a workspace.
ALTER TABLE "reassignment_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "reassignment_jobs_tenant" ON "reassignment_jobs" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Jobs end as COMPLETED, CANCELLED or FAILED; only erasure removes them.
REVOKE DELETE, TRUNCATE ON "reassignment_jobs" FROM folio_app;
--> statement-breakpoint
-- The recovery task finds jobs left QUEUED or RUNNING for ten minutes, across workspaces, to queue them again.
CREATE POLICY "reassignment_jobs_recovery_read" ON "reassignment_jobs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'reassignment-recovery' AND "status" IN ('QUEUED', 'RUNNING')
    AND "updated_at" < now() - interval '10 minutes');
