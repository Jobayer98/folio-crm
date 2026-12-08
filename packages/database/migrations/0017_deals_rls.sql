-- M05-C02: row-level security, grants and the append-only history for deals (Sales §F, D64; Platform §2). The
-- policies fail closed when the workspace setting is absent or empty.
ALTER TABLE "deals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "deals_tenant" ON "deals" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "deal_contacts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "deal_contacts_tenant" ON "deal_contacts" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "deal_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "deal_history_tenant" ON "deal_history" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Archive never deletes a deal (REQ-SAL-005, BR-SAL-026). A deal's contact links are removed by removeDealContact, so
-- deal_contacts keeps DELETE. Erasure (M11) receives its rights in its own migration.
REVOKE DELETE, TRUNCATE ON "deals" FROM folio_app;
--> statement-breakpoint
REVOKE TRUNCATE ON "deal_contacts" FROM folio_app;
--> statement-breakpoint
-- BR-SAL-025 (D64): the application may only insert and read history entries.
REVOKE UPDATE, DELETE, TRUNCATE ON "deal_history" FROM folio_app;
--> statement-breakpoint
-- BR-SAL-025: and no role edits or removes one, the migration owner included. The workspace erasure purger (M11)
-- adapts this trigger for its own role when it is introduced.
CREATE FUNCTION "deal_history_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Deal history entries are never changed or removed.' USING ERRCODE = '42501', CONSTRAINT = 'deal_history_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "deal_history_append_only" BEFORE UPDATE OR DELETE ON "deal_history"
  FOR EACH ROW EXECUTE FUNCTION "deal_history_append_only"();
--> statement-breakpoint
CREATE TRIGGER "deal_history_no_truncate" BEFORE TRUNCATE ON "deal_history"
  FOR EACH STATEMENT EXECUTE FUNCTION "deal_history_append_only"();
