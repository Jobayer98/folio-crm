CREATE TABLE "scoring_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"rules" jsonb NOT NULL,
	"bands" jsonb NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"created_by_membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	"rescoring" boolean DEFAULT false NOT NULL,
	"rescore_cursor" uuid,
	"rescored_count" integer DEFAULT 0 NOT NULL,
	"rescore_total" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "scoring_models_version_once" UNIQUE("workspace_id","version"),
	CONSTRAINT "scoring_models_version" CHECK ("scoring_models"."version" >= 1),
	CONSTRAINT "scoring_models_status" CHECK ("scoring_models"."status" in ('DRAFT', 'ACTIVE', 'SUPERSEDED')),
	CONSTRAINT "scoring_models_activated" CHECK ("scoring_models"."status" = 'DRAFT' or "scoring_models"."activated_at" is not null),
	CONSTRAINT "scoring_models_rescoring" CHECK (not "scoring_models"."rescoring" or "scoring_models"."status" = 'ACTIVE'),
	CONSTRAINT "scoring_models_rules" CHECK (jsonb_typeof("scoring_models"."rules") = 'array' and jsonb_array_length("scoring_models"."rules") between 1 and 50 and octet_length("scoring_models"."rules"::text) <= 65536),
	CONSTRAINT "scoring_models_bands" CHECK (jsonb_typeof("scoring_models"."bands") = 'array' and jsonb_array_length("scoring_models"."bands") between 1 and 5),
	CONSTRAINT "scoring_models_progress" CHECK ("scoring_models"."rescored_count" >= 0 and "scoring_models"."rescore_total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "score" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "score_band" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "score_breakdown" jsonb;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "scored_version" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "scored_lead_version" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "scored_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "scoring_models" ADD CONSTRAINT "scoring_models_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scoring_models" ADD CONSTRAINT "scoring_models_created_by_fk" FOREIGN KEY ("workspace_id","created_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scoring_models_one_active" ON "scoring_models" USING btree ("workspace_id") WHERE "scoring_models"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "leads_score" ON "leads" USING btree ("workspace_id","score" DESC NULLS FIRST,"id");--> statement-breakpoint
CREATE INDEX "leads_unscored" ON "leads" USING btree ("workspace_id","updated_at") WHERE "leads"."archived_at" is null and "leads"."scored_lead_version" is distinct from "leads"."version";--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_score_bounds" CHECK ("leads"."score" between -1000 and 1000);--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_scored_together" CHECK (num_nonnulls("leads"."score", "leads"."score_breakdown", "leads"."scored_version", "leads"."scored_lead_version", "leads"."scored_at") in (0, 5) and ("leads"."score_band" is null or "leads"."score" is not null));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_score_breakdown" CHECK (jsonb_typeof("leads"."score_breakdown") = 'array' and jsonb_array_length("leads"."score_breakdown") <= 50);
--> statement-breakpoint
ALTER TABLE "scoring_models" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "scoring_models_tenant" ON "scoring_models" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- BR-LEA-022: a saved version's rules and bands never change; only its status and rescoring progress do.
REVOKE UPDATE, DELETE, TRUNCATE ON "scoring_models" FROM folio_app;
--> statement-breakpoint
GRANT UPDATE ("status", "activated_at", "rescoring", "rescore_cursor", "rescored_count", "rescore_total") ON "scoring_models" TO folio_app;
--> statement-breakpoint
-- The scoring job finds the workspaces that score their leads; it then works in each one's own context.
CREATE POLICY "scoring_models_job_read" ON "scoring_models" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'lead-scoring' AND "status" = 'ACTIVE');
