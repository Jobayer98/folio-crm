CREATE TABLE "sales_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"subject_membership_id" uuid,
	"subject_team_id" uuid,
	"period_kind" text NOT NULL,
	"period_start" date NOT NULL,
	"metric" text NOT NULL,
	"amount" numeric(15, 2) NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "sales_targets_subject" CHECK (num_nonnulls("sales_targets"."subject_membership_id", "sales_targets"."subject_team_id") = 1),
	CONSTRAINT "sales_targets_period" CHECK (extract(day from "sales_targets"."period_start") = 1 and ("sales_targets"."period_kind" = 'MONTH' or ("sales_targets"."period_kind" = 'QUARTER' and extract(month from "sales_targets"."period_start") in (1, 4, 7, 10)))),
	CONSTRAINT "sales_targets_metric" CHECK ("sales_targets"."metric" in ('WON_VALUE', 'WON_COUNT')),
	CONSTRAINT "sales_targets_amount" CHECK ("sales_targets"."amount" > 0 and "sales_targets"."amount" < 10000000000000 and ("sales_targets"."metric" = 'WON_VALUE' or "sales_targets"."amount" = trunc("sales_targets"."amount"))),
	CONSTRAINT "sales_targets_version" CHECK ("sales_targets"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_member_fk" FOREIGN KEY ("workspace_id","subject_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_team_fk" FOREIGN KEY ("workspace_id","subject_team_id") REFERENCES "public"."teams"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_creator_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_targets_member" ON "sales_targets" USING btree ("workspace_id","period_kind","period_start","metric","subject_membership_id") WHERE "sales_targets"."subject_membership_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_targets_team" ON "sales_targets" USING btree ("workspace_id","period_kind","period_start","metric","subject_team_id") WHERE "sales_targets"."subject_team_id" is not null;
--> statement-breakpoint
ALTER TABLE "sales_targets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_targets_tenant" ON "sales_targets" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
REVOKE TRUNCATE ON "sales_targets" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "sales_targets_erasure" ON "sales_targets" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "sales_targets" TO folio_erasure;
