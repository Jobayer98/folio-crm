CREATE TABLE "system_email_templates" (
	"key" text PRIMARY KEY NOT NULL,
	"draft_subject" text,
	"draft_body" text,
	"draft_by" uuid,
	"draft_at" timestamp with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_email_templates_key" CHECK ("system_email_templates"."key" ~ '^[a-z]+(-[a-z]+)*$' and char_length("system_email_templates"."key") <= 50),
	CONSTRAINT "system_email_templates_draft" CHECK (num_nonnulls("system_email_templates"."draft_subject", "system_email_templates"."draft_body", "system_email_templates"."draft_by", "system_email_templates"."draft_at") in (0, 4)),
	CONSTRAINT "system_email_templates_subject" CHECK ("system_email_templates"."draft_subject" is null or (char_length("system_email_templates"."draft_subject") between 1 and 150 and "system_email_templates"."draft_subject" !~ '[[:cntrl:]]')),
	CONSTRAINT "system_email_templates_body" CHECK ("system_email_templates"."draft_body" is null or char_length("system_email_templates"."draft_body") between 1 and 5000),
	CONSTRAINT "system_email_templates_version" CHECK ("system_email_templates"."version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "system_email_versions" (
	"key" text NOT NULL,
	"number" integer NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"note" text NOT NULL,
	"published_by" uuid NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_email_versions_key_number_pk" PRIMARY KEY("key","number"),
	CONSTRAINT "system_email_versions_number" CHECK ("system_email_versions"."number" >= 1),
	CONSTRAINT "system_email_versions_subject" CHECK (char_length("system_email_versions"."subject") between 1 and 150 and "system_email_versions"."subject" !~ '[[:cntrl:]]'),
	CONSTRAINT "system_email_versions_body" CHECK (char_length("system_email_versions"."body") between 1 and 5000),
	CONSTRAINT "system_email_versions_note" CHECK (char_length("system_email_versions"."note") between 1 and 120 and "system_email_versions"."note" !~ '[[:cntrl:]]')
);
--> statement-breakpoint
ALTER TABLE "system_email_versions" ADD CONSTRAINT "system_email_versions_key_system_email_templates_key_fk" FOREIGN KEY ("key") REFERENCES "public"."system_email_templates"("key") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
-- The application sends what is published. Drafts and who wrote them are the console's.
REVOKE ALL ON "system_email_templates", "system_email_versions" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ("key", "number", "subject", "body") ON "system_email_versions" TO folio_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "system_email_templates" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT ON "system_email_versions" TO folio_operator;
