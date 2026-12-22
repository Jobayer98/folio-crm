CREATE TABLE "member_view_defaults" (
	"workspace_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"saved_view_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_view_defaults_pk" PRIMARY KEY("workspace_id","membership_id","entity")
);
--> statement-breakpoint
CREATE TABLE "saved_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"name" text NOT NULL,
	"filter" jsonb,
	"columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sort" jsonb,
	"visibility" text NOT NULL,
	"team_id" uuid,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "saved_views_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "saved_views_name" CHECK (char_length("saved_views"."name") between 1 and 60 and "saved_views"."name" !~ '^[[:space:]]|[[:space:]]$' and "saved_views"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "saved_views_entity" CHECK ("saved_views"."entity" in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL')),
	CONSTRAINT "saved_views_visibility" CHECK ("saved_views"."visibility" in ('PRIVATE', 'TEAM', 'WORKSPACE')),
	CONSTRAINT "saved_views_team" CHECK (("saved_views"."visibility" = 'TEAM') = ("saved_views"."team_id" is not null)),
	CONSTRAINT "saved_views_filter" CHECK ("saved_views"."filter" is null or (jsonb_typeof("saved_views"."filter") = 'object' and octet_length("saved_views"."filter"::text) <= 16384)),
	CONSTRAINT "saved_views_columns" CHECK (jsonb_typeof("saved_views"."columns") = 'array' and jsonb_array_length("saved_views"."columns") <= 20),
	CONSTRAINT "saved_views_sort" CHECK ("saved_views"."sort" is null or jsonb_typeof("saved_views"."sort") = 'object'),
	CONSTRAINT "saved_views_version" CHECK ("saved_views"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "member_view_defaults" ADD CONSTRAINT "member_view_defaults_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_view_defaults" ADD CONSTRAINT "member_view_defaults_view_fk" FOREIGN KEY ("workspace_id","saved_view_id") REFERENCES "public"."saved_views"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_view_defaults_view" ON "member_view_defaults" USING btree ("workspace_id","saved_view_id");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_views_name" ON "saved_views" USING btree ("workspace_id","created_by_membership_id","entity",lower("name"));--> statement-breakpoint
CREATE INDEX "saved_views_entity" ON "saved_views" USING btree ("workspace_id","entity");--> statement-breakpoint
-- Row-level security for Customization (Customization §F; Platform §2), failing closed without a workspace. Views and
-- defaults are deleted by their owners, so the app role keeps DELETE.
ALTER TABLE "saved_views" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "saved_views_tenant" ON "saved_views" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "member_view_defaults" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "member_view_defaults_tenant" ON "member_view_defaults" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
