CREATE TABLE "business_hours" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"days" jsonb NOT NULL,
	"holidays" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_hours_days" CHECK (jsonb_typeof("business_hours"."days") = 'array' and jsonb_array_length("business_hours"."days") between 1 and 7),
	CONSTRAINT "business_hours_holidays" CHECK (jsonb_typeof("business_hours"."holidays") = 'array' and jsonb_array_length("business_hours"."holidays") <= 200),
	CONSTRAINT "business_hours_version_positive" CHECK ("business_hours"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "sla_policies" (
	"workspace_id" uuid NOT NULL,
	"priority" text NOT NULL,
	"first_response_minutes" integer,
	"resolution_minutes" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sla_policies_pkey" PRIMARY KEY("workspace_id","priority"),
	CONSTRAINT "sla_policies_priority" CHECK ("sla_policies"."priority" in ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
	CONSTRAINT "sla_policies_minutes" CHECK ("sla_policies"."first_response_minutes" between 1 and 60000 and "sla_policies"."resolution_minutes" between 1 and 60000),
	CONSTRAINT "sla_policies_version_positive" CHECK ("sla_policies"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind";--> statement-breakpoint
ALTER TABLE "ticket_events" DROP CONSTRAINT "ticket_events_type";--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_target_minutes" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_used_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_running_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_warn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_warned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "first_response_breached_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "resolution_target_minutes" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "resolution_used_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "resolution_running_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "resolution_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "resolution_warn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "resolution_warned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "resolution_breached_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "next_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "business_hours" ADD CONSTRAINT "business_hours_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tickets_next_alert" ON "tickets" USING btree ("next_alert_at") WHERE "tickets"."next_alert_at" is not null;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind" CHECK ("notifications"."kind" in ('LEAD_ASSIGNED', 'DEAL_ASSIGNED', 'TASK_ASSIGNED', 'IMPORT_FINISHED', 'EXPORT_READY', 'INTEGRATION_ATTENTION', 'CONVERSATION_ASSIGNED', 'CONVERSATION_REPLY', 'AUTOMATION_NOTICE', 'AUTOMATION_PAUSED', 'QUOTE_STATUS_CHANGED', 'MEETING_REMINDER', 'SLA_WARNING', 'SLA_BREACHED'));--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_type" CHECK ("ticket_events"."type" in ('CREATED', 'STATUS_CHANGED', 'ASSIGNED', 'TEAM_CHANGED', 'PRIORITY_CHANGED', 'CATEGORY_CHANGED', 'SUBJECT_CHANGED', 'TARGET_MISSED'));--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_first_response_clock" CHECK ("tickets"."first_response_target_minutes" >= 1 and "tickets"."first_response_used_seconds" >= 0 and ("tickets"."first_response_due_at" is null or ("tickets"."first_response_target_minutes" is not null and "tickets"."first_response_running_since" is not null)) and ("tickets"."first_responded_at" is null or "tickets"."first_response_running_since" is null));--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_resolution_clock" CHECK ("tickets"."resolution_target_minutes" >= 1 and "tickets"."resolution_used_seconds" >= 0 and ("tickets"."resolution_due_at" is null or ("tickets"."resolution_target_minutes" is not null and "tickets"."resolution_running_since" is not null)) and ("tickets"."status" in ('NEW', 'OPEN') or "tickets"."resolution_running_since" is null));--> statement-breakpoint
-- hand-written:
ALTER TABLE "sla_policies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sla_policies_tenant" ON "sla_policies" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A target is taken away by emptying it, so its version goes on counting.
REVOKE DELETE, TRUNCATE ON "sla_policies" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "sla_policies_erasure" ON "sla_policies" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "sla_policies" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "business_hours" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "business_hours_tenant" ON "business_hours" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "business_hours" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "business_hours_erasure" ON "business_hours" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "business_hours" TO folio_erasure;
--> statement-breakpoint
-- A missed target stays on record, and nobody is told twice (BR-SUP-004).
CREATE FUNCTION "tickets_clock_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD."first_response_breached_at" IS NOT NULL AND NEW."first_response_breached_at" IS DISTINCT FROM OLD."first_response_breached_at")
    OR (OLD."resolution_breached_at" IS NOT NULL AND NEW."resolution_breached_at" IS DISTINCT FROM OLD."resolution_breached_at")
    OR (OLD."first_response_warned_at" IS NOT NULL AND NEW."first_response_warned_at" IS DISTINCT FROM OLD."first_response_warned_at")
    OR (OLD."resolution_warned_at" IS NOT NULL AND NEW."resolution_warned_at" IS DISTINCT FROM OLD."resolution_warned_at") THEN
    RAISE EXCEPTION 'A missed target stays on record.' USING ERRCODE = '23514', CONSTRAINT = 'tickets_clock_history';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "tickets_clock_guard" BEFORE UPDATE ON "tickets" FOR EACH ROW EXECUTE FUNCTION "tickets_clock_guard"();
--> statement-breakpoint
-- The job that watches the targets finds, across workspaces, only the tickets somebody is to be told about.
CREATE POLICY "tickets_sla_job" ON "tickets" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'ticket-sla' AND "next_alert_at" <= now());
