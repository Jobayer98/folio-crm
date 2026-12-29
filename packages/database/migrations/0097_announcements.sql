CREATE TABLE "announcement_dismissals" (
	"workspace_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"announcement_id" uuid NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcement_dismissals_pk" PRIMARY KEY("workspace_id","membership_id","announcement_id")
);
--> statement-breakpoint
CREATE TABLE "announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"priority" text NOT NULL,
	"audience" text NOT NULL,
	"audience_ids" text[] NOT NULL,
	"state" text DEFAULT 'DRAFT' NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_title" CHECK (char_length("announcements"."title") between 1 and 70 and "announcements"."title" !~ '[[:cntrl:]]'),
	CONSTRAINT "announcements_message" CHECK (char_length("announcements"."message") between 1 and 240 and "announcements"."message" !~ '[[:cntrl:]]'),
	CONSTRAINT "announcements_priority" CHECK ("announcements"."priority" in ('INFO', 'IMPORTANT', 'CRITICAL')),
	CONSTRAINT "announcements_audience" CHECK (("announcements"."audience" = 'ALL' and cardinality("announcements"."audience_ids") = 0) or ("announcements"."audience" in ('BUSINESSES', 'PLANS') and cardinality("announcements"."audience_ids") between 1 and 200)),
	CONSTRAINT "announcements_state" CHECK ("announcements"."state" in ('DRAFT', 'ARCHIVED') or ("announcements"."state" = 'PUBLISHED' and "announcements"."starts_at" is not null)),
	CONSTRAINT "announcements_time" CHECK ("announcements"."ends_at" > "announcements"."starts_at"),
	CONSTRAINT "announcements_critical" CHECK ("announcements"."priority" <> 'CRITICAL' or "announcements"."ends_at" is null)
);
--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_member_fk" FOREIGN KEY ("workspace_id","membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_created_by_operators_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."operators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcements_start" ON "announcements" USING btree ("starts_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "announcements_published" ON "announcements" USING btree ("starts_at") WHERE "announcements"."state" = 'PUBLISHED';--> statement-breakpoint
-- A workspace sees what is published for it, while it is shown. Who else it is for, drafts and authors are the console's.
ALTER TABLE "announcements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "announcements" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ("id", "title", "message", "priority", "starts_at") ON "announcements" TO folio_app;
--> statement-breakpoint
CREATE POLICY "announcements_shown" ON "announcements" FOR SELECT TO folio_app
  USING ("state" = 'PUBLISHED' AND "starts_at" <= statement_timestamp() AND ("ends_at" IS NULL OR "ends_at" > statement_timestamp())
    AND NULLIF(current_setting('app.workspace_id', true), '') IS NOT NULL
    AND ("audience" = 'ALL'
      OR ("audience" = 'BUSINESSES' AND lower(current_setting('app.workspace_id', true)) = ANY ("audience_ids"))
      OR ("audience" = 'PLANS' AND EXISTS (
        SELECT FROM "subscriptions" s
        WHERE s."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND s."plan_code" = ANY ("announcements"."audience_ids")))));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "announcements" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "announcements_operator" ON "announcements" TO folio_operator USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "announcement_dismissals" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "announcement_dismissals_tenant" ON "announcement_dismissals" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "announcement_dismissals_owner" ON "announcement_dismissals" AS RESTRICTIVE TO folio_app
  USING (EXISTS (
    SELECT FROM "workspace_memberships" m
    WHERE m."workspace_id" = "announcement_dismissals"."workspace_id" AND m."id" = "announcement_dismissals"."membership_id"
      AND m."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "announcement_dismissals_erasure" ON "announcement_dismissals" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "announcement_dismissals" TO folio_erasure;
