CREATE TABLE "support_access_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "support_access_requests_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1001 CACHE 1),
	"support_request_id" uuid,
	"operator_id" uuid NOT NULL,
	"operator_name" text NOT NULL,
	"scopes" text[] NOT NULL,
	"hours" smallint NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'PENDING_APPROVAL' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"denial_note" text,
	"ended_at" timestamp with time zone,
	"ended_by_membership_id" uuid,
	"ended_by_operator_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_access_requests_workspace_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "support_access_requests_name" CHECK (char_length("support_access_requests"."operator_name") between 1 and 80),
	CONSTRAINT "support_access_requests_scopes" CHECK ("support_access_requests"."scopes" <@ array['CONFIGURATION', 'INTEGRATIONS', 'JOBS', 'BILLING']::text[] and cardinality("support_access_requests"."scopes") between 1 and 4),
	CONSTRAINT "support_access_requests_hours" CHECK ("support_access_requests"."hours" in (1, 4, 24)),
	CONSTRAINT "support_access_requests_reason" CHECK (char_length("support_access_requests"."reason") between 15 and 400),
	CONSTRAINT "support_access_requests_state" CHECK ("support_access_requests"."state" in ('PENDING_APPROVAL', 'ACTIVE', 'DENIED', 'REVOKED')),
	CONSTRAINT "support_access_requests_note" CHECK ("support_access_requests"."denial_note" is null or ("support_access_requests"."state" = 'DENIED' and char_length("support_access_requests"."denial_note") between 1 and 200)),
	CONSTRAINT "support_access_requests_decision" CHECK (("support_access_requests"."decided_by" is null) = ("support_access_requests"."decided_at" is null) and ("support_access_requests"."state" = 'REVOKED' or ("support_access_requests"."state" = 'PENDING_APPROVAL') = ("support_access_requests"."decided_by" is null))),
	CONSTRAINT "support_access_requests_time" CHECK ("support_access_requests"."state" <> 'ACTIVE' or "support_access_requests"."expires_at" <= "support_access_requests"."decided_at" + make_interval(hours => "support_access_requests"."hours")),
	CONSTRAINT "support_access_requests_end" CHECK (("support_access_requests"."state" = 'REVOKED') = ("support_access_requests"."ended_at" is not null) and num_nonnulls("support_access_requests"."ended_by_membership_id", "support_access_requests"."ended_by_operator_id") = case when "support_access_requests"."state" = 'REVOKED' then 1 else 0 end)
);
--> statement-breakpoint
CREATE TABLE "support_access_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "support_access_views_scope" CHECK ("support_access_views"."scope" in ('CONFIGURATION', 'INTEGRATIONS', 'JOBS', 'BILLING'))
);
--> statement-breakpoint
ALTER TABLE "operator_notifications" DROP CONSTRAINT "operator_notifications_kind";--> statement-breakpoint
ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_ended_by_operator_id_operators_id_fk" FOREIGN KEY ("ended_by_operator_id") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_ticket_fk" FOREIGN KEY ("workspace_id","support_request_id") REFERENCES "public"."support_requests"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_decided_fk" FOREIGN KEY ("workspace_id","decided_by") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_ended_fk" FOREIGN KEY ("workspace_id","ended_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_views" ADD CONSTRAINT "support_access_views_request_fk" FOREIGN KEY ("workspace_id","request_id") REFERENCES "public"."support_access_requests"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "support_access_requests_number" ON "support_access_requests" USING btree ("number");--> statement-breakpoint
CREATE INDEX "support_access_requests_workspace_latest" ON "support_access_requests" USING btree ("workspace_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "support_access_requests_open" ON "support_access_requests" USING btree ("expires_at") WHERE "support_access_requests"."state" in ('PENDING_APPROVAL', 'ACTIVE');--> statement-breakpoint
CREATE INDEX "support_access_views_request" ON "support_access_views" USING btree ("workspace_id","request_id","viewed_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "operator_notifications" ADD CONSTRAINT "operator_notifications_kind" CHECK ("operator_notifications"."kind" in ('NEW_BUSINESS', 'PAYMENT_FAILED', 'BUSINESS_SUSPENDED', 'BUSINESS_REACTIVATED', 'INCIDENT', 'DEAD_JOB', 'WEEKLY_SUMMARY', 'UNASSIGNED_TICKET', 'DISPUTE', 'DISPUTE_DUE', 'ACCESS_DECISION'));--> statement-breakpoint
-- hand-written:
-- Only Owners see that Folio asked, and only they answer. The CRM's role can never add a request. It is not shown which
-- operator's account it was, only the name.
ALTER TABLE "support_access_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "support_access_requests" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ("id", "workspace_id", "number", "support_request_id", "operator_name", "scopes", "hours", "reason", "state", "expires_at", "decided_by", "decided_at", "denial_note", "ended_at", "ended_by_membership_id", "version", "created_at") ON "support_access_requests" TO folio_app;
--> statement-breakpoint
GRANT UPDATE ("state", "expires_at", "decided_by", "decided_at", "denial_note", "ended_at", "ended_by_membership_id", "version", "updated_at") ON "support_access_requests" TO folio_app;
--> statement-breakpoint
CREATE POLICY "support_access_requests_tenant" ON "support_access_requests" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "support_access_requests_owner" ON "support_access_requests" AS RESTRICTIVE TO folio_app
  USING (EXISTS (
    SELECT FROM "workspace_memberships" m
    WHERE m."workspace_id" = "support_access_requests"."workspace_id" AND m."status" = 'ACTIVE' AND m."role" = 'OWNER'
      AND m."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid));
--> statement-breakpoint
-- The console asks, withdraws and ends. It has no right to the columns of the decision, and what it changes can only end:
-- approving is not in its power, whatever its code does.
CREATE POLICY "support_access_requests_operator_read" ON "support_access_requests" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
CREATE POLICY "support_access_requests_operator_ask" ON "support_access_requests" FOR INSERT TO folio_operator
  WITH CHECK ("state" = 'PENDING_APPROVAL' AND "expires_at" <= now() + interval '7 days 1 minute');
--> statement-breakpoint
CREATE POLICY "support_access_requests_operator_end" ON "support_access_requests" FOR UPDATE TO folio_operator
  USING (true) WITH CHECK ("state" = 'REVOKED');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("state", "ended_at", "ended_by_operator_id", "version", "updated_at") ON "support_access_requests" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "support_access_requests_erasure" ON "support_access_requests" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "support_access_requests" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "support_access_views" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "support_access_views" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ON "support_access_views" TO folio_app;
--> statement-breakpoint
-- Who sees the request sees what was opened with it.
CREATE POLICY "support_access_views_tenant" ON "support_access_views" FOR SELECT TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "support_access_requests" r WHERE r."workspace_id" = "support_access_views"."workspace_id" AND r."id" = "support_access_views"."request_id"));
--> statement-breakpoint
CREATE POLICY "support_access_views_operator" ON "support_access_views" TO folio_operator USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT ON "support_access_views" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "support_access_views_erasure" ON "support_access_views" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "support_access_views" TO folio_erasure;
