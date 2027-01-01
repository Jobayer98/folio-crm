-- "booking-pages.manage" is the first permission with a hyphen, and a custom role may hold it.
ALTER TABLE "custom_role_grants" DROP CONSTRAINT "custom_role_grants_permission";--> statement-breakpoint
ALTER TABLE "custom_role_grants" ADD CONSTRAINT "custom_role_grants_permission" CHECK ("custom_role_grants"."permission" ~ '^[a-z]+(-[a-z]+)*([.][a-z]+)+$');--> statement-breakpoint
CREATE TABLE "booking_addresses" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_addresses_slug_key" UNIQUE("slug"),
	CONSTRAINT "booking_addresses_slug" CHECK ("booking_addresses"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length("booking_addresses"."slug") <= 60)
);
--> statement-breakpoint
CREATE TABLE "booking_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_links_token_key" UNIQUE("token_hash"),
	CONSTRAINT "booking_links_token" CHECK (octet_length("booking_links"."token_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "booking_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"public_hash" "bytea" NOT NULL,
	"owner_membership_id" uuid,
	"owner_team_id" uuid,
	"meeting_types" jsonb NOT NULL,
	"active" boolean NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_pages_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "booking_pages_slug_key" UNIQUE("workspace_id","slug"),
	CONSTRAINT "booking_pages_public_hash_key" UNIQUE("public_hash"),
	CONSTRAINT "booking_pages_member_key" UNIQUE("workspace_id","owner_membership_id"),
	CONSTRAINT "booking_pages_team_key" UNIQUE("workspace_id","owner_team_id"),
	CONSTRAINT "booking_pages_owner" CHECK (num_nonnulls("booking_pages"."owner_membership_id", "booking_pages"."owner_team_id") = 1),
	CONSTRAINT "booking_pages_slug" CHECK ("booking_pages"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length("booking_pages"."slug") <= 60),
	CONSTRAINT "booking_pages_public_hash" CHECK (octet_length("booking_pages"."public_hash") = 32),
	CONSTRAINT "booking_pages_types" CHECK (jsonb_typeof("booking_pages"."meeting_types") = 'array' and octet_length("booking_pages"."meeting_types"::text) <= 65536),
	CONSTRAINT "booking_pages_version" CHECK ("booking_pages"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "booking_page_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "booking_type_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "booking_request_id" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "buffer_before_minutes" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "buffer_after_minutes" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_addresses" ADD CONSTRAINT "booking_addresses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_links" ADD CONSTRAINT "booking_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_links" ADD CONSTRAINT "booking_links_meeting_fk" FOREIGN KEY ("workspace_id","meeting_id") REFERENCES "public"."meetings"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_pages" ADD CONSTRAINT "booking_pages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_pages" ADD CONSTRAINT "booking_pages_member_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_pages" ADD CONSTRAINT "booking_pages_team_fk" FOREIGN KEY ("workspace_id","owner_team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_links_meeting" ON "booking_links" USING btree ("workspace_id","meeting_id");--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_booking_page_fk" FOREIGN KEY ("workspace_id","booking_page_id") REFERENCES "public"."booking_pages"("workspace_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_booking_request_once" ON "meetings" USING btree ("workspace_id","booking_request_id") WHERE "meetings"."booking_request_id" is not null;--> statement-breakpoint
CREATE INDEX "meetings_booking_page" ON "meetings" USING btree ("workspace_id","booking_page_id","organizer_membership_id","created_at") WHERE "meetings"."booking_page_id" is not null;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_booking_request" CHECK ("meetings"."booking_request_id" ~ '^[A-Za-z0-9_-]{22}$');--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_buffers" CHECK ("meetings"."buffer_before_minutes" between 0 and 60 and "meetings"."buffer_after_minutes" between 0 and 60);
--> statement-breakpoint
-- hand-written:
-- A deleted team's page goes with it, and the meetings booked there stay: only their page is cleared, never the workspace.
ALTER TABLE "meetings" DROP CONSTRAINT "meetings_booking_page_fk";
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_booking_page_fk" FOREIGN KEY ("workspace_id","booking_page_id") REFERENCES "public"."booking_pages"("workspace_id","id") ON DELETE SET NULL ("booking_page_id") ON UPDATE no action;
--> statement-breakpoint
-- Row-level security and grants. The policies fail closed when the workspace setting is absent or empty.
ALTER TABLE "booking_addresses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "booking_addresses_tenant" ON "booking_addresses" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "booking_addresses_erasure" ON "booking_addresses" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "booking_addresses" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "booking_pages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "booking_pages_tenant" ON "booking_pages" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "booking_pages_erasure" ON "booking_pages" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "booking_pages" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "booking_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "booking_links_tenant" ON "booking_links" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "booking_links_erasure" ON "booking_links" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "booking_links" TO folio_erasure;
--> statement-breakpoint
-- An address that was shared never changes, nor does what a visitor's link opens. A page is closed, not deleted.
REVOKE UPDATE, DELETE, TRUNCATE ON "booking_addresses", "booking_links" FROM folio_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "booking_pages" FROM folio_app;
--> statement-breakpoint
-- A visitor's request names no workspace: it finds the page by the hash of its address, and a booking by the hash of
-- the link's token. Both views run as their owner and return only the single row whose hash equals the transaction's
-- setting, with the columns the guard needs. A workspace that is being erased does not answer.
CREATE VIEW "booking_page_targets" WITH (security_barrier) AS
  SELECT p."id" AS "page_id", p."workspace_id", p."active"
  FROM "booking_pages" p
  JOIN "workspaces" w ON w."id" = p."workspace_id" AND w."status" = 'ACTIVE'
  WHERE p."public_hash" = decode(NULLIF(current_setting('app.public_target_hash', true), ''), 'hex');
--> statement-breakpoint
REVOKE ALL ON "booking_page_targets" FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON "booking_page_targets" TO folio_app;
--> statement-breakpoint
CREATE VIEW "booking_link_targets" WITH (security_barrier) AS
  SELECT l."meeting_id", l."workspace_id"
  FROM "booking_links" l
  JOIN "meetings" m ON m."workspace_id" = l."workspace_id" AND m."id" = l."meeting_id"
    AND m."status" = 'SCHEDULED' AND m."starts_at" > statement_timestamp()
  JOIN "workspaces" w ON w."id" = l."workspace_id" AND w."status" = 'ACTIVE'
  WHERE l."token_hash" = decode(NULLIF(current_setting('app.public_target_hash', true), ''), 'hex');
--> statement-breakpoint
REVOKE ALL ON "booking_link_targets" FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON "booking_link_targets" TO folio_app;
