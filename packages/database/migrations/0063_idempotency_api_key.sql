ALTER TABLE "idempotency_keys" DROP CONSTRAINT "idempotency_keys_scope_kind";--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_scope_kind" CHECK ("idempotency_keys"."scope_kind" in ('USER', 'MEMBERSHIP', 'API_KEY'));
--> statement-breakpoint
-- A key's results belong to its workspace, like a member's.
CREATE POLICY "idempotency_keys_api_key" ON "idempotency_keys" TO folio_app
  USING ("scope_kind" = 'API_KEY' AND "workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("scope_kind" = 'API_KEY' AND "workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
