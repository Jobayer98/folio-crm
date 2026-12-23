CREATE TABLE "routing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"name" text NOT NULL,
	"condition" jsonb,
	"strategy" text NOT NULL,
	"member_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"team_id" uuid,
	"fallback_membership_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routing_rules_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "routing_rules_position" CHECK ("routing_rules"."position" between 1 and 50),
	CONSTRAINT "routing_rules_name" CHECK (char_length("routing_rules"."name") between 1 and 80 and "routing_rules"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "routing_rules_condition" CHECK (jsonb_typeof("routing_rules"."condition") = 'object' and octet_length("routing_rules"."condition"::text) <= 24576),
	CONSTRAINT "routing_rules_strategy" CHECK ("routing_rules"."strategy" in ('FIXED', 'ROUND_ROBIN', 'FEWEST_OPEN')),
	CONSTRAINT "routing_rules_people" CHECK (cardinality("routing_rules"."member_ids") <= 100 and case when "routing_rules"."strategy" = 'FIXED' then cardinality("routing_rules"."member_ids") = 1 and "routing_rules"."team_id" is null else (cardinality("routing_rules"."member_ids") > 0) <> ("routing_rules"."team_id" is not null) end)
);
--> statement-breakpoint
CREATE TABLE "routing_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"fallback_membership_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routing_settings_version" CHECK ("routing_settings"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "routing_states" (
	"workspace_id" uuid NOT NULL,
	"routing_rule_id" uuid NOT NULL,
	"last_membership_id" uuid,
	CONSTRAINT "routing_states_workspace_id_routing_rule_id_pk" PRIMARY KEY("workspace_id","routing_rule_id")
);
--> statement-breakpoint
ALTER TABLE "lead_submissions" DROP CONSTRAINT "lead_submissions_owner_applied";--> statement-breakpoint
ALTER TABLE "capture_sources" ADD COLUMN "owner_setting" text DEFAULT 'MEMBER' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD COLUMN "routing_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "routing_rules" ADD CONSTRAINT "routing_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_rules" ADD CONSTRAINT "routing_rules_fallback_fk" FOREIGN KEY ("workspace_id","fallback_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_rules" ADD CONSTRAINT "routing_rules_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_settings" ADD CONSTRAINT "routing_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_settings" ADD CONSTRAINT "routing_settings_fallback_fk" FOREIGN KEY ("workspace_id","fallback_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_states" ADD CONSTRAINT "routing_states_rule_fk" FOREIGN KEY ("workspace_id","routing_rule_id") REFERENCES "public"."routing_rules"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "routing_rules_order" ON "routing_rules" USING btree ("workspace_id","position");--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_owner_setting" CHECK ("capture_sources"."owner_setting" in ('MEMBER', 'ROUTING') and ("capture_sources"."owner_setting" = 'MEMBER' or "capture_sources"."default_owner_membership_id" is null));--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD CONSTRAINT "lead_submissions_routing_rule" CHECK ("lead_submissions"."owner_applied" = 'ROUTED' or "lead_submissions"."routing_rule_id" is null);--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD CONSTRAINT "lead_submissions_owner_applied" CHECK ("lead_submissions"."owner_applied" in ('DEFAULT_OWNER', 'UNASSIGNED', 'UNASSIGNED_INACTIVE_OWNER', 'ROUTED'));
--> statement-breakpoint
ALTER TABLE "routing_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "routing_settings_tenant" ON "routing_settings" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "routing_settings" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "routing_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "routing_rules_tenant" ON "routing_rules" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "routing_rules" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "routing_states" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "routing_states_tenant" ON "routing_states" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "routing_states" FROM folio_app;
