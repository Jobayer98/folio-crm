CREATE TABLE "operator_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"operator_id" uuid,
	"operator_name" text NOT NULL,
	"operator_role" text,
	"action" text NOT NULL,
	"result" text NOT NULL,
	"resource_type" text,
	"resource_id" text,
	"resource_label" text,
	"business_id" uuid,
	"reason" text,
	"before" jsonb,
	"after" jsonb,
	"details" jsonb,
	"ip" "inet",
	"request_id" uuid,
	CONSTRAINT "operator_audit_logs_action_name" CHECK ("operator_audit_logs"."action" ~ '^[a-z]+(-[a-z]+)*[.][a-z]+(-[a-z]+)*$' and char_length("operator_audit_logs"."action") <= 80),
	CONSTRAINT "operator_audit_logs_result" CHECK ("operator_audit_logs"."result" in ('SUCCESS', 'FAILURE', 'DENIED')),
	CONSTRAINT "operator_audit_logs_reason" CHECK (char_length("operator_audit_logs"."reason") <= 500),
	CONSTRAINT "operator_audit_logs_size" CHECK (octet_length(coalesce("operator_audit_logs"."before"::text, '') || coalesce("operator_audit_logs"."after"::text, '') || coalesce("operator_audit_logs"."details"::text, '')) <= 32768)
);
--> statement-breakpoint
CREATE TABLE "operator_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"permissions" text[] NOT NULL,
	"built_in" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operator_roles_name_bounds" CHECK (char_length("operator_roles"."name") between 1 and 40 and "operator_roles"."name" = btrim("operator_roles"."name")),
	CONSTRAINT "operator_roles_description" CHECK (char_length("operator_roles"."description") <= 120),
	CONSTRAINT "operator_roles_permissions" CHECK (cardinality("operator_roles"."permissions") between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "operator_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"confirmed_at" timestamp with time zone,
	"code_failures" smallint DEFAULT 0 NOT NULL,
	"ip" "inet",
	"device" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operator_sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "operator_sessions_digest" CHECK ("operator_sessions"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "operator_sessions_expiry" CHECK ("operator_sessions"."expires_at" > "operator_sessions"."created_at"),
	CONSTRAINT "operator_sessions_code_failures" CHECK ("operator_sessions"."code_failures" between 0 and 3),
	CONSTRAINT "operator_sessions_device" CHECK (char_length("operator_sessions"."device") <= 300)
);
--> statement-breakpoint
CREATE TABLE "operator_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operator_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "operator_tokens_kind" CHECK ("operator_tokens"."kind" in ('INVITE', 'RESET')),
	CONSTRAINT "operator_tokens_digest" CHECK ("operator_tokens"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "operator_tokens_expiry" CHECK ("operator_tokens"."expires_at" > "operator_tokens"."created_at")
);
--> statement-breakpoint
CREATE TABLE "operators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"job_title" text,
	"password_hash" text,
	"role_id" uuid NOT NULL,
	"status" text DEFAULT 'INVITED' NOT NULL,
	"totp_key_version" integer,
	"totp_wrapped_key" "bytea",
	"totp_nonce" "bytea",
	"totp_ciphertext" "bytea",
	"totp_confirmed_at" timestamp with time zone,
	"totp_last_step" bigint,
	"failed_count" smallint DEFAULT 0 NOT NULL,
	"locked_at" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operators_email_unique" UNIQUE("email"),
	CONSTRAINT "operators_email_canonical" CHECK (octet_length("operators"."email") <= 254 and "operators"."email" = lower("operators"."email") and "operators"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
	CONSTRAINT "operators_name_bounds" CHECK (char_length("operators"."name") between 1 and 80 and "operators"."name" = btrim("operators"."name")),
	CONSTRAINT "operators_job_title" CHECK (char_length("operators"."job_title") between 1 and 80),
	CONSTRAINT "operators_password_hash_encoded" CHECK ("operators"."password_hash" ~ '^[$]argon2id[$]v=19[$]m=[0-9]+,t=[0-9]+,p=[0-9]+[$][A-Za-z0-9+/]+[$][A-Za-z0-9+/]+$'),
	CONSTRAINT "operators_status" CHECK ("operators"."status" in ('INVITED', 'ACTIVE', 'SUSPENDED')),
	CONSTRAINT "operators_active_password" CHECK ("operators"."status" <> 'ACTIVE' or "operators"."password_hash" is not null),
	CONSTRAINT "operators_totp_sealed" CHECK (num_nulls("operators"."totp_key_version", "operators"."totp_wrapped_key", "operators"."totp_nonce", "operators"."totp_ciphertext") in (0, 4)),
	CONSTRAINT "operators_totp_confirmed" CHECK ("operators"."totp_confirmed_at" is null or "operators"."totp_ciphertext" is not null),
	CONSTRAINT "operators_failed_count" CHECK ("operators"."failed_count" >= 0),
	CONSTRAINT "operators_preferences" CHECK (jsonb_typeof("operators"."preferences") = 'object' and octet_length("operators"."preferences"::text) <= 4096)
);
--> statement-breakpoint
ALTER TABLE "operator_audit_logs" ADD CONSTRAINT "operator_audit_logs_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_sessions" ADD CONSTRAINT "operator_sessions_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_tokens" ADD CONSTRAINT "operator_tokens_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operators" ADD CONSTRAINT "operators_role_id_operator_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."operator_roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operator_audit_logs_recent" ON "operator_audit_logs" USING btree ("occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "operator_audit_logs_operator" ON "operator_audit_logs" USING btree ("operator_id","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "operator_audit_logs_business" ON "operator_audit_logs" USING btree ("business_id","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "operator_audit_logs"."business_id" is not null;--> statement-breakpoint
CREATE INDEX "operator_audit_logs_action" ON "operator_audit_logs" USING btree ("action","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "operator_roles_name" ON "operator_roles" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "operator_sessions_operator" ON "operator_sessions" USING btree ("operator_id","created_at");--> statement-breakpoint
CREATE INDEX "operator_tokens_operator" ON "operator_tokens" USING btree ("operator_id","kind");--> statement-breakpoint
CREATE INDEX "operators_role" ON "operators" USING btree ("role_id");
--> statement-breakpoint
-- Rights. The console's role works with its own tables and nothing else; the application's role may only add log entries,
-- so that a change made by another module and its entry commit together. No role but the owner of the tables can change or
-- delete an entry.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'folio_operator') THEN
    RAISE EXCEPTION 'The database role folio_operator is missing.'
      USING HINT = 'Run infrastructure/postgres/operator-role.sql as the database administrator, then migrate again.';
  END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON "operators", "operator_roles", "operator_sessions", "operator_tokens", "operator_audit_logs" FROM folio_app;
--> statement-breakpoint
GRANT INSERT ON "operator_audit_logs" TO folio_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "operators" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "operator_roles", "operator_sessions", "operator_tokens" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT ON "operator_audit_logs" TO folio_operator;
--> statement-breakpoint
-- The console asks for its emails with events that belong to no workspace.
CREATE POLICY "outbox_events_operator_console" ON "outbox_events" FOR INSERT TO folio_operator
  WITH CHECK ("workspace_id" IS NULL AND "type" LIKE 'operator-console.%');
--> statement-breakpoint
GRANT INSERT ON "outbox_events" TO folio_operator;
--> statement-breakpoint
-- Built-in roles change with a release only.
CREATE FUNCTION "operator_roles_built_in"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'folio_operator' AND ((TG_OP <> 'INSERT' AND OLD."built_in") OR (TG_OP <> 'DELETE' AND NEW."built_in")) THEN
    RAISE EXCEPTION 'Built-in roles cannot be changed.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER "operator_roles_built_in" BEFORE INSERT OR UPDATE OR DELETE ON "operator_roles"
  FOR EACH ROW EXECUTE FUNCTION "operator_roles_built_in"();
--> statement-breakpoint
INSERT INTO "operator_roles" ("name", "description", "permissions", "built_in") VALUES
  ('Super Admin', 'Every platform permission. At least one active administrator must hold it.', ARRAY[
    'businesses.view', 'businesses.manage', 'businesses.suspend', 'users.view', 'users.manage', 'plans.view', 'plans.manage', 'plans.publish',
    'subscriptions.view', 'subscriptions.manage', 'billing.view', 'billing.refund', 'coupons.view', 'coupons.manage',
    'features.view', 'features.manage', 'integrations.view', 'integrations.manage', 'content.view', 'content.manage',
    'operations.view', 'operations.manage', 'support.view', 'support.manage', 'support.access', 'admins.view', 'admins.manage',
    'audit.view', 'settings.view', 'settings.manage', 'settings.security'], true),
  ('Support Admin', 'Helps businesses with accounts and tickets.', ARRAY[
    'businesses.view', 'users.view', 'users.manage', 'plans.view', 'subscriptions.view', 'coupons.view', 'features.view',
    'integrations.view', 'content.view', 'operations.view', 'support.view', 'support.manage', 'support.access', 'audit.view'], true),
  ('Billing Admin', 'Manages plans, subscriptions, payments and coupons.', ARRAY[
    'businesses.view', 'users.view', 'plans.view', 'plans.manage', 'plans.publish', 'subscriptions.view', 'subscriptions.manage',
    'billing.view', 'billing.refund', 'coupons.view', 'coupons.manage', 'support.view', 'support.manage', 'audit.view'], true),
  ('Operations Admin', 'Keeps integrations, jobs and webhooks running.', ARRAY[
    'businesses.view', 'users.view', 'features.view', 'features.manage', 'integrations.view', 'integrations.manage',
    'content.view', 'content.manage', 'operations.view', 'operations.manage', 'audit.view'], true),
  ('Security Admin', 'Controls administrators, sign-in policy and suspensions.', ARRAY[
    'businesses.view', 'businesses.suspend', 'users.view', 'users.manage', 'operations.view', 'admins.view', 'admins.manage',
    'audit.view', 'settings.view', 'settings.security'], true),
  ('Read-only Admin', 'Can look at everything and change nothing.', ARRAY[
    'businesses.view', 'users.view', 'plans.view', 'subscriptions.view', 'billing.view', 'coupons.view', 'features.view',
    'integrations.view', 'content.view', 'operations.view', 'support.view', 'admins.view', 'audit.view', 'settings.view'], true);
