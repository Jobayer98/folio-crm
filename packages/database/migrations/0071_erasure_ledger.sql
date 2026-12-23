CREATE TABLE "erasure_ledger" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"requested_by_user_id" uuid,
	"requested_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"current_step" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	CONSTRAINT "erasure_ledger_step" CHECK (char_length("erasure_ledger"."current_step") between 1 and 100),
	CONSTRAINT "erasure_ledger_attempts" CHECK ("erasure_ledger"."attempts" >= 0),
	CONSTRAINT "erasure_ledger_code" CHECK ("erasure_ledger"."last_error_code" ~ '^[A-Za-z0-9_]{1,64}$')
);

--> statement-breakpoint
-- The erasure runner's rights (Platform §10). Its role reads and deletes the rows of the workspace named in the
-- transaction, and only while the ledger says that workspace's erasure has started and is not complete.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'folio_erasure') THEN
    RAISE EXCEPTION 'The database role folio_erasure is missing.'
      USING HINT = 'Run infrastructure/postgres/erasure-role.sql as the database administrator, then migrate again.';
  END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON "erasure_ledger" FROM folio_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "erasure_ledger" TO folio_erasure;
--> statement-breakpoint
-- Every table with a workspace. A table added later needs the same policy and grant in its own migration; a test in
-- packages/database/tests fails without them.
DO $$
DECLARE target regclass;
BEGIN
  FOR target IN
    SELECT c.oid::regclass FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attname = 'workspace_id' AND NOT a.attisdropped
      AND c.relname <> 'erasure_ledger'
  LOOP
    EXECUTE format($policy$
      CREATE POLICY %I ON %s TO folio_erasure
      USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
        AND EXISTS (SELECT FROM "erasure_ledger" l
          WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
      WITH CHECK (false)
      $policy$, left(trim(both '"' from target::text), 55) || '_erasure', target);
    EXECUTE format('GRANT SELECT, DELETE ON %s TO folio_erasure', target);
  END LOOP;
END $$;
--> statement-breakpoint
-- The runner finds the workspaces that are due, and locks, marks and at last deletes the one it works on.
CREATE POLICY "workspaces_erasure_read" ON "workspaces" FOR SELECT TO folio_erasure
  USING ("id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid OR ("status" = 'ERASURE_REQUESTED' AND "erasure_due_at" <= now()));
--> statement-breakpoint
CREATE POLICY "workspaces_erasure_mark" ON "workspaces" FOR UPDATE TO folio_erasure
  USING ("id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND "status" = 'ERASURE_REQUESTED');
--> statement-breakpoint
CREATE POLICY "workspaces_erasure_delete" ON "workspaces" FOR DELETE TO folio_erasure
  USING ("id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND "erasure_started_at" IS NOT NULL
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL));
--> statement-breakpoint
GRANT SELECT, DELETE, UPDATE ("status", "erasure_requested_at", "erasure_due_at", "erasure_started_at", "updated_at") ON "workspaces" TO folio_erasure;
--> statement-breakpoint
-- When it is done, the account that asked is told by an event that belongs to no workspace.
CREATE POLICY "outbox_events_erasure_notice" ON "outbox_events" FOR INSERT TO folio_erasure
  WITH CHECK ("workspace_id" IS NULL AND "type" LIKE 'identity.%');
--> statement-breakpoint
GRANT INSERT ON "outbox_events" TO folio_erasure;
--> statement-breakpoint
-- BR-SAL-025: history is still never changed, and only a workspace's erasure removes it.
CREATE OR REPLACE FUNCTION "deal_history_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'folio_erasure' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Deal history entries are never changed or removed.' USING ERRCODE = '42501', CONSTRAINT = 'deal_history_append_only';
END;
$$;
