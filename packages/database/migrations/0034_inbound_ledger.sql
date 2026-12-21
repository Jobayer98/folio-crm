CREATE TABLE "inbound_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid,
	"source" text NOT NULL,
	"target_id" uuid,
	"external_id" text NOT NULL,
	"status" text DEFAULT 'RECEIVED' NOT NULL,
	"error_code" text,
	"payload" "bytea",
	"payload_expires_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"processed_at" timestamp with time zone,
	"attempts" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "inbound_deliveries_source" CHECK ("inbound_deliveries"."source" ~ '^[a-z]+([.-][a-z]+)*$' and char_length("inbound_deliveries"."source") <= 50),
	CONSTRAINT "inbound_deliveries_external_id" CHECK (char_length("inbound_deliveries"."external_id") between 1 and 200),
	CONSTRAINT "inbound_deliveries_status" CHECK ("inbound_deliveries"."status" in ('RECEIVED', 'PROCESSED', 'REJECTED', 'FAILED')),
	CONSTRAINT "inbound_deliveries_error" CHECK (("inbound_deliveries"."status" in ('REJECTED', 'FAILED')) = ("inbound_deliveries"."error_code" is not null)),
	CONSTRAINT "inbound_deliveries_error_code" CHECK ("inbound_deliveries"."error_code" ~ '^[A-Z][A-Z_]{0,49}$'),
	CONSTRAINT "inbound_deliveries_payload_size" CHECK (octet_length("inbound_deliveries"."payload") <= 262144),
	CONSTRAINT "inbound_deliveries_processed" CHECK (("inbound_deliveries"."status" = 'RECEIVED') = ("inbound_deliveries"."processed_at" is null)),
	CONSTRAINT "inbound_deliveries_attempts" CHECK ("inbound_deliveries"."attempts" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_deliveries_resolved_key" ON "inbound_deliveries" USING btree ("workspace_id","source","external_id") WHERE "inbound_deliveries"."workspace_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_deliveries_unresolved_key" ON "inbound_deliveries" USING btree ("source","external_id") WHERE "inbound_deliveries"."workspace_id" is null;--> statement-breakpoint
CREATE INDEX "inbound_deliveries_status" ON "inbound_deliveries" USING btree ("status","received_at");--> statement-breakpoint
CREATE INDEX "inbound_deliveries_payload_expiry" ON "inbound_deliveries" USING btree ("payload_expires_at") WHERE "inbound_deliveries"."payload" is not null;--> statement-breakpoint
-- Inbound ledger (B7). A resolved row belongs to its workspace. An unresolved one is written only by intake and read or
-- resolved only by a transaction naming that one row. Neither setting combines with another (the unit of work refuses).
ALTER TABLE "inbound_deliveries" ADD CONSTRAINT "inbound_deliveries_workspace_fk"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "inbound_deliveries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The workspace reads, records and processes its rows; it never deletes them (only the purge and erasure do).
CREATE POLICY "inbound_deliveries_tenant_read" ON "inbound_deliveries" FOR SELECT TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "inbound_deliveries_tenant_insert" ON "inbound_deliveries" FOR INSERT TO folio_app
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "inbound_deliveries_tenant_update" ON "inbound_deliveries" FOR UPDATE TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "inbound_deliveries_intake" ON "inbound_deliveries" FOR INSERT TO folio_app
  WITH CHECK ("workspace_id" IS NULL AND current_setting('app.system_job', true) = 'inbound-intake');
--> statement-breakpoint
CREATE POLICY "inbound_deliveries_own_read" ON "inbound_deliveries" FOR SELECT TO folio_app
  USING ("workspace_id" IS NULL AND "id" = NULLIF(current_setting('app.inbound_delivery_id', true), '')::uuid);
--> statement-breakpoint
-- Resolution sets the workspace once. PostgreSQL checks an updated row against the SELECT policies too, and a resolved
-- row must vanish from this context, so the one change goes through a function that only touches the row the
-- transaction names, and only while it is unresolved. Returns false when there is nothing to resolve.
CREATE FUNCTION "platform_resolve_inbound_delivery"(delivery uuid, workspace uuid) RETURNS boolean
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH changed AS (
    UPDATE "inbound_deliveries" SET "workspace_id" = workspace
    WHERE "id" = delivery
      AND "id" = NULLIF(current_setting('app.inbound_delivery_id', true), '')::uuid
      AND "workspace_id" IS NULL
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM changed)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "platform_resolve_inbound_delivery"(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "platform_resolve_inbound_delivery"(uuid, uuid) TO folio_app;
--> statement-breakpoint
REVOKE TRUNCATE ON "inbound_deliveries" FROM folio_app;
--> statement-breakpoint
-- Unresolved intake adds its one event without a workspace.
CREATE POLICY "outbox_events_inbound_intake" ON "outbox_events" FOR INSERT TO folio_app
  WITH CHECK ("workspace_id" IS NULL AND "type" = 'platform.inbound-received' AND current_setting('app.system_job', true) = 'inbound-intake');
--> statement-breakpoint
-- The daily purge, under its own setting, sees only expired rows of every workspace: it clears payloads past their
-- retention and deletes rows 30 days after receipt. The periods are enforced here too, as in 0032_purge_rls.sql.
CREATE POLICY "inbound_deliveries_purge_read" ON "inbound_deliveries" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired'
    AND ("payload_expires_at" < now() OR "received_at" < now() - interval '30 days'));
--> statement-breakpoint
CREATE POLICY "inbound_deliveries_purge_payload" ON "inbound_deliveries" FOR UPDATE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "payload_expires_at" < now())
  WITH CHECK (current_setting('app.system_job', true) = 'purge-expired' AND "payload" IS NULL);
--> statement-breakpoint
CREATE POLICY "inbound_deliveries_purge" ON "inbound_deliveries" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "received_at" < now() - interval '30 days');
