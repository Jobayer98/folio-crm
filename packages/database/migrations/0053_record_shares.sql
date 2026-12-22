CREATE TABLE "record_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"record_id" uuid NOT NULL,
	"grantee_membership_id" uuid,
	"grantee_team_id" uuid,
	"access" text NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_shares_entity" CHECK ("record_shares"."entity" in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL')),
	CONSTRAINT "record_shares_access" CHECK ("record_shares"."access" in ('READ', 'EDIT')),
	CONSTRAINT "record_shares_one_grantee" CHECK (("record_shares"."grantee_membership_id" is null) <> ("record_shares"."grantee_team_id" is null))
);
--> statement-breakpoint
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_member_fk" FOREIGN KEY ("workspace_id","grantee_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_team_fk" FOREIGN KEY ("workspace_id","grantee_team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "record_shares_member_unique" ON "record_shares" USING btree ("workspace_id","entity","record_id","grantee_membership_id") WHERE "record_shares"."grantee_membership_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "record_shares_team_unique" ON "record_shares" USING btree ("workspace_id","entity","record_id","grantee_team_id") WHERE "record_shares"."grantee_team_id" is not null;--> statement-breakpoint
CREATE INDEX "record_shares_member" ON "record_shares" USING btree ("workspace_id","grantee_membership_id","entity");--> statement-breakpoint
CREATE INDEX "record_shares_team" ON "record_shares" USING btree ("workspace_id","grantee_team_id","entity");--> statement-breakpoint
CREATE INDEX "record_shares_record" ON "record_shares" USING btree ("workspace_id","entity","record_id");
--> statement-breakpoint
-- Row-level security for record shares (Tenancy W1 database), failing closed without a workspace. A revoked or ended
-- share is deleted (BR-TEN-037); the audit log keeps who shared what.
ALTER TABLE "record_shares" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "record_shares_tenant" ON "record_shares" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
