-- Row-level security and grants for event processing (Platform §7, §2). The application works inside one workspace, or,
-- for a global event, on that event's own rows only. The relay role moves events of every workspace to the queue, so it
-- reads across workspaces, but only these three tables, and it changes nothing except the publishing state.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'folio_relay') THEN
    RAISE EXCEPTION 'The database role folio_relay is missing.'
      USING HINT = 'Run infrastructure/postgres/relay-role.sql as the database administrator, then migrate again.';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "processed_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "event_handler_failures" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "processed_events_tenant" ON "processed_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "event_handler_failures_tenant" ON "event_handler_failures" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A global event has no workspace; its handler names the one event it works on.
CREATE POLICY "outbox_events_global" ON "outbox_events" FOR SELECT TO folio_app
  USING ("workspace_id" IS NULL AND "id" = NULLIF(current_setting('app.event_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "processed_events_global" ON "processed_events" TO folio_app
  USING ("workspace_id" IS NULL AND "event_id" = NULLIF(current_setting('app.event_id', true), '')::uuid)
  WITH CHECK ("workspace_id" IS NULL AND "event_id" = NULLIF(current_setting('app.event_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "event_handler_failures_global" ON "event_handler_failures" TO folio_app
  USING ("workspace_id" IS NULL AND "event_id" = NULLIF(current_setting('app.event_id', true), '')::uuid)
  WITH CHECK ("workspace_id" IS NULL AND "event_id" = NULLIF(current_setting('app.event_id', true), '')::uuid);
--> statement-breakpoint
-- A marker is final. A failure record may be refreshed by a later attempt and is removed by an operator's replay.
REVOKE UPDATE, DELETE, TRUNCATE ON "processed_events" FROM folio_app;
--> statement-breakpoint
REVOKE TRUNCATE ON "event_handler_failures" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "outbox_events_relay_read" ON "outbox_events" FOR SELECT TO folio_relay USING (true);
--> statement-breakpoint
CREATE POLICY "outbox_events_relay_publish" ON "outbox_events" FOR UPDATE TO folio_relay USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "processed_events_relay_read" ON "processed_events" FOR SELECT TO folio_relay USING (true);
--> statement-breakpoint
CREATE POLICY "event_handler_failures_relay_read" ON "event_handler_failures" FOR SELECT TO folio_relay USING (true);
--> statement-breakpoint
GRANT SELECT ON "processed_events", "event_handler_failures" TO folio_relay;
--> statement-breakpoint
-- Not the payload: the relay only needs to know which event goes to which handler.
GRANT SELECT ("id", "workspace_id", "type", "version", "occurred_at", "status", "available_at", "lease_until", "publish_attempts", "published_at"),
  UPDATE ("status", "lease_until", "publish_attempts", "published_at") ON "outbox_events" TO folio_relay;
