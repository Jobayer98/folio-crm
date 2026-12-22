CREATE TABLE "notification_preferences" (
	"workspace_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"enabled" boolean NOT NULL,
	CONSTRAINT "notification_preferences_workspace_id_membership_id_kind_pk" PRIMARY KEY("workspace_id","membership_id","kind")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"recipient_membership_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_type" text,
	"subject_id" uuid,
	"actor_kind" text,
	"actor_id" uuid,
	"job_id" uuid,
	"item_count" integer DEFAULT 1 NOT NULL,
	"event_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notifications_kind" CHECK ("notifications"."kind" in ('LEAD_ASSIGNED', 'DEAL_ASSIGNED', 'TASK_ASSIGNED', 'IMPORT_FINISHED', 'EXPORT_READY', 'INTEGRATION_ATTENTION')),
	CONSTRAINT "notifications_subject" CHECK (("notifications"."subject_type" is null) = ("notifications"."subject_id" is null)),
	CONSTRAINT "notifications_count" CHECK ("notifications"."item_count" >= 1)
);
--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_member_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_fk" FOREIGN KEY ("workspace_id","recipient_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_event_recipient" ON "notifications" USING btree ("workspace_id","event_id","recipient_membership_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_job" ON "notifications" USING btree ("workspace_id","recipient_membership_id","kind","job_id") WHERE "notifications"."job_id" is not null;--> statement-breakpoint
CREATE INDEX "notifications_recipient" ON "notifications" USING btree ("workspace_id","recipient_membership_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notifications_unread" ON "notifications" USING btree ("workspace_id","recipient_membership_id","created_at" DESC NULLS LAST) WHERE "notifications"."read_at" is null;--> statement-breakpoint
CREATE INDEX "notifications_age" ON "notifications" USING btree ("workspace_id","created_at");--> statement-breakpoint
-- Row-level security for notifications (MOD-NTF), failing closed without a workspace. With a signed-in user in the
-- context, a further restrictive policy shows each member only their own rows (TM-127); the worker's fan-out runs with
-- the workspace only. The daily purge deletes rows past retention, never newer than 30 days whatever the setting.
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "notifications_tenant" ON "notifications" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "notifications_recipient" ON "notifications" AS RESTRICTIVE TO folio_app
  USING (
    NULLIF(current_setting('app.user_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "workspace_memberships" m
      WHERE m."workspace_id" = "notifications"."workspace_id" AND m."id" = "notifications"."recipient_membership_id"
        AND m."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "notifications_purge_read" ON "notifications" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "created_at" < now() - interval '30 days');
--> statement-breakpoint
CREATE POLICY "notifications_purge_delete" ON "notifications" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "created_at" < now() - interval '30 days');
--> statement-breakpoint
ALTER TABLE "notification_preferences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "notification_preferences_tenant" ON "notification_preferences" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "notification_preferences_owner" ON "notification_preferences" AS RESTRICTIVE TO folio_app
  USING (
    NULLIF(current_setting('app.user_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "workspace_memberships" m
      WHERE m."workspace_id" = "notification_preferences"."workspace_id" AND m."id" = "notification_preferences"."membership_id"
        AND m."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid));
