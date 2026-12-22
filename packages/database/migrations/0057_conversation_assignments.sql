CREATE TABLE "conversation_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"from_membership_id" uuid,
	"to_membership_id" uuid,
	"actor_kind" text NOT NULL,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_assignments_actor" CHECK (("conversation_assignments"."actor_kind" = 'MEMBER' and "conversation_assignments"."actor_id" is not null) or ("conversation_assignments"."actor_kind" = 'SYSTEM' and "conversation_assignments"."actor_id" is null)),
	CONSTRAINT "conversation_assignments_change" CHECK ("conversation_assignments"."from_membership_id" is distinct from "conversation_assignments"."to_membership_id")
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind";--> statement-breakpoint
ALTER TABLE "conversation_assignments" ADD CONSTRAINT "conversation_assignments_conversation_fk" FOREIGN KEY ("workspace_id","conversation_id") REFERENCES "public"."conversations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_assignments" ADD CONSTRAINT "conversation_assignments_from_fk" FOREIGN KEY ("workspace_id","from_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_assignments" ADD CONSTRAINT "conversation_assignments_to_fk" FOREIGN KEY ("workspace_id","to_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_assignments" ADD CONSTRAINT "conversation_assignments_actor_fk" FOREIGN KEY ("workspace_id","actor_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_assignments_conversation" ON "conversation_assignments" USING btree ("workspace_id","conversation_id","at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_internal_note" CHECK ("messages"."visibility" = 'EXTERNAL' or ("messages"."author_membership_id" is not null and "messages"."external_message_id" is null and "messages"."status" is null));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind" CHECK ("notifications"."kind" in ('LEAD_ASSIGNED', 'DEAL_ASSIGNED', 'TASK_ASSIGNED', 'IMPORT_FINISHED', 'EXPORT_READY', 'INTEGRATION_ATTENTION', 'CONVERSATION_ASSIGNED', 'CONVERSATION_REPLY'));--> statement-breakpoint
-- Assignment history is tenant data like the conversation it belongs to.
ALTER TABLE "conversation_assignments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "conversation_assignments_tenant" ON "conversation_assignments" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
