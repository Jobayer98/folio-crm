CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"head_membership_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "departments_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "departments_name_bounds" CHECK (char_length("departments"."name") between 1 and 60 and "departments"."name" !~ '^[[:space:]]|[[:space:]]$' and "departments"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "departments_version" CHECK ("departments"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_head_fk" FOREIGN KEY ("workspace_id","head_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "departments_name_unique" ON "departments" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_department_fk" FOREIGN KEY ("workspace_id","department_id") REFERENCES "public"."departments"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "teams_department" ON "teams" USING btree ("workspace_id","department_id");
--> statement-breakpoint
-- Row-level security for departments (Tenancy W1 database; Platform §2), failing closed without a workspace. Deleting a
-- department keeps the default DELETE grant: `departments.manage` deletes one that has no teams (BR-TEN-034).
ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "departments_tenant" ON "departments" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);