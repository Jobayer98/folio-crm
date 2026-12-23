CREATE TABLE "quote_share_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"token_hash" bytea NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_share_links_token" UNIQUE("token_hash"),
	CONSTRAINT "quote_share_links_token_size" CHECK (octet_length("quote_share_links"."token_hash") = 32),
	CONSTRAINT "quote_share_links_period" CHECK ("quote_share_links"."expires_at" > "quote_share_links"."created_at"),
	CONSTRAINT "quote_share_links_views" CHECK ("quote_share_links"."view_count" >= 0 and ("quote_share_links"."view_count" = 0) = ("quote_share_links"."last_viewed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "pdf_file_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "pdf_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "pdf_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_share_links" ADD CONSTRAINT "quote_share_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_share_links" ADD CONSTRAINT "quote_share_links_quote_fk" FOREIGN KEY ("workspace_id","quote_id") REFERENCES "public"."quotes"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_share_links" ADD CONSTRAINT "quote_share_links_creator_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_share_links_quote" ON "quote_share_links" USING btree ("workspace_id","quote_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_pdf_fk" FOREIGN KEY ("workspace_id","pdf_file_id") REFERENCES "public"."files"("workspace_id","id") ON DELETE SET NULL ("pdf_file_id") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quotes_pdf_due" ON "quotes" USING btree ("pdf_due_at") WHERE "quotes"."pdf_due_at" is not null;--> statement-breakpoint
CREATE INDEX "quotes_pdf_file" ON "quotes" USING btree ("workspace_id","pdf_file_id") WHERE "quotes"."pdf_file_id" is not null;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_pdf" CHECK (("quotes"."status" <> 'DRAFT' or ("quotes"."pdf_file_id" is null and "quotes"."pdf_due_at" is null)) and ("quotes"."pdf_file_id" is null or "quotes"."pdf_due_at" is null) and "quotes"."pdf_attempts" >= 0);
--> statement-breakpoint
ALTER TABLE "quote_share_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "quote_share_links_tenant" ON "quote_share_links" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- What a link opens, until when and who made it never change; it is revoked, not deleted.
REVOKE UPDATE, DELETE, TRUNCATE ON "quote_share_links" FROM folio_app;
--> statement-breakpoint
GRANT UPDATE ("revoked_at", "view_count", "last_viewed_at") ON "quote_share_links" TO folio_app;
--> statement-breakpoint
-- A visitor's request names no workspace: it finds the link by the hash of its token. The view runs as its owner and
-- returns only the single row whose hash equals the transaction's setting, with the columns the guard needs.
CREATE VIEW "quote_link_targets" WITH (security_barrier) AS
  SELECT l."id" AS "link_id", l."workspace_id",
    l."revoked_at" IS NULL AND l."expires_at" > statement_timestamp() AND w."status" = 'ACTIVE' AS "active"
  FROM "quote_share_links" l
  JOIN "workspaces" w ON w."id" = l."workspace_id"
  WHERE l."token_hash" = decode(NULLIF(current_setting('app.public_target_hash', true), ''), 'hex');
--> statement-breakpoint
REVOKE ALL ON "quote_link_targets" FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON "quote_link_targets" TO folio_app;
--> statement-breakpoint
-- BR-SOP-007: a version's PDF is set once. It is only ever cleared when its file is deleted, by a workspace's erasure.
CREATE FUNCTION "quotes_pdf_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."pdf_file_id" IS NULL AND NOT EXISTS (SELECT FROM "files" WHERE "workspace_id" = OLD."workspace_id" AND "id" = OLD."pdf_file_id") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'The PDF of a sent quote never changes.' USING ERRCODE = '23514', CONSTRAINT = 'quotes_pdf_immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "quotes_pdf_guard" BEFORE UPDATE ON "quotes" FOR EACH ROW
  WHEN (OLD."pdf_file_id" IS NOT NULL AND NEW."pdf_file_id" IS DISTINCT FROM OLD."pdf_file_id") EXECUTE FUNCTION "quotes_pdf_guard"();
--> statement-breakpoint
-- The worker finds, across workspaces, sent versions without their PDF. It then makes each in its own workspace.
CREATE POLICY "quotes_pdf_read" ON "quotes" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'quote-pdf' AND "pdf_due_at" IS NOT NULL);
--> statement-breakpoint
-- Versions sent before there were PDFs get theirs.
UPDATE "quotes" SET "pdf_due_at" = now() WHERE "status" <> 'DRAFT';
--> statement-breakpoint
CREATE POLICY "quote_share_links_erasure" ON "quote_share_links" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "quote_share_links" TO folio_erasure;
