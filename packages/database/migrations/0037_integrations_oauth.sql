-- OAuth callbacks and per-provider routing (Integrations §F, §12). Both arrive before any workspace is known.
--
-- The callback consumes its state exactly once: this function marks the one unexpired, unused row whose hash the
-- caller presents and returns it, in one statement, so two callbacks with the same state cannot both succeed. Knowing
-- the hash means knowing the 256-bit state, which only the member's browser and the provider saw.
CREATE FUNCTION "integrations_consume_oauth_state"(state bytea)
  RETURNS TABLE (
    id uuid, workspace_id uuid, membership_id uuid, session_hash bytea, provider text, pkce_key_version integer,
    pkce_wrapped_key bytea, pkce_nonce bytea, pkce_ciphertext bytea, reauthorize_connection_id uuid
  )
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  UPDATE "integration_oauth_states" s SET "consumed_at" = statement_timestamp()
  WHERE s."state_hash" = state AND s."consumed_at" IS NULL AND s."expires_at" > statement_timestamp()
  RETURNING s."id", s."workspace_id", s."membership_id", s."session_hash", s."provider", s."pkce_key_version",
    s."pkce_wrapped_key", s."pkce_nonce", s."pkce_ciphertext", s."reauthorize_connection_id"
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "integrations_consume_oauth_state"(bytea) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "integrations_consume_oauth_state"(bytea) TO folio_app;
--> statement-breakpoint
-- A per-provider delivery finds its workspace through the account's one active route (BR-INT-005), by the hash of
-- `provider|external account ID`. It returns only the two IDs, never another workspace's other data.
CREATE FUNCTION "integrations_route_for"(route_key bytea)
  RETURNS TABLE (workspace_id uuid, connection_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT r."workspace_id", r."connection_id" FROM "integration_account_routes" r
  WHERE r."route_key_hash" = route_key AND r."status" = 'ACTIVE'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "integrations_route_for"(bytea) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "integrations_route_for"(bytea) TO folio_app;
--> statement-breakpoint
-- The daily purge removes OAuth states a day after they expire, under its own setting (Platform §9).
CREATE POLICY "integration_oauth_states_purge_read" ON "integration_oauth_states" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "expires_at" < statement_timestamp() - interval '1 day');
--> statement-breakpoint
CREATE POLICY "integration_oauth_states_purge_delete" ON "integration_oauth_states" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "expires_at" < statement_timestamp() - interval '1 day');
--> statement-breakpoint
-- Platform's ledger: an unresolved delivery that no workspace's route claims is recorded as REJECTED with the owner's
-- code. Like resolution, the one change goes through a function limited to the row the transaction names.
CREATE FUNCTION "platform_reject_inbound_delivery"(delivery uuid, code text) RETURNS boolean
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH changed AS (
    UPDATE "inbound_deliveries" SET "status" = 'REJECTED', "error_code" = code, "processed_at" = statement_timestamp()
    WHERE "id" = delivery
      AND "id" = NULLIF(current_setting('app.inbound_delivery_id', true), '')::uuid
      AND "workspace_id" IS NULL AND "status" = 'RECEIVED'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM changed)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "platform_reject_inbound_delivery"(uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "platform_reject_inbound_delivery"(uuid, text) TO folio_app;
