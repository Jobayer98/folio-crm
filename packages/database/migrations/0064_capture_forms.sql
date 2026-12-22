CREATE TABLE "capture_form_versions" (
	"workspace_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"fields" jsonb NOT NULL,
	"consent_text" text,
	"consent_required" boolean DEFAULT false NOT NULL,
	"success_message" text NOT NULL,
	"redirect_url" text,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capture_form_versions_pkey" PRIMARY KEY("workspace_id","source_id","version"),
	CONSTRAINT "capture_form_versions_version" CHECK ("capture_form_versions"."version" >= 1),
	CONSTRAINT "capture_form_versions_title" CHECK (char_length("capture_form_versions"."title") between 1 and 100 and "capture_form_versions"."title" !~ '^[[:space:]]|[[:space:]]$' and "capture_form_versions"."title" !~ '[[:cntrl:]]'),
	CONSTRAINT "capture_form_versions_fields" CHECK (jsonb_typeof("capture_form_versions"."fields") = 'array' and octet_length("capture_form_versions"."fields"::text) <= 40960),
	CONSTRAINT "capture_form_versions_consent" CHECK (char_length("capture_form_versions"."consent_text") between 1 and 1000 and ("capture_form_versions"."consent_text" is not null or not "capture_form_versions"."consent_required")),
	CONSTRAINT "capture_form_versions_success_message" CHECK (char_length("capture_form_versions"."success_message") between 1 and 500),
	CONSTRAINT "capture_form_versions_redirect_url" CHECK (char_length("capture_form_versions"."redirect_url") <= 2000 and "capture_form_versions"."redirect_url" like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "capture_forms" (
	"source_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"public_id" text NOT NULL,
	"public_id_hash" "bytea" NOT NULL,
	"allowed_origins" text[] DEFAULT '{}'::text[] NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capture_forms_tenant_key" UNIQUE("workspace_id","source_id"),
	CONSTRAINT "capture_forms_public_id_hash" UNIQUE("public_id_hash"),
	CONSTRAINT "capture_forms_public_id" CHECK ("capture_forms"."public_id" ~ '^[A-Za-z0-9_-]{22}$'),
	CONSTRAINT "capture_forms_public_id_hash_length" CHECK (octet_length("capture_forms"."public_id_hash") = 32),
	CONSTRAINT "capture_forms_allowed_origins" CHECK (cardinality("capture_forms"."allowed_origins") <= 10),
	CONSTRAINT "capture_forms_current_version" CHECK ("capture_forms"."current_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "lead_submissions" DROP CONSTRAINT "lead_submissions_rejection_code";--> statement-breakpoint
ALTER TABLE "capture_sources" ALTER COLUMN "connection_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "capture_sources" ADD COLUMN "kind" text DEFAULT 'CONNECTION' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD COLUMN "form_version" integer;--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD COLUMN "consent_given" boolean;--> statement-breakpoint
ALTER TABLE "capture_form_versions" ADD CONSTRAINT "capture_form_versions_form_fk" FOREIGN KEY ("workspace_id","source_id") REFERENCES "public"."capture_forms"("workspace_id","source_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_form_versions" ADD CONSTRAINT "capture_form_versions_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_forms" ADD CONSTRAINT "capture_forms_source_fk" FOREIGN KEY ("workspace_id","source_id") REFERENCES "public"."capture_sources"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_kind" CHECK ("capture_sources"."kind" in ('CONNECTION', 'FORM'));--> statement-breakpoint
ALTER TABLE "capture_sources" ADD CONSTRAINT "capture_sources_kind_connection" CHECK (("capture_sources"."kind" = 'CONNECTION') = ("capture_sources"."connection_id" is not null) and ("capture_sources"."kind" = 'CONNECTION' or "capture_sources"."external_form_id" is null));--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD CONSTRAINT "lead_submissions_form_version" CHECK ("lead_submissions"."form_version" >= 1);--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD CONSTRAINT "lead_submissions_rejection_code" CHECK ("lead_submissions"."rejection_code" in ('PATH_NOT_SCALAR', 'LAST_NAME_MISSING', 'EMAIL_OR_PHONE_MISSING', 'EMAIL_INVALID', 'PHONE_INVALID', 'FIELD_TOO_LONG', 'SOURCE_NOT_CONFIGURED', 'SOURCE_NOT_ACTIVE', 'PAYLOAD_NOT_JSON', 'SPAM_SUSPECTED', 'CONSENT_MISSING'));
--> statement-breakpoint
ALTER TABLE "capture_forms" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "capture_forms_tenant" ON "capture_forms" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "capture_forms" FROM folio_app;
--> statement-breakpoint
ALTER TABLE "capture_form_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "capture_form_versions_tenant" ON "capture_form_versions" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-ACQ-015: a saved version never changes; saving adds the next one.
REVOKE UPDATE, DELETE, TRUNCATE ON "capture_form_versions" FROM folio_app;
--> statement-breakpoint
-- A visitor's request names no workspace: it finds the form by the hash of its public ID. Like the webhook intake
-- view, this one runs as its owner and returns only the single row whose hash equals the transaction's setting, with
-- the columns the guard needs. A form of a workspace that is being erased does not answer.
CREATE VIEW "capture_form_targets" WITH (security_barrier) AS
  SELECT f."source_id", f."workspace_id", s."status" = 'ACTIVE' AND w."status" = 'ACTIVE' AS "active"
  FROM "capture_forms" f
  JOIN "capture_sources" s ON s."workspace_id" = f."workspace_id" AND s."id" = f."source_id"
  JOIN "workspaces" w ON w."id" = f."workspace_id"
  WHERE f."public_id_hash" = decode(NULLIF(current_setting('app.public_target_hash', true), ''), 'hex');
--> statement-breakpoint
REVOKE ALL ON "capture_form_targets" FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON "capture_form_targets" TO folio_app;
