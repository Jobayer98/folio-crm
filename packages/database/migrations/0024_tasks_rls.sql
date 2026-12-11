-- Row-level security and grants for tasks (Engagement §F; Platform §2). The policy fails closed when the workspace
-- setting is absent or empty, so a statement without tenant context sees and writes nothing.
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tasks_tenant" ON "tasks" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Nobody deletes a task; it is completed or cancelled. Tasks are erased only with their workspace, by the erasure role,
-- which receives DELETE in its own migration.
REVOKE DELETE, TRUNCATE ON "tasks" FROM folio_app;
