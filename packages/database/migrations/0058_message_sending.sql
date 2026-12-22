CREATE TABLE "message_delivery_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"event" text NOT NULL,
	"code" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_delivery_events_event" CHECK ("message_delivery_events"."event" in ('SENT', 'DELIVERED', 'BOUNCED', 'FAILED')),
	CONSTRAINT "message_delivery_events_code" CHECK (char_length("message_delivery_events"."code") between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "message_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"visibility" text NOT NULL,
	"owner_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "message_templates_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "message_templates_name" CHECK (char_length("message_templates"."name") between 1 and 60),
	CONSTRAINT "message_templates_subject" CHECK (char_length("message_templates"."subject") <= 200),
	CONSTRAINT "message_templates_body" CHECK (char_length("message_templates"."body") between 1 and 20000),
	CONSTRAINT "message_templates_visibility" CHECK ("message_templates"."visibility" in ('PERSONAL', 'SHARED'))
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "failure_code" text;--> statement-breakpoint
ALTER TABLE "message_delivery_events" ADD CONSTRAINT "message_delivery_events_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."messages"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_delivery_events_message" ON "message_delivery_events" USING btree ("workspace_id","message_id","at");--> statement-breakpoint
CREATE INDEX "message_templates_owner" ON "message_templates" USING btree ("workspace_id","owner_membership_id");--> statement-breakpoint
CREATE INDEX "messages_unsent" ON "messages" USING btree ("workspace_id","created_at") WHERE "messages"."status" in ('QUEUED', 'SENDING');--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_failure_code" CHECK (("messages"."status" is not distinct from 'FAILED') = ("messages"."failure_code" is not null) and char_length("messages"."failure_code") between 1 and 60);--> statement-breakpoint
-- What was sent, and the saved texts, are tenant data like the messages.
ALTER TABLE "message_delivery_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "message_delivery_events_tenant" ON "message_delivery_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "message_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "message_templates_tenant" ON "message_templates" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The sweep that queues lost sends again reads, across workspaces, only messages still waiting to be sent.
CREATE POLICY "messages_send_job" ON "messages" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'mail-send' AND "status" IN ('QUEUED', 'SENDING'));
