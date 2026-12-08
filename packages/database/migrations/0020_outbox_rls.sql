-- M05-C04: row-level security and grants for the transactional outbox (Platform §7, §2). The application inserts
-- events in a producer's unit of work and reads them back under its workspace (consumers in M07 re-read the row under
-- RLS). The policy fails closed when the workspace setting is absent or empty. Global identity events (no workspace)
-- and the relay role `folio_relay`, with its cross-workspace policy, arrive with the relay in M07-C01.
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "outbox_events_tenant" ON "outbox_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A produced event never changes from the application: publishing is the relay's (M07), and the purge job removes
-- old rows (Platform §9, M07-C05). Each receives its rights in its own migration.
REVOKE UPDATE, DELETE, TRUNCATE ON "outbox_events" FROM folio_app;
