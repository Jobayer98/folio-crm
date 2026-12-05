CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_membership_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"changes" jsonb NOT NULL,
	"request_id" text,
	CONSTRAINT "audit_logs_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "audit_logs_actor_type" CHECK ("audit_logs"."actor_type" in ('MEMBER', 'SYSTEM')),
	CONSTRAINT "audit_logs_actor" CHECK (("audit_logs"."actor_type" = 'MEMBER') = ("audit_logs"."actor_membership_id" is not null)),
	CONSTRAINT "audit_logs_action" CHECK (char_length("audit_logs"."action") <= 100 and "audit_logs"."action" ~ '^[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*$'),
	CONSTRAINT "audit_logs_entity_type" CHECK (char_length("audit_logs"."entity_type") between 1 and 50 and "audit_logs"."entity_type" ~ '^[a-z]+(-[a-z]+)*$'),
	CONSTRAINT "audit_logs_changes" CHECK (jsonb_typeof("audit_logs"."changes") = 'object' and pg_column_size("audit_logs"."changes") <= 9216),
	CONSTRAINT "audit_logs_request_id" CHECK ("audit_logs"."request_id" ~ '^[A-Za-z0-9-]{8,64}$')
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_membership_fk" FOREIGN KEY ("workspace_id","actor_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_recent" ON "audit_logs" USING btree ("workspace_id","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_logs_record_history" ON "audit_logs" USING btree ("workspace_id","entity_type","entity_id","occurred_at" DESC NULLS LAST);