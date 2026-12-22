CREATE TABLE "automation_schedule_marks" (
	"workspace_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"rule_version" integer NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"period" text,
	"cursor" text,
	CONSTRAINT "automation_schedule_marks_workspace_id_rule_id_pk" PRIMARY KEY("workspace_id","rule_id"),
	CONSTRAINT "automation_schedule_marks_period" CHECK ("automation_schedule_marks"."period" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ("automation_schedule_marks"."cursor" is null or "automation_schedule_marks"."period" is not null))
);
--> statement-breakpoint
ALTER TABLE "automation_schedule_marks" ADD CONSTRAINT "automation_schedule_marks_version_fk" FOREIGN KEY ("workspace_id","rule_id","rule_version") REFERENCES "public"."automation_rule_versions"("workspace_id","rule_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_schedule_marks_due" ON "automation_schedule_marks" USING btree ("next_at");
--> statement-breakpoint
ALTER TABLE "automation_schedule_marks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "automation_schedule_marks_tenant" ON "automation_schedule_marks" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "automation_schedule_marks" FROM folio_app;
--> statement-breakpoint
-- The schedule round finds rules that are due; each is then worked on in its own workspace's context.
CREATE POLICY "automation_schedule_marks_job_read" ON "automation_schedule_marks" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'automation-runs' AND "next_at" <= statement_timestamp());
