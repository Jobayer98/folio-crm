CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"first_name" text,
	"last_name" text,
	"email" text,
	"normalized_email" text GENERATED ALWAYS AS (lower(email)) STORED,
	"phone" text,
	"job_title" text,
	"company_id" uuid,
	"owner_membership_id" uuid,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "contacts_first_name_bounds" CHECK (char_length("contacts"."first_name") between 1 and 200 and "contacts"."first_name" !~ '^[[:space:]]|[[:space:]]$' and "contacts"."first_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "contacts_last_name_bounds" CHECK (char_length("contacts"."last_name") between 1 and 200 and "contacts"."last_name" !~ '^[[:space:]]|[[:space:]]$' and "contacts"."last_name" !~ '[[:cntrl:]]'),
	CONSTRAINT "contacts_name_present" CHECK ("contacts"."first_name" is not null or "contacts"."last_name" is not null),
	CONSTRAINT "contacts_email_form" CHECK (octet_length("contacts"."email") <= 254 and "contacts"."email" ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'),
	CONSTRAINT "contacts_phone_e164" CHECK ("contacts"."phone" ~ '^\+[1-9][0-9]{1,14}$'),
	CONSTRAINT "contacts_job_title_bounds" CHECK (char_length("contacts"."job_title") between 1 and 200 and "contacts"."job_title" !~ '^[[:space:]]|[[:space:]]$' and "contacts"."job_title" !~ '[[:cntrl:]]'),
	CONSTRAINT "contacts_version" CHECK ("contacts"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."companies"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_email_active" ON "contacts" USING btree ("workspace_id","normalized_email") WHERE "contacts"."archived_at" is null and "contacts"."normalized_email" is not null;--> statement-breakpoint
CREATE INDEX "contacts_owner" ON "contacts" USING btree ("workspace_id","owner_membership_id","created_at","id");--> statement-breakpoint
CREATE INDEX "contacts_company" ON "contacts" USING btree ("workspace_id","company_id");--> statement-breakpoint
CREATE INDEX "contacts_phone" ON "contacts" USING btree ("workspace_id","phone") WHERE "contacts"."phone" is not null;