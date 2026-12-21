-- Per-connection intake (Integrations §F, B6). The public endpoint finds a connection by the hash of its public ID
-- before any workspace is known. The view runs as its owner, so it is not filtered by the tenant policy; it returns
-- only the single row whose hash equals the transaction's `app.public_target_hash`, and only the columns the guard
-- needs. Without that setting it returns nothing. security_barrier stops a caller's predicates running before the
-- view's own condition.
CREATE VIEW "integration_intake_targets" WITH (security_barrier) AS
  SELECT "id", "workspace_id", "provider", "status"
  FROM "integration_connections"
  WHERE "intake_public_id_hash" = decode(NULLIF(current_setting('app.public_target_hash', true), ''), 'hex');
--> statement-breakpoint
REVOKE ALL ON "integration_intake_targets" FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON "integration_intake_targets" TO folio_app;
--> statement-breakpoint
-- Key rotation (B5) re-wraps sealed credentials of every workspace under its own setting, which never combines with
-- another. It reads and updates; it never inserts or deletes.
CREATE POLICY "integration_credentials_rewrap_read" ON "integration_credentials" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'secrets-rewrap');
--> statement-breakpoint
CREATE POLICY "integration_credentials_rewrap_update" ON "integration_credentials" FOR UPDATE TO folio_app
  USING (current_setting('app.system_job', true) = 'secrets-rewrap')
  WITH CHECK (current_setting('app.system_job', true) = 'secrets-rewrap');
