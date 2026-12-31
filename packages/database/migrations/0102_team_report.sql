CREATE TABLE "lead_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"owner_membership_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_entity";--> statement-breakpoint
ALTER TABLE "lead_assignments" ADD CONSTRAINT "lead_assignments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_assignments" ADD CONSTRAINT "lead_assignments_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_assignments" ADD CONSTRAINT "lead_assignments_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_assignments_owner" ON "lead_assignments" USING btree ("workspace_id","owner_membership_id","assigned_at");--> statement-breakpoint
CREATE INDEX "lead_assignments_lead" ON "lead_assignments" USING btree ("workspace_id","lead_id");--> statement-breakpoint
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_entity" CHECK ("export_jobs"."entity" in ('COMPANY', 'CONTACT', 'DEAL', 'LEAD', 'TEAM_REPORT'));--> statement-breakpoint
-- hand-written:
ALTER TABLE "lead_assignments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lead_assignments_tenant" ON "lead_assignments" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- What happened stays: the app only adds and reads.
REVOKE UPDATE, DELETE, TRUNCATE ON "lead_assignments" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "lead_assignments_erasure" ON "lead_assignments" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "lead_assignments" TO folio_erasure;
--> statement-breakpoint
-- Earlier assignments, once, from the audit log: a creation names the owner, a reassignment the old and the new one.
INSERT INTO "lead_assignments" ("workspace_id", "lead_id", "owner_membership_id", "assigned_at")
  SELECT a."workspace_id", l."id", m."id", a."occurred_at"
  FROM "audit_logs" a
  JOIN "leads" l ON l."workspace_id" = a."workspace_id" AND l."id" = a."entity_id"
  JOIN "workspace_memberships" m ON m."workspace_id" = a."workspace_id"
    AND m."id"::text = CASE a."action"
      WHEN 'lead.created' THEN a."changes" ->> 'ownerMembershipId'
      ELSE a."changes" -> 'ownerMembershipId' ->> 'new'
    END
  WHERE a."entity_type" = 'lead' AND a."action" IN ('lead.created', 'lead.reassigned');
--> statement-breakpoint
-- A lead whose owner the log does not explain counts as assigned when it was created.
INSERT INTO "lead_assignments" ("workspace_id", "lead_id", "owner_membership_id", "assigned_at")
  SELECT l."workspace_id", l."id", l."owner_membership_id", l."created_at"
  FROM "leads" l
  WHERE l."owner_membership_id" IS NOT NULL AND NOT EXISTS (
    SELECT FROM "lead_assignments" a
    WHERE a."workspace_id" = l."workspace_id" AND a."lead_id" = l."id" AND a."owner_membership_id" = l."owner_membership_id"
  );
