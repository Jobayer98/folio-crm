CREATE TABLE "channel_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"channel_type" text DEFAULT 'EMAIL' NOT NULL,
	"kind" text NOT NULL,
	"owner_membership_id" uuid,
	"address" text NOT NULL,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "channel_accounts_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "channel_accounts_channel_type" CHECK ("channel_accounts"."channel_type" in ('EMAIL')),
	CONSTRAINT "channel_accounts_kind" CHECK ("channel_accounts"."kind" in ('PERSONAL', 'SHARED')),
	CONSTRAINT "channel_accounts_kind_owner" CHECK (("channel_accounts"."kind" = 'PERSONAL' and "channel_accounts"."owner_membership_id" is not null) or ("channel_accounts"."kind" = 'SHARED' and "channel_accounts"."owner_membership_id" is null)),
	CONSTRAINT "channel_accounts_status" CHECK ("channel_accounts"."status" in ('ACTIVE', 'PAUSED', 'DISCONNECTED')),
	CONSTRAINT "channel_accounts_address" CHECK (char_length("channel_accounts"."address") between 3 and 254 and "channel_accounts"."address" = lower("channel_accounts"."address") and "channel_accounts"."address" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
	CONSTRAINT "channel_accounts_display_name" CHECK (char_length("channel_accounts"."display_name") between 1 and 100 and "channel_accounts"."display_name" !~ '^[[:space:]]|[[:space:]]$' and "channel_accounts"."display_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "channel_accounts_version_positive" CHECK ("channel_accounts"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "inbox_channels" (
	"workspace_id" uuid NOT NULL,
	"channel_account_id" uuid NOT NULL,
	"inbox_id" uuid NOT NULL,
	CONSTRAINT "inbox_channels_pkey" PRIMARY KEY("workspace_id","channel_account_id")
);
--> statement-breakpoint
CREATE TABLE "inbox_members" (
	"workspace_id" uuid NOT NULL,
	"inbox_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	CONSTRAINT "inbox_members_pkey" PRIMARY KEY("workspace_id","inbox_id","membership_id")
);
--> statement-breakpoint
CREATE TABLE "inboxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"team_id" uuid,
	"assignment_strategy" text DEFAULT 'UNASSIGNED' NOT NULL,
	"round_robin_cursor" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "inboxes_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "inboxes_name_bounds" CHECK (char_length("inboxes"."name") between 1 and 60 and "inboxes"."name" !~ '^[[:space:]]|[[:space:]]$' and "inboxes"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "inboxes_assignment_strategy" CHECK ("inboxes"."assignment_strategy" in ('UNASSIGNED', 'ROUND_ROBIN')),
	CONSTRAINT "inboxes_version_positive" CHECK ("inboxes"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "integration_connections" DROP CONSTRAINT "integration_connections_scope";--> statement-breakpoint
ALTER TABLE "integration_connections" ADD COLUMN "owner_membership_id" uuid;--> statement-breakpoint
ALTER TABLE "integration_oauth_states" ADD COLUMN "scope" text DEFAULT 'WORKSPACE' NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_accounts" ADD CONSTRAINT "channel_accounts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_accounts" ADD CONSTRAINT "channel_accounts_connection_fk" FOREIGN KEY ("workspace_id","connection_id") REFERENCES "public"."integration_connections"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_accounts" ADD CONSTRAINT "channel_accounts_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_channels" ADD CONSTRAINT "inbox_channels_account_fk" FOREIGN KEY ("workspace_id","channel_account_id") REFERENCES "public"."channel_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_channels" ADD CONSTRAINT "inbox_channels_inbox_fk" FOREIGN KEY ("workspace_id","inbox_id") REFERENCES "public"."inboxes"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_members" ADD CONSTRAINT "inbox_members_inbox_fk" FOREIGN KEY ("workspace_id","inbox_id") REFERENCES "public"."inboxes"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_members" ADD CONSTRAINT "inbox_members_membership_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inboxes" ADD CONSTRAINT "inboxes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inboxes" ADD CONSTRAINT "inboxes_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE SET NULL ("team_id") ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_accounts_connection_key" ON "channel_accounts" USING btree ("workspace_id","connection_id");--> statement-breakpoint
CREATE INDEX "channel_accounts_owner" ON "channel_accounts" USING btree ("workspace_id","owner_membership_id");--> statement-breakpoint
CREATE INDEX "inbox_channels_inbox" ON "inbox_channels" USING btree ("workspace_id","inbox_id");--> statement-breakpoint
CREATE INDEX "inbox_members_membership" ON "inbox_members" USING btree ("workspace_id","membership_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inboxes_name_unique" ON "inboxes" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_connections_owner" ON "integration_connections" USING btree ("workspace_id","owner_membership_id") WHERE "integration_connections"."owner_membership_id" is not null;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_scope_owner" CHECK (("integration_connections"."scope" = 'WORKSPACE' and "integration_connections"."owner_membership_id" is null) or ("integration_connections"."scope" = 'PERSONAL' and "integration_connections"."owner_membership_id" is not null));--> statement-breakpoint
ALTER TABLE "integration_oauth_states" ADD CONSTRAINT "integration_oauth_states_scope" CHECK ("integration_oauth_states"."scope" in ('WORKSPACE', 'PERSONAL'));
--> statement-breakpoint
-- A deleted team leaves its inboxes without a team: only "team_id" is cleared, never the workspace.
-- Row-level security for Communication (Conversations §F), failing closed without a workspace. Which accounts and
-- inboxes a member may see is the service's rule (BR-COM-006); these policies keep every workspace apart.
--> statement-breakpoint
ALTER TABLE "channel_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "channel_accounts_tenant" ON "channel_accounts" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "inboxes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "inboxes_tenant" ON "inboxes" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "inbox_channels" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "inbox_channels_tenant" ON "inbox_channels" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "inbox_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "inbox_members_tenant" ON "inbox_members" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
