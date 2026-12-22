CREATE TABLE "custom_role_grants" (
	"workspace_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"permission" text NOT NULL,
	"scope" text,
	CONSTRAINT "custom_role_grants_pk" PRIMARY KEY("workspace_id","role_id","permission"),
	CONSTRAINT "custom_role_grants_scope" CHECK ("custom_role_grants"."scope" in ('OWN', 'TEAM', 'DEPARTMENT', 'ALL')),
	CONSTRAINT "custom_role_grants_permission" CHECK ("custom_role_grants"."permission" ~ '^[a-z]+([.][a-z]+)+$')
);
--> statement-breakpoint
CREATE TABLE "custom_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_by_membership_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_roles_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "custom_roles_name_bounds" CHECK (char_length("custom_roles"."name") between 1 and 40 and "custom_roles"."name" !~ '^[[:space:]]|[[:space:]]$' and "custom_roles"."name" !~ '[[:cntrl:]]'
        and lower("custom_roles"."name") not in ('owner', 'admin', 'manager', 'rep')),
	CONSTRAINT "custom_roles_description_bounds" CHECK (char_length("custom_roles"."description") <= 200 and "custom_roles"."description" !~ '[[:cntrl:]]'),
	CONSTRAINT "custom_roles_version" CHECK ("custom_roles"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "workspace_memberships" DROP CONSTRAINT "workspace_memberships_role";--> statement-breakpoint
ALTER TABLE "workspace_memberships" ADD COLUMN "custom_role_id" uuid;--> statement-breakpoint
ALTER TABLE "custom_role_grants" ADD CONSTRAINT "custom_role_grants_role_fk" FOREIGN KEY ("workspace_id","role_id") REFERENCES "public"."custom_roles"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_roles" ADD CONSTRAINT "custom_roles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "custom_roles_name_unique" ON "custom_roles" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_custom_role_fk" FOREIGN KEY ("workspace_id","custom_role_id") REFERENCES "public"."custom_roles"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_memberships_custom_role" ON "workspace_memberships" USING btree ("workspace_id","custom_role_id");--> statement-breakpoint
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_custom_role" CHECK (("workspace_memberships"."role" = 'CUSTOM') = ("workspace_memberships"."custom_role_id" is not null));--> statement-breakpoint
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_role" CHECK ("workspace_memberships"."role" in ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'CUSTOM'));--> statement-breakpoint
-- Row-level security for custom roles and their grants (Tenancy W1 database), failing closed without a workspace. Grants
-- are replaced as a whole on edit, and a role is deleted only when no member holds it (BR-TEN-036).
ALTER TABLE "custom_roles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "custom_roles_tenant" ON "custom_roles" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "custom_role_grants" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "custom_role_grants_tenant" ON "custom_role_grants" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
