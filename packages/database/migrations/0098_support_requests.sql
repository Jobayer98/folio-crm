CREATE TABLE "support_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"membership_id" uuid,
	"operator_id" uuid,
	"support_name" text,
	"internal" boolean DEFAULT false NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_messages_author" CHECK (("support_messages"."membership_id" is not null and "support_messages"."operator_id" is null and "support_messages"."support_name" is null and not "support_messages"."internal") or ("support_messages"."membership_id" is null and "support_messages"."operator_id" is not null and "support_messages"."support_name" is not null)),
	CONSTRAINT "support_messages_text" CHECK (char_length("support_messages"."text") between 1 and 2000)
);
--> statement-breakpoint
CREATE TABLE "support_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "support_requests_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1001 CACHE 1),
	"requester_membership_id" uuid NOT NULL,
	"category" text NOT NULL,
	"subject" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"priority" text DEFAULT 'NORMAL' NOT NULL,
	"assignee_id" uuid,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_membership_id" uuid,
	"last_support_name" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_requests_workspace_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "support_requests_category" CHECK ("support_requests"."category" in ('PROBLEM', 'HOW_TO', 'BILLING', 'ACCOUNT', 'OTHER')),
	CONSTRAINT "support_requests_subject" CHECK (char_length("support_requests"."subject") between 1 and 120 and "support_requests"."subject" !~ '[[:cntrl:]]'),
	CONSTRAINT "support_requests_status" CHECK ("support_requests"."status" in ('OPEN', 'PENDING', 'ON_HOLD', 'SOLVED', 'CLOSED')),
	CONSTRAINT "support_requests_priority" CHECK ("support_requests"."priority" in ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
	CONSTRAINT "support_requests_last" CHECK (num_nonnulls("support_requests"."last_membership_id", "support_requests"."last_support_name") = 1)
);
--> statement-breakpoint
ALTER TABLE "operator_notifications" DROP CONSTRAINT "operator_notifications_kind";--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_request_fk" FOREIGN KEY ("workspace_id","request_id") REFERENCES "public"."support_requests"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_member_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_assignee_id_operators_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_requester_fk" FOREIGN KEY ("workspace_id","requester_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_messages_request" ON "support_messages" USING btree ("workspace_id","request_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "support_requests_number" ON "support_requests" USING btree ("number");--> statement-breakpoint
CREATE INDEX "support_requests_workspace_latest" ON "support_requests" USING btree ("workspace_id","last_message_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "support_requests_updated" ON "support_requests" USING btree ("updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "support_requests_waiting" ON "support_requests" USING btree ("created_at") WHERE "support_requests"."status" = 'OPEN';--> statement-breakpoint
ALTER TABLE "operator_notifications" ADD CONSTRAINT "operator_notifications_kind" CHECK ("operator_notifications"."kind" in ('NEW_BUSINESS', 'PAYMENT_FAILED', 'BUSINESS_SUSPENDED', 'BUSINESS_REACTIVATED', 'INCIDENT', 'DEAD_JOB', 'WEEKLY_SUMMARY', 'UNASSIGNED_TICKET'));--> statement-breakpoint
-- A member sees their own requests; Owners and Admins see all of their workspace. Priority, assignee and the time of the
-- console's last change are not granted, and notes are not shown.
ALTER TABLE "support_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "support_requests" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ("id", "workspace_id", "number", "requester_membership_id", "category", "subject", "status", "last_message_at", "last_membership_id", "last_support_name", "version", "created_at") ON "support_requests" TO folio_app;
--> statement-breakpoint
GRANT INSERT ON "support_requests" TO folio_app;
--> statement-breakpoint
GRANT UPDATE ("status", "last_message_at", "last_membership_id", "last_support_name", "version", "updated_at") ON "support_requests" TO folio_app;
--> statement-breakpoint
CREATE POLICY "support_requests_tenant" ON "support_requests" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "support_requests_reader" ON "support_requests" AS RESTRICTIVE TO folio_app
  USING (EXISTS (
    SELECT FROM "workspace_memberships" m
    WHERE m."workspace_id" = "support_requests"."workspace_id" AND m."status" = 'ACTIVE'
      AND m."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND (m."id" = "support_requests"."requester_membership_id" OR m."role" IN ('OWNER', 'ADMIN'))));
--> statement-breakpoint
-- What the console decides starts at its default.
CREATE POLICY "support_requests_new" ON "support_requests" AS RESTRICTIVE FOR INSERT TO folio_app
  WITH CHECK ("status" = 'OPEN' AND "priority" = 'NORMAL' AND "assignee_id" IS NULL AND "last_support_name" IS NULL);
--> statement-breakpoint
CREATE POLICY "support_requests_operator" ON "support_requests" TO folio_operator USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, UPDATE ("status", "priority", "assignee_id", "last_message_at", "last_membership_id", "last_support_name", "version", "updated_at") ON "support_requests" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "support_requests_erasure" ON "support_requests" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "support_requests" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "support_messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "support_messages" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ("id", "workspace_id", "request_id", "membership_id", "support_name", "text", "created_at"), INSERT ON "support_messages" TO folio_app;
--> statement-breakpoint
-- The request itself has to be one that the member sees.
CREATE POLICY "support_messages_tenant" ON "support_messages" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND NOT "internal"
    AND EXISTS (SELECT FROM "support_requests" r WHERE r."workspace_id" = "support_messages"."workspace_id" AND r."id" = "support_messages"."request_id"))
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND NOT "internal" AND "operator_id" IS NULL
    AND EXISTS (SELECT FROM "support_requests" r WHERE r."workspace_id" = "support_messages"."workspace_id" AND r."id" = "support_messages"."request_id")
    AND EXISTS (SELECT FROM "workspace_memberships" m
      WHERE m."workspace_id" = "support_messages"."workspace_id" AND m."id" = "support_messages"."membership_id"
        AND m."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "support_messages_operator" ON "support_messages" TO folio_operator USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT ON "support_messages" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "support_messages_erasure" ON "support_messages" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "support_messages" TO folio_erasure;
