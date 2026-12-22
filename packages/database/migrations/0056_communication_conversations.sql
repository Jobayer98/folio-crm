CREATE TABLE "channel_sync_states" (
	"workspace_id" uuid NOT NULL,
	"channel_account_id" uuid NOT NULL,
	"cursor" text,
	"last_success_at" timestamp with time zone,
	"last_error_code" text,
	"last_error_at" timestamp with time zone,
	"lag_seconds" integer,
	"next_reconcile_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_sync_states_pkey" PRIMARY KEY("workspace_id","channel_account_id"),
	CONSTRAINT "channel_sync_states_cursor" CHECK (octet_length("channel_sync_states"."cursor") between 1 and 2048),
	CONSTRAINT "channel_sync_states_error_code" CHECK ("channel_sync_states"."last_error_code" ~ '^[A-Z][A-Z_]{0,49}$'),
	CONSTRAINT "channel_sync_states_lag" CHECK ("channel_sync_states"."lag_seconds" >= 0)
);
--> statement-breakpoint
CREATE TABLE "conversation_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"contact_id" uuid,
	"lead_id" uuid,
	"company_id" uuid,
	"origin" text NOT NULL,
	"created_by_membership_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_links_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "conversation_links_one_record" CHECK (num_nonnulls("conversation_links"."contact_id", "conversation_links"."lead_id", "conversation_links"."company_id") = 1),
	CONSTRAINT "conversation_links_origin" CHECK ("conversation_links"."origin" in ('AUTO', 'MANUAL')),
	CONSTRAINT "conversation_links_manual_author" CHECK ("conversation_links"."origin" = 'AUTO' or "conversation_links"."created_by_membership_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "conversation_participants" (
	"workspace_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"address" text NOT NULL,
	"role" text NOT NULL,
	"display_name" text,
	CONSTRAINT "conversation_participants_pkey" PRIMARY KEY("workspace_id","conversation_id","address"),
	CONSTRAINT "conversation_participants_address" CHECK (char_length("conversation_participants"."address") between 3 and 254 and "conversation_participants"."address" = lower("conversation_participants"."address") and "conversation_participants"."address" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
	CONSTRAINT "conversation_participants_role" CHECK ("conversation_participants"."role" in ('FROM', 'TO', 'CC')),
	CONSTRAINT "conversation_participants_display_name" CHECK (char_length("conversation_participants"."display_name") between 1 and 200 and "conversation_participants"."display_name" !~ '[[:cntrl:]]')
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"channel_account_id" uuid NOT NULL,
	"inbox_id" uuid,
	"subject" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"matched" boolean NOT NULL,
	"assignee_membership_id" uuid,
	"last_message_at" timestamp with time zone NOT NULL,
	"external_thread_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "conversations_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "conversations_subject" CHECK (char_length("conversations"."subject") <= 500 and "conversations"."subject" !~ '[[:cntrl:]]'),
	CONSTRAINT "conversations_status" CHECK ("conversations"."status" in ('OPEN', 'PENDING', 'CLOSED')),
	CONSTRAINT "conversations_external_thread_id" CHECK (char_length("conversations"."external_thread_id") between 1 and 255),
	CONSTRAINT "conversations_version_positive" CHECK ("conversations"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"channel_account_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"visibility" text DEFAULT 'EXTERNAL' NOT NULL,
	"external_message_id" text,
	"rfc_message_id" text,
	"in_reply_to" text,
	"from_address" text,
	"from_name" text,
	"to_addresses" text[] DEFAULT '{}'::text[] NOT NULL,
	"cc_addresses" text[] DEFAULT '{}'::text[] NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body_html" text,
	"body_text" text DEFAULT '' NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"status" text,
	"author_membership_id" uuid,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "messages_direction" CHECK ("messages"."direction" in ('INBOUND', 'OUTBOUND')),
	CONSTRAINT "messages_visibility" CHECK ("messages"."visibility" in ('EXTERNAL', 'INTERNAL')),
	CONSTRAINT "messages_status" CHECK (("messages"."status" is null) or ("messages"."direction" = 'OUTBOUND' and "messages"."visibility" = 'EXTERNAL' and "messages"."status" in ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'FAILED'))),
	CONSTRAINT "messages_external_message_id" CHECK (char_length("messages"."external_message_id") between 1 and 255),
	CONSTRAINT "messages_rfc_message_id" CHECK (char_length("messages"."rfc_message_id") between 1 and 998),
	CONSTRAINT "messages_in_reply_to" CHECK (char_length("messages"."in_reply_to") between 1 and 998),
	CONSTRAINT "messages_from_address" CHECK (char_length("messages"."from_address") between 3 and 254 and "messages"."from_address" = lower("messages"."from_address") and "messages"."from_address" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
	CONSTRAINT "messages_from_name" CHECK (char_length("messages"."from_name") between 1 and 200),
	CONSTRAINT "messages_recipients" CHECK (cardinality("messages"."to_addresses") + cardinality("messages"."cc_addresses") <= 500),
	CONSTRAINT "messages_subject" CHECK (char_length("messages"."subject") <= 500),
	CONSTRAINT "messages_body_text" CHECK (octet_length("messages"."body_text") <= 1048576),
	CONSTRAINT "messages_body_html" CHECK (octet_length("messages"."body_html") <= 1048576)
);
--> statement-breakpoint
ALTER TABLE "channel_sync_states" ADD CONSTRAINT "channel_sync_states_account_fk" FOREIGN KEY ("workspace_id","channel_account_id") REFERENCES "public"."channel_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_links" ADD CONSTRAINT "conversation_links_conversation_fk" FOREIGN KEY ("workspace_id","conversation_id") REFERENCES "public"."conversations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_links" ADD CONSTRAINT "conversation_links_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_links" ADD CONSTRAINT "conversation_links_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_links" ADD CONSTRAINT "conversation_links_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."companies"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_links" ADD CONSTRAINT "conversation_links_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversation_fk" FOREIGN KEY ("workspace_id","conversation_id") REFERENCES "public"."conversations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_account_fk" FOREIGN KEY ("workspace_id","channel_account_id") REFERENCES "public"."channel_accounts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_inbox_fk" FOREIGN KEY ("workspace_id","inbox_id") REFERENCES "public"."inboxes"("workspace_id","id") ON DELETE SET NULL ("inbox_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_assignee_fk" FOREIGN KEY ("workspace_id","assignee_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_fk" FOREIGN KEY ("workspace_id","conversation_id") REFERENCES "public"."conversations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_account_fk" FOREIGN KEY ("workspace_id","channel_account_id") REFERENCES "public"."channel_accounts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_fk" FOREIGN KEY ("workspace_id","author_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_links_contact_key" ON "conversation_links" USING btree ("workspace_id","conversation_id","contact_id") WHERE "conversation_links"."contact_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_links_lead_key" ON "conversation_links" USING btree ("workspace_id","conversation_id","lead_id") WHERE "conversation_links"."lead_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_links_company_key" ON "conversation_links" USING btree ("workspace_id","conversation_id","company_id") WHERE "conversation_links"."company_id" is not null;--> statement-breakpoint
CREATE INDEX "conversation_links_contact" ON "conversation_links" USING btree ("workspace_id","contact_id") WHERE "conversation_links"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "conversation_links_lead" ON "conversation_links" USING btree ("workspace_id","lead_id") WHERE "conversation_links"."lead_id" is not null;--> statement-breakpoint
CREATE INDEX "conversation_links_company" ON "conversation_links" USING btree ("workspace_id","company_id") WHERE "conversation_links"."company_id" is not null;--> statement-breakpoint
CREATE INDEX "conversations_inbox_status" ON "conversations" USING btree ("workspace_id","inbox_id","status","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversations_account" ON "conversations" USING btree ("workspace_id","channel_account_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversations_thread" ON "conversations" USING btree ("workspace_id","channel_account_id","external_thread_id") WHERE "conversations"."external_thread_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "messages_external_key" ON "messages" USING btree ("workspace_id","channel_account_id","external_message_id") WHERE "messages"."external_message_id" is not null;--> statement-breakpoint
CREATE INDEX "messages_rfc" ON "messages" USING btree ("workspace_id","channel_account_id","rfc_message_id") WHERE "messages"."rfc_message_id" is not null;--> statement-breakpoint
CREATE INDEX "messages_conversation" ON "messages" USING btree ("workspace_id","conversation_id","sent_at");
--> statement-breakpoint
-- A deleted inbox leaves its conversations on their account: only "inbox_id" is cleared, never the workspace.
-- Row-level security for Communication (Conversations §F), failing closed without a workspace. Which conversations a
-- member may see is the service's rule (BR-COM-006); these policies keep every workspace apart.
--> statement-breakpoint
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "conversations_tenant" ON "conversations" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "conversation_participants" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "conversation_participants_tenant" ON "conversation_participants" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "conversation_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "conversation_links_tenant" ON "conversation_links" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "messages_tenant" ON "messages" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "channel_sync_states" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "channel_sync_states_tenant" ON "channel_sync_states" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The worker polls every active mailbox of every workspace. Under this setting, which only that work uses, the
-- application sees active mailbox accounts and no other row of any table.
CREATE POLICY "channel_accounts_sync_job" ON "channel_accounts" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'mailbox-sync' AND "status" = 'ACTIVE');
