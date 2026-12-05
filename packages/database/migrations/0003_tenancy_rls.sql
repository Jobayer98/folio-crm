-- M03-C01: row-level security for Tenancy and Platform tables, with the context-keyed bootstrap policies of D31
-- (Platform specification §2). The app role owns no table and has no BYPASSRLS, so every policy applies to it.
-- Context comes only from transaction-local settings applied by the API's transaction helper:
--   app.workspace_id  ordinary workspace requests, and workspace creation (the new workspace's ID)
--   app.user_id       pre-membership operations only: list my workspaces, create a workspace
-- An absent or empty setting matches nothing, so every policy fails closed.

-- The erasure requester must be a membership of the same workspace. SET NULL on that column only, so the
-- erasure runner (M11) can delete memberships before the workspace row.
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_erasure_requester_fk"
  FOREIGN KEY ("id", "erasure_requested_by") REFERENCES "workspace_memberships" ("workspace_id", "id")
  ON DELETE SET NULL ("erasure_requested_by");
--> statement-breakpoint

ALTER TABLE "workspaces" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspaces_tenant" ON "workspaces" TO folio_app
  USING ("id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Bootstrap read: a user sees the workspaces where they hold an Active membership.
CREATE POLICY "workspaces_member_read" ON "workspaces" FOR SELECT TO folio_app
  USING (EXISTS (
    SELECT 1 FROM "workspace_memberships" m
    WHERE m."workspace_id" = "workspaces"."id"
      AND m."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND m."status" = 'ACTIVE'
  ));
--> statement-breakpoint

ALTER TABLE "workspace_memberships" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspace_memberships_tenant" ON "workspace_memberships" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Bootstrap read: a user sees only their own memberships, in any workspace.
CREATE POLICY "workspace_memberships_own_read" ON "workspace_memberships" FOR SELECT TO folio_app
  USING ("user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "idempotency_keys_membership" ON "idempotency_keys" TO folio_app
  USING ("scope_kind" = 'MEMBERSHIP' AND "workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("scope_kind" = 'MEMBERSHIP' AND "workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "idempotency_keys_user" ON "idempotency_keys" TO folio_app
  USING ("scope_kind" = 'USER' AND "scope_id" = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK ("scope_kind" = 'USER' AND "scope_id" = NULLIF(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint

-- Workspaces and memberships are removed only by workspace erasure (M11, a separate role). Idempotency
-- results are immutable; the M07 purge deletes them.
REVOKE DELETE ON "workspaces", "workspace_memberships" FROM folio_app;
--> statement-breakpoint
REVOKE UPDATE ON "idempotency_keys" FROM folio_app;
