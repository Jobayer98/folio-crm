CREATE TABLE "automation_rule_versions" (
	"workspace_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"trigger" jsonb NOT NULL,
	"condition" jsonb,
	"steps" jsonb NOT NULL,
	"ceiling" text[] NOT NULL,
	"visibility_all" boolean NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_rule_versions_workspace_id_rule_id_version_pk" PRIMARY KEY("workspace_id","rule_id","version"),
	CONSTRAINT "automation_rule_versions_version" CHECK ("automation_rule_versions"."version" >= 1),
	CONSTRAINT "automation_rule_versions_trigger" CHECK (jsonb_typeof("automation_rule_versions"."trigger") = 'object' and octet_length("automation_rule_versions"."trigger"::text) <= 4096),
	CONSTRAINT "automation_rule_versions_condition" CHECK (jsonb_typeof("automation_rule_versions"."condition") = 'object' and octet_length("automation_rule_versions"."condition"::text) <= 24576),
	CONSTRAINT "automation_rule_versions_steps" CHECK (jsonb_typeof("automation_rule_versions"."steps") = 'array' and jsonb_array_length("automation_rule_versions"."steps") between 1 and 10 and octet_length("automation_rule_versions"."steps"::text) <= 49152)
);
--> statement-breakpoint
CREATE TABLE "automation_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"pause_reason" text,
	"current_version" integer DEFAULT 1 NOT NULL,
	"trigger_kind" text NOT NULL,
	"author_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "automation_rules_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "automation_rules_name" CHECK (char_length("automation_rules"."name") between 1 and 80 and "automation_rules"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "automation_rules_status" CHECK ("automation_rules"."status" in ('DRAFT', 'ACTIVE', 'PAUSED', 'DISABLED')),
	CONSTRAINT "automation_rules_pause" CHECK (("automation_rules"."status" = 'PAUSED') = ("automation_rules"."pause_reason" is not null) and "automation_rules"."pause_reason" in ('MEMBER', 'CONDITION_INVALID', 'AUTHOR_INACTIVE', 'RATE_EXCEEDED')),
	CONSTRAINT "automation_rules_versions" CHECK ("automation_rules"."current_version" >= 1 and "automation_rules"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "automation_run_steps" (
	"workspace_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"step_index" smallint NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"code" text,
	"target_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_run_steps_workspace_id_run_id_step_index_pk" PRIMARY KEY("workspace_id","run_id","step_index"),
	CONSTRAINT "automation_run_steps_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "automation_run_steps_index" CHECK ("automation_run_steps"."step_index" between 0 and 9),
	CONSTRAINT "automation_run_steps_status" CHECK ("automation_run_steps"."status" in ('SUCCEEDED', 'FAILED', 'NO_CHANGE')),
	CONSTRAINT "automation_run_steps_code" CHECK (("automation_run_steps"."status" = 'FAILED') = ("automation_run_steps"."code" is not null) and char_length("automation_run_steps"."code") between 1 and 64)
);
--> statement-breakpoint
CREATE TABLE "automation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"rule_version" integer NOT NULL,
	"trigger_kind" text NOT NULL,
	"event_id" uuid,
	"schedule_period" text,
	"entity" text NOT NULL,
	"record_id" uuid NOT NULL,
	"status" text DEFAULT 'QUEUED' NOT NULL,
	"refusal_code" text,
	"depth" smallint DEFAULT 0 NOT NULL,
	"origin_run_id" uuid,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "automation_runs_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "automation_runs_cause" CHECK (num_nonnulls("automation_runs"."event_id", "automation_runs"."schedule_period") = 1),
	CONSTRAINT "automation_runs_entity" CHECK ("automation_runs"."entity" in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL')),
	CONSTRAINT "automation_runs_status" CHECK ("automation_runs"."status" in ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'SKIPPED_INVALID', 'REFUSED')),
	CONSTRAINT "automation_runs_refusal" CHECK (("automation_runs"."status" = 'REFUSED') = ("automation_runs"."refusal_code" is not null)),
	CONSTRAINT "automation_runs_finished" CHECK (("automation_runs"."status" in ('QUEUED', 'RUNNING')) = ("automation_runs"."finished_at" is null)),
	CONSTRAINT "automation_runs_counts" CHECK ("automation_runs"."depth" >= 0 and "automation_runs"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind";--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "actor_run_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "rule_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "rule_name" text;--> statement-breakpoint
ALTER TABLE "automation_rule_versions" ADD CONSTRAINT "automation_rule_versions_rule_fk" FOREIGN KEY ("workspace_id","rule_id") REFERENCES "public"."automation_rules"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rule_versions" ADD CONSTRAINT "automation_rule_versions_author_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_author_fk" FOREIGN KEY ("workspace_id","author_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_run_fk" FOREIGN KEY ("workspace_id","run_id") REFERENCES "public"."automation_runs"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_version_fk" FOREIGN KEY ("workspace_id","rule_id","rule_version") REFERENCES "public"."automation_rule_versions"("workspace_id","rule_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_rules_trigger" ON "automation_rules" USING btree ("workspace_id","trigger_kind") WHERE "automation_rules"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "automation_rules_author" ON "automation_rules" USING btree ("workspace_id","author_membership_id");--> statement-breakpoint
CREATE UNIQUE INDEX "automation_runs_event_once" ON "automation_runs" USING btree ("workspace_id","rule_id","rule_version","event_id") WHERE "automation_runs"."event_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "automation_runs_period_once" ON "automation_runs" USING btree ("workspace_id","rule_id","rule_version","record_id","schedule_period") WHERE "automation_runs"."schedule_period" is not null;--> statement-breakpoint
CREATE INDEX "automation_runs_history" ON "automation_runs" USING btree ("workspace_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automation_runs_rule" ON "automation_runs" USING btree ("workspace_id","rule_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automation_runs_record" ON "automation_runs" USING btree ("workspace_id","record_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "automation_runs_open" ON "automation_runs" USING btree ("created_at") WHERE "automation_runs"."status" in ('QUEUED', 'RUNNING');--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_run" CHECK ("audit_logs"."actor_run_id" is null or "audit_logs"."actor_type" = 'AUTOMATION');--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_rule" CHECK (("activities"."rule_id" is null) = ("activities"."rule_name" is null) and char_length("activities"."rule_name") between 1 and 100);--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind" CHECK ("notifications"."kind" in ('LEAD_ASSIGNED', 'DEAL_ASSIGNED', 'TASK_ASSIGNED', 'IMPORT_FINISHED', 'EXPORT_READY', 'INTEGRATION_ATTENTION', 'CONVERSATION_ASSIGNED', 'CONVERSATION_REPLY', 'AUTOMATION_NOTICE', 'AUTOMATION_PAUSED'));
--> statement-breakpoint
ALTER TABLE "automation_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "automation_rules_tenant" ON "automation_rules" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "automation_rules" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "automation_rule_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "automation_rule_versions_tenant" ON "automation_rule_versions" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-AUT-001: a saved version never changes.
REVOKE UPDATE, DELETE, TRUNCATE ON "automation_rule_versions" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "automation_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "automation_runs_tenant" ON "automation_runs" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "automation_runs" FROM folio_app;
--> statement-breakpoint
-- The recovery sweep finds runs that a lost job left open; each is then continued in its own workspace's context.
CREATE POLICY "automation_runs_job_read" ON "automation_runs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'automation-runs' AND "status" IN ('QUEUED', 'RUNNING'));
--> statement-breakpoint
ALTER TABLE "automation_run_steps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "automation_run_steps_tenant" ON "automation_run_steps" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "automation_run_steps" FROM folio_app;
