CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "tags_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "tags_name" CHECK (char_length("tags"."name") between 1 and 40 and "tags"."name" !~ '^[[:space:]]|[[:space:]]$' and "tags"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "tags_color" CHECK ("tags"."color" in ('GRAY', 'BLUE', 'TEAL', 'GREEN', 'AMBER', 'RED', 'PURPLE', 'PINK')),
	CONSTRAINT "tags_version" CHECK ("tags"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "tag_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "tag_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "tag_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "tag_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tags_active_name" ON "tags" USING btree ("workspace_id",lower("name")) WHERE "tags"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "companies_tag_ids" ON "companies" USING gin ("tag_ids");--> statement-breakpoint
CREATE INDEX "contacts_tag_ids" ON "contacts" USING gin ("tag_ids");--> statement-breakpoint
CREATE INDEX "leads_tag_ids" ON "leads" USING gin ("tag_ids");--> statement-breakpoint
CREATE INDEX "deals_tag_ids" ON "deals" USING gin ("tag_ids");--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_tag_ids" CHECK (cardinality("companies"."tag_ids") <= 20);--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_tag_ids" CHECK (cardinality("contacts"."tag_ids") <= 20);--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_tag_ids" CHECK (cardinality("leads"."tag_ids") <= 20);--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_tag_ids" CHECK (cardinality("deals"."tag_ids") <= 20);--> statement-breakpoint
-- Row-level security for Customization (Customization §F; Platform §2), failing closed without a workspace.
ALTER TABLE "tags" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tags_tenant" ON "tags" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-CFG-009: tags are archived, never deleted.
REVOKE DELETE, TRUNCATE ON "tags" FROM folio_app;
