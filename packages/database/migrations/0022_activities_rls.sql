-- M06-C01: row-level security and grants for activities (Engagement §F; Platform §2). The policy fails closed when the
-- workspace setting is absent or empty, so a statement without tenant context sees and writes nothing.
ALTER TABLE "activities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "activities_tenant" ON "activities" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-ENG-012: nobody deletes an activity; Owner and Admin archive it. Activities are erased only with their workspace,
-- by the erasure role (M11), which receives DELETE in its own migration.
REVOKE DELETE, TRUNCATE ON "activities" FROM folio_app;
