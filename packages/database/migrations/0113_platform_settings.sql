CREATE TABLE "platform_settings" (
	"section" text PRIMARY KEY NOT NULL,
	"values" jsonb,
	"version" integer DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"candidate" jsonb,
	"candidate_id" uuid,
	"candidate_state" text,
	"candidate_code" text,
	"candidate_by" uuid,
	"candidate_at" timestamp with time zone,
	CONSTRAINT "platform_settings_section" CHECK ("platform_settings"."section" in ('general', 'branding', 'subscriptions', 'notifications', 'security', 'registration', 'email')),
	CONSTRAINT "platform_settings_values" CHECK (jsonb_typeof("platform_settings"."values") = 'object' and octet_length("platform_settings"."values"::text) <= 200000),
	CONSTRAINT "platform_settings_version" CHECK ("platform_settings"."version" >= 0 and ("platform_settings"."version" = 0) = ("platform_settings"."values" is null)),
	CONSTRAINT "platform_settings_candidate" CHECK (num_nonnulls("platform_settings"."candidate", "platform_settings"."candidate_id", "platform_settings"."candidate_state", "platform_settings"."candidate_by", "platform_settings"."candidate_at") in (0, 5) and jsonb_typeof("platform_settings"."candidate") = 'object' and octet_length("platform_settings"."candidate"::text) <= 10000 and "platform_settings"."candidate_state" in ('TESTING', 'FAILED')),
	CONSTRAINT "platform_settings_candidate_code" CHECK ("platform_settings"."candidate_code" is null or ("platform_settings"."candidate_state" = 'FAILED' and "platform_settings"."candidate_code" ~ '^[A-Z][A-Z0-9_]{0,49}$'))
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "grace_days" integer;--> statement-breakpoint
ALTER TABLE "operator_sessions" ADD COLUMN "idle_minutes" smallint;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_grace_days" CHECK ("subscriptions"."grace_days" between 0 and 365);--> statement-breakpoint
ALTER TABLE "operator_sessions" ADD CONSTRAINT "operator_sessions_idle" CHECK ("operator_sessions"."idle_minutes" between 1 and 1440);
--> statement-breakpoint
-- hand-written:
-- Every process of the CRM reads what holds. What waits for a test, and who saved what, stays with the console.
REVOKE ALL ON "platform_settings" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ("section", "values", "version") ON "platform_settings" TO folio_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "platform_settings" TO folio_operator;
--> statement-breakpoint
-- The plan new businesses start on. The console's role has no right to the column itself: this takes only a plan that is
-- on sale, and always leaves exactly one default. Behind the lock that all changes of plans take.
CREATE FUNCTION "choose_default_plan"(chosen text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(187411, 2);
  IF NOT EXISTS (SELECT 1 FROM billing_plans p JOIN billing_plan_versions v ON v.plan_code = p.code AND v.state = 'PUBLISHED' WHERE p.code = chosen AND p.active) THEN
    RETURN false;
  END IF;
  UPDATE billing_plans SET is_default = false WHERE is_default AND code <> chosen;
  UPDATE billing_plans SET is_default = true WHERE code = chosen AND NOT is_default;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "choose_default_plan"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "choose_default_plan"(text) TO folio_operator;
