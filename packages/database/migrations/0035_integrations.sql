CREATE TABLE "integration_account_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"external_account_id" text NOT NULL,
	"route_key_hash" "bytea" NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "integration_account_routes_status" CHECK ("integration_account_routes"."status" in ('ACTIVE', 'RELEASED')),
	CONSTRAINT "integration_account_routes_released_at" CHECK (("integration_account_routes"."status" = 'RELEASED') = ("integration_account_routes"."released_at" is not null)),
	CONSTRAINT "integration_account_routes_external_account_id" CHECK (char_length("integration_account_routes"."external_account_id") between 1 and 200),
	CONSTRAINT "integration_account_routes_hash" CHECK (octet_length("integration_account_routes"."route_key_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "integration_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"scope" text DEFAULT 'WORKSPACE' NOT NULL,
	"display_name" text NOT NULL,
	"external_account_id" text,
	"external_account_name" text,
	"granted_scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"intake_public_id" text,
	"intake_public_id_hash" "bytea",
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"status_reason" text,
	"ceiling" text[] NOT NULL,
	"grant_id" uuid,
	"provider_subscription_id" text,
	"created_by_membership_id" uuid NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_error_at" timestamp with time zone,
	"last_error_code" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "integration_connections_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "integration_connections_provider" CHECK ("integration_connections"."provider" ~ '^[a-z]+(-[a-z]+)*$' and char_length("integration_connections"."provider") <= 50),
	CONSTRAINT "integration_connections_scope" CHECK ("integration_connections"."scope" = 'WORKSPACE'),
	CONSTRAINT "integration_connections_display_name" CHECK (char_length("integration_connections"."display_name") between 1 and 100 and "integration_connections"."display_name" !~ '^[[:space:]]|[[:space:]]$' and "integration_connections"."display_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "integration_connections_external_account_id" CHECK (char_length("integration_connections"."external_account_id") between 1 and 200),
	CONSTRAINT "integration_connections_external_account_name" CHECK (char_length("integration_connections"."external_account_name") <= 200),
	CONSTRAINT "integration_connections_intake_id" CHECK ("integration_connections"."intake_public_id" ~ '^[A-Za-z0-9_-]{22}$'),
	CONSTRAINT "integration_connections_intake_pair" CHECK (("integration_connections"."intake_public_id" is null) = ("integration_connections"."intake_public_id_hash" is null)),
	CONSTRAINT "integration_connections_intake_hash" CHECK (octet_length("integration_connections"."intake_public_id_hash") = 32),
	CONSTRAINT "integration_connections_status" CHECK ("integration_connections"."status" in ('ACTIVE', 'ERROR', 'NEEDS_REAUTH', 'SUSPENDED', 'REVOKED')),
	CONSTRAINT "integration_connections_status_reason" CHECK ("integration_connections"."status_reason" ~ '^[A-Z][A-Z_]{0,49}$'),
	CONSTRAINT "integration_connections_last_error_code" CHECK ("integration_connections"."last_error_code" ~ '^[A-Z][A-Z_]{0,49}$'),
	CONSTRAINT "integration_connections_subscription" CHECK (char_length("integration_connections"."provider_subscription_id") between 1 and 200),
	CONSTRAINT "integration_connections_revoked_at" CHECK (("integration_connections"."status" = 'REVOKED') = ("integration_connections"."revoked_at" is not null)),
	CONSTRAINT "integration_connections_version_positive" CHECK ("integration_connections"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "integration_credentials" (
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"key_version" integer NOT NULL,
	"wrapped_key" "bytea" NOT NULL,
	"nonce" "bytea" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"expires_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_credentials_pkey" PRIMARY KEY("workspace_id","connection_id","purpose"),
	CONSTRAINT "integration_credentials_purpose" CHECK ("integration_credentials"."purpose" in ('oauth.access', 'oauth.refresh', 'webhook.signing-secret', 'webhook.signing-secret.previous', 'webhook.shared-key', 'webhook.shared-key.previous')),
	CONSTRAINT "integration_credentials_key_version" CHECK ("integration_credentials"."key_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "integration_oauth_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"session_hash" "bytea" NOT NULL,
	"provider" text NOT NULL,
	"state_hash" "bytea" NOT NULL,
	"pkce_key_version" integer,
	"pkce_wrapped_key" "bytea",
	"pkce_nonce" "bytea",
	"pkce_ciphertext" "bytea",
	"pending_key_version" integer,
	"pending_wrapped_key" "bytea",
	"pending_nonce" "bytea",
	"pending_ciphertext" "bytea",
	"reauthorize_connection_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "integration_oauth_states_hashes" CHECK (octet_length("integration_oauth_states"."state_hash") = 32 and octet_length("integration_oauth_states"."session_hash") = 32),
	CONSTRAINT "integration_oauth_states_pkce_sealed" CHECK (num_nulls("integration_oauth_states"."pkce_key_version", "integration_oauth_states"."pkce_wrapped_key", "integration_oauth_states"."pkce_nonce", "integration_oauth_states"."pkce_ciphertext") in (0, 4)),
	CONSTRAINT "integration_oauth_states_pending_sealed" CHECK (num_nulls("integration_oauth_states"."pending_key_version", "integration_oauth_states"."pending_wrapped_key", "integration_oauth_states"."pending_nonce", "integration_oauth_states"."pending_ciphertext") in (0, 4)),
	CONSTRAINT "integration_oauth_states_expiry" CHECK ("integration_oauth_states"."expires_at" > "integration_oauth_states"."created_at")
);
--> statement-breakpoint
CREATE TABLE "integration_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"requested_by_kind" text NOT NULL,
	"requested_by_id" uuid,
	"status" text DEFAULT 'QUEUED' NOT NULL,
	"cursor" jsonb,
	"received" integer DEFAULT 0 NOT NULL,
	"duplicates" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "integration_sync_runs_kind" CHECK ("integration_sync_runs"."kind" in ('BACKFILL', 'RECONCILE')),
	CONSTRAINT "integration_sync_runs_requested_by" CHECK ("integration_sync_runs"."requested_by_kind" in ('MEMBER', 'SYSTEM', 'INTEGRATION', 'AUTOMATION')),
	CONSTRAINT "integration_sync_runs_status" CHECK ("integration_sync_runs"."status" in ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
	CONSTRAINT "integration_sync_runs_cursor_size" CHECK (octet_length("integration_sync_runs"."cursor"::text) <= 4096),
	CONSTRAINT "integration_sync_runs_counters" CHECK ("integration_sync_runs"."received" >= 0 and "integration_sync_runs"."duplicates" >= 0 and "integration_sync_runs"."failed" >= 0),
	CONSTRAINT "integration_sync_runs_error_code" CHECK ("integration_sync_runs"."error_code" ~ '^[A-Z][A-Z_]{0,49}$')
);
--> statement-breakpoint
ALTER TABLE "integration_account_routes" ADD CONSTRAINT "integration_account_routes_connection_fk" FOREIGN KEY ("workspace_id","connection_id") REFERENCES "public"."integration_connections"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_credentials" ADD CONSTRAINT "integration_credentials_connection_fk" FOREIGN KEY ("workspace_id","connection_id") REFERENCES "public"."integration_connections"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_oauth_states" ADD CONSTRAINT "integration_oauth_states_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_oauth_states" ADD CONSTRAINT "integration_oauth_states_reauthorize_fk" FOREIGN KEY ("workspace_id","reauthorize_connection_id") REFERENCES "public"."integration_connections"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_sync_runs" ADD CONSTRAINT "integration_sync_runs_connection_fk" FOREIGN KEY ("workspace_id","connection_id") REFERENCES "public"."integration_connections"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_account_routes_active_key" ON "integration_account_routes" USING btree ("provider","external_account_id") WHERE "integration_account_routes"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "integration_account_routes_hash" ON "integration_account_routes" USING btree ("route_key_hash") WHERE "integration_account_routes"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "integration_account_routes_connection" ON "integration_account_routes" USING btree ("workspace_id","connection_id");--> statement-breakpoint
CREATE INDEX "integration_connections_provider_status" ON "integration_connections" USING btree ("workspace_id","provider","status");--> statement-breakpoint
CREATE INDEX "integration_connections_list" ON "integration_connections" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_connections_intake_hash_key" ON "integration_connections" USING btree ("intake_public_id_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_oauth_states_state_key" ON "integration_oauth_states" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "integration_oauth_states_expires" ON "integration_oauth_states" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_sync_runs_running" ON "integration_sync_runs" USING btree ("workspace_id","connection_id","kind") WHERE "integration_sync_runs"."status" = 'RUNNING';--> statement-breakpoint
CREATE INDEX "integration_sync_runs_connection" ON "integration_sync_runs" USING btree ("workspace_id","connection_id","created_at");--> statement-breakpoint
-- Row-level security and grants for Integrations (Integrations §F; Platform §2). Each policy fails closed when the
-- workspace setting is absent or empty. The context-keyed lookups for intake, account routes and OAuth callbacks are
-- added with the operations that use them.
ALTER TABLE "integration_connections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "integration_connections_tenant" ON "integration_connections" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A connection is revoked, never deleted, until the workspace's erasure.
REVOKE DELETE, TRUNCATE ON "integration_connections" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "integration_credentials" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Rotation and disconnect delete sealed values, so the app role keeps DELETE here.
CREATE POLICY "integration_credentials_tenant" ON "integration_credentials" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "integration_credentials" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "integration_account_routes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "integration_account_routes_tenant" ON "integration_account_routes" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A route is released, never deleted, so the history of who held an account stays.
REVOKE DELETE, TRUNCATE ON "integration_account_routes" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "integration_oauth_states" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "integration_oauth_states_tenant" ON "integration_oauth_states" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "integration_oauth_states" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "integration_sync_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "integration_sync_runs_tenant" ON "integration_sync_runs" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "integration_sync_runs" FROM folio_app;
