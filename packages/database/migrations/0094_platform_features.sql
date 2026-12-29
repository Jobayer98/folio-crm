CREATE TABLE "feature_flag_targets" (
	"flag_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"included" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_flag_targets_flag_id_workspace_id_pk" PRIMARY KEY("flag_id","workspace_id")
);
--> statement-breakpoint
CREATE TABLE "feature_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"module" text NOT NULL,
	"description" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"production_on" boolean DEFAULT false NOT NULL,
	"production_rollout" smallint DEFAULT 0 NOT NULL,
	"staging_on" boolean DEFAULT false NOT NULL,
	"staging_rollout" smallint DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_flags_key_unique" UNIQUE("key"),
	CONSTRAINT "feature_flags_key" CHECK ("feature_flags"."key" ~ '^[a-z][a-z0-9_]{2,39}$'),
	CONSTRAINT "feature_flags_name" CHECK (char_length("feature_flags"."name") between 1 and 60 and "feature_flags"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "feature_flags_module" CHECK ("feature_flags"."module" in ('contacts', 'leads', 'deals', 'activities', 'reports', 'customization', 'imports', 'files', 'conversations', 'lead_capture', 'automation', 'sales_operations', 'api', 'calendar', 'marketing', 'whatsapp', 'support', 'assistant', 'sites')),
	CONSTRAINT "feature_flags_description" CHECK (char_length("feature_flags"."description") between 1 and 160 and "feature_flags"."description" !~ '[[:cntrl:]]'),
	CONSTRAINT "feature_flags_production_rollout" CHECK ("feature_flags"."production_rollout" between 0 and 100 and "feature_flags"."production_rollout" % 5 = 0),
	CONSTRAINT "feature_flags_staging_rollout" CHECK ("feature_flags"."staging_rollout" between 0 and 100 and "feature_flags"."staging_rollout" % 5 = 0),
	CONSTRAINT "feature_flags_version" CHECK ("feature_flags"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "platform_modules" (
	"key" text PRIMARY KEY NOT NULL,
	"availability" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_modules_key" CHECK ("platform_modules"."key" in ('contacts', 'leads', 'deals', 'activities', 'reports', 'customization', 'imports', 'files', 'conversations', 'lead_capture', 'automation', 'sales_operations', 'api', 'calendar', 'marketing', 'whatsapp', 'support', 'assistant', 'sites')),
	CONSTRAINT "platform_modules_availability" CHECK ("platform_modules"."availability" in ('GENERAL', 'BETA', 'PREVIEW', 'PLANNED')),
	CONSTRAINT "platform_modules_version" CHECK ("platform_modules"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "feature_flag_targets" ADD CONSTRAINT "feature_flag_targets_flag_id_feature_flags_id_fk" FOREIGN KEY ("flag_id") REFERENCES "public"."feature_flags"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feature_flag_targets_workspace" ON "feature_flag_targets" USING btree ("workspace_id");
--> statement-breakpoint
-- The CRM only reads what the console decided. Which businesses are targeted is nobody else's business.
REVOKE ALL ON "platform_modules", "feature_flags", "feature_flag_targets" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ON "platform_modules", "feature_flags", "feature_flag_targets" TO folio_app;
--> statement-breakpoint
ALTER TABLE "feature_flag_targets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "feature_flag_targets_tenant" ON "feature_flag_targets" FOR SELECT TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "feature_flag_targets_operator" ON "feature_flag_targets" TO folio_operator USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "feature_flag_targets_erasure" ON "feature_flag_targets" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "feature_flag_targets" TO folio_erasure;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("availability", "version", "updated_at") ON "platform_modules" TO folio_operator;
--> statement-breakpoint
-- A flag is never deleted, and code looks it up by its key: so nobody changes the key or the module.
GRANT SELECT, INSERT, UPDATE ("enabled", "production_on", "production_rollout", "staging_on", "staging_rollout", "version", "updated_at") ON "feature_flags" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "feature_flag_targets" TO folio_operator;
