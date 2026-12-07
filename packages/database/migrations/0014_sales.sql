CREATE TABLE "pipeline_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"probability" smallint NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipeline_stages_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "pipeline_stages_pipeline_key" UNIQUE("workspace_id","pipeline_id","id"),
	CONSTRAINT "pipeline_stages_name_bounds" CHECK (char_length("pipeline_stages"."name") between 1 and 100 and "pipeline_stages"."name" !~ '^[[:space:]]|[[:space:]]$' and "pipeline_stages"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "pipeline_stages_category" CHECK ("pipeline_stages"."category" in ('OPEN', 'WON', 'LOST')),
	CONSTRAINT "pipeline_stages_probability" CHECK (("pipeline_stages"."category" = 'WON' and "pipeline_stages"."probability" = 100) or ("pipeline_stages"."category" = 'LOST' and "pipeline_stages"."probability" = 0) or ("pipeline_stages"."category" = 'OPEN' and "pipeline_stages"."probability" between 0 and 100)),
	CONSTRAINT "pipeline_stages_position_positive" CHECK ("pipeline_stages"."position" >= 1)
);
--> statement-breakpoint
CREATE TABLE "pipelines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipelines_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "pipelines_name_bounds" CHECK (char_length("pipelines"."name") between 1 and 100 and "pipelines"."name" !~ '^[[:space:]]|[[:space:]]$' and "pipelines"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "pipelines_version_positive" CHECK ("pipelines"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_pipeline_fk" FOREIGN KEY ("workspace_id","pipeline_id") REFERENCES "public"."pipelines"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_stages_active_name" ON "pipeline_stages" USING btree ("workspace_id","pipeline_id",lower("name")) WHERE "pipeline_stages"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "pipeline_stages_pipeline" ON "pipeline_stages" USING btree ("workspace_id","pipeline_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_active_name" ON "pipelines" USING btree ("workspace_id",lower("name")) WHERE "pipelines"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "pipelines_created" ON "pipelines" USING btree ("workspace_id","created_at","id");