-- M04-C03: row-level security for leads (Leads §F; Platform §2). The policy fails closed when the workspace setting
-- is absent or empty, so a statement without tenant context sees and writes nothing.
ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "leads_tenant" ON "leads" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Archive never deletes (REQ-LEA-005). Leads are erased only with their workspace, by the erasure role (M11), which
-- receives DELETE in its own migration.
REVOKE DELETE, TRUNCATE ON "leads" FROM folio_app;
