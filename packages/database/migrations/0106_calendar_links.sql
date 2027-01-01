CREATE TABLE "busy_blocks" (
	"workspace_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "busy_blocks_pk" PRIMARY KEY("workspace_id","link_id","starts_at"),
	CONSTRAINT "busy_blocks_times" CHECK ("busy_blocks"."ends_at" > "busy_blocks"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"external_id" text,
	"meeting_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_events_meeting_key" UNIQUE("workspace_id","link_id","meeting_id"),
	CONSTRAINT "calendar_events_external_id" CHECK (char_length("calendar_events"."external_id") between 1 and 1024),
	CONSTRAINT "calendar_events_version" CHECK ("calendar_events"."meeting_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "calendar_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"address" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"external_calendar_id" text,
	"watch_expires_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error_at" timestamp with time zone,
	"last_error_code" text,
	"failures" smallint DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_links_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "calendar_links_connection_key" UNIQUE("workspace_id","connection_id"),
	CONSTRAINT "calendar_links_account_key" UNIQUE("workspace_id","membership_id","provider","address"),
	CONSTRAINT "calendar_links_provider" CHECK ("calendar_links"."provider" ~ '^[a-z]+(-[a-z]+)*$' and char_length("calendar_links"."provider") <= 50),
	CONSTRAINT "calendar_links_address" CHECK (char_length("calendar_links"."address") between 3 and 254 and "calendar_links"."address" = lower("calendar_links"."address")),
	CONSTRAINT "calendar_links_status" CHECK ("calendar_links"."status" in ('ACTIVE', 'DISCONNECTED')),
	CONSTRAINT "calendar_links_external_calendar" CHECK (char_length("calendar_links"."external_calendar_id") between 1 and 1024),
	CONSTRAINT "calendar_links_error_code" CHECK ("calendar_links"."last_error_code" ~ '^[A-Z][A-Z_]{0,49}$'),
	CONSTRAINT "calendar_links_failures" CHECK ("calendar_links"."failures" >= 0),
	CONSTRAINT "calendar_links_version" CHECK ("calendar_links"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "busy_blocks" ADD CONSTRAINT "busy_blocks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "busy_blocks" ADD CONSTRAINT "busy_blocks_link_fk" FOREIGN KEY ("workspace_id","link_id") REFERENCES "public"."calendar_links"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "busy_blocks" ADD CONSTRAINT "busy_blocks_member_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_link_fk" FOREIGN KEY ("workspace_id","link_id") REFERENCES "public"."calendar_links"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_meeting_fk" FOREIGN KEY ("workspace_id","meeting_id") REFERENCES "public"."meetings"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_links" ADD CONSTRAINT "calendar_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_links" ADD CONSTRAINT "calendar_links_member_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_links" ADD CONSTRAINT "calendar_links_connection_fk" FOREIGN KEY ("workspace_id","connection_id") REFERENCES "public"."integration_connections"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "busy_blocks_member" ON "busy_blocks" USING btree ("workspace_id","membership_id","starts_at");--> statement-breakpoint
CREATE INDEX "busy_blocks_ended" ON "busy_blocks" USING btree ("ends_at");--> statement-breakpoint
CREATE INDEX "calendar_events_meeting" ON "calendar_events" USING btree ("workspace_id","meeting_id");
--> statement-breakpoint
-- hand-written:
-- Row-level security and grants, as for the other Calendar tables: without tenant context a statement sees and writes nothing.
ALTER TABLE "calendar_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "calendar_links_tenant" ON "calendar_links" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "calendar_links_erasure" ON "calendar_links" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "calendar_links" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "calendar_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "calendar_events_tenant" ON "calendar_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "calendar_events_erasure" ON "calendar_events" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "calendar_events" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "busy_blocks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "busy_blocks_tenant" ON "busy_blocks" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "busy_blocks_erasure" ON "busy_blocks" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "busy_blocks" TO folio_erasure;
--> statement-breakpoint
REVOKE TRUNCATE ON "calendar_links", "calendar_events", "busy_blocks" FROM folio_app;
--> statement-breakpoint
-- The worker syncs every linked calendar of every workspace. Under this setting, which only that work uses, the
-- application sees linked calendars and no other row of any table.
CREATE POLICY "calendar_links_sync_job" ON "calendar_links" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'calendar-sync' AND "status" = 'ACTIVE');
--> statement-breakpoint
-- A sync replaces its calendar's busy times. The daily purge removes the passed ones of calendars that no longer sync.
CREATE POLICY "busy_blocks_purge_read" ON "busy_blocks" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "ends_at" < now());
--> statement-breakpoint
CREATE POLICY "busy_blocks_purge" ON "busy_blocks" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "ends_at" < now());
