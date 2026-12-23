CREATE TABLE "message_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"message_id" uuid,
	"file_id" uuid,
	"position" smallint DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"size" bigint NOT NULL,
	"external_id" text,
	"state" text NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"created_by_membership_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_attachments_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "message_attachments_name" CHECK (char_length("message_attachments"."name") between 1 and 200 and "message_attachments"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "message_attachments_size" CHECK ("message_attachments"."size" >= 0),
	CONSTRAINT "message_attachments_external_id" CHECK (char_length("message_attachments"."external_id") between 1 and 1024),
	CONSTRAINT "message_attachments_state" CHECK ("message_attachments"."state" in ('WAITING', 'STORED', 'REFUSED', 'TOO_LARGE', 'NO_ROOM', 'FAILED')),
	CONSTRAINT "message_attachments_file" CHECK ("message_attachments"."file_id" is null or "message_attachments"."state" = 'STORED'),
	CONSTRAINT "message_attachments_waiting" CHECK (("message_attachments"."state" = 'WAITING') = ("message_attachments"."next_attempt_at" is not null) and ("message_attachments"."state" <> 'WAITING' or "message_attachments"."external_id" is not null)),
	CONSTRAINT "message_attachments_attempts" CHECK ("message_attachments"."attempts" between 0 and 5),
	CONSTRAINT "message_attachments_source" CHECK (("message_attachments"."external_id" is null) = ("message_attachments"."created_by_membership_id" is not null) and ("message_attachments"."message_id" is not null or "message_attachments"."created_by_membership_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."messages"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_file_fk" FOREIGN KEY ("workspace_id","file_id") REFERENCES "public"."files"("workspace_id","id") ON DELETE SET NULL ("file_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_attachments_message" ON "message_attachments" USING btree ("workspace_id","message_id","position");--> statement-breakpoint
CREATE INDEX "message_attachments_of_file" ON "message_attachments" USING btree ("workspace_id","file_id") WHERE "message_attachments"."file_id" is not null;--> statement-breakpoint
CREATE INDEX "message_attachments_due" ON "message_attachments" USING btree ("next_attempt_at") WHERE "message_attachments"."state" = 'WAITING';--> statement-breakpoint
CREATE INDEX "message_attachments_drafts" ON "message_attachments" USING btree ("created_at") WHERE "message_attachments"."message_id" is null;
--> statement-breakpoint
ALTER TABLE "message_attachments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "message_attachments_tenant" ON "message_attachments" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The worker finds, across workspaces, attachments still to fetch and files added to emails that were never sent. It then
-- works on each one in that attachment's own workspace.
CREATE POLICY "message_attachments_job_read" ON "message_attachments" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'mail-attachments' AND ("state" = 'WAITING' OR "message_id" IS NULL));
--> statement-breakpoint
REVOKE TRUNCATE ON "message_attachments" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "message_attachments_erasure" ON "message_attachments" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "message_attachments" TO folio_erasure;
