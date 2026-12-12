CREATE TABLE "reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"remind_at" timestamp with time zone NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'SCHEDULED' NOT NULL,
	"cancel_reason" text,
	"sent_at" timestamp with time zone,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminders_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "reminders_status" CHECK ("reminders"."status" in ('SCHEDULED', 'SENT', 'CANCELLED', 'FAILED')),
	CONSTRAINT "reminders_cancel_reason" CHECK (("reminders"."status" = 'CANCELLED') = ("reminders"."cancel_reason" is not null)),
	CONSTRAINT "reminders_cancel_reason_value" CHECK ("reminders"."cancel_reason" in ('member', 'reassigned', 'task_finished', 'assignee_inactive', 'target_not_visible')),
	CONSTRAINT "reminders_sent_at" CHECK (("reminders"."status" = 'SENT') = ("reminders"."sent_at" is not null)),
	CONSTRAINT "reminders_generation_positive" CHECK ("reminders"."generation" >= 1),
	CONSTRAINT "reminders_attempts" CHECK ("reminders"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reminders_task" ON "reminders" USING btree ("workspace_id","task_id");--> statement-breakpoint
CREATE INDEX "reminders_due" ON "reminders" USING btree ("status","remind_at") WHERE "reminders"."status" = 'SCHEDULED';