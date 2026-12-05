-- M03-C03: audit_logs is append-only for the app role and isolated by workspace (Audit specification §F, §I).
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "audit_logs_tenant" ON "audit_logs" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- INSERT and SELECT only (REQ-AUD-003). The erasure role (M11) receives DELETE in its own migration.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM folio_app;
