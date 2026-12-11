CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"due_at" timestamp with time zone NOT NULL,
	"priority" text DEFAULT 'NORMAL' NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"lead_id" uuid,
	"contact_id" uuid,
	"company_id" uuid,
	"deal_id" uuid,
	"assignee_membership_id" uuid NOT NULL,
	"created_by_membership_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "tasks_one_target" CHECK (num_nonnulls("tasks"."lead_id", "tasks"."contact_id", "tasks"."company_id", "tasks"."deal_id") = 1),
	CONSTRAINT "tasks_priority" CHECK ("tasks"."priority" in ('LOW', 'NORMAL', 'HIGH')),
	CONSTRAINT "tasks_status" CHECK ("tasks"."status" in ('PENDING', 'COMPLETED', 'CANCELLED')),
	CONSTRAINT "tasks_completed_at" CHECK (("tasks"."status" = 'COMPLETED') = ("tasks"."completed_at" is not null)),
	CONSTRAINT "tasks_cancelled_at" CHECK (("tasks"."status" = 'CANCELLED') = ("tasks"."cancelled_at" is not null)),
	CONSTRAINT "tasks_title_bounds" CHECK (char_length("tasks"."title") between 1 and 200 and "tasks"."title" !~ '^[[:space:]]|[[:space:]]$' and "tasks"."title" !~ '[[:cntrl:]]'),
	CONSTRAINT "tasks_description_bounds" CHECK (char_length("tasks"."description") between 1 and 5000),
	CONSTRAINT "tasks_version_positive" CHECK ("tasks"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."companies"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deals"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_fk" FOREIGN KEY ("workspace_id","assignee_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_assignee_due" ON "tasks" USING btree ("workspace_id","assignee_membership_id","status","due_at","id");--> statement-breakpoint
CREATE INDEX "tasks_lead_due" ON "tasks" USING btree ("workspace_id","lead_id","due_at","id") WHERE "tasks"."lead_id" is not null;--> statement-breakpoint
CREATE INDEX "tasks_contact_due" ON "tasks" USING btree ("workspace_id","contact_id","due_at","id") WHERE "tasks"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "tasks_company_due" ON "tasks" USING btree ("workspace_id","company_id","due_at","id") WHERE "tasks"."company_id" is not null;--> statement-breakpoint
CREATE INDEX "tasks_deal_due" ON "tasks" USING btree ("workspace_id","deal_id","due_at","id") WHERE "tasks"."deal_id" is not null;