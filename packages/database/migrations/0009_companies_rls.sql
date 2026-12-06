-- M04-C01: row-level security for companies (Customers §F; Platform §2). The policy fails closed when the workspace
-- setting is absent or empty, so a statement without tenant context sees and writes nothing.
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "companies_tenant" ON "companies" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Archive never deletes (REQ-CUS-005, Customers §F "no purge"). Companies are erased only with their workspace, by the
-- erasure role (M11), which receives DELETE in its own migration.
REVOKE DELETE, TRUNCATE ON "companies" FROM folio_app;
