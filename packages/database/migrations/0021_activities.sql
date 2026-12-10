CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"subject" text NOT NULL,
	"description" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"lead_id" uuid,
	"contact_id" uuid,
	"company_id" uuid,
	"deal_id" uuid,
	"author_membership_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activities_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "activities_one_target" CHECK (num_nonnulls("activities"."lead_id", "activities"."contact_id", "activities"."company_id", "activities"."deal_id") = 1),
	CONSTRAINT "activities_type" CHECK ("activities"."type" in ('CALL', 'EMAIL', 'MEETING', 'NOTE')),
	CONSTRAINT "activities_subject_bounds" CHECK (char_length("activities"."subject") between 1 and 200 and "activities"."subject" !~ '^[[:space:]]|[[:space:]]$' and "activities"."subject" !~ '[[:cntrl:]]'),
	CONSTRAINT "activities_description_bounds" CHECK (char_length("activities"."description") between 1 and 5000),
	CONSTRAINT "activities_version_positive" CHECK ("activities"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."companies"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deals"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_author_fk" FOREIGN KEY ("workspace_id","author_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activities_lead_timeline" ON "activities" USING btree ("workspace_id","lead_id","occurred_at" DESC NULLS LAST,"id") WHERE "activities"."lead_id" is not null and "activities"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "activities_contact_timeline" ON "activities" USING btree ("workspace_id","contact_id","occurred_at" DESC NULLS LAST,"id") WHERE "activities"."contact_id" is not null and "activities"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "activities_company_timeline" ON "activities" USING btree ("workspace_id","company_id","occurred_at" DESC NULLS LAST,"id") WHERE "activities"."company_id" is not null and "activities"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "activities_deal_timeline" ON "activities" USING btree ("workspace_id","deal_id","occurred_at" DESC NULLS LAST,"id") WHERE "activities"."deal_id" is not null and "activities"."archived_at" is null;