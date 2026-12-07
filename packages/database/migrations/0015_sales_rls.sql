-- M05-C01: row-level security, grants and invariants for pipelines and stages (Sales §F; Platform §2). The policies
-- fail closed when the workspace setting is absent or empty, so a statement without tenant context sees and writes
-- nothing.
ALTER TABLE "pipelines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "pipelines_tenant" ON "pipelines" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "pipeline_stages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "pipeline_stages_tenant" ON "pipeline_stages" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-SAL-026 (D64): pipelines and stages are archived, never deleted. They are erased only with their workspace, by
-- the erasure role (M11), which receives DELETE in its own migration.
REVOKE DELETE, TRUNCATE ON "pipelines" FROM folio_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "pipeline_stages" FROM folio_app;
--> statement-breakpoint
-- BR-SAL-010 (D64): a stage's category is fixed at creation, and a stage never moves to another pipeline or workspace,
-- whether or not deals or history reference it. The trigger applies to every role.
CREATE FUNCTION "pipeline_stages_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.category IS DISTINCT FROM OLD.category THEN
    RAISE EXCEPTION 'A stage''s category never changes.' USING ERRCODE = '23514', CONSTRAINT = 'pipeline_stages_category_fixed';
  END IF;
  IF NEW.pipeline_id IS DISTINCT FROM OLD.pipeline_id OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'A stage never moves to another pipeline.' USING ERRCODE = '23514', CONSTRAINT = 'pipeline_stages_pipeline_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "pipeline_stages_fixed" BEFORE UPDATE ON "pipeline_stages"
  FOR EACH ROW EXECUTE FUNCTION "pipeline_stages_fixed"();
--> statement-breakpoint
-- Sales §F: board positions are unique among a pipeline's active stages. Deferred to commit, so a reorder can shift
-- several stages in one transaction.
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_active_position"
  EXCLUDE USING btree ("workspace_id" WITH =, "pipeline_id" WITH =, "position" WITH =) WHERE ("archived_at" IS NULL)
  DEFERRABLE INITIALLY DEFERRED;
