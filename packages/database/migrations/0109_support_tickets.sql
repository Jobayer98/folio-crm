CREATE TABLE "ticket_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"type" text NOT NULL,
	"from" text,
	"to" text,
	"actor_kind" text NOT NULL,
	"actor_membership_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ticket_events_position" UNIQUE("workspace_id","ticket_id","position"),
	CONSTRAINT "ticket_events_position_positive" CHECK ("ticket_events"."position" >= 1),
	CONSTRAINT "ticket_events_type" CHECK ("ticket_events"."type" in ('CREATED', 'STATUS_CHANGED', 'ASSIGNED', 'TEAM_CHANGED', 'PRIORITY_CHANGED', 'CATEGORY_CHANGED', 'SUBJECT_CHANGED')),
	CONSTRAINT "ticket_events_values" CHECK (char_length("ticket_events"."from") <= 200 and char_length("ticket_events"."to") <= 200),
	CONSTRAINT "ticket_events_actor" CHECK ("ticket_events"."actor_kind" in ('MEMBER', 'CUSTOMER', 'SYSTEM') and ("ticket_events"."actor_kind" = 'MEMBER') = ("ticket_events"."actor_membership_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "ticket_inboxes" (
	"workspace_id" uuid NOT NULL,
	"inbox_id" uuid NOT NULL,
	"enabled" boolean NOT NULL,
	"enabled_at" timestamp with time zone,
	"default_priority" text DEFAULT 'NORMAL' NOT NULL,
	"team_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ticket_inboxes_pkey" PRIMARY KEY("workspace_id","inbox_id"),
	CONSTRAINT "ticket_inboxes_enabled_at" CHECK ("ticket_inboxes"."enabled" = ("ticket_inboxes"."enabled_at" is not null)),
	CONSTRAINT "ticket_inboxes_priority" CHECK ("ticket_inboxes"."default_priority" in ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
	CONSTRAINT "ticket_inboxes_version_positive" CHECK ("ticket_inboxes"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "ticket_number_sequences" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ticket_number_sequences_next_value" CHECK ("ticket_number_sequences"."next_value" >= 1)
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"subject" text NOT NULL,
	"requester_contact_id" uuid NOT NULL,
	"company_id" uuid,
	"priority" text DEFAULT 'NORMAL' NOT NULL,
	"category" text,
	"status" text DEFAULT 'NEW' NOT NULL,
	"assignee_membership_id" uuid,
	"team_id" uuid,
	"conversation_id" uuid,
	"previous_ticket_id" uuid,
	"first_responded_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "tickets_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "tickets_number" UNIQUE("workspace_id","number"),
	CONSTRAINT "tickets_number_positive" CHECK ("tickets"."number" >= 1),
	CONSTRAINT "tickets_subject" CHECK (char_length("tickets"."subject") between 1 and 200 and "tickets"."subject" !~ '^[[:space:]]|[[:space:]]$' and "tickets"."subject" !~ '[[:cntrl:]]'),
	CONSTRAINT "tickets_priority" CHECK ("tickets"."priority" in ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
	CONSTRAINT "tickets_status" CHECK ("tickets"."status" in ('NEW', 'OPEN', 'PENDING', 'RESOLVED', 'CLOSED')),
	CONSTRAINT "tickets_category_key" CHECK ("tickets"."category" ~ '^[A-Z0-9_]{1,40}$'),
	CONSTRAINT "tickets_resolved_at" CHECK (("tickets"."status" in ('RESOLVED', 'CLOSED')) = ("tickets"."resolved_at" is not null)),
	CONSTRAINT "tickets_closed_at" CHECK (("tickets"."status" = 'CLOSED') = ("tickets"."closed_at" is not null)),
	CONSTRAINT "tickets_not_its_own_previous" CHECK ("tickets"."previous_ticket_id" <> "tickets"."id"),
	CONSTRAINT "tickets_version_positive" CHECK ("tickets"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "option_sets" DROP CONSTRAINT "option_sets_purpose";--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_fk" FOREIGN KEY ("workspace_id","ticket_id") REFERENCES "public"."tickets"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_actor_fk" FOREIGN KEY ("workspace_id","actor_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_inboxes" ADD CONSTRAINT "ticket_inboxes_inbox_fk" FOREIGN KEY ("workspace_id","inbox_id") REFERENCES "public"."inboxes"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_inboxes" ADD CONSTRAINT "ticket_inboxes_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_number_sequences" ADD CONSTRAINT "ticket_number_sequences_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_requester_fk" FOREIGN KEY ("workspace_id","requester_contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."companies"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assignee_fk" FOREIGN KEY ("workspace_id","assignee_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_conversation_fk" FOREIGN KEY ("workspace_id","conversation_id") REFERENCES "public"."conversations"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_previous_fk" FOREIGN KEY ("workspace_id","previous_ticket_id") REFERENCES "public"."tickets"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_open_conversation" ON "tickets" USING btree ("workspace_id","conversation_id") WHERE "tickets"."conversation_id" is not null and "tickets"."status" <> 'CLOSED';--> statement-breakpoint
CREATE INDEX "tickets_conversation" ON "tickets" USING btree ("workspace_id","conversation_id","number");--> statement-breakpoint
CREATE INDEX "tickets_status_created" ON "tickets" USING btree ("workspace_id","status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tickets_assignee" ON "tickets" USING btree ("workspace_id","assignee_membership_id","status");--> statement-breakpoint
CREATE INDEX "tickets_team" ON "tickets" USING btree ("workspace_id","team_id","status");--> statement-breakpoint
CREATE INDEX "tickets_requester" ON "tickets" USING btree ("workspace_id","requester_contact_id");--> statement-breakpoint
CREATE INDEX "tickets_company" ON "tickets" USING btree ("workspace_id","company_id") WHERE "tickets"."company_id" is not null;--> statement-breakpoint
CREATE INDEX "tickets_previous" ON "tickets" USING btree ("workspace_id","previous_ticket_id") WHERE "tickets"."previous_ticket_id" is not null;--> statement-breakpoint
CREATE INDEX "tickets_resolved" ON "tickets" USING btree ("workspace_id","resolved_at") WHERE "tickets"."status" = 'RESOLVED';--> statement-breakpoint
ALTER TABLE "option_sets" ADD CONSTRAINT "option_sets_purpose" CHECK ("option_sets"."purpose" in ('LEAD_SOURCE', 'LIFECYCLE_STAGE', 'TICKET_CATEGORY'));--> statement-breakpoint
-- hand-written:
-- A deleted team, conversation or earlier ticket empties its own column only; the workspace stays.
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_team_fk";
--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE SET NULL ("team_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_conversation_fk";
--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_conversation_fk" FOREIGN KEY ("workspace_id","conversation_id") REFERENCES "public"."conversations"("workspace_id","id") ON DELETE SET NULL ("conversation_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_previous_fk";
--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_previous_fk" FOREIGN KEY ("workspace_id","previous_ticket_id") REFERENCES "public"."tickets"("workspace_id","id") ON DELETE SET NULL ("previous_ticket_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ticket_inboxes" DROP CONSTRAINT "ticket_inboxes_team_fk";
--> statement-breakpoint
ALTER TABLE "ticket_inboxes" ADD CONSTRAINT "ticket_inboxes_team_fk" FOREIGN KEY ("workspace_id","team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE SET NULL ("team_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tickets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tickets_tenant" ON "tickets" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Tickets are closed, never deleted.
REVOKE DELETE, TRUNCATE ON "tickets" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "tickets_erasure" ON "tickets" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "tickets" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "ticket_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "ticket_events_tenant" ON "ticket_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The history is only ever added to.
REVOKE UPDATE, DELETE, TRUNCATE ON "ticket_events" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "ticket_events_erasure" ON "ticket_events" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "ticket_events" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "ticket_number_sequences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "ticket_number_sequences_tenant" ON "ticket_number_sequences" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "ticket_number_sequences" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "ticket_number_sequences_erasure" ON "ticket_number_sequences" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "ticket_number_sequences" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "ticket_inboxes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "ticket_inboxes_tenant" ON "ticket_inboxes" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "ticket_inboxes" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "ticket_inboxes_erasure" ON "ticket_inboxes" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "ticket_inboxes" TO folio_erasure;
--> statement-breakpoint
-- The job that closes resolved tickets finds, across workspaces, only those that are resolved.
CREATE POLICY "tickets_close_job" ON "tickets" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'ticket-close' AND "status" = 'RESOLVED');
