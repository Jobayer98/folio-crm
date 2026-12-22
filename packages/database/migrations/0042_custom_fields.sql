CREATE TABLE "custom_field_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"help_text" text,
	"type" text NOT NULL,
	"number_scale" smallint,
	"option_set_id" uuid,
	"required" boolean DEFAULT false NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "custom_field_definitions_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "custom_field_definitions_key" UNIQUE("workspace_id","entity","key"),
	CONSTRAINT "custom_field_definitions_option_set" UNIQUE("workspace_id","option_set_id"),
	CONSTRAINT "custom_field_definitions_entity" CHECK ("custom_field_definitions"."entity" in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL')),
	CONSTRAINT "custom_field_definitions_type" CHECK ("custom_field_definitions"."type" in ('TEXT', 'LONG_TEXT', 'NUMBER', 'MONEY', 'DATE', 'BOOLEAN', 'SELECT', 'MULTI_SELECT', 'URL', 'EMAIL', 'PHONE')),
	CONSTRAINT "custom_field_definitions_key_shape" CHECK ("custom_field_definitions"."key" ~ '^[a-z][a-z0-9_]{0,39}$'),
	CONSTRAINT "custom_field_definitions_label" CHECK (char_length("custom_field_definitions"."label") between 1 and 60 and "custom_field_definitions"."label" !~ '^[[:space:]]|[[:space:]]$' and "custom_field_definitions"."label" !~ '[[:cntrl:]]'),
	CONSTRAINT "custom_field_definitions_help_text" CHECK (char_length("custom_field_definitions"."help_text") between 1 and 200),
	CONSTRAINT "custom_field_definitions_number_scale" CHECK (("custom_field_definitions"."type" = 'NUMBER') = ("custom_field_definitions"."number_scale" is not null) and ("custom_field_definitions"."number_scale" is null or "custom_field_definitions"."number_scale" between 0 and 6)),
	CONSTRAINT "custom_field_definitions_options" CHECK (("custom_field_definitions"."type" in ('SELECT', 'MULTI_SELECT')) = ("custom_field_definitions"."option_set_id" is not null)),
	CONSTRAINT "custom_field_definitions_position" CHECK ("custom_field_definitions"."position" >= 0),
	CONSTRAINT "custom_field_definitions_version" CHECK ("custom_field_definitions"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "custom_field_definitions" ADD CONSTRAINT "custom_field_definitions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_field_definitions" ADD CONSTRAINT "custom_field_definitions_option_set_fk" FOREIGN KEY ("workspace_id","option_set_id") REFERENCES "public"."option_sets"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_field_definitions" ADD CONSTRAINT "custom_field_definitions_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_definitions_active_label" ON "custom_field_definitions" USING btree ("workspace_id","entity",lower("label")) WHERE "custom_field_definitions"."archived_at" is null;--> statement-breakpoint
-- Row-level security for Customization (Customization §F; Platform §2), failing closed without a workspace.
ALTER TABLE "custom_field_definitions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "custom_field_definitions_tenant" ON "custom_field_definitions" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-CFG-003, BR-CFG-006: fields are archived, never deleted, so their keys are never reused.
REVOKE DELETE, TRUNCATE ON "custom_field_definitions" FROM folio_app;
