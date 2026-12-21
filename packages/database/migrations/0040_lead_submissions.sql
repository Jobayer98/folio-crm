CREATE TABLE "lead_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"external_submission_id" text NOT NULL,
	"submitted_at" timestamp with time zone,
	"received_at" timestamp with time zone NOT NULL,
	"mapping_version" integer,
	"outcome" text NOT NULL,
	"lead_id" uuid,
	"rejection_code" text,
	"rejection_field" text,
	"owner_applied" text NOT NULL,
	"duplicate_lead_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"duplicate_contact_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"attribution" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_test" boolean DEFAULT false NOT NULL,
	"consent_text_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_submissions_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "lead_submissions_once" UNIQUE("workspace_id","source_id","external_submission_id"),
	CONSTRAINT "lead_submissions_external_id" CHECK (char_length("lead_submissions"."external_submission_id") between 1 and 200),
	CONSTRAINT "lead_submissions_outcome" CHECK ("lead_submissions"."outcome" in ('CREATED', 'REJECTED')),
	CONSTRAINT "lead_submissions_owner_applied" CHECK ("lead_submissions"."owner_applied" in ('DEFAULT_OWNER', 'UNASSIGNED', 'UNASSIGNED_INACTIVE_OWNER')),
	CONSTRAINT "lead_submissions_rejection_code" CHECK ("lead_submissions"."rejection_code" in ('PATH_NOT_SCALAR', 'LAST_NAME_MISSING', 'EMAIL_OR_PHONE_MISSING', 'EMAIL_INVALID', 'PHONE_INVALID', 'FIELD_TOO_LONG', 'SOURCE_NOT_CONFIGURED', 'SOURCE_NOT_ACTIVE', 'PAYLOAD_NOT_JSON')),
	CONSTRAINT "lead_submissions_rejection_field" CHECK ("lead_submissions"."rejection_field" ~ '^[A-Za-z][A-Za-z.]{0,63}$'),
	CONSTRAINT "lead_submissions_outcome_fields" CHECK (("lead_submissions"."outcome" = 'CREATED' and "lead_submissions"."lead_id" is not null and "lead_submissions"."rejection_code" is null and "lead_submissions"."rejection_field" is null)
        or ("lead_submissions"."outcome" = 'REJECTED' and "lead_submissions"."lead_id" is null and "lead_submissions"."rejection_code" is not null)),
	CONSTRAINT "lead_submissions_mapping_version" CHECK ("lead_submissions"."mapping_version" >= 1),
	CONSTRAINT "lead_submissions_duplicates" CHECK (cardinality("lead_submissions"."duplicate_lead_ids") <= 5 and cardinality("lead_submissions"."duplicate_contact_ids") <= 5),
	CONSTRAINT "lead_submissions_attribution" CHECK (jsonb_typeof("lead_submissions"."attribution") = 'object' and octet_length("lead_submissions"."attribution"::text) <= 4096),
	CONSTRAINT "lead_submissions_consent" CHECK (char_length("lead_submissions"."consent_text_ref") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD CONSTRAINT "lead_submissions_source_fk" FOREIGN KEY ("workspace_id","source_id") REFERENCES "public"."capture_sources"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_submissions" ADD CONSTRAINT "lead_submissions_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_submissions_lead" ON "lead_submissions" USING btree ("workspace_id","lead_id");--> statement-breakpoint
CREATE INDEX "lead_submissions_source" ON "lead_submissions" USING btree ("workspace_id","source_id","received_at" DESC NULLS LAST,"id");--> statement-breakpoint
-- Row-level security and grants for submissions (Acquisition §F; Platform §2), failing closed without a workspace.
ALTER TABLE "lead_submissions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lead_submissions_tenant" ON "lead_submissions" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A submission is a record of what happened: written once, removed only by the workspace's erasure.
REVOKE UPDATE, DELETE, TRUNCATE ON "lead_submissions" FROM folio_app;
