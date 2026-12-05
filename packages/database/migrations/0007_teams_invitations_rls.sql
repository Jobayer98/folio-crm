-- M03-C04: row-level security for teams, team members and invitations (Tenancy §F; Platform §2, D31).
-- Every policy fails closed when its setting is absent or empty.

ALTER TABLE "teams" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "teams_tenant" ON "teams" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "team_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "team_members_tenant" ON "team_members" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "invitations_tenant" ON "invitations" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Bootstrap lookup (D31, AC-PLT-006): an invitee's transaction sees only the one row whose hash it holds, and only
-- to read it. Consuming the invitation happens in a second transaction under that row's workspace context, so this
-- policy grants SELECT only (narrower than the Platform §2 table, which also allows UPDATE).
CREATE POLICY "invitations_token_lookup" ON "invitations" FOR SELECT TO folio_app
  USING ("token_hash" = NULLIF(current_setting('app.invitation_token_hash', true), ''));
--> statement-breakpoint

-- Invitations are kept for the life of the workspace (Tenancy §E retention); the erasure role (M11) deletes them.
-- Teams and team members keep the default DELETE grant: teams.manage deletes them (BR-TEN-019).
REVOKE DELETE, TRUNCATE ON "invitations" FROM folio_app;
