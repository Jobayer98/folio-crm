CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"ceiling" text[] NOT NULL,
	"visibility" text NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "api_keys_name" CHECK (char_length("api_keys"."name") between 1 and 100 and "api_keys"."name" !~ '^[[:space:]]|[[:space:]]$' and "api_keys"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "api_keys_prefix" CHECK ("api_keys"."prefix" ~ '^[A-Za-z0-9]{8}$'),
	CONSTRAINT "api_keys_secret_hash" CHECK (octet_length("api_keys"."secret_hash") = 32),
	CONSTRAINT "api_keys_ceiling" CHECK (cardinality("api_keys"."ceiling") >= 1),
	CONSTRAINT "api_keys_visibility" CHECK ("api_keys"."visibility" in ('NONE', 'WORKSPACE')),
	CONSTRAINT "api_keys_lifetime" CHECK ("api_keys"."expires_at" > "api_keys"."created_at" and "api_keys"."expires_at" <= "api_keys"."created_at" + interval '366 days')
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_prefix_key" ON "api_keys" USING btree ("prefix");--> statement-breakpoint
CREATE INDEX "api_keys_list" ON "api_keys" USING btree ("workspace_id","created_at","id");
--> statement-breakpoint
ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "api_keys_tenant" ON "api_keys" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A public API request names no workspace: it finds its key by prefix, and sees that one row only.
CREATE POLICY "api_keys_by_prefix" ON "api_keys" FOR SELECT TO folio_app
  USING ("prefix" = NULLIF(current_setting('app.api_key_prefix', true), ''));
--> statement-breakpoint
-- Keys are revoked, never deleted, until the workspace's erasure.
REVOKE DELETE, TRUNCATE ON "api_keys" FROM folio_app;
