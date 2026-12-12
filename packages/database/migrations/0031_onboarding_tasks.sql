ALTER TABLE "tasks" ALTER COLUMN "assignee_membership_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "source" text DEFAULT 'MANUAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "source_deal_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_deal_fk" FOREIGN KEY ("workspace_id","source_deal_id") REFERENCES "public"."deals"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_deal" UNIQUE("workspace_id","source_deal_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source" CHECK ("tasks"."source" in ('MANUAL', 'ONBOARDING'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_deal_set" CHECK (("tasks"."source" = 'ONBOARDING') = ("tasks"."source_deal_id" is not null));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_set" CHECK ("tasks"."assignee_membership_id" is not null or "tasks"."source" = 'ONBOARDING');