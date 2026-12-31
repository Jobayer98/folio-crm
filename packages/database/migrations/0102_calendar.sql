CREATE TABLE "availability" (
	"workspace_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"start_minute" smallint NOT NULL,
	"end_minute" smallint NOT NULL,
	"time_zone" text NOT NULL,
	CONSTRAINT "availability_pk" PRIMARY KEY("workspace_id","membership_id","weekday","start_minute"),
	CONSTRAINT "availability_weekday" CHECK ("availability"."weekday" between 1 and 7),
	CONSTRAINT "availability_minutes" CHECK ("availability"."start_minute" >= 0 and "availability"."end_minute" > "availability"."start_minute" and "availability"."end_minute" <= 1440),
	CONSTRAINT "availability_time_zone" CHECK (char_length("availability"."time_zone") between 1 and 64)
);
--> statement-breakpoint
CREATE TABLE "meeting_attendees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"membership_id" uuid,
	"email" text,
	"name" text,
	"invite_sequence" integer,
	CONSTRAINT "meeting_attendees_one" CHECK (num_nonnulls("meeting_attendees"."membership_id", "meeting_attendees"."email") = 1),
	CONSTRAINT "meeting_attendees_customer" CHECK (("meeting_attendees"."email" is null) = ("meeting_attendees"."invite_sequence" is null) and ("meeting_attendees"."name" is null or "meeting_attendees"."email" is not null)),
	CONSTRAINT "meeting_attendees_email" CHECK (char_length("meeting_attendees"."email") between 3 and 254),
	CONSTRAINT "meeting_attendees_name" CHECK (char_length("meeting_attendees"."name") between 1 and 401),
	CONSTRAINT "meeting_attendees_sequence" CHECK ("meeting_attendees"."invite_sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"time_zone" text NOT NULL,
	"location" text,
	"notes" text,
	"status" text DEFAULT 'SCHEDULED' NOT NULL,
	"organizer_membership_id" uuid NOT NULL,
	"lead_id" uuid,
	"contact_id" uuid,
	"deal_id" uuid,
	"reminder_minutes" smallint DEFAULT 15 NOT NULL,
	"remind_at" timestamp with time zone,
	"reminder_generation" integer DEFAULT 1 NOT NULL,
	"reminder_done_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meetings_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "meetings_one_target" CHECK (num_nonnulls("meetings"."lead_id", "meetings"."contact_id", "meetings"."deal_id") <= 1),
	CONSTRAINT "meetings_length" CHECK ("meetings"."ends_at" - "meetings"."starts_at" between interval '5 minutes' and interval '12 hours'),
	CONSTRAINT "meetings_title_bounds" CHECK (char_length("meetings"."title") between 1 and 200 and "meetings"."title" !~ '^[[:space:]]|[[:space:]]$' and "meetings"."title" !~ '[[:cntrl:]]'),
	CONSTRAINT "meetings_location_bounds" CHECK (char_length("meetings"."location") between 1 and 500 and "meetings"."location" !~ '[[:cntrl:]]'),
	CONSTRAINT "meetings_notes_bounds" CHECK (char_length("meetings"."notes") between 1 and 5000),
	CONSTRAINT "meetings_time_zone" CHECK (char_length("meetings"."time_zone") between 1 and 64),
	CONSTRAINT "meetings_status" CHECK ("meetings"."status" in ('SCHEDULED', 'COMPLETED', 'NO_SHOW', 'CANCELED')),
	CONSTRAINT "meetings_reminder_minutes" CHECK ("meetings"."reminder_minutes" in (0, 5, 15, 30, 60)),
	CONSTRAINT "meetings_reminder_generation" CHECK ("meetings"."reminder_generation" >= 1),
	CONSTRAINT "meetings_version" CHECK ("meetings"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind";--> statement-breakpoint
ALTER TABLE "availability" ADD CONSTRAINT "availability_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability" ADD CONSTRAINT "availability_member_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_meeting_fk" FOREIGN KEY ("workspace_id","meeting_id") REFERENCES "public"."meetings"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_member_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_organizer_fk" FOREIGN KEY ("workspace_id","organizer_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deals"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_attendees_member" ON "meeting_attendees" USING btree ("workspace_id","membership_id","meeting_id") WHERE "meeting_attendees"."membership_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_attendees_customer_once" ON "meeting_attendees" USING btree ("workspace_id","meeting_id") WHERE "meeting_attendees"."email" is not null;--> statement-breakpoint
CREATE INDEX "meeting_attendees_meeting" ON "meeting_attendees" USING btree ("workspace_id","meeting_id");--> statement-breakpoint
CREATE INDEX "meetings_start" ON "meetings" USING btree ("workspace_id","starts_at","id");--> statement-breakpoint
CREATE INDEX "meetings_contact" ON "meetings" USING btree ("workspace_id","contact_id") WHERE "meetings"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "meetings_reminder_due" ON "meetings" USING btree ("remind_at","id") WHERE "meetings"."status" = 'SCHEDULED' and "meetings"."reminder_done_at" is null;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind" CHECK ("notifications"."kind" in ('LEAD_ASSIGNED', 'DEAL_ASSIGNED', 'TASK_ASSIGNED', 'IMPORT_FINISHED', 'EXPORT_READY', 'INTEGRATION_ATTENTION', 'CONVERSATION_ASSIGNED', 'CONVERSATION_REPLY', 'AUTOMATION_NOTICE', 'AUTOMATION_PAUSED', 'QUOTE_STATUS_CHANGED', 'MEETING_REMINDER'));
--> statement-breakpoint
-- hand-written:
-- Row-level security and grants. The policies fail closed when the workspace setting is absent or empty, so a
-- statement without tenant context sees and writes nothing.
ALTER TABLE "meetings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "meetings_tenant" ON "meetings" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meetings_erasure" ON "meetings" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "meetings" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "meeting_attendees" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "meeting_attendees_tenant" ON "meeting_attendees" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_attendees_erasure" ON "meeting_attendees" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "meeting_attendees" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "availability" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "availability_tenant" ON "availability" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "availability_erasure" ON "availability" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "availability" TO folio_erasure;
--> statement-breakpoint
-- Nobody deletes a meeting: it is canceled, and erased only with its workspace.
REVOKE DELETE, TRUNCATE ON "meetings" FROM folio_app;
--> statement-breakpoint
REVOKE TRUNCATE ON "meeting_attendees", "availability" FROM folio_app;
--> statement-breakpoint
-- The worker looks for overdue reminders of every workspace, to queue the ones whose job was lost. Under this setting,
-- which only that work uses, the application sees meetings with a due reminder and no other row of any table.
CREATE POLICY "meetings_reminder_job" ON "meetings" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'meeting-reminders' AND "status" = 'SCHEDULED'
    AND "reminder_done_at" IS NULL AND "remind_at" <= now());
